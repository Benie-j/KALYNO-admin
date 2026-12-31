// Pré-rendu : écrit le HTML complet des pages publiques après « vite build ».
import { build, loadEnv } from "vite";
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

// Contenus de la base inscrits dans le HTML. En cas d'échec, les valeurs de repli du code sont utilisées.
const env = loadEnv("production", process.cwd());
const lire = async requete => {
  try {
    const cle = env.VITE_SUPABASE_PUBLISHABLE_KEY;
    const r = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${requete}`, { headers: { apikey: cle }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    console.warn("pré-rendu sans la base :", requete.split("?")[0], e.message);
    return null;
  }
};
const plans = await lire("billing_plans?select=code,name,price_fcfa,duration_days,generations_per_month,text_ai_per_month&is_active=eq.true");
const faq = await lire("faq_items?select=category,question,answer&order=order_index,question");

const gabarit = await readFile("dist/index.html", "utf8");
// Coquille vide pour l'espace, la connexion et l'administration.
await writeFile("dist/app.html", gabarit);

const attr = s => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
for (const [path, [title, description]] of Object.entries(PAGES)) {
  globalThis.window = { location: { pathname: path } };
  const donnees = path === "/aide" ? { __FAQ__: faq } : path === "/fonctionnalites" ? {} : { __PLANS__: plans };
  delete globalThis.__FAQ__;
  delete globalThis.__PLANS__;
  Object.assign(globalThis, donnees);
  const corps = renderToString(createElement(Accueil));
  const meta = (html, cle, valeur) => html.replace(new RegExp(`(<meta (?:name|property)="${cle}" content=")[^"]*"`), (_, debut) => `${debut}${attr(valeur)}"`);
  let html = gabarit.replace(/<title>[^<]*<\/title>/, () => `<title>${attr(title)}</title>`);
  html = meta(meta(meta(html, "description", description), "og:title", title), "og:description", description);
  html = html.replace("</head>", () => `<link rel="canonical" href="${BASE + path}" />\n<meta property="og:url" content="${BASE + path}" />\n</head>`);
  html = html.replace('<div id="root"></div>', () => `<div id="root">${corps}</div>`);
  // Le navigateur repart des mêmes données, sans repasser par un état vide.
  const script = Object.entries(donnees).filter(([, v]) => v).map(([k, v]) => `window.${k}=${JSON.stringify(v).replace(/</g, "\\u003c")};`).join("");
  if (script) html = html.replace("</head>", () => `<script>${script}</script>\n</head>`);
  const dossier = `dist${path === "/" ? "" : path}`;
  await mkdir(dossier, { recursive: true });
  await writeFile(`${dossier}/index.html`, html);
  console.log("pré-rendu", path, html.length);
}
await rm(out, { recursive: true, force: true });
