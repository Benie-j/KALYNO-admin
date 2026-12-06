import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle, CheckCircle2, Clock3, FileText, Loader2, RefreshCw,
  RotateCcw, UploadCloud, XCircle, ChevronRight, Layers3, ListChecks
} from "lucide-react";
import { supabase } from "./lib/supabase";
import FiguresPanel from "./pdfFigures/FiguresPanel";
import { startFigureAutoRender } from "./lib/autoFigures";

type Level = { id: string; label: string; is_active: boolean };
type SourceDocument = {
  id: string; filename: string; storage_path: string; mime_type: string;
  file_size: number; checksum: string; status: string; progress: number;
  page_count: number | null; analysis: Record<string, unknown>;
  quality_report: Record<string, unknown>; processing_error: string | null;
  created_by: string | null; created_at: string; updated_at: string;
  extracted_at: string | null; published_at: string | null; target_level_id: string | null;
};
type Page = { id: string; page_number: number; content: string; formulas: unknown[]; metadata: Record<string, unknown> };
type Chunk = { id: string; page_number: number; position: number; content: string; metadata: Record<string, unknown> };
type Job = { id: string; stage: string; state: string; attempts: number; max_attempts: number; last_error: string | null; created_at: string; finished_at: string | null };
type Event = { id: string; stage: string | null; event_type: string; message: string | null; details: Record<string, unknown>; created_at: string };
type Link = { id: string; target_table: string; target_id: string; page_number: number | null; chunk_id: string | null };

const BUCKET = "kalyno-documents";
const MIME_BY_EXTENSION: Record<string, string> = {
  txt: "text/plain",
  csv: "text/csv",
  pdf: "application/pdf"
};

function normalizedFileType(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const expected = MIME_BY_EXTENSION[ext];
  const reported = file.type.trim().toLowerCase();

  if (expected && (!reported || reported === "application/octet-stream" ||
      reported === "binary/octet-stream")) return expected;

  return reported;
}

const ACCEPTED = new Set(Object.values(MIME_BY_EXTENSION));
const STATUS_LABEL: Record<string, string> = {
  uploaded: "Importé", queued: "En attente", extracting: "Extraction",
  analyzing: "Analyse IA", validating: "Validation", needs_review: "À réviser", published: "Publié", failed: "Échec"
};
const STAGE_LABEL: Record<string, string> = {
  extract: "Extraction", analyze: "Analyse IA", validate: "Validation", publish: "Publication"
};
const fmtDate = (value?: string | null) => value ? new Date(value).toLocaleString("fr-FR") : "—";
const fmtSize = (value: number) => value < 1024 * 1024
  ? `${(value / 1024).toFixed(0)} Ko`
  : `${(value / 1024 / 1024).toFixed(2)} Mio`;
const errText = (error: unknown) => error && typeof error === "object" && "message" in error
  ? String((error as { message: unknown }).message) : String(error ?? "Erreur inconnue");

function statusClass(status: string) {
  if (status === "published") return "dl-status dl-status-ok";
  if (status === "failed") return "dl-status dl-status-error";
  if (["queued", "extracting", "analyzing", "validating"].includes(status)) return "dl-status dl-status-running";
  return "dl-status";
}

export default function DocumentLibraryManager() {
  const [documents, setDocuments] = useState<SourceDocument[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [maxFileSize, setMaxFileSize] = useState(25 * 1024 * 1024);
  const [selectedId, setSelectedId] = useState("");
  const [pages, setPages] = useState<Page[]>([]);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [targetLevelId, setTargetLevelId] = useState("");
  const [tab, setTab] = useState<"pages" | "chunks" | "jobs" | "events" | "analysis" | "links" | "figures">("pages");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const selected = useMemo(() => documents.find(item => item.id === selectedId) ?? null, [documents, selectedId]);
  const activeLevels = useMemo(() => levels.filter(level => level.is_active), [levels]);

  const loadDocuments = useCallback(async () => {
    const [docsResult, levelsResult, settingsResult] = await Promise.all([
      supabase.from("source_documents")
        .select("id,filename,storage_path,mime_type,file_size,checksum,status,progress,page_count,analysis,quality_report,processing_error,created_by,created_at,updated_at,extracted_at,published_at,target_level_id")
        .order("created_at", { ascending: false }).limit(100),
      supabase.from("levels").select("id,label,is_active").order("position"),
      supabase.from("document_library_settings").select("max_file_size_bytes").eq("id", true).maybeSingle()
    ]);
    if (docsResult.error) throw docsResult.error;
    if (levelsResult.error) throw levelsResult.error;
    if (settingsResult.error) throw settingsResult.error;
    const rows = (docsResult.data ?? []) as SourceDocument[];
    setDocuments(rows);
    setLevels((levelsResult.data ?? []) as Level[]);
    setMaxFileSize(Number(settingsResult.data?.max_file_size_bytes ?? 25 * 1024 * 1024));
    setTargetLevelId(current => current || (levelsResult.data ?? []).find((level: Level) => level.is_active)?.id || "");
    setSelectedId(current => current && rows.some(row => row.id === current) ? current : rows[0]?.id ?? "");
  }, []);

  const loadDetail = useCallback(async (documentId: string) => {
    if (!documentId) {
      setPages([]); setChunks([]); setJobs([]); setEvents([]); setLinks([]);
      return;
    }
    setDetailLoading(true);
    try {
      const [p, c, j, e, l] = await Promise.all([
        supabase.from("document_pages").select("id,page_number,content,formulas,metadata").eq("document_id", documentId).order("page_number"),
        supabase.from("document_chunks").select("id,page_number,position,content,metadata").eq("document_id", documentId).order("page_number").order("position"),
        supabase.from("document_processing_jobs").select("id,stage,state,attempts,max_attempts,last_error,created_at,finished_at").eq("document_id", documentId).order("created_at", { ascending: false }),
        supabase.from("document_processing_events").select("id,stage,event_type,message,details,created_at").eq("document_id", documentId).order("created_at", { ascending: false }).limit(100),
        supabase.from("document_content_links").select("id,target_table,target_id,page_number,chunk_id").eq("document_id", documentId).order("created_at", { ascending: false })
      ]);
      for (const result of [p, c, j, e, l]) if (result.error) throw result.error;
      setPages((p.data ?? []) as Page[]);
      setChunks((c.data ?? []) as Chunk[]);
      setJobs((j.data ?? []) as Job[]);
      setEvents((e.data ?? []) as Event[]);
      setLinks((l.data ?? []) as Link[]);
    } catch (error) {
      setNotice({ kind: "error", text: `Lecture du document impossible : ${errText(error)}` });
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadDocuments();
    } catch (error) {
      setNotice({ kind: "error", text: `Chargement impossible : ${errText(error)}` });
    } finally {
      setLoading(false);
    }
  }, [loadDocuments]);

  useEffect(() => { void refresh(); }, [refresh]);
  // Rendu automatique des figures (pdf.js + canvas) pour tout nouveau document analysé
  useEffect(() => startFigureAutoRender(supabase), []);
  useEffect(() => { void loadDetail(selectedId); }, [selectedId, loadDetail]);

  async function uploadDocument() {
    if (!file) { setNotice({ kind: "error", text: "Sélectionne un fichier avant l’import." }); return; }
    if (!targetLevelId) { setNotice({ kind: "error", text: "Aucune classe active n’est disponible." }); return; }
    const mimeType = normalizedFileType(file);
    if (!ACCEPTED.has(mimeType)) {
      setNotice({ kind: "error", text: "Format non disponible actuellement. Utilise un fichier .txt, .csv ou .pdf textuel." });
      return;
    }
    if (file.size <= 0 || file.size > maxFileSize) { setNotice({ kind: "error", text: `La taille doit être comprise entre 1 octet et ${fmtSize(maxFileSize)}.` }); return; }
    setBusy(true); setNotice(null);
    let uploadedPath = "";
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!authData.user) throw new Error("Session administrateur absente.");
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      const safeName = file.name.trim().replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-180) || "document";
      uploadedPath = `${authData.user.id}/${crypto.randomUUID()}-${safeName}`;
      const { error: storageError } = await supabase.storage.from(BUCKET).upload(uploadedPath, file, {
        contentType: mimeType, cacheControl: "3600", upsert: false
      });
      if (storageError) throw storageError;
      const { data: inserted, error: insertError } = await supabase.from("source_documents").insert({
        filename: file.name.slice(0, 255), storage_path: uploadedPath, mime_type: mimeType,
        file_size: file.size, checksum, status: "uploaded", created_by: authData.user.id,
        target_level_id: targetLevelId
      }).select("id").single();
      if (insertError) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]);
        uploadedPath = "";
        throw insertError;
      }
      // À partir de l'insertion DB réussie, le fichier appartient au document :
      // une erreur de rafraîchissement UI ne doit pas supprimer l'objet Storage.
      uploadedPath = "";
      setFile(null);
      const picker = document.getElementById("dl-file-input") as HTMLInputElement | null;
      if (picker) picker.value = "";
      await loadDocuments();
      setSelectedId(inserted.id);
      setNotice({ kind: "ok", text: "Document importé. Il est prêt à être mis en file d’extraction." });
    } catch (error) {
      if (uploadedPath) await supabase.storage.from(BUCKET).remove([uploadedPath]);
      setNotice({ kind: "error", text: `Import impossible : ${errText(error)}` });
    } finally {
      setBusy(false);
    }
  }

  async function callLibrary(action: "enqueue" | "retry" | "process" | "approve", documentId?: string) {
    setBusy(true); setNotice(null);
    try {
      const { data, error } = await supabase.functions.invoke("kalyno-library", {
        body: action === "process" ? { action } : { action, document_id: documentId }
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error?.message ?? data?.error?.code ?? "Action refusée par le backend.");
      if (action === "process") {
        const outcomes = Array.isArray(data.results) ? data.results.map((item: any) => `${item.stage ?? "tâche"} : ${item.outcome}`).join(" · ") : "";
        setNotice({ kind: "ok", text: `Worker exécuté : ${data.processed ?? 0} tâche(s). ${outcomes}` });
      } else {
        setNotice({ kind: "ok", text: action === "approve" ? "Approuvé : la publication est en file. Le worker la traite dans la minute." : action === "retry" ? "Nouvelle tentative mise en file." : "Extraction mise en file." });
      }
      await loadDocuments();
      if (selectedId) await loadDetail(selectedId);
    } catch (error) {
      setNotice({ kind: "error", text: `Action impossible : ${errText(error)}` });
    } finally {
      setBusy(false);
    }
  }

  const selectedLevel = levels.find(level => level.id === selected?.target_level_id)?.label ?? selected?.target_level_id ?? "Non défini";

  return (
    <section className="page dl-page">
      <div className="page-intro">
        <div>
          <div className="eyebrow">PIPELINE DOCUMENTAIRE · SUPABASE</div>
          <h2>Bibliothèque documentaire</h2>
          <p>Importe les supports, inspecte leur extraction, suis l’analyse et vérifie la validation avant publication.</p>
        </div>
        <button className="secondary" onClick={() => void refresh()} disabled={loading || busy}><RefreshCw size={16}/> Actualiser</button>
      </div>

      {notice && <div className={`dl-notice ${notice.kind === "error" ? "is-error" : "is-ok"}`}>
        {notice.kind === "error" ? <AlertCircle size={17}/> : <CheckCircle2 size={17}/>}
        <span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Fermer"><XCircle size={16}/></button>
      </div>}

      <div className="dl-upload panel">
        <div className="dl-section-heading"><div><UploadCloud size={19}/><div><h3>Importer un document</h3><p>Le fichier reste dans le bucket privé réservé aux administrateurs.</p></div></div></div>
        <div className="dl-upload-grid">
          <label className="dl-field">Classe cible
            <select value={targetLevelId} onChange={event => setTargetLevelId(event.target.value)} disabled={busy}>
              <option value="">Choisir une classe</option>
              {activeLevels.map(level => <option key={level.id} value={level.id}>{level.label}</option>)}
            </select>
          </label>
          <label className="dl-field dl-file-field">Fichier source
            <input id="dl-file-input" type="file" accept=".txt,.csv,.pdf,text/plain,text/csv,application/pdf" onChange={event => setFile(event.target.files?.[0] ?? null)} disabled={busy}/>
          </label>
          <button className="primary dl-upload-button" onClick={() => void uploadDocument()} disabled={busy || !file || !targetLevelId}>
            {busy ? <Loader2 className="dl-spin" size={16}/> : <UploadCloud size={16}/>} Importer
          </button>
        </div>
        <div className="dl-help">Formats actuellement traités : TXT, CSV et PDF textuels. Les PDF scannés nécessitent un OCR non disponible actuellement. · Taille maximale : {fmtSize(maxFileSize)}.</div>
        {file && <div className="dl-selected-file"><FileText size={16}/><strong>{file.name}</strong><span>{fmtSize(file.size)}</span></div>}
      </div>

      <div className="dl-layout">
        <div className="panel dl-list-panel">
          <div className="dl-panel-title"><div><h3>Documents importés</h3><span>{documents.length} / 100 derniers</span></div><button className="icon-button" title="Actualiser" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15}/></button></div>
          {loading ? <div className="dl-empty"><Loader2 className="dl-spin" size={20}/> Chargement…</div> :
            documents.length === 0 ? <div className="dl-empty"><FileText size={25}/><strong>Aucun document</strong><span>Importe un premier support pour démarrer le test.</span></div> :
            <div className="dl-document-list">{documents.map(doc => <button key={doc.id} className={`dl-document-row ${selectedId === doc.id ? "selected" : ""}`} onClick={() => setSelectedId(doc.id)}>
              <span className="dl-file-icon"><FileText size={18}/></span>
              <span className="dl-document-main"><strong>{doc.filename}</strong><small>{fmtDate(doc.created_at)} · {fmtSize(Number(doc.file_size))}</small><span className={statusClass(doc.status)}>{STATUS_LABEL[doc.status] ?? doc.status}</span></span>
              <ChevronRight size={16}/>
            </button>)}</div>}
        </div>

        <div className="panel dl-detail-panel">
          {!selected ? <div className="dl-empty"><Layers3 size={28}/><strong>Sélectionne un document</strong><span>Les détails et les résultats du pipeline apparaîtront ici.</span></div> :
          <>
            <div className="dl-detail-head">
              <div><div className="eyebrow">DOCUMENT SOURCE</div><h3>{selected.filename}</h3><p>{selectedLevel} · {fmtSize(Number(selected.file_size))} · ajouté le {fmtDate(selected.created_at)}</p></div>
              <span className={statusClass(selected.status)}>{STATUS_LABEL[selected.status] ?? selected.status}</span>
            </div>
            <div className="dl-progress"><div><span>Progression</span><strong>{selected.progress}%</strong></div><div className="dl-progress-track"><span style={{ width: `${Math.max(0, Math.min(100, selected.progress))}%` }}/></div></div>
            {selected.processing_error && <div className="dl-error-box"><AlertCircle size={16}/><span>{selected.processing_error}</span></div>}
            <div className="dl-actions">
              {selected.status === "uploaded" && <button className="primary" disabled={busy} onClick={() => void callLibrary("enqueue", selected.id)}><ListChecks size={15}/> Mettre en file</button>}
              {selected.status === "needs_review" && (selected.quality_report as any)?.status === "needs_review" && !((selected.quality_report as any)?.errors ?? []).length && (
                <button className="primary" disabled={busy} onClick={() => {
                  const warns = (((selected.quality_report as any)?.warnings ?? []) as unknown[]).map(w => `• ${String(w).slice(0, 220)}`).join("\n");
                  if (window.confirm(`Publier « ${selected.filename} » tel quel ?\n\nAvertissements acceptés :\n${warns || "• aucun"}\n\nLa leçon sera visible dans l'application.`)) void callLibrary("approve", selected.id);
                }}><CheckCircle2 size={15}/> Approuver et publier</button>
              )}
              {selected.status === "failed" && <button className="primary" disabled={busy} onClick={() => void callLibrary("retry", selected.id)}><RotateCcw size={15}/> Réessayer</button>}
              {["queued", "extracting", "analyzing", "validating"].includes(selected.status) && <span className="dl-inline-state"><Clock3 size={15}/> En cours ou en attente du worker</span>}
              {selected.status === "published" && <span className="dl-inline-state dl-published"><CheckCircle2 size={15}/> Publication confirmée</span>}
            </div>
            <div className="dl-worker-warning">
              <strong>Worker documentaire</strong>
              <p>« Exécuter le worker » traite la file globale : il peut avancer plusieurs documents et déclencher des analyses Gemini en attente.</p>
              <button className="secondary" disabled={busy} onClick={() => void callLibrary("process")}><Layers3 size={15}/> Exécuter le worker global</button>
            </div>
            <div className="dl-tabs" role="tablist">
              {([
                ["pages", `Pages (${pages.length})`], ["chunks", `Segments (${chunks.length})`],
                ["jobs", `Tâches (${jobs.length})`], ["events", `Événements (${events.length})`],
                ["analysis", "Analyse & validation"], ["links", `Ressources (${links.length})`], ["figures", "Figures"]
              ] as [typeof tab, string][]).map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>)}
            </div>
            {detailLoading ? <div className="dl-empty"><Loader2 className="dl-spin" size={18}/> Lecture des détails…</div> :
              <div className="dl-tab-content">
                {tab === "pages" && (pages.length ? pages.map(page => <article className="dl-content-card" key={page.id}><div className="dl-content-card-head"><strong>Page {page.page_number}</strong><span>{page.content.length.toLocaleString("fr-FR")} caractères</span></div><pre>{page.content || "(Page vide)"}</pre>{Array.isArray(page.formulas) && page.formulas.length > 0 && <details><summary>Formules détectées ({page.formulas.length})</summary><pre>{JSON.stringify(page.formulas, null, 2)}</pre></details>}</article>) : <div className="dl-empty">Aucune page extraite pour le moment.</div>)}
                {tab === "chunks" && (chunks.length ? chunks.map(chunk => <article className="dl-content-card" key={chunk.id}><div className="dl-content-card-head"><strong>Page {chunk.page_number} · Segment {chunk.position}</strong><span>{chunk.content.length.toLocaleString("fr-FR")} caractères</span></div><pre>{chunk.content}</pre></article>) : <div className="dl-empty">Aucun segment extrait pour le moment.</div>)}
                {tab === "jobs" && (jobs.length ? <div className="dl-table-wrap"><table className="dl-table"><thead><tr><th>Étape</th><th>État</th><th>Tentatives</th><th>Dernière erreur</th><th>Création</th></tr></thead><tbody>{jobs.map(job => <tr key={job.id}><td>{STAGE_LABEL[job.stage] ?? job.stage}</td><td><span className={statusClass(job.state === "succeeded" ? "published" : job.state === "failed" || job.state === "dead" ? "failed" : job.state)}>{job.state === "succeeded" ? "Terminé" : job.state === "dead" ? "Abandonnée" : job.state === "queued" ? "En attente" : job.state === "running" ? "En cours" : job.state === "failed" ? "Échec" : job.state}</span></td><td>{job.attempts}/{job.max_attempts}</td><td>{job.last_error ?? "—"}</td><td>{fmtDate(job.created_at)}</td></tr>)}</tbody></table></div> : <div className="dl-empty">Aucune tâche créée.</div>)}
                {tab === "events" && (events.length ? <div className="dl-timeline">{events.map(event => <article key={event.id}><span className="dl-timeline-dot"/><div><div className="dl-content-card-head"><strong>{event.event_type} · {event.stage ? STAGE_LABEL[event.stage] ?? event.stage : "Pipeline"}</strong><span>{fmtDate(event.created_at)}</span></div>{event.message && <p>{event.message}</p>}{Object.keys(event.details ?? {}).length > 0 && <details><summary>Détails techniques</summary><pre>{JSON.stringify(event.details, null, 2)}</pre></details>}</div></article>)}</div> : <div className="dl-empty">Aucun événement enregistré.</div>)}
                {tab === "analysis" && <div className="dl-json-grid"><article className="dl-content-card"><div className="dl-content-card-head"><strong>Analyse Gemini</strong><span>{String(selected.analysis?.status ?? "non disponible")}</span></div><pre>{JSON.stringify(selected.analysis ?? {}, null, 2)}</pre></article><article className="dl-content-card"><div className="dl-content-card-head"><strong>Rapport de validation</strong><span>{String(selected.quality_report?.status ?? "non disponible")}</span></div><pre>{JSON.stringify(selected.quality_report ?? {}, null, 2)}</pre></article></div>}
                {tab === "figures" && <FiguresPanel documentId={selected.id} storagePath={selected.storage_path} mimeType={selected.mime_type}/>}
                {tab === "links" && (links.length ? <div className="dl-table-wrap"><table className="dl-table"><thead><tr><th>Table cible</th><th>Identifiant</th><th>Page</th><th>Segment</th></tr></thead><tbody>{links.map(link => <tr key={link.id}><td>{link.target_table}</td><td><code>{link.target_id}</code></td><td>{link.page_number ?? "—"}</td><td>{link.chunk_id ? link.chunk_id.slice(0, 8) : "—"}</td></tr>)}</tbody></table></div> : <div className="dl-empty">Aucune ressource publiée liée à ce document.</div>)}
              </div>}
          </>
          }
        </div>
      </div>
    </section>
  );
}
