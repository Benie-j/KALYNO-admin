create table if not exists public.document_figures (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete cascade,
  capsule_id uuid null references public.capsules(id) on delete set null,
  page_number integer not null check (page_number > 0),
  storage_path text not null,
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp')),
  checksum_sha256 text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check (byte_size > 0),
  image_width integer not null check (image_width > 0),
  image_height integer not null check (image_height > 0),
  page_width numeric null check (page_width is null or page_width > 0),
  page_height numeric null check (page_height is null or page_height > 0),
  bounds_pdf jsonb not null default '{}'::jsonb check (jsonb_typeof(bounds_pdf) = 'object'),
  extraction_method text not null check (
    extraction_method in (
      'pdf_image_xobject',
      'pdf_inline_image',
      'pdf_image_mask',
      'pdf_scanned_page'
    )
  ),
  figure_type text null,
  description text null,
  nearby_text text null,
  analysis_status text not null default 'pending'
    check (analysis_status in ('pending','complete','failed','not_needed')),
  analysis_model text null,
  analysis_error text null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_figures_storage_path_unique unique (storage_path),
  constraint document_figures_document_checksum_unique
    unique (document_id, checksum_sha256)
);

create index if not exists document_figures_document_page_idx
  on public.document_figures(document_id, page_number);

create index if not exists document_figures_capsule_idx
  on public.document_figures(capsule_id)
  where capsule_id is not null;

alter table public.document_figures enable row level security;

revoke all on table public.document_figures from public, anon, authenticated;
grant all on table public.document_figures to service_role;
