create or replace function public.store_generated_exercise_solution(
  p_exercise_id uuid,
  p_user_id uuid,
  p_answer_key jsonb,
  p_explanation text,
  p_grading_rubric jsonb default '{}'::jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.generated_exercise_solutions(
    exercise_id,user_id,answer_key,explanation,grading_rubric
  ) values (
    p_exercise_id,p_user_id,p_answer_key,p_explanation,coalesce(p_grading_rubric,'{}'::jsonb)
  )
  on conflict (exercise_id) do update set
    answer_key = excluded.answer_key,
    explanation = excluded.explanation,
    grading_rubric = excluded.grading_rubric;
end;
$$;

revoke all on function public.store_generated_exercise_solution(uuid,uuid,jsonb,text,jsonb) from public, anon, authenticated;
grant execute on function public.store_generated_exercise_solution(uuid,uuid,jsonb,text,jsonb) to service_role;
