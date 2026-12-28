-- Nombre d'élèves affiché sur l'accueil : seul le total est exposé.
create or replace function public.learner_count() returns bigint
language sql stable security definer set search_path = ''
as $$ select count(*) from public.student_profiles $$;
revoke all on function public.learner_count() from public;
grant execute on function public.learner_count() to anon, authenticated;
