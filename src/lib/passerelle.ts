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
