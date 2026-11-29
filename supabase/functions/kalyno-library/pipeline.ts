// Étapes du pipeline documentaire KALYNO. Chaque étape est idempotente : relancée, elle remplace son propre résultat.
export class PermanentError extends Error {}

export type Stage = "extract" | "analyze" | "validate" | "publish";
export type StageResult = { next: Stage | null; progress: number; details?: Record<string, unknown> };

export const STAGE_STATUS: Record<Stage, string> = {
  extract: "extracting", analyze: "analyzing", validate: "validating", publish: "validating",
};
export const NEXT_STAGE: Record<Stage, Stage | null> = {
  extract: "analyze", analyze: "validate", validate: "publish", publish: null,
};

const PAGE_MAX = 3500;
const CHUNK_MAX = 1200;
const CSV_ROWS_PER_PAGE = 40;

// Regroupe des morceaux de texte en blocs de taille bornée sans jamais perdre de caractères utiles.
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

function formatOf(doc: any): "txt" | "csv" | null {
  const name = String(doc.filename ?? "").toLowerCase();
  if (doc.mime_type === "text/plain" || name.endsWith(".txt")) return "txt";
  if (doc.mime_type === "text/csv" || name.endsWith(".csv")) return "csv";
  return null;
}

async function insertBatches(admin: any, table: string, rows: any[], select?: string) {
  const saved: any[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    const q = admin.from(table).insert(rows.slice(i, i + 200));
    const { data, error } = await (select ? q.select(select) : q);
    if (error) throw new Error(`${table}_insert_failed: ${error.message}`.slice(0, 300));
    if (select) saved.push(...(data ?? []));
  }
  return saved;
}

async function extract(admin: any, doc: any): Promise<StageResult> {
  const fmt = formatOf(doc);
  if (!fmt) {
    throw new PermanentError(`Format non pris en charge par ce déploiement (${doc.mime_type}). Formats actifs : TXT, CSV.`);
  }
  const { data: blob, error: dlErr } = await admin.storage.from("kalyno-documents").download(doc.storage_path);
  if (dlErr || !blob) throw new Error(`download_failed: ${dlErr?.message ?? "vide"}`.slice(0, 300));
  const text = new TextDecoder("utf-8", { fatal: false }).decode(await blob.arrayBuffer())
    .replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (text.length < 20) throw new PermanentError("Document vide ou illisible : moins de 20 caractères extraits.");
  if ((text.match(/\uFFFD/g) ?? []).length > text.length * 0.02) {
    throw new PermanentError("Encodage invalide : le fichier n'est pas de l'UTF-8 lisible (caractères corrompus).");
  }

  const pages: { content: string; chunks: string[] }[] = [];
  if (fmt === "txt") {
    for (const page of pack(text.split(/\n\s*\n/), PAGE_MAX, "\n\n")) {
      pages.push({ content: page, chunks: pack(page.split(/\n\s*\n/), CHUNK_MAX, "\n\n") });
    }
  } else {
    const lines = text.split("\n").filter((l) => l.trim());
    const header = lines[0];
    const rows = lines.slice(1);
    if (!rows.length) throw new PermanentError("CSV sans ligne de données.");
    for (let i = 0; i < rows.length; i += CSV_ROWS_PER_PAGE) {
      const slice = rows.slice(i, i + CSV_ROWS_PER_PAGE);
      pages.push({
        content: [header, ...slice].join("\n"),
        chunks: pack(slice, CHUNK_MAX - header.length - 1, "\n").map((c) => header + "\n" + c),
      });
    }
  }
  if (!pages.length) throw new PermanentError("Aucun contenu exploitable après découpage.");

  // Remplace un éventuel résultat précédent (idempotence) ; les chunks suivent par cascade.
  const { error: delErr } = await admin.from("document_pages").delete().eq("document_id", doc.id);
  if (delErr) throw new Error(`reset_failed: ${delErr.message}`.slice(0, 300));
  const savedPages = await insertBatches(admin, "document_pages",
    pages.map((p, i) => ({ document_id: doc.id, page_number: i + 1, content: p.content, metadata: { format: fmt } })),
    "id,page_number");
  const idByPage = new Map<number, string>(savedPages.map((p: any) => [p.page_number, p.id]));
  let position = 0;
  const chunkRows = pages.flatMap((p, i) => p.chunks.map((content) => ({
    document_id: doc.id, page_id: idByPage.get(i + 1), page_number: i + 1,
    position: position++, content, metadata: { format: fmt },
  })));
  await insertBatches(admin, "document_chunks", chunkRows);

  // Vérification : on ne déclare rien terminé sans relire ce qui a été enregistré.
  const [{ count: pc }, { count: cc }] = await Promise.all([
    admin.from("document_pages").select("id", { count: "exact", head: true }).eq("document_id", doc.id),
    admin.from("document_chunks").select("id", { count: "exact", head: true }).eq("document_id", doc.id),
  ]);
  if (pc !== pages.length || cc !== chunkRows.length) {
    throw new Error(`verification_failed: pages ${pc}/${pages.length}, chunks ${cc}/${chunkRows.length}`);
  }
  const { error: upErr } = await admin.from("source_documents")
    .update({ page_count: pages.length, extracted_at: new Date().toISOString() }).eq("id", doc.id);
  if (upErr) throw new Error(`doc_update_failed: ${upErr.message}`.slice(0, 300));
  return { next: "analyze", progress: 40, details: { format: fmt, pages: pages.length, chunks: chunkRows.length, characters: text.length } };
}

export async function runStage(admin: any, stage: Stage, doc: any): Promise<StageResult> {
  if (stage === "extract") return await extract(admin, doc);
  throw new PermanentError(`L'étape « ${stage} » n'est pas encore déployée (analyse Gemini, contrôle qualité et publication arrivent aux étapes D et E).`);
}
