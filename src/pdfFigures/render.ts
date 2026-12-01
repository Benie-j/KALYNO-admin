import type { FigureSpec } from "./types";
export function drawFigure(ctx: CanvasRenderingContext2D, spec: FigureSpec, width: number, color = "#0F766E") {
  const k = width / spec.w;
  ctx.save(); ctx.scale(k, k);
  ctx.strokeStyle = color; ctx.fillStyle = color + "33"; ctx.lineWidth = 1.5 / k;
  for (const s of spec.shapes) {
    if (s.t !== "path") continue;
    ctx.beginPath();
    for (const g of s.d) {
      if (g[0] === "M") ctx.moveTo(g[1], g[2]);
      else if (g[0] === "L") ctx.lineTo(g[1], g[2]);
      else if (g[0] === "C") ctx.bezierCurveTo(g[1], g[2], g[3], g[4], g[5], g[6]);
      else ctx.closePath();
    }
    if (s.fill) ctx.fill();
    if (s.stroke) ctx.stroke();
  }
  ctx.restore();
}
