export type Seg =
  | ["M", number, number]
  | ["L", number, number]
  | ["C", number, number, number, number, number, number]
  | ["Z"];
export type FigureShape =
  | { t: "path"; d: Seg[]; stroke: boolean; fill: boolean }
  | { t: "text"; x: number; y: number; s: string; size: number };
export interface FigureSpec { v: 1; w: number; h: number; shapes: FigureShape[] }

export interface Bounds { x: number; y: number; w: number; h: number }
export interface PlacedFigure { spec: FigureSpec; bounds: Bounds }
