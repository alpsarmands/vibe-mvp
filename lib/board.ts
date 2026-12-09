// Pure layout helpers for the team board (spec section 4, "Note size" and "Placement").
import type { Group } from "./types";

export type BoardVariant = "host" | "phone";

// Phone base 112 (was 96): at 360 px a 96 px note was too narrow and broke words mid-word.
const BASE: Record<BoardVariant, number> = { host: 140, phone: 112 };
const CAP: Record<BoardVariant, number> = { host: 2.4, phone: 1.8 };
const GOLDEN_ANGLE = 137.5 * (Math.PI / 180);

/** size = BASE * min(1 + 0.35 * (author_count - 1), cap). `baseScale` lets a big projector grow the base. */
export function noteSize(authorCount: number, variant: BoardVariant, baseScale = 1): number {
  const factor = Math.min(1 + 0.35 * (Math.max(1, authorCount) - 1), CAP[variant]);
  return BASE[variant] * baseScale * factor;
}

/** Sort for the board and the results: author_count desc, then vote_total desc, then text for a stable order. */
export function sortForBoard(groups: Group[]): Group[] {
  return [...groups].sort(
    (a, b) =>
      b.author_count - a.author_count ||
      b.vote_total - a.vote_total ||
      a.rep_text.localeCompare(b.rep_text) ||
      a.id.localeCompare(b.id),
  );
}

/** Results order: vote_total desc, then author_count desc. */
export function sortForResults(groups: Group[]): Group[] {
  return [...groups].sort(
    (a, b) =>
      b.vote_total - a.vote_total ||
      b.author_count - a.author_count ||
      a.rep_text.localeCompare(b.rep_text) ||
      a.id.localeCompare(b.id),
  );
}

export interface PlacedNote {
  id: string;
  size: number;
  /** Centre of the note, relative to the centre of the spiral. */
  x: number;
  y: number;
}

export interface SpiralLayout {
  notes: PlacedNote[];
  /** Width and height of the box around all notes. */
  width: number;
  height: number;
}

/**
 * Golden-angle spiral from the centre (r = k * sqrt(j), angle = j * 137.5 deg). Items must already be
 * sorted: each one takes the first spiral spot that does not overlap an earlier note, so the biggest
 * and most-voted sit in the middle. `squash` < 1 flattens the spiral into a landscape ellipse for a 16:9 screen.
 */
export function layoutSpiral(
  items: { id: string; size: number }[],
  gap: number,
  squash: number,
): SpiralLayout {
  if (items.length === 0) return { notes: [], width: 0, height: 0 };
  const average = items.reduce((sum, item) => sum + item.size, 0) / items.length;
  const k = average * 0.18;
  const placed: PlacedNote[] = [];

  for (const item of items) {
    let spot: PlacedNote | null = null;
    for (let j = placed.length === 0 ? 0 : 1; j < 4000 && !spot; j++) {
      const r = k * Math.sqrt(j);
      const angle = j * GOLDEN_ANGLE;
      const x = r * Math.cos(angle);
      const y = r * Math.sin(angle) * squash;
      const clear = placed.every((other) => {
        const reach = (other.size + item.size) / 2 + gap;
        return Math.abs(other.x - x) >= reach || Math.abs(other.y - y) >= reach;
      });
      if (clear) spot = { id: item.id, size: item.size, x, y };
    }
    // Fallback (never reached for realistic counts): stack below everything placed so far.
    placed.push(spot ?? { id: item.id, size: item.size, x: 0, y: placed.length * (item.size + gap) });
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of placed) {
    minX = Math.min(minX, n.x - n.size / 2);
    maxX = Math.max(maxX, n.x + n.size / 2);
    minY = Math.min(minY, n.y - n.size / 2);
    maxY = Math.max(maxY, n.y + n.size / 2);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    notes: placed.map((n) => ({ ...n, x: n.x - cx, y: n.y - cy })),
    width: maxX - minX,
    height: maxY - minY,
  };
}

// Sticky note colours: soft backgrounds with dark text, all above 7:1 contrast.
export const NOTE_COLORS = [
  "bg-amber-200 border-amber-300",
  "bg-sky-200 border-sky-300",
  "bg-emerald-200 border-emerald-300",
  "bg-rose-200 border-rose-300",
  "bg-violet-200 border-violet-300",
  "bg-orange-200 border-orange-300",
] as const;

/** Stable colour from the group id, so a note keeps its colour when the board reorders. */
export function noteColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return NOTE_COLORS[hash % NOTE_COLORS.length];
}
