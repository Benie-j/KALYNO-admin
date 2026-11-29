alter table public.generated_exercises
  drop constraint if exists generated_exercises_generation_run_fk;

alter table public.generated_exercises
  add constraint generated_exercises_generation_run_fk
  foreign key (generation_run_id,user_id)
  references public.generation_runs(id,user_id)
  on delete set null (generation_run_id);
