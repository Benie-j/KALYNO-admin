begin;
alter table public.levels
  add column if not exists cycle text,
  add column if not exists icon_key text,
  add column if not exists tagline text;

update public.levels
set label = regexp_replace(label, '^(BEPC|BAC)[[:space:]]*[·-][[:space:]]*', '', 'i'),
    cycle = coalesce(nullif(cycle, ''), case
      when id = '3E' then 'BEPC'
      when id like 'TLE%' then 'BAC'
      else null
    end)
where true;

update public.levels set position = 10, cycle = 'BEPC', icon_key = coalesce(icon_key, 'backpack')
where id = '3E';
update public.levels set position = 20, cycle = 'BAC', icon_key = coalesce(icon_key, 'pen-line'), label = 'Tle A1'
where id = 'TLE_A1';
update public.levels set position = 30, cycle = 'BAC', icon_key = coalesce(icon_key, 'globe'), label = 'Tle A2'
where id = 'TLE_A2';
update public.levels set position = 40, cycle = 'BAC', icon_key = coalesce(icon_key, 'calculator')
where id = 'TLE_C';
update public.levels set position = 50, cycle = 'BAC', icon_key = coalesce(icon_key, 'flask-conical')
where id = 'TLE_D';

insert into public.levels (id, label, position, is_active, cycle, icon_key)
values
  ('TLE_A1', 'Tle A1', 20, true, 'BAC', 'pen-line'),
  ('TLE_A2', 'Tle A2', 30, true, 'BAC', 'globe')
on conflict (id) do update set
  label = excluded.label,
  position = excluded.position,
  is_active = true,
  cycle = excluded.cycle,
  icon_key = coalesce(public.levels.icon_key, excluded.icon_key);

commit;
