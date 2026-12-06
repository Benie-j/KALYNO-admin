import { useEffect, useRef, useState } from "react";
import { AlertCircle, ExternalLink, FileText, Loader2 } from "lucide-react";
import { parseViewerHash } from "./lib/passerelle";
import "./passerelle.css";

type State = { kind: "loading"; page: number; total: number } | { kind: "done"; total: number } | { kind: "error"; text: string };

/** Page publique d'affichage d'un PDF de la passerelle : la seule autorisation est l'URL signée contenue dans le lien. */
export default function PdfViewerPage() {
  const target = parseViewerHash(window.location.hash, (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "");
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>(target.ok ? { kind: "loading", page: 0, total: 0 } : { kind: "error", text: target.reason });

  useEffect(() => {
    if (!target.ok) return;
    if (target.expiresAtMs !== null && Date.now() >= target.expiresAtMs) {
      setState({ kind: "error", text: "Ce lien a expiré (validité : 15 minutes). Demande-en un nouveau." });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // pdf.js n'est chargé que sur cette page : le reste de l'admin n'est pas alourdi.
        const pdfjs = await import("pdfjs-dist");
        const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const response = await fetch(target.url);
        if (!response.ok) throw new Error(response.status === 400 || response.status === 403 ? "expired" : `http_${response.status}`);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
        const width = Math.min(host.current?.clientWidth ?? 800, 1000);
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        for (let number = 1; number <= doc.numPages && !cancelled; number++) {
          setState({ kind: "loading", page: number, total: doc.numPages });
          const page = await doc.getPage(number);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
          canvas.className = "pv-page"; canvas.style.width = `${width}px`;
          canvas.setAttribute("aria-label", `Page ${number} sur ${doc.numPages}`);
          host.current?.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
        }
        if (!cancelled) setState({ kind: "done", total: doc.numPages });
      } catch (error) {
        if (cancelled) return;
        const text = String(error instanceof Error ? error.message : error);
        setState({ kind: "error", text: text === "expired"
          ? "Ce lien n'est plus valable (validité : 15 minutes). Demande-en un nouveau."
          : "Impossible d'afficher le document ici. Essaie d'ouvrir le PDF directement avec le bouton ci-dessous." });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="pv-shell">
      <header className="pv-bar">
        <FileText size={17}/><strong>Document KALYNO</strong>
        <span className="pv-status">
          {state.kind === "loading" && <><Loader2 className="dl-spin" size={14}/> {state.total ? `Page ${state.page} / ${state.total}` : "Chargement…"}</>}
          {state.kind === "done" && `${state.total} page${state.total > 1 ? "s" : ""}`}
        </span>
        {target.ok && <a className="pv-open" href={target.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/> PDF</a>}
      </header>
      {state.kind === "error" && <div className="pv-error"><AlertCircle size={18}/><span>{state.text}</span></div>}
      <div ref={host} className="pv-pages"/>
    </div>
  );
}
