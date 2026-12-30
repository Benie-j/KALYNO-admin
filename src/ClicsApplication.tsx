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
    <div className="panel" style={{ padding: 18, marginBottom: 16 }}>
      <strong>Clics sur « Google Play » (site)</strong>
      {erreur ? <p>Chargement impossible : {erreur}</p> : !stats ? <p>Chargement…</p> : (
        <p><b style={{ fontSize: 30 }}>{stats.total}</b> au total · {stats.today} aujourd’hui · {stats.last7} sur 7 jours</p>
      )}
      <button type="button" onClick={() => void charger()}>Actualiser</button>
    </div>
  );
}
