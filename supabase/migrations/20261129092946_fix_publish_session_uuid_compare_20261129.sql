do $$
declare
  v_definition text;
begin
  v_definition := pg_catalog.pg_get_functiondef('public.publish_document_resources(uuid)'::regprocedure);
  if position('v_existing_session_id is not null and v_existing_session_id is distinct from v_session_id::text' in v_definition) = 0 then
    raise exception 'expected UUID/text comparison not found; refusing blind replacement';
  end if;
  v_definition := pg_catalog.replace(
    v_definition,
    'v_existing_session_id is not null and v_existing_session_id is distinct from v_session_id::text',
    'v_existing_session_id is not null and v_existing_session_id is distinct from v_session_id'
  );
  execute v_definition;
end
$$;
