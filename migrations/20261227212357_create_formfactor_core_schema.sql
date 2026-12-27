-- FormFactor Core Normalized Schema & Row-Level Security Policies
-- Follows AWS Amplify Gen 3 Postgres & RLS best practices:
--   - UUID primary keys (prevents sequential ID probing)
--   - owner_id text default auth.uid() referencing auth."user"(id)
--   - Explicit ENABLE ROW LEVEL SECURITY + per-operation policies wrapping (select auth.uid())
--   - Explicit GRANTs (private tables: authenticated only; reference catalogs: read-only)

-- ============================================================================
-- 1. REFERENCE CATALOGS (Read-only for authenticated & anon; seeded via migration)
-- ============================================================================

create table public.materials (
  code                  text primary key,
  name                  text not null,
  category              text not null check (category in ('plastic', 'metal', 'other')),
  density_g_cm3         numeric(8, 4) not null check (density_g_cm3 > 0),
  tensile_strength_mpa  numeric(10, 2),
  yield_strength_mpa    numeric(10, 2),
  elastic_modulus_gpa   numeric(10, 3),
  max_service_temp_c    numeric(8, 2),
  compatible_processes  text[] not null default '{}',
  source_reference      text not null,
  is_generic_reference  boolean not null default true,
  limitations           text,
  created_at            timestamptz not null default now()
);

alter table public.materials enable row level security;
create policy "materials_read_all" on public.materials
  for select to anon, authenticated using (true);
grant select on public.materials to anon, authenticated;

create table public.manufacturing_profiles (
  code                    text primary key,
  name                    text not null,
  process                 text not null check (process in ('fdm', 'sla', 'cnc', 'injection_moulding')),
  build_volume_x_mm       numeric(10, 2) not null check (build_volume_x_mm > 0),
  build_volume_y_mm       numeric(10, 2) not null check (build_volume_y_mm > 0),
  build_volume_z_mm       numeric(10, 2) not null check (build_volume_z_mm > 0),
  min_wall_thickness_mm   numeric(6, 3) not null check (min_wall_thickness_mm > 0),
  max_overhang_deg        numeric(5, 2) not null check (max_overhang_deg >= 0 and max_overhang_deg <= 90),
  min_clearance_mm        numeric(6, 3) not null check (min_clearance_mm >= 0),
  is_validated_in_mvp     boolean not null default false,
  notes                   text,
  created_at              timestamptz not null default now()
);

alter table public.manufacturing_profiles enable row level security;
create policy "manufacturing_profiles_read_all" on public.manufacturing_profiles
  for select to anon, authenticated using (true);
grant select on public.manufacturing_profiles to anon, authenticated;

-- Future-expansion verified manufacturer directory (empty until real integrations exist)
create table public.suppliers (
  id                      uuid primary key default gen_random_uuid(),
  name                    text not null,
  verified_source         text not null,
  regions                 text[] not null default '{}',
  supported_processes     text[] not null default '{}',
  supported_materials     text[] not null default '{}',
  min_order_quantity      integer check (min_order_quantity is null or min_order_quantity > 0),
  website_url             text,
  is_active               boolean not null default false,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

alter table public.suppliers enable row level security;
create policy "suppliers_read_active" on public.suppliers
  for select to authenticated using (is_active = true);
grant select on public.suppliers to authenticated;

-- ============================================================================
-- 2. ORGANIZATIONS (Private workspace grouping)
-- ============================================================================

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  owner_id    text not null default auth.uid() references auth."user"(id) on delete cascade,
  name        text not null check (char_length(trim(name)) > 0),
  slug        text not null unique,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index organizations_owner_id_idx on public.organizations (owner_id);
alter table public.organizations enable row level security;
create policy "organizations_select_own" on public.organizations
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "organizations_insert_own" on public.organizations
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "organizations_update_own" on public.organizations
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "organizations_delete_own" on public.organizations
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.organizations to authenticated;

-- ============================================================================
-- 3. PROJECTS & DESIGNS
-- ============================================================================

create table public.projects (
  id               uuid primary key default gen_random_uuid(),
  owner_id         text not null default auth.uid() references auth."user"(id) on delete cascade,
  organization_id  uuid references public.organizations(id) on delete set null,
  name             text not null check (char_length(trim(name)) > 0),
  description      text,
  folder           text,
  default_units    text not null default 'mm' check (default_units in ('mm', 'cm', 'in')),
  default_process  text not null default 'fdm' check (default_process in ('fdm', 'sla', 'cnc', 'injection_moulding')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index projects_owner_id_idx on public.projects (owner_id);
create index projects_org_id_idx on public.projects (organization_id);
alter table public.projects enable row level security;
create policy "projects_select_own" on public.projects
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "projects_insert_own" on public.projects
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "projects_update_own" on public.projects
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "projects_delete_own" on public.projects
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.projects to authenticated;

create table public.designs (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           text not null default auth.uid() references auth."user"(id) on delete cascade,
  project_id         uuid not null references public.projects(id) on delete cascade,
  name               text not null check (char_length(trim(name)) > 0),
  category           text,
  active_version_id  uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index designs_owner_id_idx on public.designs (owner_id);
create index designs_project_id_idx on public.designs (project_id);
alter table public.designs enable row level security;
create policy "designs_select_own" on public.designs
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "designs_insert_own" on public.designs
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "designs_update_own" on public.designs
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "designs_delete_own" on public.designs
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.designs to authenticated;

-- ============================================================================
-- 4. DESIGN VERSIONS, SPECIFICATIONS & COMPONENTS
-- ============================================================================

create table public.design_versions (
  id                     uuid primary key default gen_random_uuid(),
  owner_id               text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_id              uuid not null references public.designs(id) on delete cascade,
  version_number         integer not null check (version_number > 0),
  summary                text,
  units                  text not null default 'mm' check (units in ('mm', 'cm', 'in')),
  manufacturing_process  text not null default 'fdm' check (manufacturing_process in ('fdm', 'sla', 'cnc', 'injection_moulding')),
  profile_code           text references public.manufacturing_profiles(code),
  cad_ir_schema_version  text not null default '1.0.0',
  cad_ir                 jsonb,
  bounding_box_mm        jsonb,
  estimated_volume_cm3   numeric(12, 4),
  estimated_mass_g       numeric(12, 3),
  created_at             timestamptz not null default now(),
  unique (design_id, version_number)
);

create index design_versions_owner_id_idx on public.design_versions (owner_id);
create index design_versions_design_id_idx on public.design_versions (design_id);
alter table public.design_versions enable row level security;
create policy "design_versions_select_own" on public.design_versions
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "design_versions_insert_own" on public.design_versions
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "design_versions_update_own" on public.design_versions
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "design_versions_delete_own" on public.design_versions
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.design_versions to authenticated;

alter table public.designs
  add constraint designs_active_version_fk
  foreign key (active_version_id) references public.design_versions(id) on delete set null;

create table public.design_specifications (
  id                       uuid primary key default gen_random_uuid(),
  owner_id                 text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_id                uuid not null references public.designs(id) on delete cascade,
  design_version_id        uuid references public.design_versions(id) on delete set null,
  schema_version           text not null default '1.0.0',
  status                   text not null default 'draft' check (status in ('draft', 'awaiting_approval', 'approved', 'superseded')),
  confirmed_requirements   jsonb not null default '{}'::jsonb,
  proposed_suggestions     jsonb not null default '[]'::jsonb,
  unresolved_questions     jsonb not null default '[]'::jsonb,
  engineering_assumptions  jsonb not null default '[]'::jsonb,
  specification_payload    jsonb not null default '{}'::jsonb,
  approved_at              timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index design_specifications_owner_id_idx on public.design_specifications (owner_id);
create index design_specifications_design_id_idx on public.design_specifications (design_id);
alter table public.design_specifications enable row level security;
create policy "design_specifications_select_own" on public.design_specifications
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "design_specifications_insert_own" on public.design_specifications
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "design_specifications_update_own" on public.design_specifications
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "design_specifications_delete_own" on public.design_specifications
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.design_specifications to authenticated;

create table public.components (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_version_id     uuid not null references public.design_versions(id) on delete cascade,
  stable_component_key  text not null,
  name                  text not null,
  material_code         text references public.materials(code),
  parameters            jsonb not null default '{}'::jsonb,
  dimensions_mm         jsonb,
  volume_cm3            numeric(12, 4),
  mass_g                numeric(12, 3),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (design_version_id, stable_component_key)
);

create index components_owner_id_idx on public.components (owner_id);
create index components_version_id_idx on public.components (design_version_id);
alter table public.components enable row level security;
create policy "components_select_own" on public.components
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "components_insert_own" on public.components
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "components_update_own" on public.components
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "components_delete_own" on public.components
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.components to authenticated;

-- ============================================================================
-- 5. AI CONVERSATIONS & MESSAGES
-- ============================================================================

create table public.conversations (
  id          uuid primary key default gen_random_uuid(),
  owner_id    text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_id   uuid not null references public.designs(id) on delete cascade,
  title       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index conversations_owner_id_idx on public.conversations (owner_id);
create index conversations_design_id_idx on public.conversations (design_id);
alter table public.conversations enable row level security;
create policy "conversations_select_own" on public.conversations
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "conversations_insert_own" on public.conversations
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "conversations_update_own" on public.conversations
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "conversations_delete_own" on public.conversations
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, update, delete on public.conversations to authenticated;

create table public.conversation_messages (
  id                uuid primary key default gen_random_uuid(),
  owner_id          text not null default auth.uid() references auth."user"(id) on delete cascade,
  conversation_id   uuid not null references public.conversations(id) on delete cascade,
  role              text not null check (role in ('user', 'assistant', 'system')),
  content           text not null,
  model_id          text,
  structured_data   jsonb,
  reference_s3_key  text,
  created_at        timestamptz not null default now()
);

create index conversation_messages_owner_id_idx on public.conversation_messages (owner_id);
create index conversation_messages_conv_id_idx on public.conversation_messages (conversation_id, created_at);
alter table public.conversation_messages enable row level security;
create policy "conversation_messages_select_own" on public.conversation_messages
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "conversation_messages_insert_own" on public.conversation_messages
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "conversation_messages_delete_own" on public.conversation_messages
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, delete on public.conversation_messages to authenticated;

-- ============================================================================
-- 6. ASYNCHRONOUS CAD JOBS, VALIDATION REPORTS & ENGINEERING FILES
-- ============================================================================

create table public.cad_jobs (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_id          uuid not null references public.designs(id) on delete cascade,
  design_version_id  uuid references public.design_versions(id) on delete set null,
  job_type           text not null check (job_type in ('generate', 'modify_component', 'validate', 'export')),
  status             text not null default 'queued' check (
    status in (
      'queued', 'interpreting', 'awaiting_clarification', 'planning',
      'generating', 'validating', 'correcting', 'completed', 'failed', 'cancelled'
    )
  ),
  attempt_count      integer not null default 0,
  max_attempts       integer not null default 3,
  idempotency_key    text,
  input_payload      jsonb not null default '{}'::jsonb,
  result_summary     jsonb,
  error_message      text,
  error_details      jsonb,
  started_at         timestamptz,
  completed_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index cad_jobs_owner_id_idx on public.cad_jobs (owner_id);
create index cad_jobs_design_id_idx on public.cad_jobs (design_id, created_at desc);
create unique index cad_jobs_owner_idempotency_idx on public.cad_jobs (owner_id, idempotency_key)
  where idempotency_key is not null;
alter table public.cad_jobs enable row level security;
create policy "cad_jobs_select_own" on public.cad_jobs
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "cad_jobs_insert_own" on public.cad_jobs
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "cad_jobs_update_own" on public.cad_jobs
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
grant select, insert, update on public.cad_jobs to authenticated;

create table public.validation_reports (
  id                     uuid primary key default gen_random_uuid(),
  owner_id               text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_version_id      uuid not null references public.design_versions(id) on delete cascade,
  cad_job_id             uuid references public.cad_jobs(id) on delete set null,
  manufacturing_process  text not null check (manufacturing_process in ('fdm', 'sla', 'cnc', 'injection_moulding')),
  profile_code           text references public.manufacturing_profiles(code),
  overall_status         text not null check (overall_status in ('passed', 'failed', 'warning', 'not_checked')),
  engine_name            text not null,
  engine_version         text not null,
  checks                 jsonb not null default '[]'::jsonb,
  summary                text,
  created_at             timestamptz not null default now()
);

create index validation_reports_owner_id_idx on public.validation_reports (owner_id);
create index validation_reports_version_id_idx on public.validation_reports (design_version_id, created_at desc);
alter table public.validation_reports enable row level security;
create policy "validation_reports_select_own" on public.validation_reports
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "validation_reports_insert_own" on public.validation_reports
  for insert to authenticated with check ((select auth.uid()) = owner_id);
grant select, insert on public.validation_reports to authenticated;

create table public.engineering_files (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_version_id     uuid not null references public.design_versions(id) on delete cascade,
  component_key         text,
  format                text not null check (format in ('step', 'stl', '3mf', 'glb', 'dxf', 'py')),
  filename              text not null,
  s3_bucket             text not null,
  s3_key                text not null,
  content_type          text not null,
  byte_size             bigint not null check (byte_size >= 0),
  sha256_checksum       text,
  roundtrip_verified    boolean not null default false,
  export_settings       jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now()
);

create index engineering_files_owner_id_idx on public.engineering_files (owner_id);
create index engineering_files_version_id_idx on public.engineering_files (design_version_id);
alter table public.engineering_files enable row level security;
create policy "engineering_files_select_own" on public.engineering_files
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "engineering_files_insert_own" on public.engineering_files
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "engineering_files_delete_own" on public.engineering_files
  for delete to authenticated using ((select auth.uid()) = owner_id);
grant select, insert, delete on public.engineering_files to authenticated;

create table public.export_jobs (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              text not null default auth.uid() references auth."user"(id) on delete cascade,
  design_version_id     uuid not null references public.design_versions(id) on delete cascade,
  component_key         text,
  format                text not null check (format in ('step', 'stl', '3mf', 'glb', 'dxf', 'py')),
  settings              jsonb not null default '{}'::jsonb,
  status                text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  engineering_file_id   uuid references public.engineering_files(id) on delete set null,
  error_message         text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index export_jobs_owner_id_idx on public.export_jobs (owner_id);
create index export_jobs_version_id_idx on public.export_jobs (design_version_id);
alter table public.export_jobs enable row level security;
create policy "export_jobs_select_own" on public.export_jobs
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "export_jobs_insert_own" on public.export_jobs
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "export_jobs_update_own" on public.export_jobs
  for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
grant select, insert, update on public.export_jobs to authenticated;

-- ============================================================================
-- 7. AUDIT LOGS (Append-only security & engineering trail)
-- ============================================================================

create table public.audit_logs (
  id             uuid primary key default gen_random_uuid(),
  owner_id       text not null default auth.uid() references auth."user"(id) on delete cascade,
  action         text not null,
  resource_type  text not null,
  resource_id    text,
  metadata       jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);

create index audit_logs_owner_id_idx on public.audit_logs (owner_id, created_at desc);
alter table public.audit_logs enable row level security;
create policy "audit_logs_select_own" on public.audit_logs
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "audit_logs_insert_own" on public.audit_logs
  for insert to authenticated with check ((select auth.uid()) = owner_id);
grant select, insert on public.audit_logs to authenticated;
