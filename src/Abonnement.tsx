import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import Durees from "./Durees";
import { total } from "./remises";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number; generations_per_month: number; text_ai_per_month: number };
type Sub = { plan_code: string; starts_at: string; ends_at: string };
type Status = { name: string; access: "trial" | "paid" | "expired"; budget: number; remaining: number; renews_on: string };

const METHODS = [["wave", "Wave"], ["orange", "Orange Money"], ["mtn", "MTN MoMo"], ["moov", "Moov Money"], ["djamo", "Djamo"]];
const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} F`;
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

// Logo officiel posé dans public/paiement/<code>.png ; à défaut, l'initiale.
function Logo({ code, nom }: { code: string; nom: string }) {
  const [absent, setAbsent] = useState(false);
  return <i aria-hidden="true">{absent ? nom[0] : <img src={`/paiement/${code}.png`} alt="" onError={() => setAbsent(true)} />}</i>;
}

async function pay(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("kalyno-pay", { body });
  if (!error) return data;
  const detail = await error.context?.json?.().catch(() => null);
  throw new Error(detail?.error?.message ?? "Paiement indisponible. Réessayez.");
}

export type Etape = "" | "formule" | "duree" | "paiement";
const aller = (e: Etape) => { location.hash = e; };

export default function Abonnement({ userId, streak, etape }: { userId: string; streak: number | null; etape: Etape }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [subs, setSubs] = useState<Sub[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [code, setCode] = useState("");
  const [months, setMonths] = useState(1);
  const [method, setMethod] = useState("wave");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const [p, s, a] = await Promise.all([
      supabase.from("billing_plans").select("code,name,price_fcfa,duration_days,generations_per_month,text_ai_per_month").eq("is_active", true).eq("audience", "concours").gt("price_fcfa", 0).order("price_fcfa"),
      supabase.from("user_subscriptions").select("plan_code,starts_at,ends_at").eq("user_id", userId).order("ends_at", { ascending: false }),
      supabase.rpc("my_ai_status"),
    ]);
    if (p.error || s.error || a.error) { setMessage("Chargement impossible. Vérifiez votre connexion puis actualisez la page."); return; }
    setPlans(p.data); setSubs(s.data); setStatus(a.data);
    setCode(c => c || p.data[0]?.code || "");
  }

  // À l'ouverture et au retour de l'application de paiement, le serveur vérifie chez Jèko.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const r = await pay({ action: "check" });
        if (!cancelled && r?.paid) { setMessage("Paiement reçu. Votre formule est active."); history.replaceState(null, "", location.pathname); dispatchEvent(new HashChangeEvent("hashchange")); }
      } catch { /* l'état affiché reste celui de la base */ }
      if (!cancelled) await load();
    };
    void refresh();
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVisible); };
  }, [userId]);

  async function submit() {
    setBusy(true); setMessage("");
    try {
      const r = await pay({ action: "create", code, months, method });
      location.assign(r.url);
    } catch (e) {
      setMessage((e as Error).message);
      setBusy(false);
    }
  }

  const plan = plans?.find(p => p.code === code);
  const numero = etape === "formule" ? 1 : etape === "duree" ? 2 : 3;
  useEffect(() => { window.scrollTo(0, 0); }, [etape]);
  const name = (c: string) => plans?.find(p => p.code === c)?.name ?? "KALYNO";
  const lastEnd = subs.length ? subs[0].ends_at : null;
  const daysLeft = status?.access === "paid" && lastEnd ? Math.max(0, Math.ceil((new Date(lastEnd).getTime() - Date.now()) / 86400000)) : null;
  const credit = status && status.budget > 0 ? Math.round(Math.min(1, status.remaining / status.budget) * 100) : 0;

  return (
    <>
      {message && <p className="esp-note" role="alert">{message}</p>}

      {etape === "" && <>
        <section className="pass" aria-busy={!status}>
          {!status ? <p>Chargement de votre formule…</p> : <>
            <div>
              <h2>{status.name}</h2>
              <p>{status.access === "paid" && lastEnd ? `Active jusqu'au ${day(lastEnd)}`
                : status.access === "trial" ? `Se termine le ${status.renews_on}`
                : "Votre compte et votre progression sont conservés."}</p>
            </div>
            <dl>
              <div className="pass-credit">
                <dt>Crédit IA restant</dt>
                <dd>{credit} %</dd>
                <meter min={0} max={100} value={credit} aria-label="Crédit IA restant" />
              </div>
              {daysLeft !== null && <div><dt>Jours restants</dt><dd>{daysLeft}</dd></div>}
              <div><dt>Série en cours</dt><dd>{streak ?? 0} j</dd></div>
            </dl>
          </>}
        </section>

        {plans && plans.length === 0 && <p className="esp-note">Aucune formule n'est en vente pour le moment.</p>}
        {plans && plans.length > 0 && <button className="suite" onClick={() => aller("formule")}>{subs.length ? "Renouveler ou changer de formule" : "S'abonner"}</button>}
      </>}

      {etape !== "" && !plans && <p>Chargement des formules…</p>}

      {etape !== "" && plan && <div className="etapes">
        <button className="esp-link" onClick={() => history.back()}>Retour</button>
        <ol className="fil">{["Formule", "Durée", "Paiement"].map((l, i) => <li key={l} className={i + 1 < numero ? "fait" : i + 1 === numero ? "ici" : ""} aria-current={i + 1 === numero ? "step" : undefined}>{l}</li>)}</ol>

        <div className="billet" aria-live="polite">
          <div>
            <span>Ton pass KALYNO</span>
            <strong>{plan.name.replace("KALYNO ", "")}</strong>
            <span>{etape === "formule" ? `${plan.duration_days} jours` : `${months * plan.duration_days} jours`}{etape === "paiement" && `, ${METHODS.find(m => m[0] === method)?.[1]}`}</span>
          </div>
          <div className="billet-prix">
            <strong>{fcfa(etape === "formule" ? plan.price_fcfa : total(plan.price_fcfa, months))}</strong>
            <span>{fcfa(Math.ceil((etape === "formule" ? plan.price_fcfa : total(plan.price_fcfa, months)) / ((etape === "formule" ? 1 : months) * plan.duration_days)))} par jour</span>
          </div>
        </div>

        {etape === "formule" && <>
          <h2>Choisis ta formule</h2>
          <div className="offers">{plans!.map(p => <label key={p.code} className="offer">
            <input type="radio" name="plan" checked={code === p.code} onChange={() => setCode(p.code)} />
            <strong>{p.name.replace("KALYNO ", "")}</strong>
            <b>{fcfa(p.price_fcfa)}<small> / {p.duration_days} jours</small></b>
            <ul>
              <li>{p.generations_per_month} générations d'exercices</li>
              <li>{p.text_ai_per_month.toLocaleString("fr-FR")} demandes à l'IA</li>
              <li>Séances vocales sur le crédit IA</li>
            </ul>
          </label>)}</div>
          <div className="barre"><button className="suite" onClick={() => aller("duree")}>Choisir la durée</button></div>
        </>}

        {etape === "duree" && <>
          <h2>Choisis la durée</h2>
          <Durees prix={plan.price_fcfa} jours={plan.duration_days} mois={months} choisir={setMonths} />
          <div className="barre"><button className="suite" onClick={() => aller("paiement")}>Choisir le paiement</button></div>
        </>}

        {etape === "paiement" && <>
          <h2>Choisis ton moyen de paiement</h2>
          <div className="moyens">{METHODS.map(([v, l]) => <label key={v} className={`moyen m-${v}`}>
            <input type="radio" name="method" checked={method === v} onChange={() => setMethod(v)} />
            <Logo code={v} nom={l} />
            <span>{l}</span>
          </label>)}</div>
          <p className="rassure">Ta formule s'active dès que Jèko confirme le paiement.</p>
          <div className="barre"><button className="suite" disabled={busy} onClick={submit}>{busy ? "Ouverture du paiement…" : `Payer ${fcfa(total(plan.price_fcfa, months))}`}</button></div>
        </>}
      </div>}

      {etape === "" && subs.length > 0 && <section className="history">
        <h3>Mes abonnements</h3>
        <ul>{subs.map(s => <li key={s.starts_at}>
          <strong>{name(s.plan_code)}</strong>
          <span>du {day(s.starts_at)} au {day(s.ends_at)}</span>
          <em className={new Date(s.ends_at) >= new Date() && new Date(s.starts_at) <= new Date() ? "actif" : ""}>{new Date(s.ends_at) < new Date() ? "Terminé" : new Date(s.starts_at) > new Date() ? "À venir" : "En cours"}</em>
        </li>)}</ul>
      </section>}
    </>
  );
}
