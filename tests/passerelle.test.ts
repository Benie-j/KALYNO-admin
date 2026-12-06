import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PDF_BYTES, PASSERELLE_PREFIX, SIGNED_URL_SECONDS, displayNameFromPath, formatSize, hasPdfSignature, isExpired,
  isPdfName, matchesQuery, originOfPath, passerellePath, remainingLabel, safeFileName, sortByRecent, validatePdfFile
} from "../src/lib/passerelle.ts";

test("l'URL signée est valable exactement 15 minutes", () => {
  assert.equal(SIGNED_URL_SECONDS, 900);
});

test("nom affiché : l'identifiant technique ajouté à l'import est retiré", () => {
  assert.equal(displayNameFromPath("5f2ea531-b0fa-42a2-b3f8-9e50ad313934/ba3cb792-52e2-47de-ae78-9b3820fda510-12_Grammaire_5_me_L3_S3.pdf"), "12_Grammaire_5_me_L3_S3.pdf");
  assert.equal(displayNameFromPath("passerelle/abc/1796572689100-cours.pdf"), "cours.pdf");
  assert.equal(displayNameFromPath("rapport.pdf"), "rapport.pdf");
});

test("seuls les fichiers .pdf sont listés (casse ignorée)", () => {
  assert.equal(isPdfName("Cours.PDF"), true);
  assert.equal(isPdfName("figure.png"), false);
  assert.equal(isPdfName("notes.pdf.txt"), false);
});

test("origine : passerelle, bibliothèque connue ou bucket brut", () => {
  const library = new Set(["u1/doc-a.pdf"]);
  assert.equal(originOfPath(`${PASSERELLE_PREFIX}/u1/1-a.pdf`, library), "passerelle");
  assert.equal(originOfPath("u1/doc-a.pdf", library), "library");
  assert.equal(originOfPath("u1/inconnu.pdf", library), "bucket");
});

test("nom de fichier sûr : accents, espaces et caractères spéciaux neutralisés", () => {
  assert.equal(safeFileName("Leçon n°2 – Thalès (v3).pdf"), "Lecon_n_2_Thales_v3.pdf");
  assert.equal(safeFileName("../../etc/passwd.pdf"), "etc_passwd.pdf");
  assert.equal(safeFileName("   .pdf"), "document.pdf");
  assert.ok(safeFileName("a".repeat(300) + ".pdf").length <= 84);
});

test("chemin d'envoi : toujours sous passerelle/<admin>/ et jamais de traversée de dossier", () => {
  const path = passerellePath("admin-1", "../Mon cours.pdf", 1700000000000);
  assert.equal(path, "passerelle/admin-1/1700000000000-Mon_cours.pdf");
  assert.ok(!path.includes(".."));
});

test("signature PDF : le contenu est vérifié, pas seulement l'extension", () => {
  assert.equal(hasPdfSignature(new TextEncoder().encode("%PDF-1.7\n...")), true);
  assert.equal(hasPdfSignature(new TextEncoder().encode("<html>")), false);
  assert.equal(hasPdfSignature(new Uint8Array([0x25, 0x50])), false);
});

test("validation du fichier local", () => {
  assert.equal(validatePdfFile({ name: "a.pdf", size: 1000 }), null);
  assert.match(validatePdfFile({ name: "a.docx", size: 1000 })!, /PDF/);
  assert.match(validatePdfFile({ name: "a.pdf", size: 0 })!, /vide/);
  assert.match(validatePdfFile({ name: "a.pdf", size: MAX_PDF_BYTES + 1 })!, /50 Mio/);
  assert.equal(validatePdfFile({ name: "a.pdf", size: MAX_PDF_BYTES }), null);
});

test("taille lisible", () => {
  assert.equal(formatSize(null), "—");
  assert.equal(formatSize(512), "512 o");
  assert.equal(formatSize(631202), "616 Ko");
  assert.equal(formatSize(5 * 1024 * 1024), "5.00 Mio");
});

test("compte à rebours et expiration", () => {
  const start = 1_000_000;
  const end = start + SIGNED_URL_SECONDS * 1000;
  assert.equal(remainingLabel(end, start), "15:00");
  assert.equal(remainingLabel(end, start + 61_000), "13:59");
  assert.equal(remainingLabel(end, end), "00:00");
  assert.equal(remainingLabel(end, end + 5000), "00:00");
  assert.equal(isExpired(end, end - 1), false);
  assert.equal(isExpired(end, end), true);
});

test("recherche insensible à la casse et aux accents", () => {
  const entry = { name: "Leçon Thalès.pdf", path: "u1/x-Lecon_Thales.pdf" };
  assert.equal(matchesQuery(entry, "thales"), true);
  assert.equal(matchesQuery(entry, "LEÇON"), true);
  assert.equal(matchesQuery(entry, ""), true);
  assert.equal(matchesQuery(entry, "grammaire"), false);
});

test("tri : plus récents d'abord, dates inconnues en dernier", () => {
  const sorted = sortByRecent([
    { id: "a", createdAt: "2026-11-01T10:00:00Z" }, { id: "b", createdAt: null }, { id: "c", createdAt: "2026-12-02T08:40:00Z" }
  ]);
  assert.deepEqual(sorted.map(x => x.id), ["c", "a", "b"]);
});

import { buildViewerLink, parseViewerHash, signedUrlExpiry } from "../src/lib/passerelle.ts";

const SUPABASE = "https://projet.supabase.co";
// Jeton de test : en-tête.charge.signature, charge = {"exp": 1796000000}
const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: 1796000000 })).toString("base64url")}.sig`;
const signed = `${SUPABASE}/storage/v1/object/sign/kalyno-documents/passerelle/u/1-cours.pdf?token=${token}`;

test("lien d'affichage : l'URL signée voyage dans le fragment et se relit à l'identique", () => {
  const link = buildViewerLink("https://admin.example.org/", signed);
  assert.ok(link.startsWith("https://admin.example.org/#pdf="));
  const hash = link.slice(link.indexOf("#"));
  const parsed = parseViewerHash(hash, SUPABASE);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.ok && parsed.url, signed);
});

test("date d'expiration lue dans le jeton de l'URL signée", () => {
  assert.equal(signedUrlExpiry(signed), 1796000000 * 1000);
  assert.equal(signedUrlExpiry(`${SUPABASE}/x`), null);
  assert.equal(signedUrlExpiry("pas une url"), null);
});

test("la page d'affichage refuse tout ce qui n'est pas une URL signée de ce projet pour le bucket", () => {
  const refus = (url: string) => parseViewerHash(`#pdf=${encodeURIComponent(url)}`, SUPABASE).ok === false;
  assert.ok(refus("https://autre-site.example/fichier.pdf"));
  assert.ok(refus(`${SUPABASE}/storage/v1/object/public/kalyno-documents/a.pdf`));
  assert.ok(refus(`${SUPABASE}/storage/v1/object/sign/autre-bucket/a.pdf?token=${token}`));
  assert.ok(refus(`${SUPABASE}/storage/v1/object/sign/kalyno-documents/a.pdf`));
  assert.ok(refus(`http://projet.supabase.co/storage/v1/object/sign/kalyno-documents/a.pdf?token=${token}`));
  assert.ok(refus("https://projet.supabase.co.pirate.example/storage/v1/object/sign/kalyno-documents/a.pdf?token=x"));
  assert.equal(parseViewerHash("#autre=1", SUPABASE).ok, false);
  assert.equal(parseViewerHash("#pdf=%E0%A4%A", SUPABASE).ok, false);
  assert.equal(parseViewerHash(`#pdf=${encodeURIComponent(signed)}`, "").ok, false);
});

import { MAX_EXPORT_PAGES, PNG_MAX_SIDE, isDeletablePagePath, pageFileName, pagesFolder, pngScale } from "../src/lib/passerelle.ts";

test("lien d'affichage d'une seule page : le numéro de page est relu, les valeurs invalides sont ignorées", () => {
  const link = buildViewerLink("https://admin.example.org", signed, 3);
  assert.ok(link.endsWith("&page=3"));
  const parsed = parseViewerHash(link.slice(link.indexOf("#")), SUPABASE);
  assert.equal(parsed.ok && parsed.page, 3);
  assert.equal(parsed.ok && parsed.url, signed);
  const all = parseViewerHash(buildViewerLink("https://admin.example.org", signed).replace(/^[^#]*/, ""), SUPABASE);
  assert.equal(all.ok && all.page, null);
  for (const bad of ["0", "-2", "abc", "1e3", "12345", "3.5", ""]) {
    const r = parseViewerHash(`#pdf=${encodeURIComponent(signed)}&page=${bad}`, SUPABASE);
    assert.equal(r.ok && r.page, null, `page=${bad}`);
  }
});

test("échelle PNG : grand côté ramené à 1568 px, jamais plus de 3×", () => {
  const a4 = pngScale(595, 842);
  assert.ok(Math.round(842 * a4) <= PNG_MAX_SIDE && Math.round(842 * a4) >= PNG_MAX_SIDE - 1);
  assert.equal(pngScale(100, 100), 3);
  assert.equal(pngScale(0, 0), 1);
  assert.ok(pngScale(5000, 3000) < 1);
});

test("fichiers de pages : noms triables et dossier d'export sous passerelle/pages", () => {
  assert.equal(pageFileName(1), "page-001.png");
  assert.equal(pageFileName(42), "page-042.png");
  assert.equal(pageFileName(0), "page-001.png");
  const folder = pagesFolder("admin-1", "Leçon Thalès.pdf", 1700000000000);
  assert.equal(folder, "passerelle/pages/admin-1/1700000000000-Lecon_Thales");
  assert.equal(MAX_EXPORT_PAGES, 60);
});

test("suppression : seuls les PNG du dossier d'export de passerelle sont supprimables", () => {
  assert.equal(isDeletablePagePath("passerelle/pages/a/1-x/page-001.png"), true);
  assert.equal(isDeletablePagePath("passerelle/a/1-cours.pdf"), false);
  assert.equal(isDeletablePagePath("5f2ea531-b0fa/doc.pdf"), false);
  assert.equal(isDeletablePagePath("figures/doc/p1.png"), false);
  assert.equal(isDeletablePagePath("passerelle/pages/../../figures/x.png"), false);
  assert.equal(isDeletablePagePath("passerelle/pages/a/1-x/notes.txt"), false);
});
