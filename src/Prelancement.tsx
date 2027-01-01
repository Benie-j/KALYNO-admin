import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type V = { visiteur: string; source: string; vu_le: string; commence: boolean; fini: boolean; score: number | null; whatsapp: string | null };
type Stats = { visiteurs: number; termines: number; abandons: number; non_commences: number; inscrits: number; liste: V[] };
const FILTRES: [string, string, (v: V) => boolean][] = [
  ["tous", "Tous", () => true], ["fini", "Terminés", (v) => v.fini],
  ["non", "Non terminés", (v) => !v.fini], ["inscrit", "Inscrits", (v) => !!v.whatsapp],
];

/** Visiteurs, quiz et inscriptions de la page /quiz. */
export default function Prelancement() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [erreur, setErreur] = useState("");
  const [filtre, setFiltre] = useState("tous");
  const charger = async () => {
    const { data, error } = await supabase.rpc("admin_prelancement");
    if (error) { setErreur(error.message); return; }
    setErreur("");
    setStats(data as Stats);
  };
  useEffect(() => { void charger(); }, []);
  const liste = stats?.liste.filter(FILTRES.find((f) => f[0] === filtre)![2]) ?? [];
  return (
    <section className="page">
      <div className="section-heading"><h3>Quiz de prélancement</h3><button type="button" onClick={() => void charger()}>Actualiser</button></div>
      {erreur ? <p>Chargement impossible : {erreur}</p> : !stats ? <p>Chargement…</p> : <>
        <div className="stat-grid">
          {([["Visiteurs", stats.visiteurs], ["Quiz terminés", stats.termines], ["Abandons en cours", stats.abandons], ["Pas commencés", stats.non_commences], ["Inscrits", stats.inscrits]] as const).map(([nom, n]) =>
            <div key={nom} className="stat-card" style={{ minHeight: 0 }}><div className="stat-value">{n}</div><div className="stat-label">{nom}</div></div>)}
        </div>
        <p>{FILTRES.map(([id, nom]) => <button key={id} type="button" aria-pressed={filtre === id} onClick={() => setFiltre(id)} style={{ margin: "0 6px 6px 0", fontWeight: filtre === id ? 700 : 400 }}>{nom}</button>)}</p>
        {liste.length === 0 ? <p>Personne dans cette liste pour le moment.</p> :
          <div style={{ overflowX: "auto" }}><table style={{ width: "100%", textAlign: "left", whiteSpace: "nowrap", borderSpacing: "10px 6px" }}>
            <thead><tr><th>Date</th><th>Réseau</th><th>Quiz</th><th>Score</th><th>WhatsApp</th></tr></thead>
            <tbody>{liste.map((v) => <tr key={v.visiteur}>
              <td>{new Date(v.vu_le).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
              <td>{v.source}</td><td>{v.fini ? "Terminé" : v.commence ? "Non terminé" : "Pas commencé"}</td>
              <td>{v.score ?? ""}</td><td>{v.whatsapp ?? ""}</td></tr>)}</tbody>
          </table></div>}
      </>}
    </section>
  );
}
