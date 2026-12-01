import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { opListToSpec } from "./extract";
import { groupPlacedFigures } from "./group";
import type { FigureSpec, PlacedFigure } from "./types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const OPS = pdfjs.OPS as unknown as Record<string, number>;

export interface PageFigures { page: number; pageWidth: number; pageHeight: number; figures: PlacedFigure[]; error?: string }

export async function extractPageFigures(data: ArrayBuffer, pageNumber: number): Promise<FigureSpec> {
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    const page = await doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    return opListToSpec(await page.getOperatorList(), OPS, vp.width, vp.height);
  } finally { await doc.destroy(); }
}

export async function extractDocumentFigures(
  data: ArrayBuffer,
  onProgress?: (done: number, total: number) => void,
  maxPages = 300
): Promise<PageFigures[]> {
  const doc = await pdfjs.getDocument({ data }).promise;
  const results: PageFigures[] = [];
  try {
    const total = Math.min(doc.numPages, maxPages);
    for (let n = 1; n <= total; n++) {
      try {
        const page = await doc.getPage(n);
        const vp = page.getViewport({ scale: 1 });
        const raw = opListToSpec(await page.getOperatorList(), OPS, vp.width, vp.height);
        results.push({ page: n, pageWidth: vp.width, pageHeight: vp.height, figures: groupPlacedFigures(raw) });
      } catch (e) {
        results.push({ page: n, pageWidth: 0, pageHeight: 0, figures: [], error: e instanceof Error ? e.message : String(e) });
      }
      onProgress?.(n, total);
    }
  } finally { await doc.destroy(); }
  return results;
}
