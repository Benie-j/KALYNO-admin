import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type Ligne = { titre: string; detail: string; date: string };
type Data = { seances: number; lecons: number; exercices: number; cartes: number; aRevoir: number; jours: { nom: string; n: number }[]; reussite: number | null; recents: Ligne[] };

async function charger(uid: string): Promise<Data> {
  const debut = new Date(); debut.setHours(0, 0, 0, 0); debut.setDate(debut.getDate() - 6);
  const depuis = debut.toISOString();
  const compter = (table: string) => supabase.from(table).select("*", { count: "exact", head: true }).eq("user_id", uid);
  const [se, le, ex, ca, rv, dojo, exos, ses, psy] = await Promise.all([
    compter("lesson_session_progress"),
    compter("student_lesson_progress").eq("is_completed", true),
    compter("exercise_attempts"),
    compter("student_card_progress"),
    compter("student_card_progress").lte("due_date", Date.now()),
    supabase.from("student_dojo_attempts").select("attempted_at,is_success,lesson_title,subject_name").eq("user_id", uid).gte("attempted_at", debut.getTime()).order("attempted_at", { ascending: false }).limit(1000),
    supabase.from("exercise_attempts").select("created_at").eq("user_id", uid).gte("created_at", depuis).order("created_at", { ascending: false }).limit(1000),
    supabase.from("lesson_session_progress").select("completed_at").eq("user_id", uid).gte("completed_at", depuis).order("completed_at", { ascending: false }).limit(1000),
    supabase.from("psy_attempts").select("test_title,correct_count,total_count,finished_at").eq("user_id", uid).order("finished_at", { ascending: false }).limit(3),
  ]);
  const erreur = [se, le, ex, ca, rv, dojo, exos, ses, psy].find(r => r.error);
  if (erreur) throw erreur.error;
  const d = dojo.data!, e = exos.data!, s = ses.data!;
  const dates = [...d.map(x => x.attempted_at), ...e.map(x => x.created_at), ...s.map(x => x.completed_at)].map(x => new Date(x).toDateString());
  const jours = Array.from({ length: 7 }, (_, i) => {
    const j = new Date(debut); j.setDate(j.getDate() + i);
    return { nom: j.toLocaleDateString("fr-FR", { weekday: "short" }), n: dates.filter(x => x === j.toDateString()).length };
  });
  const recents = [
    ...d.slice(0, 5).map(x => ({ titre: x.lesson_title || "Révision au Dojo", detail: `Dojo · ${x.is_success ? "réussi" : "à revoir"}`, date: x.attempted_at })),
    ...psy.data!.map(x => ({ titre: x.test_title, detail: `Test · ${x.correct_count}/${x.total_count}`, date: x.finished_at })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 5);
  return { seances: se.count ?? 0, lecons: le.count ?? 0, exercices: ex.count ?? 0, cartes: ca.count ?? 0, aRevoir: rv.count ?? 0, jours, recents,
    reussite: d.length ? Math.round(100 * d.filter(x => x.is_success).length / d.length) : null };
}

export default function Activite({ userId }: { userId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [echec, setEchec] = useState(false);
  useEffect(() => {
    let annule = false;
    charger(userId).then(d => { if (!annule) setData(d); }).catch(() => { if (!annule) setEchec(true); });
    return () => { annule = true; };
  }, [userId]);
  if (echec) return <p className="esp-note">Ton activité n'a pas pu être chargée. Actualise la page.</p>;
  if (!data) return <p>Chargement de ton activité…</p>;
  const max = Math.max(1, ...data.jours.map(j => j.n));
  return (
    <div className="act">
      <h2>Mon activité dans l'application</h2>
      <div className="act-chiffres">
        {([["Séances terminées", data.seances], ["Leçons terminées", data.lecons], ["Exercices tentés", data.exercices], ["Cartes au Dojo", data.cartes]] as const)
          .map(([t, n]) => <div key={t}><strong>{n}</strong><span>{t}</span></div>)}
      </div>
      <div className="act-deux">
        <div className="act-bloc"><h3>Les 7 derniers jours</h3>
          <div className="act-barres">{data.jours.map((j, i) => <div key={i}><b>{j.n}</b><i style={{ height: `${Math.round(80 * j.n / max) + 4}px` }} /><span>{j.nom}</span></div>)}</div>
        </div>
        <div className="act-bloc"><h3>Dojo</h3>
          <p><strong>{data.aRevoir}</strong> cartes à revoir</p>
          <p><strong>{data.reussite === null ? "–" : `${data.reussite} %`}</strong> de réussite sur 7 jours</p>
        </div>
      </div>
      <div className="act-bloc"><h3>Dernières révisions et tests</h3>
        {data.recents.length === 0 ? <p>Rien pour le moment. Lance une révision au Dojo dans l'application.</p>
          : data.recents.map((r, i) => <p className="act-ligne" key={i}><span>{r.titre}<small>{r.detail}</small></span><time>{new Date(r.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</time></p>)}
      </div>
    </div>
  );
}
