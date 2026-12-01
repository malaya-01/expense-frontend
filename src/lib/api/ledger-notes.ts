import { api, unwrap } from "./client";
import { isOnline } from "@/lib/offline/network";

/**
 * Notes written at the foot of ledger pages. Kept on the device first (so
 * they work offline and appear instantly), then saved to the server; a note
 * that couldn't be sent stays marked `pending` and is sent next time.
 */

export type LedgerNoteMap = Record<string, { body: string; pending?: boolean }>;

const KEY = "opal.ledger.notes.";

function readLocal(book: string): LedgerNoteMap {
  try {
    return JSON.parse(localStorage.getItem(KEY + book) || "{}") as LedgerNoteMap;
  } catch {
    return {};
  }
}

function writeLocal(book: string, notes: LedgerNoteMap) {
  try {
    localStorage.setItem(KEY + book, JSON.stringify(notes));
  } catch {
    /* storage full or private mode: the server copy still holds it */
  }
}

async function push(book: string, pageKey: string, body: string) {
  const res = await api.put("/ledger-notes", { book, page_key: pageKey, body });
  unwrap(res);
}

/** This device's notes for a book, straight away. */
export function localLedgerNotes(book: string): LedgerNoteMap {
  return readLocal(book);
}

/**
 * The server's notes merged over this device's (a note still waiting to be
 * sent wins), then any waiting notes are sent.
 */
export async function syncLedgerNotes(book: string): Promise<LedgerNoteMap> {
  const local = readLocal(book);
  if (!isOnline()) return local;
  const rows = unwrap<Array<{ page_key: string; body: string }>>(
    await api.get("/ledger-notes", { params: { book } }),
  );
  const merged: LedgerNoteMap = {};
  for (const [k, v] of Object.entries(local)) if (v.pending) merged[k] = v;
  for (const row of rows) if (!merged[row.page_key]) merged[row.page_key] = { body: row.body };
  for (const [k, v] of Object.entries(merged)) {
    if (!v.pending) continue;
    try {
      await push(book, k, v.body);
      merged[k] = { body: v.body };
    } catch {
      /* try again next time */
    }
  }
  for (const [k, v] of Object.entries(merged)) if (!v.body && !v.pending) delete merged[k];
  writeLocal(book, merged);
  return merged;
}

/** Write one page's note on this device now and send it to the server. */
export async function saveLedgerNote(book: string, pageKey: string, body: string) {
  const notes = readLocal(book);
  notes[pageKey] = { body, pending: true };
  writeLocal(book, notes);
  if (!isOnline()) return;
  try {
    await push(book, pageKey, body);
    const now = readLocal(book);
    if (now[pageKey]?.body === body) {
      if (body) now[pageKey] = { body };
      else delete now[pageKey];
      writeLocal(book, now);
    }
  } catch {
    /* stays pending */
  }
}
