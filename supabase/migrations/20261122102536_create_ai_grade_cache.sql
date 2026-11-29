create table if not exists public.ai_grade_cache (
  cache_key text primary key,
  result jsonb not null,
  model text not null,
  prompt_version text not null,
  created_at timestamptz not null default now(),
  last_hit_at timestamptz not null default now(),
  hit_count bigint not null default 0 check (hit_count >= 0)
);

alter table public.ai_grade_cache enable row level security;
revoke all on public.ai_grade_cache from anon, authenticated;
grant all on public.ai_grade_cache to service_role;

comment on table public.ai_grade_cache is
  'Cache privé des résultats de correction Gemini. Seuls les résultats validés sont stockés; aucune réponse brute ni donnée personnelle.';
