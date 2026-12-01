"use client";

import type { CSSProperties, ReactNode } from "react";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatNumber, getFormatSettings } from "@/lib/format";
import {
  lineSpan,
  noteKeyOf,
  type BookLine,
  type BookPage,
  type BookSummary,
} from "@/lib/ledger/book";

/* -------------------------------------------------------------- geometry */

/**
 * Everything on a page has a fixed height, so the number of ruled lines a
 * page holds is known before anything is drawn. Text never makes a page
 * longer: a page holds `capacity` lines and no more.
 */
export type PageGeom = {
  w: number;
  h: number;
  lh: number;
  hand: number;
  titleSize: number;
  padTop: number;
  padBottom: number;
  padOuter: number;
  padBind: number;
  head: number;
  gap: number;
  colHead: number;
  foot: number;
  capacity: number;
  /** printed lines in the notes box at the foot of the page */
  notesLines: number;
  notesHead: number;
  /** width the notes are written in (the page inside its margins) */
  inner: number;
  /** 3 = a very narrow sheet, 4 = an A4 leaf, 5 = a wide leaf with a time column */
  columns: 3 | 4 | 5;
  narrow: boolean;
  grid: string;
};

/**
 * `size` scales the handwriting and the ruling with it (Kindle's text size);
 * `fontScale` evens out the chosen font's natural size and moves nothing.
 */
export function pageGeometry(w: number, h: number, compact: boolean, size = 1, fontScale = 1): PageGeom {
  const tall = h >= 900;
  const lh = Math.round((compact ? 27 : tall ? 31 : 28) * size);
  const base = (compact ? 22 : tall ? 25 : 23) * size;
  const hand = Math.round(base * fontScale);
  const padTop = compact ? 14 : 26;
  const padBottom = compact ? 6 : 14;
  const padOuter = compact ? 14 : 28;
  const padBind = compact ? 18 : 40;
  const head = compact ? 50 : 60;
  const gap = 6;
  const colHead = compact ? 22 : 24;
  const foot = compact ? 26 : 30;
  const inner = w - padOuter - padBind;
  // An A4 leaf is about this wide once the margins are in, so the day's
  // writing keeps its own column instead of being squeezed to a few letters.
  const columns: 3 | 4 | 5 = inner < 360 ? 3 : inner < 680 ? 4 : 5;
  const narrow = columns === 3;
  const amt = Math.round(
    Math.min(base * (columns === 5 ? 3.4 : 3.6), inner * (columns === 3 ? 0.26 : columns === 4 ? 0.2 : 0.16)),
  );
  const bal = Math.round(amt * (columns === 3 ? 1 : 1.08));
  const time = Math.round(Math.min(base * 2.1, inner * 0.12));
  const notesLines = compact ? 2 : tall ? 3 : 2;
  const notesHead = compact ? 20 : 22;
  const capacity = Math.floor(
    (h - padTop - head - gap - colHead - gap - notesHead - notesLines * lh - gap - foot - padBottom) / lh,
  );
  return {
    w,
    h,
    lh,
    hand,
    titleSize: compact ? 22 : tall ? 30 : 26,
    padTop,
    padBottom,
    padOuter,
    padBind,
    head,
    gap,
    colHead,
    foot,
    capacity,
    notesLines,
    notesHead,
    inner,
    columns,
    narrow,
    grid:
      columns === 5
        ? `${time}px minmax(0,1fr) ${amt}px ${amt}px ${bal}px`
        : columns === 4
          ? `minmax(0,1fr) ${amt}px ${amt}px ${bal}px`
          : `minmax(0,1fr) ${amt}px ${bal}px`,
  };
}

/* ------------------------------------------------------------ formatting */

function money(n: number) {
  return formatNumber(Math.abs(n), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** A ledger amount: blank when zero. */
function amt(n: number) {
  return Math.abs(n) < 0.005 ? "" : money(n);
}

/** A balance: brackets and red ink when negative. */
function Bal({ n }: { n: number }) {
  const neg = n < -0.005;
  return <span className={cn(neg && "lb-neg")}>{neg ? `(${money(n)})` : money(n)}</span>;
}

function noonUTC(date: string) {
  return new Date(`${date}T12:00:00Z`);
}

export function longDate(date: string) {
  try {
    return new Intl.DateTimeFormat(getFormatSettings().locale || undefined, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(noonUTC(date));
  } catch {
    return date;
  }
}

export function weekday(date: string, style: "long" | "short" = "long") {
  try {
    return new Intl.DateTimeFormat(getFormatSettings().locale || undefined, {
      weekday: style,
      timeZone: "UTC",
    }).format(noonUTC(date));
  } catch {
    return "";
  }
}

/* ------------------------------------------------------------------ page */

export type PageProps = {
  page: BookPage | null;
  geom: PageGeom;
  summary: BookSummary;
  /** left-hand page of a spread: the binding is on its right */
  verso?: boolean;
  pageNo: number;
  pageCount: number;
  owner: string;
  periodText: string;
  today: string;
  /** a bookmark ribbon lies in this page */
  marked?: boolean;
  onWrite?: () => void;
  /** what's written in the page's notes box */
  note?: string;
  /** write in the notes box in place */
  onNote?: (v: string) => void;
  /** instead: a tap on the notes box opens it (`notes:<key>`) */
  noteTap?: boolean;
  /** writing was refused: the notes box is full */
  onNoteFull?: () => void;
};

export function LedgerPaper(props: PageProps) {
  const { page, geom, verso, summary } = props;
  const style: CSSProperties = {
    width: geom.w,
    height: geom.h,
    paddingTop: geom.padTop,
    paddingBottom: geom.padBottom,
    paddingLeft: verso ? geom.padOuter : geom.padBind,
    paddingRight: verso ? geom.padBind : geom.padOuter,
    ["--lb-lh" as string]: `${geom.lh}px`,
    ["--lb-hand-size" as string]: `${geom.hand}px`,
    ["--lb-grid" as string]: geom.grid,
  };
  const kicker = `${APP_NAME} · Ledger · ${summary.title}`;

  // A blank sheet (the back of the last page in a spread).
  if (!page) {
    return <div className="lb-paper" style={style} aria-hidden />;
  }

  const ribbon = props.marked ? <span className="lb-ribbon" aria-label="Bookmarked" /> : null;

  if (page.kind === "title") {
    return (
      <article className={cn("lb-paper", verso && "is-verso", props.marked && "is-marked")} style={style}>
        <TitlePage {...props} />
        <Foot geom={geom} pageNo={props.pageNo} status="" />
        {ribbon}
      </article>
    );
  }

  const isDay = page.kind === "day";
  const contd = page.part > 1;
  const title = isDay ? longDate(page.date) : "Closing balances";
  const pageOf = page.parts > 1 ? `page ${page.part} of ${page.parts}` : summary.currency;
  const meta = isDay ? (
    <>
      <b>{summary.yearLabel || props.periodText}</b>
      {page.date === props.today ? "Today" : weekday(page.date)}
      {page.parts > 1 ? ` · ${page.part}/${page.parts}` : ""}
    </>
  ) : (
    <>
      <b>{summary.yearLabel || props.periodText}</b>
      {pageOf}
    </>
  );
  const status = page.part < page.parts
    ? "Continued overleaf"
    : isDay && page.date === props.today
      ? "Today"
      : "";

  const cols = isDay
    ? geom.columns === 5
      ? ["Time", "Particulars", summary.labels.in, summary.labels.out, summary.labels.balance]
      : geom.columns === 4
        ? ["Particulars", summary.labels.in, summary.labels.out, summary.labels.balance]
        : ["Particulars", "Amount", summary.labels.balance]
    : geom.columns === 5
      ? ["", "Account", "Increase", "Decrease", "Closing"]
      : geom.columns === 4
        ? ["Account", "Increase", "Decrease", "Closing"]
        : ["Account", "Change", "Closing"];

  return (
    <article className={cn("lb-paper", verso && "is-verso", props.marked && "is-marked")} style={style}>
      <header className="lb-head" style={{ height: geom.head }}>
        <div className="min-w-0">
          <div className="lb-kicker">{kicker}</div>
          <div className="lb-title" style={{ fontSize: geom.titleSize }}>
            {title}
            {contd ? <small>contd.</small> : null}
          </div>
        </div>
        <div className="lb-meta">{meta}</div>
      </header>
      <div style={{ height: geom.gap }} />
      <div className="lb-table">
        <div className="lb-rules lb-cols" aria-hidden>
          {cols.map((_, i) => (
            <span
              key={i}
              className={cn(
                geom.columns === 5 ? i === 0 && "lb-margin-r" : i === 0 && "lb-margin-l",
              )}
            />
          ))}
        </div>
        <div className="lb-cols lb-colhead" style={{ height: geom.colHead }}>
          {cols.map((label, i) => (
            <span key={i} className={cn(i >= cols.length - (geom.columns === 3 ? 2 : 3) && "r")}>
              {label}
            </span>
          ))}
        </div>
        <div className="lb-lines" style={{ top: geom.colHead }}>
          {page.lines.map((line, i) => (
            <Line key={i} line={line} geom={geom} summary={summary} onWrite={props.onWrite} />
          ))}
        </div>
      </div>
      <div style={{ height: geom.gap }} />
      <NotesBox
        geom={geom}
        value={props.note ?? ""}
        onChange={props.onNote}
        tapKey={props.noteTap ? `notes:${noteKeyOf(page)}` : undefined}
        onFull={props.onNoteFull}
      />
      <div style={{ height: geom.gap }} />
      <Foot geom={geom} pageNo={props.pageNo} status={status} />
      {ribbon}
    </article>
  );
}

/* ---------------------------------------------------------------- notes */

/**
 * The notes box at the foot of a page: a few printed lines and no more. It is
 * written in place (`onChange`) or, on a phone, opened in a sheet by a tap
 * (`tapKey`), so the keyboard never covers the page.
 */
function NotesBox({
  geom,
  value,
  onChange,
  tapKey,
  onFull,
}: {
  geom: PageGeom;
  value: string;
  onChange?: (v: string) => void;
  tapKey?: string;
  onFull?: () => void;
}) {
  const height = geom.notesLines * geom.lh;
  return (
    <section className="lb-notes" style={{ height: geom.notesHead + height }}>
      <div className="lb-notes-head" style={{ height: geom.notesHead }}>
        Notes
      </div>
      {onChange ? (
        <NoteArea lines={geom.notesLines} value={value} onChange={onChange} onFull={onFull} />
      ) : (
        <div
          className={cn("lb-note-area", tapKey && "lb-tap", !value && "is-empty")}
          style={{ height }}
          data-tap={tapKey}
          title={tapKey ? "Write a note on this page" : undefined}
        >
          {value || (tapKey ? "Tap to write a note…" : "")}
        </div>
      )}
    </section>
  );
}

/** True if the text still fits on the printed lines. */
function fits(el: HTMLTextAreaElement) {
  return el.scrollHeight <= el.clientHeight + 1;
}

/**
 * Lined writing space that, like paper, stops taking letters when its lines
 * are full (rubbing out is always allowed). Sized by the page's CSS variables,
 * so it must sit inside an `lb-root` page or a box that sets them.
 */
export function NoteArea({
  lines,
  value,
  onChange,
  onFull,
  autoFocus,
  className,
}: {
  lines: number;
  value: string;
  onChange: (v: string) => void;
  onFull?: () => void;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <textarea
      className={cn("lb-note-area", className)}
      style={{ height: `calc(${lines} * var(--lb-lh))` }}
      rows={lines}
      value={value}
      autoFocus={autoFocus}
      placeholder="Write a note…"
      aria-label="Notes on this page"
      spellCheck={false}
      onChange={(e) => {
        const next = e.currentTarget.value;
        if (next.length <= value.length || fits(e.currentTarget)) onChange(next);
        else onFull?.();
      }}
    />
  );
}

function Foot({ geom, pageNo, status }: { geom: PageGeom; pageNo: number; status: string }) {
  return (
    <footer className={cn("lb-foot", geom.narrow && status && "is-short")} style={{ height: geom.foot }}>
      <span>{status}</span>
      {geom.narrow && status ? null : <span>{APP_TAGLINE}</span>}
      <span className="lb-num">{pageNo}</span>
    </footer>
  );
}

/* ----------------------------------------------------------------- lines */

/** Grid placement: column `from` (1-based) spanning `span` columns, on row `row`. */
function at(from: number, span = 1, row = 1): CSSProperties {
  return { gridColumn: `${from} / span ${span}`, gridRow: row };
}

function Line({
  line,
  geom,
  summary,
  onWrite,
}: {
  line: BookLine;
  geom: PageGeom;
  summary: BookSummary;
  onWrite?: () => void;
}) {
  const n = geom.columns === 3;
  // 5: time | particulars | in | out | balance
  // 4: particulars | in | out | balance (an A4 leaf)
  // 3: particulars | amount | balance
  const P = geom.columns === 5 ? 2 : 1;
  const IN = geom.columns === 5 ? 3 : 2;
  const OUT = geom.columns === 5 ? 4 : geom.columns === 4 ? 3 : 2;
  const BAL = geom.columns;
  const detailSpan = geom.columns === 3 ? 2 : 3;
  const height = lineSpan(line) * geom.lh;

  const amounts = (moneyIn: number, moneyOut: number): ReactNode =>
    n ? (
      <span className={cn("lb-hand lb-amt", moneyIn > moneyOut && "in")} style={at(IN)}>
        <span>
          {Math.abs(moneyIn - moneyOut) < 0.005
            ? ""
            : `${moneyIn > moneyOut ? "+" : "−"}${money(moneyIn - moneyOut)}`}
        </span>
      </span>
    ) : (
      <>
        <span className="lb-hand lb-amt in" style={at(IN)}>
          <span>{amt(moneyIn)}</span>
        </span>
        <span className="lb-hand lb-amt" style={at(OUT)}>
          <span>{amt(moneyOut)}</span>
        </span>
      </>
    );

  switch (line.kind) {
    case "opening":
      return (
        <div className="lb-line" style={{ height }}>
          <span className="lb-hand soft" style={at(P, geom.columns === 3 ? 1 : 3)}>
            <span className="lb-trunc">{line.label || summary.labels.opening}</span>
          </span>
          <span className="lb-hand lb-amt" style={at(BAL)}>
            <Bal n={line.balance} />
          </span>
        </div>
      );
    case "bf":
    case "cf":
      return (
        <div className={cn("lb-line", line.kind === "cf" && "is-cf")} style={{ height }}>
          <span className="lb-hand" style={at(P)}>
            <span className="lb-trunc">
              {line.kind === "bf" ? "Brought forward" : "Carried forward"}
            </span>
          </span>
          {amounts(line.moneyIn, line.moneyOut)}
          <span className="lb-hand lb-amt" style={at(BAL)}>
            <Bal n={line.balance} />
          </span>
        </div>
      );
    case "total":
      return (
        <div className="lb-line is-total" style={{ height }}>
          <span style={at(P)}>
            <span className="lb-print-label">Day total</span>
          </span>
          {amounts(line.moneyIn, line.moneyOut)}
          <span className="lb-hand lb-amt" style={at(BAL)}>
            <span>
              <Bal n={line.balance} />
            </span>
          </span>
        </div>
      );
    case "blank-day":
      return (
        <div className="lb-line" style={{ height }}>
          <span style={at(P, detailSpan)}>
            {onWrite ? (
              <button type="button" className="lb-write" onClick={onWrite}>
                + Write today&apos;s first entry
              </button>
            ) : (
              <span className="lb-hand soft">Nothing written yet.</span>
            )}
          </span>
        </div>
      );
    case "entry": {
      const e = line.entry;
      const pending = (e.tx as { _pending?: boolean })._pending;
      const failed = (e.tx as { _sync_failed?: boolean })._sync_failed;
      const detail = [
        e.detail,
        e.moved ? `moved ${money(e.moved)}` : "",
        geom.columns === 5 ? "" : e.time,
      ]
        .filter(Boolean)
        .join(" · ");
      return (
        <div
          className="lb-line lb-tap"
          style={{ height }}
          data-tap={`entry:${e.tx.id}`}
          title="Open this entry"
        >
          {geom.columns === 5 ? (
            <span className="lb-hand soft" style={at(1)}>
              {e.time}
            </span>
          ) : null}
          <span className="lb-hand" style={at(P)}>
            <span className="lb-trunc">{e.title}</span>
            {failed ? (
              <span className="lb-pending" style={{ color: "var(--lb-ink-red)" }}>not synced</span>
            ) : pending ? (
              <span className="lb-pending">unsynced</span>
            ) : null}
          </span>
          {amounts(e.moneyIn, e.moneyOut)}
          <span className="lb-hand lb-amt" style={at(BAL)}>
            <Bal n={e.balance} />
          </span>
          <span className="lb-hand soft" style={at(P, detailSpan, 2)}>
            <span className="lb-trunc">{detail}</span>
          </span>
        </div>
      );
    }
    case "account": {
      const r = line.row;
      const sign = r.liability ? "−" : "";
      const change = r.increases - r.decreases;
      return (
        <div
          className="lb-line lb-tap"
          style={{ height }}
          data-tap={`account:${r.account.id}`}
          title="Open this account's book"
        >
          <span className="lb-hand" style={at(P)}>
            <span className="lb-trunc">{r.account.name}</span>
          </span>
          {n ? (
            <span className={cn("lb-hand lb-amt", change > 0 && "in")} style={at(IN)}>
              {Math.abs(change) < 0.005 ? "" : `${change > 0 ? "+" : "−"}${money(change)}`}
            </span>
          ) : (
            <>
              <span className="lb-hand lb-amt in" style={at(IN)}>{amt(r.increases)}</span>
              <span className="lb-hand lb-amt" style={at(OUT)}>{amt(r.decreases)}</span>
            </>
          )}
          <span className={cn("lb-hand lb-amt", r.liability && "lb-neg")} style={at(BAL)}>
            {sign}
            {money(r.closing)}
          </span>
          <span className="lb-hand soft" style={at(P, detailSpan, 2)}>
            <span className="lb-trunc">
              {`${r.wording} · ${r.account.currency} · opened at ${sign}${money(r.opening)}`}
            </span>
          </span>
        </div>
      );
    }
    case "networth":
      return (
        <div className="lb-line is-networth" style={{ height }}>
          <span style={at(P, detailSpan)}>
            <span className="lb-print-label">
              Net worth
              <small>{`${line.currency} · from ${line.opening < 0 ? "−" : ""}${money(line.opening)}`}</small>
            </span>
          </span>
          <span className="lb-hand lb-amt" style={at(BAL)}>
            <span>
              <Bal n={line.closing} />
            </span>
          </span>
        </div>
      );
  }
}

/* ------------------------------------------------------------ title page */

function TitlePage({ geom, summary, owner, pageCount }: PageProps) {
  const compact = geom.h < 640;
  const s = summary;
  const year = s.yearLabel || "—";
  return (
    <div className="lb-title-page" style={{ gap: compact ? 8 : 14 }}>
      <div className="lb-kicker text-center">{APP_NAME}</div>
      <div className="lb-big" style={{ fontSize: Math.min(geom.titleSize * 1.35, geom.w / 9) }}>
        LEDGER
      </div>
      <div className="lb-year" style={{ fontSize: Math.min(geom.titleSize * 2.1, geom.w / 5) }}>
        {year}
      </div>
      <div className="lb-double" />
      <div className="lb-field">
        <span className="lb-label">Book</span>
        <span className="lb-hand" style={{ fontSize: geom.hand * 1.15 }}>{s.title}</span>
      </div>
      <div className="lb-field">
        <span className="lb-label">Kept by</span>
        <span className="lb-hand" style={{ fontSize: geom.hand }}>{owner || "—"}</span>
      </div>
      <p className="lb-span">
        {`1 January – 31 December ${year}`}
        {s.openedOn ? ` · from ${longDate(s.openedOn)}` : ""}
      </p>
      <div className="lb-box" style={{ ["--lb-hand-size" as string]: `${geom.hand}px` }}>
        <Row label={`${s.labels.opening}`} value={<Bal n={s.opening} />} />
        <Row label={`${s.labels.in}`} value={<span className="text-[color:var(--lb-ink-green)]">{money(s.moneyIn)}</span>} />
        <Row label={`${s.labels.out}`} value={money(s.moneyOut)} />
        {s.moved > 0.005 && !compact ? (
          <Row label="Moved between accounts" value={money(s.moved)} />
        ) : null}
        <Row label={`${s.labels.closing}`} value={<Bal n={s.closing} />} />
        <Row
          label="Entries · days · pages"
          value={`${s.entries} · ${s.days} · ${pageCount}`}
        />
      </div>
      <div className="lb-hint">{`Amounts in ${s.currency}`}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="lb-box-row">
      <span className="lb-label">{label}</span>
      <span className="lb-hand lb-amt">{value}</span>
    </div>
  );
}
