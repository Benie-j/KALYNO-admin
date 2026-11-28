import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity, AlertCircle, AlertTriangle, Bell, BookOpen, CheckCircle2, ChevronRight, Cloud, Cpu, Database,
  Dumbbell, FileText, Flag, Flame, GraduationCap, Info, MinusCircle, RefreshCw, Repeat, Sparkles,
  Target, UserCheck, Users, XCircle
} from "lucide-react";
import { supabase } from "./lib/supabase";
import { getPlatformHealth } from "./lib/platformApi";
import { MathHtml } from "./MathField";
import "./overview.css";

/* ------------------------------------------------------------------------------------------------
   Vue générale : AUCUNE donnée en dur. Tout vient de Supabase :
   - admin_dashboard_stats()    élèves, apprentissage, contenu, signalements, courbe 14 jours
   - admin_students_overview()  derniers élèves actifs (pseudo, classe, série…)
   - admin_hard_cards()         cartes les plus oubliées
   - admin_system_status()      retour système : génération, IA, push, cron, incidents
   - admin_content_health()     contrôles de cohérence du contenu (app + site)
   + sondes en direct : latence de la base et état de la Platform API.
   Chaque source est indépendante : si l'une échoue, le reste de l'écran continue de fonctionner.
   ------------------------------------------------------------------------------------------------ */

export type OverviewTarget =
  | "courses" | "levels" | "banners" | "motivation" | "faq" | "reports" | "errors" | "pushes"
  | "generation" | "aiusage" | "platformapi" | "freeexercises" | "themes";
const TARGETS: OverviewTarget[] = ["courses", "levels", "banners", "motivation", "faq", "reports", "errors", "pushes", "generation", "aiusage", "platformapi", "freeexercises", "themes"];
const asTarget = (value: string): OverviewTarget | null => (TARGETS as string[]).includes(value) ? value as OverviewTarget : null;

type Stats = {
  generated_at: string; content_version: number | null;
  students: { total: number; new_7d: number; active_today: number; active_7d: number; streaks_active: number; best_streak: number };
  learning: { reviews_7d: number; success_rate_7d: number | null; dojo_attempts_7d: number; lessons_completed_7d: number; sessions_completed_7d: number };
  content: {
    subjects: number; chapters_published: number; chapters_draft: number; sessions_hidden: number; capsules: number; cards: number;
    challenges_published: number; challenges_draft: number; banners_active: number; quotes_active: number; coach_messages_active: number; faq: number;
  };
  reports: { pending: number; in_review: number };
  students_by_level: { level_id: string; label: string; students: number }[];
  daily: { day: string; events: number; students: number }[];
};
type System = {
  generated_at: string;
  content: { version: number; updated_at: string } | null;
  database: { size_bytes: number };
  cron: { name: string; schedule: string; active: boolean; last_run_at: string | null; last_status: string | null }[];
  generation: {
    runs_24h: number; failed_24h: number; runs_7d: number; failed_7d: number;
    last_run_at: string | null; last_success_at: string | null; last_failure_at: string | null; events_24h: Record<string, number>;
  };
  ai: {
    calls_24h: number; errors_24h: number; calls_7d: number; errors_7d: number; avg_duration_ms_7d: number | null; tokens_7d: number;
    last_call_at: string | null; last_error_at: string | null; error_codes_7d: Record<string, number>;
  };
  push: { accepted_7d: number; failed_7d: number; accepted_24h: number; failed_24h: number; last_sent_at: string | null; last_failed_at: string | null };
  reports: { pending: number; in_review: number; oldest_pending_at: string | null };
  incidents: { source: "generation" | "ia" | "push"; code: string; message: string; at: string }[];
};
type Check = { id: string; severity: "warning" | "info"; section: string; label: string; hint: string; count: number; items: { id: string; label: string }[] };
type Health = { generated_at: string; checks: Check[] };
type HardCard = { card_id: string; front: string; kind: string; chapter_title: string; subject_name: string; reviews: number; forgotten: number; forget_rate: number };
type StudentRow = {
  user_id: string; nickname: string | null; level_id: string | null; joined_at: string; streak: number;
  last_activity_at: string | null; reviews_total: number; reviews_7d: number; success_rate: number | null; lessons_completed: number; sessions_completed: number;
};
type Probe = { ok: boolean; ms: number; detail?: string; version?: string };
type Level = "ok" | "warn" | "down" | "idle";
type Service = { id: string; icon: ReactNode; name: string; level: Level; headline: string; detail: string; target?: OverviewTarget };

type Loaded = {
  stats: Stats | null; system: System | null; health: Health | null; hard: HardCard[] | null; students: StudentRow[] | null;
  db: Probe | null; api: Probe | null; at: number;
};
const EMPTY: Loaded = { stats: null, system: null, health: null, hard: null, students: null, db: null, api: null, at: 0 };

const REFRESH_MS = 60_000;
const n = (v: number | null | undefined) => (v ?? 0).toLocaleString("fr-FR");
/** Décimale à la française (47,1) ; entiers sans virgule. */
const dec = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const pct = (num: number, den: number) => den > 0 ? Math.round((100 * num) / den) : 0;
const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return "jamais";
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "à l’instant";
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}
const bytes = (b: number) => b >= 1e9 ? `${(b / 1e9).toFixed(1)} Go` : `${Math.max(1, Math.round(b / 1e6))} Mo`;
const errMsg = (e: unknown) => e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
const missingRpc = (m: string) => /could not find the function|PGRST202|does not exist/i.test(m);
const cronLabel = (s: string) => s === "15 * * * *" ? "toutes les heures (à :15)" : s;

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(missingRpc(error.message)
    ? `Fonction ${name} absente : applique la migration KALYNO/supabase/migrations/20261128_admin_overview_rpcs.sql.`
    : error.message);
  return data as T;
}
async function timed(run: () => Promise<{ detail?: string; version?: string } | void>): Promise<Probe> {
  const t = performance.now();
  try { const extra = (await run()) || {}; return { ok: true, ms: Math.round(performance.now() - t), ...extra }; }
  catch (e) { return { ok: false, ms: Math.round(performance.now() - t), detail: errMsg(e) }; }
}

/** Statut de chaque service. Seuils volontairement simples et expliqués dans `detail`. */
function buildServices(system: System | null, db: Probe | null, api: Probe | null, now: number): Service[] {
  const out: Service[] = [];
  if (db) out.push({
    id: "db", icon: <Database size={17} />, name: "Base de données",
    level: !db.ok ? "down" : db.ms >= 1500 ? "warn" : "ok",
    headline: !db.ok ? "Injoignable" : `${db.ms} ms`,
    detail: !db.ok ? (db.detail ?? "Requête en échec") : system ? `Temps de réponse mesuré à l’instant · ${bytes(system.database.size_bytes)} stockés` : "Temps de réponse mesuré à l’instant"
  });
  if (api) out.push({
    id: "api", icon: <Cloud size={17} />, name: "Platform API",
    level: !api.ok ? "down" : api.ms >= 3000 ? "warn" : "ok",
    headline: !api.ok ? "Indisponible" : `${api.ms} ms`,
    detail: !api.ok ? (api.detail ?? "Aucune réponse") : `Version ${api.version ?? "inconnue"} · ${api.detail ?? "répond normalement"}`, target: "platformapi"
  });
  if (system) {
    const g = system.generation;
    const job = system.cron.find(c => /generation/i.test(c.name)) ?? system.cron[0];
    const failedAfterSuccess = !!g.last_failure_at && (!g.last_success_at || g.last_failure_at > g.last_success_at);
    let level: Level = "ok";
    if (g.runs_24h === 0 && g.runs_7d === 0) level = "idle";
    else if (failedAfterSuccess || job?.last_status === "failed") level = "down";
    else if (g.failed_24h > 0 || (job && !job.active) || (g.runs_24h === 0)) level = "warn";
    out.push({
      id: "gen", icon: <Sparkles size={17} />, name: "Génération d’exercices", level,
      headline: g.runs_24h > 0 ? `${g.runs_24h - g.failed_24h}/${g.runs_24h} réussies (24 h)` : "Aucune exécution (24 h)",
      detail: [
        g.failed_24h > 0 ? `${g.failed_24h} échec(s)` : null,
        `dernier succès ${ago(g.last_success_at, now)}`,
        job ? `${job.active ? "planifiée" : "PLANIFICATION INACTIVE"} ${cronLabel(job.schedule)}` : "aucune tâche planifiée trouvée"
      ].filter(Boolean).join(" · "), target: "generation"
    });
    const a = system.ai;
    const rate = pct(a.errors_24h, a.calls_24h);
    out.push({
      id: "ai", icon: <Cpu size={17} />, name: "Correction IA",
      level: a.calls_24h === 0 ? "idle" : rate >= 30 ? "down" : a.errors_24h > 0 ? "warn" : "ok",
      headline: a.calls_24h > 0 ? `${a.calls_24h - a.errors_24h}/${a.calls_24h} réussis (24 h)` : "Aucun appel (24 h)",
      detail: [
        `${a.errors_7d} erreur(s) sur ${a.calls_7d} appel(s) en 7 j`,
        a.avg_duration_ms_7d ? `${(a.avg_duration_ms_7d / 1000).toFixed(1)} s en moyenne` : null,
        a.last_error_at ? `dernière erreur ${ago(a.last_error_at, now)}` : null
      ].filter(Boolean).join(" · "), target: "aiusage"
    });
    const p = system.push;
    const total24 = p.accepted_24h + p.failed_24h;
    out.push({
      id: "push", icon: <Bell size={17} />, name: "Notifications push",
      level: p.accepted_7d + p.failed_7d === 0 ? "idle" : total24 > 0 && pct(p.failed_24h, total24) >= 50 ? "down" : p.failed_24h > 0 ? "warn" : "ok",
      headline: `${p.accepted_7d} acceptée(s) · ${p.failed_7d} échec(s) (7 j)`,
      detail: `dernier envoi ${ago(p.last_sent_at, now)}${p.last_failed_at ? ` · dernier échec ${ago(p.last_failed_at, now)}` : ""}`, target: "pushes"
    });
    if (system.content) out.push({
      id: "sync", icon: <Activity size={17} />, name: "Synchronisation de l’application",
      level: "ok", headline: `Version ${n(system.content.version)}`,
      detail: `contenu modifié ${ago(system.content.updated_at, now)} · l’app se met à jour dès qu’elle lit cette version`
    });
  }
  return out;
}

const LEVEL_META: Record<Level, { label: string; icon: ReactNode }> = {
  ok: { label: "Opérationnel", icon: <CheckCircle2 size={15} /> },
  warn: { label: "À surveiller", icon: <AlertTriangle size={15} /> },
  down: { label: "Incident", icon: <XCircle size={15} /> },
  idle: { label: "Inactif", icon: <MinusCircle size={15} /> }
};

export default function OverviewDashboard({ onNavigate }: { onNavigate: (target: OverviewTarget) => void }) {
  const [data, setData] = useState<Loaded>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(Date.now());
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true);
    const [stats, system, health, hard, students, db, api] = await Promise.allSettled([
      rpc<Stats>("admin_dashboard_stats"),
      rpc<System>("admin_system_status"),
      rpc<Health>("admin_content_health"),
      rpc<HardCard[]>("admin_hard_cards", { p_limit: 5, p_min_reviews: 3 }),
      rpc<StudentRow[]>("admin_students_overview", { p_limit: 8 }),
      timed(async () => { const r = await supabase.from("content_meta").select("version").eq("id", 1).maybeSingle(); if (r.error) throw r.error; }),
      timed(async () => { const h = await getPlatformHealth(); return { version: h.version, detail: h.status === "ok" ? "répond normalement" : `statut « ${h.status} »` }; })
    ]);
    const val = <T,>(r: PromiseSettledResult<T>): T | null => r.status === "fulfilled" ? r.value : null;
    const errs: Record<string, string> = {};
    const note = (k: string, r: PromiseSettledResult<unknown>) => { if (r.status === "rejected") errs[k] = errMsg(r.reason); };
    note("stats", stats); note("system", system); note("health", health); note("hard", hard); note("students", students);
    setErrors(errs);
    setData(prev => ({
      // En cas d'échec ponctuel on garde la dernière valeur connue plutôt que de vider l'écran.
      stats: val(stats) ?? prev.stats, system: val(system) ?? prev.system, health: val(health) ?? prev.health,
      hard: val(hard) ?? prev.hard, students: val(students) ?? prev.students,
      db: val(db), api: val(api), at: Date.now()
    }));
    setTick(Date.now()); setLoading(false); inFlight.current = false;
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);
  // Rafraîchit les « il y a … » sans refaire d'appel réseau.
  useEffect(() => { const t = window.setInterval(() => setTick(Date.now()), 30_000); return () => window.clearInterval(t); }, []);

  const { stats, system, health, hard, students, db, api } = data;
  const now = tick;
  const services = useMemo(() => buildServices(system, db, api, now), [system, db, api, now]);
  const levelLabel = useMemo(() => new Map((stats?.students_by_level ?? []).map(l => [l.level_id, l.label])), [stats]);
  const warnChecks = (health?.checks ?? []).filter(c => c.severity === "warning" && c.count > 0);
  const okChecks = (health?.checks ?? []).filter(c => c.count === 0).length;
  const down = services.filter(s => s.level === "down");
  const warn = services.filter(s => s.level === "warn");
  const pendingReports = stats?.reports.pending ?? system?.reports.pending ?? 0;
  const inReview = stats?.reports.in_review ?? system?.reports.in_review ?? 0;
  const attention = down.length + warn.length + warnChecks.length + (pendingReports > 0 ? 1 : 0);
  const global: "ok" | "warn" | "down" | "load" = !stats && !system && loading ? "load" : down.length > 0 ? "down" : attention > 0 ? "warn" : "ok";

  const todo: { key: string; level: "down" | "warn" | "info"; label: string; count?: number; target: OverviewTarget }[] = [];
  down.forEach(s => todo.push({ key: `d-${s.id}`, level: "down", label: `${s.name} : ${s.headline}`, target: s.target ?? "errors" }));
  if (pendingReports > 0) todo.push({ key: "rep", level: "warn", label: "Signalements d’élèves à traiter", count: pendingReports, target: "reports" });
  warn.forEach(s => todo.push({ key: `w-${s.id}`, level: "warn", label: `${s.name} : à surveiller`, target: s.target ?? "errors" }));
  warnChecks.forEach(c => { const t = asTarget(c.section); if (t) todo.push({ key: c.id, level: "warn", label: c.label, count: c.count, target: t }); });
  if (inReview > 0) todo.push({ key: "rev", level: "info", label: "Signalements en cours d’examen", count: inReview, target: "reports" });
  const draftCheck = health?.checks.find(c => c.id === "chapters_draft");
  if (draftCheck && draftCheck.count > 0) todo.push({ key: "draft", level: "info", label: draftCheck.label, count: draftCheck.count, target: "courses" });

  const daily = stats?.daily ?? [];
  const maxEvents = Math.max(1, ...daily.map(d => d.events));
  const maxStudents = Math.max(1, ...daily.map(d => d.students));
  const totalEvents14 = daily.reduce((a, d) => a + d.events, 0);
  const W = 420, H = 190, padL = 30, padB = 26, padT = 12, padR = 8;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const bw = daily.length ? innerW / daily.length : 0;
  const y = (v: number, max: number) => padT + innerH - (v / max) * innerH;
  const weekday = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", timeZone: "UTC" }).replace(".", "");
  const dayNum = (d: string) => d.slice(8, 10);

  const syncedAgo = data.at ? ago(new Date(data.at).toISOString(), now) : "…";
  const banner = {
    load: { cls: "load", icon: <RefreshCw size={22} />, title: "Chargement des données…", text: "Lecture de la base Supabase en cours." },
    ok: { cls: "ok", icon: <CheckCircle2 size={22} />, title: "Tout fonctionne normalement", text: `Services opérationnels, aucun point bloquant. ${okChecks} contrôle(s) de contenu au vert.` },
    warn: { cls: "warn", icon: <AlertTriangle size={22} />, title: `${attention} point(s) d’attention`, text: "Rien n’est cassé, mais certains éléments méritent ton attention (voir « À traiter »)." },
    down: { cls: "down", icon: <XCircle size={22} />, title: `Incident : ${down.map(s => s.name).join(", ")}`, text: "Au moins un service est en échec. Détails dans « Retour système »." }
  }[global];

  return (
    <section className="page ov">
      <div className="welcome-row">
        <div>
          <div className="eyebrow">CENTRE DE CONTRÔLE</div>
          <h2>Vue générale</h2>
          <p>État de l’application, du site et du backend, lu en direct dans Supabase. Aucune valeur n’est saisie à la main.</p>
        </div>
        <div className="ov-head-actions">
          <span className="ov-sync"><span className={`online-dot ${loading ? "ov-pulse" : ""}`} /> Mis à jour {syncedAgo} · auto 60 s</span>
          <button className="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "ov-spin" : ""} /> Actualiser</button>
        </div>
      </div>

      <div className={`ov-banner ${banner.cls}`} role="status" aria-live="polite">
        <div className="ov-banner-icon">{banner.icon}</div>
        <div><strong>{banner.title}</strong><p>{banner.text}</p></div>
      </div>

      {Object.keys(errors).length > 0 && <div className="ov-errors" role="alert">
        <AlertCircle size={16} />
        <div>{Object.entries(errors).map(([k, m]) => <p key={k}><b>{k} :</b> {m}</p>)}</div>
      </div>}

      {/* ---- Indicateurs clés ---- */}
      <div className="ov-kpis">
        <Kpi icon={<Users />} tone="blue" label="Élèves inscrits" value={stats ? n(stats.students.total) : "—"} sub={stats ? `+${n(stats.students.new_7d)} cette semaine` : ""} />
        <Kpi icon={<UserCheck />} tone="green" label="Actifs aujourd’hui" value={stats ? n(stats.students.active_today) : "—"} sub={stats ? `${n(stats.students.active_7d)} sur 7 jours` : ""} />
        <Kpi icon={<Repeat />} tone="violet" label="Révisions (7 j)" value={stats ? n(stats.learning.reviews_7d) : "—"} sub={stats ? `${n(stats.learning.dojo_attempts_7d)} tentatives Dojo` : ""} />
        <Kpi icon={<Target />} tone="teal" label="Réussite (7 j)" value={stats?.learning.success_rate_7d != null ? `${dec(stats.learning.success_rate_7d)} %` : "—"} sub="« Su » + « Trop facile »" />
        <Kpi icon={<Flame />} tone="amber" label="Séries actives" value={stats ? n(stats.students.streaks_active) : "—"} sub={stats ? `Record en cours : ${n(stats.students.best_streak)} j` : ""} />
        <Kpi icon={<GraduationCap />} tone="rose" label="Leçons terminées (7 j)" value={stats ? n(stats.learning.lessons_completed_7d) : "—"} sub={stats ? `${n(stats.learning.sessions_completed_7d)} séances terminées` : ""} />
        <Kpi icon={<BookOpen />} tone="blue" label="Leçons publiées" value={stats ? n(stats.content.chapters_published) : "—"} sub={stats ? `${n(stats.content.chapters_draft)} en brouillon` : ""} />
        <Kpi icon={<FileText />} tone="violet" label="Cartes & blocs" value={stats ? n(stats.content.cards) : "—"} sub={stats ? `${n(stats.content.capsules)} blocs de cours` : ""} />
      </div>

      {/* ---- Activité + À traiter ---- */}
      <div className="ov-grid ov-g-2">
        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Activité des élèves</h3><p>14 derniers jours · révisions et tentatives Dojo, élèves distincts</p></div>
            <span className="ov-legend"><i className="bar" /> Actions <i className="dot" /> Élèves actifs</span></div>
          {stats && daily.length > 0 && totalEvents14 > 0 ? (
            <div className="ov-chart">
              <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Activité sur 14 jours : ${n(totalEvents14)} actions au total, maximum ${n(maxEvents)} en une journée.`}>
                {[0, .5, 1].map(f => <g key={f}>
                  <line x1={padL} x2={W - padR} y1={padT + innerH * (1 - f)} y2={padT + innerH * (1 - f)} className="grid" />
                  <text x={padL - 5} y={padT + innerH * (1 - f) + 3} textAnchor="end" className="axis">{Math.round(maxEvents * f)}</text>
                </g>)}
                {daily.map((d, i) => {
                  const x = padL + i * bw;
                  return <g key={d.day}>
                    <rect x={x + bw * .18} width={bw * .64} y={y(d.events, maxEvents)} height={Math.max(0, padT + innerH - y(d.events, maxEvents))} rx="3" className="bar">
                      <title>{`${weekday(d.day)} ${dayNum(d.day)} : ${d.events} action(s), ${d.students} élève(s)`}</title>
                    </rect>
                    {(i % 2 === 0 || i === daily.length - 1) && <text x={x + bw / 2} y={H - 8} textAnchor="middle" className="axis">{dayNum(d.day)}</text>}
                  </g>;
                })}
                <polyline fill="none" className="line" points={daily.map((d, i) => `${padL + i * bw + bw / 2},${y(d.students, maxStudents)}`).join(" ")} />
                {daily.map((d, i) => <circle key={d.day} cx={padL + i * bw + bw / 2} cy={y(d.students, maxStudents)} r="3" className="dot" />)}
              </svg>
            </div>
          ) : <div className="empty-state"><div className="empty-icon"><Activity size={21} /></div><p>{stats ? "Aucune activité d’élève sur les 14 derniers jours." : "Données d’activité indisponibles."}</p></div>}
        </article>

        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>À traiter</h3><p>Ce qui demande une action de ta part</p></div>
            {todo.length > 0 && <span className="ov-count">{todo.length}</span>}</div>
          {todo.length === 0
            ? <div className="empty-state"><div className="empty-icon ok"><CheckCircle2 size={21} /></div><p>{stats || system ? "Rien en attente. Tout est à jour." : "Chargement…"}</p></div>
            : <ul className="ov-list">{todo.map(t => <li key={t.key}>
              <button onClick={() => onNavigate(t.target)} className={`ov-row ${t.level}`}>
                <span className="ov-row-ico">{t.level === "down" ? <XCircle size={16} /> : t.level === "warn" ? <AlertTriangle size={16} /> : <Info size={16} />}</span>
                <span className="ov-row-txt">{t.label}</span>
                {t.count != null && <b className="ov-badge">{n(t.count)}</b>}
                <ChevronRight size={15} className="ov-chev" />
              </button></li>)}</ul>}
        </article>
      </div>

      {/* ---- Retour système ---- */}
      <div className="section-heading"><div><h3>Retour système</h3><p>Santé du backend, des automatisations et des envois, avec les derniers incidents.</p></div>
        <button className="secondary" onClick={() => onNavigate("errors")}>Journaux détaillés <ChevronRight size={14} /></button></div>
      <div className="ov-grid ov-g-sys">
        <article className="panel ov-panel">
          {services.length === 0
            ? <div className="empty-state"><div className="empty-icon"><Activity size={21} /></div><p>{loading ? "Vérification des services…" : "Aucun état système disponible."}</p></div>
            : <ul className="ov-services">{services.map(s => <li key={s.id} className={`ov-service ${s.level}`}>
              <span className="ov-service-ico">{s.icon}</span>
              <div className="ov-service-main">
                <div className="ov-service-top"><strong>{s.name}</strong><span className={`ov-state ${s.level}`}>{LEVEL_META[s.level].icon}{LEVEL_META[s.level].label}</span></div>
                <div className="ov-service-head">{s.headline}</div>
                <small>{s.detail}</small>
              </div>
              {s.target && <button className="ov-go" onClick={() => onNavigate(s.target!)} aria-label={`Ouvrir : ${s.name}`}><ChevronRight size={16} /></button>}
            </li>)}</ul>}
        </article>
        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Derniers incidents</h3><p>Génération, IA et notifications · 30 jours</p></div></div>
          {!system ? <div className="empty-state"><p>{errors.system ? "Retour système indisponible (voir l’alerte ci-dessus)." : "Chargement…"}</p></div>
            : system.incidents.length === 0
              ? <div className="empty-state"><div className="empty-icon ok"><CheckCircle2 size={21} /></div><p>Aucun incident enregistré ces 30 derniers jours.</p></div>
              : <ul className="ov-incidents">{system.incidents.map((i, k) => <li key={`${i.at}-${k}`}>
                <span className={`ov-src ${i.source}`}>{i.source === "ia" ? "IA" : i.source === "push" ? "Push" : "Génération"}</span>
                <div><strong title={i.code}>{i.code}</strong><small>{i.message}</small></div>
                <time dateTime={i.at} title={new Date(i.at).toLocaleString("fr-FR")}>{ago(i.at, now)}</time>
              </li>)}</ul>}
        </article>
      </div>

      {/* ---- Santé du contenu + Catalogue ---- */}
      <div className="ov-grid ov-g-2">
        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Santé du contenu</h3><p>Cohérence de ce qui est servi à l’application et au site</p></div>
            {health && <span className="ov-count ok">{okChecks}/{health.checks.length} OK</span>}</div>
          {!health ? <div className="empty-state"><p>{errors.health ? "Contrôles indisponibles (voir l’alerte ci-dessus)." : "Chargement…"}</p></div>
            : health.checks.filter(c => c.count > 0).length === 0
              ? <div className="empty-state"><div className="empty-icon ok"><CheckCircle2 size={21} /></div><p>Tous les contrôles sont au vert.</p></div>
              : <ul className="ov-checks">{[...health.checks].filter(c => c.count > 0)
                .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "warning" ? -1 : 1)).map(c => {
                  const t = asTarget(c.section);
                  return <li key={c.id} className={c.severity}>
                    <div className="ov-check-top">
                      <span className="ov-row-ico">{c.severity === "warning" ? <AlertTriangle size={15} /> : <Info size={15} />}</span>
                      <div><strong>{c.label}</strong><small>{c.hint}</small></div>
                      <b className="ov-badge">{n(c.count)}</b>
                      {t && <button className="ov-go" onClick={() => onNavigate(t)} aria-label={`Corriger : ${c.label}`}><ChevronRight size={16} /></button>}
                    </div>
                    {c.items.length > 0 && <div className="ov-chips">{c.items.map(it => <span key={it.id} className="ov-chip"><MathHtml text={it.label} /></span>)}{c.count > c.items.length && <span className="ov-chip more">+{c.count - c.items.length}</span>}</div>}
                  </li>;
                })}</ul>}
        </article>

        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Catalogue & surfaces publiques</h3><p>Ce que les élèves voient dans l’application et sur le site</p></div></div>
          {!stats ? <div className="empty-state"><p>{errors.stats ? "Statistiques indisponibles." : "Chargement…"}</p></div> : <div className="ov-surfaces">
            <Surface label="Leçons publiées" value={stats.content.chapters_published} sub={`${n(stats.content.chapters_draft)} brouillon(s)`} onClick={() => onNavigate("courses")} />
            <Surface label="Disciplines" value={stats.content.subjects} sub="toutes classes" onClick={() => onNavigate("levels")} />
            <Surface label="Défis publiés" value={stats.content.challenges_published} sub={`${n(stats.content.challenges_draft)} brouillon(s)`} onClick={() => onNavigate("courses")} />
            <Surface label="Séances masquées" value={stats.content.sessions_hidden} sub="dans l’ensemble du catalogue" onClick={() => onNavigate("courses")} neutral />
            <Surface label="Bannières « À la une »" value={stats.content.banners_active} sub="actives dans Explorer" onClick={() => onNavigate("banners")} emptyHint />
            <Surface label="Citations du jour" value={stats.content.quotes_active} sub="actives à l’accueil" onClick={() => onNavigate("motivation")} emptyHint />
            <Surface label="Messages du coach" value={stats.content.coach_messages_active} sub="actifs à l’accueil" onClick={() => onNavigate("motivation")} emptyHint />
            <Surface label="Questions FAQ" value={stats.content.faq} sub="centre d’aide app & site" onClick={() => onNavigate("faq")} emptyHint />
          </div>}
        </article>
      </div>

      {/* ---- Élèves ---- */}
      <div className="ov-grid ov-g-3">
        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Élèves par classe</h3><p>Répartition actuelle</p></div></div>
          {!stats ? <div className="empty-state"><p>Chargement…</p></div> : stats.students_by_level.length === 0
            ? <div className="empty-state"><p>Aucun élève inscrit.</p></div>
            : <ul className="ov-bars">{stats.students_by_level.map(l => {
              const max = Math.max(1, ...stats.students_by_level.map(x => x.students));
              return <li key={l.level_id}><div className="ov-bar-top"><span>{l.label}</span><b>{n(l.students)}</b></div>
                <div className="ov-bar-track"><div className="ov-bar-fill" style={{ width: `${pct(l.students, max)}%` }} /></div></li>;
            })}</ul>}
        </article>

        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Cartes les plus oubliées</h3><p>Au moins 3 révisions · à retravailler</p></div></div>
          {!hard ? <div className="empty-state"><p>{errors.hard ? "Indisponible." : "Chargement…"}</p></div> : hard.length === 0
            ? <div className="empty-state"><div className="empty-icon ok"><CheckCircle2 size={21} /></div><p>Aucune carte ne pose problème pour l’instant.</p></div>
            : <ul className="ov-hard">{hard.map(c => <li key={c.card_id}>
              <div className="ov-hard-q"><MathHtml text={c.front} /></div>
              <small>{c.subject_name} · <MathHtml text={c.chapter_title} /></small>
              <div className="ov-hard-meta"><b className={c.forget_rate >= 60 ? "bad" : ""}>{dec(c.forget_rate)} % oubliée</b><span>{c.forgotten}/{c.reviews} révisions</span></div>
            </li>)}</ul>}
        </article>

        <article className="panel ov-panel">
          <div className="panel-heading"><div><h3>Élèves récents</h3><p>Triés par dernière activité</p></div></div>
          {!students ? <div className="empty-state"><p>{errors.students ? "Indisponible." : "Chargement…"}</p></div> : students.length === 0
            ? <div className="empty-state"><p>Aucun élève inscrit.</p></div>
            : <ul className="ov-students">{students.map(s => <li key={s.user_id}>
              <span className="ov-avatar">{(s.nickname || "É").trim().charAt(0).toUpperCase()}</span>
              <div className="ov-stu-main"><strong>{s.nickname || "Élève sans pseudo"}</strong>
                <small>{(s.level_id && levelLabel.get(s.level_id)) || s.level_id || "Classe non définie"} · {s.last_activity_at ? `actif ${ago(s.last_activity_at, now)}` : `inscrit ${ago(s.joined_at, now)}, jamais actif`}</small></div>
              <div className="ov-stu-meta">{s.streak > 0 && <span title="Série en cours"><Flame size={12} /> {s.streak}</span>}<span title="Révisions sur 7 jours">{n(s.reviews_7d)} rév.</span></div>
            </li>)}</ul>}
        </article>
      </div>

      {/* ---- Raccourcis ---- */}
      <div className="section-heading"><div><h3>Accès rapides</h3></div></div>
      <div className="ov-quick">
        <QuickLink icon={<BookOpen />} label="Cours & leçons" onClick={() => onNavigate("courses")} />
        <QuickLink icon={<Dumbbell />} label="Exercices libres" onClick={() => onNavigate("freeexercises")} />
        <QuickLink icon={<Sparkles />} label="Explorer · À la une" onClick={() => onNavigate("banners")} />
        <QuickLink icon={<Bell />} label="Notifications push" onClick={() => onNavigate("pushes")} />
        <QuickLink icon={<Cpu />} label="Génération IA" onClick={() => onNavigate("generation")} />
        <QuickLink icon={<Flag />} label="Signalements" badge={pendingReports} onClick={() => onNavigate("reports")} />
      </div>
    </section>
  );
}

function Kpi({ icon, tone, label, value, sub }: { icon: ReactNode; tone: string; label: string; value: string; sub: string }) {
  return <article className="ov-kpi"><div className={`stat-icon ${tone}`}>{icon}</div><div className="stat-label">{label}</div><div className="ov-kpi-value">{value}</div><div className="stat-detail">{sub || "\u00a0"}</div></article>;
}
function Surface({ label, value, sub, onClick, emptyHint, neutral }: { label: string; value: number; sub: string; onClick: () => void; emptyHint?: boolean; neutral?: boolean }) {
  const empty = !!emptyHint && value === 0;
  return <button className={`ov-surface ${empty ? "empty" : ""} ${neutral ? "neutral" : ""}`} onClick={onClick}>
    <span>{label}</span><b>{n(value)}</b><small>{empty ? "vide : à renseigner" : sub}</small></button>;
}
function QuickLink({ icon, label, onClick, badge }: { icon: ReactNode; label: string; onClick: () => void; badge?: number }) {
  return <button className="ov-quick-link" onClick={onClick}>{icon}<span>{label}</span>{!!badge && <b className="ov-badge">{badge}</b>}<ChevronRight size={14} /></button>;
}
