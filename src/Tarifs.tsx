import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import Durees from "./Durees";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number; generations_per_month: number; text_ai_per_month: number };
// Les formules inactives ne sont pas lisibles publiquement : valeurs de repli, remplacées par la base dès qu'elles sont actives.
const BASE: Plan[] = [
  { code: "concours_decouverte", name: "KALYNO Découverte", price_fcfa: 0, duration_days: 30, generations_per_month: 5, text_ai_per_month: 25 },
  { code: "concours_access", name: "KALYNO Access", price_fcfa: 4000, duration_days: 30, generations_per_month: 60, text_ai_per_month: 300 },
  { code: "concours_pro", name: "KALYNO Pro", price_fcfa: 6000, duration_days: 30, generations_per_month: 150, text_ai_per_month: 1200 },
];
const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} F`;

function usePlans() {
  const [live, setLive] = useState<Plan[] | null>(() => (globalThis as { __PLANS__?: Plan[] }).__PLANS__ ?? null);
  useEffect(() => {
    supabase.from("billing_plans").select("code,name,price_fcfa,duration_days,generations_per_month,text_ai_per_month").eq("is_active", true)
      .then(({ data }) => { if (data) setLive(data); });
  }, []);
  return BASE.map(b => {
    const found = live?.find(p => p.code === b.code);
    return { ...(found ?? b), available: b.price_fcfa === 0 || Boolean(found) };
  });
}

/** Version courte pour l'accueil : trois cartes et un lien vers la page Tarifs. */
export function TarifsResume() {
  const plans = usePlans();
  return (
    <>
      <div className="acc-plans">{plans.map(p => <a key={p.code} href="/tarifs">
        <span>{p.name.replace("KALYNO ", "")}</span>
        <strong>{fcfa(p.price_fcfa)}</strong>
        <small>{p.price_fcfa ? `${p.duration_days} jours` : "Gratuit"}</small>
      </a>)}</div>
      <p className="acc-sub">Pour les classes : dès 2 500 F. Le paiement par Mobile Money arrive bientôt.</p>
      <a className="acc-btn" href="/tarifs">Voir toutes les formules</a>
    </>
  );
}

export default function Tarifs({ href }: { href?: string }) {
  const plans = usePlans();
  const rows: [string, (p: Plan) => string][] = [
    ["Prix", p => p.price_fcfa ? `${fcfa(p.price_fcfa)} / ${p.duration_days} jours` : "Gratuit"],
    ["Générations d'exercices (30 jours)", p => String(p.generations_per_month)],
    ["Demandes à l'IA (30 jours)", p => p.text_ai_per_month.toLocaleString("fr-FR")],
    ["Séance vocale", p => p.price_fcfa ? "Incluse dans le crédit IA" : "Non incluse"],
  ];
  const [code, setCode] = useState("concours_access");
  const sel = plans.find(p => p.code === code)!;
  const short = (p: Plan) => p.name.replace("KALYNO ", "");
  const col = (p: Plan) => (p.code === code ? "on" : "");
  return (
    <>
      <div className="cmp">
        <div className="cmp-row">{plans.map(p => <button key={p.code} type="button" className={col(p)} aria-pressed={p.code === code} onClick={() => setCode(p.code)}>
          <span>{short(p)}</span><strong>{fcfa(p.price_fcfa)}</strong><small>{p.price_fcfa ? `${p.duration_days} jours` : "Gratuit"}</small>
        </button>)}</div>
        {rows.slice(1).map(([label, value]) => <div key={label}>
          <h3>{label}</h3>
          <div className="cmp-row">{plans.map(p => <p key={p.code} className={col(p)}>{value(p)}</p>)}</div>
        </div>)}
        <h3>Plus la durée est longue, moins tu paies</h3>
        {sel.price_fcfa ? <Durees prix={sel.price_fcfa} jours={sel.duration_days} />
          : <p>Découverte est gratuite. Touche Access ou Pro pour voir les réductions.</p>}
        <div className="cmp-cta">
          {sel.price_fcfa || !sel.available ? <span className="acc-soon">{short(sel)} : bientôt disponible</span>
            : href && <a className="acc-btn" href={href}>{sel.price_fcfa ? `Choisir ${short(sel)}` : "Commencer gratuitement"}</a>}
        </div>
      </div>
      <p className="acc-sub">Le paiement par Mobile Money n'est pas encore disponible.</p>
    </>
  );
}
