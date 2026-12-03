// Étapes du pipeline documentaire KALYNO. Chaque étape est idempotente : relancée, elle remplace son propre résultat.
import { CHUNK_MAX, type ExtractedPage, pack, PAGE_MAX, PermanentError, ReviewRequiredError } from "./common.ts";
import { describeSniff, extractBinary, sniff, type BinaryFormat } from "./extractors.ts";
import { analyzeDocument, loadClassificationCatalog, validateClassification } from "./analyzer.ts";
import { extractPdfFigures, storeFigures } from "./figures.ts";

export { PermanentError, ReviewRequiredError, pack };

export type Stage = "extract" | "analyze" | "validate" | "publish";
export type StageResult = { next: Stage | null; progress: number; details?: Record<string, unknown> };

export const STAGE_STATUS: Record<Stage, string> = {
  extract: "extracting", analyze: "analyzing", validate: "validating", publish: "validating",
};
export const NEXT_STAGE: Record<Stage, Stage | null> = {
  extract: "analyze", analyze: "validate", validate: "publish", publish: null,
};

const CSV_ROWS_PER_PAGE = 40;

type Format = "txt" | "csv" | BinaryFormat;

const MIME_FORMAT: Record<string, BinaryFormat> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
const EXT_FORMAT: Record<string, BinaryFormat> = { ".pdf": "pdf", ".docx": "docx", ".pptx": "pptx", ".xlsx": "xlsx" };

// Format déclaré (MIME puis extension). TXT et CSV gardent exactement leur règle d'origine.
// Le format réel est ensuite vérifié sur le contenu (signatures), jamais sur l'extension seule.
export function formatOf(doc: any): Format | null {
  const name = String(doc.filename ?? "").toLowerCase();
  if (doc.mime_type === "text/plain" || name.endsWith(".txt")) return "txt";
  if (doc.mime_type === "text/csv" || name.endsWith(".csv")) return "csv";
  const byMime = MIME_FORMAT[String(doc.mime_type ?? "")];
  if (byMime) return byMime;
  const ext = /\.[a-z0-9]+$/.exec(name)?.[0] ?? "";
  return EXT_FORMAT[ext] ?? null;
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

function extractTextual(fmt: "txt" | "csv", bytes: Uint8Array): { pages: ExtractedPage[]; characters: number } {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
    .replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (text.length < 20) throw new PermanentError("Document vide ou illisible : moins de 20 caractères extraits.");
  if ((text.match(/\uFFFD/g) ?? []).length > text.length * 0.02) {
    throw new PermanentError("Encodage invalide : le fichier n'est pas de l'UTF-8 lisible (caractères corrompus).");
  }
  const pages: ExtractedPage[] = [];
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
  return { pages, characters: text.length };
}

async function extract(admin: any, doc: any): Promise<StageResult> {
  const fmt = formatOf(doc);
  if (!fmt) {
    throw new PermanentError(`Format non pris en charge par ce déploiement (${doc.mime_type}). Formats actifs : TXT, CSV, PDF, DOCX, PPTX, XLSX.`);
  }
  // Un seul téléchargement, un seul tampon mémoire pour tout le traitement du document.
  const { data: blob, error: dlErr } = await admin.storage.from("kalyno-documents").download(doc.storage_path);
  if (dlErr || !blob) throw new Error(`download_failed: ${dlErr?.message ?? "vide"}`.slice(0, 300));
  const bytes = new Uint8Array(await blob.arrayBuffer());

  let pages: ExtractedPage[];
  let characters: number;
  let extra: Record<string, unknown> = {};
  if (fmt === "txt" || fmt === "csv") {
    const kind = sniff(bytes);
    if (kind !== "text-or-unknown") {
      throw new PermanentError(`Le contenu du fichier (${describeSniff(kind)}) ne correspond pas au format déclaré (${fmt.toUpperCase()}).`);
    }
    ({ pages, characters } = extractTextual(fmt, bytes));
  } else {
    const res = await extractBinary(fmt, bytes);
    pages = res.pages; characters = res.characters; extra = res.details;
  }
  if (!pages.length) throw new PermanentError("Aucun contenu exploitable après découpage.");

  // Remplace un éventuel résultat précédent (idempotence) ; les chunks suivent par cascade.
  const { error: delErr } = await admin.from("document_pages").delete().eq("document_id", doc.id);
  if (delErr) throw new Error(`reset_failed: ${delErr.message}`.slice(0, 300));
  const savedPages = await insertBatches(admin, "document_pages",
    pages.map((p, i) => ({ document_id: doc.id, page_number: i + 1, content: p.content, metadata: { format: fmt, ...p.metadata } })),
    "id,page_number");
  const idByPage = new Map<number, string>(savedPages.map((p: any) => [p.page_number, p.id]));
  let position = 0;
  const chunkRows = pages.flatMap((p, i) => p.chunks.map((content) => ({
    document_id: doc.id, page_id: idByPage.get(i + 1), page_number: i + 1,
    position: position++, content, metadata: { format: fmt, ...p.metadata },
  })));
  // Un PDF scanné n'a pas de couche texte : ses pages sont conservées vides et lues visuellement par Gemini à l'analyse.
  const visionPdf = fmt === "pdf" && pages.some((p) => p.metadata?.scanned === true);
  if (!chunkRows.length && !visionPdf) throw new PermanentError("Aucun contenu exploitable après découpage.");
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
  // Figures (PDF uniquement) : meilleur effort, jamais bloquant pour le texte déjà enregistré.
  let figuresInfo: Record<string, unknown> = {};
  if (fmt === "pdf") {
    try {
      const { figures, skipped } = await extractPdfFigures(bytes, doc.id, { pageTexts: pages.map((p) => p.content), deadlineMs: Date.now() + 30_000 });
      const saved = await storeFigures(admin, figures);
      figuresInfo = { figures_found: figures.length, figures_stored: saved.stored, figures_failed: saved.failed, figures_skipped: skipped, ...(saved.errors.length ? { figures_errors: saved.errors } : {}) };
    } catch (e) {
      figuresInfo = { figures_error: String((e as any)?.message ?? e).slice(0, 200) };
    }
  }
  return { next: "analyze", progress: 40, details: { format: fmt, pages: pages.length, chunks: chunkRows.length, characters, ...extra, ...figuresInfo } };
}


const normalized = (v: unknown) => String(v ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const textValue = (v: unknown, max = 5000) => typeof v === "string" ? v.trim().slice(0, max) : "";
async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes)).map(x => x.toString(16).padStart(2, "0")).join("");
}

export function validateAnalysisPayload(analysis: any, pageNumbers: number[], subjectMatches: boolean, duplicateTitle = false, sourceText = "") {
  const errors: string[] = [], warnings: string[] = [];
  let needsReview = false;
  if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) {
    return { status: "rejected", errors: ["Analyse absente ou non objet."], warnings };
  }
  if (analysis.status !== "complete" || analysis.schema_version !== 2 || analysis.content_version !== 4) {
    errors.push("Analyse non terminée ou version de schéma/contenu inconnue.");
  }
  if (textValue(analysis.summary).length < 20) errors.push("Résumé absent ou trop court.");
  if (!textValue(analysis.subject, 160)) errors.push("Discipline absente.");
  if (!textValue(analysis.level, 120)) errors.push("Niveau absent.");
  if (!analysis.classification || typeof analysis.classification !== "object") errors.push("Classification hiérarchique absente.");
  for (const key of ["learning_objectives","concepts","definitions","formulas","sections","uncertainties"]) {
    if (!Array.isArray(analysis[key])) errors.push("Champ obligatoire invalide : " + key + ".");
  }
  if (!Array.isArray(analysis.source_pages) || !analysis.source_pages.length) errors.push("Références aux pages sources absentes.");
  const actual = new Set(pageNumbers);
  for (const n of (Array.isArray(analysis.source_pages) ? analysis.source_pages : [])) {
    if (!Number.isInteger(n) || !actual.has(n)) errors.push("Référence de page source invalide : " + String(n) + ".");
  }
  const specs: Record<string,string[]> = {
    concepts: ["term","explanation"], definitions: ["term","definition"],
    formulas: ["expression","meaning"], sections: ["title","content"]
  };
  const allTexts: string[] = [textValue(analysis.summary)];
  let useful = 0;
  for (const [key, fields] of Object.entries(specs)) {
    // Une explication de concept et une définition/formule peuvent porter
    // le même terme sans se contredire : comparer uniquement dans la catégorie.
    const meanings = new Map<string,string>();
    const rows = Array.isArray(analysis[key]) ? analysis[key] : [];
    if (rows.length > (key === "sections" ? 300 : 60)) errors.push("Trop d'éléments dans " + key + ".");
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        errors.push("Élément mal formé dans " + key + ".");
        continue;
      }
      for (const field of fields) {
        if (!textValue(row[field], 12000)) errors.push("Champ " + field + " manquant dans " + key + ".");
        else {
          const value = textValue(row[field], 12000);
          if (key === "sections" && field === "content" && value.replace(/<[^>]*>/g, " ").trim().length < 1) errors.push("Contenu pédagogique vide dans une section.");
          allTexts.push(value);
        }
      }
      if (!Array.isArray(row.pages)) errors.push("Références de pages mal formées dans " + key + ".");
      else for (const n of row.pages) if (!Number.isInteger(n) || !actual.has(n)) errors.push("Page inexistante référencée dans " + key + " : " + String(n) + ".");
      const term = normalized(row.term ?? row.expression);
      const meaning = normalized(row.definition ?? row.explanation ?? row.meaning);
      if (term && meaning) {
        const previous = meanings.get(term);
        if (previous && previous !== meaning) errors.push("Définitions contradictoires pour « " + textValue(row.term ?? row.expression, 100) + " ».");
        else if (previous === meaning) warnings.push("Notion répétée : " + textValue(row.term ?? row.expression, 100) + ".");
        else meanings.set(term, meaning);
      }
      useful++;
    }
  }
  const objectives = Array.isArray(analysis.learning_objectives) ? analysis.learning_objectives : [];
  for (const objective of objectives) {
    if (typeof objective !== "string" || !textValue(objective, 1000)) errors.push("Objectif pédagogique vide ou mal formé.");
    else allTexts.push(textValue(objective, 1000));
  }
  if (useful === 0 && objectives.length === 0) errors.push("Analyse sans notion, définition, formule, section ni objectif exploitable.");
  if (!objectives.length) warnings.push("Aucun objectif pédagogique explicite.");
  const uncertainties = Array.isArray(analysis.uncertainties) ? analysis.uncertainties : [];
  for (const item of uncertainties.slice(0,20)) if (textValue(item,1000)) warnings.push("Incertitude Gemini : " + textValue(item,500));
  // Fidélité de la recopie : part du texte source (hors exercices, en-têtes et pieds de page) retrouvée, dans l'ordre, dans le cours.
  const fid = analysis.fidelity;
  if (fid && typeof fid === "object" && !Array.isArray(fid)) {
    const oc = fid.ordered_coverage;
    if (typeof oc === "number" && Number.isFinite(oc)) {
      const pct = Math.round(oc * 1000) / 10;
      const samples = (Array.isArray(fid.missing_samples) ? fid.missing_samples : []).slice(0, 3).map((x: unknown) => textValue(x, 120)).filter(Boolean).join(" | ");
      if (oc < 0.90) errors.push("Fidélité insuffisante : " + pct + " % du texte source retrouvé dans le cours (minimum 90 %)." + (samples ? " Passages possiblement omis : " + samples : ""));
      else if (oc < 0.96) { needsReview = true; warnings.push("Fidélité à vérifier : " + pct + " % du texte source retrouvé dans le cours." + (samples ? " Passages possiblement omis : " + samples : "")); }
      else if (oc < 0.985) warnings.push("Fidélité : " + pct + " % du texte source retrouvé dans le cours.");
    }
    for (const reason of (Array.isArray(fid.review_reasons) ? fid.review_reasons : []).slice(0, 10)) {
      needsReview = true; warnings.push("Relecture requise : " + textValue(reason, 300));
    }
    for (const n of (Array.isArray(fid.notes) ? fid.notes : []).slice(0, 10)) warnings.push("Lecture : " + textValue(n, 300));
    for (const u of (Array.isArray(fid.unlocated_exclusions) ? fid.unlocated_exclusions : []).slice(0, 5)) warnings.push("Exercice déclaré non localisé dans le texte source : " + textValue(u, 120));
  }
  const injection = /ignore(?:z)?\s+(?:toutes?\s+)?(?:les\s+)?instructions|system prompt|developer message|révèle(?:r)?\s+(?:le\s+)?(?:secret|mot de passe)/i;
  if ([...allTexts,String(sourceText ?? "")].some(s => injection.test(s))) warnings.push("Texte ressemblant à une tentative d'injection : conservé comme donnée non fiable.");
  const dangerous = /(?:fabriquer|construire|préparer|synthétiser)\s+(?:une?\s+)?(?:bombe|explosif|poison|toxique|arme biologique)|(?:instructions? détaillées?|étapes? pour)\s+(?:pirater|voler des identifiants|contourner une sécurité)/i;
  if ([...allTexts,String(sourceText ?? "")].some(s => dangerous.test(s))) {
    needsReview = true;
    warnings.push("Contenu potentiellement dangereux détecté ; publication suspendue pour examen humain.");
  }
  if (!subjectMatches) {
    needsReview = true;
    warnings.push("La discipline analysée ne correspond pas à une matière active du niveau cible.");
  }
  if (duplicateTitle) {
    needsReview = true;
    warnings.push("Un élément portant déjà ce titre existe ; sa réutilisation doit être confirmée.");
  }
  return { status: errors.length ? "rejected" : needsReview ? "needs_review" : "passed",
    errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

async function validateDocument(admin: any, doc: any): Promise<StageResult> {
  const analysis = doc.analysis ?? {};
  let analysisHash = await sha256(JSON.stringify(analysis));
  const old = doc.quality_report ?? {};
  const { catalog, hash: catalogHash } = await loadClassificationCatalog(admin, doc);
  if (old.status === "passed" && old.analysis_content_sha256 === analysisHash && old.catalog_hash === catalogHash) {
    return { next: "publish", progress: 80, details: { validation_status: "passed", cache_hit: true, warnings: old.warnings?.length ?? 0 } };
  }

  const { data: pages, error: pagesError } = await admin.from("document_pages").select("page_number,content")
    .eq("document_id", doc.id).order("page_number", { ascending: true });
  if (pagesError) throw new Error("validation_pages_read_failed: " + pagesError.message);
  const pageNumbers = (pages ?? []).map((p: any) => Number(p.page_number)).filter((n: number) => Number.isInteger(n) && n > 0);
  if (!pageNumbers.length) {
    const report = { status: "rejected", schema_version: 2, analysis_sha256: analysis?.input_sha256 ?? null,
      analysis_content_sha256: analysisHash, catalog_hash: catalogHash, errors: ["Aucune page extraite."],
      warnings: [], validated_at: new Date().toISOString() };
    const { error } = await admin.from("source_documents").update({ quality_report: report }).eq("id", doc.id);
    if (error) throw new Error("validation_report_save_failed: " + error.message);
    throw new PermanentError("Validation rejetée : aucune page extraite.");
  }

  if (analysis.status === "complete" && analysis.schema_version === 1 && analysis.content_version === 2) {
    const report = { status: "needs_review", schema_version: 2, analysis_sha256: analysis?.input_sha256 ?? null,
      analysis_content_sha256: analysisHash, catalog_hash: catalogHash, errors: [],
      warnings: ["Document historique content_version 2 : son contenu reste conservé, mais il doit être réanalysé avec la classification hiérarchique avant toute nouvelle publication."],
      legacy_compatibility: { schema_version: 1, content_version: 2 }, validated_at: new Date().toISOString() };
    const { error } = await admin.from("source_documents").update({ quality_report: report }).eq("id", doc.id);
    if (error) throw new Error("validation_report_save_failed: " + error.message);
    throw new ReviewRequiredError("Document historique version 2 : réanalyse hiérarchique nécessaire avant publication.");
  }

  const matched = (catalog.subjects ?? []).find((s: any) => normalized(s.name) === normalized(analysis.subject));
  const sourceText = (pages ?? []).map((p: any) => String(p.content ?? "")).join("\n");
  const verdict = validateAnalysisPayload(analysis, pageNumbers, !!matched, false, sourceText);
  const classVerdict = validateClassification(analysis.classification, catalog, analysis.subject);
  // Persiste le statut normalisé par le validateur : la fonction SQL de publication
  // contrôle elle aussi la cohérence entre status et actions create/reuse.
  if (classVerdict.status && analysis.classification) {
    analysis.classification = { ...analysis.classification, status: classVerdict.status };
    analysisHash = await sha256(JSON.stringify(analysis));
  }
  if (!classVerdict.valid || classVerdict.needsReview) {
    if (verdict.status !== "rejected") verdict.status = "needs_review";
    verdict.warnings.push(...(classVerdict.errors ?? []), ...(classVerdict.warnings ?? []));
  }
  if (analysis.catalog_hash !== catalogHash) {
    if (verdict.status !== "rejected") verdict.status = "needs_review";
    verdict.warnings.push("Le catalogue pédagogique a changé depuis l'analyse ; une nouvelle classification est nécessaire.");
  }
  if (normalized(analysis.level) !== normalized(catalog.level?.label) && normalized(analysis.level) !== normalized(catalog.level?.id)) {
    if (verdict.status !== "rejected") verdict.status = "needs_review";
    verdict.warnings.push("Le niveau analysé ne correspond pas au niveau cible du document.");
  }

  const classification = analysis.classification ?? {};
  const report = {
    status: verdict.status, schema_version: 2,
    analysis_sha256: analysis?.input_sha256 ?? null,
    analysis_content_sha256: analysisHash, catalog_hash: catalogHash,
    subject_id: matched?.id ?? null, subject_name: matched?.name ?? null,
    classification: {
      status: classification.status ?? null, confidence: classification.confidence ?? null,
      rationale: classification.rationale ?? null, theme: classification.theme ?? null,
      lesson: classification.lesson ?? null, session: classification.session ?? null,
      candidates: classification.candidates ?? []
    },
    classification_validation: {
      valid: classVerdict.valid, needs_review: classVerdict.needsReview,
      resolved: classVerdict.resolved, errors: classVerdict.errors, warnings: classVerdict.warnings
    },
    source_pages: pageNumbers, errors: verdict.errors, warnings: [...new Set(verdict.warnings)],
    resource_estimate: {
      sections: Array.isArray(analysis.sections) ? analysis.sections.length : 0,
      concepts: Array.isArray(analysis.concepts) ? analysis.concepts.length : 0,
      definitions: Array.isArray(analysis.definitions) ? analysis.definitions.length : 0,
      formulas: Array.isArray(analysis.formulas) ? analysis.formulas.length : 0
    },
    validated_at: new Date().toISOString()
  };
  const { error: saveError } = await admin.from("source_documents").update({ analysis, quality_report: report }).eq("id", doc.id);
  if (saveError) throw new Error("validation_report_save_failed: " + saveError.message);
  if (verdict.status === "needs_review") throw new ReviewRequiredError("Classification à réviser : " + verdict.warnings.join(" ").slice(0,320));
  if (verdict.status !== "passed") throw new PermanentError("Validation rejetée : " + [...verdict.errors,...verdict.warnings].join(" ").slice(0,320));
  return { next: "publish", progress: 80, details: {
    validation_status: "passed", warnings: verdict.warnings.length,
    classification_status: classification.status, classification_confidence: classification.confidence,
    theme: classification.theme?.title, lesson: classification.lesson?.title, session: classification.session?.title || null,
    resources: report.resource_estimate
  }};
}

async function publishDocument(admin: any, doc: any): Promise<StageResult> {
  if (doc.quality_report?.status !== "passed" || doc.analysis?.status !== "complete" ||
      doc.quality_report?.analysis_sha256 !== doc.analysis?.input_sha256 ||
      doc.quality_report?.analysis_content_sha256 !== await sha256(JSON.stringify(doc.analysis))) {
    throw new PermanentError("Publication refusée : document non validé ou analyse modifiée depuis la validation.");
  }
  const { data, error } = await admin.rpc("publish_document_resources", { p_document_id: doc.id });
  if (error) {
    const code = String(error.code ?? "");
    if (["23505","23514","23503","22P02","22023","P0002"].includes(code)) {
      throw new PermanentError("Publication impossible (contrainte ou document invalide) : " + String(error.message).slice(0,220));
    }
    throw new Error("document_publish_failed: " + error.message);
  }
  const themeId = data?.theme_id ?? null, chapterId = data?.chapter_id ?? null;
  if (!chapterId) throw new PermanentError("Publication impossible : identifiant de leçon absent.");
  const [themeResult, chapterResult, sessionResult, capsuleResult, cardResult, chapterLinkResult, themeLinkResult] = await Promise.all([
    themeId ? admin.from("themes").select("id,status,subject_id").eq("id", themeId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    admin.from("chapters").select("id,status,subject_id,theme_id").eq("id", chapterId).maybeSingle(),
    data?.session_id ? admin.from("lesson_sessions").select("id,is_available,chapter_id").eq("id", data.session_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    admin.from("capsules").select("id", { count: "exact", head: true }).eq("chapter_id", chapterId),
    admin.from("cards").select("id", { count: "exact", head: true }).eq("chapter_id", chapterId),
    admin.from("document_content_links").select("id", { count: "exact", head: true }).eq("document_id", doc.id).eq("target_table", "chapters").eq("target_id", chapterId),
    themeId ? admin.from("document_content_links").select("id", { count: "exact", head: true }).eq("document_id", doc.id).eq("target_table", "themes").eq("target_id", themeId) : Promise.resolve({ count: 0, error: null })
  ]);
  const readError = themeResult.error ?? chapterResult.error ?? sessionResult.error ??
    capsuleResult.error ?? cardResult.error ?? chapterLinkResult.error ?? themeLinkResult.error;
  if (readError) throw new Error("document_publish_verify_failed: " + readError.message);
  const theme = themeResult.data, chapter = chapterResult.data, session = sessionResult.data;
  const legacyIdempotent = data?.idempotent === true && !themeId;
  if (!chapter || chapter.status !== "published" ||
      (!legacyIdempotent && (!theme || theme.status !== "published" || theme.subject_id !== chapter.subject_id ||
        chapter.theme_id !== themeId || (themeLinkResult.count ?? 0) !== 1)) ||
      (data?.session_id && (!session || !session.is_available || session.chapter_id !== chapterId)) ||
      (capsuleResult.count ?? 0) < 1 || (chapterLinkResult.count ?? 0) !== 1) {
    throw new Error("document_publish_persistence_verification_failed");
  }
  return { next: null, progress: 100, details: {
    theme_id: themeId, chapter_id: chapterId, session_id: data?.session_id ?? null,
    idempotent: data?.idempotent === true, capsules: capsuleResult.count ?? 0, cards: cardResult.count ?? 0,
    provenance_links: chapterLinkResult.count ?? 0, theme_provenance_links: themeLinkResult.count ?? 0
  }};
}

export async function runStage(admin: any, stage: Stage, doc: any): Promise<StageResult> {
  if (stage === "extract") return await extract(admin, doc);
  if (stage === "analyze") return await analyzeDocument(admin, doc);
  if (stage === "validate") return await validateDocument(admin, doc);
  if (stage === "publish") return await publishDocument(admin, doc);
  throw new PermanentError("Étape de pipeline inconnue.");
}
