/**
 * Rend les pages d'un PDF en images PNG (pdf.js, dans le navigateur). Partagé par le visualiseur public et par l'export de la rubrique Passerelle.
 * pdf.js n'est chargé qu'au premier appel.
 */
import { pngScale } from "./passerelle";

export type RenderedPage = { number: number; total: number; blob: Blob; width: number; height: number };

export async function renderPdfPagesToPng(
  data: Uint8Array,
  onPage: (page: RenderedPage) => Promise<void> | void,
  options: { onlyPage?: number; maxPages?: number; isCancelled?: () => boolean } = {}
): Promise<{ total: number; rendered: number }> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  const doc = await pdfjs.getDocument({ data }).promise;
  const total = doc.numPages;
  const first = options.onlyPage ?? 1;
  const last = options.onlyPage ?? Math.min(total, options.maxPages ?? total);
  if (first < 1 || first > total) throw new Error("page_out_of_range");
  let rendered = 0;
  for (let number = first; number <= last; number++) {
    if (options.isCancelled?.()) break;
    const page = await doc.getPage(number);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: pngScale(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas_unavailable");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(new Error("png_failed")), "image/png"));
    const width = canvas.width, height = canvas.height;
    canvas.width = 0; canvas.height = 0; // libère la mémoire du canevas
    page.cleanup();
    await onPage({ number, total, blob, width, height });
    rendered++;
  }
  await doc.destroy();
  return { total, rendered };
}
