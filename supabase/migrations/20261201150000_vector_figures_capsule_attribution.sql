-- Déjà appliquée en base : ce fichier sert uniquement d'historique, ne pas la rejouer à la main.
alter table public.document_vector_figures
  add column if not exists capsule_id uuid null references public.capsules(id) on delete set null,
  add column if not exists chunk_id uuid null references public.document_chunks(id) on delete set null,
  add column if not exists page_width numeric null check (page_width is null or page_width > 0),
  add column if not exists page_height numeric null check (page_height is null or page_height > 0),
  add column if not exists bounds_pdf jsonb not null default '{}'::jsonb check (jsonb_typeof(bounds_pdf) = 'object'),
  add column if not exists display_order integer not null default 0;
create index if not exists document_vector_figures_capsule_idx
  on public.document_vector_figures(capsule_id) where capsule_id is not null;
drop policy if exists document_vector_figures_read on public.document_vector_figures;
create policy document_vector_figures_read on public.document_vector_figures
  for select to anon, authenticated
  using (public.is_admin() or (capsule_id is not null
    and exists (select 1 from public.capsules c where c.id = document_vector_figures.capsule_id)));
grant select on table public.document_vector_figures to anon;
create or replace view public.capsule_vector_figures_v with (security_invoker = true) as
select v.capsule_id, v.id as figure_id, nullif(btrim(v.label), '') as label, v.spec,
  round(((v.spec->>'w')::numeric) / nullif((v.spec->>'h')::numeric, 0), 4) as aspect_ratio,
  v.page_number,
  row_number() over (partition by v.capsule_id
    order by v.display_order, v.page_number,
             coalesce((v.bounds_pdf->>'y')::numeric, 0), coalesce((v.bounds_pdf->>'x')::numeric, 0), v.created_at) as display_order,
  v.updated_at
from public.document_vector_figures v where v.capsule_id is not null;
grant select on public.capsule_vector_figures_v to anon, authenticated;
drop trigger if exists bump_content_version_vector_figures on public.document_vector_figures;
create trigger bump_content_version_vector_figures
  after insert or update or delete on public.document_vector_figures
  for each statement execute function public.bump_content_version();
