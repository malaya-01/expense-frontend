"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  Bookmark,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  Plus,
  Table2,
  Type,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Drawer } from "@/components/ui/drawer";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { TransactionDetailModal } from "@/components/expenses/transaction-detail-modal";
import {
  TRANSACTION_CREATED_EVENT,
  useTransactionModal,
} from "@/components/expenses/transaction-modal-provider";
import { saveTextFile } from "@/components/native/save-file";
import {
  KindleReader,
  type ReaderHandle,
} from "@/components/ledger-book/kindle-reader";
import {
  LedgerPaper,
  NoteArea,
  longDate,
  pageGeometry,
  weekday,
  type PageGeom,
} from "@/components/ledger-book/ledger-page";
import "@/components/ledger-book/ledger-book.css";
import { useAuth } from "@/lib/auth-context";
import { listAccounts } from "@/lib/api/accounts";
import { listTransactions } from "@/lib/api/transactions";
import { summarizeTwin } from "@/lib/accounts/metrics";
import { getContainerMeta, GROUP_LABELS } from "@/lib/accounts/types-meta";
import {
  balanceWording,
  buildAccountLedger,
  buildConsolidatedLedger,
} from "@/lib/ledger/ledger";
import {
  accountBookModel,
  anchorOf,
  consolidatedBookModel,
  findAnchor,
  noteKeyOf,
  notesForPage,
  paginateBook,
  type BookAnchor,
  type BookPage,
} from "@/lib/ledger/book";
import {
  DEFAULT_LEDGER_FONT,
  LEDGER_FONTS,
  ledgerFont,
} from "@/lib/ledger/fonts";
import { LedgerDigital } from "@/components/ledger/ledger-digital";
import {
  ensureLedgerBook,
  listLedgerBooks,
  localLedgerNotes,
  saveLedgerNote,
  syncLedgerNotes,
} from "@/lib/api/ledger-notes";
import { cn } from "@/lib/cn";
import { formatNumber, todayISO } from "@/lib/format";
import { timeFromPaidAt } from "@/lib/receipts/defaults-from-parse";
import type { FinancialContainer, LedgerTransaction } from "@/types";

type Tone = "paper" | "white" | "sepia" | "night";

const TONES: Array<{ id: Tone; label: string; swatch: string; ink: string }> = [
  { id: "paper", label: "Paper", swatch: "#f7f2e9", ink: "#23358f" },
  { id: "white", label: "White", swatch: "#fdfdfb", ink: "#23358f" },
  { id: "sepia", label: "Sepia", swatch: "#f1e3c6", ink: "#4a2f17" },
  { id: "night", label: "Night", swatch: "#1b1a18", ink: "#a9b8f2" },
];

type PaperId = "dotted" | "ruled";

const PAPERS: Array<{ id: PaperId; label: string }> = [
  { id: "dotted", label: "Dotted" },
  { id: "ruled", label: "Ruled" },
];

/** Kindle's text sizes: the writing and its lines grow together, so fewer lines fit a page. */
const SIZES = [0.86, 0.93, 1, 1.1, 1.22] as const;

const ALL = "all";
const TONE_KEY = "opal.ledger.tone";
const PAPER_KEY = "opal.ledger.paper";
const SIZE_KEY = "opal.ledger.size";
const FONT_KEY = "opal.ledger.font";
const HINT_KEY = "opal.ledger.tap-hint";
const MARKS_KEY = "opal.ledger.marks.";
const PLACE_KEY = "opal.ledger.place.";
/** ISO A4, width over height. The visual book is this shape, not a screen widget. */
const A4 = 210 / 297;
/** Phones and tablets read the book full-screen, like the Kindle app. */
const PHONE_QUERY = "(max-width: 767px), (pointer: coarse) and (max-width: 1366px)";

function flowText(tx: LedgerTransaction) {
  if (tx.type === "transfer") {
    return `${tx.source_name || "—"} → ${tx.destination_name || "—"}`;
  }
  const account = tx.type === "expense" ? tx.source_name : tx.destination_name;
  return [account, tx.category_name].filter(Boolean).join(" · ");
}

function csvCell(value: unknown) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}

function readStored<T>(key: string): T | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
    return raw == null ? null : (JSON.parse(raw) as T);
  } catch {
    // older builds kept the page colour as a bare string
    return raw as T | null;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: it just won't be remembered */
  }
}

/** A reading preference kept on the device (page colour, paper, text size). */
function useStoredChoice<T extends string | number>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    const saved = readStored<T>(key);
    if (saved != null && allowed.includes(saved)) setValue(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback(
    (v: T) => {
      setValue(v);
      writeStored(key, v);
    },
    [key],
  );
  return [value, set];
}

const TONE_IDS = TONES.map((t) => t.id);
const PAPER_IDS = PAPERS.map((p) => p.id);
const FONT_IDS = LEDGER_FONTS.map((f) => f.id);

type PageNotes = Record<string, { body: string }>;

function useSize<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, size] as const;
}

type Layout = { geom: PageGeom; spread: boolean };

/** Page size for the space available. Read full-screen (phones, tablets) the
 *  page fills the screen, and a tablet on its side shows two pages like
 *  Kindle; on a desk the book keeps book proportions and opens as a spread
 *  when it fits. */
function fitA4(maxW: number, maxH: number) {
  let pageH = Math.max(1, maxH);
  let pageW = Math.round(pageH * A4);
  if (pageW > maxW) {
    pageW = maxW;
    pageH = Math.round(pageW / A4);
  }
  return {
    pageW: Math.max(260, Math.round(pageW)),
    pageH: Math.max(360, Math.round(pageH)),
  };
}

function computeLayout(w: number, h: number, phone: boolean, size: number, fontScale: number): Layout {
  if (phone) {
    const spread = w > h && w >= 900;
    const maxW = spread ? Math.floor(w / 2) : w;
    const page = fitA4(maxW, h);
    if (!spread && page.pageH < h * 0.72) {
      return { geom: pageGeometry(w, h, true, size, fontScale), spread: false };
    }
    return {
      geom: pageGeometry(page.pageW, page.pageH, page.pageW < 420, size, fontScale),
      spread,
    };
  }
  const arrows = 88;
  const maxH = Math.max(1, h);
  const room = Math.max(280, w - arrows);
  const leaf = fitA4(Math.floor((room - 16) / 2), maxH);
  const spread = leaf.pageW >= 340 && leaf.pageW * 2 + 16 <= room;
  const page = spread ? leaf : fitA4(Math.min(room, 794), maxH);
  return {
    geom: pageGeometry(page.pageW, page.pageH, page.pageW < 400, size, fontScale),
    spread,
  };
}

type Mark = { sectionKey: string; firstEntry: number };

export default function LedgerPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { openEditTransactionModal, openTransactionModal } = useTransactionModal();
  const baseCurrency = user?.currency || "USD";
  const [accounts, setAccounts] = useState<FinancialContainer[]>([]);
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [accountId, setAccountId] = useState<string>(ALL);
  const [view, setView] = useState<"ledger" | "book">("ledger");
  const [bookYear, setBookYear] = useState(() => Number(todayISO().slice(0, 4)));
  const [knownYears, setKnownYears] = useState<number[]>([]);
  const [selected, setSelected] = useState<LedgerTransaction | null>(null);
  const [contentsOpen, setContentsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Kindle opens straight onto the page; a tap in the middle brings the menus
  const [chrome, setChrome] = useState(false);
  const [tapHint, setTapHint] = useState(false);
  const [tone, setTone] = useStoredChoice<Tone>(TONE_KEY, TONE_IDS, "paper");
  const [paper, setPaper] = useStoredChoice<PaperId>(PAPER_KEY, PAPER_IDS, "dotted");
  const [size, setSize] = useStoredChoice<number>(SIZE_KEY, SIZES, 1);
  const [fontId, setFontId] = useStoredChoice<string>(FONT_KEY, FONT_IDS, DEFAULT_LEDGER_FONT);
  const hand = ledgerFont(fontId);
  const [noteKey, setNoteKey] = useState<string | null>(null);
  const phone = useMediaQuery(PHONE_QUERY);
  const [stageRef, stage] = useSize<HTMLDivElement>();
  const reader = useRef<ReaderHandle>(null);
  const today = todayISO();

  const refresh = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [accountRows, txRows] = await Promise.all([
        listAccounts(user.id),
        listTransactions(),
      ]);
      setAccounts(accountRows);
      setTransactions(txRows);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    // /ledger?account=<id> (from an account card) opens that account's book.
    const requested = new URLSearchParams(window.location.search).get("account");
    if (requested) setAccountId(requested);
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener("finos:data-updated", onChange);
    window.addEventListener("finos:sync-complete", onChange);
    window.addEventListener(TRANSACTION_CREATED_EVENT, onChange);
    return () => {
      window.removeEventListener("finos:data-updated", onChange);
      window.removeEventListener("finos:sync-complete", onChange);
      window.removeEventListener(TRANSACTION_CREATED_EVENT, onChange);
    };
  }, [refresh]);

  const chooseAccount = useCallback((id: string) => {
    setAccountId(id);
    const url = id === ALL ? "/ledger" : `/ledger?account=${encodeURIComponent(id)}`;
    window.history.replaceState(window.history.state, "", url);
  }, []);

  /* ------------------------------------------------------------ the book */

  const bookPeriod = useMemo(
    () => ({ from: `${bookYear}-01-01`, to: `${bookYear}-12-31` }),
    [bookYear],
  );
  const bookText = String(bookYear);
  const noteScope = accountId === ALL ? "all" : accountId;
  const years = useMemo(() => {
    const set = new Set<number>([bookYear, Number(today.slice(0, 4)), ...knownYears]);
    for (const tx of transactions) {
      const y = Number(String(tx.date).slice(0, 4));
      if (y >= 1970 && y <= 2200) set.add(y);
    }
    return [...set].sort((a, b) => b - a);
  }, [transactions, bookYear, knownYears, today]);
  const account = accounts.find((a) => a.id === accountId) || null;
  const netWorthNow = useMemo(
    () => summarizeTwin(accounts, baseCurrency).netWorth,
    [accounts, baseCurrency],
  );
  const accountLedger = useMemo(
    () => (account ? buildAccountLedger(account, transactions, bookPeriod) : null),
    [account, transactions, bookPeriod],
  );
  const consolidated = useMemo(
    () =>
      account
        ? null
        : buildConsolidatedLedger(accounts, transactions, bookPeriod, netWorthNow),
    [account, accounts, transactions, bookPeriod, netWorthNow],
  );

  const model = useMemo(() => {
    if (accountLedger) {
      return accountBookModel(
        accountLedger,
        bookText,
        today,
        bookPeriod,
        getContainerMeta(accountLedger.account.type).label,
      );
    }
    if (consolidated) {
      return consolidatedBookModel(consolidated, accounts, baseCurrency, bookText, today, bookPeriod);
    }
    return null;
  }, [accountLedger, consolidated, accounts, baseCurrency, bookText, today, bookPeriod]);

  const layout = useMemo(
    () => (stage && phone !== null ? computeLayout(stage.w, stage.h, phone, size, hand.scale) : null),
    [stage, phone, size, hand.scale],
  );
  const step = layout?.spread ? 2 : 1;

  const pages = useMemo<BookPage[]>(
    () => (model && layout ? paginateBook(model.sections, layout.geom.capacity) : []),
    [model, layout],
  );

  /* ------------------------------------------- where the book is open */

  const [index, setIndex] = useState(0);
  const anchor = useRef<BookAnchor | null>(null);
  const placed = useRef<{ key: string; pages: BookPage[]; step: number } | null>(null);
  const bookKey = `${accountId}|${bookYear}`;
  const align = useCallback((i: number, s: number) => Math.max(0, i - (i % s)), []);

  const goTo = useCallback(
    (i: number) => {
      const clamped = Math.max(0, Math.min(pages.length - 1, i));
      const next = align(clamped, step);
      anchor.current = anchorOf(pages[next]);
      setIndex(next);
    },
    [pages, step, align],
  );

  // A book opens where you were reading it (as Kindle does) if that was
  // today, otherwise at today's last page, where you'd write next. The same
  // book, re-paginated for a new screen, text size or new entries, stays open
  // where you were.
  useLayoutEffect(() => {
    if (loading || !pages.length) return;
    const prev = placed.current;
    if (prev && prev.key === bookKey && prev.pages === pages && prev.step === step) return;
    let next: number;
    if (!prev || prev.key !== bookKey) {
      const saved = readStored<{ day: string; anchor: BookAnchor }>(PLACE_KEY + bookKey);
      const resumed = saved?.day === today ? findAnchor(pages, saved.anchor) : -1;
      let firstDay = -1;
      pages.forEach((p, i) => {
        if (firstDay < 0 && p.kind === "day") firstDay = i;
      });
      next = resumed >= 0 ? resumed : firstDay >= 0 ? firstDay : 0;
    } else {
      const found = findAnchor(pages, anchor.current);
      next = found >= 0 ? found : Math.min(index, pages.length - 1);
    }
    placed.current = { key: bookKey, pages, step };
    const aligned = align(next, step);
    if (!prev || prev.key !== bookKey) anchor.current = anchorOf(pages[aligned]);
    setIndex(aligned);
  }, [loading, pages, bookKey, step, align, index, today]);

  useEffect(() => {
    if (!placed.current || placed.current.key !== bookKey || !pages[index]) return;
    writeStored(PLACE_KEY + bookKey, { day: today, anchor: anchorOf(pages[index]) });
  }, [index, pages, bookKey, today]);

  /* ---------------------------------------------------------- bookmarks */

  // kept per account, so a dated page stays marked whatever period is shown
  const marksKey = MARKS_KEY + accountId;
  const [marks, setMarks] = useState<Mark[]>([]);
  useEffect(() => {
    setMarks(readStored<Mark[]>(marksKey) ?? []);
  }, [marksKey]);
  const markedPages = useMemo(() => {
    const set = new Set<number>();
    for (const m of marks) {
      const i = findAnchor(pages, m);
      if (i >= 0) set.add(i);
    }
    return set;
  }, [marks, pages]);
  const toggleMark = useCallback(
    (i: number) => {
      const page = pages[i];
      const a = anchorOf(page);
      if (!page || !a || a === "title") return;
      const next = markedPages.has(i)
        ? marks.filter((m) => findAnchor(pages, m) !== i)
        : [...marks, a];
      setMarks(next);
      writeStored(marksKey, next);
    },
    [pages, marks, markedPages, marksKey],
  );
  /** the page under the top corner: the right-hand one in a spread */
  const cornerPage = step === 2 && index + 1 < pages.length ? index + 1 : index;

  useEffect(() => {
    if (!phone || loading) return;
    if (readStored<boolean>(HINT_KEY)) return;
    setTapHint(true);
    writeStored(HINT_KEY, true);
    const t = window.setTimeout(() => setTapHint(false), 3800);
    return () => window.clearTimeout(t);
  }, [phone, loading]);

  /* --------------------------------------------------------------- notes */

  // Notes belong to this year's book. The device shows them at once; the
  // server keeps them in ledger_books / ledger_book_notes.
  const [notes, setNotes] = useState<PageNotes>({});
  useEffect(() => {
    if (view !== "book") return;
    let cancel = false;
    setNotes(localLedgerNotes(noteScope, bookYear));
    void (async () => {
      try {
        const [rows, synced] = await Promise.all([
          listLedgerBooks(noteScope),
          syncLedgerNotes(noteScope, bookYear),
        ]);
        if (cancel) return;
        setKnownYears(rows.map((row) => Number(row.year)));
        setNotes(synced);
        await ensureLedgerBook(noteScope, bookYear);
      } catch {
        /* still readable from this device */
      }
    })();
    return () => {
      cancel = true;
    };
  }, [view, noteScope, bookYear]);

  const writeNote = useCallback(
    (page: Exclude<BookPage, { kind: "title" }>, body: string) => {
      const { keys } = notesForPage(page, notes);
      const next: PageNotes = { ...notes, [keys[0]]: { body } };
      for (const k of keys.slice(1)) delete next[k];
      if (!body.trim()) delete next[keys[0]];
      setNotes(next);
      void saveLedgerNote(noteScope, bookYear, keys[0], body);
      for (const k of keys.slice(1)) void saveLedgerNote(noteScope, bookYear, k, "");
    },
    [notes, noteScope, bookYear],
  );

  const noteOf = useCallback(
    (page: BookPage | null | undefined) => {
      if (!page || page.kind === "title") return "";
      return notesForPage(page, notes).body;
    },
    [notes],
  );

  const onNoteFull = useCallback(() => {
    showToast({ title: "No more room on this page", description: "Rub something out, or continue on the next page.", tone: "error" });
  }, [showToast]);

  const onTapItem = useCallback(
    (tap: string) => {
      const [kind, id] = [tap.slice(0, tap.indexOf(":")), tap.slice(tap.indexOf(":") + 1)];
      if (kind === "entry") {
        const tx = transactions.find((t) => t.id === id);
        if (tx) setSelected(tx);
      } else if (kind === "account") {
        chooseAccount(id);
      } else if (kind === "notes") {
        setNoteKey(id);
        setChrome(false);
      }
    },
    [transactions, chooseAccount],
  );

  const notePage = useMemo(() => {
    if (!noteKey) return null;
    return pages.find((p) => p.kind !== "title" && noteKeyOf(p) === noteKey) ?? null;
  }, [noteKey, pages]);

  const writeEntry = useCallback(() => {
    openTransactionModal({ defaults: { date: today } });
  }, [openTransactionModal, today]);

  const goToday = () => {
    const i = pages.findIndex((p) => p.kind === "day" && p.date === today);
    if (i >= 0) goTo(i);
    else goTo(pages.length - 1);
  };

  const leave = () => setView("ledger");

  /* ------------------------------------------------------------ export */

  async function exportCsv() {
    const rows: string[][] = [];
    if (accountLedger) {
      const words = balanceWording(accountLedger.account);
      rows.push(["Date", "Time", "Description", "Other side", words.up, words.down, words.balance]);
      for (const e of accountLedger.entries) {
        rows.push([
          e.tx.date,
          timeFromPaidAt(e.tx.paid_at),
          e.tx.description,
          e.counterparty,
          e.change > 0 ? e.change.toFixed(2) : "",
          e.change < 0 ? (-e.change).toFixed(2) : "",
          e.balanceAfter.toFixed(2),
        ]);
      }
    } else if (consolidated) {
      rows.push(["Date", "Time", "Description", "Type", "From/To", "Amount", "Currency", `Net worth (${baseCurrency})`]);
      for (const e of consolidated.entries) {
        rows.push([
          e.tx.date,
          timeFromPaidAt(e.tx.paid_at),
          e.tx.description,
          e.tx.type,
          flowText(e.tx),
          Number(e.tx.amount).toFixed(2),
          e.tx.currency || baseCurrency,
          e.worthAfter.toFixed(2),
        ]);
      }
    }
    const name = `opal-ledger-${account ? account.name : "all-accounts"}-${bookYear}.csv`;
    try {
      const saved = await saveTextFile(
        name,
        rows.map((r) => r.map(csvCell).join(",")).join("\n"),
        "text/csv",
      );
      showToast({
        title: "Ledger exported",
        description: saved.kind === "native" ? `Saved to ${saved.path}` : saved.name,
        tone: "success",
      });
    } catch {
      showToast({ title: "Could not save the file", tone: "error" });
    }
  }

  /* ------------------------------------------------------------ pieces */

  const owner = user?.full_name || user?.email?.split("@")[0] || "";
  const ready = !loading && model && layout && pages.length > 0;
  const lastShown = Math.min(pages.length, index + step);
  const progress = pages.length ? Math.round((lastShown / pages.length) * 100) : 0;
  const here = describePage(pages[index]);
  const pageLabel =
    step === 2 && index + 1 < pages.length
      ? `Pages ${index + 1}–${index + 2} of ${pages.length}`
      : `Page ${index + 1} of ${pages.length}`;

  const renderPage = (i: number, verso: boolean) => {
    const page = pages[i] ?? null;
    const editable = Boolean(page && page.kind !== "title" && !phone);
    return model && layout ? (
      <LedgerPaper
        key={i}
        page={page}
        geom={layout.geom}
        summary={model.summary}
        verso={verso}
        pageNo={i + 1}
        pageCount={pages.length}
        owner={owner}
        periodText={bookText}
        today={today}
        marked={markedPages.has(i)}
        onWrite={writeEntry}
        note={noteOf(page)}
        noteTap={Boolean(phone && page && page.kind !== "title")}
        onNote={
          editable
            ? (v) => writeNote(page as Exclude<BookPage, { kind: "title" }>, v)
            : undefined
        }
        onNoteFull={onNoteFull}
      />
    ) : null;
  };

  const accountOptions = (
    <>
      <option value={ALL}>All accounts (consolidated)</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {`${a.name} · ${GROUP_LABELS[getContainerMeta(a.type).group] || getContainerMeta(a.type).group}`}
        </option>
      ))}
    </>
  );

  const yearChips = (
    <div className="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {years.map((year) => (
        <button
          key={year}
          type="button"
          onClick={() => setBookYear(year)}
          className={cn(
            "shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ds-focus",
            bookYear === year
              ? "bg-[var(--ds-gray-1000)] text-[var(--ds-primary-foreground)]"
              : "bg-[var(--ds-background-elevated)] text-[var(--ds-gray-900)] ds-border",
          )}
        >
          {year}
        </button>
      ))}
    </div>
  );

  const slider = (
    <input
      type="range"
      className="lb-range"
      min={1}
      max={Math.max(1, pages.length)}
      step={1}
      value={index + 1}
      onChange={(e) => goTo(Number(e.target.value) - 1)}
      aria-label="Go to page"
      style={{ ["--lb-progress" as string]: `${pages.length > 1 ? (index / (pages.length - 1)) * 100 : 100}%` }}
    />
  );

  const readerEl = ready ? (
    <KindleReader
      handleRef={reader}
      count={pages.length}
      index={Math.min(index, pages.length - 1)}
      onIndexChange={goTo}
      spread={layout.spread}
      pageW={layout.geom.w}
      pageH={layout.geom.h}
      renderPage={renderPage}
      onTapItem={onTapItem}
      onTapCenter={phone ? () => setChrome((c) => !c) : undefined}
      onTapCorner={() => toggleMark(cornerPage)}
      onTurn={phone ? () => setChrome(false) : undefined}
      keyboard={!selected && !contentsOpen && !settingsOpen && !noteKey}
    />
  ) : null;

  const sheets = (
    <>
      <ContentsDrawer
        open={contentsOpen}
        onClose={() => setContentsOpen(false)}
        pages={pages}
        current={index}
        step={step}
        today={today}
        marked={markedPages}
        onPick={(i) => {
          goTo(i);
          setContentsOpen(false);
        }}
      />
      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Book & page">
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">Book</h3>
            <Select
              aria-label="Account"
              value={accountId}
              onChange={(e) => chooseAccount(e.target.value)}
              className="h-10"
            >
              {accountOptions}
            </Select>
            {yearChips}
          </section>
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">Page colour</h3>
            <div className="grid grid-cols-4 gap-2">
              {TONES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTone(t.id)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-[12px] p-2 text-[12px] ds-focus",
                    tone === t.id
                      ? "ring-2 ring-[var(--ds-gray-1000)]"
                      : "ds-border",
                  )}
                  aria-pressed={tone === t.id}
                >
                  <span
                    className="flex h-12 w-full items-center justify-center rounded-[8px] border border-black/10 text-[20px]"
                    style={{ background: t.swatch, color: t.ink, fontFamily: hand.css }}
                  >
                    Aa
                  </span>
                  {t.label}
                </button>
              ))}
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">Paper</h3>
            <div className="grid grid-cols-2 gap-2">
              {PAPERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPaper(p.id)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-[12px] p-2 text-[12px] ds-focus",
                    paper === p.id ? "ring-2 ring-[var(--ds-gray-1000)]" : "ds-border",
                  )}
                  aria-pressed={paper === p.id}
                >
                  <span
                    className="h-12 w-full rounded-[8px] border border-black/10"
                    style={{
                      backgroundColor: TONES.find((t) => t.id === tone)?.swatch,
                      backgroundImage:
                        p.id === "dotted"
                          ? "radial-gradient(circle at 6px calc(100% - 1.5px), #b9b09b 1px, transparent 1.4px)"
                          : "linear-gradient(to bottom, transparent 11px, #d2cab8 11px)",
                      backgroundSize: p.id === "dotted" ? "12px 12px" : "100% 12px",
                    }}
                  />
                  {p.label}
                </button>
              ))}
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">Handwriting</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {LEDGER_FONTS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFontId(f.id)}
                  className={cn(
                    "flex flex-col items-start gap-0.5 rounded-[12px] px-2.5 py-2 text-left ds-focus",
                    fontId === f.id ? "ring-2 ring-[var(--ds-gray-1000)]" : "ds-border",
                  )}
                  aria-pressed={fontId === f.id}
                >
                  <span
                    className="w-full truncate text-[22px] leading-none text-[var(--ds-gray-1000)]"
                    style={{ fontFamily: f.css }}
                  >
                    Abc 123
                  </span>
                  <span className="truncate text-[11px] text-[var(--ds-gray-700)]">{f.label}</span>
                </button>
              ))}
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">Writing size</h3>
            <div className="flex items-end justify-between gap-1 rounded-[12px] p-1.5 ds-border">
              {SIZES.map((s, i) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={cn(
                    "flex h-12 flex-1 items-end justify-center rounded-[8px] pb-1.5 text-[var(--ds-gray-1000)] ds-focus",
                    size === s ? "bg-[var(--ds-gray-100)] ring-1 ring-[var(--ds-gray-1000)]" : "hover:bg-[var(--ds-gray-100)]",
                  )}
                  style={{ fontFamily: hand.css, fontSize: 15 + i * 4, lineHeight: 1 }}
                  aria-pressed={size === s}
                  aria-label={`Writing size ${i + 1} of ${SIZES.length}`}
                >
                  Aa
                </button>
              ))}
            </div>
            <p className="text-[11.5px] text-[var(--ds-gray-700)]">
              Larger writing fits fewer lines on a page, so a day may run onto more pages.
            </p>
          </section>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => void exportCsv()}
            disabled={loading}
          >
            <Download size={14} />
            Export this book as CSV
          </Button>
        </div>
      </Modal>
      <TransactionDetailModal
        transaction={selected}
        baseCurrency={baseCurrency}
        onClose={() => setSelected(null)}
        onEdit={(tx) => {
          setSelected(null);
          openEditTransactionModal(tx);
        }}
      />
      <Modal
        open={Boolean(noteKey && notePage && notePage.kind !== "title")}
        onClose={() => setNoteKey(null)}
        title={
          notePage && notePage.kind === "day"
            ? `Notes · ${longDate(notePage.date)}${notePage.parts > 1 ? ` · ${notePage.part}/${notePage.parts}` : ""}`
            : "Notes"
        }
      >
        {notePage && notePage.kind !== "title" && layout ? (
          <div
            className="lb-root lb-note-sheet"
            data-tone={tone}
            data-paper={paper}
            style={{
              ["--lb-hand-face" as string]: hand.css,
              ["--lb-lh" as string]: `${layout.geom.lh}px`,
              ["--lb-hand-size" as string]: `${layout.geom.hand}px`,
            }}
          >
            <p className="text-[12px] text-[var(--ds-gray-700)]">
              {layout.geom.notesLines} lines on this page. When they&apos;re full, rub something out.
            </p>
            <NoteArea
              lines={layout.geom.notesLines}
              value={noteOf(notePage)}
              onChange={(v) => writeNote(notePage, v)}
              onFull={onNoteFull}
              autoFocus
              className="min-h-[7.5rem]"
            />
            <Button className="w-full" onClick={() => setNoteKey(null)}>
              Done
            </Button>
          </div>
        ) : null}
      </Modal>
    </>
  );

  if (view === "ledger") {
    return (
      <LedgerDigital
        accounts={accounts}
        transactions={transactions}
        loading={loading}
        accountId={accountId}
        onAccount={chooseAccount}
        onOpenBook={(year) => {
          setBookYear(year);
          setView("book");
        }}
      />
    );
  }

  if (phone === null) return null;

  /* ------------------------------------------- phone: Kindle, full screen */

  if (phone) {
    const iconBtn =
      "flex size-10 shrink-0 items-center justify-center rounded-full text-[var(--ds-gray-1000)] active:bg-[var(--ds-gray-100)] ds-focus";
    return (
      <div
        className="lb-root fixed inset-0 z-[80] bg-[var(--lb-paper)]"
        data-tone={tone}
        data-paper={paper}
        style={{ ["--lb-hand-face" as string]: hand.css }}
      >
        <div
          ref={stageRef}
          className="absolute inset-x-0 top-[env(safe-area-inset-top)] bottom-[calc(env(safe-area-inset-bottom)+24px)]"
        >
          {readerEl ?? <BookLoading />}
        </div>
        {ready ? (
          <div className="lb-progress" aria-hidden>
            <span>{pageLabel}</span>
            <span>{`${progress}%`}</span>
          </div>
        ) : null}
        {tapHint && ready ? (
          <div className="lb-hint-tap" role="status">
            Swipe or tap the edges to turn the page. Tap the middle for the menu, the top corner to bookmark.
          </div>
        ) : null}

        <div
          className={cn(
            "lb-chrome-top bg-[var(--ds-background-elevated)] pt-[env(safe-area-inset-top)] shadow-[0_1px_0_color-mix(in_srgb,var(--ds-gray-1000)_10%,transparent),0_6px_20px_rgba(0,0,0,0.12)]",
            !chrome && "is-hidden",
          )}
        >
          <div className="flex h-14 items-center gap-1 px-1.5">
            <button type="button" className={iconBtn} onClick={leave} aria-label="Back to the ledger">
              <ArrowLeft size={20} />
            </button>
            <button
              type="button"
              className="min-w-0 flex-1 rounded-[8px] px-1 text-left ds-focus"
              onClick={() => setSettingsOpen(true)}
            >
              <span className="block truncate text-[14px] font-semibold text-[var(--ds-gray-1000)]">
                {model?.summary.title ?? "Ledger"}
              </span>
              <span className="block truncate text-[11px] text-[var(--ds-gray-700)]">{bookText}</span>
            </button>
            <button type="button" className={iconBtn} onClick={goToday} aria-label="Today's page">
              <CalendarDays size={19} />
            </button>
            <button type="button" className={iconBtn} onClick={() => openTransactionModal()} aria-label="Write an entry">
              <Plus size={21} />
            </button>
            <button type="button" className={iconBtn} onClick={() => setContentsOpen(true)} aria-label="Contents">
              <List size={20} />
            </button>
            <button type="button" className={iconBtn} onClick={() => setSettingsOpen(true)} aria-label="Book and page settings">
              <Type size={19} />
            </button>
            <button
              type="button"
              className={iconBtn}
              onClick={() => toggleMark(cornerPage)}
              aria-label={markedPages.has(cornerPage) ? "Remove bookmark" : "Bookmark this page"}
              aria-pressed={markedPages.has(cornerPage)}
            >
              <Bookmark size={19} fill={markedPages.has(cornerPage) ? "currentColor" : "none"} />
            </button>
          </div>
        </div>

        <div
          className={cn(
            "lb-chrome-bottom bg-[var(--ds-background-elevated)] pb-[max(10px,env(safe-area-inset-bottom))] shadow-[0_-1px_0_color-mix(in_srgb,var(--ds-gray-1000)_10%,transparent),0_-6px_20px_rgba(0,0,0,0.12)]",
            !chrome && "is-hidden",
          )}
        >
          <div className="px-5 pt-2.5">
            <p className="truncate text-center text-[12px] font-medium text-[var(--ds-gray-1000)]">{here}</p>
            {slider}
            <div className="flex justify-between text-[11px] text-[var(--ds-gray-700)]">
              <span>{pageLabel}</span>
              <span>{progress}%</span>
            </div>
          </div>
        </div>
        {sheets}
      </div>
    );
  }

  /* ----------------------------------------------- desk: the open book */

  return (
    <div
      className="lb-root fixed inset-x-0 bottom-0 top-[calc(48px+env(safe-area-inset-top))] z-20 flex flex-col bg-[var(--ds-background)] md:left-[var(--app-sidebar-offset)]"
      data-tone={tone}
      data-paper={paper}
      style={{ ["--lb-hand-face" as string]: hand.css }}
    >
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-6">
        <h1 className="mr-1 text-[17px] font-semibold text-[var(--ds-gray-1000)]">{bookYear} book</h1>
        <div className="w-[min(100%,280px)]">
          <Select
            aria-label="Account"
            value={accountId}
            onChange={(e) => chooseAccount(e.target.value)}
            className="h-9"
          >
            {accountOptions}
          </Select>
        </div>
        <div className="min-w-0 max-w-full">{yearChips}</div>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => setView("ledger")} title="Back to the ledger">
            <Table2 size={14} />
            Ledger
          </Button>
          <Button variant="ghost" size="sm" onClick={goToday} title="Today's page">
            <CalendarDays size={14} />
            Today
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setContentsOpen(true)} title="Contents">
            <List size={14} />
            Contents
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)} title="Page colour, paper, writing size and export">
            <Type size={14} />
            Aa
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toggleMark(cornerPage)}
            title="Bookmark this page (or click its top corner)"
            aria-pressed={markedPages.has(cornerPage)}
          >
            <Bookmark size={14} fill={markedPages.has(cornerPage) ? "currentColor" : "none"} />
            {markedPages.has(cornerPage) ? "Marked" : "Mark"}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void exportCsv()} disabled={loading}>
            <Download size={14} />
            CSV
          </Button>
          <Button size="sm" onClick={() => openTransactionModal()}>
            <Plus size={14} />
            Entry
          </Button>
        </div>
      </div>

      <div ref={stageRef} className="relative min-h-0 flex-1">
        {ready ? (
          <div className="absolute inset-0 flex items-center justify-center gap-4">
            <button
              type="button"
              className="lb-arrow"
              onClick={() => reader.current?.turn(-1)}
              disabled={index === 0}
              aria-label="Previous page"
              title="Previous page (←)"
            >
              <ChevronLeft size={26} />
            </button>
            <div
              className="lb-book"
              style={{ width: layout.geom.w * step, height: layout.geom.h }}
            >
              <div className={cn("lb-cover", !layout.spread && "single")} />
              <div className={cn("lb-block", !layout.spread && "single")} />
              {readerEl}
            </div>
            <button
              type="button"
              className="lb-arrow"
              onClick={() => reader.current?.turn(1)}
              disabled={index + step >= pages.length}
              aria-label="Next page"
              title="Next page (→)"
            >
              <ChevronRight size={26} />
            </button>
          </div>
        ) : (
          <BookLoading />
        )}
      </div>

      <div className="mx-auto w-full max-w-[720px] px-6 pb-4 pt-1">
        {slider}
        <div className="flex items-center justify-between gap-3 text-[11.5px] text-[var(--ds-gray-700)]">
          <span>{pageLabel}</span>
          <span className="truncate text-[var(--ds-gray-900)]">{here}</span>
          <span>{progress}%</span>
        </div>
      </div>
      {sheets}
    </div>
  );
}

/* ---------------------------------------------------------------- helpers */

function describePage(page: BookPage | undefined): string {
  if (!page) return "";
  if (page.kind === "title") return "Title page";
  if (page.kind === "balances") return "Closing balances";
  const date = `${weekday(page.date, "short")}, ${longDate(page.date)}`;
  return page.parts > 1 ? `${date} · ${page.part}/${page.parts}` : date;
}

function BookLoading() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="lb-paper h-[min(70%,560px)] w-[min(80%,400px)] animate-pulse rounded-[2px] opacity-70" />
    </div>
  );
}

/** Kindle's contents panel: every day in the book with its page numbers. */
function ContentsDrawer({
  open,
  onClose,
  pages,
  current,
  step,
  today,
  marked,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  pages: BookPage[];
  current: number;
  step: number;
  today: string;
  marked: Set<number>;
  onPick: (index: number) => void;
}) {
  const bookmarks = [...marked].sort((a, b) => a - b);
  const items = useMemo(() => {
    const out: Array<{
      key: string;
      label: string;
      sub: string;
      month: string | null;
      first: number;
      last: number;
      isToday: boolean;
    }> = [];
    pages.forEach((page, i) => {
      if (page.kind === "title") {
        out.push({ key: "title", label: "Title page", sub: "", month: null, first: i, last: i, isToday: false });
        return;
      }
      if (page.part > 1) {
        out[out.length - 1].last = i;
        return;
      }
      if (page.kind === "balances") {
        out.push({ key: page.key, label: "Closing balances", sub: "", month: null, first: i, last: i, isToday: false });
        return;
      }
      const total = [...pages.slice(i, i + page.parts)]
        .flatMap((p) => (p.kind === "day" ? p.lines : []))
        .find((l) => l.kind === "total");
      const entries = pages
        .slice(i, i + page.parts)
        .flatMap((p) => (p.kind === "day" ? p.lines : []))
        .filter((l) => l.kind === "entry").length;
      const out$ = total && total.kind === "total" ? total.moneyOut : 0;
      out.push({
        key: page.key,
        label: `${weekday(page.date, "short")}, ${longDate(page.date)}`,
        sub: entries
          ? `${entries} ${entries === 1 ? "entry" : "entries"}${out$ > 0.005 ? ` · out ${formatNumber(out$, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""}`
          : "Nothing written yet",
        month: page.date.slice(0, 7),
        first: i,
        last: i,
        isToday: page.date === today,
      });
    });
    return out;
  }, [pages, today]);

  const shownLast = current + step - 1;
  let lastMonth: string | null = null;

  return (
    <Drawer open={open} onClose={onClose} title="Contents" side="left">
      {bookmarks.length ? (
        <div className="-mx-2 mb-2 border-b border-[color:color-mix(in_srgb,var(--ds-gray-1000)_10%,transparent)] pb-2">
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">
            Bookmarks
          </p>
          {bookmarks.map((i) => (
            <button
              key={i}
              type="button"
              onClick={() => onPick(i)}
              className="flex w-full items-center gap-2.5 rounded-[10px] px-2 py-2 text-left hover:bg-[var(--ds-gray-100)] ds-focus"
            >
              <Bookmark size={14} fill="currentColor" className="shrink-0 text-[var(--ds-gray-900)]" />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[var(--ds-gray-1000)]">
                {describePage(pages[i])}
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-[var(--ds-gray-700)]">{`p. ${i + 1}`}</span>
            </button>
          ))}
        </div>
      ) : null}
      <ol className="-mx-2 space-y-0.5">
        {items.map((item) => {
          const active = item.first <= shownLast && item.last >= current;
          const header =
            item.month && item.month !== lastMonth ? item.month : null;
          if (item.month) lastMonth = item.month;
          return (
            <li key={item.key}>
              {header ? (
                <p className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">
                  {new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${header}-15T12:00:00Z`))}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => onPick(item.first)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-[10px] px-2 py-2 text-left ds-focus",
                  active
                    ? "bg-[var(--ds-gray-100)]"
                    : "hover:bg-[var(--ds-gray-100)]",
                )}
                aria-current={active ? "page" : undefined}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 truncate text-[13.5px] font-medium text-[var(--ds-gray-1000)]">
                    {item.label}
                    {item.isToday ? (
                      <span className="rounded-full bg-[var(--ds-gray-1000)] px-1.5 py-px text-[10px] font-semibold text-[var(--ds-primary-foreground)]">
                        Today
                      </span>
                    ) : null}
                  </span>
                  {item.sub ? (
                    <span className="block truncate text-[11.5px] text-[var(--ds-gray-700)]">{item.sub}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-[var(--ds-gray-700)]">
                  {item.first === item.last ? `p. ${item.first + 1}` : `pp. ${item.first + 1}–${item.last + 1}`}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </Drawer>
  );
}
