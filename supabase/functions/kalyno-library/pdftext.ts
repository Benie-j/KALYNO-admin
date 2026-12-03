// Reconstruction du texte d'une page PDF à partir des éléments pdf.js : ordre visuel, paragraphes, titres (taille/gras),
// exposants et indices, et diagnostics de page (scannée, formules, texte corrompu). Fonctions pures, testables hors ligne.

export type PdfItem = { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string };
export type PageOpts = { bodySize?: number; boldFonts?: Set<string>; paragraphs?: boolean };
export type PageLayout = {
  text: string; lines: number; positioned: number; headings: number; chars: number;
  supSub: number; mathSymbols: number; garbled: number; maxSize: number; scanned: boolean; formulaRich: boolean; garbledPage: boolean;
};

type Row = { x: number; y: number; h: number; width: number; text: string; font: string; sup?: string; sub?: string };

const MATH_SYMBOLS = /[∑∫√∞≤≥≠≈∈∉∀∃π±×÷→⇒⇔∪∩⊂⊃∅°²³¹⁰⁴⁵⁶⁷⁸⁹½¼¾∆∇∂]/g;
const GARBLED = /[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

const numberOr = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);

// Taille de corps du document : taille la plus fréquente, pondérée par le nombre de caractères.
export function chooseBodySize(pages: PdfItem[][]): number {
  const hist = new Map<number, number>();
  for (const items of pages) for (const it of items) {
    const s = String(it?.str ?? "").trim(); if (!s) continue;
    const tr = Array.isArray(it.transform) ? it.transform : [];
    const h = Math.abs(numberOr(tr[3], 0)) || numberOr(it.height, 0); if (!(h > 0)) continue;
    const k = Math.round(h * 2) / 2; hist.set(k, (hist.get(k) ?? 0) + s.length);
  }
  let best = 0, bestN = 0;
  for (const [k, n] of hist) if (n > bestN || (n === bestN && k < best)) { best = k; bestN = n; }
  return best || 11;
}

export function reconstructPdfPage(items: PdfItem[], opts: PageOpts = {}): PageLayout {
  const rows: Row[] = [];
  let positioned = 0;
  for (const item of items ?? []) {
    const value = String(item?.str ?? ""); if (!value) continue;
    const tr = Array.isArray(item.transform) ? item.transform : [];
    const x = Number(tr[4]), y = Number(tr[5]);
    const h = Math.max(1, Math.abs(Number(tr[3])) || Number(item.height) || 10);
    const width = Math.max(0, Number(item.width) || 0), font = String(item.fontName ?? "");
    if (Number.isFinite(x) && Number.isFinite(y)) { rows.push({ x, y, h, width, text: value, font }); positioned++; }
    else rows.push({ x: Number.MAX_SAFE_INTEGER, y: 0, h, width, text: value, font });
  }
  const empty: PageLayout = { text: "", lines: 0, positioned: 0, headings: 0, chars: 0, supSub: 0, mathSymbols: 0, garbled: 0, maxSize: 0, scanned: true, formulaRich: false, garbledPage: false };
  if (!rows.length) return empty;

  // Exposants / indices : petits éléments collés à droite d'un élément plus grand et décalés verticalement.
  let supSub = 0;
  const big = rows.filter((r) => r.text.trim());
  const attached = new Set<Row>();
  for (const s of big) {
    if (!s.text.trim() || s.text.trim().length > 6) continue;
    let host: Row | null = null, bestScore = Infinity;
    for (const b of big) {
      if (b === s || attached.has(b) || b.h < s.h * 1.2) continue;
      const dy = s.y - b.y; if (Math.abs(dy) < b.h * 0.15 || Math.abs(dy) > b.h * 0.95) continue;
      const gap = s.x - (b.x + b.width); if (gap < -b.h * 0.4 || gap > b.h * 0.6) continue;
      const score = Math.abs(gap) + Math.abs(dy) * 0.1; if (score < bestScore) { bestScore = score; host = b; }
    }
    if (host) { const kind = s.y > host.y ? "sup" : "sub"; host[kind] = (host[kind] ?? "") + s.text.trim(); attached.add(s); supSub++; }
  }
  const main = rows.filter((r) => !attached.has(r));

  const lines: { y: number; h: number; items: Row[] }[] = [];
  for (const item of main.sort((a, b) => b.y - a.y || a.x - b.x)) {
    let line = lines.find((v) => Math.abs(v.y - item.y) <= Math.max(2, Math.min(v.h, item.h) * 0.38));
    if (!line) { line = { y: item.y, h: item.h, items: [] }; lines.push(line); }
    line.items.push(item); line.y = (line.y * (line.items.length - 1) + item.y) / line.items.length; line.h = Math.max(line.h, item.h);
  }
  lines.sort((a, b) => b.y - a.y);

  const body = opts.bodySize ?? 0, bold = opts.boldFonts;
  const out: string[] = [];
  let prevY: number | null = null, prevH = 0, headings = 0, chars = 0, maxSize = 0;
  for (const line of lines) {
    const sorted = line.items.sort((a, b) => a.x - b.x);
    let text = "", prev: Row | null = null;
    for (const item of sorted) {
      if (prev) {
        const gap = item.x - (prev.x + prev.width);
        if (gap > Math.max(1.5, Math.min(prev.h, item.h) * 0.22) && !/\s$/.test(text) && !/^\s/.test(item.text)) text += " ";
      }
      text += item.text;
      if (item.sup) text += "^{" + item.sup + "}";
      if (item.sub) text += "_{" + item.sub + "}";
      prev = item;
    }
    text = text.replace(/[ \t]+$/g, "");
    if (!text.trim()) continue;
    const visible = sorted.filter((i) => i.text.trim());
    const size = Math.max(...visible.map((i) => i.h));
    maxSize = Math.max(maxSize, size); chars += text.trim().length;
    // Saut de paragraphe : écart vertical nettement supérieur à l'interligne courant.
    if (opts.paragraphs !== false && prevY !== null && prevY - line.y > Math.max(prevH, line.h) * 1.75) out.push("");
    let prefix = "";
    if (body > 0) {
      const plain = text.replace(/\^\{[^}]*\}|_\{[^}]*\}/g, "").trim();
      const letters = plain.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
      const allBold = !!bold && visible.length > 0 && visible.every((i) => bold.has(i.font));
      const ratio = size / body;
      const upper = letters.length >= 4 && letters === letters.toUpperCase();
      const short = plain.length <= 130 && !/[,;]$/.test(plain);
      if (short && plain.length >= 2) {
        if (ratio >= 1.55) prefix = "# ";
        else if (ratio >= 1.3) prefix = "## ";
        else if (ratio >= 1.12 || (allBold && plain.length <= 90 && ratio >= 0.95) || (upper && plain.length <= 90 && ratio >= 0.95)) prefix = "### ";
      }
      if (prefix) headings++;
    }
    out.push(prefix + text);
    prevY = line.y; prevH = line.h;
  }
  const finalText = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const flat = finalText.replace(/^#{1,3} /gm, "");
  const mathSymbols = (flat.match(MATH_SYMBOLS) ?? []).length, garbled = (flat.match(GARBLED) ?? []).length;
  const letters = Math.max(1, flat.replace(/\s/g, "").length);
  return {
    text: finalText, lines: out.filter(Boolean).length, positioned, headings, chars: flat.replace(/\s/g, "").length,
    supSub, mathSymbols, garbled, maxSize,
    scanned: flat.replace(/\s/g, "").length < 25,
    formulaRich: supSub >= 3 || mathSymbols >= 4 || (supSub + mathSymbols) / letters > 0.02,
    garbledPage: garbled / letters > 0.03,
  };
}

// Compatibilité : ancienne signature (sans titres), conservée pour les tests existants.
export function reconstructPdfTextItems(items: PdfItem[]): { text: string; lines: number; positioned: number } {
  const r = reconstructPdfPage(items, { paragraphs: false });
  return { text: r.text, lines: r.lines, positioned: r.positioned };
}

export const isBoldFontName = (name: unknown) => /bold|black|heavy|semibold|demi|extrabold/i.test(String(name ?? ""));
export const stripHeadingMarkers = (t: string) => t.replace(/^#{1,3} /gm, "");
