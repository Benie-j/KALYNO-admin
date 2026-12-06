import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { NEXT_STAGE, PermanentError, ReviewRequiredError, runStage, STAGE_STATUS, type Stage } from "./pipeline.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const TIME_BUDGET_MS = 100_000; // budget worker demandé : 100 secondes
const MAX_JOBS_PER_RUN = 20;
const ALLOWED_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain", "text/csv",
]);

// Certains sélecteurs Android renvoient un MIME vide ou générique.
// Le format sera ensuite contrôlé sur le contenu réel pendant l’extraction.
const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain", ".csv": "text/csv",
};

function isAllowedDocument(doc: any): boolean {
  const mime = String(doc?.mime_type ?? "").trim().toLowerCase();
  if (ALLOWED_MIMES.has(mime)) return true;
  const filename = String(doc?.filename ?? "").toLowerCase();
  const extension = /\.[a-z0-9]+$/.exec(filename)?.[0] ?? "";
  return Object.prototype.hasOwnProperty.call(MIME_BY_EXTENSION, extension);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (status: number, code: string, message: string) => json(status, { ok: false, error: { code, message } });
const short = (e: unknown, n = 400) => String((e as any)?.message ?? e).slice(0, n);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Méthode refusée.");
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return fail(500, "server_not_configured", "Configuration serveur incomplète.");
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const anon = createClient(url, anonKey, opts);
  const admin = createClient(url, serviceKey, opts);

  // Authentification serveur : le rôle n'est jamais lu dans la requête, toujours en base.
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const cronSecret = (req.headers.get("x-kalyno-cron-secret") ?? "").trim();
  let caller: "admin" | "cron";
  let userId: string | null = null;
  if (bearer) {
    const { data, error } = await anon.auth.getUser(bearer);
    if (error || !data?.user || data.user.is_anonymous) return fail(401, "unauthenticated", "Session invalide.");
    const { data: profile } = await admin.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
    if (profile?.role !== "admin") return fail(403, "admin_required", "Accès réservé aux administrateurs.");
    caller = "admin"; userId = data.user.id;
  } else if (cronSecret) {
    const { data: valid, error } = await admin.rpc("is_valid_kalyno_cron_secret", { p_secret: cronSecret });
    if (error || valid !== true) return fail(401, "unauthenticated", "Accès refusé.");
    caller = "cron";
  } else return fail(401, "unauthenticated", "Connexion requise.");

  let body: any;
  try { body = await req.json(); } catch { return fail(400, "invalid_json", "JSON invalide."); }
  const action = body?.action;

  if (action === "process") return await processJobs(admin);
  if (caller !== "admin") return fail(403, "admin_required", "Action réservée aux administrateurs.");
  if (action === "enqueue" || action === "retry") return await enqueue(admin, body, action === "retry", userId);
  if (action === "approve") return await approve(admin, body, userId);
  return fail(400, "unknown_action", "Action inconnue.");
});

async function logEvent(admin: any, documentId: string, jobId: string | null, stage: string | null, type: string, message: string | null, details: Record<string, unknown> = {}) {
  const { error } = await admin.from("document_processing_events")
    .insert({ document_id: documentId, job_id: jobId, stage, event_type: type, message, details });
  if (error) console.error("event_log_failed", error.message);
}

async function settings(admin: any) {
  const { data } = await admin.from("document_library_settings").select("*").eq("id", true).maybeSingle();
  return { maxSize: Number(data?.max_file_size_bytes ?? 26214400), maxAttempts: Number(data?.max_job_attempts ?? 4) };
}

async function enqueue(admin: any, body: any, isRetry: boolean, userId: string | null) {
  const id = String(body?.document_id ?? "");
  if (!UUID.test(id)) return fail(400, "invalid_document", "Identifiant de document invalide.");
  const { data: doc } = await admin.from("source_documents").select("*").eq("id", id).maybeSingle();
  if (!doc) return fail(404, "not_found", "Document introuvable.");
  if (isRetry ? doc.status !== "failed" : doc.status !== "uploaded") {
    return fail(409, "invalid_state", `Statut « ${doc.status} » incompatible avec cette action.`);
  }
  const cfg = await settings(admin);
  if (!isAllowedDocument(doc)) return fail(415, "unsupported_type", "Type de fichier non autorisé. Vérifie le format et l’extension du document.");
  if (Number(doc.file_size) > cfg.maxSize) return fail(413, "too_large", "Fichier trop volumineux.");
  if (!doc.target_level_id) return fail(400, "target_level_required", "Choisis la classe cible avant le traitement.");
  let stage: Stage = "extract";
  if (isRetry) {
    const { data: last } = await admin.from("document_processing_jobs").select("stage")
      .eq("document_id", id).in("state", ["failed", "dead"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.stage) stage = last.stage;
  }
  const { data: job, error } = await admin.from("document_processing_jobs")
    .insert({ document_id: id, stage, max_attempts: cfg.maxAttempts }).select("id").single();
  if (error) {
    if (error.code === "23505") return fail(409, "already_queued", "Un traitement est déjà en attente pour ce document.");
    return fail(500, "enqueue_failed", short(error));
  }
  await admin.from("source_documents").update({ status: "queued", progress: 0, processing_error: null }).eq("id", id);
  await logEvent(admin, id, job.id, stage, isRetry ? "retry_requested" : "enqueued", null, { requested_by: userId });
  return json(200, { ok: true, job_id: job.id, stage });
}

// Publication manuelle d'un document « à réviser » : l'administrateur a relu les avertissements et décide de publier tel quel.
// Aucune erreur bloquante n'est ignorée : seules les alertes de validation (fidélité, classification à confirmer) sont acceptées.
async function approve(admin: any, body: any, userId: string | null) {
  const id = String(body?.document_id ?? "");
  if (!UUID.test(id)) return fail(400, "invalid_document", "Identifiant de document invalide.");
  const { data: doc } = await admin.from("source_documents").select("*").eq("id", id).maybeSingle();
  if (!doc) return fail(404, "not_found", "Document introuvable.");
  const qr = doc.quality_report ?? {}, analysis = doc.analysis ?? {};
  if (doc.status !== "needs_review" || qr.status !== "needs_review") {
    return fail(409, "invalid_state", `Statut « ${doc.status} » : seul un document « à réviser » peut être approuvé.`);
  }
  if (Array.isArray(qr.errors) && qr.errors.length) return fail(409, "has_errors", "Le rapport de validation contient des erreurs : elles doivent être corrigées avant publication.");
  if (analysis.status !== "complete" || qr.analysis_sha256 !== analysis.input_sha256) {
    return fail(409, "stale_validation", "L'analyse a changé depuis la validation : relance le traitement avant de publier.");
  }
  const { count: active } = await admin.from("document_processing_jobs").select("id", { count: "exact", head: true })
    .eq("document_id", id).in("state", ["queued", "running"]);
  if ((active ?? 0) > 0) return fail(409, "already_queued", "Un traitement est déjà en attente pour ce document.");
  const approval = { by: userId, at: new Date().toISOString(), warnings: (Array.isArray(qr.warnings) ? qr.warnings : []).slice(0, 10) };
  const { error: upErr } = await admin.from("source_documents")
    .update({ quality_report: { ...qr, status: "passed", manual_approval: approval }, status: "queued", processing_error: null })
    .eq("id", id).eq("status", "needs_review");
  if (upErr) return fail(500, "approve_failed", short(upErr));
  const cfg = await settings(admin);
  const { data: job, error } = await admin.from("document_processing_jobs")
    .insert({ document_id: id, stage: "publish", max_attempts: cfg.maxAttempts }).select("id").single();
  if (error) {
    await admin.from("source_documents").update({ quality_report: qr, status: "needs_review", processing_error: doc.processing_error ?? null }).eq("id", id);
    if (error.code === "23505") return fail(409, "already_queued", "Un traitement est déjà en attente pour ce document.");
    return fail(500, "enqueue_failed", short(error));
  }
  await logEvent(admin, id, job.id, "publish", "approved_by_admin", null, { approved_by: userId, warnings: approval.warnings.length });
  return json(200, { ok: true, job_id: job.id, stage: "publish" });
}

async function processJobs(admin: any) {
  const deadline = Date.now() + TIME_BUDGET_MS;
  const worker = `lib-${crypto.randomUUID().slice(0, 8)}`;
  const results: unknown[] = [];
  while (Date.now() < deadline && results.length < MAX_JOBS_PER_RUN) {
    const { data, error } = await admin.rpc("claim_document_job", { p_worker: worker });
    if (error) return fail(500, "claim_failed", short(error));
    const job = Array.isArray(data) ? data[0] : data;
    if (!job) break;
    results.push(await handleJob(admin, job));
  }
  return json(200, { ok: true, processed: results.length, results });
}

async function handleJob(admin: any, job: any) {
  const t0 = Date.now();
  const stage = job.stage as Stage;
  const { data: doc } = await admin.from("source_documents").select("*").eq("id", job.document_id).maybeSingle();
  if (!doc) {
    await admin.from("document_processing_jobs").update({ state: "failed", last_error: "Document introuvable", finished_at: new Date().toISOString(), locked_at: null, locked_by: null }).eq("id", job.id);
    return { job_id: job.id, outcome: "document_missing" };
  }
  // Un seul traitement actif par document : si un autre job tourne, on remet celui-ci en file sans consommer de tentative.
  const { count } = await admin.from("document_processing_jobs").select("id", { count: "exact", head: true })
    .eq("document_id", doc.id).eq("state", "running").neq("id", job.id);
  if (count) {
    await admin.from("document_processing_jobs").update({
      state: "queued", attempts: Math.max(0, job.attempts - 1), locked_at: null, locked_by: null,
      next_attempt_at: new Date(Date.now() + 30_000).toISOString(),
    }).eq("id", job.id);
    return { job_id: job.id, outcome: "deferred_concurrent" };
  }
  await admin.from("source_documents").update({ status: STAGE_STATUS[stage] }).eq("id", doc.id);
  await logEvent(admin, doc.id, job.id, stage, "stage_started", null, { attempt: job.attempts });
  try {
    const res = await runStage(admin, stage, doc);
    const { error: jErr } = await admin.from("document_processing_jobs")
      .update({ state: "succeeded", last_error: null, finished_at: new Date().toISOString(), locked_at: null, locked_by: null }).eq("id", job.id);
    if (jErr) throw new Error(`job_update_failed: ${jErr.message}`);
    const next = Object.prototype.hasOwnProperty.call(res, "next") ? res.next : NEXT_STAGE[stage];
    if (next) {
      const { error: nErr } = await admin.from("document_processing_jobs").insert({ document_id: doc.id, stage: next, max_attempts: job.max_attempts });
      if (nErr && nErr.code !== "23505") throw new Error(`next_job_failed: ${nErr.message}`);
    }
    await admin.from("source_documents").update({ progress: res.progress, processing_error: null }).eq("id", doc.id);
    await logEvent(admin, doc.id, job.id, stage, "stage_succeeded", null, { ...res.details, duration_ms: Date.now() - t0 });
    return { job_id: job.id, stage, outcome: "succeeded", next };
  } catch (e) {
    const msg = short(e);
    const reviewRequired = e instanceof ReviewRequiredError;
    if (reviewRequired) {
      await admin.from("document_processing_jobs").update({
        state: "failed", last_error: msg, finished_at: new Date().toISOString(), locked_at: null, locked_by: null,
      }).eq("id", job.id);
      await admin.from("source_documents").update({ status: "needs_review", processing_error: msg }).eq("id", doc.id);
      await logEvent(admin, doc.id, job.id, stage, "review_required", msg, { attempt: job.attempts, duration_ms: Date.now() - t0 });
      return { job_id: job.id, stage, outcome: "needs_review" };
    }
    const permanent = e instanceof PermanentError;
    // Les indisponibilités Gemini sont transitoires : leur budget est borné à 8 tentatives,
    // sans augmenter les tentatives pour les erreurs permanentes ou les erreurs métier.
    const transientGemini = /^gemini_retry_(?:network:|http_(?:408|425|429|5\d{2}):)/.test(msg);
    const retryLimit = transientGemini ? Math.max(Number(job.max_attempts) || 4, 8) : Number(job.max_attempts) || 4;
    const exhausted = job.attempts >= retryLimit;
    if (permanent || exhausted) {
      await admin.from("document_processing_jobs").update({
        state: permanent ? "failed" : "dead", max_attempts: retryLimit, last_error: msg, finished_at: new Date().toISOString(), locked_at: null, locked_by: null,
      }).eq("id", job.id);
      await admin.from("source_documents").update({ status: "failed", processing_error: msg }).eq("id", doc.id);
      await logEvent(admin, doc.id, job.id, stage, permanent ? "stage_failed" : "job_dead", msg, { attempt: job.attempts, max_attempts: retryLimit, duration_ms: Date.now() - t0 });
      return { job_id: job.id, stage, outcome: permanent ? "failed" : "dead" };
    }
    const delayMs = Math.min(15 * 60_000, 30_000 * 2 ** (job.attempts - 1));
    await admin.from("document_processing_jobs").update({
      state: "queued", max_attempts: retryLimit, last_error: msg, locked_at: null, locked_by: null, next_attempt_at: new Date(Date.now() + delayMs).toISOString(),
    }).eq("id", job.id);
    await admin.from("source_documents").update({ processing_error: `Nouvelle tentative prévue : ${msg}` }).eq("id", doc.id);
    await logEvent(admin, doc.id, job.id, stage, "retry_scheduled", msg, { attempt: job.attempts, retry_in_ms: delayMs, duration_ms: Date.now() - t0 });
    return { job_id: job.id, stage, outcome: "retry_scheduled" };
  }
}
