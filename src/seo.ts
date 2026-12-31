// Référencement : titre, description et indexation selon l'adresse.
export const BASE = "https://www.kalyno.site";

export const PAGES: Record<string, [string, string]> = {
  "/": ["KALYNO : révise BEPC, BAC et concours en Côte d'Ivoire", "Cours, exercices et répétition espacée pour réviser le BEPC (3e), le BAC (A1, A2, C, D) et le concours CAFOP en Côte d'Ivoire."],
  "/fonctionnalites": ["Cours en ligne, exercices corrigés et QCM | KALYNO", "Cours en ligne, exercices corrigés, QCM et répétition espacée pour préparer examens et concours en Côte d'Ivoire."],
  "/tarifs": ["Tarifs et formules | KALYNO", "Découvre les formules KALYNO pour préparer le BEPC, le BAC et le concours CAFOP en Côte d'Ivoire."],
  "/aide": ["Aide et questions fréquentes | KALYNO", "Compte, abonnement, paiement : les réponses aux questions sur KALYNO."],
};

function tag(selector: string, create: () => HTMLElement) {
  return document.head.querySelector<HTMLElement>(selector) ?? document.head.appendChild(create());
}

function meta(attr: "name" | "property", key: string, content: string) {
  tag(`meta[${attr}="${key}"]`, () => {
    const m = document.createElement("meta");
    m.setAttribute(attr, key);
    return m;
  }).setAttribute("content", content);
}

export function applySeo() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const page = PAGES[path];
  meta("name", "robots", page ? "index,follow" : "noindex,nofollow");
  if (!page) return;
  const [title, description] = page;
  const url = BASE + path;
  document.title = title;
  meta("name", "description", description);
  meta("property", "og:title", title);
  meta("property", "og:description", description);
  meta("property", "og:url", url);
  tag('link[rel="canonical"]', () => {
    const l = document.createElement("link");
    l.rel = "canonical";
    return l;
  }).setAttribute("href", url);
}
