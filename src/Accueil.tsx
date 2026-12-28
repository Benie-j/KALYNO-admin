import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./accueil.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number; generations_per_month: number | null; text_ai_per_month: number | null; voice_sessions_per_month: number | null };

const SCREENS = [
  { n: "explorer", t: "Cours", d: "Des leçons qui se suivent pas à pas.", p: ["Matières, thèmes, leçons et séances", "Tu vois où tu en es", "Tu sais ce qui vient ensuite"] },
  { n: "exercices", t: "Exercices", d: "Entraîne-toi sur ce que tu viens d'apprendre.", p: ["Demande de nouveaux exercices", "Classés matière par matière", "Suis ceux qu'il te reste à relever"] },
  { n: "dojo", t: "Dojo", d: "Revois chaque notion avant de l'oublier.", p: ["Répétition espacée", "Une série à garder", "Des ceintures à gagner"] },
];
const CLASSES = [["3e", "BEPC"], ["Tle A1", "BAC"], ["Tle A2", "BAC"], ["Tle C", "BAC"], ["Tle D", "BAC"], ["CAFOP", "Concours"], ["Classe Privée", "Sur mesure"]];
const STEPS = [["Crée ton compte", "Le même sur le site et dans l'application."], ["Choisis ta classe", "Tu retrouves les matières de ton niveau."], ["Apprends puis entraîne-toi", "Une leçon, puis des exercices."], ["Reviens au Dojo", "Les notions reviennent au bon moment."]];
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
    supabase.auth.getSession().then(({ data }) => setConnected(Boolean(data.session)));
    supabase.from("billing_plans").select("code,name,price_fcfa,duration_days,generations_per_month,text_ai_per_month,voice_sessions_per_month")
      .eq("is_active", true).order("price_fcfa").then(({ data }) => setPlans(data ?? []));
  }, []);
  const [menu, setMenu] = useState(false);
  const page = window.location.pathname.replace(/\/+$/, "") || "/";
  const on = (...pages: string[]) => pages.includes(page);
  const cta = connected ? "Ouvrir mon espace" : "Commencer gratuitement";

  return (
    <div className="acc">
      <header><a className="acc-logo" href="/">KALYNO</a>
        <button className="acc-burger" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><span /><span /><span /></button>
        <nav className={menu ? "open" : ""}>{[["/", "Accueil"], ["/fonctionnalites", "Fonctionnalités"], ["/tarifs", "Tarifs"], ["/aide", "Aide"]].map(([h, t]) =>
          <a key={h} href={h} aria-current={page === h ? "page" : undefined}>{t}</a>)}</nav>
        <a className="acc-btn small" href={connected ? "/espace" : "/connexion"}>{connected ? "Mon espace" : "Se connecter"}</a>
      </header>
      <main>
        {on("/") && <section className="acc-hero">
          <div>
            <h1>Prépare ton BEPC et ton BAC <em>sans rien oublier.</em></h1>
            <p className="lead">Cours, exercices et révisions au même endroit, pour les élèves de Côte d'Ivoire.</p>
            <div className="acc-actions">
              <a className="acc-btn" href={connected ? "/espace" : "/inscription"}>{cta}</a>
              <a className="acc-btn line" href="/fonctionnalites">Voir comment ça marche</a>
            </div>
          </div>
          <Shot n="dojo" alt="Le Dojo de KALYNO" />
        </section>}
        {on("/", "/fonctionnalites") && <section>
          <h2>Trois outils pour réussir ton année</h2>
          <p className="acc-sub">Tout ce qu'il faut pour apprendre, t'entraîner et retenir.</p>
          <div className="acc-tools">{SCREENS.map(x => <article key={x.n}>
            <div className="acc-crop"><Shot n={x.n} alt={`${x.t} dans KALYNO`} /></div>
            <div className="acc-body"><h3>{x.t}</h3><p>{x.d}</p>
            <ul>{x.p.map(v => <li key={v}>{v}</li>)}</ul>
            <a className="acc-btn" href={connected ? "/espace" : "/inscription"}>Commencer</a></div>
          </article>)}</div>
        </section>}
        {on("/fonctionnalites") && <section className="acc-split">
          <div><h2>Sache si tu es prêt</h2><p>Préparation à l'examen, historique de tes réponses et cartes maîtrisées.</p></div>
          <Shot n="progression" alt="Suivi de progression dans KALYNO" />
        </section>}
        {on("/") && <section className="acc-ink">
          <h2>Quelle est ta classe ?</h2>
          <div className="acc-classes">{CLASSES.map(([c, e]) => <a key={c} href={connected ? "/espace" : "/inscription"}><strong>{c}</strong><span>{e}</span></a>)}</div>
        </section>}
        {on("/", "/fonctionnalites") && <section>
          <h2>Comment ça marche</h2>
          <ol className="acc-steps">{STEPS.map(([t, d]) => <li key={t}><strong>{t}</strong><span>{d}</span></li>)}</ol>
        </section>}
        {on("/", "/fonctionnalites") && <section className="acc-split">
          <div><h2>Essaie une question</h2><p>Une réponse, et tu as tout de suite l'explication.</p></div>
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
        {on("/", "/tarifs", "/aide") && <section id="faq" className="acc-faq">
          <h2>Questions fréquentes</h2>
          {FAQ.map(([q, r]) => <details key={q}><summary>{q}</summary><p>{r}</p></details>)}
        </section>}
        <section className="acc-end"><h2>Ta prochaine révision commence ici</h2><a className="acc-btn" href={connected ? "/espace" : "/inscription"}>{cta}</a></section>
      </main>
      <footer>
        <div><strong className="acc-logo">KALYNO</strong><p>Apprends, entraîne-toi, retiens.</p></div>
        <div><h4>Découvrir</h4><a href="/fonctionnalites">Fonctionnalités</a><a href="/tarifs">Tarifs</a><a href="/aide">Aide</a></div>
        <div><h4>Informations</h4><a href="/legal/conditions.html">Conditions</a><a href="/legal/confidentialite.html">Confidentialité</a><a href="/legal/confidentialite.html#cookies">Cookies</a><a href="/legal/suppression-compte.html">Supprimer mon compte</a></div>
        <div><h4>Contact</h4><a href="tel:+2250574420986">+225 05 74 42 09 86</a><a href="mailto:ngoranjunior945@gmail.com">ngoranjunior945@gmail.com</a></div>
        <small>© {new Date().getFullYear()} KALYNO</small>
      </footer>
    </div>
  );
}
