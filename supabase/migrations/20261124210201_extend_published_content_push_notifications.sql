-- KALYNO: étendre les push aux contenus réellement publiés.
-- Les exercices générés par un élève (generated_exercises) sont volontairement exclus.
drop trigger if exists push_nouveau_defi on public.challenges;
create trigger push_nouveau_defi
after insert or update of status on public.challenges
for each row execute function public.notify_content_push();

drop trigger if exists push_nouvel_exercice_libre on public.free_exercises;
create trigger push_nouvel_exercice_libre
after insert or update of is_published on public.free_exercises
for each row execute function public.notify_content_push();

drop trigger if exists push_nouveau_theme on public.themes;
create trigger push_nouveau_theme
after insert or update of status on public.themes
for each row execute function public.notify_content_push();

drop trigger if exists push_nouvelle_capsule on public.capsules;
create trigger push_nouvelle_capsule
after insert on public.capsules
for each row execute function public.notify_content_push();
