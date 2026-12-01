"use client";

import type { CSSProperties, ReactNode } from "react";
import { pageGeometry, type PageGeom } from "./ledger-page";

/** One side of a sheet. Same size as the 2026 notebook. It never grows. */
export const NOTEBOOK_W = 860;
export const NOTEBOOK_H = 1147;

/** Same cloth colours as the year-books in the other notebook. */
const COVER_HUES = [210, 350, 160, 28, 265, 190, 5];

export function notebookGeometry(size = 1, fontScale = 1): PageGeom {
  return pageGeometry(NOTEBOOK_W, NOTEBOOK_H, false, size, fontScale);
}

/** How large the sheet can be drawn and still sit in the space around it. */
export function notebookScale(width: number, height: number, gutter = 72) {
  if (width < 40 || height < 40) return 0.45;
  return Math.max(
    0.32,
    Math.min((width - gutter) / NOTEBOOK_W, (height - 8) / NOTEBOOK_H, 1),
  );
}

export function NotebookFrame({
  year,
  scale,
  children,
  onTap,
}: {
  year: number;
  scale: number;
  children: ReactNode;
  onTap?: (tap: string) => void;
}) {
  const hue = COVER_HUES[((year % 7) + 7) % 7];
  const s = scale;
  return (
    <div className="lb-nb-host">
      <div
        className="lb-nb-book"
        style={{
          width: NOTEBOOK_W * s,
          height: NOTEBOOK_H * s,
          ["--cover" as string]: `hsl(${hue} 26% 17%)`,
          ["--cover-dark" as string]: `hsl(${hue} 30% 9%)`,
        }}
      >
        <div className="lb-nb-cover" />
        <div className="lb-nb-block" />
        <div className="lb-nb-leaf">
          <div
            className="lb-nb-face"
            onClick={(event) => {
              const el = (event.target as HTMLElement).closest("[data-tap]");
              const tap = el?.getAttribute("data-tap");
              if (tap) onTap?.(tap);
            }}
          >
            <div className="lb-nb-zoom" style={{ zoom: s } as CSSProperties}>
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
