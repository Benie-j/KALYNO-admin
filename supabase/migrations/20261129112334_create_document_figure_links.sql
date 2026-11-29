create table if not exists public.document_figure_links (
  id uuid primary key default gen_random_uuid(),
  figure_id uuid not null
    references public.document_figures(id) on delete cascade,
  capsule_id uuid not null
    references public.capsules(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint document_figure_links_figure_capsule_unique
    unique (figure_id, capsule_id)
);

create index if not exists document_figure_links_capsule_idx
  on public.document_figure_links(capsule_id);

alter table public.document_figure_links enable row level security;

revoke all on table public.document_figure_links from public, anon, authenticated;
grant all on table public.document_figure_links to service_role;
