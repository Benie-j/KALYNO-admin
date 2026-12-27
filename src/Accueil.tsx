import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./accueil.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number };

export default function Accueil() {
  const [plans, setPlans] = useState<Plan[]>([]);
  useEffect(() => {
    document.title = "KALYNO — Révise et réussis tes examens";
    supabase.from("billing_plans").select("code,name,price_fcfa,duration_days").eq("is_active", true).order("price_fcfa")
      .then(({ data }) => setPlans(data ?? []));
  }, []);

  return (
    <div className="acc">
      <header><strong>KALYNO</strong><a href="/espace">Se connecter</a></header>
      <main>
        <section className="acc-hero">
          <h1>L'appli des élèves qui cartonnent au BEPC et au BAC</h1>
          <p>Apprends ton cours, entraîne-toi, puis revois chaque notion avant de l'oublier.</p>
          <a className="acc-btn" href="/espace">Créer mon compte</a>
        </section>
        <section>
          <h2>Comment tu progresses</h2>
          <ol>
            <li><h3>Tu apprends</h3><p>Des leçons découpées en séances courtes.</p></li>
            <li><h3>Tu t'entraînes</h3><p>Au Dojo, des questions vérifient que tu as vraiment compris.</p></li>
            <li><h3>Tu retiens</h3><p>La répétition espacée te repropose les cartes au bon moment.</p></li>
          </ol>
        </section>
        {plans.length > 0 && <section>
          <h2>Les formules</h2>
          <div className="acc-plans">
            {plans.map(p => <article key={p.code}>
              <h3>{p.name}</h3>
              <p>{p.price_fcfa ? `${p.price_fcfa.toLocaleString("fr-FR")} F pour ${p.duration_days} jours` : "Gratuit"}</p>
            </article>)}
          </div>
        </section>}
      </main>
      <footer>
        <a href="/legal/aide.html">Aide</a>
        <a href="/legal/conditions.html">Conditions</a>
        <a href="/legal/confidentialite.html">Confidentialité</a>
        <a href="/legal/suppression-compte.html">Supprimer mon compte</a>
      </footer>
    </div>
  );
}
