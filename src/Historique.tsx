import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type Type = "Dojo" | "Exercice" | "Séance";
type Ligne = { cle: string; type: Type; titre: string; detail: string; date: number };
const PAS = 20;
const VERDICTS: Record<string, string> = { CORRECT: "réussi", PARTIAL: "en partie juste", INCORRECT: "à revoir" };

// Chaque source renvoie ses « limite » éléments les plus récents : les « limite » premiers
// de la liste fusionnée sont donc bien les plus récents, toutes activités confondues.
async function charger(uid: string, limite: number) {
  const [d, e, s] = await Promise.all([
    supabase.from("student_dojo_attempts").select("client_attempt_id,attempted_at,is_success,lesson_title,subject_name", { count: "exact" })
      .eq("user_id", uid).order("attempted_at", { ascending: false }).limit(limite),
    supabase.from("exercise_attempts").select("id,created_at,verdict,score,generated_exercises(title)", { count: "exact" })
      .eq("user_id", uid).order("created_at", { ascending: false }).limit(limite),
    supabase.from("lesson_session_progress").select("session_id,completed_at,lesson_sessions(title)", { count: "exact" })
      .eq("user_id", uid).order("completed_at", { ascending: false }).limit(limite),
  ]);
  const erreur = d.error || e.error || s.error;
  if (erreur) throw erreur;
  const titreLie = (x: unknown) => (Array.isArray(x) ? x[0] : x as { title?: string } | null)?.title?.replace(/<[^>]*>/g, "");
  const lignes: Ligne[] = [
    ...d.data!.map(x => ({ cle: `d${x.client_attempt_id}`, type: "Dojo" as const, titre: x.lesson_title || "Révision au Dojo",
      detail: [x.subject_name, x.is_success ? "réussi" : "à revoir"].filter(Boolean).join(", "), date: Number(x.attempted_at) })),
    ...e.data!.map(x => ({ cle: `e${x.id}`, type: "Exercice" as const, titre: titreLie(x.generated_exercises) || "Exercice",
      detail: [VERDICTS[x.verdict ?? ""] ?? "en attente de correction", x.score === null ? "" : `${Math.round(Number(x.score))} %`].filter(Boolean).join(", "), date: Date.parse(x.created_at) })),
    ...s.data!.map(x => ({ cle: `s${x.session_id}`, type: "Séance" as const, titre: titreLie(x.lesson_sessions) || "Séance de cours",
      detail: "terminée", date: Date.parse(x.completed_at) })),
  ].sort((a, b) => b.date - a.date);
  return { lignes: lignes.slice(0, limite), total: (d.count ?? 0) + (e.count ?? 0) + (s.count ?? 0) };
}

export default function Historique({ userId }: { userId: string }) {
  const [limite, setLimite] = useState(PAS);
  const [data, setData] = useState<{ lignes: Ligne[]; total: number } | null>(null);
  const [echec, setEchec] = useState(false);
  useEffect(() => {
    let annule = false;
    setEchec(false);
    charger(userId, limite).then(d => { if (!annule) setData(d); }).catch(() => { if (!annule) setEchec(true); });
    return () => { annule = true; };
  }, [userId, limite]);
  return (
    <div className="act-bloc"><h3>Mon historique</h3>
      {echec && <p role="alert">L'historique n'a pas pu être chargé. Actualise la page.</p>}
      {!data ? !echec && <p>Chargement…</p>
        : data.total === 0 ? <p>Rien pour le moment. Commence une leçon dans l'application.</p>
        : <>
          {data.lignes.map(r => <p className="act-ligne" key={r.cle}>
            <span>{r.titre}<small><b className={`act-type t-${r.type[0]}`}>{r.type}</b> {r.detail}</small></span>
            <time>{new Date(r.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}</time>
          </p>)}
          {data.lignes.length < data.total && <button type="button" className="esp-link" disabled={!echec && data.lignes.length < Math.min(limite, data.total)} onClick={() => setLimite(limite + PAS)}>
            Voir plus ({data.total - data.lignes.length} restants)
          </button>}
        </>}
    </div>
  );
}
