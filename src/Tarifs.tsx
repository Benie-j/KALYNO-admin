import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number; generations_per_month: number; text_ai_per_month: number };
// Les formules inactives ne sont pas lisibles publiquement : valeurs de repli, remplacées par la base dès qu'elles sont actives.
const BASE: Plan[] = [
  { code: "concours_decouverte", name: "KALYNO Découverte", price_fcfa: 0, duration_days: 30, generations_per_month: 5, text_ai_per_month: 25 },
  { code: "concours_access", name: "KALYNO Access", price_fcfa: 100, duration_days: 30, generations_per_month: 60, text_ai_per_month: 300 },
  { code: "concours_pro", name: "KALYNO Pro", price_fcfa: 6000, duration_days: 30, generations_per_month: 150, text_ai_per_month: 1200 },
];
const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} F`;

export default function Tarifs({ href }: { href?: string }) {
  const [live, setLive] = useState<Plan[] | null>(null);
  useEffect(() => {
    supabase.from("billing_plans").select("code,name,price_fcfa,duration_days,generations_per_month,text_ai_per_month").eq("is_active", true)
      .then(({ data }) => setLive(data));
  }, []);
  const plans = BASE.map(b => {
    const found = live?.find(p => p.code === b.code);
    return { ...(found ?? b), available: b.price_fcfa === 0 || Boolean(found) };
  });
  const rows: [string, (p: Plan) => string][] = [
    ["Prix", p => p.price_fcfa ? `${fcfa(p.price_fcfa)} / ${p.duration_days} jours` : "Gratuit"],
    ["Générations d'exercices (30 jours)", p => String(p.generations_per_month)],
    ["Demandes à l'IA (30 jours)", p => p.text_ai_per_month.toLocaleString("fr-FR")],
    ["Séance vocale", p => p.price_fcfa ? "Incluse dans le crédit IA" : "Non incluse"],
  ];
  return (
    <>
      <div className="acc-grid">{plans.map(p => <article key={p.code}>
        <h3>{p.name}</h3>
        <p className="price">{fcfa(p.price_fcfa)}</p>
        <p>{p.price_fcfa ? `pour ${p.duration_days} jours` : "pour commencer"}</p>
        <ul>{rows.slice(1).map(([label, value]) => <li key={label}>{label} : {value(p)}</li>)}</ul>
        {!p.available ? <span className="acc-soon">Bientôt disponible</span>
          : href && <a className="acc-btn" href={href}>{p.price_fcfa ? "Choisir" : "Commencer"}</a>}
      </article>)}</div>
      <div className="acc-table"><table>
        <thead><tr><th scope="col">Comparer</th>{plans.map(p => <th scope="col" key={p.code}>{p.name.replace("KALYNO ", "")}</th>)}</tr></thead>
        <tbody>{rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th>{plans.map(p => <td key={p.code}>{value(p)}</td>)}</tr>)}</tbody>
      </table></div>
      <p className="acc-sub">Le paiement en ligne par Mobile Money est en préparation.</p>
    </>
  );
}
