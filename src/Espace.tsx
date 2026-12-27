import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import "./espace.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number };
type Sub = { plan_code: string; starts_at: string; ends_at: string };

const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} F`;
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { dateStyle: "long" });

export default function Espace() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<Sub | null>(null);
  const [loaded, setLoaded] = useState(false);
  const userId = session?.user.id;

  useEffect(() => {
    document.title = "KALYNO — Mon espace";
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    setLoaded(false); setSub(null);
    if (!userId) return;
    let cancelled = false;
    (async () => {
      const [p, s] = await Promise.all([
        supabase.from("billing_plans").select("code,name,price_fcfa,duration_days").eq("is_active", true).order("price_fcfa"),
        supabase.from("user_subscriptions").select("plan_code,starts_at,ends_at").eq("user_id", userId)
          .lte("starts_at", new Date().toISOString()).gt("ends_at", new Date().toISOString())
          .order("ends_at", { ascending: false }).limit(1),
      ]);
      if (cancelled) return;
      if (p.error || s.error) { setMessage("Chargement impossible. Vérifiez votre connexion puis actualisez la page."); return; }
      setPlans(p.data); setSub(s.data[0] ?? null); setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [userId]);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setMessage("");
    const credentials = { email: email.trim(), password };
    const { data, error } = creating
      ? await supabase.auth.signUp({ ...credentials, options: { emailRedirectTo: `${location.origin}/espace` } })
      : await supabase.auth.signInWithPassword(credentials);
    if (error) setMessage(creating ? `Inscription impossible : ${error.message}` : "E-mail ou mot de passe incorrect, ou compte non confirmé.");
    else if (creating && !data.session) setMessage("Ouvrez le lien reçu par e-mail pour confirmer votre compte.");
    setBusy(false);
  }

  async function google() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${location.origin}/espace` } });
    if (error) setMessage(`Connexion Google impossible : ${error.message}`);
  }

  if (!ready) return <main className="esp">Chargement…</main>;

  if (!session) return (
    <main className="esp">
      <h1>KALYNO</h1>
      <p>{creating ? "Créez votre compte élève." : "Connectez-vous avec le même compte que dans l'application."}</p>
      <form onSubmit={submit}>
        <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Mot de passe<input type="password" required minLength={8} autoComplete={creating ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button disabled={busy}>{creating ? "Créer mon compte" : "Me connecter"}</button>
      </form>
      <button className="esp-alt" onClick={google}>Continuer avec Google</button>
      <button className="esp-link" onClick={() => { setCreating(!creating); setMessage(""); }}>
        {creating ? "J'ai déjà un compte" : "Créer un compte"}
      </button>
      {message && <p role="alert">{message}</p>}
    </main>
  );

  const current = plans.find(p => p.code === sub?.plan_code);
  return (
    <main className="esp">
      <h1>Mon espace</h1>
      <p>{session.user.email}</p>
      {message && <p role="alert">{message}</p>}
      {loaded && <>
        <section className="esp-status">
          {sub ? <>Formule <strong>{current?.name ?? sub.plan_code}</strong> active jusqu'au {day(sub.ends_at)}.</>
               : <>Aucun abonnement payant actif.</>}
        </section>
        <h2>Formules</h2>
        {plans.map(p => (
          <section key={p.code} className="esp-plan">
            <h3>{p.name}</h3>
            <p>{p.price_fcfa ? `${fcfa(p.price_fcfa)} pour ${p.duration_days} jours` : "Gratuit"}</p>
            {p.price_fcfa > 0 && <button disabled>Paiement bientôt disponible</button>}
          </section>
        ))}
      </>}
      <button className="esp-link" onClick={() => supabase.auth.signOut({ scope: "local" })}>Me déconnecter</button>
    </main>
  );
}
