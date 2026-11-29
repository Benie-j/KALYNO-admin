create index if not exists generated_exercises_generation_run_owner_idx
  on public.generated_exercises(generation_run_id,user_id);
create index if not exists generated_exercises_subject_id_idx
  on public.generated_exercises(subject_id);
create index if not exists generated_exercises_chapter_id_idx
  on public.generated_exercises(chapter_id);
create index if not exists exercise_attempts_exercise_owner_fk_idx
  on public.exercise_attempts(exercise_id,user_id);
create index if not exists generated_exercise_solutions_owner_fk_idx
  on private.generated_exercise_solutions(exercise_id,user_id);
