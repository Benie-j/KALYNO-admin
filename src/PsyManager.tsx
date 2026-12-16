import { useCallback, useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./psy.css";

type Row = Record<string, any>;
const LEVEL = "TLE_A3";
const DIFF: Row = { debutant: "Débutant", intermediaire: "Intermédiaire", avance: "Avancé" };
const box = (shapes: Row[]) => ({ v: 2, w: 100, h: 100, shapes });
const poly = (p: number[][]) => box([{ t: "polygon", points: p }]);
const MODELS: Row = {
  Cercle: box([{ t: "circle", cx: 50, cy: 50, r: 35 }]),
  Carré: box([{ t: "rect", x: 20, y: 20, w: 60, h: 60 }]),
  Triangle: poly([[50, 15], [85, 80], [15, 80]]),
  Flèche: poly([[50, 10], [85, 50], [62, 50], [62, 90], [38, 90], [38, 50], [15, 50]]),
  "Forme en L": poly([[25, 15], [50, 15], [50, 60], [80, 60], [80, 85], [25, 85]]),
  "Matrice 3×3": box([0, 1, 2].flatMap(r => [0, 1, 2].map(c => ({ t: "rect", x: 5 + c * 30, y: 5 + r * 30, w: 30, h: 30 })))),
};

function Shape({ s }: { s: Row }) {
  const ink = { fill: s.fill ? "#111827" : "none", stroke: "#111827", strokeWidth: 2 };
  const points = s.points?.map((p: number[]) => p.join(",")).join(" ");
  switch (s.t) {
    case "rect": return <rect x={s.x} y={s.y} width={s.w} height={s.h} {...ink} />;
    case "circle": return <circle cx={s.cx} cy={s.cy} r={s.r} {...ink} />;
    case "ellipse": return <ellipse cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} {...ink} />;
    case "line": return <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} {...ink} />;
    case "polygon": return <polygon points={points} {...ink} />;
    case "polyline": return <polyline points={points} {...ink} />;
    case "path": return <path d={s.d?.map((c: any[]) => c.join(" ")).join(" ")} {...ink} />;
    case "text": return <text x={s.x} y={s.y} fontSize={s.size ?? 14} textAnchor="middle">{s.s}</text>;
    case "group": {
      const x = s.cx ?? 0, y = s.cy ?? 0;
      return <g transform={`translate(${x} ${y}) rotate(${s.rotate ?? 0}) scale(${s.flipX ? -1 : 1} 1) translate(${-x} ${-y})`}>
        {s.shapes?.map((c: Row, i: number) => <Shape key={i} s={c} />)}</g>;
    }
    default: return null;
  }
}

function Preview({ spec }: { spec?: Row }) {
  if (!Array.isArray(spec?.shapes)) return <span>Figure invalide</span>;
  return <svg className="psy-svg" viewBox={`0 0 ${spec.w} ${spec.h}`}>{spec.shapes.map((s: Row, i: number) => <Shape key={i} s={s} />)}</svg>;
}

async function allFigures() {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await supabase.from("psy_figures").select("*").eq("level_id", LEVEL).order("label").order("id").range(from, from + 999);
    if (page.error) return page;
    rows.push(...page.data);
    if (page.data.length < 1000) return { data: rows, error: null };
  }
}

export default function PsyManager({ onNotice }: { onNotice: (m: string) => void }) {
  const [tab, setTab] = useState("Tests");
  const [data, setData] = useState<Record<string, Row[]>>({ categories: [], tests: [], questions: [], figures: [], attempts: [] });
  const [test, setTest] = useState<Row | null>(null);
  const [question, setQuestion] = useState<Row | null>(null);
  const [figure, setFigure] = useState<Row | null>(null);

  const load = useCallback(async () => {
    const all = await Promise.all([
      supabase.from("psy_categories").select("*").eq("level_id", LEVEL).order("position"),
      supabase.from("psy_test_overview_v").select("*").eq("level_id", LEVEL).order("position"),
      supabase.from("psy_questions").select("*").eq("test_id", test?.id ?? "00000000-0000-0000-0000-000000000000").order("position").order("id"),
      allFigures(),
      supabase.from("psy_attempts").select("*").order("finished_at", { ascending: false }).limit(200),
    ]);
    const failed = all.find(r => r.error);
    if (failed?.error) return onNotice(failed.error.message);
    const [categories, tests, questions, figures, attempts] = all.map(r => r.data ?? []);
    setData({ categories, tests, questions, figures, attempts });
  }, [test?.id]);
  useEffect(() => { void load(); }, [load]);

  async function save(table: string, row: Row) {
    const { error } = await supabase.from(table).upsert(row);
    if (error) { onNotice(error.message); return false; }
    onNotice("Enregistré."); await load(); return true;
  }
  async function remove(table: string, id: string) {
    if (!window.confirm("Supprimer définitivement ?")) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) onNotice(error.message); else await load();
  }

  const input = (row: Row, set: (r: Row) => void, key: string, label: string, type = "text") =>
    <label>{label}<input type={type} value={row[key] ?? ""} onChange={e => set({ ...row, [key]: type === "number" ? Number(e.target.value) : e.target.value })} /></label>;
  const picker = (value: string, set: (v: string) => void) =>
    <select value={value} onChange={e => set(e.target.value)}><option value="">Sans figure</option>
      {data.figures.map(f => <option key={f.id} value={f.id}>{f.label || f.id.slice(0, 8)}</option>)}</select>;
  const [search, setSearch] = useState("");
  const figureOf = (id?: string) => data.figures.find(f => f.id === id)?.spec;

  function setSpec(spec: Row) { setFigure({ ...figure, text: JSON.stringify(spec, null, 1) }); }
  let spec: Row | undefined;
  try { spec = figure ? JSON.parse(figure.text) : undefined; } catch { spec = undefined; }
  const transform = (change: Row) => spec && setSpec({ ...spec, shapes: [{ t: "group", cx: spec.w / 2, cy: spec.h / 2, ...change, shapes: spec.shapes }] });

  return <div className="psy">
    <nav>{["Tests", "Figures", "Résultats"].map(t => <button key={t} className={t === tab ? "primary" : "secondary"} onClick={() => setTab(t)}>{t}</button>)}</nav>

    {tab === "Tests" && <>
      <button className="primary" onClick={() => { setQuestion(null); setTest({ category_id: data.categories[0]?.id, difficulty: "debutant", title: "", instructions: "", time_limit_seconds: 300, status: "draft" }); }}>Nouveau test</button>
      {data.categories.map(c => <div key={c.id}><h3>{c.title}</h3>
        {data.tests.filter(t => t.category_id === c.id).map(t => <button key={t.id} className="secondary" onClick={() => { setTest(t); setQuestion(null); }}>
          {t.title} · {DIFF[t.difficulty]} · {t.question_count} q. · {t.status === "published" ? "Publié" : "Brouillon"}</button>)}
      </div>)}
      {test && <form onSubmit={async e => { e.preventDefault(); const { level_id, question_count, max_points, updated_at, ...fields } = test; const row = { id: crypto.randomUUID(), ...fields }; if (await save("psy_tests", row)) setTest(row); }}>
        <h3>Test</h3>
        {input(test, setTest, "title", "Titre")}{input(test, setTest, "instructions", "Consignes")}{input(test, setTest, "time_limit_seconds", "Durée (secondes)", "number")}
        <select value={test.category_id} onChange={e => setTest({ ...test, category_id: e.target.value })}>{data.categories.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
        <select value={test.difficulty} onChange={e => setTest({ ...test, difficulty: e.target.value })}>{Object.keys(DIFF).map(d => <option key={d} value={d}>{DIFF[d]}</option>)}</select>
        <select value={test.status} onChange={e => setTest({ ...test, status: e.target.value })}><option value="draft">Brouillon</option><option value="published">Publié</option></select>
        <button className="primary">Enregistrer</button>
        {test.id && <button type="button" className="secondary" onClick={async () => { await remove("psy_tests", test.id); setTest(null); }}>Supprimer</button>}
      </form>}
      {test?.id && <>
        <h3>Questions de « {test.title} »</h3>
        {data.questions.filter(q => q.test_id === test.id).map((q, i) => <button key={q.id} className="secondary" onClick={() => setQuestion(q)}>{i + 1}. {q.prompt || "(figure)"}</button>)}
        <button className="primary" onClick={() => setQuestion({ test_id: test.id, position: data.questions.filter(q => q.test_id === test.id).length + 1, prompt: "", figure_id: null, choices: [{ text: "" }, { text: "" }], correct_index: 0, explanation: "", points: 1 })}>Ajouter une question</button>
      </>}
      {question && <form onSubmit={async e => { e.preventDefault(); if (await save("psy_questions", question)) setQuestion(null); }}>
        {input(question, setQuestion, "prompt", "Énoncé")}
        {picker(question.figure_id ?? "", v => setQuestion({ ...question, figure_id: v || null }))}
        {question.figure_id && <Preview spec={figureOf(question.figure_id)} />}
        {question.choices.map((c: Row, i: number) => {
          const change = (next: Row) => setQuestion({ ...question, choices: question.choices.map((o: Row, j: number) => j === i ? next : o) });
          return <fieldset key={i}>
            <label><input type="radio" checked={question.correct_index === i} onChange={() => setQuestion({ ...question, correct_index: i })} /> Bonne réponse</label>
            <input placeholder={`Choix ${i + 1}`} value={c.text ?? ""} onChange={e => change({ ...c, text: e.target.value })} />
            {picker(c.figure_id ?? "", v => change({ ...c, figure_id: v || undefined }))}
            {c.figure_id && <Preview spec={figureOf(c.figure_id)} />}
          </fieldset>;
        })}
        {question.choices.length < 6 && <button type="button" className="secondary" onClick={() => setQuestion({ ...question, choices: [...question.choices, { text: "" }] })}>Ajouter un choix</button>}
        {question.choices.length > 2 && <button type="button" className="secondary" onClick={() => setQuestion({ ...question, choices: question.choices.slice(0, -1), correct_index: Math.min(question.correct_index, question.choices.length - 2) })}>Retirer le dernier</button>}
        {input(question, setQuestion, "explanation", "Correction détaillée")}{input(question, setQuestion, "points", "Points", "number")}
        <button className="primary">Enregistrer la question</button>
        {question.id && <button type="button" className="secondary" onClick={async () => { await remove("psy_questions", question.id); setQuestion(null); }}>Supprimer</button>}
      </form>}
    </>}

    {tab === "Figures" && <>
      {Object.keys(MODELS).map(m => <button key={m} className="secondary" onClick={() => setFigure({ label: m, text: JSON.stringify(MODELS[m], null, 1) })}>+ {m}</button>)}
      <input placeholder="Chercher une figure (60 affichées)" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="psy-grid">{data.figures.filter(f => f.label.toLowerCase().includes(search.toLowerCase())).slice(0, 60).map(f => <button key={f.id} className="secondary" onClick={() => setFigure({ id: f.id, label: f.label, text: JSON.stringify(f.spec, null, 1) })}><Preview spec={f.spec} />{f.label}</button>)}</div>
      {figure && <form onSubmit={async e => { e.preventDefault(); if (spec && await save("psy_figures", { id: figure.id, level_id: LEVEL, label: figure.label, spec })) setFigure(null); }}>
        {input(figure, setFigure, "label", "Nom de la figure")}
        <Preview spec={spec} />
        <div>
          <button type="button" className="secondary" onClick={() => transform({ rotate: 90 })}>Tourner 90°</button>
          <button type="button" className="secondary" onClick={() => transform({ flipX: true })}>Symétrie</button>
          <button type="button" className="secondary" onClick={() => spec && setSpec({ ...spec, shapes: spec.shapes.map((s: Row) => ({ ...s, fill: !s.fill })) })}>Remplir / vider</button>
          <button type="button" className="secondary" onClick={() => setFigure({ ...figure, id: undefined, label: figure.label + " (copie)" })}>Dupliquer</button>
        </div>
        <label>Définition (JSON)<textarea rows={10} value={figure.text} onChange={e => setFigure({ ...figure, text: e.target.value })} /></label>
        <button className="primary" disabled={!spec}>Enregistrer la figure</button>
        {figure.id && <button type="button" className="secondary" onClick={async () => { await remove("psy_figures", figure.id); setFigure(null); }}>Supprimer</button>}
      </form>}
    </>}

    {tab === "Résultats" && <table><thead><tr><th>Date</th><th>Élève</th><th>Test</th><th>Score</th></tr></thead>
      <tbody>{data.attempts.map(a => <tr key={a.id}><td>{new Date(a.finished_at).toLocaleDateString("fr-FR")}</td><td>{a.user_id.slice(0, 8)}</td><td>{a.test_title}</td><td>{a.score} / {a.max_score}</td></tr>)}</tbody></table>}
  </div>;
}
