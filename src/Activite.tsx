import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import { calculer, type Carte, type Tentative } from "./activiteCalcul";

type Data = {
  seances: number; lecons: number; exercices: number;
  tentatives: Tentative[]; cartes: Carte[]; classes: Map<string, string>;
  maClasse: string; nomClasse: string;
};
const PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Supabase limite chaque réponse : on lit page par page pour ne rien oublier.
async function tout<T>(page: (de: number, a: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const lignes: T[] = [];
  for (;;) {
    const { data, error } = await page(lignes.length, lignes.length + PAGE - 1);
    if (error) throw error;
    const lot = data as T[];
    if (!lot.length) return lignes;
    lignes.push(...lot);
  }
}

type Lien = { subjects: { level_id: string | null } | null } | null;

// Lit des lignes du catalogue par paquets, pour retrouver la classe de chacune.
async function parLots<T>(table: string, colonnes: string, ids: string[]): Promise<T[]> {
  const uniques = [...new Set(ids)].filter(id => UUID.test(id));
  const lignes: T[] = [];
  for (let i = 0; i < uniques.length; i += 100) {
    const { data, error } = await supabase.from(table).select(colonnes).in("id", uniques.slice(i, i + 100));
    if (error) throw error;
    lignes.push(...data as unknown as T[]);
  }
  return lignes;
}

// Seule la classe du compte est comptée. Les règles de la base limitent déjà chaque élève à ses propres lignes.
async function charger(uid: string): Promise<Data> {
  const profil = await supabase.from("student_profiles").select("level_id").eq("user_id", uid).maybeSingle();
  if (profil.error) throw profil.error;
  const maClasse: string = profil.data?.level_id ?? "";
  const [niveau, seances, lecons, exercices, tentatives, cartes] = await Promise.all([
    supabase.from("levels").select("label").eq("id", maClasse).maybeSingle(),
    tout<{ session_id: string }>((de, a) => supabase.from("lesson_session_progress").select("session_id").eq("user_id", uid).order("session_id").range(de, a)),
    tout<{ lesson_id: string }>((de, a) => supabase.from("student_lesson_progress").select("lesson_id").eq("user_id", uid).eq("is_completed", true).order("lesson_id").range(de, a)),
    tout<{ generated_exercises: { subjects: { level_id: string | null } | null; chapters: Lien } | null }>((de, a) => supabase.from("exercise_attempts").select("generated_exercises(subjects(level_id),chapters(subjects(level_id)))").eq("user_id", uid).order("id").range(de, a)),
    tout<Tentative>((de, a) => supabase.from("student_dojo_attempts").select("flashcard_id,level_id,is_success,attempted_at").eq("user_id", uid).order("client_attempt_id").range(de, a)),
    tout<Carte>((de, a) => supabase.from("student_card_progress").select("flashcard_id,repetitions,due_date").eq("user_id", uid).order("flashcard_id").range(de, a)),
  ]);
  if (niveau.error) throw niveau.error;

  // Carte, séance et leçon (= chapitre) : on remonte jusqu'à la matière pour connaître la classe.
  const [fiches, sessions, chapitres] = await Promise.all([
    parLots<{ id: string; chapters: Lien }>("cards", "id,chapters(subjects(level_id))", [...tentatives, ...cartes].map(x => x.flashcard_id)),
    parLots<{ id: string; chapters: Lien }>("lesson_sessions", "id,chapters(subjects(level_id))", seances.map(x => x.session_id)),
    parLots<{ id: string; subjects: { level_id: string | null } | null }>("chapters", "id,subjects(level_id)", lecons.map(x => x.lesson_id)),
  ]);
  const classes = new Map<string, string>();
  for (const c of fiches) {
    const n = c.chapters?.subjects?.level_id;
    if (n) classes.set(c.id, n);
  }
  return {
    seances: sessions.filter(x => x.chapters?.subjects?.level_id === maClasse).length,
    lecons: chapitres.filter(x => x.subjects?.level_id === maClasse).length,
    exercices: exercices.filter(x => (x.generated_exercises?.subjects?.level_id ?? x.generated_exercises?.chapters?.subjects?.level_id) === maClasse).length,
    tentatives, cartes, classes, maClasse, nomClasse: niveau.data?.label ?? "",
  };
}

export default function Activite({ userId }: { userId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [echec, setEchec] = useState(false);
  useEffect(() => {
    let annule = false;
    setData(null); setEchec(false);
    charger(userId).then(d => { if (!annule) setData(d); }).catch(() => { if (!annule) setEchec(true); });
    return () => { annule = true; };
  }, [userId]);
  if (echec) return <p className="esp-note">Ton activité n'a pas pu être chargée. Actualise la page.</p>;
  if (!data) return <p>Chargement de ton activité…</p>;

  if (!data.maClasse) return <p className="esp-note">Choisis ta classe ou ton concours dans l'application pour voir ton activité.</p>;
  const r = calculer(data.tentatives, data.cartes, data.classes, data.maClasse, Date.now());
  const dates = r.siennes.map(t => new Date(Number(t.attempted_at)).toDateString());
  const jours = Array.from({ length: 7 }, (_, i) => {
    const j = new Date(); j.setDate(j.getDate() - 6 + i);
    return { nom: j.toLocaleDateString("fr-FR", { weekday: "short" }), n: dates.filter(x => x === j.toDateString()).length };
  });
  const max = Math.max(1, ...jours.map(j => j.n));
  const chiffres = (liste: [string, number | string][]) =>
    <div className="act-chiffres">{liste.map(([t, n]) => <div key={t}><strong>{n}</strong><span>{t}</span></div>)}</div>;

  return (
    <div className="act">
      <h2>Mon activité dans l'application</h2>
      {data.nomClasse && <p className="act-classe">{data.nomClasse}</p>}
      {chiffres([["Réponses au Dojo", r.reponses], ["Cartes maîtrisées", r.maitrisees], ["Fiches réussies", r.fichesReussies], ["Réussite au Dojo", r.reussite === null ? "–" : `${r.reussite} %`]])}
      <div className="act-deux">
        <div className="act-bloc"><h3>Les 7 derniers jours au Dojo</h3>
          <div className="act-barres">{jours.map((j, i) => <div key={i}><b>{j.n}</b><i style={{ height: `${Math.round(80 * j.n / max) + 4}px` }} /><span>{j.nom}</span></div>)}</div>
        </div>
        <div className="act-bloc"><h3>Dojo</h3>
          <p><strong>{r.succes}</strong> succès</p>
          <p><strong>{r.echecs}</strong> échecs</p>
          <p><strong>{r.aRevoir}</strong> cartes à revoir</p>
        </div>
      </div>
      <div className="act-bloc"><h3>Cours et exercices</h3>
        {chiffres([["Séances terminées", data.seances], ["Leçons terminées", data.lecons], ["Exercices tentés", data.exercices]])}
      </div>
    </div>
  );
}
