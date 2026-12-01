import { test } from "node:test";
import assert from "node:assert/strict";
import { groupFigures, specHash } from "../src/pdfFigures/group.ts";
import type { FigureSpec } from "../src/pdfFigures/types.ts";

const line = (x1: number, y1: number, x2: number, y2: number) =>
  ({ t: "path", d: [["M", x1, y1], ["L", x2, y2]], stroke: true, fill: false }) as const;

const page: FigureSpec = {
  v: 1, w: 400, h: 600,
  shapes: [
    line(50, 50, 150, 50), line(150, 50, 100, 140), line(100, 140, 50, 50),
    line(250, 300, 350, 300), line(350, 300, 350, 400), line(350, 400, 250, 300),
    line(10, 580, 390, 580)
  ] as any
};

test("deux figures détectées, filet isolé ignoré, recadrage à l'origine", () => {
  const figs = groupFigures(page);
  assert.equal(figs.length, 2);
  assert.equal(figs[0].shapes.length, 3);
  const first: any = figs[0].shapes[0];
  assert.deepEqual(first.d[0], ["M", 6, 6]);
  assert.equal(figs[0].w, 112);
  assert.equal(figs[0].h, 102);
});

test("le hash est stable et distingue deux figures", async () => {
  const [a, b] = groupFigures(page);
  assert.equal(await specHash(a), await specHash(structuredClone(a)));
  assert.notEqual(await specHash(a), await specHash(b));
  assert.match(await specHash(a), /^[0-9a-f]{64}$/);
});
