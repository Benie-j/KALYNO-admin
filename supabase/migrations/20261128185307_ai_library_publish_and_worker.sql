alter table public.source_documents
  add column target_level_id text references public.levels(id) on delete set null;
create index source_documents_target_level_idx on public.source_documents (target_level_id);

alter table public.ai_usage_logs drop constraint ai_usage_logs_action_check;
alter table public.ai_usage_logs add constraint ai_usage_logs_action_check
  check (action = any (array['grade','assist','library_extract','library_analyze']));

create or replace function public.library_publish_document(
  p_document_id uuid,
  p_subject_id uuid,
  p_subject_name text,
  p_chapters jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.source_documents%rowtype;
  v_subject_id uuid;
  v_subject_created boolean := false;
  v_ch jsonb; v_se jsonb; v_bl jsonb;
  v_chapter_id uuid; v_session_id uuid; v_capsule_id uuid;
  v_ch_pos int; v_se_pos int; v_bl_pos int;
  v_n_ch int := 0; v_n_se int := 0; v_n_ca int := 0;
  v_chapter_ids uuid[] := '{}';
  v_session_ids uuid[] := '{}';
  v_title text; v_body text; v_kind text; v_minutes int;
  v_chunk uuid; v_page int; v_first_page int; v_first_chunk uuid;
begin
  select * into v_doc from public.source_documents where id = p_document_id for update;
  if not found then raise exception 'LIB: document introuvable'; end if;
  if v_doc.status = 'published' then return jsonb_build_object('already_published', true); end if;
  if v_doc.target_level_id is null then raise exception 'LIB: niveau cible manquant'; end if;
  if jsonb_typeof(p_chapters) <> 'array' or jsonb_array_length(p_chapters) = 0 then
    raise exception 'LIB: aucun chapitre à publier';
  end if;

  if p_subject_id is not null then
    select id into v_subject_id from public.subjects where id = p_subject_id and level_id = v_doc.target_level_id;
    if v_subject_id is null then raise exception 'LIB: matière hors du niveau cible'; end if;
  else
    p_subject_name := btrim(coalesce(p_subject_name, ''));
    if length(p_subject_name) < 2 or length(p_subject_name) > 80 then raise exception 'LIB: nom de matière invalide'; end if;
    insert into public.subjects (level_id, name, emoji, coefficient, position, is_active)
      values (v_doc.target_level_id, p_subject_name, '📘', 1,
              coalesce((select max(position) + 1 from public.subjects where level_id = v_doc.target_level_id), 0), true)
      on conflict (level_id, name) do nothing
      returning id into v_subject_id;
    if v_subject_id is null then
      select id into v_subject_id from public.subjects where level_id = v_doc.target_level_id and name = p_subject_name;
    else
      v_subject_created := true;
    end if;
  end if;
  insert into public.document_content_links (document_id, target_table, target_id)
    values (p_document_id, 'subjects', v_subject_id);

  for v_ch in select * from jsonb_array_elements(p_chapters) loop
    v_title := btrim(coalesce(v_ch->>'title', ''));
    if v_title = '' then raise exception 'LIB: chapitre sans titre'; end if;
    if exists (select 1 from public.chapters where subject_id = v_subject_id and lower(btrim(title)) = lower(v_title)) then
      raise exception 'LIB_DUPLICATE: le chapitre « % » existe déjà dans cette matière', v_title;
    end if;
    select coalesce(max(position) + 1, 0) into v_ch_pos from public.chapters where subject_id = v_subject_id;
    insert into public.chapters (subject_id, title, position, status)
      values (v_subject_id, v_title, v_ch_pos, 'draft') returning id into v_chapter_id;
    v_chapter_ids := v_chapter_ids || v_chapter_id;
    v_n_ch := v_n_ch + 1;
    v_first_page := null; v_first_chunk := null;
    v_bl_pos := 0; v_se_pos := 0;

    for v_se in select * from jsonb_array_elements(coalesce(v_ch->'sessions', '[]'::jsonb)) loop
      v_title := btrim(coalesce(v_se->>'title', ''));
      if v_title = '' then raise exception 'LIB: séance sans titre'; end if;
      insert into public.lesson_sessions (chapter_id, title, position, is_available)
        values (v_chapter_id, v_title, v_se_pos, false) returning id into v_session_id;
      v_session_ids := v_session_ids || v_session_id;
      v_se_pos := v_se_pos + 1; v_n_se := v_n_se + 1;
      insert into public.document_content_links (document_id, target_table, target_id)
        values (p_document_id, 'lesson_sessions', v_session_id);

      for v_bl in select * from jsonb_array_elements(coalesce(v_se->'blocks', '[]'::jsonb)) loop
        v_title := btrim(coalesce(v_bl->>'title', ''));
        v_body := btrim(coalesce(v_bl->>'body', ''));
        if v_title = '' or v_body = '' then raise exception 'LIB: bloc vide'; end if;
        v_kind := coalesce(v_bl->>'kind', 'text');
        if v_kind not in ('intro','text','rule','tip','pitfall') then v_kind := 'text'; end if;
        v_minutes := least(10, greatest(1, coalesce((v_bl->>'minutes')::int, 3)));
        v_page := nullif(v_bl->>'page_number', '')::int;
        v_chunk := nullif(v_bl->>'chunk_id', '')::uuid;
        if v_chunk is not null and not exists
          (select 1 from public.document_chunks where id = v_chunk and document_id = p_document_id) then
          v_chunk := null;
        end if;
        insert into public.capsules (chapter_id, title, body, minutes, position, kind, is_high_yield, session_id)
          values (v_chapter_id, v_title, v_body, v_minutes, v_bl_pos, v_kind, false, v_session_id)
          returning id into v_capsule_id;
        v_bl_pos := v_bl_pos + 1; v_n_ca := v_n_ca + 1;
        insert into public.document_content_links (document_id, chunk_id, page_number, target_table, target_id)
          values (p_document_id, v_chunk, v_page, 'capsules', v_capsule_id);
        v_first_page := coalesce(v_first_page, v_page);
        v_first_chunk := coalesce(v_first_chunk, v_chunk);
      end loop;
    end loop;

    insert into public.document_content_links (document_id, chunk_id, page_number, target_table, target_id)
      values (p_document_id, v_first_chunk, v_first_page, 'chapters', v_chapter_id);
  end loop;

  if v_n_ca = 0 then raise exception 'LIB: aucun bloc à publier'; end if;

  update public.lesson_sessions set is_available = true where id = any(v_session_ids);
  update public.chapters set status = 'published' where id = any(v_chapter_ids);
  update public.source_documents
     set status = 'published', progress = 100, published_at = now(), processing_error = null
   where id = p_document_id;

  return jsonb_build_object('subject_id', v_subject_id, 'subject_created', v_subject_created,
    'chapters', v_n_ch, 'sessions', v_n_se, 'capsules', v_n_ca);
end;
$$;
revoke all on function public.library_publish_document(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.library_publish_document(uuid, uuid, text, jsonb) to service_role;

select cron.schedule(
  'kalyno-library-worker',
  '* * * * *',
  $cmd$
  select net.http_post(
    url := 'https://nscxeuaouowaemlqjagk.supabase.co/functions/v1/kalyno-library',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-kalyno-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'kalyno_cron_secret')
    ),
    body := jsonb_build_object('action', 'process'),
    timeout_milliseconds := 120000
  )
  where exists (select 1 from public.document_processing_jobs where state in ('queued', 'running'));
  $cmd$
);
