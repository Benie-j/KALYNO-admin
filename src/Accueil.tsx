import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./accueil.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number; generations_per_month: number | null; text_ai_per_month: number | null; voice_sessions_per_month: number | null };

const FEATURES = [
  ["Cours en séances", "Chaque leçon est découpée en étapes courtes. Tu avances à ton rythme."],
  ["Dojo d'exercices", "Des questions qui vérifient que tu as compris, avec la correction après ta réponse."],
  ["Répétition espacée", "Les notions reviennent au moment où tu risques de les oublier."],
  ["Assistant IA", "Demande une explication plus simple quand un point te bloque."],
  ["Série quotidienne", "Garde le rythme jour après jour."],
  ["Tests psychotechniques", "Entraîne-toi en temps limité pour les concours."],
];
const FAQ = [
  ["Faut-il un autre compte que celui de l'application ?", "Non, c'est le même compte."],
  ["Que devient ma progression à la fin d'un abonnement ?", "Ton compte et ta progression sont conservés."],
  ["Peut-on déjà payer en ligne ?", "Pas encore. Le paiement par Mobile Money est en préparation."],
  ["Comment supprimer mon compte ?", "Utilise le lien « Supprimer mon compte » en bas de page."],
];

export default function Accueil() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [connected, setConnected] = useState(false);
  const [answer, setAnswer] = useState<number | null>(null);
  useEffect(() => {
    document.title = "KALYNO : révise et réussis tes examens";
    supabase.auth.getSession().then(({ data }) => setConnected(Boolean(data.session)));
    supabase.from("billing_plans").select("code,name,price_fcfa,duration_days,generations_per_month,text_ai_per_month,voice_sessions_per_month")
      .eq("is_active", true).order("price_fcfa").then(({ data }) => setPlans(data ?? []));
  }, []);
  const cta = connected ? "Ouvrir mon espace" : "Commencer gratuitement";

  return (
    <div className="acc">
      <header><a className="acc-logo" href="/">KALYNO</a>
        <nav><a href="#fonctions">Fonctions</a><a href="#formules">Formules</a><a href="#faq">Aide</a></nav>
        <a className="acc-btn small" href="/espace">{connected ? "Mon espace" : "Se connecter"}</a>
      </header>
      <main>
        <section className="acc-hero">
          <div>
            <h1>L'appli des élèves qui cartonnent au BEPC et au BAC</h1>
            <p>Apprends ton cours, entraîne-toi, puis revois chaque notion avant de l'oublier.</p>
            <a className="acc-btn gold" href="/espace">{cta}</a>
          </div>
          <div className="acc-demo" aria-label="Exemple de question">
            <small>Essaie une question</small>
            <h3>Combien font 3/4 + 1/8 ?</h3>
            {["4/12", "7/8", "1/2"].map((c, i) => (
              <button key={c} onClick={() => setAnswer(i)} className={answer === i ? (i === 1 ? "ok" : "ko") : ""}>{c}</button>
            ))}
            <p role="status">{answer === null ? "Choisis une réponse." : answer === 1 ? "Bravo ! 3/4 = 6/8, puis 6/8 + 1/8 = 7/8." : "Pas encore. Mets d'abord les deux fractions sur 8."}</p>
          </div>
        </section>
        <section id="fonctions">
          <h2>Tout pour réviser au même endroit</h2>
          <div className="acc-grid">{FEATURES.map(([t, d]) => <article key={t}><h3>{t}</h3><p>{d}</p></article>)}</div>
        </section>
        <section id="formules">
          <h2>Choisis ta formule</h2>
          <div className="acc-grid">
            {plans.map(p => <article key={p.code}>
              <h3>{p.name}</h3>
              <p className="price">{p.price_fcfa ? `${p.price_fcfa.toLocaleString("fr-FR")} F` : "0 F"}</p>
              {p.price_fcfa > 0 && <p>pour {p.duration_days} jours</p>}
              <ul>
                {!!p.generations_per_month && <li>{p.generations_per_month} générations d'exercices par mois</li>}
                {!!p.text_ai_per_month && <li>{p.text_ai_per_month} demandes à l'IA par mois</li>}
                {!!p.voice_sessions_per_month && <li>{p.voice_sessions_per_month} séances vocales par mois</li>}
              </ul>
              <a className="acc-btn" href="/espace">{p.price_fcfa ? "Voir dans mon espace" : "Commencer"}</a>
            </article>)}
          </div>
        </section>
        <section id="faq">
          <h2>Questions fréquentes</h2>
          {FAQ.map(([q, r]) => <details key={q}><summary>{q}</summary><p>{r}</p></details>)}
        </section>
        <section className="acc-end"><h2>Ta prochaine révision commence ici</h2><a className="acc-btn gold" href="/espace">{cta}</a></section>
      </main>
      <footer>
        <strong>KALYNO</strong>
        <a href="/legal/aide.html">Aide</a><a href="/legal/conditions.html">Conditions</a>
        <a href="/legal/confidentialite.html">Confidentialité</a><a href="/legal/suppression-compte.html">Supprimer mon compte</a>
        <span>© {new Date().getFullYear()} KALYNO</span>
      </footer>
    </div>
  );
}
