// Éléments partagés par le pipeline et les extracteurs (aucune logique métier ici).
export class PermanentError extends Error {}
export class ReviewRequiredError extends PermanentError {}

export const PAGE_MAX = 3500;
export const CHUNK_MAX = 1200;

// Regroupe des morceaux de texte en blocs de taille bornée sans jamais perdre de caractères utiles.
// (Déplacé à l'identique depuis pipeline.ts : le comportement TXT/CSV ne change pas.)
export function pack(parts: string[], max: number, join: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let p of parts) {
    p = p.trim();
    if (!p) continue;
    while (p.length > max) {
      let cut = p.lastIndexOf(" ", max);
      if (cut < max / 2) cut = max;
      if (cur) { out.push(cur); cur = ""; }
      out.push(p.slice(0, cut).trim());
      p = p.slice(cut).trim();
    }
    if (!p) continue;
    if (cur && cur.length + join.length + p.length > max) { out.push(cur); cur = p; }
    else cur = cur ? cur + join + p : p;
  }
  if (cur) out.push(cur);
  return out;
}

export type ExtractedPage = { content: string; chunks: string[]; metadata?: Record<string, unknown> };
export type Extraction = { pages: ExtractedPage[]; characters: number; details: Record<string, unknown> };
