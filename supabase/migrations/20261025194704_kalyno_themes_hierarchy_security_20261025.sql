begin;

alter table public.levels
  add column if not exists cycle text,
  add column if not exists icon_key text,
  add column if not exists tagline text;

insert into public.levels (id, label, position, is_active, cycle, icon_key)
values
  ('TLE_A1', 'Tle A1', 20, true, 'BAC', 'pen-line'),
  ('TLE_A2', 'Tle A2', 30, true, 'BAC', 'globe')
on conflict (id) do update
  set label = excluded.label,
      position = excluded.position,
      is_active = true,
      cycle = excluded.cycle,
      icon_key = excluded.icon_key;

update public.levels set cycle = 'BEPC', icon_key = 'backpack', position = 10 where id = '3E';
update public.levels set cycle = 'BAC', icon_key = 'calculator', position = 40 where id = 'TLE_C';
update public.levels set cycle = 'BAC', icon_key = 'flask-conical', position = 50 where id = 'TLE_D';

-- Keep the retired legacy identifier out of the active display order; do not recreate it.
update public.levels set position = 60 where id = 'TLE_A';

alter table public.subjects add column if not exists icon_key text;

do $$
declare
  id_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into id_type
  from pg_attribute a
  where a.attrelid = 'public.subjects'::regclass
    and a.attname = 'id'
    and not a.attisdropped;

  if id_type is null then
    raise exception 'Impossible de déterminer le type de public.subjects.id';
  end if;

  execute format($f$
    create table if not exists public.themes (
      id uuid primary key default gen_random_uuid(),
      subject_id %s not null references public.subjects(id) on delete cascade,
      title text not null,
      position integer not null default 0,
      status text not null default 'draft' check (status in ('draft', 'published')),
      created_at timestamptz not null default now()
    )
  $f$, id_type);
end $$;

create index if not exists themes_subject_idx on public.themes (subject_id, position);

alter table public.chapters
  add column if not exists theme_id uuid references public.themes(id) on delete set null;

create index if not exists chapters_theme_idx on public.chapters (theme_id);

alter table public.themes enable row level security;

drop policy if exists themes_read_published on public.themes;
create policy themes_read_published on public.themes
  for select using (status = 'published');

drop policy if exists themes_admin_all on public.themes;
create policy themes_admin_all on public.themes
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

commit;
