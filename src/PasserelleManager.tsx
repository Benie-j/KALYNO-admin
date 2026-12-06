import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, CheckCircle2, ChevronRight, Clock3, Copy, ExternalLink, FileText, Image as ImageIcon, Link2, Loader2, RefreshCw, Search,
  ShieldCheck, Trash2, UploadCloud, XCircle
} from "lucide-react";
import { supabase } from "./lib/supabase";
import {
  MAX_EXPORT_PAGES, PASSERELLE_BUCKET, PNG_MAX_SIDE, SIGNED_URL_SECONDS, type PdfEntry, buildViewerLink, displayNameFromPath, formatSize,
  hasPdfSignature, isDeletablePagePath, isExpired, isPdfName, matchesQuery, originOfPath, pageFileName, pagesFolder, passerellePath,
  remainingLabel, sortByRecent, validatePdfFile
} from "./lib/passerelle";
import { renderPdfPagesToPng } from "./lib/pdfPagesToPng";
import "./passerelle.css";

type Notice = { kind: "ok" | "error"; text: string } | null;
type Signed = { path: string; url: string; expiresAt: number };
type PageRow = { number: number; path: string; url: string };
type PageSet = { pdfPath: string; rows: PageRow[]; expiresAt: number; total: number };

const ORIGIN_LABEL: Record<PdfEntry["origin"], string> = {
  library: "Bibliothèque", passerelle: "Passerelle", bucket: "Bucket"
};
const MAX_DEPTH = 3;
const fmtDate = (value?: string | null) => value ? new Date(value).toLocaleString("fr-FR") : "—";
const errText = (error: unknown) => error && typeof error === "object" && "message" in error
  ? String((error as { message: unknown }).message) : String(error ?? "Erreur inconnue");

/** Parcourt le bucket (dossiers imbriqués). Le dossier « figures » contient des images publiques : il est ignoré. */
async function listPdfs(prefix: string, depth: number): Promise<Array<{ path: string; size: number | null; createdAt: string | null }>> {
  const { data, error } = await supabase.storage.from(PASSERELLE_BUCKET).list(prefix, {
    limit: 1000, sortBy: { column: "created_at", order: "desc" }
  });
  if (error) throw error;
  const found: Array<{ path: string; size: number | null; createdAt: string | null }> = [];
  for (const item of data ?? []) {
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null) {
      if (depth < MAX_DEPTH && !(prefix === "" && item.name === "figures")) found.push(...await listPdfs(path, depth + 1));
    } else if (isPdfName(item.name)) {
      const size = Number((item.metadata as { size?: unknown } | null)?.size);
      found.push({ path, size: Number.isFinite(size) ? size : null, createdAt: item.created_at ?? null });
    }
  }
  return found;
}

export default function PasserelleManager() {
  const [entries, setEntries] = useState<PdfEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState("");
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [signed, setSigned] = useState<Signed | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState<"" | "view" | "direct">("");
  const [pageSet, setPageSet] = useState<PageSet | null>(null);
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [copiedPageNo, setCopiedPageNo] = useState<number>(-1);
  const viewInput = useRef<HTMLInputElement>(null);
  const directInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async (keepSelection = true) => {
    setLoading(true);
    try {
      const files = await listPdfs("", 0);
      // Noms d'origine des documents de la bibliothèque (table réservée aux administrateurs).
      const { data: docs } = await supabase.from("source_documents").select("storage_path,filename").limit(1000);
      const names = new Map<string, string>((docs ?? []).map((d: { storage_path: string; filename: string }) => [d.storage_path, d.filename]));
      const library = new Set(names.keys());
      setEntries(sortByRecent(files.map(file => ({
        path: file.path,
        name: names.get(file.path) ?? displayNameFromPath(file.path),
        size: file.size,
        createdAt: file.createdAt,
        origin: originOfPath(file.path, library)
      }))));
      if (!keepSelection) setSelectedPath("");
    } catch (error) {
      setNotice({ kind: "error", text: `Impossible de lister le bucket : ${errText(error)}. Vérifie que tu es connecté avec un compte administrateur.` });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // Compte à rebours de l'URL signée ; l'URL est effacée de l'écran dès qu'elle a expiré.
  useEffect(() => {
    if (!signed && !pageSet) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [signed, pageSet]);
  useEffect(() => { if (signed && isExpired(signed.expiresAt, now)) setSigned(null); }, [signed, now]);
  useEffect(() => { if (pageSet && isExpired(pageSet.expiresAt, now)) setPageSet(current => current ? { ...current, rows: current.rows.map(row => ({ ...row, url: "" })) } : current); }, [pageSet, now]);
  useEffect(() => () => { setSigned(null); setPageSet(null); }, []);

  const visible = useMemo(() => entries.filter(entry => matchesQuery(entry, query)), [entries, query]);
  const selected = entries.find(entry => entry.path === selectedPath) ?? null;
  const activeSigned = signed && selected && signed.path === selected.path ? signed : null;

  function select(path: string) {
    setSelectedPath(path);
    setSigned(null);
    setCopied("");
    setPageSet(null);
  }

  async function uploadLocalFile() {
    if (!localFile) return;
    const problem = validatePdfFile(localFile);
    if (problem) { setNotice({ kind: "error", text: problem }); return; }
    setBusy(true); setNotice(null);
    try {
      const head = new Uint8Array(await localFile.slice(0, 8).arrayBuffer());
      if (!hasPdfSignature(head)) throw new Error("Ce fichier n'a pas la signature d'un PDF.");
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw new Error("Session administrateur introuvable.");
      const path = passerellePath(userData.user.id, localFile.name, Date.now());
      const { error } = await supabase.storage.from(PASSERELLE_BUCKET).upload(path, localFile, {
        contentType: "application/pdf", upsert: false
      });
      if (error) throw error;
      setLocalFile(null);
      if (fileInput.current) fileInput.current.value = "";
      await refresh();
      select(path);
      setNotice({ kind: "ok", text: "PDF envoyé dans le dossier « passerelle » du bucket privé. Il est sélectionné : génère maintenant son URL." });
    } catch (error) {
      setNotice({ kind: "error", text: `Envoi impossible : ${errText(error)}` });
    } finally {
      setBusy(false);
    }
  }

  async function generateUrl() {
    if (!selected) return;
    setBusy(true); setNotice(null); setCopied("");
    try {
      const { data, error } = await supabase.storage.from(PASSERELLE_BUCKET).createSignedUrl(selected.path, SIGNED_URL_SECONDS);
      if (error || !data?.signedUrl) throw error ?? new Error("URL signée non fournie.");
      const issuedAt = Date.now();
      setNow(issuedAt);
      setSigned({ path: selected.path, url: data.signedUrl, expiresAt: issuedAt + SIGNED_URL_SECONDS * 1000 });
    } catch (error) {
      setNotice({ kind: "error", text: `URL non générée : ${errText(error)}. Le fichier a peut-être été supprimé, ou ton compte n'est pas administrateur.` });
    } finally {
      setBusy(false);
    }
  }

  async function signPageRows(paths: Array<{ number: number; path: string }>): Promise<PageRow[]> {
    const { data, error } = await supabase.storage.from(PASSERELLE_BUCKET).createSignedUrls(paths.map(item => item.path), SIGNED_URL_SECONDS);
    if (error || !data) throw error ?? new Error("URLs signées non fournies.");
    return paths.map((item, index) => {
      const entry = data[index];
      if (!entry?.signedUrl) throw new Error(`Page ${item.number} : URL signée non fournie.`);
      return { number: item.number, path: item.path, url: entry.signedUrl };
    });
  }

  /** Rend chaque page du PDF en PNG dans le navigateur, l'envoie dans passerelle/pages/… (bucket privé) et signe une URL par page. */
  async function exportPagesAsPng() {
    if (!selected) return;
    setBusy(true); setNotice(null); setPageSet(null); setExportProgress({ done: 0, total: 0 });
    try {
      const { data: file, error: downloadError } = await supabase.storage.from(PASSERELLE_BUCKET).download(selected.path);
      if (downloadError || !file) throw downloadError ?? new Error("Téléchargement du PDF impossible.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw new Error("Session administrateur introuvable.");
      const folder = pagesFolder(userData.user.id, selected.name, Date.now());
      const stored: Array<{ number: number; path: string }> = [];
      const { total, rendered } = await renderPdfPagesToPng(bytes, async page => {
        const path = `${folder}/${pageFileName(page.number)}`;
        const { error } = await supabase.storage.from(PASSERELLE_BUCKET).upload(path, page.blob, { contentType: "image/png", upsert: false });
        if (error) throw error;
        stored.push({ number: page.number, path });
        setExportProgress({ done: stored.length, total: Math.min(page.total, MAX_EXPORT_PAGES) });
      }, { maxPages: MAX_EXPORT_PAGES });
      const rows = await signPageRows(stored);
      const issuedAt = Date.now();
      setNow(issuedAt);
      setPageSet({ pdfPath: selected.path, rows, expiresAt: issuedAt + SIGNED_URL_SECONDS * 1000, total });
      setNotice({ kind: "ok", text: rendered < total
        ? `${rendered} pages sur ${total} exportées (limite de ${MAX_EXPORT_PAGES} pages par export).`
        : `${rendered} page${rendered > 1 ? "s" : ""} exportée${rendered > 1 ? "s" : ""} en PNG.` });
    } catch (error) {
      setNotice({ kind: "error", text: `Export impossible : ${errText(error)}` });
    } finally {
      setBusy(false); setExportProgress(null);
    }
  }

  async function resignPages() {
    if (!pageSet) return;
    setBusy(true); setNotice(null);
    try {
      const rows = await signPageRows(pageSet.rows.map(({ number, path }) => ({ number, path })));
      const issuedAt = Date.now();
      setNow(issuedAt);
      setPageSet({ ...pageSet, rows, expiresAt: issuedAt + SIGNED_URL_SECONDS * 1000 });
    } catch (error) {
      setNotice({ kind: "error", text: `Liens non régénérés : ${errText(error)}` });
    } finally { setBusy(false); }
  }

  async function deletePages() {
    if (!pageSet) return;
    const paths = pageSet.rows.map(row => row.path).filter(isDeletablePagePath);
    if (!paths.length || !window.confirm(`Supprimer ${paths.length} image(s) PNG du bucket ? Les liens deviendront inutilisables.`)) return;
    setBusy(true); setNotice(null);
    try {
      const { error } = await supabase.storage.from(PASSERELLE_BUCKET).remove(paths);
      if (error) throw error;
      setPageSet(null);
      setNotice({ kind: "ok", text: "Images supprimées du bucket." });
    } catch (error) {
      setNotice({ kind: "error", text: `Suppression impossible : ${errText(error)}` });
    } finally { setBusy(false); }
  }

  async function copyText(text: string, pageNumber: number) {
    try { await navigator.clipboard.writeText(text); } catch { window.prompt("Copie ce texte :", text); return; }
    setCopiedPageNo(pageNumber);
    window.setTimeout(() => setCopiedPageNo(-1), 2200);
  }

  async function copyUrl(kind: "view" | "direct") {
    if (!activeSigned) return;
    const text = kind === "view" ? buildViewerLink(window.location.origin, activeSigned.url) : activeSigned.url;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Repli (contexte non sécurisé, WebView mobile) : sélection du champ puis copie.
      const input = kind === "view" ? viewInput.current : directInput.current;
      if (!input) { setNotice({ kind: "error", text: "Copie impossible : sélectionne le lien manuellement." }); return; }
      input.focus(); input.select();
      if (!document.execCommand("copy")) { setNotice({ kind: "error", text: "Copie impossible : sélectionne le lien manuellement." }); return; }
    }
    setCopied(kind);
    window.setTimeout(() => setCopied(""), 2500);
  }

  return (
    <div className="dl-page ps-page">
      {notice && <div className={`dl-notice ${notice.kind === "error" ? "is-error" : ""}`}>
        {notice.kind === "error" ? <AlertCircle size={16}/> : <CheckCircle2 size={16}/>}
        <span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Fermer"><XCircle size={16}/></button>
      </div>}

      <div className="dl-upload panel">
        <div className="dl-section-heading"><div><UploadCloud size={19}/><div>
          <h3>Ajouter un PDF depuis cet appareil</h3>
          <p>Le fichier est rangé dans le dossier « passerelle » du bucket privé, réservé aux administrateurs.</p>
        </div></div></div>
        <div className="ps-upload-grid">
          <label className="dl-field dl-file-field">Fichier PDF
            <input ref={fileInput} type="file" accept="application/pdf,.pdf" disabled={busy}
              onChange={event => setLocalFile(event.target.files?.[0] ?? null)}/>
          </label>
          <button className="primary dl-upload-button" onClick={() => void uploadLocalFile()} disabled={busy || !localFile}>
            {busy ? <Loader2 className="dl-spin" size={16}/> : <UploadCloud size={16}/>} Envoyer
          </button>
        </div>
        <div className="dl-help">PDF uniquement · 50 Mio maximum. Si le document est déjà dans le bucket, choisis-le simplement dans la liste ci-dessous.</div>
        {localFile && <div className="dl-selected-file"><FileText size={16}/><strong>{localFile.name}</strong><span>{formatSize(localFile.size)}</span></div>}
      </div>

      <div className="dl-layout">
        <div className="panel dl-list-panel">
          <div className="dl-panel-title">
            <div><h3>PDF du bucket</h3><span>{visible.length} / {entries.length}</span></div>
            <button className="icon-button" title="Actualiser" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15}/></button>
          </div>
          <label className="ps-search"><Search size={15}/>
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Rechercher un nom…" aria-label="Rechercher un PDF"/>
          </label>
          {loading ? <div className="dl-empty"><Loader2 className="dl-spin" size={20}/> Chargement…</div> :
            visible.length === 0 ? <div className="dl-empty"><FileText size={25}/><strong>Aucun PDF</strong><span>{entries.length ? "Aucun résultat pour cette recherche." : "Le bucket ne contient pas encore de PDF."}</span></div> :
            <div className="dl-document-list ps-list">{visible.map(entry => (
              <button key={entry.path} className={`dl-document-row ${selectedPath === entry.path ? "selected" : ""}`} onClick={() => select(entry.path)}>
                <span className="dl-file-icon"><FileText size={18}/></span>
                <span className="dl-document-main">
                  <strong title={entry.name}>{entry.name}</strong>
                  <small>{fmtDate(entry.createdAt)} · {formatSize(entry.size)}</small>
                  <span className="dl-status">{ORIGIN_LABEL[entry.origin]}</span>
                </span>
                <ChevronRight size={16}/>
              </button>
            ))}</div>}
        </div>

        <div className="panel dl-detail-panel">
          {!selected ? <div className="dl-empty"><Link2 size={28}/><strong>Sélectionne un PDF</strong><span>Tu pourras ensuite générer une URL temporaire à me transmettre.</span></div> : <>
            <div className="dl-detail-head">
              <div><div className="eyebrow">PDF SÉLECTIONNÉ</div><h3>{selected.name}</h3>
                <p>{formatSize(selected.size)} · importé le {fmtDate(selected.createdAt)} · {ORIGIN_LABEL[selected.origin]}</p></div>
            </div>
            <div className="ps-path"><span>Chemin dans le bucket</span><code>{selected.path}</code></div>

            <div className="dl-actions">
              <button className="primary" onClick={() => void generateUrl()} disabled={busy}>
                {busy ? <Loader2 className="dl-spin" size={15}/> : <Link2 size={15}/>} {activeSigned ? "Régénérer l'URL" : "Générer une URL (15 min)"}
              </button>
              <span className="dl-inline-state"><Clock3 size={15}/> Valable 15 minutes</span>
            </div>

            {activeSigned && <div className="ps-signed">
              <div className="ps-signed-head"><strong>Lien d'affichage (navigateur)</strong><span className="ps-timer"><Clock3 size={13}/> expire dans {remainingLabel(activeSigned.expiresAt, now)}</span></div>
              <p className="ps-hint">Ouvre le PDF page par page directement dans le navigateur, y compris sur Android où un lien PDF simple se télécharge.</p>
              <div className="ps-signed-row">
                <input ref={viewInput} readOnly value={buildViewerLink(window.location.origin, activeSigned.url)} onFocus={event => event.currentTarget.select()} aria-label="Lien d'affichage"/>
                <button className="primary" onClick={() => void copyUrl("view")}>{copied === "view" ? <CheckCircle2 size={15}/> : <Copy size={15}/>} {copied === "view" ? "Copié" : "Copier"}</button>
                <a className="ps-open" href={buildViewerLink(window.location.origin, activeSigned.url)} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Ouvrir</a>
              </div>
              <div className="ps-signed-head ps-second"><strong>URL directe du PDF</strong></div>
              <p className="ps-hint">Le fichier brut, pour un outil ou un assistant qui lit les PDF par URL.</p>
              <div className="ps-signed-row">
                <input ref={directInput} readOnly value={activeSigned.url} onFocus={event => event.currentTarget.select()} aria-label="URL directe du PDF"/>
                <button onClick={() => void copyUrl("direct")}>{copied === "direct" ? <CheckCircle2 size={15}/> : <Copy size={15}/>} {copied === "direct" ? "Copiée" : "Copier"}</button>
              </div>
            </div>}

            <div className="ps-pages-panel">
              <div className="ps-signed-head"><strong>Pages en images PNG</strong>
                {pageSet && pageSet.rows[0]?.url && <span className="ps-timer"><Clock3 size={13}/> expirent dans {remainingLabel(pageSet.expiresAt, now)}</span>}</div>
              <p className="ps-hint">Chaque page devient un fichier PNG (grand côté {PNG_MAX_SIDE} px) avec sa propre URL de 15 minutes : lisible seule, sans JavaScript. {MAX_EXPORT_PAGES} pages maximum par export.</p>
              <div className="dl-actions">
                <button onClick={() => void exportPagesAsPng()} disabled={busy}>
                  {busy && exportProgress ? <Loader2 className="dl-spin" size={15}/> : <ImageIcon size={15}/>}
                  {exportProgress ? ` Export… ${exportProgress.done}${exportProgress.total ? ` / ${exportProgress.total}` : ""}` : pageSet && pageSet.pdfPath === selected.path ? " Refaire l'export" : " Exporter les pages en PNG"}
                </button>
              </div>
              {pageSet && pageSet.pdfPath === selected.path && (pageSet.rows[0]?.url ? <>
                <ul className="ps-page-list">{pageSet.rows.map(row => (
                  <li key={row.path}><span>Page {row.number}</span>
                    <button onClick={() => void copyText(row.url, row.number)}>{copiedPageNo === row.number ? <CheckCircle2 size={13}/> : <Copy size={13}/>} {copiedPageNo === row.number ? "Copiée" : "Copier l'URL"}</button>
                    <a href={row.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13}/> Ouvrir</a></li>))}
                </ul>
                <div className="dl-actions">
                  <button onClick={() => void copyText(pageSet.rows.map(row => row.url).join("\n"), 0)}>{copiedPageNo === 0 ? <CheckCircle2 size={15}/> : <Copy size={15}/>} {copiedPageNo === 0 ? "Copiées" : "Copier toutes les URLs"}</button>
                  <button onClick={() => void deletePages()} disabled={busy}><Trash2 size={15}/> Supprimer les images</button>
                </div></> : <div className="dl-actions">
                  <span className="dl-inline-state">Liens expirés.</span>
                  <button className="primary" onClick={() => void resignPages()} disabled={busy}><Link2 size={15}/> Régénérer les liens</button>
                  <button onClick={() => void deletePages()} disabled={busy}><Trash2 size={15}/> Supprimer les images</button>
                </div>)}
            </div>

            <div className="ps-security"><ShieldCheck size={16}/><span>Le bucket reste privé. Ces liens donnent accès à ce seul PDF, uniquement pendant 15 minutes : quiconque les possède peut le lire jusqu'à leur expiration. Ne les publie pas.</span></div>
          </>}
        </div>
      </div>
    </div>
  );
}
