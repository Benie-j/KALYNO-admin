create or replace function public.publish_document_resources(p_document_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_doc public.source_documents%rowtype;
  v_subject public.subjects%rowtype;
  v_analysis jsonb;
  v_quality jsonb;
  v_chapter_id uuid;
  v_session_id uuid;
  v_intro_id uuid;
  v_capsule_id uuid;
  v_chunk_id uuid;
  v_title text;
  v_summary text;
  v_front text;
  v_back text;
  v_page integer;
  v_position integer := 0;
  v_item jsonb;
  v_sections jsonb;
  v_definitions jsonb;
  v_formulas jsonb;
  v_concepts jsonb;
  v_objectives jsonb;
  v_capsules integer := 0;
  v_cards integer := 0;
begin
  -- Serialise toutes les publications d'un même document, même en cas de workers concurrents.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_document_id::text, 0));

  select * into v_doc
    from public.source_documents
   where id = p_document_id
   for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'document_not_found';
  end if;

  v_analysis := coalesce(v_doc.analysis, '{}'::jsonb);
  v_quality := coalesce(v_doc.quality_report, '{}'::jsonb);

  if v_quality->>'status' is distinct from 'passed'
     or v_analysis->>'status' is distinct from 'complete'
     or v_analysis->>'schema_version' is distinct from '1'
     or v_quality->>'analysis_sha256' is distinct from v_analysis->>'input_sha256' then
    raise exception using errcode = '22023', message = 'document_not_validated';
  end if;

  -- Idempotence : la publication déjà reliée à ce document est la source de vérité.
  select target_id into v_chapter_id
    from public.document_content_links
   where document_id = p_document_id and target_table = 'chapters'
   order by created_at
   limit 1;

  if v_chapter_id is not null then
    update public.chapters set status = 'published', updated_at = pg_catalog.now()
     where id = v_chapter_id;
    update public.lesson_sessions set is_available = true
     where chapter_id = v_chapter_id;
    update public.source_documents
       set status = 'published', progress = 100, processing_error = null,
           published_at = coalesce(published_at, pg_catalog.now()), updated_at = pg_catalog.now()
     where id = p_document_id;
    select count(*) into v_capsules from public.capsules where chapter_id = v_chapter_id;
    select count(*) into v_cards from public.cards where chapter_id = v_chapter_id;
    return pg_catalog.jsonb_build_object('ok', true, 'idempotent', true, 'chapter_id', v_chapter_id,
      'capsules', v_capsules, 'cards', v_cards);
  end if;

  if v_doc.target_level_id is null then
    raise exception using errcode = '22023', message = 'target_level_required';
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

  -- Verrou de concurrence métier : deux documents ne peuvent publier simultanément le même titre dans une matière.
  v_title := coalesce(
    nullif(pg_catalog.btrim(v_sections->0->>'title'), ''),
    nullif(pg_catalog.regexp_replace(v_doc.filename, '\.[^.]+$', ''), ''),
    'Cours importé'
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_subject.id::text || ':' || pg_catalog.lower(pg_catalog.btrim(v_title)), 1)
  );

  if exists (
    select 1 from public.chapters c
     where c.subject_id = v_subject.id
       and pg_catalog.lower(pg_catalog.btrim(c.title)) = pg_catalog.lower(pg_catalog.btrim(v_title))
  ) then
    raise exception using errcode = '23505', message = 'duplicate_chapter_requires_review';
  end if;

  insert into public.chapters(subject_id, title, position, status)
  values (
    v_subject.id, v_title,
    coalesce((select max(position) + 1 from public.chapters where subject_id = v_subject.id), 0),
    'draft'
  ) returning id into v_chapter_id;

  insert into public.lesson_sessions(chapter_id, title, position, is_available)
  values (v_chapter_id, v_title, 0, false)
  returning id into v_session_id;

  insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
  values (v_chapter_id, v_session_id, 'Résumé du cours', v_summary, 'intro', 3, 0)
  returning id into v_intro_id;
  v_capsules := 1;

  insert into public.document_content_links(document_id, target_table, target_id)
  values (p_document_id, 'subjects', v_subject.id),
         (p_document_id, 'chapters', v_chapter_id),
         (p_document_id, 'lesson_sessions', v_session_id),
         (p_document_id, 'capsules', v_intro_id)
  on conflict (document_id, target_table, target_id) do nothing;

  -- Sections : capsules de texte, provenance page/chunk si fournie par Gemini.
  for v_item in select value from pg_catalog.jsonb_array_elements(v_sections)
  loop
    if pg_catalog.btrim(coalesce(v_item->>'title','')) <> ''
       and pg_catalog.btrim(coalesce(v_item->>'summary','')) <> '' then
      v_page := nullif(v_item->'pages'->>0, '')::integer;
      v_chunk_id := null;
      if v_page is not null then
        select id into v_chunk_id from public.document_chunks
         where document_id = p_document_id and page_number = v_page
         order by position limit 1;
      end if;
      insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
      values (v_chapter_id, v_session_id, pg_catalog.left(pg_catalog.btrim(v_item->>'title'), 180),
        pg_catalog.left(pg_catalog.btrim(v_item->>'summary'), 12000), 'text', 3, v_capsules)
      returning id into v_capsule_id;
      insert into public.document_content_links(document_id, chunk_id, page_number, target_table, target_id)
      values (p_document_id, v_chunk_id, v_page, 'capsules', v_capsule_id)
      on conflict (document_id, target_table, target_id) do nothing;
      v_capsules := v_capsules + 1;
    end if;
  end loop;

  -- Objectifs pédagogiques, définitions et formules restent des ressources de cours ; aucune consigne du document n'est exécutée.
  if pg_catalog.jsonb_array_length(v_objectives) > 0 then
    insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
    values (v_chapter_id, v_session_id, 'Objectifs pédagogiques',
      (select pg_catalog.string_agg('• ' || pg_catalog.left(pg_catalog.btrim(value #>> '{}'), 700), E'\n')
         from pg_catalog.jsonb_array_elements(v_objectives)),
      'tip', 2, v_capsules);
    v_capsules := v_capsules + 1;
  end if;

  if pg_catalog.jsonb_array_length(v_definitions) > 0 then
    insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
    values (v_chapter_id, v_session_id, 'Définitions essentielles',
      (select pg_catalog.string_agg(pg_catalog.left(pg_catalog.btrim(value->>'term'), 300) || ' : ' ||
        pg_catalog.left(pg_catalog.btrim(value->>'definition'), 1500), E'\n\n')
       from pg_catalog.jsonb_array_elements(v_definitions)),
      'rule', 3, v_capsules);
    v_capsules := v_capsules + 1;
  end if;

  if pg_catalog.jsonb_array_length(v_formulas) > 0 then
    insert into public.capsules(chapter_id, session_id, title, body, kind, minutes, position)
    values (v_chapter_id, v_session_id, 'Formules et relations',
      (select pg_catalog.string_agg(pg_catalog.left(pg_catalog.btrim(value->>'expression'), 500) || ' — ' ||
        pg_catalog.left(pg_catalog.btrim(value->>'meaning'), 1200), E'\n\n')
       from pg_catalog.jsonb_array_elements(v_formulas)),
      'rule', 3, v_capsules);
    v_capsules := v_capsules + 1;
  end if;

  -- Cartes de mémorisation construites depuis les notions validées.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(v_concepts || v_definitions)
  loop
    v_front := coalesce(nullif(pg_catalog.btrim(v_item->>'term'), ''), '');
    v_back := coalesce(nullif(pg_catalog.btrim(v_item->>'definition'), ''),
                       nullif(pg_catalog.btrim(v_item->>'explanation'), ''), '');
    if v_front <> '' and v_back <> '' then
      insert into public.cards(chapter_id, capsule_id, kind, front, back, explanation, position)
      values (v_chapter_id, v_intro_id, 'flashcard',
        pg_catalog.left(v_front, 1200), pg_catalog.left(v_back, 5000), null, v_position);
      v_position := v_position + 1;
      v_cards := v_cards + 1;
    end if;
  end loop;

  for v_item in select value from pg_catalog.jsonb_array_elements(v_formulas)
  loop
    v_front := coalesce(nullif(pg_catalog.btrim(v_item->>'expression'), ''), '');
    v_back := coalesce(nullif(pg_catalog.btrim(v_item->>'meaning'), ''), '');
    if v_front <> '' and v_back <> '' then
      insert into public.cards(chapter_id, capsule_id, kind, front, back, position)
      values (v_chapter_id, v_intro_id, 'flashcard',
        pg_catalog.left(v_front, 1200), pg_catalog.left(v_back, 5000), v_position);
      v_position := v_position + 1;
      v_cards := v_cards + 1;
    end if;
  end loop;

  if v_capsules < 1 then
    raise exception using errcode = '22023', message = 'no_publishable_resources';
  end if;

  update public.chapters set status = 'published', updated_at = pg_catalog.now()
   where id = v_chapter_id;
  update public.lesson_sessions set is_available = true
   where id = v_session_id;
  update public.source_documents
     set status = 'published', progress = 100, processing_error = null,
         published_at = pg_catalog.now(),
         quality_report = v_quality || pg_catalog.jsonb_build_object('publication',
           pg_catalog.jsonb_build_object('status','published','chapter_id',v_chapter_id,
             'session_id',v_session_id,'capsules',v_capsules,'cards',v_cards,'published_at',pg_catalog.now())),
         updated_at = pg_catalog.now()
   where id = p_document_id;

  return pg_catalog.jsonb_build_object('ok', true, 'idempotent', false, 'chapter_id', v_chapter_id,
    'session_id', v_session_id, 'subject_id', v_subject.id, 'capsules', v_capsules, 'cards', v_cards);
end;
$function$;

revoke all on function public.publish_document_resources(uuid) from public, anon, authenticated;
grant execute on function public.publish_document_resources(uuid) to service_role;
comment on function public.publish_document_resources(uuid) is
  'Atomic, idempotent publication of a passed source document into the existing KALYNO learning catalog. Service-role only.';
