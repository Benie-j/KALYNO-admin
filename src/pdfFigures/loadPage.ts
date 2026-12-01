import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { opListToSpec } from "./extract";
import type { FigureSpec } from "./types";
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export async function extractPageFigures(data: ArrayBuffer, pageNumber: number): Promise<FigureSpec> {
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    const page = await doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();
    return opListToSpec(ops, pdfjs.OPS as unknown as Record<string, number>, vp.width, vp.height);
  } finally { await doc.destroy(); }
}
