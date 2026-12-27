import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./accueil.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number };

export default function Accueil() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    document.title = "KALYNO — Révise et réussis tes examens";
    supabase.auth.getSession().then(({ data }) => setConnected(Boolean(data.session)));
    supabase.from("billing_plans").select("code,name,price_fcfa,duration_days").eq("is_active", true).order("price_fcfa")
      .then(({ data }) => setPlans(data ?? []));
  }, []);

  return (
    <div className="acc">
      <header><strong>KALYNO</strong><nav><a href="#formules">Formules</a><a href="#faq">Questions</a><a href="/espace">{connected ? "Mon espace" : "Se connecter"}</a></nav></header>
      <main>
        <section className="acc-hero">
          <h1>L'appli des élèves qui cartonnent au BEPC et au BAC</h1>
          <p>Apprends ton cours, entraîne-toi, puis revois chaque notion avant de l'oublier.</p>
          <a className="acc-btn" href="/espace">{connected ? "Ouvrir mon espace" : "Commencer gratuitement"}</a>
        </section>
        <section>
          <h2>Comment tu progresses</h2>
          <ol>
            <li><h3>Tu apprends</h3><p>Des leçons découpées en séances courtes.</p></li>
            <li><h3>Tu t'entraînes</h3><p>Au Dojo, des questions vérifient que tu as vraiment compris.</p></li>
            <li><h3>Tu retiens</h3><p>La répétition espacée te repropose les cartes au bon moment.</p></li>
          </ol>
        </section>
        {plans.length > 0 && <section id="formules">
          <h2>Les formules</h2>
          <div className="acc-plans">
            {plans.map(p => <article key={p.code}>
              <h3>{p.name}</h3>
              <p>{p.price_fcfa ? `${p.price_fcfa.toLocaleString("fr-FR")} F pour ${p.duration_days} jours` : "Gratuit"}</p>
            </article>)}
          </div>
        </section>}
        <section id="faq">
          <h2>Questions fréquentes</h2>
          <details><summary>Faut-il un compte différent de celui de l'application ?</summary><p>Non. Connecte-toi avec le même compte.</p></details>
          <details><summary>Que devient ma progression à la fin d'un abonnement ?</summary><p>Ton compte et ta progression sont conservés.</p></details>
          <details><summary>Peut-on déjà payer en ligne ?</summary><p>Pas encore. Le paiement par Mobile Money est en préparation.</p></details>
        </section>
      </main>
      <footer>
        <a href="/legal/aide.html">Aide</a>
        <a href="/legal/conditions.html">Conditions</a>
        <a href="/legal/confidentialite.html">Confidentialité</a>
        <a href="/legal/suppression-compte.html">Supprimer mon compte</a>
        <span>© {new Date().getFullYear()} KALYNO</span>
      </footer>
    </div>
  );
}
