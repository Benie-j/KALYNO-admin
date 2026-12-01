import type { FigureSpec, FigureShape, Seg } from "./types";
type Mat = [number, number, number, number, number, number];
const ID: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0]*n[0]+m[2]*n[1], m[1]*n[0]+m[3]*n[1],
  m[0]*n[2]+m[2]*n[3], m[1]*n[2]+m[3]*n[3],
  m[0]*n[4]+m[2]*n[5]+m[4], m[1]*n[4]+m[3]*n[5]+m[5],
];
const r2 = (n: number) => Math.round(n * 100) / 100;

export function opListToSpec(
  opList: { fnArray: number[]; argsArray: any[] },
  OPS: Record<string, number>, w: number, h: number, maxShapes = 2000
): FigureSpec {
  const shapes: FigureShape[] = [];
  const stack: Mat[] = [];
  let ctm: Mat = ID;
  let cur: Seg[] = [];
  const P = (x: number, y: number): [number, number] => [
    r2(ctm[0]*x + ctm[2]*y + ctm[4]),
    r2(h - (ctm[1]*x + ctm[3]*y + ctm[5])),
  ];
  const flush = (stroke: boolean, fill: boolean) => {
    if (cur.length && shapes.length < maxShapes) shapes.push({ t: "path", d: cur, stroke, fill });
    cur = [];
  };
  const { fnArray, argsArray } = opList;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], a = argsArray[i];
    switch (fn) {
      case OPS.save: stack.push(ctm); break;
      case OPS.restore: ctm = stack.pop() ?? ID; break;
      case OPS.transform: ctm = mul(ctm, a as Mat); break;
      case OPS.constructPath: {
        const ops: number[] = Array.from(a[0]);
        const c: number[] = Array.from(a[1]);
        let k = 0;
        for (const op of ops) {
          if (op === OPS.moveTo) { cur.push(["M", ...P(c[k], c[k+1])]); k += 2; }
          else if (op === OPS.lineTo) { cur.push(["L", ...P(c[k], c[k+1])]); k += 2; }
          else if (op === OPS.curveTo) {
            cur.push(["C", ...P(c[k], c[k+1]), ...P(c[k+2], c[k+3]), ...P(c[k+4], c[k+5])]); k += 6;
          } else if (op === OPS.rectangle) {
            const [x, y, rw, rh] = [c[k], c[k+1], c[k+2], c[k+3]]; k += 4;
            cur.push(["M", ...P(x, y)], ["L", ...P(x+rw, y)], ["L", ...P(x+rw, y+rh)], ["L", ...P(x, y+rh)], ["Z"]);
          } else if (op === OPS.closePath) cur.push(["Z"]);
        }
        break;
      }
      case OPS.stroke: case OPS.closeStroke: flush(true, false); break;
      case OPS.fill: case OPS.eoFill: flush(false, true); break;
      case OPS.fillStroke: case OPS.eoFillStroke:
      case OPS.closeFillStroke: case OPS.closeEOFillStroke: flush(true, true); break;
      case OPS.endPath: cur = []; break;
    }
  }
  return { v: 1, w: r2(w), h: r2(h), shapes };
}
