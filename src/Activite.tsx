import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import { calculer, type Carte, type Tentative } from "./activiteCalcul";

type Data = {
  seances: number; lecons: number; exercices: number;
  tentatives: Tentative[]; cartes: Carte[]; classes: Map<string, string>;
  niveaux: { id: string; label: string }[]; maClasse: string;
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

async function charger(uid: string): Promise<Data> {
  const compter = (table: string) => supabase.from(table).select("*", { count: "exact", head: true }).eq("user_id", uid);
  const [se, le, ex, profil, niveaux, tentatives, cartes] = await Promise.all([
    compter("lesson_session_progress"),
    compter("student_lesson_progress").eq("is_completed", true),
    compter("exercise_attempts"),
    supabase.from("student_profiles").select("level_id").eq("user_id", uid).maybeSingle(),
    supabase.from("levels").select("id,label").order("position"),
    tout<Tentative>((de, a) => supabase.from("student_dojo_attempts").select("flashcard_id,level_id,is_success,attempted_at").eq("user_id", uid).order("client_attempt_id").range(de, a)),
    tout<Carte>((de, a) => supabase.from("student_card_progress").select("flashcard_id,repetitions,due_date").eq("user_id", uid).order("flashcard_id").range(de, a)),
  ]);
  const erreur = [se, le, ex, profil, niveaux].find(r => r.error);
  if (erreur) throw erreur.error;

  // Classe de chaque carte : carte -> chapitre -> matière -> classe.
  const ids = [...new Set([...tentatives, ...cartes].map(x => x.flashcard_id))].filter(id => UUID.test(id));
  const classes = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from("cards").select("id,chapters(subjects(level_id))").in("id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const c of data as unknown as { id: string; chapters: { subjects: { level_id: string | null } | null } | null }[]) {
      const niveau = c.chapters?.subjects?.level_id;
      if (niveau) classes.set(c.id, niveau);
    }
  }
  return { seances: se.count ?? 0, lecons: le.count ?? 0, exercices: ex.count ?? 0, tentatives, cartes, classes,
    niveaux: niveaux.data ?? [], maClasse: profil.data?.level_id ?? "" };
}

export default function Activite({ userId }: { userId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [echec, setEchec] = useState(false);
  const [choix, setChoix] = useState("");
  useEffect(() => {
    let annule = false;
    setData(null); setEchec(false); setChoix("");
    charger(userId).then(d => { if (!annule) setData(d); }).catch(() => { if (!annule) setEchec(true); });
    return () => { annule = true; };
  }, [userId]);
  if (echec) return <p className="esp-note">Ton activité n'a pas pu être chargée. Actualise la page.</p>;
  if (!data) return <p>Chargement de ton activité…</p>;

  const utilisees = new Set([data.maClasse, ...data.classes.values(), ...data.tentatives.map(t => t.level_id ?? "")]);
  const niveaux = data.niveaux.filter(n => utilisees.has(n.id));
  const classe = choix || data.maClasse || niveaux[0]?.id || "";
  const r = calculer(data.tentatives, data.cartes, data.classes, classe, Date.now());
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
      {niveaux.length > 1 && <label className="act-classe">Classe
        <select value={classe} onChange={e => setChoix(e.target.value)}>{niveaux.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}</select>
      </label>}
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
      <div className="act-bloc"><h3>Toutes classes confondues</h3>
        {chiffres([["Séances terminées", data.seances], ["Leçons terminées", data.lecons], ["Exercices tentés", data.exercices]])}
      </div>
    </div>
  );
}
