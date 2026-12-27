import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import "./espace.css";

type Plan = { code: string; name: string; price_fcfa: number; duration_days: number };
type Sub = { plan_code: string; starts_at: string; ends_at: string };

const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} F`;
const G = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.900-6.900C35.900 2.400 30.400 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500z"/>
    <path fill="#4285F4" d="M47 24.500c0-1.600-.1-3.100-.4-4.500H24v9h12.9c-.6 3-2.300 5.500-4.800 7.200l7.700 6c4.500-4.200 7.200-10.400 7.200-17.700z"/>
    <path fill="#FBBC05" d="M10.500 28.600A14.500 14.500 0 0 1 10.500 19.400l-8-6.200a24 24 0 0 0 0 21.600z"/>
    <path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z"/>
  </svg>
);
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { dateStyle: "long" });

export default function Espace() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(() => location.pathname.startsWith("/inscription"));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<Sub | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const userId = session?.user.id;
  useEffect(() => { if (userId && location.pathname !== "/espace") history.replaceState(null, "", "/espace" + location.search + location.hash); }, [userId]);
  const [streak, setStreak] = useState<number | null>(null);
  const [nickname, setNickname] = useState<string | null>(null);

  useEffect(() => {
    setStreak(null); setNickname(null);
    if (!userId) return;
    let cancelled = false;
    supabase.from("student_streaks").select("streak").eq("user_id", userId).maybeSingle()
      .then(({ data }) => { if (!cancelled) setStreak(data?.streak ?? null); });
    supabase.from("student_profiles").select("nickname").eq("user_id", userId).maybeSingle()
      .then(({ data }) => { if (!cancelled) setNickname(data?.nickname ?? null); });
    return () => { cancelled = true; };
  }, [userId]);

  async function saveNickname(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("student_profiles").update({ nickname: nickname?.trim() }).eq("user_id", userId!);
    setMessage(error ? "Le pseudo n'a pas pu être enregistré." : "Pseudo enregistré.");
  }

  useEffect(() => {
    document.title = "KALYNO — Mon espace";
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((event, s) => { setSession(s); if (event === "PASSWORD_RECOVERY") setRecovery(true); });
    const params = new URLSearchParams(location.hash.slice(1) || location.search);
    const failure = params.get("error_description");
    if (failure) setMessage(`La connexion n'a pas abouti : ${failure}`);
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

  async function forgot() {
    if (!email.trim()) { setMessage("Saisissez d'abord votre e-mail, puis touchez « Mot de passe oublié »."); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/espace` });
    setMessage(error ? "Envoi impossible pour le moment. Réessayez plus tard." : "Si un compte existe, un lien vient d'être envoyé à cette adresse.");
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setMessage(error ? `Modification impossible : ${error.message}` : "Mot de passe modifié.");
    if (!error) { setRecovery(false); setPassword(""); }
    setBusy(false);
  }

  if (!ready) return <main className="esp">Chargement…</main>;

  if (session && recovery) return (
    <main className="esp">
      <h1>Nouveau mot de passe</h1>
      <form onSubmit={changePassword}>
        <label>Mot de passe<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button disabled={busy}>Enregistrer</button>
      </form>
      {message && <p role="alert">{message}</p>}
    </main>
  );

  if (!session) return (
    <main className="esp">
      <a href="/">Retour à l'accueil</a>
      <h1>KALYNO</h1>
      <p>{creating ? "Créez votre compte élève." : "Connectez-vous avec le même compte que dans l'application."}</p>
      <form onSubmit={submit}>
        <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Mot de passe<input type="password" required minLength={8} autoComplete={creating ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button disabled={busy}>{creating ? "Créer mon compte" : "Me connecter"}</button>
      </form>
      <button className="esp-alt" onClick={google}><G />Continuer avec Google</button>
      {!creating && <button className="esp-link" onClick={forgot}>Mot de passe oublié</button>}
      <button className="esp-link" onClick={() => { history.replaceState(null, "", creating ? "/connexion" : "/inscription"); setCreating(!creating); setMessage(""); }}>
        {creating ? "J'ai déjà un compte" : "Créer un compte"}
      </button>
      {message && <p role="alert">{message}</p>}
    </main>
  );

  const current = plans.find(p => p.code === sub?.plan_code);
  return (
    <main className="esp">
      <a href="/">Retour à l'accueil</a>
      <h1>{nickname ? `Bonjour ${nickname}` : "Mon espace"}</h1>
      <p>{session.user.email}</p>
      {message && <p role="alert">{message}</p>}
      {loaded && <>
        <section className="esp-status">
          {sub ? <>Formule <strong>{current?.name ?? sub.plan_code}</strong> active jusqu'au {day(sub.ends_at)}.</>
               : <>Aucun abonnement payant actif.</>}
        </section>
        <div className="esp-stats">
          <section><strong>{streak ?? 0}</strong>jour(s) de série</section>
          <section><strong>{sub ? Math.ceil((new Date(sub.ends_at).getTime() - Date.now()) / 86400000) : 0}</strong>jour(s) d'abonnement</section>
        </div>
        {nickname !== null && <form onSubmit={saveNickname}>
          <label>Mon pseudo<input required maxLength={30} value={nickname} onChange={e => setNickname(e.target.value)} /></label>
          <button>Enregistrer</button>
        </form>}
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
