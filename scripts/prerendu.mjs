// Pré-rendu : écrit le HTML complet des pages publiques après « vite build ».
import { build } from "vite";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const out = resolve(".prerendu");
// Supabase n'est pas utilisé pendant le rendu : on le remplace par un objet vide.
const sansSupabase = {
  name: "sans-supabase", enforce: "pre",
  resolveId: id => (id.endsWith("lib/supabase") ? "\0supabase" : null),
  load: id => (id === "\0supabase" ? "export const supabase = {};" : null),
};
const ssr = async (entry, nom) => {
  await build({ logLevel: "error", plugins: [sansSupabase], build: { ssr: entry, outDir: `${out}/${nom}`, rollupOptions: { output: { entryFileNames: "m.mjs" } } } });
  return import(pathToFileURL(`${out}/${nom}/m.mjs`).href);
};

const { default: Accueil } = await ssr("src/Accueil.tsx", "accueil");
const { PAGES, BASE } = await ssr("src/seo.ts", "seo");
const { createElement } = await import("react");
const { renderToString } = await import("react-dom/server");

const gabarit = await readFile("dist/index.html", "utf8");
// Coquille vide pour l'espace, la connexion et l'administration.
await writeFile("dist/app.html", gabarit);

const attr = s => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
for (const [path, [title, description]] of Object.entries(PAGES)) {
  globalThis.window = { location: { pathname: path } };
  const corps = renderToString(createElement(Accueil));
  const meta = (html, cle, valeur) => html.replace(new RegExp(`(<meta (?:name|property)="${cle}" content=")[^"]*"`), (_, debut) => `${debut}${attr(valeur)}"`);
  let html = gabarit.replace(/<title>[^<]*<\/title>/, () => `<title>${attr(title)}</title>`);
  html = meta(meta(meta(html, "description", description), "og:title", title), "og:description", description);
  html = html.replace("</head>", () => `<link rel="canonical" href="${BASE + path}" />\n<meta property="og:url" content="${BASE + path}" />\n</head>`);
  html = html.replace('<div id="root"></div>', () => `<div id="root">${corps}</div>`);
  const dossier = `dist${path === "/" ? "" : path}`;
  await mkdir(dossier, { recursive: true });
  await writeFile(`${dossier}/index.html`, html);
  console.log("pré-rendu", path, html.length);
}
await rm(out, { recursive: true, force: true });

// La CSP n'autorise que les scripts intégrés déclarés : la construction échoue si l'un d'eux a changé.
const { createHash } = await import("node:crypto");
const csp = await readFile("vercel.json", "utf8");
for (const page of ["dist/app.html", "dist/index.html", "dist/quiz/index.html"]) {
  for (const [, code] of (await readFile(page, "utf8")).matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    const empreinte = createHash("sha256").update(code).digest("base64");
    if (!csp.includes(`'sha256-${empreinte}'`)) throw new Error(`${page} : ajoute 'sha256-${empreinte}' à la CSP de vercel.json`);
  }
}
