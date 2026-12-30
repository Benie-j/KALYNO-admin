import { useState } from "react";
import { Smartphone } from "lucide-react";
import { supabase } from "./lib/supabase";

/** Bouton « Google Play » tant que l'application n'y est pas publiée : message et comptage des clics. */
export default function BoutonApp() {
  const [touche, setTouche] = useState(false);
  const toucher = () => {
    setTouche(true);
    // Le message ne dépend pas du réseau ; le comptage est anonyme
    void supabase.rpc("record_store_click").then(({ error }) => { if (error) console.warn(error.message); });
  };
  return (
    <div className="acc-store">
      <button type="button" onClick={toucher}>
        <Smartphone size={26} aria-hidden="true" />
        <span><small>Bientôt disponible sur</small><strong>Google Play</strong></span>
      </button>
      <p role="status">{touche ? "L'application n'est pas encore disponible sur Google Play. Reviens bientôt !" : ""}</p>
    </div>
  );
}
