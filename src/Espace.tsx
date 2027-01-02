import { FormEvent, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import "./accueil.css";
import "./espace.css";
import Abonnement, { type Etape } from "./Abonnement";
import Activite from "./Activite";
import BoutonInstaller, { installee } from "./installer";

const G = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.900-6.900C35.900 2.400 30.400 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500z"/>
    <path fill="#4285F4" d="M47 24.500c0-1.600-.1-3.100-.4-4.500H24v9h12.9c-.6 3-2.300 5.500-4.800 7.200l7.700 6c4.500-4.200 7.200-10.400 7.200-17.700z"/>
    <path fill="#FBBC05" d="M10.500 28.600A14.500 14.500 0 0 1 10.500 19.400l-8-6.200a24 24 0 0 0 0 21.600z"/>
    <path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z"/>
  </svg>
);

const lireEtape = (): Etape => {
  const h = location.hash.slice(1);
  return h === "formule" || h === "duree" || h === "paiement" ? h : "";
};

const PREPAS: Record<string, string> = { "bepc-3e": "BEPC (3e)", "bac-a1": "BAC Tle A1", "bac-a2": "BAC Tle A2", "bac-c": "BAC Tle C", "bac-d": "BAC Tle D", "classe-privee": "Classe Privée", cafop: "Concours CAFOP", "autres-concours": "Autres concours" };
const prepaChoisie = () => { const c = new URLSearchParams(location.search).get("prepa") ?? ""; return Object.hasOwn(PREPAS, c) ? c : ""; };

export default function Espace() {
  const [etape, setEtape] = useState<Etape>(lireEtape);
  useEffect(() => {
    const suivre = () => setEtape(lireEtape());
    addEventListener("hashchange", suivre);
    return () => removeEventListener("hashchange", suivre);
  }, []);
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(() => location.pathname.startsWith("/inscription"));
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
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

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setMessage("");
    const credentials = { email: email.trim(), password };
    const { data, error } = creating
      ? await supabase.auth.signUp({ ...credentials, options: { emailRedirectTo: `${location.origin}/espace`, ...(prepaChoisie() && { data: { preparation: prepaChoisie() } }) } })
      : await supabase.auth.signInWithPassword(credentials);
    if (error) setMessage(creating ? `Inscription impossible : ${error.message}` : "E-mail ou mot de passe incorrect, ou compte non confirmé.");
    else if (creating && !data.session) setMessage("Ouvre le lien reçu par e-mail pour confirmer ton compte.");
    setBusy(false);
  }

  async function google() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${location.origin}/espace` } });
    if (error) setMessage(`Connexion Google impossible : ${error.message}`);
  }

  async function forgot() {
    if (!email.trim()) { setMessage("Saisis d'abord ton e-mail, puis touche « Mot de passe oublié »."); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/espace` });
    setMessage(error ? "Envoi impossible pour le moment. Réessaie plus tard." : "Si un compte existe, un lien vient d'être envoyé à cette adresse.");
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setMessage(error ? `Modification impossible : ${error.message}` : "Mot de passe modifié.");
    if (!error) { setRecovery(false); setPassword(""); }
    setBusy(false);
  }

  if (!ready) return <main className="acc esp">Chargement…</main>;

  if (session && recovery) return (
    <main className="acc esp">
      <h1>Nouveau mot de passe</h1>
      <form onSubmit={changePassword}>
        <label>Mot de passe<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button disabled={busy}>Enregistrer</button>
      </form>
      {message && <p role="alert">{message}</p>}
    </main>
  );

  if (!session) return (
    <main className="acc esp esp-auth">
      <a className="acc-logo" href="/">KALYNO</a>
      <h1>{creating ? "Inscription" : "Connexion"}</h1>
      <p>{creating ? "Crée ton compte." : "Connecte-toi avec le même compte que dans l'application."}</p>
      {creating && prepaChoisie() && <p className="esp-prepa">Tu prépares : <strong>{PREPAS[prepaChoisie()]}</strong></p>}
      <form onSubmit={submit}>
        <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Mot de passe<input type={visible ? "text" : "password"} required minLength={8} autoComplete={creating ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} /></label>
        <label className="esp-voir"><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />Afficher le mot de passe</label>
        <button disabled={busy}>{creating ? "Créer mon compte" : "Me connecter"}</button>
      </form>
      <button className="esp-alt" onClick={google}><G />Continuer avec Google</button>
      {!creating && <button className="esp-link" onClick={forgot}>Mot de passe oublié</button>}
      <button className="esp-link" onClick={() => { if (!installee()) history.replaceState(null, "", creating ? "/connexion" : "/inscription"); setCreating(!creating); setMessage(""); }}>
        {creating ? "J'ai déjà un compte" : "Créer un compte"}
      </button>
      {message && <p role="alert">{message}</p>}
      <BoutonInstaller className="esp-alt" />
    </main>
  );

  return (
    <div className="acc esp-app">
      <div className="esp-bar">
        <a className="acc-logo" href="/">KALYNO</a>
        <button className="esp-link" onClick={() => supabase.auth.signOut({ scope: "local" })}>Me déconnecter</button>
      </div>
      <main className="esp-main">
        {!etape && <h1>{nickname ? `Bonjour ${nickname}` : "Mon espace"}</h1>}
        {message && <p className="esp-note" role="alert">{message}</p>}
        <Abonnement userId={userId!} streak={streak} etape={etape} />
        {!etape && <>
        <Activite userId={userId!} />
        <section className="account">
          <h3>Mon compte</h3>
          <p>{session.user.email}</p>
          {nickname !== null && <form onSubmit={saveNickname}>
            <label>Mon pseudo<input required minLength={2} maxLength={16} value={nickname} onChange={e => setNickname(e.target.value)} /></label>
            <button>Enregistrer</button>
          </form>}
        </section>
        <BoutonInstaller className="esp-alt" />
        <p className="esp-help"><a href="/aide">Centre d'aide</a> <a href="/legal/conditions.html">Conditions</a> <a href="/legal/confidentialite.html">Confidentialité</a></p>
        </>}
      </main>
    </div>
  );
}
