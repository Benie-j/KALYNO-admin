import BoutonApp from "./BoutonApp";
import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./accueil.css";
import Tarifs from "./Tarifs";
import TarifsClasses from "./TarifsClasses";

const SCREENS = [
  { n: "explorer", t: "Cours", d: "Reprends là où tu t'es arrêté.", p: ["Tes matières, leçon par leçon", "Ta progression dans chaque matière", "Un bouton pour continuer ta leçon"] },
  { n: "exercices", t: "Exercices", d: "Des défis corrigés par KALYNO.", p: ["Demande de nouveaux exercices", "Chaque réponse est analysée", "Une compétition chaque semaine"] },
  { n: "dojo", t: "Dojo", d: "Le Dojo t'interroge sur tes leçons. Les Exercices, eux, te font appliquer.", p: ["Des questions de cours sur chaque leçon", "Des QCM, puis des réponses courtes à écrire quand tu progresses", "La répétition espacée repose chaque question avant que tu l'oublies", "Une série à garder et des ceintures à gagner"] },
];
const PREPARATIONS = [
  { titre: "Examens scolaires", choix: [["3e", "BEPC"], ["Tle A1", "BAC"], ["Tle A2", "BAC"], ["Tle C", "BAC"], ["Tle D", "BAC"], ["Classe Privée", "Sur mesure"]] },
  { titre: "Concours", choix: [["CAFOP", "Concours"], ["Autres concours", "À choisir dans l'application"]] },
];
const HEADS: Record<string, [string, string]> = {
  "/fonctionnalites": ["Fonctionnalités", "Cours, exercices, Dojo et suivi : ce que KALYNO fait pour toi."],
  "/tarifs": ["Tarifs", "Commence gratuitement, puis choisis la formule qui te convient."],
  "/aide": ["Aide", "Les réponses à tes questions, et comment nous joindre."],
};
const STEPS = [["Crée ton compte", "Le même sur le site et dans l'application."], ["Choisis ta préparation", "Examen scolaire ou concours : tu retrouves tes matières."], ["Apprends puis entraîne-toi", "Une leçon, puis des exercices."], ["Reviens au Dojo", "Les questions de cours reviennent au bon moment."]];
const Shot = ({ n, alt, tete }: { n: string; alt: string; tete?: boolean }) => <img className="acc-phone" src={`/captures/${n}.webp`} alt={alt} width={480} height={967} loading={tete ? "eager" : "lazy"} fetchPriority={tete ? "high" : "auto"} decoding="async" />;
const FAQ = [
  ["Faut-il un autre compte que celui de l'application ?", "Non, c'est le même compte."],
  ["Que devient ma progression à la fin d'un abonnement ?", "Ton compte et ta progression sont conservés."],
  ["Peut-on déjà payer en ligne ?", "Pas encore. Le paiement par Mobile Money est en préparation."],
  ["Comment supprimer mon compte ?", "Utilise le lien « Supprimer mon compte » en bas de page."],
];

// Contenu visible qui reprend les recherches des élèves et candidats.
const REVISIONS = [
  ["Comment réviser le BEPC en classe de 3e ?", "Suis tes cours de 3e leçon par leçon, fais des exercices corrigés, puis reviens au Dojo pour retenir avant l'examen du BEPC."],
  ["Comment préparer le BAC en Terminale A1, A2, C ou D ?", "Choisis ta série pour retrouver tes matières, révise tes leçons de Terminale et entraîne-toi avec des exercices en ligne avant le BAC."],
  ["Comment se préparer au concours CAFOP ?", "Choisis la préparation CAFOP, apprends avec les questions de cours et les QCM, et suis ta préparation au concours."],
  ["Peut-on réviser sur son téléphone ?", "Oui. KALYNO propose des cours, des exercices et des révisions sur téléphone avec son application, et sur le site avec le même compte."],
];

export default function Accueil() {
  const [connected, setConnected] = useState(false);
  const [answer, setAnswer] = useState<number | null>(null);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setConnected(Boolean(data.session)));
  }, []);
  const [learners, setLearners] = useState(0);
  useEffect(() => { supabase.rpc("learner_count").then(({ data }) => setLearners(Number(data) || 0)); }, []);
  // Questions gérées dans l'administration : la page Aide sert au site comme à l'application.
  const [faq, setFaq] = useState<{ category: string; question: string; answer: string }[]>(
    () => (globalThis as { __FAQ__?: { category: string; question: string; answer: string }[] }).__FAQ__ ?? []);
  useEffect(() => {
    if (window.location.pathname.replace(/\/+$/, "") !== "/aide") return;
    supabase.from("faq_items").select("category,question,answer").order("order_index").order("question")
      .then(({ data }) => { if (data) setFaq(data); });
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
        {HEADS[page] && <div className="acc-head"><h1>{HEADS[page][0]}</h1><p>{HEADS[page][1]}</p></div>}
        {on("/") && <section className="acc-hero">
          <div>
            <h1>Prépare ton BEPC, ton BAC ou ton concours <em>sans rien oublier.</em></h1>
            <p className="lead">Cours, exercices et révisions au même endroit, pour les élèves et les candidats aux concours en Côte d'Ivoire.</p>
            <div className="acc-actions">
              <a className="acc-btn" href={connected ? "/espace" : "/inscription"}>{cta}</a>
              <a className="acc-btn line" href="/fonctionnalites">Voir comment ça marche</a>
            </div>
            <BoutonApp />
            {learners > 0 && <p className="acc-nb"><strong>+{learners.toLocaleString("fr-FR")}</strong> apprenants</p>}
          </div>
          <Shot n="progression" alt="Ma progression dans KALYNO : taux de rétention et préparation à l'examen" tete />
        </section>}
        {on("/") && <section className="acc-split">
          <div><h2>Pour ton examen ou ton concours</h2><p>Que tu sois en 3e, en Terminale ou candidat à un concours, révise à ton rythme depuis ton téléphone.</p></div>
          <figure className="acc-photo">
            <img src="/illustrations/apprenants.webp" alt="Trois jeunes révisent ensemble avec un téléphone et des cahiers" width={960} height={720} loading="lazy" decoding="async" />
          </figure>
        </section>}
        {on("/", "/fonctionnalites") && <section>
          <h2>Trois outils pour réussir ton examen ou ton concours</h2>
          <p className="acc-sub">Tout ce qu'il faut pour apprendre, t'entraîner et retenir.</p>
          <div className="acc-tools">{SCREENS.map(x => <article key={x.n}>
            <div className="acc-crop"><Shot n={x.n} alt={`${x.t} dans KALYNO`} /></div>
            <div className="acc-body"><h3>{x.t}</h3><p>{x.d}</p>
            <ul>{x.p.map(v => <li key={v}>{v}</li>)}</ul>
            <a className="acc-btn" href={connected ? "/espace" : "/inscription"}>Commencer</a></div>
          </article>)}</div>
        </section>}
        {on("/", "/fonctionnalites") && <section className="acc-split">
          <div><h2>Ton accueil te dit quoi faire</h2><p>Ta série de jours, ta session du jour, le compte à rebours avant la composition et ta progression, sur un seul écran.</p></div>
          <Shot n="accueil" alt="Série, session du jour et compte à rebours dans KALYNO" />
        </section>}
        {on("/", "/fonctionnalites") && <section className="acc-split">
          <div><h2>Des leçons faites pour être lues</h2><p>Titres clairs, propriétés et exemples bien séparés, formules mathématiques lisibles. Tu règles le texte à ton goût.</p></div>
          <Shot n="lecon" alt="Leçon de mathématiques dans KALYNO" />
        </section>}
        {on("/", "/fonctionnalites") && <section className="acc-split">
          <div><h2>Explique à KALYNO</h2><p>Si tu sais l'expliquer, tu l'as compris. KALYNO joue un camarade qui n'a pas compris la leçon : tu lui réponds à voix haute, puis tu reçois un bilan de ce qui est clair et de ce qu'il faut relire.</p></div>
          <Shot n="expliquer" alt="Écran Explique à KALYNO dans l'application" />
        </section>}
        {on("/fonctionnalites") && <section className="acc-split">
          <div><h2>Sache si tu es prêt</h2><p>Préparation à l'examen ou au concours, historique de tes réponses et cartes maîtrisées.</p></div>
          <Shot n="progression" alt="Suivi de progression dans KALYNO" />
        </section>}
        {on("/") && <section className="acc-ink">
          <h2>Que prépares-tu ?</h2>
          {PREPARATIONS.map(g => <div key={g.titre}>
            <h3>{g.titre}</h3>
            <div className="acc-classes">{g.choix.map(([c, e]) => <a key={c} href={connected ? "/espace" : "/inscription"}><strong>{c}</strong><span>{e}</span></a>)}</div>
          </div>)}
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
        {on("/") && <section className="acc-faq">
          <h2>Réviser en Côte d'Ivoire avec KALYNO</h2>
          {REVISIONS.map(([q, r]) => <details key={q}><summary>{q}</summary><p>{r}</p></details>)}
        </section>}
        {on("/", "/tarifs") && <section id="formules">
          <h2>Choisis ta formule</h2>
          <h3>Pour les concours</h3>
          <Tarifs href={connected ? "/espace" : "/inscription"} />
          <TarifsClasses />
        </section>}
        {on("/", "/tarifs", "/aide") && <section id="faq" className="acc-faq">
          <h2>Questions fréquentes</h2>
          {on("/aide") && faq.length > 0
            ? [...new Set(faq.map(f => f.category))].map(c => <div key={c}>
                <h3>{c}</h3>
                {faq.filter(f => f.category === c).map(f => <details key={f.question}><summary>{f.question}</summary><p>{f.answer}</p></details>)}
              </div>)
            : FAQ.map(([q, r]) => <details key={q}><summary>{q}</summary><p>{r}</p></details>)}
        </section>}
        {on("/aide") && <section className="acc-ink"><h2>Nous contacter</h2>
          <div className="acc-classes"><a href="tel:+2250574420986"><strong>Téléphone</strong><span>+225 05 74 42 09 86</span></a>
            <a href="mailto:ngoranjunior945@gmail.com"><strong>E-mail</strong><span>ngoranjunior945@gmail.com</span></a>
            <a href="/legal/suppression-compte.html"><strong>Mon compte</strong><span>Le supprimer</span></a></div>
        </section>}
        <section className="acc-end"><h2>Ta prochaine révision commence ici</h2><a className="acc-btn" href={connected ? "/espace" : "/inscription"}>{cta}</a></section>
      </main>
      <footer>
        <div><strong className="acc-logo">KALYNO</strong><p>Apprends, entraîne-toi, retiens.</p></div>
        <div><h4>Découvrir</h4><a href="/fonctionnalites">Fonctionnalités</a><a href="/tarifs">Tarifs</a><a href="/aide">Aide</a></div>
        <div><h4>Informations</h4><a href="/legal/conditions.html">Conditions</a><a href="/legal/confidentialite.html">Confidentialité</a><a href="/legal/confidentialite.html#cookies">Cookies</a><a href="/legal/suppression-compte.html">Supprimer mon compte</a></div>
        <div><h4>Contact</h4><a href="tel:+2250574420986">+225 05 74 42 09 86</a><a href="mailto:ngoranjunior945@gmail.com">ngoranjunior945@gmail.com</a></div>
        <small suppressHydrationWarning>© {new Date().getFullYear()} KALYNO</small>
      </footer>
    </div>
  );
}
