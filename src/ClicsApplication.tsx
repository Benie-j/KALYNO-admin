import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type Stats = { total: number; today: number; last7: number };

/** Nombre de clics sur le bouton « Google Play » du site. */
export default function ClicsApplication() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [erreur, setErreur] = useState("");
  const charger = async () => {
    const { data, error } = await supabase.rpc("admin_store_click_stats");
    if (error) { setErreur(error.message); return; }
    setErreur("");
    setStats((data as Stats[])[0]);
  };
  useEffect(() => { void charger(); }, []);
  return (
    <section className="page" style={{ paddingTop: 0 }}>
      <div className="section-heading"><h3>Site · clics sur « Google Play »</h3><button type="button" onClick={() => void charger()}>Actualiser</button></div>
      {erreur ? <p>Chargement impossible : {erreur}</p> : !stats ? <p>Chargement…</p> : (
        <div className="stat-grid">
          {([["Au total", stats.total], ["Aujourd’hui", stats.today], ["Sur 7 jours", stats.last7]] as const).map(([nom, n]) =>
            <div key={nom} className="stat-card" style={{ minHeight: 0 }}><div className="stat-value">{n}</div><div className="stat-label">{nom}</div></div>)}
        </div>
      )}
    </section>
  );
}
