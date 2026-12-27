import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./accueil.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number; generations_per_month: number | null; text_ai_per_month: number | null; voice_sessions_per_month: number | null };

const SCREENS = [
  ["explorer", "Des cours qui se suivent pas à pas", "Matières, thèmes, leçons et séances : tu vois où tu en es et ce qui vient ensuite."],
  ["exercices", "Des exercices faits pour toi", "Demande de nouveaux exercices et suis ceux qu'il te reste à relever, matière par matière."],
  ["dojo", "Le Dojo, pour ne rien oublier", "La répétition espacée ramène les notions au bon moment. Garde ta série et gagne tes ceintures."],
  ["progression", "Sache si tu es prêt", "Préparation à l'examen, historique de tes réponses et cartes maîtrisées."],
];
const Shot = ({ n, alt }: { n: string; alt: string }) => <img className="acc-phone" src={`/captures/${n}.webp`} alt={alt} width={480} height={967} loading="lazy" />;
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
  const page = window.location.pathname.replace(/\/+$/, "") || "/";
  const on = (...pages: string[]) => pages.includes(page);
  const cta = connected ? "Ouvrir mon espace" : "Commencer gratuitement";

  return (
    <div className="acc">
      <header><a className="acc-logo" href="/">KALYNO</a>
        <nav>{[["/", "Accueil"], ["/fonctionnalites", "Fonctionnalités"], ["/tarifs", "Tarifs"], ["/aide", "Aide"]].map(([h, t]) =>
          <a key={h} href={h} aria-current={page === h ? "page" : undefined}>{t}</a>)}</nav>
        <a className="acc-btn small" href={connected ? "/espace" : "/connexion"}>{connected ? "Mon espace" : "Se connecter"}</a>
      </header>
      <main>
        {on("/") && <section className="acc-hero">
          <div>
            <h1>L'appli des élèves qui cartonnent au BEPC et au BAC</h1>
            <p>Apprends ton cours, entraîne-toi, puis revois chaque notion avant de l'oublier.</p>
            <a className="acc-btn gold" href={connected ? "/espace" : "/inscription"}>{cta}</a>
          </div>
          <Shot n="dojo" alt="Le Dojo dans l'application KALYNO" />
        </section>}
        {on("/", "/fonctionnalites") && SCREENS.map(([n, t, d]) => <section className="acc-row" key={n}>
          <div><h2>{t}</h2><p>{d}</p></div><Shot n={n} alt={t} />
        </section>)}
        {on("/fonctionnalites") && <section>
          <h2>Essaie une question</h2>
          <div className="acc-demo">
            <h3>Combien font 3/4 + 1/8 ?</h3>
            {["4/12", "7/8", "1/2"].map((c, i) => <button key={c} onClick={() => setAnswer(i)} className={answer === i ? (i === 1 ? "ok" : "ko") : ""}>{c}</button>)}
            <p role="status">{answer === null ? "Choisis une réponse." : answer === 1 ? "Bravo ! 3/4 = 6/8, puis 6/8 + 1/8 = 7/8." : "Pas encore. Mets d'abord les deux fractions sur 8."}</p>
          </div>
        </section>}
        {on("/", "/tarifs") && <section id="formules">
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
              <a className="acc-btn" href={connected ? "/espace" : "/inscription"}>{p.price_fcfa ? "Choisir" : "Commencer"}</a>
            </article>)}
          </div>
        </section>}
        {on("/tarifs", "/aide") && <section id="faq">
          <h2>Questions fréquentes</h2>
          {FAQ.map(([q, r]) => <details key={q}><summary>{q}</summary><p>{r}</p></details>)}
        </section>}
        <section className="acc-end"><h2>Ta prochaine révision commence ici</h2><a className="acc-btn gold" href={connected ? "/espace" : "/inscription"}>{cta}</a></section>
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
