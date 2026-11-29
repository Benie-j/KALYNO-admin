-- NOTE RÉCONCILIATION : la valeur secret_hash déployée en production a été retirée de ce fichier (dépôt public).
-- Ce script n'est pas rejouable tel quel : fournir le hash réel depuis la base ou un coffre de secrets.
create extension if not exists pgcrypto;
create extension if not exists pg_net with schema extensions;

create table if not exists private.kalyno_cron_config (
  singleton boolean primary key default true check (singleton),
  secret_hash text not null,
  updated_at timestamptz not null default now()
);
revoke all on private.kalyno_cron_config from public, anon, authenticated;
grant all on private.kalyno_cron_config to service_role;

insert into private.kalyno_cron_config(singleton,secret_hash)
values (true,'<SECRET_HASH_REDACTED>')
on conflict (singleton) do update set secret_hash=excluded.secret_hash,updated_at=now();

create or replace function public.is_valid_kalyno_cron_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select coalesce(
    encode(extensions.digest(convert_to(coalesce(p_secret,''),'UTF8'),'sha256'),'hex') =
      (select secret_hash from private.kalyno_cron_config where singleton=true),
    false
  );
$$;
revoke all on function public.is_valid_kalyno_cron_secret(text) from public;
grant execute on function public.is_valid_kalyno_cron_secret(text) to anon, authenticated, service_role;
