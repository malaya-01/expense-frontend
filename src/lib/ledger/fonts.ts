/**
 * Fonts the ledger can be written in. The faces are self-hosted by next/font
 * (src/app/layout.tsx), each behind a CSS variable. `scale` evens out their
 * very different natural sizes, relative to Caveat; it changes the size of the
 * writing, never the ruling, so a page holds the same lines in any font.
 */
export type LedgerFont = { id: string; label: string; css: string; scale: number };

export const LEDGER_FONTS: LedgerFont[] = [
  { id: "caveat", label: "Caveat", css: "var(--font-face-hand)", scale: 1 },
  { id: "patrick-hand", label: "Patrick Hand", css: "var(--font-face-hand-patrick)", scale: 0.86 },
  { id: "kalam", label: "Kalam", css: "var(--font-face-hand-kalam)", scale: 0.8 },
  { id: "indie-flower", label: "Indie Flower", css: "var(--font-face-hand-indie)", scale: 0.85 },
  { id: "shadows", label: "Shadows Into Light", css: "var(--font-face-hand-shadows)", scale: 0.92 },
  { id: "gloria", label: "Gloria Hallelujah", css: "var(--font-face-hand-gloria)", scale: 0.73 },
  { id: "architects", label: "Architects Daughter", css: "var(--font-face-hand-architects)", scale: 0.78 },
  { id: "handlee", label: "Handlee", css: "var(--font-face-hand-handlee)", scale: 0.8 },
  { id: "nanum-pen", label: "Nanum Pen", css: "var(--font-face-hand-nanum)", scale: 1.1 },
  { id: "dancing", label: "Dancing Script", css: "var(--font-face-hand-dancing)", scale: 0.9 },
  { id: "homemade-apple", label: "Homemade Apple", css: "var(--font-face-hand-apple)", scale: 0.66 },
  { id: "just-another-hand", label: "Just Another Hand", css: "var(--font-face-hand-just)", scale: 1.1 },
  { id: "print", label: "Print (typed)", css: "var(--font-app-sans), ui-sans-serif, system-ui", scale: 0.72 },
];

export const DEFAULT_LEDGER_FONT = "caveat";

export function ledgerFont(id: string): LedgerFont {
  return LEDGER_FONTS.find((f) => f.id === id) ?? LEDGER_FONTS[0];
}
