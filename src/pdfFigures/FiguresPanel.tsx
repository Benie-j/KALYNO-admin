import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Shapes, Trash2, UploadCloud, AlertCircle, CheckCircle2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import { drawFigure } from "./render";
import { specHash } from "./group";
import { extractDocumentFigures } from "./loadPage";
import type { FigureSpec } from "./types";
import "./figures.css";

const BUCKET = "kalyno-documents";
type Props = { documentId: string; storagePath: string; mimeType: string };
type Candidate = { key: string; page: number; spec: FigureSpec; label: string; checked: boolean };
type Saved = { id: string; page_number: number; label: string | null; shapes_count: number; spec: FigureSpec };
const errText = (e: unknown) => e && typeof e === "object" && "message" in e ? String((e as any).message) : String(e);

function FigureCanvas({ spec, width = 240 }: { spec: FigureSpec; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const h = Math.max(1, Math.round(width * spec.h / spec.w));
    c.width = width * dpr; c.height = h * dpr;
    c.style.width = `${width}px`; c.style.height = `${h}px`;
    const ctx = c.getContext("2d"); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, h);
    drawFigure(ctx, spec, width);
  }, [spec, width]);
  return <canvas ref={ref} className="fg-canvas" />;
}

export default function FiguresPanel({ documentId, storagePath, mimeType }: Props) {
  const [saved, setSaved] = useState<Saved[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const isPdf = mimeType === "application/pdf";

  const loadSaved = useCallback(async () => {
    const { data, error } = await supabase.from("document_vector_figures")
      .select("id,page_number,label,shapes_count,spec").eq("document_id", documentId)
      .order("page_number").order("created_at");
    if (error) { setNotice({ ok: false, text: `Lecture impossible : ${errText(error)}` }); return; }
    setSaved((data ?? []) as Saved[]);
  }, [documentId]);

  useEffect(() => { setCandidates([]); setNotice(null); void loadSaved(); }, [documentId, loadSaved]);

  async function analyze() {
    setBusy(true); setNotice(null); setCandidates([]); setProgress([0, 1]);
    try {
      const { data: blob, error } = await supabase.storage.from(BUCKET).download(storagePath);
      if (error) throw error;
      const pages = await extractDocumentFigures(await blob.arrayBuffer(), (d, t) => setProgress([d, t]));
      const known = new Set(await Promise.all(saved.map(s => specHash(s.spec).then(h => `${s.page_number}:${h}`))));
      const found: Candidate[] = [];
      for (const p of pages) for (let i = 0; i < p.figures.length; i++) {
        const h = await specHash(p.figures[i]);
        if (known.has(`${p.page}:${h}`)) continue;
        found.push({ key: `${p.page}-${i}-${h.slice(0, 8)}`, page: p.page, spec: p.figures[i], label: "", checked: true });
      }
      const failed = pages.filter(p => p.error).length;
      setCandidates(found);
      setNotice({
        ok: found.length > 0,
        text: found.length
          ? `${found.length} figure(s) vectorielle(s) détectée(s) sur ${pages.length} page(s)${failed ? ` · ${failed} page(s) illisible(s)` : ""}.`
          : "Aucune figure vectorielle nouvelle. Si le PDF est un scan, les figures sont des images : elles passent par l'analyse IA."
      });
    } catch (e) {
      setNotice({ ok: false, text: `Analyse impossible : ${errText(e)}` });
    } finally { setBusy(false); setProgress(null); }
  }

  async function publish() {
    const chosen = candidates.filter(c => c.checked);
    if (!chosen.length) return;
    setBusy(true); setNotice(null);
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const rows = await Promise.all(chosen.map(async c => ({
        document_id: documentId, page_number: c.page, label: c.label.trim() || null,
        spec: c.spec, shapes_count: c.spec.shapes.length, spec_hash: await specHash(c.spec),
        created_by: auth.user?.id ?? null
      })));
      const { error } = await supabase.from("document_vector_figures")
        .upsert(rows, { onConflict: "document_id,page_number,spec_hash", ignoreDuplicates: true });
      if (error) throw error;
      setCandidates(list => list.filter(c => !c.checked));
      await loadSaved();
      setNotice({ ok: true, text: `${rows.length} figure(s) publiée(s).` });
    } catch (e) {
      setNotice({ ok: false, text: `Publication impossible : ${errText(e)}` });
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true);
    const { error } = await supabase.from("document_vector_figures").delete().eq("id", id);
    if (error) setNotice({ ok: false, text: `Suppression impossible : ${errText(error)}` });
    else await loadSaved();
    setBusy(false);
  }

  if (!isPdf) return <div className="dl-empty">Les figures vectorielles ne sont disponibles que pour les PDF.</div>;
  const nChecked = candidates.filter(c => c.checked).length;

  return (
    <div className="fg-panel">
      <div className="fg-toolbar">
        <button className="primary" onClick={() => void analyze()} disabled={busy}>
          {busy && progress ? <Loader2 className="dl-spin" size={15}/> : <Shapes size={15}/>} Analyser les figures du PDF
        </button>
        {progress && <span className="fg-progress">Page {progress[0]} / {progress[1]}</span>}
      </div>
      {notice && <div className={`dl-notice ${notice.ok ? "is-ok" : "is-error"}`}>
        {notice.ok ? <CheckCircle2 size={17}/> : <AlertCircle size={17}/>}<span>{notice.text}</span></div>}

      {candidates.length > 0 && <>
        <h4 className="fg-title">À vérifier ({candidates.length})</h4>
        <div className="fg-grid">{candidates.map(c => (
          <article key={c.key} className={`fg-card ${c.checked ? "is-on" : ""}`}>
            <FigureCanvas spec={c.spec} />
            <div className="fg-meta">Page {c.page} · {c.spec.shapes.length} tracés</div>
            <input placeholder="Légende (facultatif)" value={c.label} maxLength={200}
              onChange={e => setCandidates(l => l.map(x => x.key === c.key ? { ...x, label: e.target.value } : x))}/>
            <label className="fg-check"><input type="checkbox" checked={c.checked}
              onChange={e => setCandidates(l => l.map(x => x.key === c.key ? { ...x, checked: e.target.checked } : x))}/> Publier</label>
          </article>))}
        </div>
        <button className="primary" onClick={() => void publish()} disabled={busy || nChecked === 0}>
          <UploadCloud size={15}/> Publier la sélection ({nChecked})
        </button>
      </>}

      <h4 className="fg-title">Figures publiées ({saved.length})</h4>
      {saved.length === 0 ? <div className="dl-empty">Aucune figure publiée pour ce document.</div> :
        <div className="fg-grid">{saved.map(s => (
          <article key={s.id} className="fg-card">
            <FigureCanvas spec={s.spec} />
            <div className="fg-meta">Page {s.page_number} · {s.shapes_count} tracés{s.label ? ` · ${s.label}` : ""}</div>
            <button className="secondary" onClick={() => void remove(s.id)} disabled={busy}><Trash2 size={14}/> Retirer</button>
          </article>))}
        </div>}
    </div>
  );
}
