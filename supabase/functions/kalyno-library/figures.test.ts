// Tests de figures.ts. Lancer : deno test -A figures.test.ts (depuis ce dossier).
import { unzlibSync } from "npm:fflate@0.8.3";
import { crc32, encodePng, extractPdfFigures, figureStoragePath, FIGURE_LIMITS, sha256Hex, storeFigures, validateFigureRow } from "./figures.ts";

const ok = (c: unknown, m: string) => { if (!c) throw new Error("Assertion échouée : " + m); };
const enc = new TextEncoder();
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

// PDF minimal : 1 page, une image RGB w×h dessinée deux fois (même XObject) + un petit logo 4×4 + du texte.
function makePdfWithImages(w: number, h: number): Uint8Array {
  const img = new Uint8Array(w * h * 3).map((_, i) => (i * 7) % 256);
  const tiny = new Uint8Array(4 * 4 * 3).fill(200);
  const stream = (dict: string, data: Uint8Array) => cat(enc.encode(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, enc.encode("\nendstream"));
  const content = enc.encode("q 100 0 0 100 20 60 cm /Im0 Do Q q 50 0 0 50 120 60 cm /Im0 Do Q q 10 0 0 10 5 5 cm /Im1 Do Q BT /F1 12 Tf 20 30 Td (Figure 1 : triangle ABC) Tj ET");
  const objs: Uint8Array[] = [
    enc.encode("<< /Type /Catalog /Pages 2 0 R >>"),
    enc.encode("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    enc.encode("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R /Im1 7 0 R >> /Font << /F1 6 0 R >> >> >>"),
    stream("", content),
    stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8`, img),
    enc.encode("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    stream("/Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8", tiny),
  ];
  let out = enc.encode("%PDF-1.4\n"); const offs: number[] = [];
  objs.forEach((b, i) => { offs.push(out.length); out = cat(out, enc.encode(`${i + 1} 0 obj\n`), b, enc.encode("\nendobj\n")); });
  const x = out.length;
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return cat(out, enc.encode(tail));
}

Deno.test("crc32 : valeur de référence", () => {
  ok(crc32(enc.encode("123456789")) === 0xcbf43926, "CRC-32 de '123456789'");
});

Deno.test("encodePng : signature, IHDR, CRC et pixels restitués", () => {
  for (const ch of [1, 2, 3, 4]) {
    const w = 5, h = 3, px = new Uint8Array(w * h * ch).map((_, i) => (i * 13) % 256);
    const png = encodePng(px, w, h, ch);
    ok(png.slice(0, 8).join() === "137,80,78,71,13,10,26,10", `signature (${ch} canaux)`);
    const dv = new DataView(png.buffer);
    ok(dv.getUint32(16) === w && dv.getUint32(20) === h, "dimensions IHDR");
    let o = 8, idat = new Uint8Array(0), sawEnd = false;
    while (o < png.length) {
      const len = dv.getUint32(o), type = String.fromCharCode(...png.slice(o + 4, o + 8));
      const body = png.slice(o + 4, o + 8 + len);
      ok(dv.getUint32(o + 8 + len) === crc32(body), `CRC du bloc ${type}`);
      if (type === "IDAT") idat = png.slice(o + 8, o + 8 + len);
      if (type === "IEND") sawEnd = true;
      o += 12 + len;
    }
    ok(sawEnd, "bloc IEND présent");
    const raw = unzlibSync(idat), stride = w * ch;
    for (let y = 0; y < h; y++) {
      ok(raw[y * (stride + 1)] === 0, "filtre None");
      ok(raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1)).join() === px.slice(y * stride, (y + 1) * stride).join(), `ligne ${y} identique`);
    }
  }
});

Deno.test("encodePng : refuse les entrées incohérentes", () => {
  for (const f of [() => encodePng(new Uint8Array(5), 2, 2, 3), () => encodePng(new Uint8Array(12), 2, 2, 5), () => encodePng(new Uint8Array(0), 0, 2, 3)]) {
    let threw = false; try { f(); } catch { threw = true; } ok(threw, "doit lever une erreur");
  }
});

Deno.test("validateFigureRow : reflète les contraintes de la table", async () => {
  const checksum = await sha256Hex(enc.encode("x"));
  const good = {
    document_id: "d", page_number: 1, storage_path: figureStoragePath("d", 1, checksum), mime_type: "image/png" as const,
    checksum_sha256: checksum, byte_size: 10, image_width: 5, image_height: 5, page_width: 200, page_height: 200,
    bounds_pdf: {}, extraction_method: "pdf_image_xobject" as const, analysis_status: "pending" as const, metadata: {},
  };
  ok(validateFigureRow(good).length === 0, "ligne valide acceptée");
  ok(validateFigureRow({ ...good, page_number: 0 }).length === 1, "page 0 refusée");
  ok(validateFigureRow({ ...good, checksum_sha256: "ABC" }).length === 1, "checksum invalide refusé");
  ok(validateFigureRow({ ...good, mime_type: "image/gif" as any }).length === 1, "gif refusé");
  ok(validateFigureRow({ ...good, bounds_pdf: [] as any }).length === 1, "tableau refusé pour bounds_pdf");
  ok(validateFigureRow({ ...good, page_width: 0 }).length === 1, "page_width 0 refusé");
});

Deno.test("extractPdfFigures : extrait, déduplique, ignore les petites images, produit des lignes valides", async () => {
  const pdf = makePdfWithImages(64, 56);
  const { figures, skipped } = await extractPdfFigures(pdf, "doc-1", { pageTexts: ["Figure 1 : triangle ABC"] });
  ok(figures.length === 1, `1 figure attendue (obtenu ${figures.length}, ignorées ${JSON.stringify(skipped)})`);
  const f = figures[0];
  ok(validateFigureRow(f.row).length === 0, "ligne conforme aux contraintes : " + validateFigureRow(f.row).join("; "));
  ok(f.row.image_width === 64 && f.row.image_height === 56, "dimensions d'origine conservées");
  ok(f.row.page_number === 1 && f.row.analysis_status === "pending", "page et statut");
  ok(f.row.nearby_text === "Figure 1 : triangle ABC", "texte voisin conservé");
  ok(f.row.checksum_sha256 === await sha256Hex(f.png) && f.row.byte_size === f.png.length, "checksum et taille cohérents avec le PNG");
  ok(skipped.too_small >= 1, "le logo 4×4 est ignoré");
  ok((f.row as any).description === undefined && (f.row as any).figure_type === undefined, "aucune description inventée");
});

Deno.test("extractPdfFigures : limites cohérentes", () => {
  ok(FIGURE_LIMITS.maxPerDocument >= FIGURE_LIMITS.maxPerPage, "plafond document >= plafond page");
});

Deno.test("storeFigures : upload puis upsert idempotent, jamais d'exception", async () => {
  const { figures } = await extractPdfFigures(makePdfWithImages(64, 56), "doc-1");
  const calls: string[] = [];
  const admin = (failUpload = false, failDb = false) => ({
    storage: { from: (b: string) => ({ upload: (path: string, _d: Uint8Array, o: any) => { calls.push(`up:${b}:${path}:${o.contentType}:${o.upsert}`); return Promise.resolve({ error: failUpload ? { message: "boom" } : null }); } }) },
    from: (t: string) => ({ upsert: (rows: any[], o: any) => { calls.push(`db:${t}:${rows.length}:${o.onConflict}:${o.ignoreDuplicates}`); return Promise.resolve({ error: failDb ? { message: "dbfail" } : null }); } }),
  });
  const a = await storeFigures(admin(), figures);
  ok(a.stored === 1 && a.failed === 0, "1 figure enregistrée");
  ok(calls[0].startsWith("up:kalyno-documents:figures/doc-1/") && calls[0].endsWith(":image/png:true"), "upload bucket privé en PNG");
  ok(calls[1] === "db:document_figures:1:document_id,checksum_sha256:true", "upsert sans écraser l'existant");
  const b = await storeFigures(admin(true), figures);
  ok(b.stored === 0 && b.failed === 1 && b.errors[0].includes("boom"), "échec d'upload compté, sans exception");
  const c = await storeFigures(admin(false, true), figures);
  ok(c.stored === 0 && c.failed === 1, "échec d'insertion compté, sans exception");
  const bad = await storeFigures(admin(), [{ png: figures[0].png, row: { ...figures[0].row, page_number: 0 } }]);
  ok(bad.failed === 1 && bad.stored === 0, "ligne invalide refusée avant écriture");
});
