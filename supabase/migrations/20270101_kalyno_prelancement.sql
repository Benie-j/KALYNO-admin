create table public.kalyno_prelancement (
  id bigint generated always as identity primary key,
  cree_le timestamptz not null default now(),
  type text not null check (type in ('visite','debut','fin','inscription')),
  source text not null check (length(source) <= 40),
  visiteur text not null check (length(visiteur) <= 60),
  score int check (score between 0 and 9),
  whatsapp text check (length(whatsapp) <= 20)
);
alter table public.kalyno_prelancement enable row level security;
-- le public peut seulement ajouter des lignes, jamais les lire
revoke all on public.kalyno_prelancement from anon, authenticated;
grant insert (type, source, visiteur, score, whatsapp) on public.kalyno_prelancement to anon;
create policy "ajout public" on public.kalyno_prelancement for insert to anon with check (true);

-- Résultats par réseau (à lancer quand tu veux) :
-- select source,
--   count(distinct visiteur) filter (where type='visite') as visiteurs,
--   count(distinct visiteur) filter (where type='fin') as quiz_finis,
--   count(distinct whatsapp) as inscrits
-- from public.kalyno_prelancement group by source order by visiteurs desc;

-- Lecture réservée aux admins (appliqué le 1er janvier 2027)
grant insert (type, source, visiteur, score, whatsapp) on public.kalyno_prelancement to authenticated;
alter policy "ajout public" on public.kalyno_prelancement to anon, authenticated;
create function public.admin_prelancement() returns json language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Accès réservé aux administrateurs'; end if;
  return (with v as (select visiteur, min(source) as source, min(cree_le) as vu_le, bool_or(type='debut') as commence,
      bool_or(type='fin') as fini, max(score) as score, max(whatsapp) as whatsapp from public.kalyno_prelancement group by visiteur)
    select json_build_object('visiteurs', count(*), 'termines', count(*) filter (where fini),
      'abandons', count(*) filter (where commence and not fini), 'non_commences', count(*) filter (where not commence and not fini),
      'inscrits', count(distinct whatsapp),
      'liste', coalesce((select json_agg(x) from (select * from v order by vu_le desc limit 500) x), '[]'::json)) from v);
end $$;
revoke all on function public.admin_prelancement() from public, anon;
grant execute on function public.admin_prelancement() to authenticated;
