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
