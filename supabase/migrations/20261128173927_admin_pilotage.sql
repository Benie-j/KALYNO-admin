-- KALYNO Admin : pilotage de l'application et du site.
-- Additif et rejouable : ne supprime ni ne modifie aucune donnée existante.

create table if not exists public.coach_messages (
  id uuid primary key default gen_random_uuid(),
  level_id text references public.levels(id) on delete cascade,
  content text not null check (char_length(btrim(content)) between 1 and 400),
  is_active boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists coach_messages_level_active_idx
  on public.coach_messages (level_id, is_active, position);

alter table public.coach_messages enable row level security;

drop policy if exists coach_messages_admin_all on public.coach_messages;
create policy coach_messages_admin_all on public.coach_messages
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists coach_messages_public_read on public.coach_messages;
create policy coach_messages_public_read on public.coach_messages
  for select to anon, authenticated
  using (is_active = true);

drop trigger if exists coach_messages_updated on public.coach_messages;
create trigger coach_messages_updated
  before update on public.coach_messages
  for each row execute function public.set_updated_at();

drop trigger if exists bump_content_version on public.coach_messages;
create trigger bump_content_version
  after insert or update or delete on public.coach_messages
  for each statement execute function public.bump_content_version();

create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now_ms   bigint := (extract(epoch from pg_catalog.now()) * 1000)::bigint;
  v_since_7d bigint := (extract(epoch from pg_catalog.now()) * 1000)::bigint - 7 * 86400000;
  v_since_14 bigint := (extract(epoch from pg_catalog.now()) * 1000)::bigint - 14 * 86400000;
  v_today    bigint := (extract(epoch from (pg_catalog.date_trunc('day', pg_catalog.now() at time zone 'utc') at time zone 'utc')) * 1000)::bigint;
  v_epoch_day bigint := ((extract(epoch from pg_catalog.now()) * 1000)::bigint / 86400000);
begin
  if not public.is_admin() then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  return (
    with act as (
      select user_id, reviewed_at as ts from public.student_review_log
      union all
      select user_id, attempted_at as ts from public.student_dojo_attempts
    ),
    days as (
      select ((pg_catalog.now() at time zone 'utc')::date - g) as day
      from pg_catalog.generate_series(0, 13) as g
    ),
    daily as (
      select (pg_catalog.to_timestamp(ts / 1000.0) at time zone 'utc')::date as day,
             count(*) as events,
             count(distinct user_id) as students
      from act
      where ts >= v_since_14
      group by 1
    )
    select jsonb_build_object(
      'generated_at', pg_catalog.now(),
      'content_version', (select version from public.content_meta where id = 1),
      'students', jsonb_build_object(
        'total', (select count(*) from public.profiles where role = 'student'),
        'new_7d', (select count(*) from public.profiles where role = 'student' and created_at >= pg_catalog.now() - interval '7 days'),
        'active_today', (select count(distinct user_id) from act where ts >= v_today),
        'active_7d', (select count(distinct user_id) from act where ts >= v_since_7d),
        'streaks_active', (select count(*) from public.student_streaks where streak > 0 and last_completion_day >= v_epoch_day - 1),
        'best_streak', (select coalesce(max(streak), 0) from public.student_streaks where last_completion_day >= v_epoch_day - 1)
      ),
      'learning', jsonb_build_object(
        'reviews_7d', (select count(*) from public.student_review_log where reviewed_at >= v_since_7d),
        'success_rate_7d', (
          select round(100.0 * count(*) filter (where rating in ('SU', 'TROP_FACILE')) / nullif(count(*), 0), 1)
          from public.student_review_log where reviewed_at >= v_since_7d
        ),
        'dojo_attempts_7d', (select count(*) from public.student_dojo_attempts where attempted_at >= v_since_7d),
        'lessons_completed_7d', (select count(*) from public.student_lesson_progress where is_completed and completed_at >= v_since_7d),
        'sessions_completed_7d', (select count(*) from public.lesson_session_progress where completed_at >= pg_catalog.now() - interval '7 days')
      ),
      'content', jsonb_build_object(
        'subjects', (select count(*) from public.subjects),
        'chapters_published', (select count(*) from public.chapters where status = 'published'),
        'chapters_draft', (select count(*) from public.chapters where status = 'draft'),
        'sessions_hidden', (select count(*) from public.lesson_sessions where not is_available),
        'capsules', (select count(*) from public.capsules),
        'cards', (select count(*) from public.cards),
        'challenges_published', (select count(*) from public.challenges where status = 'published'),
        'challenges_draft', (select count(*) from public.challenges where status = 'draft'),
        'banners_active', (select count(*) from public.explorer_banners where is_active),
        'quotes_active', (select count(*) from public.daily_quotes where is_active),
        'coach_messages_active', (select count(*) from public.coach_messages where is_active),
        'faq', (select count(*) from public.faq_items)
      ),
      'reports', jsonb_build_object(
        'pending', (select count(*) from public.reports where status = 'PENDING'),
        'in_review', (select count(*) from public.reports where status = 'IN_REVIEW')
      ),
      'students_by_level', (
        select coalesce(jsonb_agg(jsonb_build_object('level_id', l.id, 'label', l.label, 'students', coalesce(n.c, 0)) order by l.position), '[]'::jsonb)
        from public.levels l
        left join (select level_id, count(*) as c from public.profiles where role = 'student' group by level_id) n on n.level_id = l.id
        where l.is_active or coalesce(n.c, 0) > 0
      ),
      'daily', (
        select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'events', coalesce(x.events, 0), 'students', coalesce(x.students, 0)) order by d.day), '[]'::jsonb)
        from days d left join daily x on x.day = d.day
      )
    )
  );
end;
$$;

create or replace function public.admin_students_overview(p_limit integer default 1000)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now_ms   bigint := (extract(epoch from pg_catalog.now()) * 1000)::bigint;
  v_since_7d bigint := (extract(epoch from pg_catalog.now()) * 1000)::bigint - 7 * 86400000;
  v_epoch_day bigint := ((extract(epoch from pg_catalog.now()) * 1000)::bigint / 86400000);
begin
  if not public.is_admin() then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  return (
    with rev as (
      select user_id,
             count(*) as reviews_total,
             count(*) filter (where reviewed_at >= v_since_7d) as reviews_7d,
             round(100.0 * count(*) filter (where rating in ('SU', 'TROP_FACILE')) / nullif(count(*), 0), 1) as success_rate
      from public.student_review_log
      group by user_id
    ),
    last_act as (
      select user_id, max(ts) as last_ts
      from (
        select user_id, reviewed_at as ts from public.student_review_log
        union all
        select user_id, attempted_at as ts from public.student_dojo_attempts
      ) a
      group by user_id
    ),
    les as (
      select user_id, count(*) as lessons_completed
      from public.student_lesson_progress where is_completed group by user_id
    ),
    ses as (
      select user_id, count(*) as sessions_completed
      from public.lesson_session_progress group by user_id
    ),
    s as (
      select p.id as user_id,
             sp.nickname,
             coalesce(sp.level_id, p.level_id) as level_id,
             p.created_at as joined_at,
             case when st.last_completion_day >= v_epoch_day - 1 then st.streak else 0 end as streak,
             la.last_ts,
             coalesce(r.reviews_total, 0) as reviews_total,
             coalesce(r.reviews_7d, 0) as reviews_7d,
             r.success_rate,
             coalesce(l.lessons_completed, 0) as lessons_completed,
             coalesce(se.sessions_completed, 0) as sessions_completed
      from public.profiles p
      left join public.student_profiles sp on sp.user_id = p.id
      left join public.student_streaks st on st.user_id = p.id
      left join rev r on r.user_id = p.id
      left join last_act la on la.user_id = p.id
      left join les l on l.user_id = p.id
      left join ses se on se.user_id = p.id
      where p.role = 'student'
      order by la.last_ts desc nulls last, p.created_at desc
      limit greatest(1, least(coalesce(p_limit, 1000), 5000))
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', s.user_id,
      'nickname', s.nickname,
      'level_id', s.level_id,
      'joined_at', s.joined_at,
      'streak', s.streak,
      'last_activity_at', case when s.last_ts is null then null else pg_catalog.to_timestamp(s.last_ts / 1000.0) end,
      'reviews_total', s.reviews_total,
      'reviews_7d', s.reviews_7d,
      'success_rate', s.success_rate,
      'lessons_completed', s.lessons_completed,
      'sessions_completed', s.sessions_completed
    ) order by s.last_ts desc nulls last, s.joined_at desc), '[]'::jsonb)
    from s
  );
end;
$$;

create or replace function public.admin_hard_cards(p_limit integer default 10, p_min_reviews integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'card_id', x.card_id,
      'front', left(x.front, 160),
      'kind', x.kind,
      'chapter_id', x.chapter_id,
      'chapter_title', x.chapter_title,
      'subject_name', x.subject_name,
      'reviews', x.reviews,
      'forgotten', x.forgotten,
      'forget_rate', x.forget_rate
    ) order by x.forget_rate desc, x.reviews desc), '[]'::jsonb)
    from (
      select c.id as card_id, c.front, c.kind,
             ch.id as chapter_id, ch.title as chapter_title, s.name as subject_name,
             count(*) as reviews,
             count(*) filter (where r.rating = 'OUBLIE') as forgotten,
             round(100.0 * count(*) filter (where r.rating = 'OUBLIE') / count(*), 1) as forget_rate
      from public.student_review_log r
      join public.cards c on c.id::text = r.flashcard_id
      join public.chapters ch on ch.id = c.chapter_id
      join public.subjects s on s.id = ch.subject_id
      group by c.id, ch.id, s.id
      having count(*) >= greatest(coalesce(p_min_reviews, 3), 1)
         and count(*) filter (where r.rating = 'OUBLIE') > 0
      order by forget_rate desc, reviews desc
      limit greatest(1, least(coalesce(p_limit, 10), 50))
    ) x
  );
end;
$$;

revoke all on function public.admin_dashboard_stats() from public, anon;
revoke all on function public.admin_students_overview(integer) from public, anon;
revoke all on function public.admin_hard_cards(integer, integer) from public, anon;
grant execute on function public.admin_dashboard_stats() to authenticated;
grant execute on function public.admin_students_overview(integer) to authenticated;
grant execute on function public.admin_hard_cards(integer, integer) to authenticated;
