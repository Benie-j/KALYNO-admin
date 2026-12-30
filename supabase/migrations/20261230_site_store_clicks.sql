-- Déjà appliquée sur le projet le 30/12/2026 (migration « site_store_clicks »).
create table public.site_store_clicks (day date primary key, clicks bigint not null default 0);
alter table public.site_store_clicks enable row level security;
revoke all on public.site_store_clicks from anon, authenticated;

create function public.record_store_click() returns void
language sql security definer set search_path = '' as $$
  insert into public.site_store_clicks as c (day, clicks)
  values ((now() at time zone 'Africa/Abidjan')::date, 1)
  on conflict (day) do update set clicks = c.clicks + 1;
$$;

create function public.admin_store_click_stats()
returns table (total bigint, today bigint, last7 bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Accès réservé à l''administrateur'; end if;
  return query
    select coalesce(sum(c.clicks), 0)::bigint,
      coalesce(sum(c.clicks) filter (where c.day = (now() at time zone 'Africa/Abidjan')::date), 0)::bigint,
      coalesce(sum(c.clicks) filter (where c.day > (now() at time zone 'Africa/Abidjan')::date - 7), 0)::bigint
    from public.site_store_clicks c;
end;
$$;

revoke all on function public.record_store_click() from public;
revoke all on function public.admin_store_click_stats() from public, anon;
grant execute on function public.record_store_click() to anon, authenticated;
grant execute on function public.admin_store_click_stats() to authenticated;
