alter table public.source_documents
  drop constraint if exists source_documents_status_check;
alter table public.source_documents
  add constraint source_documents_status_check
  check (status = any (array['uploaded','queued','extracting','analyzing','validating','needs_review','published','failed']::text[]));

alter table public.document_content_links
  drop constraint if exists document_content_links_target_table_check;
alter table public.document_content_links
  add constraint document_content_links_target_table_check
  check (target_table = any (array['subjects','themes','chapters','lesson_sessions','capsules']::text[]));

create index if not exists themes_subject_title_norm_idx
  on public.themes (subject_id, lower(btrim(title)));
create index if not exists chapters_subject_theme_title_norm_idx
  on public.chapters (subject_id, theme_id, lower(btrim(title)));
create index if not exists lesson_sessions_chapter_title_norm_idx
  on public.lesson_sessions (chapter_id, lower(btrim(title)));

create or replace function public.publish_document_resources(p_document_id uuid)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  v_doc public.source_documents%rowtype;
  v_subject public.subjects%rowtype;
  v_analysis jsonb;
  v_quality jsonb;
  v_classification jsonb;
  v_sections jsonb;
  v_definitions jsonb;
  v_formulas jsonb;
  v_concepts jsonb;
  v_objectives jsonb;
  v_item jsonb;
  v_theme_id uuid;
  v_chapter_id uuid;
  v_session_id uuid;
  v_existing_chapter_id uuid;
  v_existing_session_id uuid;
  v_existing_theme_id uuid;
  v_chunk_id uuid;
  v_intro_id uuid;
  v_capsule_id uuid;
  v_level_label text;
  v_theme_action text;
  v_lesson_action text;
  v_session_action text;
  v_theme_title text;
  v_lesson_title text;
  v_session_title text;
  v_summary text;
  v_title text;
  v_body text;
  v_front text;
  v_back text;
  v_page integer;
  v_minutes integer;
  v_capsule_position integer;
  v_card_position integer;
  v_capsules_added integer := 0;
  v_cards_added integer := 0;
  v_capsules_total integer := 0;
  v_cards_total integer := 0;
  v_confidence numeric;
  v_theme_created boolean := false;
  v_lesson_created boolean := false;
  v_session_created boolean := false;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_document_id::text, 0));

  select * into v_doc
    from public.source_documents
   where id = p_document_id
   for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'document_not_found';
  end if;

  select l.target_id into v_existing_chapter_id
    from public.document_content_links l
   where l.document_id = p_document_id and l.target_table = 'chapters'
   order by l.created_at
   limit 1;

  if v_doc.status = 'published' then
    if v_existing_chapter_id is null then
      raise exception using errcode = '22023', message = 'published_document_link_missing_requires_review';
    end if;
    select c.theme_id into v_theme_id from public.chapters c where c.id = v_existing_chapter_id;
    select l.target_id into v_existing_session_id
      from public.document_content_links l
     where l.document_id = p_document_id and l.target_table = 'lesson_sessions'
     order by l.created_at limit 1;
    select count(*) into v_capsules_total from public.capsules where chapter_id = v_existing_chapter_id;
    select count(*) into v_cards_total from public.cards where chapter_id = v_existing_chapter_id;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'idempotent', true, 'theme_id', v_theme_id,
      'chapter_id', v_existing_chapter_id, 'session_id', v_existing_session_id,
      'capsules', v_capsules_total, 'cards', v_cards_total
    );
  end if;

  v_analysis := coalesce(v_doc.analysis, '{}'::jsonb);
  v_quality := coalesce(v_doc.quality_report, '{}'::jsonb);
  v_classification := coalesce(v_analysis->'classification', '{}'::jsonb);

  if v_quality->>'status' is distinct from 'passed'
     or v_analysis->>'status' is distinct from 'complete'
     or v_analysis->>'schema_version' is distinct from '2'
     or v_analysis->>'content_version' is distinct from '3'
     or v_quality->>'analysis_sha256' is distinct from v_analysis->>'input_sha256' then
    raise exception using errcode = '22023', message = 'document_not_validated';
  end if;

  if v_doc.target_level_id is null then
    raise exception using errcode = '22023', message = 'target_level_required';
  end if;

  select label into v_level_label
    from public.levels
   where id = v_doc.target_level_id;
  if v_level_label is null
     or pg_catalog.lower(pg_catalog.btrim(v_level_label)) <> pg_catalog.lower(pg_catalog.btrim(v_analysis->>'level')) then
    raise exception using errcode = '22023', message = 'validated_level_no_longer_matches';
  end if;

  select * into v_subject
    from public.subjects
   where level_id = v_doc.target_level_id
     and is_active
     and pg_catalog.lower(pg_catalog.btrim(name)) = pg_catalog.lower(pg_catalog.btrim(v_analysis->>'subject'))
   limit 1
   for share;

  if not found then
    raise exception using errcode = '22023', message = 'validated_subject_no_longer_available';
  end if;

  if pg_catalog.jsonb_typeof(v_classification) <> 'object'
     or v_classification->>'status' not in ('reliable','needs_creation')
     or nullif(v_classification->>'confidence','') is null then
    raise exception using errcode = '22023', message = 'classification_requires_review';
  end if;
  v_confidence := (v_classification->>'confidence')::numeric;
  if v_confidence < 0.85 or v_confidence > 1 then
    raise exception using errcode = '22023', message = 'classification_confidence_too_low';
  end if;

  v_theme_action := v_classification->'theme'->>'action';
  v_lesson_action := v_classification->'lesson'->>'action';
  v_session_action := v_classification->'session'->>'action';
  v_theme_title := pg_catalog.btrim(coalesce(v_classification->'theme'->>'title',''));
  v_lesson_title := pg_catalog.btrim(coalesce(v_classification->'lesson'->>'title',''));
  v_session_title := pg_catalog.btrim(coalesce(v_classification->'session'->>'title',''));

  if v_theme_action not in ('reuse','create')
     or v_lesson_action not in ('reuse','create')
     or v_session_action not in ('reuse','create','none')
     or v_theme_title = '' or v_lesson_title = '' then
    raise exception using errcode = '22023', message = 'classification_structure_malformed';
  end if;

  if v_classification->>'status' = 'reliable'
     and (v_theme_action = 'create' or v_lesson_action = 'create' or v_session_action = 'create') then
    raise exception using errcode = '22023', message = 'classification_status_action_mismatch';
  end if;
  if v_classification->>'status' = 'needs_creation'
     and v_theme_action <> 'create' and v_lesson_action <> 'create' and v_session_action <> 'create' then
    raise exception using errcode = '22023', message = 'classification_status_action_mismatch';
  end if;

  -- Thème : réutilisation explicite ou création protégée par verrou transactionnel.
  if v_theme_action = 'reuse' then
    if nullif(v_classification->'theme'->>'id','') is null then
      raise exception using errcode = '22023', message = 'theme_id_required';
    end if;
    select id into v_theme_id
      from public.themes
     where id = (v_classification->'theme'->>'id')::uuid
       and subject_id = v_subject.id
       and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_theme_title)
     for update;
    if not found then
      raise exception using errcode = '22023', message = 'selected_theme_not_found_in_subject';
    end if;
  else
    if nullif(v_classification->'theme'->>'id','') is not null then
      raise exception using errcode = '22023', message = 'new_theme_must_not_have_id';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('theme|' || v_subject.id::text || '|' || pg_catalog.lower(v_theme_title), 10)
    );
    select id into v_theme_id
      from public.themes
     where subject_id = v_subject.id
       and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_theme_title)
     order by position, id
     limit 1
     for update;
    if not found then
      insert into public.themes(subject_id, title, position, status)
      values (v_subject.id, v_theme_title,
        coalesce((select max(position) + 1 from public.themes where subject_id = v_subject.id), 0),
        'published')
      returning id into v_theme_id;
      v_theme_created := true;
    end if;
  end if;
  update public.themes set status = 'published' where id = v_theme_id;

  -- Leçon : un chapitre sans thème peut être rattaché sans changer son identifiant.
  if v_lesson_action = 'reuse' then
    if nullif(v_classification->'lesson'->>'id','') is null then
      raise exception using errcode = '22023', message = 'lesson_id_required';
    end if;
    select id, theme_id into v_chapter_id, v_existing_theme_id
      from public.chapters
     where id = (v_classification->'lesson'->>'id')::uuid
       and subject_id = v_subject.id
       and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_lesson_title)
     for update;
    if not found then
      raise exception using errcode = '22023', message = 'selected_lesson_not_found_in_subject';
    end if;
    if v_existing_theme_id is null then
      update public.chapters set theme_id = v_theme_id where id = v_chapter_id;
    elsif v_existing_theme_id <> v_theme_id then
      raise exception using errcode = '22023', message = 'selected_lesson_belongs_to_another_theme';
    end if;
  else
    if nullif(v_classification->'lesson'->>'id','') is not null then
      raise exception using errcode = '22023', message = 'new_lesson_must_not_have_id';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('lesson|' || v_theme_id::text || '|' || pg_catalog.lower(v_lesson_title), 11)
    );
    select id, theme_id into v_chapter_id, v_existing_theme_id
      from public.chapters
     where subject_id = v_subject.id
       and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_lesson_title)
       and (theme_id = v_theme_id or theme_id is null)
     order by case when theme_id = v_theme_id then 0 else 1 end, position, id
     limit 1
     for update;
    if found then
      if v_existing_theme_id is null then
        update public.chapters set theme_id = v_theme_id where id = v_chapter_id;
      end if;
    else
      if exists (
        select 1 from public.chapters c
         where c.subject_id = v_subject.id
           and pg_catalog.lower(pg_catalog.btrim(c.title)) = pg_catalog.lower(v_lesson_title)
           and c.theme_id is not null and c.theme_id <> v_theme_id
      ) then
        raise exception using errcode = '22023', message = 'lesson_title_exists_in_another_theme_requires_review';
      end if;
      insert into public.chapters(subject_id, theme_id, title, position, status)
      values (
        v_subject.id, v_theme_id, v_lesson_title,
        coalesce((select max(position) + 1 from public.chapters where subject_id = v_subject.id), 0),
        'published'
      ) returning id into v_chapter_id;
      v_lesson_created := true;
    end if;
  end if;

  if v_existing_chapter_id is not null and v_existing_chapter_id <> v_chapter_id then
    raise exception using errcode = '22023', message = 'document_already_linked_to_another_lesson';
  end if;
  update public.chapters set status = 'published', theme_id = v_theme_id where id = v_chapter_id;

  -- Séance : aucune séance n'est inventée lorsque le document n'en identifie pas.
  if v_session_action = 'reuse' then
    if v_lesson_action <> 'reuse' or nullif(v_classification->'session'->>'id','') is null then
      raise exception using errcode = '22023', message = 'session_reuse_requires_existing_lesson_and_id';
    end if;
    select id into v_session_id
      from public.lesson_sessions
     where id = (v_classification->'session'->>'id')::uuid
       and chapter_id = v_chapter_id
       and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_session_title)
     for update;
    if not found then
      raise exception using errcode = '22023', message = 'selected_session_not_found_in_lesson';
    end if;
  elsif v_session_action = 'create' then
    if v_session_title = '' or nullif(v_classification->'session'->>'id','') is not null then
      raise exception using errcode = '22023', message = 'new_session_structure_malformed';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('session|' || v_chapter_id::text || '|' || pg_catalog.lower(v_session_title), 12)
    );
    select id into v_session_id
      from public.lesson_sessions
     where chapter_id = v_chapter_id
       and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_session_title)
     order by position, id
     limit 1
     for update;
    if not found then
      insert into public.lesson_sessions(chapter_id, title, position, is_available)
      values (
        v_chapter_id, v_session_title,
        coalesce((select max(position) + 1 from public.lesson_sessions where chapter_id = v_chapter_id), 0),
        false
      ) returning id into v_session_id;
      v_session_created := true;
    end if;
  else
    if nullif(v_classification->'session'->>'id','') is not null or v_session_title <> '' then
      raise exception using errcode = '22023', message = 'session_none_must_not_have_id_or_title';
    end if;
    v_session_id := null;
  end if;

  select l.target_id into v_existing_session_id
    from public.document_content_links l
   where l.document_id = p_document_id and l.target_table = 'lesson_sessions'
   order by l.created_at limit 1;
  if v_existing_session_id is not null and v_existing_session_id is distinct from v_session_id::text then
    raise exception using errcode = '22023', message = 'document_already_linked_to_another_session';
  end if;

  insert into public.document_content_links(document_id, target_table, target_id)
  values (p_document_id, 'subjects', v_subject.id)
  on conflict (document_id, target_table, target_id) do nothing;
  insert into public.document_content_links(document_id, target_table, target_id)
  values (p_document_id, 'themes', v_theme_id)
  on conflict (document_id, target_table, target_id) do nothing;
  insert into public.document_content_links(document_id, target_table, target_id)
  values (p_document_id, 'chapters', v_chapter_id)
  on conflict (document_id, target_table, target_id) do nothing;
  if v_session_id is not null then
    insert into public.document_content_links(document_id, target_table, target_id)
    values (p_document_id, 'lesson_sessions', v_session_id)
    on conflict (document_id, target_table, target_id) do nothing;
  end if;

  v_sections := coalesce(v_analysis->'sections', '[]'::jsonb);
  v_definitions := coalesce(v_analysis->'definitions', '[]'::jsonb);
  v_formulas := coalesce(v_analysis->'formulas', '[]'::jsonb);
  v_concepts := coalesce(v_analysis->'concepts', '[]'::jsonb);
  v_objectives := coalesce(v_analysis->'learning_objectives', '[]'::jsonb);
  v_summary := pg_catalog.btrim(coalesce(v_analysis->>'summary', ''));

  if pg_catalog.jsonb_typeof(v_sections) <> 'array'
     or pg_catalog.jsonb_typeof(v_definitions) <> 'array'
     or pg_catalog.jsonb_typeof(v_formulas) <> 'array'
     or pg_catalog.jsonb_typeof(v_concepts) <> 'array'
     or pg_catalog.jsonb_typeof(v_objectives) <> 'array'
     or pg_catalog.length(v_summary) < 20 then
    raise exception using errcode = '22023', message = 'validated_analysis_malformed';
  end if;

  v_capsule_position := coalesce((select max(position) + 1 from public.capsules where chapter_id = v_chapter_id), 0);
  v_card_position := coalesce((select max(position) + 1 from public.cards where chapter_id = v_chapter_id), 0);

  -- Résumé : déduplication par séance et contenu, y compris entre documents distincts.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('capsule|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') || '|intro|' || pg_catalog.md5(v_summary), 13)
  );
  select id into v_intro_id
    from public.capsules
   where chapter_id = v_chapter_id and session_id is not distinct from v_session_id
     and kind = 'intro' and pg_catalog.lower(pg_catalog.btrim(title)) = 'résumé du cours'
     and body = v_summary
   order by id limit 1
   for update;
  if not found then
    insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
    values (v_chapter_id, v_session_id, 'Résumé du cours', v_summary, 'intro', 3, v_capsule_position)
    returning id into v_intro_id;
    v_capsule_position := v_capsule_position + 1;
    v_capsules_added := v_capsules_added + 1;
  end if;
  insert into public.document_content_links(document_id, target_table, target_id)
  values (p_document_id, 'capsules', v_intro_id)
  on conflict (document_id, target_table, target_id) do nothing;

  -- Sections et sous-sections : chaque élément devient un bloc rattaché à la séance identifiée.
  for v_item in select value from pg_catalog.jsonb_array_elements(v_sections)
  loop
    v_body := nullif(pg_catalog.btrim(coalesce(v_item->>'content','')), '');
    if v_body is null then
      raise exception using errcode = '22023', message = 'section_content_missing';
    end if;
    v_title := pg_catalog.btrim(coalesce(v_item->>'title',''));
    if v_title = '' then
      raise exception using errcode = '22023', message = 'section_title_missing';
    end if;
    if pg_catalog.btrim(coalesce(v_item->>'parent_title','')) <> '' then
      v_title := pg_catalog.left(pg_catalog.btrim(v_item->>'parent_title') || ' — ' || v_title, 180);
    else
      v_title := pg_catalog.left(v_title, 180);
    end if;
    v_page := nullif(v_item->'pages'->>0, '')::integer;
    v_chunk_id := null;
    if v_page is not null then
      select id into v_chunk_id from public.document_chunks
       where document_id = p_document_id and page_number = v_page
       order by position limit 1;
    end if;
    v_minutes := greatest(1, least(10, pg_catalog.ceil(
      pg_catalog.length(pg_catalog.regexp_replace(v_body, '<[^>]+>', '', 'g')) / 900.0
    )::integer));
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('capsule|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') ||
        '|text|' || pg_catalog.lower(v_title) || '|' || pg_catalog.md5(v_body), 14)
    );
    select id into v_capsule_id
      from public.capsules
     where chapter_id = v_chapter_id and session_id is not distinct from v_session_id
       and kind = 'text' and pg_catalog.lower(pg_catalog.btrim(title)) = pg_catalog.lower(v_title)
       and body = pg_catalog.left(v_body, 12000)
     order by id limit 1
     for update;
    if not found then
      insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
      values (v_chapter_id, v_session_id, v_title, pg_catalog.left(v_body, 12000), 'text', v_minutes, v_capsule_position)
      returning id into v_capsule_id;
      v_capsule_position := v_capsule_position + 1;
      v_capsules_added := v_capsules_added + 1;
    end if;
    insert into public.document_content_links(document_id, chunk_id, page_number, target_table, target_id)
    values (p_document_id, v_chunk_id, v_page, 'capsules', v_capsule_id)
    on conflict (document_id, target_table, target_id) do nothing;
  end loop;

  if pg_catalog.jsonb_array_length(v_objectives) > 0 then
    select pg_catalog.string_agg('• ' || pg_catalog.left(pg_catalog.btrim(value #>> '{}'), 700), E'\n')
      into v_body from pg_catalog.jsonb_array_elements(v_objectives);
    if nullif(pg_catalog.btrim(v_body),'') is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'capsule|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') || '|tip|' || pg_catalog.md5(v_body), 15));
      select id into v_capsule_id from public.capsules
       where chapter_id = v_chapter_id and session_id is not distinct from v_session_id
         and kind = 'tip' and title = 'Objectifs pédagogiques' and body = v_body
       order by id limit 1 for update;
      if not found then
        insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
        values (v_chapter_id, v_session_id, 'Objectifs pédagogiques', v_body, 'tip', 2, v_capsule_position)
        returning id into v_capsule_id;
        v_capsule_position := v_capsule_position + 1;
        v_capsules_added := v_capsules_added + 1;
      end if;
      insert into public.document_content_links(document_id, target_table, target_id)
      values (p_document_id, 'capsules', v_capsule_id)
      on conflict (document_id, target_table, target_id) do nothing;
    end if;
  end if;

  if pg_catalog.jsonb_array_length(v_definitions) > 0 then
    select pg_catalog.string_agg(
      pg_catalog.left(pg_catalog.btrim(value->>'term'), 300) || ' : ' ||
      pg_catalog.left(pg_catalog.btrim(value->>'definition'), 1500), E'\n\n')
      into v_body from pg_catalog.jsonb_array_elements(v_definitions);
    if nullif(pg_catalog.btrim(v_body),'') is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'capsule|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') || '|rule-def|' || pg_catalog.md5(v_body), 16));
      select id into v_capsule_id from public.capsules
       where chapter_id = v_chapter_id and session_id is not distinct from v_session_id
         and kind = 'rule' and title = 'Définitions essentielles' and body = v_body
       order by id limit 1 for update;
      if not found then
        insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
        values (v_chapter_id, v_session_id, 'Définitions essentielles', v_body, 'rule', 3, v_capsule_position)
        returning id into v_capsule_id;
        v_capsule_position := v_capsule_position + 1;
        v_capsules_added := v_capsules_added + 1;
      end if;
      insert into public.document_content_links(document_id, target_table, target_id)
      values (p_document_id, 'capsules', v_capsule_id)
      on conflict (document_id, target_table, target_id) do nothing;
    end if;
  end if;

  if pg_catalog.jsonb_array_length(v_formulas) > 0 then
    select pg_catalog.string_agg(
      pg_catalog.left(pg_catalog.btrim(value->>'expression'), 500) || ' — ' ||
      pg_catalog.left(pg_catalog.btrim(value->>'meaning'), 1200), E'\n\n')
      into v_body from pg_catalog.jsonb_array_elements(v_formulas);
    if nullif(pg_catalog.btrim(v_body),'') is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'capsule|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') || '|rule-formula|' || pg_catalog.md5(v_body), 17));
      select id into v_capsule_id from public.capsules
       where chapter_id = v_chapter_id and session_id is not distinct from v_session_id
         and kind = 'rule' and title = 'Formules et relations' and body = v_body
       order by id limit 1 for update;
      if not found then
        insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
        values (v_chapter_id, v_session_id, 'Formules et relations', v_body, 'rule', 3, v_capsule_position)
        returning id into v_capsule_id;
        v_capsule_position := v_capsule_position + 1;
        v_capsules_added := v_capsules_added + 1;
      end if;
      insert into public.document_content_links(document_id, target_table, target_id)
      values (p_document_id, 'capsules', v_capsule_id)
      on conflict (document_id, target_table, target_id) do nothing;
    end if;
  end if;

  -- Cartes : aucune suppression ni recréation ; les cartes équivalentes de la même séance sont réutilisées.
  for v_item in select value from pg_catalog.jsonb_array_elements(v_concepts || v_definitions)
  loop
    v_front := coalesce(nullif(pg_catalog.btrim(v_item->>'term'), ''), '');
    v_back := coalesce(nullif(pg_catalog.btrim(v_item->>'definition'), ''),
                       nullif(pg_catalog.btrim(v_item->>'explanation'), ''), '');
    if v_front <> '' and v_back <> '' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'card|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') ||
        '|' || pg_catalog.md5(pg_catalog.lower(v_front)) || '|' || pg_catalog.md5(pg_catalog.lower(v_back)), 18));
      if not exists (
        select 1 from public.cards ca
        join public.capsules cp on cp.id = ca.capsule_id
        where ca.chapter_id = v_chapter_id and cp.session_id is not distinct from v_session_id
          and ca.kind = 'flashcard'
          and pg_catalog.lower(pg_catalog.btrim(ca.front)) = pg_catalog.lower(v_front)
          and pg_catalog.lower(pg_catalog.btrim(coalesce(ca.back,''))) = pg_catalog.lower(v_back)
      ) then
        insert into public.cards(chapter_id, capsule_id, kind, front, back, explanation, position)
        values (v_chapter_id, v_intro_id, 'flashcard',
          pg_catalog.left(v_front, 1200), pg_catalog.left(v_back, 5000), null, v_card_position);
        v_card_position := v_card_position + 1;
        v_cards_added := v_cards_added + 1;
      end if;
    end if;
  end loop;

  for v_item in select value from pg_catalog.jsonb_array_elements(v_formulas)
  loop
    v_front := coalesce(nullif(pg_catalog.btrim(v_item->>'expression'), ''), '');
    v_back := coalesce(nullif(pg_catalog.btrim(v_item->>'meaning'), ''), '');
    if v_front <> '' and v_back <> '' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'card|' || v_chapter_id::text || '|' || coalesce(v_session_id::text,'none') ||
        '|' || pg_catalog.md5(pg_catalog.lower(v_front)) || '|' || pg_catalog.md5(pg_catalog.lower(v_back)), 19));
      if not exists (
        select 1 from public.cards ca
        join public.capsules cp on cp.id = ca.capsule_id
        where ca.chapter_id = v_chapter_id and cp.session_id is not distinct from v_session_id
          and ca.kind = 'flashcard'
          and pg_catalog.lower(pg_catalog.btrim(ca.front)) = pg_catalog.lower(v_front)
          and pg_catalog.lower(pg_catalog.btrim(coalesce(ca.back,''))) = pg_catalog.lower(v_back)
      ) then
        insert into public.cards(chapter_id, capsule_id, kind, front, back, position)
        values (v_chapter_id, v_intro_id, 'flashcard',
          pg_catalog.left(v_front, 1200), pg_catalog.left(v_back, 5000), v_card_position);
        v_card_position := v_card_position + 1;
        v_cards_added := v_cards_added + 1;
      end if;
    end if;
  end loop;

  if v_capsules_added = 0 and not exists (select 1 from public.capsules where chapter_id = v_chapter_id) then
    raise exception using errcode = '22023', message = 'no_publishable_resources';
  end if;

  update public.chapters set status = 'published', updated_at = pg_catalog.now()
   where id = v_chapter_id;
  update public.themes set status = 'published' where id = v_theme_id;
  if v_session_id is not null then
    update public.lesson_sessions set is_available = true where id = v_session_id;
  end if;

  select count(*) into v_capsules_total from public.capsules where chapter_id = v_chapter_id;
  select count(*) into v_cards_total from public.cards where chapter_id = v_chapter_id;

  update public.source_documents
     set status = 'published', progress = 100, processing_error = null,
         published_at = coalesce(published_at, pg_catalog.now()),
         quality_report = v_quality || pg_catalog.jsonb_build_object('publication',
           pg_catalog.jsonb_build_object(
             'status','published','theme_id',v_theme_id,'chapter_id',v_chapter_id,
             'session_id',v_session_id,'theme_created',v_theme_created,
             'lesson_created',v_lesson_created,'session_created',v_session_created,
             'capsules_added',v_capsules_added,'capsules_total',v_capsules_total,
             'cards_added',v_cards_added,'cards_total',v_cards_total,
             'published_at',pg_catalog.now()
           )),
         updated_at = pg_catalog.now()
   where id = p_document_id;

  return pg_catalog.jsonb_build_object(
    'ok', true, 'idempotent', false,
    'theme_id', v_theme_id, 'chapter_id', v_chapter_id, 'session_id', v_session_id,
    'theme_created', v_theme_created, 'lesson_created', v_lesson_created,
    'session_created', v_session_created,
    'capsules_added', v_capsules_added, 'capsules', v_capsules_total,
    'cards_added', v_cards_added, 'cards', v_cards_total
  );
end;
$function$;

revoke all on function public.publish_document_resources(uuid) from public;
revoke all on function public.publish_document_resources(uuid) from anon, authenticated;
grant execute on function public.publish_document_resources(uuid) to service_role, postgres;
