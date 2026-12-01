import { isLiabilityType } from "@/lib/accounts/types-meta";
import { convertAmount } from "@/lib/currency/currency.data";
import { timeFromPaidAt } from "@/lib/receipts/defaults-from-parse";
import type { FinancialContainer, LedgerTransaction } from "@/types";
import {
  balanceWording,
  calendarDay,
  type AccountLedger,
  type ConsolidatedLedger,
} from "./ledger";

/**
 * The ledger as a physical book. Every day that has entries gets its own
 * page (a day never shares a page with another day). A page has a fixed
 * number of ruled lines: when a day's entries don't fit, the page closes with
 * "carried forward" and the day continues on the next page with "brought
 * forward", the way it's done by hand.
 *
 * The number of lines on a page comes from the screen (like Kindle, a phone
 * has smaller pages than a monitor), so the book is paginated on the device.
 */

export type BookEntry = {
  tx: LedgerTransaction;
  title: string;
  detail: string;
  time: string;
  moneyIn: number;
  moneyOut: number;
  /** Balance (or net worth) right after this entry. */
  balance: number;
  /** A transfer between own accounts in the consolidated book (no in/out). */
  moved: number;
};

export type BookAccountRow = {
  account: FinancialContainer;
  wording: string;
  opening: number;
  increases: number;
  decreases: number;
  closing: number;
  liability: boolean;
};

export type BookLine =
  | { kind: "opening"; balance: number; label?: string }
  | { kind: "entry"; entry: BookEntry; no: number }
  | { kind: "total"; moneyIn: number; moneyOut: number; balance: number }
  | { kind: "bf"; moneyIn: number; moneyOut: number; balance: number }
  | { kind: "cf"; moneyIn: number; moneyOut: number; balance: number }
  | { kind: "blank-day" }
  | { kind: "account"; row: BookAccountRow }
  | { kind: "networth"; opening: number; closing: number; currency: string };

/** How many ruled lines a line of the book takes up. */
export function lineSpan(line: BookLine): number {
  return line.kind === "entry" || line.kind === "account" ? 2 : 1;
}

export type BookSection =
  | { kind: "day"; key: string; date: string; lines: BookLine[] }
  | { kind: "balances"; key: string; lines: BookLine[] };

export type BookSummary = {
  title: string;
  subtitle: string;
  /** The calendar year this volume covers. Each year is its own book. */
  yearLabel: string;
  /** First day anything was written in this book. */
  openedOn: string | null;
  currency: string;
  opening: number;
  closing: number;
  moneyIn: number;
  moneyOut: number;
  moved: number;
  entries: number;
  days: number;
  labels: BookLabels;
};

export type BookLabels = {
  in: string;
  out: string;
  balance: string;
  opening: string;
  closing: string;
};

export type BookPage =
  | { kind: "title"; key: string }
  | {
      kind: "day";
      key: string;
      sectionKey: string;
      date: string;
      part: number;
      parts: number;
      lines: BookLine[];
      /** Index (within the day) of the first entry on this page. */
      firstEntry: number;
    }
  | {
      kind: "balances";
      key: string;
      sectionKey: string;
      part: number;
      parts: number;
      lines: BookLine[];
      firstEntry: number;
    };

export type LedgerBookModel = {
  summary: BookSummary;
  sections: BookSection[];
};

/* ------------------------------------------------------------- sections */

function yearOf(periodText: string, firstDate?: string) {
  const fromPeriod = periodText.match(/\d{4}/);
  if (fromPeriod) return fromPeriod[0];
  return firstDate?.slice(0, 4) || "";
}

function inPeriod(date: string, from: string | null, to: string | null) {
  return (!from || date >= from) && (!to || date <= to);
}

/** An account belongs in a year's book only if it existed during that year.
 *  A balance held today, on an account opened later, is not this year's balance.
 *  Birth is the earlier of when the account was opened and its first entry. */
function existedDuring(
  createdAt: string | null | undefined,
  firstTouch: string | null | undefined,
  entriesInPeriod: number,
  period: { from: string | null; to: string | null },
) {
  if (entriesInPeriod > 0) return true;
  const created = calendarDay(createdAt);
  const first = calendarDay(firstTouch);
  const born = [created, first].filter(Boolean).sort()[0] || "";
  if (!born) return false;
  if (period.to && born > period.to) return false;
  return true;
}

function daySections(
  entries: BookEntry[],
  today: string,
  period: { from: string | null; to: string | null },
  periodOpening: number,
): BookSection[] {
  const byDate = new Map<string, BookEntry[]>();
  for (const e of entries) {
    const day = calendarDay(e.tx.date);
    if (!day || !inPeriod(day, period.from, period.to)) continue;
    const year = period.from?.slice(0, 4);
    if (year && period.to?.startsWith(year) && !day.startsWith(year)) continue;
    const list = byDate.get(day);
    if (list) list.push(e);
    else byDate.set(day, [e]);
  }
  const sections: BookSection[] = [];
  for (const [date, list] of byDate) {
    const first = list[0];
    const openingBalance = first.balance - (first.moneyIn - first.moneyOut);
    const lines: BookLine[] = [
      { kind: "opening", balance: openingBalance, label: "Start of day" },
    ];
    let moneyIn = 0;
    let moneyOut = 0;
    list.forEach((entry, i) => {
      moneyIn += entry.moneyIn;
      moneyOut += entry.moneyOut;
      lines.push({ kind: "entry", entry, no: i + 1 });
    });
    lines.push({
      kind: "total",
      moneyIn,
      moneyOut,
      balance: list[list.length - 1].balance,
    });
    sections.push({ kind: "day", key: `d:${date}`, date, lines });
  }
  // Today always has a page to write on, even before the first entry.
  if (!byDate.has(today) && inPeriod(today, period.from, period.to)) {
    const before = entries.filter((e) => e.tx.date < today);
    const balance = before.length
      ? before[before.length - 1].balance
      : periodOpening;
    sections.push({
      kind: "day",
      key: `d:${today}`,
      date: today,
      lines: [
        { kind: "opening", balance, label: "Start of day" },
        { kind: "blank-day" },
      ],
    });
  }
  sections.sort((a, b) =>
    a.kind === "day" && b.kind === "day" ? a.date.localeCompare(b.date) : 0,
  );
  return sections;
}

/** The book for one account: In / Out / Balance in the account's currency. */
export function accountBookModel(
  ledger: AccountLedger,
  periodText: string,
  today: string,
  period: { from: string | null; to: string | null },
  typeLabel: string,
): LedgerBookModel {
  const words = balanceWording(ledger.account);
  const entries: BookEntry[] = ledger.entries.map((e) => ({
    tx: e.tx,
    title: e.tx.description || e.counterparty,
    detail: e.counterparty,
    time: timeFromPaidAt(e.tx.paid_at),
    moneyIn: e.change > 0 ? e.change : 0,
    moneyOut: e.change < 0 ? -e.change : 0,
    balance: e.balanceAfter,
    moved: 0,
  }));
  const lived = existedDuring(
    ledger.account.created_at,
    ledger.firstTouch,
    entries.length,
    period,
  );
  const sections = lived ? daySections(entries, today, period, ledger.opening) : [];
  return {
    sections,
    summary: {
      title: ledger.account.name,
      subtitle: `${typeLabel} · ${periodText}`,
      yearLabel: yearOf(periodText, entries[0]?.tx.date),
      openedOn: entries[0]?.tx.date ?? null,
      currency: ledger.account.currency,
      opening: lived ? ledger.opening : 0,
      closing: lived ? ledger.closing : 0,
      moneyIn: ledger.increases,
      moneyOut: ledger.decreases,
      moved: 0,
      entries: entries.length,
      days: new Set(entries.map((e) => e.tx.date)).size,
      labels: {
        in: words.upCol,
        out: words.downCol,
        balance: words.balance,
        opening: `Opening ${words.balance.toLowerCase()}`,
        closing: `Closing ${words.balance.toLowerCase()}`,
      },
    },
  };
}

/** The book for all accounts: income in, spending out, running net worth. */
export function consolidatedBookModel(
  ledger: ConsolidatedLedger,
  accounts: FinancialContainer[],
  baseCurrency: string,
  periodText: string,
  today: string,
  period: { from: string | null; to: string | null },
): LedgerBookModel {
  const entries: BookEntry[] = ledger.entries.map((e) => {
    const tx = e.tx;
    const base = Number(tx.amount_base ?? tx.amount) || 0;
    let detail: string;
    if (tx.type === "transfer") {
      detail = `${tx.source_name || "—"} → ${tx.destination_name || "—"}`;
    } else {
      const account = tx.type === "expense" ? tx.source_name : tx.destination_name;
      detail = [
        tx.category_name || (tx.type === "income" ? "Income" : "Spending"),
        account,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    return {
      tx,
      title: tx.description || tx.category_name || tx.merchant || "Entry",
      detail,
      time: timeFromPaidAt(tx.paid_at),
      moneyIn: tx.type === "income" ? base : 0,
      moneyOut: tx.type === "expense" ? base : 0,
      balance: e.worthAfter,
      moved: tx.type === "transfer" ? base : 0,
    };
  });

  // Only accounts that existed during this year. A balance held today, on an
  // account opened in a later year, is not written into this book.
  const signed = (a: AccountLedger, n: number) =>
    convertAmount(
      isLiabilityType(a.account.type) ? -n : n,
      a.account.currency,
      baseCurrency,
    );
  const outsideWorth = ledger.accounts.reduce((sum, a) => {
    if (existedDuring(a.account.created_at, a.firstTouch, a.entries.length, period)) return sum;
    return sum + signed(a, a.closing);
  }, 0);
  for (const entry of entries) entry.balance -= outsideWorth;
  const active = ledger.accounts.filter(
    (a) =>
      existedDuring(a.account.created_at, a.firstTouch, a.entries.length, period) &&
      (a.entries.length > 0 ||
        Math.abs(a.opening) > 0.005 ||
        Math.abs(a.closing) > 0.005),
  );
  const balanceLines: BookLine[] = active.map((a) => ({
    kind: "account",
    row: {
      account: a.account,
      wording: balanceWording(a.account).balance,
      opening: a.opening,
      increases: a.increases,
      decreases: a.decreases,
      closing: a.closing,
      liability: isLiabilityType(a.account.type),
    },
  }));
  if (active.length) {
    balanceLines.push({
      kind: "networth",
      opening: active.reduce((s, a) => s + signed(a, a.opening), 0),
      closing: active.reduce((s, a) => s + signed(a, a.closing), 0),
      currency: baseCurrency,
    });
  }

  const sections: BookSection[] = [
    ...daySections(entries, today, period, ledger.openingWorth - outsideWorth),
  ];
  if (balanceLines.length) {
    sections.push({ kind: "balances", key: "balances", lines: balanceLines });
  }

  return {
    sections,
    summary: {
      title: "All accounts",
      subtitle: periodText,
      yearLabel: yearOf(periodText, entries[0]?.tx.date),
      openedOn: entries[0]?.tx.date ?? null,
      currency: baseCurrency,
      opening: ledger.openingWorth - outsideWorth,
      closing: ledger.closingWorth - outsideWorth,
      moneyIn: ledger.moneyIn,
      moneyOut: ledger.moneyOut,
      moved: ledger.moved,
      entries: entries.length,
      days: new Set(entries.map((e) => e.tx.date)).size,
      labels: {
        in: "In",
        out: "Out",
        balance: "Net worth",
        opening: "Opening net worth",
        closing: "Closing net worth",
      },
    },
  };
}

/* ----------------------------------------------------------- pagination */

/**
 * Lays the sections out on pages of `capacity` ruled lines each. A section
 * always starts on a new page. A day that runs over reserves its last line
 * for "carried forward" and starts the next page with "brought forward".
 */
export function paginateBook(
  sections: BookSection[],
  rawCapacity: number,
): BookPage[] {
  // An entry needs two lines, and a continued page also needs b/f and c/f.
  const capacity = Math.max(5, Math.floor(rawCapacity));
  const pages: BookPage[] = [{ kind: "title", key: "title" }];

  for (const section of sections) {
    const chunks: Array<{ lines: BookLine[]; firstEntry: number }> = [];
    const items = section.lines;
    const isDay = section.kind === "day";
    let i = 0;
    let entriesSoFar = 0;
    let runIn = 0;
    let runOut = 0;
    let runBalance = 0;
    const opening = items.find((l) => l.kind === "opening");
    if (opening && opening.kind === "opening") runBalance = opening.balance;

    while (i < items.length) {
      const lines: BookLine[] = [];
      let used = 0;
      const firstEntry = entriesSoFar;
      if (chunks.length > 0 && isDay) {
        lines.push({ kind: "bf", moneyIn: runIn, moneyOut: runOut, balance: runBalance });
        used += 1;
      }
      const remaining = items
        .slice(i)
        .reduce((sum, line) => sum + lineSpan(line), 0);
      if (used + remaining <= capacity) {
        for (; i < items.length; i++) lines.push(items[i]);
      } else {
        // Leave the last line for "carried forward" (or "continued").
        const room = capacity - 1;
        while (i < items.length && used + lineSpan(items[i]) <= room) {
          const line = items[i];
          lines.push(line);
          used += lineSpan(line);
          if (line.kind === "entry" || line.kind === "account") {
            entriesSoFar += 1;
          }
          if (line.kind === "entry") {
            runIn += line.entry.moneyIn;
            runOut += line.entry.moneyOut;
            runBalance = line.entry.balance;
          }
          i++;
        }
        if (isDay) {
          lines.push({ kind: "cf", moneyIn: runIn, moneyOut: runOut, balance: runBalance });
        }
      }
      chunks.push({ lines, firstEntry });
    }

    chunks.forEach((chunk, index) => {
      const base = {
        key: `${section.key}#${index}`,
        sectionKey: section.key,
        part: index + 1,
        parts: chunks.length,
        lines: chunk.lines,
        firstEntry: chunk.firstEntry,
      };
      pages.push(
        section.kind === "day"
          ? { kind: "day", date: section.date, ...base }
          : { kind: "balances", ...base },
      );
    });
  }
  return pages;
}

/**
 * The page's notes are kept under its date and part ("2026-12-01#2"), so they
 * stay with the page whatever the period shown. A smaller screen can split a
 * day over more pages than a larger one; see `notesForPage`.
 */
export function noteKeyOf(page: Exclude<BookPage, { kind: "title" }>): string {
  return `${page.kind === "day" ? page.date : "balances"}#${page.part}`;
}

/**
 * The note shown on a page, and the keys it's made of. The last page of a day
 * also shows notes written on later parts of the day that this screen doesn't
 * have (they were written where the day ran onto more pages), so nothing
 * written is ever hidden; saving the page folds them into it.
 */
export function notesForPage(
  page: Exclude<BookPage, { kind: "title" }>,
  notes: Record<string, { body: string }>,
): { body: string; keys: string[] } {
  const key = noteKeyOf(page);
  const own = notes[key]?.body ?? "";
  if (page.part < page.parts) return { body: own, keys: [key] };
  const prefix = `${page.kind === "day" ? page.date : "balances"}#`;
  const later = Object.keys(notes)
    .filter((k) => k.startsWith(prefix) && Number(k.slice(prefix.length)) > page.parts && notes[k].body)
    .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)));
  return {
    body: [own, ...later.map((k) => notes[k].body)].filter(Boolean).join("\n"),
    keys: [key, ...later],
  };
}

/** Where a page is in the book, so the same place can be found after re-paginating. */
export type BookAnchor = { sectionKey: string; firstEntry: number } | "title";

export function anchorOf(page: BookPage | undefined): BookAnchor | null {
  if (!page) return null;
  if (page.kind === "title") return "title";
  return { sectionKey: page.sectionKey, firstEntry: page.firstEntry };
}

export function findAnchor(pages: BookPage[], anchor: BookAnchor | null): number {
  if (!anchor) return -1;
  if (anchor === "title") return 0;
  let best = -1;
  pages.forEach((page, index) => {
    if (page.kind === "title" || page.sectionKey !== anchor.sectionKey) return;
    if (best < 0 || page.firstEntry <= anchor.firstEntry) best = index;
  });
  return best;
}
