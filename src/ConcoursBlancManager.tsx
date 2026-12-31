import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type Q = { exercise: string; statement: string; type: "qcm" | "court" | "redige"; prompt: string; choices: string[]; answer: string; correction: string; points: number; table?: boolean; expected?: string[][] };
type Sujet = { id?: string; title: string; level_id: string | null; duration_minutes: number; questions: Q[]; published: boolean };
const vide: Sujet = { title: "", level_id: null, duration_minutes: 120, questions: [], published: false };
const question: Q = { exercise: "Exercice 1", statement: "", type: "qcm", prompt: "", choices: [], answer: "", correction: "", points: 1 };

function Grille({ valeur, changer }: { valeur: string[][]; changer: (g: string[][]) => void }) {
  return <div style={{ display: "grid", gap: 8 }}>
    <small>1re ligne : les en-têtes (Note, 5, 7…). Ensuite une ligne par grandeur. Autres libellés acceptés après | (Effectif|ni).</small>
    <div style={{ overflowX: "auto" }}>
      {valeur.map((ligne, r) => <div key={r} style={{ display: "flex" }}>
        {ligne.map((v, c) => <input key={c} value={v} aria-label={`Ligne ${r + 1}, colonne ${c + 1}`}
          style={{ width: c ? 72 : 150, flex: "none" }}
          onChange={(e) => changer(valeur.map((l, i) => l.map((x, j) => (i === r && j === c ? e.target.value : x))))} />)}
      </div>)}
    </div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      <button type="button" onClick={() => changer([...valeur, valeur[0].map(() => "")])}>+ Ligne</button>
      <button type="button" onClick={() => changer(valeur.map((l) => [...l, ""]))}>+ Colonne</button>
      <button type="button" disabled={valeur.length <= 2} onClick={() => changer(valeur.slice(0, -1))}>− Ligne</button>
      <button type="button" disabled={valeur[0].length <= 2} onClick={() => changer(valeur.map((l) => l.slice(0, -1)))}>− Colonne</button>
    </div>
  </div>;
}

export default function ConcoursBlancManager() {
  const [liste, setListe] = useState<Sujet[]>([]);
  const [s, setS] = useState<Sujet>(vide);
  const [msg, setMsg] = useState("");
  const charger = async () => {
    const { data, error } = await supabase.from("concours_blancs").select("*").order("created_at", { ascending: false });
    if (error) setMsg(error.message); else setListe(data as Sujet[]);
  };
  useEffect(() => { void charger(); }, []);
  const maj = (i: number, p: Partial<Q>) => setS({ ...s, questions: s.questions.map((q, j) => (j === i ? { ...q, ...p } : q)) });

  const enregistrer = async () => {
    const questions = s.questions.map((q) => ({ ...q, choices: q.choices.map((c) => c.trim()).filter(Boolean), answer: q.answer.trim() }));
    const faux = questions.findIndex((q) => !q.prompt.trim() || (q.type === "qcm" && !q.choices.includes(q.answer)) || (q.type === "court" && !q.answer));
    if (!s.title.trim() || !questions.length) return setMsg("Ajoute un titre et au moins une question.");
    const incomplet = questions.findIndex((q) => q.type === "redige" && q.table && q.expected?.some((l) => l.some((c) => !c.trim())));
    if (incomplet >= 0) return setMsg(`Question ${incomplet + 1} : remplis toutes les cases du tableau attendu.`);
    if (faux >= 0) return setMsg(`Question ${faux + 1} : énoncé ou bonne réponse manquant.`);
    const { data, error } = await supabase.from("concours_blancs").upsert({ ...s, questions }).select().single();
    if (error) return setMsg(error.message);
    setS(data as Sujet); setMsg("Sujet enregistré."); void charger();
  };

  return <section className="page" style={{ display: "grid", gap: 12 }}>
    <h2>Concours blancs</h2>
    <select value={s.id ?? ""} onChange={(e) => { setS(liste.find((x) => x.id === e.target.value) ?? vide); setMsg(""); }}>
      <option value="">Nouveau sujet</option>
      {liste.map((x) => <option key={x.id} value={x.id}>{x.title}{x.published ? "" : " (brouillon)"}</option>)}
    </select>
    <label>Titre <input value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} /></label>
    <label>Identifiant de classe (vide = toutes) <input value={s.level_id ?? ""} onChange={(e) => setS({ ...s, level_id: e.target.value.trim() || null })} /></label>
    <label>Durée en minutes <input type="number" min={1} value={s.duration_minutes} onChange={(e) => setS({ ...s, duration_minutes: Number(e.target.value) })} /></label>
    {s.questions.map((q, i) => <fieldset key={i} style={{ display: "grid", gap: 8 }}>
      <legend>Question {i + 1}</legend>
      <input placeholder="Exercice" value={q.exercise} onChange={(e) => maj(i, { exercise: e.target.value })} />
      <textarea placeholder="Énoncé commun (première question de l’exercice)" value={q.statement} onChange={(e) => maj(i, { statement: e.target.value })} />
      <textarea placeholder="Question (formules entre $…$)" value={q.prompt} onChange={(e) => maj(i, { prompt: e.target.value })} />
      <select value={q.type} onChange={(e) => maj(i, { type: e.target.value as Q["type"], table: undefined, expected: undefined })}>
        <option value="qcm">Choix multiple</option><option value="court">Réponse courte</option><option value="redige">Résolution rédigée</option>
      </select>
      {q.type === "qcm" && <textarea placeholder="Un choix par ligne" value={q.choices.join("\n")} onChange={(e) => maj(i, { choices: e.target.value.split("\n") })} />}
      <input placeholder={q.type === "court" ? "Réponses acceptées, séparées par |" : "Bonne réponse"} value={q.answer} onChange={(e) => maj(i, { answer: e.target.value })} />
      {q.type === "redige" && <label><input type="checkbox" checked={!!q.table} onChange={(e) => maj(i, { table: e.target.checked, expected: e.target.checked ? q.expected ?? [["Note", ""], ["Effectif", ""]] : undefined })} /> Réponse en tableau</label>}
      {q.type === "redige" && q.table && q.expected && <Grille valeur={q.expected} changer={(expected) => maj(i, { expected })} />}
      <textarea placeholder="Corrigé détaillé" value={q.correction} onChange={(e) => maj(i, { correction: e.target.value })} />
      <label>Points <input type="number" min={0.25} step={0.25} value={q.points} onChange={(e) => maj(i, { points: Number(e.target.value) })} /></label>
      <button type="button" onClick={() => setS({ ...s, questions: s.questions.filter((_, j) => j !== i) })}>Retirer la question</button>
    </fieldset>)}
    <button type="button" onClick={() => setS({ ...s, questions: [...s.questions, { ...question, exercise: s.questions.at(-1)?.exercise ?? "Exercice 1" }] })}>Ajouter une question</button>
    <label><input type="checkbox" checked={s.published} onChange={(e) => setS({ ...s, published: e.target.checked })} /> Publié</label>
    <button type="button" onClick={() => void enregistrer()}>Enregistrer</button>
    <p role="status">{msg}</p>
  </section>;
}
