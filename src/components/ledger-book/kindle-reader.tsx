"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "@/lib/cn";

/**
 * Turns pages the way the Kindle app does: the page follows your finger and
 * slides off to the side over the next one (with a shadow on its edge); a
 * flick or a drag past a fifth of the page turns it, anything less springs
 * back. Tap the right edge for the next page, the left edge for the previous
 * one, the middle to show or hide the menus. On wide screens two pages show
 * side by side and turn together.
 */

export type ReaderHandle = {
  turn: (dir: 1 | -1) => void;
};

const SETTLE_MS = 300;

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export function KindleReader({
  count,
  index,
  onIndexChange,
  spread,
  pageW,
  pageH,
  renderPage,
  onTapItem,
  onTapCenter,
  onTapCorner,
  onTurn,
  keyboard = true,
  handleRef,
  className,
}: {
  count: number;
  /** first page on show (even in a spread) */
  index: number;
  onIndexChange: (index: number) => void;
  spread: boolean;
  pageW: number;
  pageH: number;
  /** `verso`: the left-hand page of a spread (null page = blank sheet) */
  renderPage: (index: number, verso: boolean) => ReactNode;
  /** a tap on something marked `data-tap="…"` */
  onTapItem?: (tap: string) => void;
  onTapCenter?: () => void;
  /** a tap in the top corner of the (right-hand) page */
  onTapCorner?: () => void;
  /** after every completed page turn */
  onTurn?: () => void;
  keyboard?: boolean;
  handleRef?: Ref<ReaderHandle>;
  className?: string;
}) {
  const step = spread ? 2 : 1;
  const W = pageW * step;
  const hasPrev = index - step >= 0;
  const hasNext = index + step < count;

  const [offset, setOffset] = useState(0);
  const [settling, setSettling] = useState(false);
  const busy = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const viewport = useRef<HTMLDivElement>(null);
  const live = useRef({ index, count, step, W, hasPrev, hasNext });
  live.current = { index, count, step, W, hasPrev, hasNext };
  const cb = useRef({ onIndexChange, onTurn, onTapItem, onTapCenter, onTapCorner });
  cb.current = { onIndexChange, onTurn, onTapItem, onTapCenter, onTapCorner };

  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** Slide to `target` px, then (optionally) land on page `commit`. */
  const settle = useCallback((target: number, commit: number | null) => {
    window.clearTimeout(timer.current);
    if (reducedMotion()) {
      busy.current = false;
      setSettling(false);
      setOffset(0);
      if (commit != null) {
        cb.current.onIndexChange(commit);
        cb.current.onTurn?.();
      }
      return;
    }
    busy.current = true;
    setSettling(true);
    setOffset(target);
    timer.current = window.setTimeout(() => {
      busy.current = false;
      // one render: the page underneath becomes the page, with no jump
      setSettling(false);
      setOffset(0);
      if (commit != null) {
        cb.current.onIndexChange(commit);
        cb.current.onTurn?.();
      }
    }, SETTLE_MS + 10);
  }, []);

  const turn = useCallback(
    (dir: 1 | -1) => {
      if (busy.current) return;
      const { index: i, count: n, step: s, W: w } = live.current;
      const to = i + dir * s;
      if (to < 0 || to >= n) {
        // the end of the book: a small bounce, like Kindle
        settle(dir === 1 ? -w * 0.04 : w * 0.04, null);
        window.setTimeout(() => settle(0, null), 120);
        return;
      }
      settle(dir === 1 ? -w : w, to);
    },
    [settle],
  );

  useImperativeHandle(handleRef, () => ({ turn }), [turn]);

  /* -------------------------------------------------------------- gestures */

  const gesture = useRef<{
    id: number;
    x0: number;
    y0: number;
    lastX: number;
    lastT: number;
    vx: number;
    dragging: boolean;
  } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (busy.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // writing on the page: don't steal the drag for a page turn
    if ((e.target as HTMLElement).closest("textarea, input, [contenteditable='true']")) return;
    gesture.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      lastX: e.clientX,
      lastT: performance.now(),
      vx: 0,
      dragging: false,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (!g.dragging) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        g.dragging = true;
        viewport.current?.setPointerCapture(e.pointerId);
      } else if (Math.abs(dy) > 14) {
        gesture.current = null;
        return;
      } else {
        return;
      }
    }
    const now = performance.now();
    const dt = now - g.lastT;
    if (dt > 0) g.vx = 0.7 * ((e.clientX - g.lastX) / dt) + 0.3 * g.vx;
    g.lastX = e.clientX;
    g.lastT = now;
    const { hasPrev: p, hasNext: n, W: w } = live.current;
    let off = dx;
    if ((dx < 0 && !n) || (dx > 0 && !p)) off = dx * 0.18; // the cover won't turn
    setOffset(Math.max(-w, Math.min(w, off)));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.id !== e.pointerId) return;
    const { index: i, step: s, W: w, hasPrev: p, hasNext: n } = live.current;

    if (g.dragging) {
      const dx = e.clientX - g.x0;
      // a quick flick turns the page even if it hasn't gone far
      const stale = performance.now() - g.lastT > 90;
      const fling = !stale && Math.abs(g.vx) > 0.35 && Math.sign(g.vx) === Math.sign(dx);
      if (dx < 0 && n && (dx < -w * 0.2 || fling)) settle(-w, i + s);
      else if (dx > 0 && p && (dx > w * 0.2 || fling)) settle(w, i - s);
      else settle(0, null);
      return;
    }

    // a tap
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea, label")) return;
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const f = (e.clientX - rect.left) / rect.width;
    const item = target.closest<HTMLElement>("[data-tap]")?.dataset.tap;
    const touch = e.pointerType !== "mouse";
    if (cb.current.onTapCorner && rect.right - e.clientX < 56 && e.clientY - rect.top < 56) {
      // Kindle: the top corner of the page sets or lifts a bookmark
      cb.current.onTapCorner();
    } else if (touch) {
      // Kindle: left strip back, right strip forward, middle for the menus
      if (f < 0.2) turn(-1);
      else if (f > 0.8) turn(1);
      else if (item) cb.current.onTapItem?.(item);
      else cb.current.onTapCenter?.();
    } else if (item) {
      cb.current.onTapItem?.(item);
    } else if (f < 0.12) {
      turn(-1);
    } else if (f > 0.88) {
      turn(1);
    } else {
      cb.current.onTapCenter?.();
    }
  };

  const onPointerCancel = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.dragging) settle(0, null);
  };

  /* ------------------------------------------------------ keys and wheel */

  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        t?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")
      ) {
        return;
      }
      const { count: n, step: s } = live.current;
      if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !t?.closest("button"))) {
        turn(1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        turn(-1);
      } else if (e.key === "Home") {
        cb.current.onIndexChange(0);
      } else if (e.key === "End") {
        const last = n - 1;
        cb.current.onIndexChange(last - (last % s));
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboard, turn]);

  const wheel = useRef({ sum: 0, lockUntil: 0 });
  const onWheel = (e: React.WheelEvent) => {
    const now = performance.now();
    if (now < wheel.current.lockUntil) return;
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheel.current.sum += d;
    if (Math.abs(wheel.current.sum) > 60) {
      turn(wheel.current.sum > 0 ? 1 : -1);
      wheel.current = { sum: 0, lockUntil: now + 480 };
    }
  };

  /* ---------------------------------------------------------------- views */

  const views: Array<{ i: number; role: "prev" | "cur" | "next" }> = [];
  if (hasPrev) views.push({ i: index - step, role: "prev" });
  views.push({ i: index, role: "cur" });
  if (hasNext) views.push({ i: index + step, role: "next" });

  const still = offset === 0 && !settling;

  return (
    <div
      ref={viewport}
      className={cn("lb-viewport", className)}
      style={{ width: W, height: pageH }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onWheel={onWheel}
      role="region"
      aria-roledescription="book"
      aria-label={`Page ${index + 1}${spread && index + 1 < count ? `–${index + 2}` : ""} of ${count}`}
    >
      {views.map(({ i, role }) => {
        let x = 0;
        let moving = false;
        let hidden = false;
        if (role === "prev") {
          x = -W + Math.max(0, offset);
          moving = offset > 0;
          hidden = still || offset < 0;
        } else if (role === "cur") {
          x = offset < 0 || !hasPrev ? offset : 0;
          moving = x !== 0;
        } else {
          hidden = still || offset > 0;
        }
        return (
          <div
            key={i}
            className={cn(
              "lb-view",
              `is-${role}`,
              moving && "is-moving",
              hidden && "is-hidden",
              settling && "is-settling",
            )}
            style={{ transform: `translate3d(${x}px,0,0)` }}
            aria-hidden={role !== "cur"}
            inert={role !== "cur" ? true : undefined}
          >
            {spread ? (
              <>
                {renderPage(i, true)}
                {renderPage(i + 1, false)}
                <div className="lb-spine" style={{ left: pageW }} />
              </>
            ) : (
              renderPage(i, false)
            )}
          </div>
        );
      })}
    </div>
  );
}
