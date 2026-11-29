// Extraction des figures d'un PDF, appelée par l'étape extract() de pipeline.ts (PDF uniquement, jamais bloquante).
// Il alimente public.document_figures (migration 20261129112218) sans toucher FSRS ni le Dojo.
// Principes : on conserve l'image d'origine (aucune mesure inventée), on déduplique par checksum,
// et la description / le type de figure restent vides (analysis_status = 'pending') pour l'étape d'analyse.
import { zlibSync } from "npm:fflate@0.8.3";
import { extractImages, getDocumentProxy } from "npm:unpdf@1.8.0";
import { PermanentError } from "./common.ts";

export const FIGURE_LIMITS = {
  minSidePx: 24,            // ignore pastilles, puces, filets
  minAreaPx: 24 * 24 * 4,
  maxSidePx: 8000,
  maxPerPage: 40,
  maxPerDocument: 400,
  maxPngBytes: 8 * 1024 * 1024,
};

export type FigureMethod = "pdf_image_xobject" | "pdf_inline_image" | "pdf_image_mask" | "pdf_scanned_page";

export type FigureRow = {
  document_id: string;
  page_number: number;
  storage_path: string;
  mime_type: "image/png" | "image/jpeg" | "image/webp";
  checksum_sha256: string;
  byte_size: number;
  image_width: number;
  image_height: number;
  page_width: number | null;
  page_height: number | null;
  bounds_pdf: Record<string, unknown>;
  extraction_method: FigureMethod;
  analysis_status: "pending" | "complete" | "failed" | "not_needed";
  nearby_text: string | null;
  metadata: Record<string, unknown>;
};

export type FigureCandidate = { row: FigureRow; png: Uint8Array };

// --- Encodage PNG minimal (les pixels bruts d'unpdf doivent être stockés dans un format admis par le bucket) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
function chunk(type: string, data: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(type);
  const body = new Uint8Array(4 + data.length); body.set(t, 0); body.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0); out.set(body, 4); out.set(u32(crc32(body)), 8 + data.length);
  return out;
}
const COLOR_TYPE: Record<number, number> = { 1: 0, 2: 4, 3: 2, 4: 6 }; // gris, gris+alpha, RGB, RGBA

export function encodePng(data: Uint8Array | Uint8ClampedArray, width: number, height: number, channels: number): Uint8Array {
  if (!(channels in COLOR_TYPE)) throw new PermanentError(`Nombre de canaux d'image non pris en charge : ${channels}.`);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new PermanentError("Dimensions d'image invalides.");
  const stride = width * channels;
  if (data.length !== stride * height) throw new PermanentError("Taille de données d'image incohérente avec ses dimensions.");
  const raw = new Uint8Array((stride + 1) * height); // filtre 0 (None) sur chaque ligne
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(width), 0); ihdr.set(u32(height), 4); ihdr[8] = 8; ihdr[9] = COLOR_TYPE[channels];
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlibSync(raw, { level: 6 })), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

export const figureStoragePath = (documentId: string, page: number, checksum: string, ext = "png") =>
  `figures/${documentId}/p${String(page).padStart(4, "0")}-${checksum.slice(0, 16)}.${ext}`;

// Reflète exactement les contraintes CHECK de public.document_figures : refuse avant l'écriture en base.
export function validateFigureRow(r: Partial<FigureRow>): string[] {
  const e: string[] = [];
  if (!r.document_id) e.push("document_id manquant");
  if (!Number.isInteger(r.page_number) || (r.page_number as number) <= 0) e.push("page_number doit être > 0");
  if (!r.storage_path) e.push("storage_path manquant");
  if (!["image/png", "image/jpeg", "image/webp"].includes(String(r.mime_type))) e.push("mime_type non admis");
  if (!/^[0-9a-f]{64}$/.test(String(r.checksum_sha256))) e.push("checksum_sha256 invalide");
  if (!(Number(r.byte_size) > 0)) e.push("byte_size doit être > 0");
  if (!(Number(r.image_width) > 0) || !(Number(r.image_height) > 0)) e.push("dimensions image doivent être > 0");
  if (r.page_width != null && !(r.page_width > 0)) e.push("page_width doit être > 0 ou null");
  if (r.page_height != null && !(r.page_height > 0)) e.push("page_height doit être > 0 ou null");
  if (typeof r.bounds_pdf !== "object" || r.bounds_pdf === null || Array.isArray(r.bounds_pdf)) e.push("bounds_pdf doit être un objet JSON");
  if (typeof r.metadata !== "object" || r.metadata === null || Array.isArray(r.metadata)) e.push("metadata doit être un objet JSON");
  if (!["pdf_image_xobject", "pdf_inline_image", "pdf_image_mask", "pdf_scanned_page"].includes(String(r.extraction_method))) e.push("extraction_method non admis");
  if (!["pending", "complete", "failed", "not_needed"].includes(String(r.analysis_status))) e.push("analysis_status non admis");
  return e;
}

// Extrait les images raster d'un PDF. Retourne des candidats (ligne + PNG) ; l'écriture storage/base reste à brancher.
// Limite connue : unpdf n'expose pas la position de l'image dans la page (bounds_pdf reste {}) ; les coordonnées
// exigeront la liste d'opérateurs pdf.js (paintImageXObject + matrice de transformation), à valider sur de vrais PDF.
export async function extractPdfFigures(
  bytes: Uint8Array, documentId: string, opts: { pageTexts?: string[]; deadlineMs?: number } = {},
): Promise<{ figures: FigureCandidate[]; skipped: Record<string, number> }> {
  const skipped: Record<string, number> = { too_small: 0, too_large: 0, duplicate: 0, page_cap: 0, document_cap: 0, undecodable: 0, time_budget: 0 };
  const pdf = await getDocumentProxy(bytes, { isEvalSupported: false, useSystemFonts: false, verbosity: 0 } as any);
  const figures: FigureCandidate[] = [];
  const seen = new Set<string>();
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      if (opts.deadlineMs && Date.now() > opts.deadlineMs) { skipped.time_budget = pdf.numPages - p + 1; break; }
      let imgs: any[];
      try { imgs = await extractImages(pdf, p); } catch { skipped.undecodable++; continue; }
      let page: any = null, vp: { width: number; height: number } | null = null;
      try { page = await pdf.getPage(p); const v = page.getViewport({ scale: 1 }); vp = { width: v.width, height: v.height }; } catch { /* dimensions optionnelles */ }
      let onPage = 0;
      for (const im of imgs) {
        const w = Number(im.width), h = Number(im.height);
        if (Math.min(w, h) < FIGURE_LIMITS.minSidePx || w * h < FIGURE_LIMITS.minAreaPx) { skipped.too_small++; continue; }
        if (Math.max(w, h) > FIGURE_LIMITS.maxSidePx) { skipped.too_large++; continue; }
        if (onPage >= FIGURE_LIMITS.maxPerPage) { skipped.page_cap++; continue; }
        if (figures.length >= FIGURE_LIMITS.maxPerDocument) { skipped.document_cap++; continue; }
        let png: Uint8Array;
        try { png = encodePng(im.data, w, h, Number(im.channels)); } catch { skipped.undecodable++; continue; }
        if (png.length > FIGURE_LIMITS.maxPngBytes) { skipped.too_large++; continue; }
        const checksum = await sha256Hex(png);
        if (seen.has(checksum)) { skipped.duplicate++; continue; }
        seen.add(checksum); onPage++;
        const nearby = opts.pageTexts?.[p - 1]?.trim().slice(0, 600) || null;
        figures.push({
          png,
          row: {
            document_id: documentId, page_number: p, storage_path: figureStoragePath(documentId, p, checksum),
            mime_type: "image/png", checksum_sha256: checksum, byte_size: png.length, image_width: w, image_height: h,
            page_width: vp?.width ?? null, page_height: vp?.height ?? null, bounds_pdf: {},
            extraction_method: "pdf_image_xobject", analysis_status: "pending", nearby_text: nearby,
            metadata: { pdf_image_key: String(im.key ?? ""), channels: Number(im.channels) },
          },
        });
      }
    }
  } finally {
    try { await (pdf as any).destroy?.(); } catch { /* ressources déjà libérées */ }
  }
  return { figures, skipped };
}

// Enregistre les figures : fichier PNG dans le bucket privé, puis ligne dans document_figures.
// Ne lève jamais : un échec figures ne doit pas faire échouer l'extraction du texte. Idempotent (même checksum = même chemin ;
// une ligne déjà analysée n'est pas écrasée).
export async function storeFigures(admin: any, candidates: FigureCandidate[]): Promise<{ stored: number; failed: number; errors: string[] }> {
  const res = { stored: 0, failed: 0, errors: [] as string[] };
  const ready: FigureRow[] = [];
  for (const c of candidates) {
    const bad = validateFigureRow(c.row);
    if (bad.length) { res.failed++; res.errors.push(`ligne invalide p${c.row.page_number}: ${bad.join("; ")}`.slice(0, 200)); continue; }
    try {
      const { error } = await admin.storage.from("kalyno-documents").upload(c.row.storage_path, c.png, { contentType: "image/png", upsert: true });
      if (error) throw new Error(error.message);
      ready.push(c.row);
    } catch (e) { res.failed++; res.errors.push(`upload p${c.row.page_number}: ${String((e as any)?.message ?? e)}`.slice(0, 200)); }
  }
  for (let i = 0; i < ready.length; i += 50) {
    const batch = ready.slice(i, i + 50);
    try {
      const { error } = await admin.from("document_figures").upsert(batch, { onConflict: "document_id,checksum_sha256", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      res.stored += batch.length;
    } catch (e) { res.failed += batch.length; res.errors.push(`insert: ${String((e as any)?.message ?? e)}`.slice(0, 200)); }
  }
  res.errors.splice(5);
  return res;
}
