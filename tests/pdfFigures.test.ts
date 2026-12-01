import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { opListToSpec } from "../src/pdfFigures/extract.ts";

test("un PDF vectoriel donne un triangle, un rectangle plein et une courbe", async () => {
  const data = new Uint8Array(readFileSync(new URL("./fixtures/figure.pdf", import.meta.url)));
  const doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  const spec = opListToSpec(await page.getOperatorList(), pdfjs.OPS as any, vp.width, vp.height);
  assert.equal(spec.shapes.length, 3);
  const [tri, rect, curve] = spec.shapes as any[];
  assert.deepEqual(tri.d, [["M", 50, 150], ["L", 150, 150], ["L", 100, 50], ["Z"]]);
  assert.equal(tri.stroke, true);
  assert.equal(rect.fill, true);
  assert.equal(curve.d[1][0], "C");
  assert.equal(curve.d[0][2], 10);
});
