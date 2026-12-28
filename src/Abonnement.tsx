import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number };
type Sub = { plan_code: string; starts_at: string; ends_at: string };

const METHODS = [["wave", "Wave"], ["orange", "Orange Money"], ["mtn", "MTN MoMo"], ["moov", "Moov Money"], ["djamo", "Djamo"]];
const MONTHS = [1, 3, 9];
const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} F`;
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { dateStyle: "long" });

async function pay(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("kalyno-pay", { body });
  if (!error) return data;
  const detail = await error.context?.json?.().catch(() => null);
  throw new Error(detail?.error?.message ?? "Paiement indisponible. Réessayez.");
}

export default function Abonnement({ userId }: { userId: string }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subs, setSubs] = useState<Sub[]>([]);
  const [access, setAccess] = useState<{ access: string; renews_on: string } | null>(null);
  const [code, setCode] = useState("");
  const [months, setMonths] = useState(1);
  const [method, setMethod] = useState("wave");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const [p, s, a] = await Promise.all([
      supabase.from("billing_plans").select("code,name,price_fcfa,duration_days").eq("is_active", true).eq("audience", "concours").gt("price_fcfa", 0).order("price_fcfa"),
      supabase.from("user_subscriptions").select("plan_code,starts_at,ends_at").eq("user_id", userId).order("ends_at", { ascending: false }),
      supabase.rpc("my_ai_status"),
    ]);
    if (p.error || s.error || a.error) { setMessage("Chargement impossible. Actualisez la page."); return; }
    setPlans(p.data); setSubs(s.data); setAccess(a.data);
    setCode(c => c || p.data[0]?.code || "");
  }

  // À l'ouverture et au retour de l'application de paiement, le serveur vérifie chez Jèko.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const r = await pay({ action: "check" });
        if (!cancelled && r?.paid) setMessage("Paiement reçu. Votre formule est active.");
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

  const plan = plans.find(p => p.code === code);
  const name = (c: string) => plans.find(p => p.code === c)?.name ?? c;
  const current = subs.filter(s => new Date(s.ends_at) > new Date()).reverse();

  return (
    <>
      <section className="esp-status">
        {current.length ? current.map(s => <p key={s.starts_at}><strong>{name(s.plan_code)}</strong> du {day(s.starts_at)} au {day(s.ends_at)}.</p>)
          : access?.access === "trial" ? <>Essai gratuit jusqu'au {access.renews_on}.</>
          : access ? <>Aucune formule active. Votre compte et votre progression sont conservés.</> : <>Chargement…</>}
      </section>
      {message && <p role="alert">{message}</p>}
      {plans.length > 0 && <>
        <h2>S'abonner ou renouveler</h2>
        <label>Formule<select value={code} onChange={e => setCode(e.target.value)}>
          {plans.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
        </select></label>
        <label>Durée<select value={months} onChange={e => setMonths(Number(e.target.value))}>
          {MONTHS.map(m => <option key={m} value={m}>{m * (plan?.duration_days ?? 30)} jours</option>)}
        </select></label>
        <label>Moyen de paiement<select value={method} onChange={e => setMethod(e.target.value)}>
          {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></label>
        <button disabled={busy || !plan} onClick={submit}>{busy ? "Ouverture…" : `Payer ${fcfa((plan?.price_fcfa ?? 0) * months)}`}</button>
      </>}
    </>
  );
}
