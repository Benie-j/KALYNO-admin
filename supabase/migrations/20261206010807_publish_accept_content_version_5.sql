-- La fonction d'analyse écrit désormais content_version = 5 ; la publication n'acceptait que la version 4
-- (document_not_validated pour toute nouvelle analyse). On accepte 4 et 5, sans autre changement.
do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d
    from pg_proc p
   where p.proname = 'publish_document_resources' and p.pronamespace = 'public'::regnamespace;
  if position('v_analysis->>''content_version'' is distinct from ''5''' in d) > 0 then
    return; -- déjà appliqué
  end if;
  if position('v_analysis->>''content_version'' is distinct from ''4''' in d) = 0 then
    raise exception 'motif de contrôle de version introuvable dans publish_document_resources';
  end if;
  d := replace(d, 'v_analysis->>''content_version'' is distinct from ''4''',
    '(v_analysis->>''content_version'' is distinct from ''4'' and v_analysis->>''content_version'' is distinct from ''5'')');
  execute d;
end $$;
