import { api, unwrap } from "./client";
import { isOnline } from "@/lib/offline/network";

/**
 * Each calendar year is its own book. Notes live in `ledger_books` /
 * `ledger_book_notes` on the server. This device keeps a copy so a page can
 * be written offline and sent the next time it is online.
 */

export type LedgerNoteMap = Record<string, { body: string; pending?: boolean }>;

export type LedgerBookRecord = {
  id: string;
  year: number;
  scope: string;
  updated_at: string;
};

const KEY = "opal.ledger.notes.";

function storageKey(scope: string, year: number) {
  return `${KEY}${scope}.${year}`;
}

function readRaw(key: string): LedgerNoteMap {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") as LedgerNoteMap;
  } catch {
    return {};
  }
}

function readLocal(scope: string, year: number): LedgerNoteMap {
  return readRaw(storageKey(scope, year));
}

function writeLocal(scope: string, year: number, notes: LedgerNoteMap) {
  try {
    localStorage.setItem(storageKey(scope, year), JSON.stringify(notes));
  } catch {
    /* storage full or private mode: the server copy still holds it */
  }
}

/** Notes saved before a year was its own book, keyed only by account. */
function legacyNotes(scope: string): LedgerNoteMap {
  return readRaw(KEY + scope);
}

function yearOfKey(pageKey: string) {
  const match = /^(\d{4})-\d{2}-\d{2}#/.exec(pageKey);
  return match ? Number(match[1]) : null;
}

async function push(scope: string, year: number, pageKey: string, body: string) {
  const res = await api.put("/ledger-notes", {
    book: scope,
    year,
    page_key: pageKey,
    body,
  });
  unwrap(res);
}

/** This device's notes for one year's book, straight away. */
export function localLedgerNotes(scope: string, year: number): LedgerNoteMap {
  const notes = readLocal(scope, year);
  for (const [pageKey, note] of Object.entries(legacyNotes(scope))) {
    if (yearOfKey(pageKey) === year && note.body && !notes[pageKey]) {
      notes[pageKey] = note;
    }
  }
  return notes;
}

export async function listLedgerBooks(scope: string): Promise<LedgerBookRecord[]> {
  if (!isOnline()) return [];
  const rows = unwrap<LedgerBookRecord[]>(
    await api.get("/ledger-notes/books", { params: { book: scope } }),
  );
  return Array.isArray(rows) ? rows : [];
}

/** Record that this year has been opened as a book. */
export async function ensureLedgerBook(scope: string, year: number) {
  if (!isOnline()) return null;
  return unwrap<LedgerBookRecord>(
    await api.put("/ledger-notes/books", { book: scope, year }),
  );
}

/**
 * The server's notes for this year, merged over anything still waiting to be
 * sent. Older notes that were kept without a year are filed into that year.
 */
export async function syncLedgerNotes(scope: string, year: number): Promise<LedgerNoteMap> {
  const local = localLedgerNotes(scope, year);
  const legacy = legacyNotes(scope);
  for (const [pageKey, note] of Object.entries(legacy)) {
    if (yearOfKey(pageKey) !== year || !note.body) continue;
    local[pageKey] = { body: note.body, pending: true };
  }
  if (!isOnline()) return local;
  try {
    const rows = unwrap<Array<{ page_key: string; body: string }>>(
      await api.get("/ledger-notes", { params: { book: scope, year } }),
    );
    const merged: LedgerNoteMap = {};
    for (const [k, v] of Object.entries(local)) if (v.pending) merged[k] = v;
    for (const row of rows || []) {
      if (!merged[row.page_key]) merged[row.page_key] = { body: row.body };
    }
    for (const [k, v] of Object.entries(merged)) {
      if (!v.pending) continue;
      try {
        await push(scope, year, k, v.body);
        merged[k] = { body: v.body };
      } catch {
        /* try again next time */
      }
    }
    for (const [k, v] of Object.entries(merged)) if (!v.body && !v.pending) delete merged[k];
    writeLocal(scope, year, merged);
    const left: LedgerNoteMap = {};
    for (const [pageKey, note] of Object.entries(legacy)) {
      if (yearOfKey(pageKey) === year && merged[pageKey] && !merged[pageKey].pending) continue;
      left[pageKey] = note;
    }
    try {
      if (Object.keys(left).length) localStorage.setItem(KEY + scope, JSON.stringify(left));
      else localStorage.removeItem(KEY + scope);
    } catch {
      /* ignore */
    }
    return merged;
  } catch {
    return local;
  }
}

/** Write one page's note on this device now and send it to this year's book. */
export async function saveLedgerNote(
  scope: string,
  year: number,
  pageKey: string,
  body: string,
) {
  const notes = readLocal(scope, year);
  if (body) notes[pageKey] = { body, pending: true };
  else delete notes[pageKey];
  writeLocal(scope, year, notes);
  if (!isOnline()) return;
  try {
    await push(scope, year, pageKey, body);
    const now = readLocal(scope, year);
    if ((now[pageKey]?.body || "") === body) {
      if (body) now[pageKey] = { body };
      else delete now[pageKey];
      writeLocal(scope, year, now);
    }
  } catch {
    /* stays pending */
  }
}
