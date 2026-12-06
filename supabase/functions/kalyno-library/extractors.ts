// Extraction de texte des formats binaires (PDF, DOCX, PPTX, XLSX). Les fichiers sont des données non fiables :
// aucun contenu actif n'est exécuté, les archives ZIP sont bornées et validées, le texte extrait n'est jamais interprété.
import { unzipSync } from "npm:fflate@0.8.3";
import { extractText, getDocumentProxy } from "npm:unpdf@1.8.0";
import { chooseBodySize, isBoldFontName, reconstructPdfPage, stripHeadingMarkers, type PdfItem } from "./pdftext.ts";
import { CHUNK_MAX, type ExtractedPage, type Extraction, pack, PAGE_MAX, PermanentError } from "./common.ts";

export type BinaryFormat = "pdf" | "docx" | "pptx" | "xlsx";
export { reconstructPdfTextItems } from "./pdftext.ts";


export const LIMITS = {
  maxPdfBytes: 20 * 1024 * 1024,
  maxPdfPages: 200,
  maxZipBytes: 25 * 1024 * 1024,
  maxZipEntries: 5000,
  maxEntryBytes: 20 * 1024 * 1024, // taille décompressée annoncée d'une partie XML lue
  maxTotalBytes: 40 * 1024 * 1024, // total décompressé des parties lues
  bombRatio: 300, // rapport décompressé/compressé refusé au-delà de maxRatioFloor
  bombRatioFloor: 5 * 1024 * 1024,
  maxSlides: 300,
  maxSheets: 50,
  maxScannedCells: 1_000_000,
  maxValuedCells: 200_000,
  maxChars: 2_000_000,
  xlsxRowsPerPage: 40,
};

const dec = new TextDecoder("utf-8", { fatal: false });
const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

// ---------------------------------------------------------------------------------------------------------------
// Détection par signature (jamais uniquement par extension ou MIME)
// ---------------------------------------------------------------------------------------------------------------
export type Sniffed = "pdf" | "zip" | "ole" | "image" | "archive" | "text-or-unknown";

export function sniff(b: Uint8Array): Sniffed {
  const head = b.subarray(0, 1024);
  for (let i = 0; i + 5 <= head.length; i++) if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d], i)) return "pdf"; // %PDF-
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole"; // .doc/.xls/.ppt anciens
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47]) || startsWith(b, [0xff, 0xd8, 0xff]) || startsWith(b, [0x47, 0x49, 0x46, 0x38])) return "image";
  if (startsWith(b, [0x52, 0x61, 0x72, 0x21]) || startsWith(b, [0x37, 0x7a, 0xbc, 0xaf]) || startsWith(b, [0x1f, 0x8b])) return "archive";
  return "text-or-unknown";
}

const NAMES: Record<Sniffed, string> = {
  pdf: "PDF", zip: "archive ZIP/Office", ole: "ancien format Office (.doc/.xls/.ppt)", image: "image",
  archive: "archive compressée", "text-or-unknown": "texte ou inconnu",
};
export const describeSniff = (s: Sniffed) => NAMES[s];

// ---------------------------------------------------------------------------------------------------------------
// Lecture ZIP sécurisée (une seule décompression des seules parties utiles)
// ---------------------------------------------------------------------------------------------------------------
const WANTED = [
  /^\[Content_Types\]\.xml$/,
  /^word\/document\.xml$/,
  /^ppt\/presentation\.xml$/, /^ppt\/_rels\/presentation\.xml\.rels$/, /^ppt\/slides\/slide\d+\.xml$/,
  /^xl\/workbook\.xml$/, /^xl\/_rels\/workbook\.xml\.rels$/, /^xl\/sharedStrings\.xml$/, /^xl\/worksheets\/[^/]+\.xml$/,
];
const badPath = (n: string) =>
  n.length === 0 || n.length > 300 || n.includes("\0") || n.includes("\\") || n.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(n) || /^[a-zA-Z]:/.test(n);

export function openZip(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.length > LIMITS.maxZipBytes) throw new PermanentError("Fichier trop volumineux pour l'extraction (archive > 25 Mo).");
  let entries = 0, total = 0;
  const problems: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        entries++;
        if (entries > LIMITS.maxZipEntries) { problems.push(`trop d'entrées (> ${LIMITS.maxZipEntries})`); return false; }
        if (badPath(f.name)) { problems.push(`chemin interne interdit « ${f.name.slice(0, 80)} »`); return false; }
        if (!WANTED.some((r) => r.test(f.name))) return false; // jamais décompressée
        if (f.originalSize > LIMITS.maxEntryBytes) { problems.push(`partie trop volumineuse (${f.name})`); return false; }
        if (f.originalSize > LIMITS.bombRatioFloor && f.size > 0 && f.originalSize / f.size > LIMITS.bombRatio) {
          problems.push(`taux de compression suspect (${f.name})`); return false;
        }
        total += f.originalSize;
        if (total > LIMITS.maxTotalBytes) { problems.push("taille décompressée totale excessive"); return false; }
        return true;
      },
    });
  } catch (e) {
    throw new PermanentError(`Archive ZIP corrompue ou illisible : ${String((e as any)?.message ?? e).slice(0, 120)}`);
  }
  if (problems.length) throw new PermanentError(`Archive refusée (protection ZIP) : ${problems[0]}.`);
  return files;
}

export function detectOffice(files: Record<string, Uint8Array>): "docx" | "pptx" | "xlsx" | null {
  if (!files["[Content_Types].xml"]) return null;
  if (files["word/document.xml"]) return "docx";
  if (files["ppt/presentation.xml"]) return "pptx";
  if (files["xl/workbook.xml"]) return "xlsx";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Mini-analyseur XML (suffisant pour les balises OOXML ; DOCTYPE/ENTITY refusés)
// ---------------------------------------------------------------------------------------------------------------
type Ev = { t: "open" | "close" | "self"; name: string; attrs: string } | { t: "text"; text: string };

const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
function xmlSource(bytes: Uint8Array, label: string): string {
  let s = dec.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new PermanentError(`XML refusé (${label}) : déclaration DOCTYPE/ENTITY interdite.`);
  s = s.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, c) => c.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
  return s;
}
function unescapeXml(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""; } catch { return ""; }
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e] ?? m;
  });
}
function* scan(xml: string): Generator<Ev> {
  const re = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[5] !== undefined) yield { t: "text", text: m[5] };
    else yield { t: m[1] ? "close" : m[4] ? "self" : "open", name: m[2], attrs: m[3] ?? "" };
  }
}
function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name.replace(/[.:]/g, "\\$&")}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? unescapeXml(m[1] ?? m[2] ?? "") : null;
}
const clean = (s: string) => s.replace(CTRL, "");

function resolveTarget(base: string, target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : `${base}/${target}`).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") { if (!out.length) throw new PermanentError("Relation interne invalide (sortie de l'archive)."); out.pop(); } else out.push(p);
  }
  return out.join("/");
}
function relationships(xml: string): Map<string, { target: string; type: string }> {
  const out = new Map<string, { target: string; type: string }>();
  for (const ev of scan(xml)) {
    if ((ev.t === "self" || ev.t === "open") && ev.name === "Relationship") {
      const id = attr(ev.attrs, "Id"), target = attr(ev.attrs, "Target");
      if (id && target) out.set(id, { target, type: attr(ev.attrs, "Type") ?? "" });
    }
  }
  return out;
}

// Regroupe des lignes en blocs ≤ max sans couper une ligne (une ligne trop longue est laissée à pack()).
function groupLines(lines: string[], max: number): string[] {
  const out: string[] = [];
  let cur: string[] = [], len = 0;
  for (const l of lines) {
    if (cur.length && len + l.length + 1 > max) { out.push(cur.join("\n")); cur = []; len = 0; }
    cur.push(l); len += l.length + 1;
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

function checkChars(n: number) {
  if (n > LIMITS.maxChars) throw new PermanentError(`Document trop volumineux : plus de ${LIMITS.maxChars.toLocaleString("fr-FR")} caractères de texte.`);
}

// ---------------------------------------------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------------------------------------------
type Frame = { k: "p" | "tc" | "tr" | "tbl"; buf: string[] };

export function docxBlocks(xml: string): string[] {
  const out: string[] = [];
  const stack: Frame[] = [];
  let inText = false, skip = 0;
  const emit = (text: string) => { const top = stack[stack.length - 1]; if (top && top.k === "tc") top.buf.push(text); else out.push(text); };
  for (const ev of scan(xml)) {
    if (ev.t === "text") {
      const top = stack[stack.length - 1];
      if (inText && !skip && top && top.k === "p") top.buf.push(unescapeXml(ev.text));
      continue;
    }
    const { name } = ev;
    if (name === "mc:Fallback") { if (ev.t === "open") skip++; else if (ev.t === "close") skip = Math.max(0, skip - 1); continue; }
    if (skip) continue;
    const top = stack[stack.length - 1];
    if (ev.t === "open") {
      if (name === "w:p" || name === "w:tc" || name === "w:tr" || name === "w:tbl") stack.push({ k: name.slice(2) as Frame["k"], buf: [] });
      else if (name === "w:t") inText = true;
    } else if (ev.t === "self") {
      if (top && top.k === "p") { if (name === "w:tab") top.buf.push(" "); else if (name === "w:br" || name === "w:cr") top.buf.push("\n"); }
    } else { // close
      if (name === "w:t") { inText = false; continue; }
      if (name !== "w:p" && name !== "w:tc" && name !== "w:tr" && name !== "w:tbl") continue;
      const f = stack.pop();
      if (!f || f.k !== name.slice(2)) throw new PermanentError("DOCX mal formé : balises déséquilibrées dans document.xml.");
      if (f.k === "p") {
        const t = clean(f.buf.join("")).replace(/[ \t]+\n/g, "\n").trim();
        if (t) emit(t);
      } else if (f.k === "tc") {
        const cell = f.buf.join(" ").replace(/\s*\n\s*/g, " ; ").trim();
        const row = stack[stack.length - 1];
        if (row && row.k === "tr") row.buf.push(cell);
      } else if (f.k === "tr") {
        if (f.buf.some((c) => c)) { const tbl = stack[stack.length - 1]; if (tbl && tbl.k === "tbl") tbl.buf.push(f.buf.join(" | ")); }
      } else if (f.buf.length) {
        for (const g of groupLines(f.buf, CHUNK_MAX)) emit(g);
      }
    }
  }
  if (stack.length) throw new PermanentError("DOCX mal formé : balises non fermées dans document.xml.");
  return out;
}

function extractDocx(files: Record<string, Uint8Array>): Extraction {
  const blocks = docxBlocks(xmlSource(files["word/document.xml"], "word/document.xml"));
  const characters = blocks.reduce((n, b) => n + b.length, 0);
  checkChars(characters);
  if (characters < 20) throw new PermanentError("DOCX sans texte exploitable : moins de 20 caractères extraits.");
  const pages: ExtractedPage[] = pack(blocks, PAGE_MAX, "\n\n").map((content) => ({
    content, chunks: pack(content.split(/\n\s*\n/), CHUNK_MAX, "\n\n"),
  }));
  return { pages, characters, details: { paragraphs_and_tables: blocks.length } };
}

// ---------------------------------------------------------------------------------------------------------------
// PPTX
// ---------------------------------------------------------------------------------------------------------------
const SKIP_PH = new Set(["sldNum", "dt", "ftr", "hdr"]);

export function slideLines(xml: string): string[] {
  const out: string[] = [];
  type F = { k: "sp" | "p" | "tc" | "tr" | "tbl"; buf: string[]; title?: boolean; skip?: boolean };
  const stack: F[] = [];
  let inText = false;
  const spOf = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].k === "sp") return stack[i]; return null; };
  const emit = (text: string, title: boolean) => {
    const top = stack[stack.length - 1];
    if (top && top.k === "tc") top.buf.push(text);
    else out.push(title ? `# ${text}` : text);
  };
  for (const ev of scan(xml)) {
    if (ev.t === "text") { const top = stack[stack.length - 1]; if (inText && top && top.k === "p") top.buf.push(unescapeXml(ev.text)); continue; }
    const { name } = ev;
    if (ev.t === "open") {
      if (name === "p:sp") stack.push({ k: "sp", buf: [] });
      else if (name === "a:p" || name === "a:tc" || name === "a:tr" || name === "a:tbl") stack.push({ k: name.slice(2) as F["k"], buf: [] });
      else if (name === "a:t") inText = true;
    } else if (ev.t === "self") {
      const sp = spOf();
      if (name === "p:ph" && sp) {
        const type = attr(ev.attrs, "type");
        if (type === "title" || type === "ctrTitle") sp.title = true;
        if (type && SKIP_PH.has(type)) sp.skip = true;
      } else if (name === "a:br") { const top = stack[stack.length - 1]; if (top && top.k === "p") top.buf.push("\n"); }
    } else {
      if (name === "a:t") { inText = false; continue; }
      if (name === "p:sp") { stack.pop(); continue; }
      if (name !== "a:p" && name !== "a:tc" && name !== "a:tr" && name !== "a:tbl") continue;
      const f = stack.pop();
      if (!f || f.k !== name.slice(2)) throw new PermanentError("PPTX mal formé : balises déséquilibrées dans une diapositive.");
      if (f.k === "p") {
        const t = clean(f.buf.join("")).replace(/[ \t]+\n/g, "\n").trim();
        const sp = spOf();
        if (t && !(sp && sp.skip)) emit(t, !!(sp && sp.title));
      } else if (f.k === "tc") {
        const cell = f.buf.join(" ").replace(/\s*\n\s*/g, " ; ").trim();
        const row = stack[stack.length - 1];
        if (row && row.k === "tr") row.buf.push(cell);
      } else if (f.k === "tr") {
        if (f.buf.some((c) => c)) { const tbl = stack[stack.length - 1]; if (tbl && tbl.k === "tbl") tbl.buf.push(f.buf.join(" | ")); }
      } else for (const l of f.buf) emit(l, false);
    }
  }
  if (stack.length) throw new PermanentError("PPTX mal formé : balises non fermées dans une diapositive.");
  return out;
}

function extractPptx(files: Record<string, Uint8Array>): Extraction {
  const rels = relationships(xmlSource(files["ppt/_rels/presentation.xml.rels"] ?? new Uint8Array(), "presentation.xml.rels"));
  const order: string[] = [];
  for (const ev of scan(xmlSource(files["ppt/presentation.xml"], "presentation.xml"))) {
    if ((ev.t === "self" || ev.t === "open") && ev.name === "p:sldId") {
      const rid = attr(ev.attrs, "r:id");
      const rel = rid ? rels.get(rid) : undefined;
      if (!rel) throw new PermanentError("PPTX mal formé : diapositive référencée sans relation.");
      order.push(resolveTarget("ppt", rel.target));
    }
  }
  if (!order.length) throw new PermanentError("PPTX sans aucune diapositive.");
  if (order.length > LIMITS.maxSlides) throw new PermanentError(`PPTX trop long : ${order.length} diapositives (maximum ${LIMITS.maxSlides}).`);
  const pages: ExtractedPage[] = [];
  const empty: number[] = [];
  let characters = 0;
  order.forEach((path, i) => {
    const data = files[path];
    if (!data) throw new PermanentError(`PPTX mal formé : diapositive ${i + 1} introuvable (${path}).`);
    const lines = slideLines(xmlSource(data, path));
    const content = lines.join("\n");
    characters += content.length;
    checkChars(characters);
    if (!content.trim()) { empty.push(i + 1); pages.push({ content: "", chunks: [], metadata: { slide: i + 1, empty: true } }); return; }
    pages.push({ content, chunks: pack(lines, CHUNK_MAX, "\n"), metadata: { slide: i + 1 } });
  });
  if (characters < 20) throw new PermanentError(`PPTX sans texte exploitable (${order.length} diapositive(s), aucune ne contient de texte).`);
  return { pages, characters, details: { slides: order.length, empty_slides: empty.slice(0, 100) } };
}

// ---------------------------------------------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------------------------------------------
const colIndex = (ref: string): number => {
  const m = /^([A-Za-z]{1,3})/.exec(ref);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  let cur: string[] | null = null, inT = false, inPh = 0;
  for (const ev of scan(xml)) {
    if (ev.t === "text") { if (cur && inT && !inPh) cur.push(unescapeXml(ev.text)); continue; }
    if (ev.name === "si") { if (ev.t === "open") cur = []; else if (ev.t === "self") out.push(""); else { out.push(clean((cur ?? []).join(""))); cur = null; } }
    else if (ev.name === "rPh") { if (ev.t === "open") inPh++; else if (ev.t === "close") inPh = Math.max(0, inPh - 1); }
    else if (ev.name === "t") inT = ev.t === "open";
    if (out.length > LIMITS.maxScannedCells) throw new PermanentError("Table de chaînes XLSX excessive.");
  }
  return out;
}

export function sheetRows(xml: string, sst: string[], budget: { scanned: number; valued: number }): string[][] {
  const rows: string[][] = [];
  let row: string[] | null = null;
  let nextCol = 0;
  let cell: { col: number; type: string; v: string | null; is: string[] } | null = null;
  let inV = false, inT = false, inIs = false;
  for (const ev of scan(xml)) {
    if (ev.t === "text") {
      if (!cell) continue;
      if (inV) cell.v = (cell.v ?? "") + unescapeXml(ev.text);
      else if (inIs && inT) cell.is.push(unescapeXml(ev.text));
      continue;
    }
    const { name } = ev;
    if (name === "row") {
      if (ev.t === "open") { row = []; nextCol = 0; } else if (ev.t === "close") { if (row) rows.push(row); row = null; } else rows.push([]);
    } else if (name === "c") {
      if (ev.t === "close") {
        if (cell && row) {
          let val: string | null = null;
          if (cell.type === "s") { const i = Number(cell.v); val = Number.isInteger(i) && i >= 0 && i < sst.length ? sst[i] : null; }
          else if (cell.type === "inlineStr") val = cell.is.join("");
          else if (cell.type === "b") val = cell.v === "1" ? "TRUE" : cell.v === "0" ? "FALSE" : null;
          else val = cell.v;
          val = val === null ? null : clean(val).trim();
          if (val) { // une cellule sans valeur n'est pas une valeur
            if (++budget.valued > LIMITS.maxValuedCells) throw new PermanentError(`Classeur trop volumineux : plus de ${LIMITS.maxValuedCells.toLocaleString("fr-FR")} cellules renseignées.`);
            row[cell.col] = val;
          }
        }
        cell = null; inV = inIs = inT = false;
      } else {
        if (++budget.scanned > LIMITS.maxScannedCells) throw new PermanentError("Classeur trop volumineux : nombre de cellules analysées excessif.");
        const ref = attr(ev.attrs, "r");
        const ci = ref ? colIndex(ref) : -1;
        const col = ci >= 0 ? ci : nextCol;
        nextCol = col + 1;
        if (ev.t === "open") cell = { col, type: attr(ev.attrs, "t") ?? "n", v: null, is: [] };
      }
    } else if (name === "v") inV = ev.t === "open";
    else if (name === "is") inIs = ev.t === "open";
    else if (name === "t") inT = ev.t === "open";
  }
  return rows;
}

function extractXlsx(files: Record<string, Uint8Array>): Extraction {
  const wb = xmlSource(files["xl/workbook.xml"], "workbook.xml");
  const rels = relationships(xmlSource(files["xl/_rels/workbook.xml.rels"] ?? new Uint8Array(), "workbook.xml.rels"));
  const sheets: { name: string; path: string; hidden: boolean }[] = [];
  for (const ev of scan(wb)) {
    if ((ev.t === "self" || ev.t === "open") && ev.name === "sheet") {
      const name = clean(attr(ev.attrs, "name") ?? `Feuille ${sheets.length + 1}`);
      const rel = rels.get(attr(ev.attrs, "r:id") ?? "");
      if (!rel) throw new PermanentError(`XLSX mal formé : la feuille « ${name} » n'a pas de relation.`);
      if (!/\/worksheet$/.test(rel.type)) continue; // feuilles de graphique ou de dialogue : pas de données de cellules
      sheets.push({ name, path: resolveTarget("xl", rel.target), hidden: (attr(ev.attrs, "state") ?? "visible") !== "visible" });
    }
  }
  if (!sheets.length) throw new PermanentError("XLSX sans aucune feuille de calcul.");
  if (sheets.length > LIMITS.maxSheets) throw new PermanentError(`XLSX trop volumineux : ${sheets.length} feuilles (maximum ${LIMITS.maxSheets}).`);
  const sst = files["xl/sharedStrings.xml"] ? sharedStrings(xmlSource(files["xl/sharedStrings.xml"], "sharedStrings.xml")) : [];
  const budget = { scanned: 0, valued: 0 };
  const pages: ExtractedPage[] = [];
  const skippedHidden: string[] = [], emptySheets: string[] = [];
  let characters = 0;
  sheets.forEach((sh, si) => {
    if (sh.hidden) { skippedHidden.push(sh.name); return; }
    const data = files[sh.path];
    if (!data) throw new PermanentError(`XLSX mal formé : feuille « ${sh.name} » introuvable (${sh.path}).`);
    const raw = sheetRows(xmlSource(data, sh.path), sst, budget).filter((r) => r.some((c) => c !== undefined && c !== ""));
    if (!raw.length) { emptySheets.push(sh.name); return; }
    const minCol = raw.reduce((m, r) => Math.min(m, r.findIndex((c) => c !== undefined && c !== "")), Infinity);
    const lines = raw.map((r) => {
      const cells = Array.from({ length: r.length }, (_, i) => r[i] ?? "").slice(minCol);
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      return cells.join(" | ");
    });
    const prefix = `[Feuille : ${sh.name}]`;
    const header = lines.length > 1 ? lines[0] : null;
    const body = header ? lines.slice(1) : lines;
    for (let i = 0; i < body.length; i += LIMITS.xlsxRowsPerPage) {
      const slice = body.slice(i, i + LIMITS.xlsxRowsPerPage);
      const top = header ? `${prefix}\n${header}` : prefix;
      const content = [top, ...slice].join("\n");
      characters += content.length; checkChars(characters);
      pages.push({
        content,
        chunks: pack(slice, CHUNK_MAX - top.length - 1, "\n").map((c) => `${top}\n${c}`),
        metadata: { sheet: sh.name, sheet_index: si + 1, first_row: i + (header ? 2 : 1) },
      });
    }
  });
  if (!pages.length || characters < 20) throw new PermanentError("XLSX sans données exploitables (feuilles vides, masquées ou sans cellule renseignée).");
  return { pages, characters, details: { sheets: sheets.length, sheets_read: sheets.length - skippedHidden.length - emptySheets.length, hidden_skipped: skippedHidden, empty_sheets: emptySheets, valued_cells: budget.valued } };
}

// ---------------------------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------------------------
async function extractPdf(bytes: Uint8Array): Promise<Extraction> {
  if (bytes.length > LIMITS.maxPdfBytes) throw new PermanentError("PDF trop volumineux pour l'extraction (> 20 Mo).");
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes), { isEvalSupported: false, useSystemFonts: false, verbosity: 0 } as any);
  } catch (e) {
    const n = String((e as any)?.name ?? ""), m = String((e as any)?.message ?? e);
    if (/Password/i.test(n) || /password/i.test(m)) throw new PermanentError("PDF protégé par mot de passe : extraction impossible.");
    throw new PermanentError(`PDF corrompu ou illisible (${n || "erreur"}) : ${m.slice(0, 120)}`);
  }
  try {
    if (!(pdf.numPages >= 1)) throw new PermanentError("PDF sans aucune page.");
    if (pdf.numPages > LIMITS.maxPdfPages) throw new PermanentError(`PDF trop long : ${pdf.numPages} pages (maximum ${LIMITS.maxPdfPages}).`);
    // Un PDF sans couche texte (scan) n'est plus refusé : ses pages sont conservées (vides, marquées « scanned »)
    // et l'analyse les lit visuellement (Gemini reçoit le PDF lui-même).
    let layouts: ReturnType<typeof reconstructPdfPage>[] = [];
    let texts: string[];
    try {
      const t0 = Date.now();
      let detectFonts = true;
      const raw: { items: PdfItem[]; bold: Set<string> }[] = [];
      for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
        const page = await pdf.getPage(pageNo);
        const tc: any = await page.getTextContent();
        const bold = new Set<string>();
        // Détection du gras : lecture des opérateurs (coûteuse en CPU) seulement pendant un budget de 6 s ; ensuite on réutilise
        // les polices déjà résolues du document (identifiants communs à toutes les pages), sans relire les opérateurs.
        if (detectFonts && Date.now() - t0 < 6_000) {
          try { await page.getOperatorList(); } catch { detectFonts = false; }
        }
        for (const id of Object.keys(tc.styles ?? {})) {
          try { const f: any = (page as any).commonObjs.get(id); if (f && (f.bold === true || isBoldFontName(f.name))) bold.add(id); } catch { /* police non résolue */ }
        }
        raw.push({ items: (tc.items ?? []) as PdfItem[], bold });
        try { (page as any).cleanup?.(); } catch { /* ignoré */ }
      }
      const bodySize = chooseBodySize(raw.map((r) => r.items));
      layouts = raw.map((r) => reconstructPdfPage(r.items, { bodySize, boldFonts: r.bold }));
      texts = layouts.map((l) => l.text);
      if (!texts.some(Boolean)) {
        // Aucune couche texte exploitable par notre reconstruction : dernier essai avec l'extracteur d'unpdf.
        const alt = (await extractText(pdf, { mergePages: false })).text as string[];
        if (alt.some((t) => String(t).trim())) { texts = alt; layouts = []; }
      }
    } catch (e) {
      try { texts = (await extractText(pdf, { mergePages: false })).text as string[]; layouts = []; }
      catch { throw new PermanentError(`PDF illisible pendant l'extraction : ${String((e as any)?.message ?? e).slice(0, 120)}`); }
    }
    const pages: ExtractedPage[] = [];
    const empty: number[] = [], scanned: number[] = [], formulaPages: number[] = [], garbledPages: number[] = [];
    let characters = 0, headings = 0;
    texts.forEach((rawText, i) => {
      const content = clean(rawText).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
      const L = layouts[i];
      const plain = stripHeadingMarkers(content);
      characters += plain.length; checkChars(characters);
      const isScanned = L ? L.scanned : plain.replace(/\s/g, "").length < 25;
      if (isScanned) scanned.push(i + 1);
      if (L?.formulaRich) formulaPages.push(i + 1);
      if (L?.garbledPage) garbledPages.push(i + 1);
      headings += L?.headings ?? 0;
      const meta = {
        pdf_page: i + 1, text_layer: !isScanned, scanned: isScanned, formula_rich: !!L?.formulaRich, garbled: !!L?.garbledPage,
        headings: L?.headings ?? 0, layout_lines: L?.lines ?? null, positioned_text_items: L?.positioned ?? null,
      };
      if (!content) { empty.push(i + 1); pages.push({ content: "", chunks: [], metadata: { ...meta, empty: true } }); return; }
      pages.push({ content, chunks: pack(plain.split(/\n\s*\n/), CHUNK_MAX, "\n\n"), metadata: meta });
    });
    return {
      pages, characters,
      details: {
        pdf_pages: texts.length, empty_pages: empty.slice(0, 100), scanned_pages: scanned.slice(0, 200), formula_pages: formulaPages.slice(0, 200),
        garbled_pages: garbledPages.slice(0, 200), headings_detected: headings, layout_pages: layouts.length,
        positioned_text_items: layouts.reduce((n, x) => n + x.positioned, 0),
        ...(scanned.length ? { vision_required: true } : {}),
      },
    };
  } finally {
    try { await (pdf as any).destroy?.(); } catch { /* ressources déjà libérées */ }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Point d'entrée unique pour les formats binaires : un seul passage en mémoire
// ---------------------------------------------------------------------------------------------------------------
export async function extractBinary(declared: BinaryFormat, bytes: Uint8Array): Promise<Extraction & { format: BinaryFormat }> {
  const kind = sniff(bytes);
  if (declared === "pdf") {
    if (kind !== "pdf") throw new PermanentError(`Le contenu du fichier (${describeSniff(kind)}) ne correspond pas au format déclaré (PDF).`);
    return { format: "pdf", ...(await extractPdf(bytes)) };
  }
  if (kind !== "zip") {
    throw new PermanentError(`Le contenu du fichier (${describeSniff(kind)}) ne correspond pas au format déclaré (${declared.toUpperCase()}) : ce n'est pas un document Office OOXML.`);
  }
  const files = openZip(bytes);
  const real = detectOffice(files);
  if (!real) throw new PermanentError("Archive ZIP sans structure Office reconnue (DOCX, PPTX ou XLSX).");
  if (real !== declared) throw new PermanentError(`Le contenu du fichier (${real.toUpperCase()}) ne correspond pas au format déclaré (${declared.toUpperCase()}).`);
  if (real === "docx") return { format: real, ...extractDocx(files) };
  if (real === "pptx") return { format: real, ...extractPptx(files) };
  return { format: real, ...extractXlsx(files) };
}
