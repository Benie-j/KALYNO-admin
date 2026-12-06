-- Un exercice qui renvoie à « la phrase » / « le texte » sans fournir ce support est inutilisable (aucune phrase affichée à l'élève).
-- La fonction détecte ce cas ; le déclencheur écarte l'exercice à l'insertion (le générateur ignore alors cet exercice).
create or replace function public.exercise_missing_support(p_kind text, p_statement text, p_payload jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_statement ~* '(phrases?|texte|extrait|paragraphe|document)', false)
    and not (p_statement ~ '[«»"“”'']' or p_statement ~ ':\s*\S.{14,}')
    and case
      when p_kind = 'table' then not exists (
        select 1
          from jsonb_path_query(coalesce(p_payload, '{}'::jsonb), '$.table_front.rows[*][*] ? (@.type == "text").value') v
         where (v #>> '{}') ~ '[.!?…]\s*[»"”]?\s*$'
            or coalesce(array_length(regexp_split_to_array(btrim(v #>> '{}'), '\s+'), 1), 0) >= 7
      )
      else p_statement ~* '(suivante?s?|ci[- ‑]?dessous|ci[- ‑]?apr[eè]s)'
    end;
$$;

create or replace function public.guard_generated_exercise_support()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.exercise_missing_support(new.kind, new.statement, new.payload) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_generated_exercise_support on public.generated_exercises;
create trigger guard_generated_exercise_support
  before insert on public.generated_exercises
  for each row execute function public.guard_generated_exercise_support();
