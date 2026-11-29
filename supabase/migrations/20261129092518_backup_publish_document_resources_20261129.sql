do $$
declare
  v_definition text;
begin
  v_definition := pg_catalog.pg_get_functiondef('public.publish_document_resources(uuid)'::regprocedure);
  v_definition := pg_catalog.replace(
    v_definition,
    'public.publish_document_resources(',
    'public.publish_document_resources_rollback_20261129('
  );
  execute v_definition;
end
$$;

revoke all on function public.publish_document_resources_rollback_20261129(uuid) from public;
revoke all on function public.publish_document_resources_rollback_20261129(uuid) from anon, authenticated;
grant execute on function public.publish_document_resources_rollback_20261129(uuid) to service_role, postgres;
