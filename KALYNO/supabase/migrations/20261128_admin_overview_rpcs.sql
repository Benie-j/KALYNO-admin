-- KALYNO admin · Vue générale : retour système + santé du contenu
-- Migration ADDITIVE : crée deux fonctions en lecture seule. Aucune table ni politique RLS modifiée.
-- Même modèle que admin_dashboard_stats / admin_students_overview : SECURITY DEFINER, search_path vide,
-- garde is_admin(), et aucune donnée personnelle (pas d'user_id, pas de contenu d'élève) dans les réponses.
--
-- Retour arrière : drop function public.admin_system_status(); drop function public.admin_content_health();

create or replace function public.admin_system_status()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_now timestamptz := pg_catalog.now();
  v_cron jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  -- Tâches planifiées (pg_cron) : facultatif, on ne casse jamais la réponse si l'extension est absente.
  begin
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', j.jobname,
      'schedule', j.schedule,
      'active', j.active,
      'last_run_at', r.start_time,
      'last_status', r.status
    ) order by j.jobname), '[]'::jsonb)
    into v_cron
    from cron.job j
    left join lateral (
      select d.start_time, d.status
      from cron.job_run_details d
      where d.jobid = j.jobid
      order by d.start_time desc
      limit 1
    ) r on true;
  exception when others then
    v_cron := '[]'::jsonb;
  end;

  return jsonb_build_object(
    'generated_at', v_now,
    'content', (
      select jsonb_build_object('version', m.version, 'updated_at', m.updated_at)
      from public.content_meta m where m.id = 1
    ),
    'database', jsonb_build_object(
      'size_bytes', pg_catalog.pg_database_size(pg_catalog.current_database())
    ),
    'cron', v_cron,
    'generation', jsonb_build_object(
      'runs_24h',   (select count(*) from public.generation_runs where created_at >= v_now - interval '24 hours'),
      'failed_24h', (select count(*) from public.generation_runs where status = 'failed' and created_at >= v_now - interval '24 hours'),
      'runs_7d',    (select count(*) from public.generation_runs where created_at >= v_now - interval '7 days'),
      'failed_7d',  (select count(*) from public.generation_runs where status = 'failed' and created_at >= v_now - interval '7 days'),
      'last_run_at',     (select max(created_at) from public.generation_runs),
      'last_success_at', (select max(coalesce(completed_at, created_at)) from public.generation_runs where status = 'succeeded'),
      'last_failure_at', (select max(created_at) from public.generation_runs where status = 'failed'),
      'events_24h', (
        select coalesce(jsonb_object_agg(t.event_type, t.n), '{}'::jsonb)
        from (
          select event_type, count(*) as n
          from public.generation_run_events
          where created_at >= v_now - interval '24 hours'
            and event_type in ('generation_failed', 'provider_failed', 'validation_failed', 'targeted_repair_validation_failed')
          group by event_type
        ) t
      )
    ),
    'ai', jsonb_build_object(
      'calls_24h',  (select count(*) from public.ai_usage_logs where created_at >= v_now - interval '24 hours'),
      'errors_24h', (select count(*) from public.ai_usage_logs where status = 'error' and created_at >= v_now - interval '24 hours'),
      'calls_7d',   (select count(*) from public.ai_usage_logs where created_at >= v_now - interval '7 days'),
      'errors_7d',  (select count(*) from public.ai_usage_logs where status = 'error' and created_at >= v_now - interval '7 days'),
      'avg_duration_ms_7d', (
        select round(avg(duration_ms))::int from public.ai_usage_logs
        where status = 'success' and duration_ms is not null and created_at >= v_now - interval '7 days'
      ),
      'tokens_7d', (select coalesce(sum(total_tokens), 0) from public.ai_usage_logs where created_at >= v_now - interval '7 days'),
      'last_call_at',  (select max(created_at) from public.ai_usage_logs),
      'last_error_at', (select max(created_at) from public.ai_usage_logs where status = 'error'),
      'error_codes_7d', (
        select coalesce(jsonb_object_agg(t.code, t.n), '{}'::jsonb)
        from (
          select coalesce(error_code, 'inconnu') as code, count(*) as n
          from public.ai_usage_logs
          where status = 'error' and created_at >= v_now - interval '7 days'
          group by 1
        ) t
      )
    ),
    'push', jsonb_build_object(
      'accepted_7d', (select count(*) from public.push_delivery_events where fcm_status = 'accepted' and created_at >= v_now - interval '7 days'),
      'failed_7d',   (select count(*) from public.push_delivery_events where fcm_status = 'failed' and created_at >= v_now - interval '7 days'),
      'accepted_24h', (select count(*) from public.push_delivery_events where fcm_status = 'accepted' and created_at >= v_now - interval '24 hours'),
      'failed_24h',   (select count(*) from public.push_delivery_events where fcm_status = 'failed' and created_at >= v_now - interval '24 hours'),
      'last_sent_at',   (select max(created_at) from public.push_delivery_events where fcm_status = 'accepted'),
      'last_failed_at', (select max(created_at) from public.push_delivery_events where fcm_status = 'failed')
    ),
    'reports', jsonb_build_object(
      'pending', (select count(*) from public.reports where status = 'PENDING'),
      'in_review', (select count(*) from public.reports where status = 'IN_REVIEW'),
      'oldest_pending_at', (select min(created_at) from public.reports where status = 'PENDING')
    ),
    -- Derniers incidents toutes sources confondues (30 jours, 12 lignes). Messages tronqués, aucun identifiant d'élève.
    'incidents', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'source', i.source, 'code', i.code, 'message', i.message, 'at', i.at
      ) order by i.at desc), '[]'::jsonb)
      from (
        select * from (
          select 'generation'::text as source,
                 coalesce(e.error_code, e.event_type) as code,
                 left(coalesce(e.error_message, e.event_type), 220) as message,
                 e.created_at as at
          from public.generation_run_events e
          where e.event_type in ('generation_failed', 'provider_failed', 'validation_failed', 'targeted_repair_validation_failed')
            and e.created_at >= v_now - interval '30 days'
          union all
          select 'ia'::text,
                 coalesce(a.error_code, 'inconnu'),
                 left(a.action || ' · ' || a.model, 220),
                 a.created_at
          from public.ai_usage_logs a
          where a.status = 'error' and a.created_at >= v_now - interval '30 days'
          union all
          select 'push'::text,
                 'fcm',
                 left(coalesce(p.fcm_error, p.title), 220),
                 p.created_at
          from public.push_delivery_events p
          where p.fcm_status = 'failed' and p.created_at >= v_now - interval '30 days'
        ) u
        order by u.at desc
        limit 12
      ) i
    )
  );
end;
$function$;

create or replace function public.admin_content_health()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if not public.is_admin() then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'generated_at', pg_catalog.now(),
    'checks', jsonb_build_array(

      -- 1. Leçons publiées sans aucun bloc de cours : l'élève ouvre une leçon vide.
      (select jsonb_build_object(
        'id', 'chapters_no_blocks', 'severity', 'warning', 'section', 'courses',
        'label', 'Leçons publiées sans bloc de cours',
        'hint', 'Visibles par les élèves mais vides.',
        'count', (select count(*) from public.chapters c where c.status = 'published'
                  and not exists (select 1 from public.capsules k where k.chapter_id = c.id)),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.title)), '[]'::jsonb) from (
                  select c.id, c.title from public.chapters c where c.status = 'published'
                  and not exists (select 1 from public.capsules k where k.chapter_id = c.id)
                  order by c.updated_at desc limit 5) x))),

      -- 2. Leçons publiées sans exercice : pas de révision possible.
      (select jsonb_build_object(
        'id', 'chapters_no_exercises', 'severity', 'info', 'section', 'courses',
        'label', 'Leçons publiées sans exercice',
        'hint', 'Aucune carte à réviser pour ces leçons.',
        'count', (select count(*) from public.chapters c where c.status = 'published'
                  and not exists (select 1 from public.cards k where k.chapter_id = c.id)),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.title)), '[]'::jsonb) from (
                  select c.id, c.title from public.chapters c where c.status = 'published'
                  and not exists (select 1 from public.cards k where k.chapter_id = c.id)
                  order by c.updated_at desc limit 5) x))),

      -- 3. Brouillons en attente de publication.
      (select jsonb_build_object(
        'id', 'chapters_draft', 'severity', 'info', 'section', 'courses',
        'label', 'Leçons en brouillon',
        'hint', 'Non visibles par les élèves tant qu''elles ne sont pas publiées.',
        'count', (select count(*) from public.chapters where status = 'draft'),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.title)), '[]'::jsonb) from (
                  select id, title from public.chapters where status = 'draft' order by updated_at desc limit 5) x))),

      -- 4. Séances masquées dans une leçon publiée.
      (select jsonb_build_object(
        'id', 'sessions_hidden', 'severity', 'info', 'section', 'courses',
        'label', 'Séances masquées dans des leçons publiées',
        'hint', 'Cachées aux élèves : volontaire ?',
        'count', (select count(*) from public.lesson_sessions s join public.chapters c on c.id = s.chapter_id
                  where not s.is_available and c.status = 'published'),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.title)), '[]'::jsonb) from (
                  select s.id, s.title from public.lesson_sessions s join public.chapters c on c.id = s.chapter_id
                  where not s.is_available and c.status = 'published' order by s.created_at desc limit 5) x))),

      -- 5. Classes actives sans aucune discipline active : l'élève de cette classe n'a rien à étudier.
      (select jsonb_build_object(
        'id', 'levels_no_subjects', 'severity', 'warning', 'section', 'levels',
        'label', 'Classes actives sans discipline',
        'hint', 'Un élève de cette classe ne voit aucun cours.',
        'count', (select count(*) from public.levels l where l.is_active
                  and not exists (select 1 from public.subjects s where s.level_id = l.id and s.is_active)),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.label)), '[]'::jsonb) from (
                  select l.id, l.label from public.levels l where l.is_active
                  and not exists (select 1 from public.subjects s where s.level_id = l.id and s.is_active)
                  order by l.position limit 5) x))),

      -- 6. Élèves rattachés à une classe désactivée.
      (select jsonb_build_object(
        'id', 'students_inactive_level', 'severity', 'warning', 'section', 'levels',
        'label', 'Élèves rattachés à une classe désactivée',
        'hint', 'Ils n''ont plus de contenu pour leur classe.',
        'count', (select count(*) from public.profiles p join public.levels l on l.id = p.level_id
                  where p.role = 'student' and not l.is_active),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.label || ' · ' || x.n || ' élève(s)')), '[]'::jsonb) from (
                  select l.id, l.label, count(*) as n from public.profiles p join public.levels l on l.id = p.level_id
                  where p.role = 'student' and not l.is_active group by l.id, l.label order by n desc limit 5) x))),

      -- 7. Classes actives sans date d'examen : le compte à rebours de l'accueil est vide.
      (select jsonb_build_object(
        'id', 'levels_no_exam_date', 'severity', 'info', 'section', 'motivation',
        'label', 'Classes actives sans date d''examen',
        'hint', 'Pas de compte à rebours sur l''accueil de l''application.',
        'count', (select count(*) from public.levels l where l.is_active
                  and not exists (select 1 from public.exam_dates e where e.level_id = l.id)),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.label)), '[]'::jsonb) from (
                  select l.id, l.label from public.levels l where l.is_active
                  and not exists (select 1 from public.exam_dates e where e.level_id = l.id)
                  order by l.position limit 5) x))),

      -- 8. Bannières « À la une » actives dont la leçon cible n'est pas publiée.
      (select jsonb_build_object(
        'id', 'banners_broken', 'severity', 'warning', 'section', 'banners',
        'label', 'Bannières actives pointant vers une leçon non publiée',
        'hint', 'Le bouton de la bannière mène à un contenu inaccessible.',
        'count', (select count(*) from public.explorer_banners b join public.chapters c on c.id = b.chapter_id
                  where b.is_active and c.status <> 'published'),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.title)), '[]'::jsonb) from (
                  select b.id, b.title from public.explorer_banners b join public.chapters c on c.id = b.chapter_id
                  where b.is_active and c.status <> 'published' order by b.position limit 5) x))),

      -- 9. Signalements en attente depuis plus de 3 jours.
      (select jsonb_build_object(
        'id', 'reports_stale', 'severity', 'warning', 'section', 'reports',
        'label', 'Signalements en attente depuis plus de 3 jours',
        'hint', 'Des élèves attendent une réponse.',
        'count', (select count(*) from public.reports where status = 'PENDING' and created_at < pg_catalog.now() - interval '3 days'),
        'items', '[]'::jsonb)),

      -- 10-12. Contenus d'accueil de l'application et du centre d'aide : vide = surface muette.
      (select jsonb_build_object(
        'id', 'no_quotes', 'severity', 'info', 'section', 'motivation',
        'label', 'Aucune citation du jour active',
        'hint', 'La carte « citation » de l''accueil est vide.',
        'count', case when exists (select 1 from public.daily_quotes where is_active) then 0 else 1 end,
        'items', '[]'::jsonb)),
      (select jsonb_build_object(
        'id', 'no_coach', 'severity', 'info', 'section', 'motivation',
        'label', 'Aucun message du coach actif',
        'hint', 'Aucun encouragement affiché aux élèves.',
        'count', case when exists (select 1 from public.coach_messages where is_active) then 0 else 1 end,
        'items', '[]'::jsonb)),
      (select jsonb_build_object(
        'id', 'no_faq', 'severity', 'info', 'section', 'faq',
        'label', 'Centre d''aide vide',
        'hint', 'La FAQ (app et site) ne contient aucune question.',
        'count', case when exists (select 1 from public.faq_items) then 0 else 1 end,
        'items', '[]'::jsonb))
    )
  );
end;
$function$;

-- Réservées aux utilisateurs connectés ; la garde is_admin() reste la vraie barrière.
revoke all on function public.admin_system_status() from public, anon;
revoke all on function public.admin_content_health() from public, anon;
grant execute on function public.admin_system_status() to authenticated;
grant execute on function public.admin_content_health() to authenticated;
