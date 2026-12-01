import type { Bounds } from "./types";

export interface CapsuleOption {
  id: string;
  title: string;
  page: number | null;
  chunkId: string | null;
  chunkPos: number;
}

export function suggestCapsule(options: CapsuleOption[], page: number, bounds: Bounds, pageHeight: number): CapsuleOption | null {
  const seen = new Set<string>();
  const onPage = options
    .filter(o => o.page === page)
    .sort((a, b) => a.chunkPos - b.chunkPos)
    .filter(o => (seen.has(o.id) ? false : (seen.add(o.id), true)));
  if (onPage.length === 0 || !(pageHeight > 0)) return null;
  const frac = Math.min(0.999, Math.max(0, (bounds.y + bounds.h / 2) / pageHeight));
  return onPage[Math.floor(frac * onPage.length)];
}
