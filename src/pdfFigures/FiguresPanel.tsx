import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Shapes, Trash2, UploadCloud, AlertCircle, CheckCircle2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import { drawFigure } from "./render";
import { specHash } from "./group";
import { extractDocumentFigures } from "./loadPage";
import { suggestCapsule, type CapsuleOption } from "./attribution";
import type { Bounds, FigureSpec } from "./types";
import "./figures.css";

const BUCKET = "kalyno-documents";
type Props = { documentId: string; storagePath: string; mimeType: string };
type Candidate = {
  key: string; page: number; spec: FigureSpec; bounds: Bounds; pageW: number; pageH: number;
  label: string; checked: boolean; capsuleId: string; chunkId: string | null;
};
type Saved = {
  id: string; page_number: number; label: string | null; shapes_count: number; spec: FigureSpec; capsule_id: string | null;
};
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

function CapsuleSelect({ value, onChange, capsules, disabled }: {
  value: string; onChange: (id: string) => void; capsules: { id: string; title: string }[]; disabled?: boolean;
}) {
  return (
    <select className="fg-select" value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
      <option value="">Non attribuée (invisible pour les élèves)</option>
      {capsules.map(c => <option key={c.id} value={c.id}>{c.title.slice(0, 70)}</option>)}
    </select>
  );
}

export default function FiguresPanel({ documentId, storagePath, mimeType }: Props) {
  const [saved, setSaved] = useState<Saved[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [options, setOptions] = useState<CapsuleOption[]>([]);
  const [capsules, setCapsules] = useState<{ id: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const isPdf = mimeType === "application/pdf";

  const loadSaved = useCallback(async () => {
    const { data, error } = await supabase.from("document_vector_figures")
      .select("id,page_number,label,shapes_count,spec,capsule_id").eq("document_id", documentId)
      .order("page_number").order("created_at");
    if (error) { setNotice({ ok: false, text: `Lecture impossible : ${errText(error)}` }); return; }
    setSaved((data ?? []) as Saved[]);
  }, [documentId]);

  const loadCapsules = useCallback(async () => {
    const { data: links, error } = await supabase.from("document_content_links")
      .select("target_id,page_number,chunk_id").eq("document_id", documentId).eq("target_table", "capsules");
    if (error) { setNotice({ ok: false, text: `Capsules illisibles : ${errText(error)}` }); return; }
    const rows = links ?? [];
    const capIds = [...new Set(rows.map(r => r.target_id as string))];
    const chunkIds = [...new Set(rows.map(r => r.chunk_id as string | null).filter((x): x is string => !!x))];
    const [caps, chunks] = await Promise.all([
      capIds.length ? supabase.from("capsules").select("id,title").in("id", capIds) : Promise.resolve({ data: [], error: null }),
      chunkIds.length ? supabase.from("document_chunks").select("id,position").in("id", chunkIds) : Promise.resolve({ data: [], error: null })
    ]);
    if (caps.error || chunks.error) { setNotice({ ok: false, text: `Capsules illisibles : ${errText(caps.error ?? chunks.error)}` }); return; }
    const title = new Map((caps.data ?? []).map((c: any) => [c.id as string, c.title as string]));
    const pos = new Map((chunks.data ?? []).map((c: any) => [c.id as string, c.position as number]));
    setCapsules([...title].map(([id, t]) => ({ id, title: t })).sort((a, b) => a.title.localeCompare(b.title, "fr")));
    setOptions(rows.filter(r => title.has(r.target_id as string)).map(r => ({
      id: r.target_id as string, title: title.get(r.target_id as string)!, page: (r.page_number as number | null),
      chunkId: (r.chunk_id as string | null), chunkPos: r.chunk_id ? pos.get(r.chunk_id as string) ?? 0 : 0
    })));
  }, [documentId]);

  useEffect(() => { setCandidates([]); setNotice(null); void loadSaved(); void loadCapsules(); }, [documentId, loadSaved, loadCapsules]);

  async function analyze() {
    setBusy(true); setNotice(null); setCandidates([]); setProgress([0, 1]);
    try {
      const { data: blob, error } = await supabase.storage.from(BUCKET).download(storagePath);
      if (error) throw error;
      const pages = await extractDocumentFigures(await blob.arrayBuffer(), (d, t) => setProgress([d, t]));
      const known = new Set(await Promise.all(saved.map(s => specHash(s.spec).then(h => `${s.page_number}:${h}`))));
      const found: Candidate[] = [];
      for (const p of pages) for (let i = 0; i < p.figures.length; i++) {
        const f = p.figures[i];
        const h = await specHash(f.spec);
        if (known.has(`${p.page}:${h}`)) continue;
        const guess = suggestCapsule(options, p.page, f.bounds, p.pageHeight);
        found.push({
          key: `${p.page}-${i}-${h.slice(0, 8)}`, page: p.page, spec: f.spec, bounds: f.bounds,
          pageW: p.pageWidth, pageH: p.pageHeight, label: "", checked: true,
          capsuleId: guess?.id ?? "", chunkId: guess?.chunkId ?? null
        });
      }
      const failed = pages.filter(p => p.error).length;
      const unattributed = found.filter(c => !c.capsuleId).length;
      setCandidates(found);
      setNotice({
        ok: found.length > 0,
        text: found.length
          ? `${found.length} figure(s) détectée(s) sur ${pages.length} page(s)${unattributed ? ` · ${unattributed} sans capsule proposée` : ""}${failed ? ` · ${failed} page(s) illisible(s)` : ""}.`
          : "Aucune figure vectorielle nouvelle. Si le PDF est un scan, les figures sont des images : elles passent par l'analyse IA."
      });
    } catch (e) {
      setNotice({ ok: false, text: `Analyse impossible : ${errText(e)}` });
    } finally { setBusy(false); setProgress(null); }
  }

  function setCapsule(key: string, capsuleId: string) {
    setCandidates(list => list.map(c => {
      if (c.key !== key) return c;
      const opt = options.find(o => o.id === capsuleId && o.page === c.page) ?? options.find(o => o.id === capsuleId);
      return { ...c, capsuleId, chunkId: opt?.chunkId ?? null };
    }));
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
        capsule_id: c.capsuleId || null, chunk_id: c.chunkId,
        page_width: c.pageW > 0 ? c.pageW : null, page_height: c.pageH > 0 ? c.pageH : null,
        bounds_pdf: c.bounds, created_by: auth.user?.id ?? null
      })));
      const { error } = await supabase.from("document_vector_figures")
        .upsert(rows, { onConflict: "document_id,page_number,spec_hash", ignoreDuplicates: true });
      if (error) throw error;
      const free = rows.filter(r => !r.capsule_id).length;
      setCandidates(list => list.filter(c => !c.checked));
      await loadSaved();
      setNotice({ ok: true, text: `${rows.length} figure(s) publiée(s)${free ? ` · ${free} sans capsule : elles restent invisibles pour les élèves` : ""}.` });
    } catch (e) {
      setNotice({ ok: false, text: `Publication impossible : ${errText(e)}` });
    } finally { setBusy(false); }
  }

  async function reassign(id: string, capsuleId: string) {
    setBusy(true);
    const { error } = await supabase.from("document_vector_figures")
      .update({ capsule_id: capsuleId || null, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) setNotice({ ok: false, text: `Attribution impossible : ${errText(error)}` });
    else await loadSaved();
    setBusy(false);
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
      {capsules.length === 0 && <div className="dl-help">Aucune capsule n'est encore issue de ce document : les figures ne pourront pas être attribuées tant que le document n'est pas publié.</div>}
      {notice && <div className={`dl-notice ${notice.ok ? "is-ok" : "is-error"}`}>
        {notice.ok ? <CheckCircle2 size={17}/> : <AlertCircle size={17}/>}<span>{notice.text}</span></div>}

      {candidates.length > 0 && <>
        <h4 className="fg-title">À vérifier ({candidates.length})</h4>
        <div className="fg-grid">{candidates.map(c => (
          <article key={c.key} className={`fg-card ${c.checked ? "is-on" : ""}`}>
            <FigureCanvas spec={c.spec} />
            <div className="fg-meta">Page {c.page} · {c.spec.shapes.length} tracés</div>
            <CapsuleSelect value={c.capsuleId} capsules={capsules} onChange={id => setCapsule(c.key, id)} />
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
          <article key={s.id} className={`fg-card ${s.capsule_id ? "" : "is-free"}`}>
            <FigureCanvas spec={s.spec} />
            <div className="fg-meta">Page {s.page_number} · {s.shapes_count} tracés{s.label ? ` · ${s.label}` : ""}</div>
            <CapsuleSelect value={s.capsule_id ?? ""} capsules={capsules} disabled={busy} onChange={id => void reassign(s.id, id)} />
            <button className="secondary" onClick={() => void remove(s.id)} disabled={busy}><Trash2 size={14}/> Retirer</button>
          </article>))}
        </div>}
    </div>
  );
}
