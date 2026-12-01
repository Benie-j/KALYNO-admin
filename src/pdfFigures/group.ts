import type { Bounds, FigureShape, FigureSpec, PlacedFigure, Seg } from "./types";
type Box = [number, number, number, number];
const r2 = (n: number) => Math.round(n * 100) / 100;

function boxOf(shape: FigureShape): Box | null {
  if (shape.t !== "path") return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of shape.d) {
    for (let i = 1; i + 1 < g.length; i += 2) {
      const x = g[i] as number, y = g[i + 1] as number;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

function shift(g: Seg, dx: number, dy: number): Seg {
  if (g[0] === "Z") return g;
  const out: any[] = [g[0]];
  for (let i = 1; i < g.length; i += 2) out.push(r2((g[i] as number) + dx), r2((g[i + 1] as number) + dy));
  return out as Seg;
}

export interface GroupOptions { gap?: number; minShapes?: number; minSize?: number; margin?: number }

export function groupPlacedFigures(spec: FigureSpec, opts: GroupOptions = {}): PlacedFigure[] {
  const gap = opts.gap ?? 12, minShapes = opts.minShapes ?? 3, minSize = opts.minSize ?? 24, margin = opts.margin ?? 6;
  const items = spec.shapes.map(s => ({ s, b: boxOf(s) })).filter((x): x is { s: FigureShape; b: Box } => x.b !== null);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const near = (a: Box, b: Box) =>
    a[0] - gap <= b[2] && b[0] - gap <= a[2] && a[1] - gap <= b[3] && b[1] - gap <= a[3];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      if (near(items[i].b, items[j].b)) parent[find(j)] = find(i);

  const groups = new Map<number, typeof items>();
  items.forEach((it, i) => { const k = find(i); (groups.get(k) ?? groups.set(k, []).get(k)!).push(it); });

  const out: { y: number; x: number; fig: FigureSpec; bounds: Bounds }[] = [];
  for (const members of groups.values()) {
    if (members.length < minShapes) continue;
    const x0 = Math.min(...members.map(m => m.b[0])), y0 = Math.min(...members.map(m => m.b[1]));
    const x1 = Math.max(...members.map(m => m.b[2])), y1 = Math.max(...members.map(m => m.b[3]));
    if (x1 - x0 < minSize || y1 - y0 < minSize) continue;
    const dx = margin - x0, dy = margin - y0;
    out.push({ y: y0, x: x0, bounds: { x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) }, fig: {
      v: 1, w: r2(x1 - x0 + 2 * margin), h: r2(y1 - y0 + 2 * margin),
      shapes: members.map(m => {
        const p = m.s as Extract<FigureShape, { t: "path" }>;
        return { ...p, d: p.d.map(g => shift(g, dx, dy)) };
      })
    } });
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x).map(o => ({ spec: o.fig, bounds: o.bounds }));
}

export function groupFigures(spec: FigureSpec, opts: GroupOptions = {}): FigureSpec[] {
  return groupPlacedFigures(spec, opts).map(f => f.spec);
}

export async function specHash(spec: FigureSpec): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(spec));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
