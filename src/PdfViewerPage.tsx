import { useEffect, useRef, useState } from "react";
import { AlertCircle, Download, ExternalLink, FileText, Image as ImageIcon, Link2, Loader2 } from "lucide-react";
import { buildViewerLink, pageFileName, parseViewerHash } from "./lib/passerelle";
import { renderPdfPagesToPng } from "./lib/pdfPagesToPng";
import "./passerelle.css";

type PageImage = { number: number; url: string; width: number; height: number };
type State = { kind: "loading"; page: number; total: number } | { kind: "done"; total: number } | { kind: "error"; text: string };

/**
 * Page publique d'affichage d'un PDF de la passerelle : la seule autorisation est l'URL signée contenue dans le lien.
 * Chaque page est une vraie image PNG : on peut l'ouvrir seule, l'enregistrer, ou partager un lien qui n'affiche que cette page (…&page=N).
 */
export default function PdfViewerPage() {
  const target = parseViewerHash(window.location.hash, (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "");
  const [pages, setPages] = useState<PageImage[]>([]);
  const [state, setState] = useState<State>(target.ok ? { kind: "loading", page: 0, total: 0 } : { kind: "error", text: target.reason });
  const [copiedPage, setCopiedPage] = useState(0);
  const created = useRef<string[]>([]);

  useEffect(() => {
    if (!target.ok) return;
    if (target.expiresAtMs !== null && Date.now() >= target.expiresAtMs) {
      setState({ kind: "error", text: "Ce lien a expiré (validité : 15 minutes). Demande-en un nouveau." });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(target.url);
        if (!response.ok) throw new Error(response.status === 400 || response.status === 403 ? "expired" : `http_${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const { total } = await renderPdfPagesToPng(bytes, page => {
          const url = URL.createObjectURL(page.blob);
          created.current.push(url);
          setPages(previous => [...previous, { number: page.number, url, width: page.width, height: page.height }]);
          setState({ kind: "loading", page: page.number, total: page.total });
        }, { onlyPage: target.page ?? undefined, isCancelled: () => cancelled });
        if (!cancelled) setState({ kind: "done", total });
      } catch (error) {
        if (cancelled) return;
        const text = String(error instanceof Error ? error.message : error);
        setState({ kind: "error", text: text === "expired"
          ? "Ce lien n'est plus valable (validité : 15 minutes). Demande-en un nouveau."
          : text === "page_out_of_range" ? "Cette page n'existe pas dans le document."
          : "Impossible d'afficher le document ici. Essaie d'ouvrir le PDF directement avec le bouton « PDF »." });
      }
    })();
    return () => { cancelled = true; created.current.forEach(url => URL.revokeObjectURL(url)); created.current = []; };
  }, []);

  async function copyPageLink(number: number) {
    if (!target.ok) return;
    const link = buildViewerLink(window.location.origin, target.url, number);
    try { await navigator.clipboard.writeText(link); } catch { window.prompt("Copie ce lien :", link); return; }
    setCopiedPage(number);
    window.setTimeout(() => setCopiedPage(0), 2200);
  }

  const total = state.kind === "loading" || state.kind === "done" ? state.total : 0;
  const allPagesLink = target.ok && target.page !== null ? buildViewerLink(window.location.origin, target.url) : null;

  return (
    <div className="pv-shell">
      <header className="pv-bar">
        <FileText size={17}/><strong>Document KALYNO</strong>
        <span className="pv-status">
          {state.kind === "loading" && <><Loader2 className="dl-spin" size={14}/> {state.total ? `Page ${state.page} / ${state.total}` : "Chargement…"}</>}
          {state.kind === "done" && (target.ok && target.page !== null ? `Page ${target.page} / ${state.total}` : `${state.total} page${state.total > 1 ? "s" : ""}`)}
        </span>
        {allPagesLink && <a className="pv-open" href={allPagesLink}><ImageIcon size={14}/> Toutes les pages</a>}
        {target.ok && <a className="pv-open" href={target.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/> PDF</a>}
      </header>
      {state.kind === "error" && <div className="pv-error"><AlertCircle size={18}/><span>{state.text}</span></div>}
      <div className="pv-pages">
        {pages.map(page => (
          <figure key={page.number} className="pv-figure">
            <figcaption className="pv-caption">
              <span>Page {page.number}{total ? ` / ${total}` : ""}</span>
              <span className="pv-actions">
                <a href={page.url} target="_blank" rel="noopener noreferrer" title="Ouvrir l'image PNG seule"><ImageIcon size={13}/> Image</a>
                <a href={page.url} download={pageFileName(page.number)} title="Enregistrer cette page en PNG"><Download size={13}/> PNG</a>
                {target.ok && target.page === null && <button onClick={() => void copyPageLink(page.number)} title="Copier le lien qui n'affiche que cette page"><Link2 size={13}/> {copiedPage === page.number ? "Copié" : "Lien"}</button>}
              </span>
            </figcaption>
            <img className="pv-page" src={page.url} width={page.width} height={page.height} alt={`Page ${page.number}`}/>
          </figure>
        ))}
      </div>
    </div>
  );
}
