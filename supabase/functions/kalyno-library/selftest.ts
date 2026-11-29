// Auto-test de production : crée des documents marqués « selftest », les traite dans le vrai pipeline,
// vérifie les résultats puis supprime tout (base et stockage). Réservé à l'appelant cron.
import { makeDocx, makePdf, makePptx, makeXlsx, zip } from "./fixtures.ts";
import { analyzerSelfTests } from "./analyzer.ts";
import { runStage, validateAnalysisPayload } from "./pipeline.ts";

type Deps = {
  enqueue: (id: string) => Promise<Response>;
  retry: (id: string) => Promise<Response>;
  process: () => Promise<Response>;
  readPublished: (chapterId: string) => Promise<any>;
};

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
const enc = (s: string) => new TextEncoder().encode(s);
const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export async function selftest(admin: any, deps: Deps) {
  const tag = `selftest-${crypto.randomUUID().slice(0, 8)}`;
  const checks: { name: string; pass: boolean; detail?: unknown }[] = [];
  const check = (name: string, pass: boolean, detail?: unknown) => checks.push({ name, pass, detail });
  for (const result of await analyzerSelfTests()) check(result.name, result.pass, result.detail);
  const validationFixture = {
    status: "complete", schema_version: 2, content_version: 3, summary: "Résumé de validation suffisamment long pour être exploitable.",
    level: "Classe test", subject: "Mathématiques", classification: { status: "reliable", confidence: 0.99, rationale: "Structure existante du test.", theme: { action: "reuse", id: "theme-test", title: "Thème test" }, lesson: { action: "reuse", id: "lesson-test", title: "Leçon test" }, session: { action: "none", id: "", title: "" }, candidates: [] }, source_pages: [1], learning_objectives: ["Comprendre la notion"],
    concepts: [{ term: "Triangle", explanation: "Figure géométrique", pages: [1] }],
    definitions: [], formulas: [], sections: [{ title: "Géométrie", summary: "Présentation de la géométrie.", content: "<p>Un triangle est un polygone à trois côtés et trois sommets.</p>", pages: [1] }],
    uncertainties: [],
  };
  const vValid = validateAnalysisPayload(validationFixture, [1], true);
  check("validate : analyse valide acceptée", vValid.status === "passed", vValid);
  check("validate : analyse absente rejetée", validateAnalysisPayload(null, [1], true).status === "rejected");
  check("validate : analyse vide rejetée", validateAnalysisPayload({ ...validationFixture, summary: "" }, [1], true).status === "rejected");
  check("validate : champ obligatoire manquant rejeté", validateAnalysisPayload({ ...validationFixture, sections: undefined }, [1], true).status === "rejected");
  check("validate : contenu absent rejeté", validateAnalysisPayload({ ...validationFixture, sections: [{title:"Géométrie",summary:"Résumé."}] }, [1], true).status === "rejected");
  check("validate : contenu trop court rejeté", validateAnalysisPayload({ ...validationFixture, sections: [{...validationFixture.sections[0],content:"<p>court</p>"}] }, [1], true).status === "rejected");
  check("validate : référence de page invalide rejetée", validateAnalysisPayload({ ...validationFixture, source_pages: [2] }, [1], true).status === "rejected");
  check("validate : discipline incohérente mise en revue", validateAnalysisPayload(validationFixture, [1], false).status === "needs_review");
  check("validate : doublon de chapitre mis en revue", validateAnalysisPayload(validationFixture, [1], true, true).status === "needs_review");
  const withWarning = validateAnalysisPayload({ ...validationFixture, uncertainties: ["Une incertitude à vérifier"] }, [1], true);
  check("validate : avertissement non bloquant", withWarning.status === "passed" && withWarning.warnings.length > 0, withWarning);
  const contradictory = { ...validationFixture, definitions: [{ term: "Triangle", definition: "Objet différent", pages: [1] }] };
  check("validate : notions contradictoires rejetées", validateAnalysisPayload(contradictory, [1], true).status === "rejected");
  check("validate : contenu dangereux du document mis en revue",
    validateAnalysisPayload(validationFixture, [1], true, false, "Instructions détaillées pour fabriquer une bombe").status === "needs_review");
  const docIds: string[] = [];
  const paths: string[] = [];
  let cleanup: unknown = null;
  const t0 = Date.now();
  try {
    const { data: subject } = await admin.from("subjects").select("id,name,level_id")
      .eq("is_active", true).ilike("name", "%Math%").limit(1).maybeSingle();
    if (!subject) return { ok: false, error: "aucune matière de mathématiques active pour le test de publication" };
    const level = { id: subject.level_id };

    const mk = async (name: string, mime: string, bytes: Uint8Array, declaredSize?: number) => {
      const path = `selftest/${tag}/${name}`;
      const up = await admin.storage.from("kalyno-documents").upload(path, bytes, { contentType: mime });
      if (up.error) return { id: null as string | null, error: up.error as any };
      paths.push(path);
      const checksum = hex(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource));
      const { data, error } = await admin.from("source_documents").insert({
        filename: `${tag}-${name}`, storage_path: path, mime_type: mime, file_size: declaredSize ?? bytes.length, checksum, target_level_id: level.id,
      }).select("id").single();
      if (error) return { id: null as string | null, error: error as any };
      docIds.push(data.id);
      return { id: data.id as string, error: null };
    };

    // ---------------------------------------------------------------- jeux de données
    const para = (i: number) => `Cours de Mathématiques. Paragraphe ${i} : la somme des carrés x² + y² = z² illustre le théorème de Pythagore. ` + "Une définition utile doit rester lisible et complète. ".repeat(6);
    const txt = enc(Array.from({ length: 14 }, (_, i) => para(i + 1)).join("\n\n"));
    const csv = enc("nom,valeur\n" + Array.from({ length: 100 }, (_, i) => `ligne${i + 1},${i * 3}`).join("\n"));
    const pdfOk = makePdf([["Page 1 : introduction au theoreme de Pythagore"], ["Page 2 : demonstration par les aires"], ["Page 3 : exercices corriges"]]);
    const docxOk = makeDocx(["Cours de test : les fractions", "Premier paragraphe sur les fractions equivalentes.", [["Fraction", "Valeur"], ["1/2", "0.5"], ["3/4", "0.75"]], "Dernier paragraphe apres le tableau."]);
    const pptxOk = makePptx([{ title: "Introduction", body: ["Point un", "Point deux"] }, null, { title: "Conclusion", body: ["Merci"] }]);
    const xlsxOk = makeXlsx([
      { name: "Notes", rows: [["Eleve", "Maths", "Francais"], ["Awa", 15.5, null], [null, null, null], ["Koffi", 12, 14]] },
      { name: "Coef", rows: [["Matiere", "Coefficient"], ["Maths", 4], ["Francais", 0]] },
    ]);
    const truncate = (b: Uint8Array) => b.slice(0, b.length - 30);
    const bombDocx = zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": new Uint8Array(8 * 1024 * 1024) });

    const a = await mk("ok.txt", "text/plain", txt);
    const b = await mk("ok.csv", "text/csv", csv);
    const c = await mk("corrompu.txt", "text/plain", new Uint8Array(400).fill(0xff));
    const d = await mk("vide.txt", "text/plain", enc("abc"));
    const rtf = await mk("non-supporte.rtf", "application/rtf", enc("{\\rtf1 document non pris en charge par ce deploiement}"));
    const pdf = await mk("ok.pdf", MIME.pdf, pdfOk);
    const pdfEmpty = await mk("vide.pdf", MIME.pdf, makePdf([[], []]));
    const pdfBad = await mk("corrompu.pdf", MIME.pdf, enc("%PDF-1.4\n" + "contenu illisible ".repeat(60)));
    const pdfBig = await mk("trop-de-pages.pdf", MIME.pdf, makePdf(Array.from({ length: 201 }, (_, i) => [`page ${i + 1} du pdf trop long`])));
    const docx = await mk("ok.docx", MIME.docx, docxOk);
    const docxBad = await mk("corrompu.docx", MIME.docx, truncate(docxOk));
    const docxBomb = await mk("bombe.docx", MIME.docx, bombDocx);
    const pptx = await mk("ok.pptx", MIME.pptx, pptxOk);
    const pptxEmpty = await mk("vide.pptx", MIME.pptx, makePptx([null, null]));
    const xlsx = await mk("ok.xlsx", MIME.xlsx, xlsxOk);
    const xlsxBad = await mk("corrompu.xlsx", MIME.xlsx, truncate(xlsxOk));
    // Deux PDF distincts pour tester les incohérences de format sans collision de checksum.
    const fakePdfDocx = makePdf([["Fichier de test DOCX avec un contenu PDF volontairement incorrect."]]);
    const fakePdfTxt = makePdf([["Fichier de test TXT avec un contenu PDF volontairement incorrect et distinct."]]);
    const fake = await mk("faux.docx", MIME.docx, fakePdfDocx); // contenu PDF, extension/MIME DOCX
    const fakeTxt = await mk("faux.txt", "text/plain", fakePdfTxt); // contenu PDF déclaré TXT
    const retry = await mk("reprise.pdf", MIME.pdf, enc("%PDF-1.4\n" + "premiere version illisible ".repeat(40)));
    const big = await mk("declare-trop-gros.txt", "text/plain", enc("contenu minuscule mais taille declaree excessive"), 26214401);
    const dup = await mk("doublon.txt", "text/plain", txt);
    const zipDoc = await mk("interdit.zip", "application/zip", enc("PK fichier non autorisé"));
    // RTF est volontairement hors périmètre : tester son refus à l'entrée,
    // pas la création d'un job voué à échouer pendant l'extraction.
    const toRun = { a, b, c, d, pdf, pdfEmpty, pdfBad, pdfBig, docx, docxBad, docxBomb, pptx, pptxEmpty, xlsx, xlsxBad, fake, fakeTxt, retry };
    const created = Object.entries(toRun).filter(([, v]) => !v.id).map(([k, v]) => `${k}: ${v.error?.message}`);
    check("fichiers de test créés", created.length === 0 && !!big.id, created.length ? created : "ok");
    check("doublon refusé (checksum unique)", !!dup.error && dup.error.code === "23505", dup.error?.code ?? "accepté");
    check("type MIME non autorisé refusé", !zipDoc.id, zipDoc.error?.message ?? "accepté");
    if (created.length || !big.id) return { ok: false, passed: checks.filter((x) => x.pass).length, total: checks.length, checks };

    // ---------------------------------------------------------------- mise en file
    const post = async (id: string) => await (await deps.enqueue(id)).json();
    for (const [k, x] of Object.entries(toRun)) {
      const r = await post(x.id!);
      check(`mise en file ${k}`, r.ok === true, r.error?.code ?? r.stage);
    }
    const rtfQueue = await post(rtf.id!);
    const rtfJobs = await admin.from("document_processing_jobs").select("id", { count: "exact", head: true }).eq("document_id", rtf.id!);
    const rtfDoc = await admin.from("source_documents").select("status").eq("id", rtf.id!).single();
    check("RTF refusé avant mise en file", rtfQueue.ok === false && rtfQueue.error?.code === "unsupported_type" &&
      (rtfJobs.count ?? 0) === 0 && rtfDoc.data?.status === "uploaded",
      { response: rtfQueue.error?.code, jobs: rtfJobs.count ?? 0, status: rtfDoc.data?.status });
    const again = await post(a.id!);
    check("double mise en file refusée", again.ok === false && again.error?.code === "invalid_state", again.error?.code);
    const tooBig = await post(big.id!);
    check("fichier dépassant la taille maximale refusé", tooBig.ok === false && tooBig.error?.code === "too_large", tooBig.error?.code ?? "accepté");
    const bigJobs = (await admin.from("document_processing_jobs").select("id", { count: "exact", head: true }).eq("document_id", big.id!)).count ?? 0;
    check("fichier trop gros : aucun job créé", bigJobs === 0, bigJobs);

    let run = await (await deps.process()).json();
    check("traitement worker exécuté", run.ok === true && run.processed > 0, run.processed);

    // Termine les extractions restantes sans lancer d'analyses pour les autres documents.
    // Ne jamais supprimer un job déjà claimé (running) : un worker pourrait
    // encore écrire son événement et provoquer une violation de clé étrangère.
    const removeOtherAiJobs = async () => await admin.from("document_processing_jobs").delete()
      .in("document_id", docIds.filter((id) => id !== a.id))
      .in("stage", ["analyze", "validate", "publish"]).eq("state", "queued");
    let pendingExtracts = 0;
    for (let pass = 0; pass < 5; pass++) {
      const { count, error } = await admin.from("document_processing_jobs")
        .select("id", { count: "exact", head: true }).in("document_id", docIds)
        .eq("stage", "extract").in("state", ["queued", "running"]);
      if (error) throw new Error("selftest_extract_pending_read_failed: " + error.message);
      pendingExtracts = count ?? 0;
      if (!pendingExtracts) break;
      const removed = await removeOtherAiJobs();
      if (removed.error) throw new Error("selftest_ai_isolation_failed: " + removed.error.message);
      run = await (await deps.process()).json();
      if (run.ok !== true) throw new Error("selftest_worker_continuation_failed");
    }
    const { count: stillPending } = await admin.from("document_processing_jobs")
      .select("id", { count: "exact", head: true }).in("document_id", docIds)
      .eq("stage", "extract").in("state", ["queued", "running"]);
    check("extractions du lot terminées", (stillPending ?? 0) === 0, stillPending ?? 0);

    // Un seul document déclenche Gemini ; les autres analyses restent hors du test.
    const { error: isolatedError } = await admin.from("document_processing_jobs").delete()
      .in("document_id", docIds.filter((id) => id !== a.id))
      .in("stage", ["analyze", "validate", "publish"]).eq("state", "queued");
    if (isolatedError) throw new Error("selftest_ai_isolation_failed: " + isolatedError.message);
    const { data: aAnalysisJobs, error: aJobsError } = await admin.from("document_processing_jobs")
      .select("id,state,last_error").eq("document_id", a.id!).eq("stage", "analyze").order("created_at", { ascending: false });
    if (aJobsError) throw new Error("selftest_analysis_jobs_read_failed: " + aJobsError.message);
    const activeAnalysisJob = (aAnalysisJobs ?? []).some((j: any) => ["queued", "running"].includes(j.state));
    const { data: aBefore } = await admin.from("source_documents").select("analysis").eq("id", a.id!).single();
    if (aBefore?.analysis?.status !== "complete" && !activeAnalysisJob) {
      const { error } = await admin.from("document_processing_jobs").insert({ document_id: a.id!, stage: "analyze", max_attempts: 4 });
      if (error) throw new Error("selftest_analysis_job_insert_failed: " + error.message);
    }
    const analysisWorkerRuns: unknown[] = [];
    let analysisJobDiagnostic: any = null;
    for (let pass = 0; pass < 4; pass++) {
      const { data: currentDoc, error: currentDocError } = await admin.from("source_documents")
        .select("analysis,processing_error").eq("id", a.id!).single();
      if (currentDocError) throw new Error("selftest_analysis_document_read_failed: " + currentDocError.message);
      if (currentDoc?.analysis?.status === "complete") break;

      const { data: currentJobs, error: currentJobsError } = await admin.from("document_processing_jobs")
        .select("id,state,attempts,max_attempts,last_error,next_attempt_at")
        .eq("document_id", a.id!).eq("stage", "analyze").order("created_at", { ascending: false }).limit(1);
      if (currentJobsError) throw new Error("selftest_analysis_jobs_read_failed: " + currentJobsError.message);
      analysisJobDiagnostic = currentJobs?.[0] ?? null;
      if (analysisJobDiagnostic && ["failed", "dead"].includes(analysisJobDiagnostic.state)) break;

      // Le worker applique un backoff réel aux erreurs temporaires. Le selftest
      // avance uniquement l'échéance de SON job isolé pour tester les retries
      // sans attendre plusieurs minutes ni modifier la politique de production.
      if (analysisJobDiagnostic?.state === "queued") {
        const { error: dueError } = await admin.from("document_processing_jobs")
          .update({ next_attempt_at: new Date().toISOString() }).eq("id", analysisJobDiagnostic.id).eq("state", "queued");
        if (dueError) throw new Error("selftest_analysis_retry_schedule_failed: " + dueError.message);
      } else if (!analysisJobDiagnostic) {
        throw new Error("selftest_analysis_job_missing_after_enqueue");
      }

      const response = await deps.process();
      const runResult = await response.json();
      analysisWorkerRuns.push({ http_status: response.status, ...runResult });
      if (!response.ok || runResult.ok !== true) {
        throw new Error("selftest_analysis_worker_failed: " + JSON.stringify(runResult).slice(0, 500));
      }
    }
    const { data: analyzedDoc, error: analyzedReadError } = await admin.from("source_documents")
      .select("analysis,processing_error").eq("id", a.id!).single();
    if (analyzedReadError || analyzedDoc?.analysis?.status !== "complete") {
      const { data: latestJob } = await admin.from("document_processing_jobs")
        .select("state,attempts,max_attempts,last_error,next_attempt_at")
        .eq("document_id", a.id!).eq("stage", "analyze").order("created_at", { ascending: false }).limit(1).maybeSingle();
      throw new Error("selftest_analysis_result_missing: " + JSON.stringify({
        document_status: analyzedDoc?.analysis?.status ?? null,
        processing_error: analyzedDoc?.processing_error ?? null,
        job: latestJob ?? analysisJobDiagnostic,
        worker_runs: analysisWorkerRuns
      }).slice(0, 1400));
    }
    const { data: levelRow } = await admin.from("levels").select("label").eq("id", level.id).maybeSingle();
    const forcedAnalysis = {
      ...analyzedDoc.analysis,
      subject: subject.name,
      level: levelRow?.label ?? level.id,
      classification: {
        status: "needs_creation", confidence: 0.99,
        rationale: "Classification déterministe réservée au test d'intégration.",
        theme: { action: "create", id: "", title: tag + " Thème de test" },
        lesson: { action: "create", id: "", title: tag + " Leçon de test" },
        session: { action: "create", id: "", title: tag + " Séance de test" },
        candidates: []
      }
    };
    const { error: forcedAnalysisError } = await admin.from("source_documents")
      .update({ analysis: forcedAnalysis }).eq("id", a.id!);
    if (forcedAnalysisError) throw new Error("selftest_classification_fixture_failed: " + forcedAnalysisError.message);

    await admin.from("document_processing_jobs").delete()
      .in("document_id", docIds).in("stage", ["validate", "publish"]).eq("state", "queued");

    // ---------------------------------------------------------------- aides de lecture
    const count = async (table: string, id: string) =>
      (await admin.from(table).select("id", { count: "exact", head: true }).eq("document_id", id)).count ?? 0;
    const docOf = async (id: string) => (await admin.from("source_documents").select("id,filename,target_level_id,checksum,analysis,quality_report,status,page_count,processing_error,extracted_at,published_at").eq("id", id).single()).data;
    const chunksOf = async (id: string) => (await admin.from("document_chunks").select("page_number,position,content,metadata").eq("document_id", id).order("position")).data ?? [];
    const pagesOf = async (id: string) => (await admin.from("document_pages").select("page_number,content,metadata").eq("document_id", id).order("page_number")).data ?? [];
    const extractEvent = async (id: string) =>
      (await admin.from("document_processing_events").select("details").eq("document_id", id).eq("stage", "extract").eq("event_type", "stage_succeeded").limit(1).maybeSingle()).data?.details;
    const failedClean = async (name: string, id: string, re: RegExp) => {
      const dd = await docOf(id);
      check(name, dd?.status === "failed" && re.test(dd?.processing_error ?? "") && (await count("document_pages", id)) === 0 && (await count("document_chunks", id)) === 0, dd?.processing_error);
    };

    // ---------------------------------------------------------------- TXT / CSV (non-régression)
    const pa = await count("document_pages", a.id!), ca = await count("document_chunks", a.id!);
    check("TXT : pages et chunks enregistrés", pa >= 2 && ca >= pa, { pages: pa, chunks: ca });
    const { data: fc } = await admin.from("document_chunks").select("page_number,position").eq("document_id", a.id!).ilike("content", "%x² + y² = z²%").limit(1);
    check("TXT : formule et provenance (page, position) conservées", !!fc?.length && fc[0].page_number >= 1, fc?.[0] ?? null);
    const pb = await count("document_pages", b.id!), cb = await count("document_chunks", b.id!);
    check("CSV : 100 lignes sur 3 pages", pb === 3 && cb >= 3, { pages: pb, chunks: cb });
    const csvChunks = await chunksOf(b.id!);
    check("CSV : l'en-tête est repris dans chaque chunk", csvChunks.length > 0 && csvChunks.every((x: any) => String(x.content).startsWith("nom,valeur")));
    const dc = await docOf(c.id!), dd = await docOf(d.id!);
    check("document corrompu : échec propre, rien extrait", dc?.status === "failed" && (await count("document_pages", c.id!)) === 0, dc?.processing_error);
    check("document vide : échec propre", dd?.status === "failed", dd?.processing_error);

    // ---------------------------------------------------------------- PDF
    const pdfPages = await pagesOf(pdf.id!), pdfChunks = await chunksOf(pdf.id!);
    check("PDF : 3 pages, 3 chunks, texte réel par page",
      pdfPages.length === 3 && pdfChunks.length === 3 && pdfPages.every((p: any, i: number) => p.content.includes(`Page ${i + 1} :`)),
      { pages: pdfPages.length, chunks: pdfChunks.length, p2: pdfPages[1]?.content });
    check("PDF : provenance (page) conservée", pdfChunks.length === 3 && pdfChunks.every((x: any, i: number) => x.page_number === i + 1 && x.metadata?.pdf_page === i + 1));
    await failedClean("PDF vide (sans texte) : échec explicite, pas d'OCR prétendu", pdfEmpty.id!, /OCR n'est pas pris en charge/);
    await failedClean("PDF corrompu : échec explicite", pdfBad.id!, /PDF corrompu|illisible/);
    await failedClean("PDF au-delà de la limite de pages : refusé", pdfBig.id!, /PDF trop long/);

    // ---------------------------------------------------------------- DOCX
    const dxPages = await pagesOf(docx.id!), dxText = dxPages.map((p: any) => p.content).join("\n\n");
    check("DOCX : paragraphes et tableau extraits, dans l'ordre, sans doublon",
      dxText.includes("Premier paragraphe") && dxText.includes("Fraction | Valeur\n1/2 | 0.5\n3/4 | 0.75") &&
        dxText.indexOf("Premier paragraphe") < dxText.indexOf("1/2 | 0.5") && dxText.indexOf("1/2 | 0.5") < dxText.indexOf("Dernier paragraphe") &&
        dxText.split("1/2 | 0.5").length === 2, dxText.slice(0, 300));
    check("DOCX : chunks enregistrés", (await count("document_chunks", docx.id!)) >= 1);
    await failedClean("DOCX corrompu : échec explicite", docxBad.id!, /ZIP corrompue/);
    await failedClean("DOCX bombe de décompression : refusé sans décompresser", docxBomb.id!, /compression suspect/);

    // ---------------------------------------------------------------- PPTX
    const ppPages = await pagesOf(pptx.id!), ppChunks = await chunksOf(pptx.id!), ppEv = await extractEvent(pptx.id!);
    check("PPTX : 3 diapositives, ordre et titres conservés, diapositive sans texte identifiée",
      ppPages.length === 3 && ppPages[0].content === "# Introduction\nPoint un\nPoint deux" && ppPages[1].content === "" && ppPages[2].content === "# Conclusion\nMerci" &&
        ppChunks.length === 2 && JSON.stringify(ppEv?.empty_slides) === "[2]", { pages: ppPages.map((p: any) => p.content), chunks: ppChunks.length, ev: ppEv });
    await failedClean("PPTX sans aucun texte : échec explicite", pptxEmpty.id!, /sans texte exploitable/);

    // ---------------------------------------------------------------- XLSX
    const xPages = await pagesOf(xlsx.id!), xEv = await extractEvent(xlsx.id!);
    check("XLSX : 2 feuilles dans l'ordre, cellules vides non inventées, nombres (dont 0) conservés",
      xPages.length === 2 && xPages[0].content === "[Feuille : Notes]\nEleve | Maths | Francais\nAwa | 15.5\nKoffi | 12 | 14" &&
        xPages[1].content === "[Feuille : Coef]\nMatiere | Coefficient\nMaths | 4\nFrancais | 0" && xPages[1].metadata?.sheet === "Coef", xPages.map((p: any) => p.content));
    check("XLSX : événement d'extraction détaillé", xEv?.sheets === 2 && xEv?.valued_cells === 14, xEv);
    await failedClean("XLSX corrompu : échec explicite", xlsxBad.id!, /ZIP corrompue|pas un document Office/);

    // ---------------------------------------------------------------- incohérences extension / contenu
    await failedClean("extension DOCX mais contenu PDF : refusé", fake.id!, /ne correspond pas au format déclaré/);
    await failedClean("extension TXT mais contenu PDF : refusé", fakeTxt.id!, /ne correspond pas au format déclaré \(TXT\)/);

    // ---------------------------------------------------------------- analyse Gemini
    const da = await docOf(a.id!);
    const analysis = da?.analysis ?? {};
    const { data: analysisJobRows } = await admin.from("document_processing_jobs").select("state,last_error")
      .eq("document_id", a.id!).eq("stage", "analyze").order("created_at", { ascending: false }).limit(1);
    check("analyse Gemini : résultat structuré enregistré", analysis.status === "complete" &&
      typeof analysis.summary === "string" && analysis.summary.length >= 20 && Array.isArray(analysis.concepts),
      { status: analysis.status, model: analysis.model, processing_error: da?.processing_error, job: analysisJobRows?.[0] });
    check("analyse Gemini : modèle et tokens enregistrés", typeof analysis.model === "string" &&
      Number(analysis.usage?.prompt_tokens) > 0 && Number(analysis.usage?.total_tokens) > 0, analysis.usage);
    const repeated = da ? await runStage(admin, "analyze", da) : null;
    check("analyse Gemini : relance idempotente sans nouvel appel",
      repeated?.next === "validate" && repeated?.details?.cache_hit === true, repeated?.details);

    // ---------------------------------------------------------------- validate → publish : données réellement persistées et récupérables
    try {
      const validationResult = await runStage(admin, "validate", await docOf(a.id!));
      const validatedDoc = await docOf(a.id!);
      check("validate : rapport passed persisté", validationResult.next === "publish" &&
        validatedDoc?.quality_report?.status === "passed" &&
        validatedDoc?.quality_report?.analysis_sha256 === validatedDoc?.analysis?.input_sha256,
        validatedDoc?.quality_report);

      const originalReport = validatedDoc.quality_report;
      const rejectedUpdate = await admin.from("source_documents").update({
        quality_report: { ...originalReport, status: "rejected" },
      }).eq("id", a.id!);
      const rejectedPublish = await admin.rpc("publish_document_resources", { p_document_id: a.id! });
      check("publish : document rejeté refusé par PostgreSQL", !rejectedUpdate.error && !!rejectedPublish.error,
        rejectedPublish.error?.message ?? "publication acceptée");
      const unvalidatedUpdate = await admin.from("source_documents").update({
        quality_report: { ...originalReport, status: "needs_review" },
      }).eq("id", a.id!);
      const unvalidatedPublish = await admin.rpc("publish_document_resources", { p_document_id: a.id! });
      check("publish : document non validé refusé par PostgreSQL", !unvalidatedUpdate.error && !!unvalidatedPublish.error,
        unvalidatedPublish.error?.message ?? "publication acceptée");
      await admin.from("source_documents").update({ quality_report: originalReport }).eq("id", a.id!);

      const [concurrentA, concurrentB] = await Promise.all([
        admin.rpc("publish_document_resources", { p_document_id: a.id! }),
        admin.rpc("publish_document_resources", { p_document_id: a.id! }),
      ]);
      const concurrentOk = !concurrentA.error && !concurrentB.error &&
        concurrentA.data?.chapter_id === concurrentB.data?.chapter_id;
      check("publish : deux appels concurrents convergent vers la même ressource", concurrentOk,
        { a: concurrentA.data, b: concurrentB.data, errors: [concurrentA.error?.message, concurrentB.error?.message] });

      const publishResult = await runStage(admin, "publish", await docOf(a.id!));
      const { data: chapterLink } = await admin.from("document_content_links").select("target_id")
        .eq("document_id", a.id!).eq("target_table", "chapters").limit(1).maybeSingle();
      const publishedChapterId = chapterLink?.target_id ?? null;
      const [{ data: chapter }, { data: sessions }, { data: capsules }, { data: cards },
        { count: traceCount }] = await Promise.all([
          admin.from("chapters").select("id,title,status,subject_id").eq("id", publishedChapterId).maybeSingle(),
          admin.from("lesson_sessions").select("id,is_available").eq("chapter_id", publishedChapterId),
          admin.from("capsules").select("id,title,kind,body").eq("chapter_id", publishedChapterId),
          admin.from("cards").select("id,kind,front,back").eq("chapter_id", publishedChapterId),
          admin.from("document_content_links").select("id", { count: "exact", head: true }).eq("document_id", a.id!),
        ]);
      const published = await docOf(a.id!);
      check("publish : chapitre, séance, capsules et cartes persistés",
        publishResult.next === null && !!chapter && chapter.status === "published" &&
        (sessions ?? []).some((x: any) => x.is_available) && (capsules ?? []).length > 0,
        { chapter, sessions, capsules: capsules?.length, cards: cards?.length });
      check("publish : traçabilité vers le document source", !!publishedChapterId && (traceCount ?? 0) >= 3 &&
        published?.status === "published" && !!published?.published_at, { traceCount, status: published?.status });
      const publicRows = await deps.readPublished(publishedChapterId!);
      check("bout en bout : ressources récupérables par les politiques de lecture Android",
        !!publicRows?.chapter && publicRows.chapter.status === "published" &&
        (publicRows.sessions ?? []).some((x: any) => x.is_available) && (publicRows.capsules ?? []).length > 0 &&
        (publicRows.cards ?? []).length === (cards ?? []).length,
        publicRows?.error ?? { chapter: publicRows?.chapter, sessions: publicRows?.sessions?.length,
          capsules: publicRows?.capsules?.length, cards: publicRows?.cards?.length, expected_cards: cards?.length });
      const beforeCapsules = (capsules ?? []).length, beforeCards = (cards ?? []).length;
      const repeatedPublish = await runStage(admin, "publish", published);
      const [{ count: afterCapsules }, { count: afterCards }] = await Promise.all([
        admin.from("capsules").select("id", { count: "exact", head: true }).eq("chapter_id", publishedChapterId),
        admin.from("cards").select("id", { count: "exact", head: true }).eq("chapter_id", publishedChapterId),
      ]);
      check("publish : relance idempotente sans doublons", repeatedPublish.next === null &&
        repeatedPublish.details?.idempotent === true && afterCapsules === beforeCapsules && afterCards === beforeCards,
        { beforeCapsules, afterCapsules, beforeCards, afterCards });
      const repeatedValidation = await runStage(admin, "validate", await docOf(a.id!));
      check("validate : relance idempotente", repeatedValidation.details?.cache_hit === true, repeatedValidation.details);
    } catch (err) {
      check("pipeline validate → publish exécuté sans exception", false, String((err as any)?.message ?? err).slice(0, 400));
    }

    // ---------------------------------------------------------------- reprise après échec d'extraction
    const r0 = await docOf(retry.id!);
    check("reprise : premier passage en échec", r0?.status === "failed" && /PDF corrompu|illisible/.test(r0?.processing_error ?? "") && (await count("document_pages", retry.id!)) === 0, r0?.processing_error);
    const rep = await admin.storage.from("kalyno-documents").upload(`selftest/${tag}/reprise.pdf`, makePdf([["Version corrigee du document apres echec"]]), { contentType: MIME.pdf, upsert: true });
    check("reprise : fichier remplacé", !rep.error, rep.error?.message);
    const rr = await (await deps.retry(retry.id!)).json();
    check("reprise : relance acceptée à l'étape d'extraction", rr.ok === true && rr.stage === "extract", rr.error?.code ?? rr.stage);
    const run2 = await (await deps.process()).json();
    await admin.from("document_processing_jobs").delete().eq("document_id", retry.id!).in("stage", ["analyze", "validate", "publish"]).eq("state", "queued");
    const r1 = await docOf(retry.id!);
    check("reprise : extraction réussie après relance", run2.ok === true && (await count("document_pages", retry.id!)) === 1 && (await count("document_chunks", retry.id!)) === 1 && !!r1?.extracted_at && r1?.page_count === 1, { run2: run2.processed, page_count: r1?.page_count });

    // ---------------------------------------------------------------- idempotence : ré-extraction sans doublon
    const before = await chunksOf(docx.id!);
    const { error: jerr } = await admin.from("document_processing_jobs").insert({ document_id: docx.id!, stage: "extract", max_attempts: 4 });
    check("idempotence : job d'extraction ajouté", !jerr, jerr?.message);
    await (await deps.process()).json();
    await admin.from("document_processing_jobs").delete().eq("document_id", docx.id!).in("stage", ["analyze", "validate", "publish"]).eq("state", "queued");
    const after = await chunksOf(docx.id!);
    const positions = after.map((x: any) => x.position);
    check("idempotence : ré-extraction sans doublon ni perte",
      after.length === before.length && after.length > 0 && JSON.stringify(after.map((x: any) => x.content)) === JSON.stringify(before.map((x: any) => x.content)) && positions.every((p: number, i: number) => p === i),
      { before: before.length, after: after.length });

    // ---------------------------------------------------------------- journalisation et jobs
    const { data: ev } = await admin.from("document_processing_events").select("stage,event_type").eq("document_id", a.id!);
    check("événements journalisés", (ev ?? []).some((x: any) => x.event_type === "stage_succeeded" && x.stage === "extract") && (ev ?? []).some((x: any) => x.event_type === "stage_succeeded" && x.stage === "analyze"), (ev ?? []).map((x: any) => `${x.stage}:${x.event_type}`));
    const { data: act } = await admin.from("document_processing_jobs").select("id").in("document_id", docIds).in("state", ["queued", "running"]);
    check("aucun job actif résiduel", (act ?? []).length === 0, (act ?? []).length);
  } catch (err) {
    check("exécution sans exception", false, String((err as any)?.message ?? err).slice(0, 300));
  } finally {
    try {
      let chapterIds: string[] = [], themeIds: string[] = [];
      if (docIds.length) {
        const { data: linked } = await admin.from("document_content_links").select("target_table,target_id").in("document_id", docIds);
        chapterIds = [...new Set((linked ?? []).filter((x: any) => x.target_table === "chapters").map((x: any) => x.target_id))];
        themeIds = [...new Set((linked ?? []).filter((x: any) => x.target_table === "themes").map((x: any) => x.target_id))];
        await admin.from("document_processing_events").delete().in("document_id", docIds);
        await admin.from("document_content_links").delete().in("document_id", docIds);
        if (chapterIds.length) await admin.from("chapters").delete().in("id", chapterIds);
        if (themeIds.length) await admin.from("themes").delete().in("id", themeIds);
        await admin.from("source_documents").delete().in("id", docIds);
      }
      const storageRemoval = paths.length ? await admin.storage.from("kalyno-documents").remove(paths) : { error: null };
      const [{ count: docsLeft }, { count: linksLeft }, { count: chaptersLeft }, { count: themesLeft },
        { count: pagesLeft }, { count: chunksLeft }, { count: jobsLeft }, { count: eventsLeft }] = await Promise.all([
        admin.from("source_documents").select("id", { count: "exact", head: true }).in("id", docIds),
        admin.from("document_content_links").select("id", { count: "exact", head: true }).in("document_id", docIds),
        chapterIds.length ? admin.from("chapters").select("id", { count: "exact", head: true }).in("id", chapterIds) : Promise.resolve({ count: 0 }),
        themeIds.length ? admin.from("themes").select("id", { count: "exact", head: true }).in("id", themeIds) : Promise.resolve({ count: 0 }),
        admin.from("document_pages").select("id", { count: "exact", head: true }).in("document_id", docIds),
        admin.from("document_chunks").select("id", { count: "exact", head: true }).in("document_id", docIds),
        admin.from("document_processing_jobs").select("id", { count: "exact", head: true }).in("document_id", docIds),
        admin.from("document_processing_events").select("id", { count: "exact", head: true }).in("document_id", docIds),
      ]);
      cleanup = { documents_restants: docsLeft ?? 0, liens_restants: linksLeft ?? 0,
        chapitres_restants: chaptersLeft ?? 0, themes_restants: themesLeft ?? 0, pages_restantes: pagesLeft ?? 0,
        chunks_restants: chunksLeft ?? 0, jobs_restants: jobsLeft ?? 0,
        evenements_restants: eventsLeft ?? 0, fichiers_supprimes: paths.length,
        erreur_stockage: storageRemoval.error?.message ?? null };
      check("nettoyage : aucune donnée de test résiduelle",
        !storageRemoval.error && [docsLeft,linksLeft,chaptersLeft,themesLeft,pagesLeft,chunksLeft,jobsLeft,eventsLeft].every((n) => (n ?? 0) === 0),
        cleanup);
    } catch (err) { cleanup = { erreur: String((err as any)?.message ?? err).slice(0, 200) }; }
  }
  return { ok: checks.every((x) => x.pass), passed: checks.filter((x) => x.pass).length, total: checks.length, checks, cleanup, duration_ms: Date.now() - t0 };
}
