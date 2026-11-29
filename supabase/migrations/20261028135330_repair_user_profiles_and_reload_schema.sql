-- KALYNO: répare les profils existants sans inventer le niveau d'un élève.
begin;

-- Tout utilisateur Auth doit disposer d'un profil applicatif. Le rôle par défaut reste student.
insert into public.profiles (id)
select u.id
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

-- La classe renseignée dans student_profiles est la source de vérité pour les élèves existants.
update public.profiles p
set level_id = sp.level_id
from public.student_profiles sp
where sp.user_id = p.id
  and p.role = 'student'
  and sp.level_id is not null
  and p.level_id is distinct from sp.level_id;

-- Si un profil étudiant a déjà une classe mais pas encore sa ligne student_profiles,
-- on peut la reconstituer sans deviner la classe.
insert into public.student_profiles (user_id, nickname, level_id)
select p.id,
       coalesce(
         nullif(btrim(u.raw_user_meta_data ->> 'nickname'), ''),
         nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
         nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
         'Élève'
       ),
       p.level_id
from public.profiles p
join auth.users u on u.id = p.id
left join public.student_profiles sp on sp.user_id = p.id
where p.role = 'student'
  and p.level_id is not null
  and sp.user_id is null
on conflict (user_id) do nothing;

-- Garde profiles.level_id cohérent quand un élève choisit/modifie sa classe.
create or replace function public.sync_profile_level_from_student_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update public.profiles
     set level_id = new.level_id
   where id = new.user_id
     and role = 'student'
     and level_id is distinct from new.level_id;
  return new;
end;
$function$;

drop trigger if exists sync_profile_level_from_student_profile on public.student_profiles;
create trigger sync_profile_level_from_student_profile
after insert or update of level_id on public.student_profiles
for each row
execute function public.sync_profile_level_from_student_profile();

-- Force PostgREST à relire le schéma (notamment chapters.complement).
notify pgrst, 'reload schema';
commit;
