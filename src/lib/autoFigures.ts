// KALYNO-admin / src/lib/autoFigures.ts (rendu automatique des figures)
// Rendu automatique des figures depuis le PDF (pdf.js + canvas), sans toucher à l'Edge Function.
//   npm i pdfjs-dist
// Branchement : appeler startFigureAutoRender(supabase) une fois, au montage de l'écran « Bibliothèque IA ».
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"; // Vite
import type { SupabaseClient } from "@supabase/supabase-js";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const BUCKET = "kalyno-documents";
const RENDER_DPI = 150; // image finale
const DETECT_DPI = 60; // détection des zones (rapide)
const CELL = 4; // px par cellule de la grille de détection
const LINK_RADIUS = 5; // cellules : distance max pour fusionner dessin + étiquettes

type Region = {
  // pixels à DETECT_DPI, origine en haut à gauche
  x0: number; y0: number; x1: number; y1: number;
  anchor: string; // texte juste au-dessus, pour le rattachement automatique à la capsule
};

// ---------- 1. Détection des zones de figures (déterministe, rien n'est inventé) ----------
export async function detectRegions(page: pdfjs.PDFPageProxy): Promise<Region[]> {
  const s = DETECT_DPI / 72;
  const vp = page.getViewport({ scale: s });
  const W = Math.ceil(vp.width), H = Math.ceil(vp.height);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;

  // Boîtes du texte (pour les masquer : on cherche les dessins, pas les paragraphes)
  const tc = await page.getTextContent();
  const texts = tc.items
    .filter((it: any) => it.str && it.str.trim())
    .map((it: any) => {
      const t = pdfjs.Util.transform(vp.transform, it.transform);
      const h = Math.abs(it.height * s) || 8, w = Math.abs(it.width * s);
      return { str: it.str as string, x0: t[4], y0: t[5] - h, x1: t[4] + w, y1: t[5] + h * 0.25 };
    });
  ctx.fillStyle = "#fff";
  for (const t of texts) ctx.fillRect(t.x0 - 1, t.y0 - 1, t.x1 - t.x0 + 2, t.y1 - t.y0 + 2);

  // Grille d'encre
  const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
  const ink = new Uint8Array(gw * gh);
  const px = ctx.getImageData(0, 0, W, H).data;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let n = 0;
    for (let y = gy * CELL; y < Math.min(H, (gy + 1) * CELL); y++)
      for (let x = gx * CELL; x < Math.min(W, (gx + 1) * CELL); x++) {
        const i = (y * W + x) * 4;
        if (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 < 200) n++;
      }
    if (n >= 2) ink[gy * gw + gx] = 1;
  }

  // Composantes connexes avec tolérance LINK_RADIUS (équivaut à une dilatation)
  const comp = new Int32Array(gw * gh).fill(-1);
  const regions: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || comp[start] !== -1) continue;
    const id = regions.length;
    const r = { x0: 1e9, y0: 1e9, x1: -1, y1: -1 };
    const stack = [start]; comp[start] = id;
    while (stack.length) {
      const c = stack.pop()!; const cx = c % gw, cy = (c / gw) | 0;
      r.x0 = Math.min(r.x0, cx); r.x1 = Math.max(r.x1, cx + 1);
      r.y0 = Math.min(r.y0, cy); r.y1 = Math.max(r.y1, cy + 1);
      for (let dy = -LINK_RADIUS; dy <= LINK_RADIUS; dy++) for (let dx = -LINK_RADIUS; dx <= LINK_RADIUS; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const n = ny * gw + nx;
        if (ink[n] && comp[n] === -1) { comp[n] = id; stack.push(n); }
      }
    }
    regions.push(r);
  }

  const out: Region[] = [];
  for (const r of regions) {
    const x0 = r.x0 * CELL, y0 = r.y0 * CELL, x1 = Math.min(W, r.x1 * CELL), y1 = Math.min(H, r.y1 * CELL);
    const w = x1 - x0, h = y1 - y0;
    if (w < 24 || h < 24 || (w * h) / (W * H) < 0.012) continue; // trop petit : trait, puce, point
    if (w > W * 0.85 && h > H * 0.85) continue; // cadre de page
    const cy = (y0 + y1) / 2;
    if ((cy < H * 0.07 || cy > H * 0.86) && w < W * 0.3) continue; // logo / pied de page
    const inside = texts.filter((t) => t.x0 >= x0 - 4 && t.x1 <= x1 + 4 && t.y0 >= y0 - 4 && t.y1 <= y1 + 4);
    if (inside.reduce((n, t) => n + t.str.length, 0) > 60) continue; // tableau ou encadré de texte
    // Ancre : dernière ligne de texte (≥ 25 car.) au-dessus de la figure
    const above = texts.filter((t) => t.y1 <= y0 + 2 && t.x1 > x0 - W * 0.2).sort((a, b) => b.y1 - a.y1);
    let anchor = "";
    for (const t of above) { if (t.str.trim().length >= 25) { anchor = t.str.trim(); break; } }
    out.push({ x0, y0, x1, y1, anchor: anchor.slice(0, 160) });
  }
  return out.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

// ---------- 2. Rendu fidèle à 150 DPI + découpe ----------
async function sha256(buf: ArrayBuffer) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function renderPage(page: pdfjs.PDFPageProxy) {
  const vp = page.getViewport({ scale: RENDER_DPI / 72 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); // fond blanc : plus de figures blanches/noires
  await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;
  return { canvas, vp };
}

// ---------- 3. Traitement complet d'un document ----------
export async function renderDocumentFigures(supabase: SupabaseClient, doc: { id: string; storage_path: string }) {
  // Verrou : un seul onglet admin traite un document à la fois
  const { data: lock } = await supabase.from("source_documents")
    .update({ figures_render_status: "running" })
    .eq("id", doc.id).in("figures_render_status", ["pending", "failed"]).select("id");
  if (!lock?.length) return { skipped: true };

  // Garde-fou : si des figures vectorielles (onglet « Figures ») existent déjà pour ce document, on n'ajoute pas de doublons
  const { count: vectorCount } = await supabase.from("document_vector_figures")
    .select("id", { count: "exact", head: true }).eq("document_id", doc.id);
  if (vectorCount) {
    await supabase.from("source_documents")
      .update({ figures_render_status: "not_needed", figures_rendered_at: new Date().toISOString() }).eq("id", doc.id);
    return { skipped: true };
  }

  try {
    const { data: file, error: dlErr } = await supabase.storage.from(BUCKET).download(doc.storage_path);
    if (dlErr || !file) throw dlErr ?? new Error("téléchargement impossible");
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let created = 0;

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const regions = await detectRegions(page);
      if (!regions.length) { page.cleanup(); continue; }
      const { canvas, vp } = await renderPage(page);
      const k = RENDER_DPI / DETECT_DPI;
      const pageW = page.view[2] - page.view[0], pageH = page.view[3] - page.view[1];

      for (let i = 0; i < regions.length; i++) {
        const r = regions[i], pad = 10 * k;
        const sx = Math.max(0, Math.floor(r.x0 * k - pad)), sy = Math.max(0, Math.floor(r.y0 * k - pad));
        const sw = Math.min(canvas.width - sx, Math.ceil((r.x1 - r.x0) * k + 2 * pad));
        const sh = Math.min(canvas.height - sy, Math.ceil((r.y1 - r.y0) * k + 2 * pad));
        const crop = document.createElement("canvas"); crop.width = sw; crop.height = sh;
        crop.getContext("2d")!.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        const blob: Blob = await new Promise((res, rej) => crop.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/png"));
        const hash = await sha256(await blob.arrayBuffer());
        const path = `figures/${doc.id}/r-p${String(p).padStart(4, "0")}-${hash.slice(0, 16)}.png`;

        const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/png", upsert: true });
        if (up.error) throw up.error;

        // Coordonnées PDF exactes (origine en bas à gauche, comme les figures existantes)
        const a = vp.convertToPdfPoint(sx, sy), b = vp.convertToPdfPoint(sx + sw, sy + sh);
        const bounds = {
          x_min: Math.min(a[0], b[0]), x_max: Math.max(a[0], b[0]),
          y_min: Math.min(a[1], b[1]), y_max: Math.max(a[1], b[1]),
          width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]),
        };

        const { data: fig, error: fErr } = await supabase.from("document_figures").upsert({
          document_id: doc.id, page_number: p, storage_path: path, mime_type: "image/png",
          checksum_sha256: hash, byte_size: blob.size, image_width: sw, image_height: sh,
          page_width: pageW, page_height: pageH, bounds_pdf: bounds,
          extraction_method: "pdf_page_render", nearby_text: r.anchor || null,
          metadata: { dpi: RENDER_DPI, source: "admin_pdfjs_canvas" },
        }, { onConflict: "storage_path" }).select("id").single();
        if (fErr) throw fErr;

        // Le placement déclenche le rattachement automatique à la capsule (triggers existants : ancre → chunk → capsule)
        const { error: pErr } = await supabase.from("document_figure_placements").insert({
          document_id: doc.id, figure_id: fig.id, page_number: p,
          operator_index: 0, occurrence_index: i, page_width: pageW, page_height: pageH,
          bounds_pdf: bounds, anchor_text: r.anchor || null,
        });
        if (pErr && pErr.code !== "23505") throw pErr;
        created++;
      }
      page.cleanup();
    }
    await pdf.destroy();
    await supabase.from("source_documents")
      .update({ figures_render_status: created ? "done" : "not_needed", figures_rendered_at: new Date().toISOString() })
      .eq("id", doc.id);
    return { created };
  } catch (e) {
    await supabase.from("source_documents").update({ figures_render_status: "failed" }).eq("id", doc.id);
    throw e;
  }
}

// ---------- 4. Automatisation : tout nouveau document est traité dès que l'admin est ouvert ----------
export function startFigureAutoRender(supabase: SupabaseClient, everyMs = 30_000) {
  let busy = false;
  const tick = async () => {
    if (busy) return; busy = true;
    try {
      const { data } = await supabase.from("source_documents")
        .select("id,storage_path")
        .eq("mime_type", "application/pdf")
        .in("status", ["needs_review", "published"]) // texte extrait et analysé
        .eq("figures_render_status", "pending")
        .order("created_at").limit(1);
      if (data?.length) await renderDocumentFigures(supabase, data[0]);
    } catch (e) { console.error("[autoFigures]", e); }
    finally { busy = false; }
  };
  tick();
  const t = setInterval(tick, everyMs);
  return () => clearInterval(t); // à appeler au démontage
}
