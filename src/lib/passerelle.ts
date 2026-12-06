/**
 * Rubrique « Passerelle » : fonctions pures (aucun import), testées avec `npm test` sans navigateur.
 * Le bucket « kalyno-documents » reste privé : le seul accès fourni est une URL signée temporaire.
 */

export const PASSERELLE_BUCKET = "kalyno-documents";
/** Dossier réservé aux PDF envoyés depuis l'appareil de l'administrateur (le reste du bucket n'est jamais modifié). */
export const PASSERELLE_PREFIX = "passerelle";
/** Validité de l'URL signée : 15 minutes. */
export const SIGNED_URL_SECONDS = 15 * 60;
/** Limite du bucket (52 428 800 octets). */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

export type PdfEntry = {
  path: string;
  /** Nom affiché : nom d'origine de la bibliothèque si connu, sinon nom du fichier sans identifiant technique. */
  name: string;
  size: number | null;
  createdAt: string | null;
  origin: "library" | "passerelle" | "bucket";
};

const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i;
const TIMESTAMP_PREFIX = /^\d{10,14}-/;

/** Retire l'identifiant technique ajouté devant le nom lors de l'import (`<uuid>-nom.pdf` ou `<horodatage>-nom.pdf`). */
export function displayNameFromPath(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(UUID_PREFIX, "").replace(TIMESTAMP_PREFIX, "") || base;
}

export function isPdfName(name: string): boolean {
  return name.trim().toLowerCase().endsWith(".pdf");
}

/** Origine du fichier d'après son dossier : on ne mélange jamais les PDF de la passerelle et ceux de la bibliothèque. */
export function originOfPath(path: string, knownLibraryPaths: ReadonlySet<string>): PdfEntry["origin"] {
  if (path.startsWith(`${PASSERELLE_PREFIX}/`)) return "passerelle";
  return knownLibraryPaths.has(path) ? "library" : "bucket";
}

/** Nom de fichier sûr pour un chemin Storage : sans accents, sans espaces ni caractères spéciaux, extension .pdf conservée. */
export function safeFileName(name: string): string {
  const stem = name.replace(/\.pdf$/i, "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80);
  return `${stem || "document"}.pdf`;
}

export function passerellePath(adminId: string, fileName: string, nowMs: number): string {
  return `${PASSERELLE_PREFIX}/${adminId}/${nowMs}-${safeFileName(fileName)}`;
}

/** Un PDF commence par « %PDF- » : on vérifie le contenu, pas seulement l'extension. */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const sig = [0x25, 0x50, 0x44, 0x46, 0x2d];
  return bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
}

export function validatePdfFile(file: { name: string; size: number }): string | null {
  if (!isPdfName(file.name)) return "Seuls les fichiers PDF sont acceptés.";
  if (file.size <= 0) return "Le fichier est vide.";
  if (file.size > MAX_PDF_BYTES) return "Le fichier dépasse la limite de 50 Mio du bucket.";
  return null;
}

export function formatSize(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value < 1024) return `${value} o`;
  return value < 1024 * 1024 ? `${(value / 1024).toFixed(0)} Ko` : `${(value / 1024 / 1024).toFixed(2)} Mio`;
}

/** Temps restant « mm:ss » ; 0 quand l'URL a expiré. */
export function remainingLabel(expiresAtMs: number, nowMs: number): string {
  const left = Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
  return `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
}

export function isExpired(expiresAtMs: number, nowMs: number): boolean {
  return nowMs >= expiresAtMs;
}

/** Recherche insensible à la casse et aux accents dans le nom et le chemin. */
export function matchesQuery(entry: Pick<PdfEntry, "name" | "path">, query: string): boolean {
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = fold(query.trim());
  return !q || fold(entry.name).includes(q) || fold(entry.path).includes(q);
}

/** Tri : les plus récents d'abord ; les dates inconnues en dernier. */
export function sortByRecent<T extends { createdAt: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0));
}

// ---------------------------------------------------------------------------------------------
// Lien d'affichage : une page de l'admin affiche le PDF dans le navigateur (utile sur Android, où le
// navigateur télécharge un PDF au lieu de l'afficher). L'URL signée voyage dans le fragment (#pdf=…) :
// il n'est envoyé à aucun serveur et n'apparaît pas dans l'en-tête Referer.
// ---------------------------------------------------------------------------------------------

export const VIEWER_HASH_KEY = "pdf";
const SIGNED_PATH_PREFIX = `/storage/v1/object/sign/${PASSERELLE_BUCKET}/`;

export function buildViewerLink(appOrigin: string, signedUrl: string, page?: number): string {
  const pageParam = page && page > 0 ? `&page=${Math.floor(page)}` : "";
  return `${appOrigin.replace(/\/+$/, "")}/#${VIEWER_HASH_KEY}=${encodeURIComponent(signedUrl)}${pageParam}`;
}

export type ViewerTarget = { ok: true; url: string; expiresAtMs: number | null; page: number | null } | { ok: false; reason: string };

/** Date d'expiration lue dans le jeton de l'URL signée (lecture seule, la signature n'est pas vérifiée ici). */
export function signedUrlExpiry(signedUrl: string): number | null {
  try {
    const token = new URL(signedUrl).searchParams.get("token");
    const payload = token?.split(".")[1];
    if (!payload) return null;
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const exp = Number((JSON.parse(json) as { exp?: unknown }).exp);
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Lit le fragment `#pdf=<url signée>`. La page n'accepte QUE une URL signée de ce projet pour le bucket « kalyno-documents » :
 * elle ne peut pas servir à afficher un fichier quelconque sous le domaine de l'admin.
 */
export function parseViewerHash(hash: string, supabaseUrl: string): ViewerTarget {
  if (!hash.startsWith(`#${VIEWER_HASH_KEY}=`)) return { ok: false, reason: "Aucun lien de document." };
  let params: URLSearchParams;
  let target: URL;
  try {
    params = new URLSearchParams(hash.slice(1));
    target = new URL(params.get(VIEWER_HASH_KEY) ?? "");
  } catch {
    return { ok: false, reason: "Lien de document illisible." };
  }
  let allowed: URL;
  try { allowed = new URL(supabaseUrl); } catch { return { ok: false, reason: "Configuration Supabase absente." }; }
  if (target.protocol !== "https:" || target.origin !== allowed.origin || !target.pathname.startsWith(SIGNED_PATH_PREFIX) || !target.searchParams.get("token")) {
    return { ok: false, reason: "Ce lien ne correspond pas à un document de la passerelle." };
  }
  const rawPage = params.get("page");
  const page = rawPage !== null && /^[1-9]\d{0,3}$/.test(rawPage) ? Number(rawPage) : null;
  return { ok: true, url: target.toString(), expiresAtMs: signedUrlExpiry(target.toString()), page };
}

// ---------------------------------------------------------------------------------------------
// Pages en images PNG
// ---------------------------------------------------------------------------------------------

/** Grand côté maximal d'une page exportée : lisible à l'écran et accepté tel quel par les outils d'analyse d'image. */
export const PNG_MAX_SIDE = 1568;
export const MAX_EXPORT_PAGES = 60;
export const PAGES_FOLDER = `${PASSERELLE_PREFIX}/pages`;

/** Échelle pdf.js (page à 72 dpi = 1) donnant au grand côté PNG_MAX_SIDE, sans agrandir au-delà de 3×. */
export function pngScale(widthPts: number, heightPts: number): number {
  const longest = Math.max(widthPts, heightPts);
  return longest > 0 ? Math.min(3, PNG_MAX_SIDE / longest) : 1;
}

export function pageFileName(pageNumber: number): string {
  return `page-${String(Math.max(1, Math.floor(pageNumber))).padStart(3, "0")}.png`;
}

/** Dossier d'export des pages d'un document : passerelle/pages/<admin>/<horodatage>-<nom>/ */
export function pagesFolder(adminId: string, documentName: string, nowMs: number): string {
  return `${PAGES_FOLDER}/${adminId}/${nowMs}-${safeFileName(documentName).replace(/\.pdf$/i, "")}`;
}

/** Garde-fou avant suppression : seuls les PNG du dossier d'export de passerelle peuvent être supprimés d'ici. */
export function isDeletablePagePath(path: string): boolean {
  return path.startsWith(`${PAGES_FOLDER}/`) && path.endsWith(".png") && !path.includes("..");
}
