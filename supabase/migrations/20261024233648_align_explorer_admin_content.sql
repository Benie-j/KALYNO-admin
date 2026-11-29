alter table public.chapters
  add column if not exists tag text;

alter table public.capsules
  add column if not exists kind text not null default 'text';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'capsules_kind_check'
      and conrelid = 'public.capsules'::regclass
  ) then
    alter table public.capsules
      add constraint capsules_kind_check
      check (kind in ('intro', 'text', 'rule', 'tip', 'pitfall'));
  end if;
end $$;

create table if not exists public.explorer_banners (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  subtitle text,
  button_label text,
  chapter_id uuid references public.chapters(id) on delete set null,
  level_id text references public.levels(id) on delete cascade,
  position integer not null default 0,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.explorer_banners enable row level security;

grant usage on schema public to anon, authenticated;
grant select on public.explorer_banners to anon, authenticated;
grant insert, update, delete on public.explorer_banners to authenticated;

drop policy if exists explorer_banners_public_read on public.explorer_banners;
create policy explorer_banners_public_read
  on public.explorer_banners
  for select
  to anon, authenticated
  using (is_active = true);

drop policy if exists explorer_banners_admin_all on public.explorer_banners;
create policy explorer_banners_admin_all
  on public.explorer_banners
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

notify pgrst, 'reload schema';
