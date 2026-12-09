-- ============================================================================
-- Q-CON PR Manager — Supabase Database & Storage Setup (01_schema.sql)
-- รันไฟล์นี้ครั้งเดียวใน Supabase -> SQL Editor (สำหรับสร้างฐานข้อมูลใหม่)
-- ============================================================================

-- 1. ตารางข้อมูลหลักใบ PR
create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  pr_no text unique not null,
  po_no text,
  pr_date date not null default current_date,
  required_date date,
  department text,
  purch_group text,
  category text,
  job_no text,
  plant text,
  area text,
  asset_name text,
  need_moc boolean not null default false,
  moc_no text,
  objective text,
  io_no text,
  gl_account text,
  cost_center text,
  requester text,
  approver text,
  remarks text,
  estimated_total numeric(14,2) not null default 0,
  status text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  actual_receive_date date,
  actual_cost numeric(14,2),
  close_note text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. ตารางรายการสินค้า/บริการในแต่ละใบ PR
create table if not exists public.pr_items (
  id uuid primary key default gen_random_uuid(),
  pr_id uuid not null references public.purchase_requests(id) on delete cascade,
  line_no int not null,
  item_code text,
  description text not null,
  specification text,
  part_no text,
  unit text,
  unit_price numeric(14,2) not null default 0,
  quantity numeric(14,2) not null default 1,
  line_total numeric(14,2) generated always as (unit_price * quantity) stored
);

-- 3. ตารางไฟล์แนบใบเสนอราคา และ ภาพประกอบ (file / link / photo)
create table if not exists public.pr_attachments (
  id uuid primary key default gen_random_uuid(),
  pr_id uuid not null references public.purchase_requests(id) on delete cascade,
  attachment_type text not null check (attachment_type in ('file', 'link', 'photo')),
  file_name text not null,
  caption text,
  storage_path text,
  external_url text,
  mime_type text,
  file_size bigint,
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- 4. ตาราง Master Data สำหรับหน้า Settings (รองรับ Soft Delete ด้วย is_active)
create table if not exists public.master_data (
  id uuid primary key default gen_random_uuid(),
  data_type text not null check (data_type in (
    'requester', 'purch_group', 'plant', 'cost_center',
    'io_no', 'gl_account', 'department', 'category', 'unit'
  )),
  code text not null,
  label text not null,
  meta jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (data_type, code)
);

-- 5. Trigger อัปเดต updated_at อัตโนมัติ
create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_pr_updated_at on public.purchase_requests;
create trigger trg_pr_updated_at
before update on public.purchase_requests
for each row execute function public.set_updated_at();

-- 6. Indexes สำหรับหน้า Dashboard และตัวกรองประวัติ
create index if not exists idx_pr_po_no on public.purchase_requests(po_no);
create index if not exists idx_pr_cost_center on public.purchase_requests(cost_center);
create index if not exists idx_pr_io_no on public.purchase_requests(io_no);
create index if not exists idx_pr_requester on public.purchase_requests(requester);
create index if not exists idx_pr_plant on public.purchase_requests(plant);
create index if not exists idx_pr_required_date on public.purchase_requests(required_date);
create index if not exists idx_pr_status on public.purchase_requests(status);
create index if not exists idx_pr_items_pr_id on public.pr_items(pr_id);
create index if not exists idx_pr_attachments_pr_id on public.pr_attachments(pr_id);
create index if not exists idx_master_data_type on public.master_data(data_type, is_active);

-- 7. มอบสิทธิ์ระดับ Schema และตารางให้กลุ่มผู้ใช้ที่ล็อกอิน (authenticated)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table
  public.purchase_requests,
  public.pr_items,
  public.pr_attachments,
  public.master_data
to authenticated;
grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

-- 8. Row Level Security (บังคับล็อกอินผ่าน Supabase Auth ก่อนใช้งาน)
alter table public.purchase_requests enable row level security;
alter table public.pr_items enable row level security;
alter table public.pr_attachments enable row level security;
alter table public.master_data enable row level security;

drop policy if exists "Authenticated full access pr" on public.purchase_requests;
create policy "Authenticated full access pr" on public.purchase_requests
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated full access pr_items" on public.pr_items;
create policy "Authenticated full access pr_items" on public.pr_items
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated full access pr_attachments" on public.pr_attachments;
create policy "Authenticated full access pr_attachments" on public.pr_attachments
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated full access master_data" on public.master_data;
create policy "Authenticated full access master_data" on public.master_data
  for all to authenticated using (true) with check (true);

-- 9. Private Storage Bucket สำหรับเก็บใบเสนอราคาและภาพประกอบ (จำกัด 5MB/ไฟล์)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pr-quotations',
  'pr-quotations',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Authenticated access quotations" on storage.objects;
create policy "Authenticated access quotations" on storage.objects
  for all to authenticated
  using (bucket_id = 'pr-quotations')
  with check (bucket_id = 'pr-quotations');

-- 10. Seed ข้อมูล Master Data ตั้งต้นตามฟอร์มมาตรฐาน Rev.1 (2/05/66)
insert into public.master_data (data_type, code, label, meta, sort_order) values
  ('requester', 'กฤษฎา', 'กฤษฎา', '{}', 1),
  ('requester', 'วิศวกรซ่อมบำรุง', 'วิศวกรซ่อมบำรุง', '{}', 2),
  ('requester', 'หัวหน้าแผนกซ่อมเครื่องกล', 'หัวหน้าแผนกซ่อมเครื่องกล', '{}', 3),

  ('purch_group', '6A2', '6A2 - ชนานันท์ (ต่าย)', '{"name":"ชนานันท์ (ต่าย)"}', 1),
  ('purch_group', '6A3', '6A3 - อังคนา (อัง)', '{"name":"อังคนา (อัง)"}', 2),
  ('purch_group', '6A4', '6A4 - พัชรี (หมวย)', '{"name":"พัชรี (หมวย)"}', 3),
  ('purch_group', '6A5', '6A5 - พิชชาภา (นุ้ย)', '{"name":"พิชชาภา (นุ้ย)"}', 4),
  ('purch_group', '6A7', '6A7 - สุภาวดี (น้ำ)', '{"name":"สุภาวดี (น้ำ)"}', 5),

  ('plant', 'Q-CON 1', 'Q-CON 1', '{"default_cost_center":"1691-10001"}', 1),
  ('plant', 'Q-CON 2', 'Q-CON 2', '{"default_cost_center":"1691-10002"}', 2),
  ('plant', 'Q-CON 3', 'Q-CON 3', '{"default_cost_center":"1691-10003"}', 3),
  ('plant', 'RLC', 'RLC', '{"default_cost_center":"1691-01001"}', 4),

  ('cost_center', '1691-10001', '1691-10001 (Q-CON 1)', '{}', 1),
  ('cost_center', '1691-10002', '1691-10002 (Q-CON 2)', '{}', 2),
  ('cost_center', '1691-10003', '1691-10003 (Q-CON 3)', '{}', 3),
  ('cost_center', '1691-01001', '1691-01001 (ส่วนกลาง / Safety)', '{}', 4),

  ('io_no', '16905R0691R4', '16905R0691R4 (Q-CON 1 / Area 04)', '{}', 1),
  ('io_no', '16905R0692R1', '16905R0692R1 (Q-CON 2 / Area 01)', '{}', 2),
  ('io_no', '16905R0692R5', '16905R0692R5 (Q-CON 2 / Area 05)', '{}', 3),
  ('io_no', '16905R0693R1', '16905R0693R1 (Q-CON 3 / Area 01)', '{}', 4),
  ('io_no', '16905R0693R5', '16905R0693R5 (Q-CON 3 / Area 05)', '{}', 5),
  ('io_no', '16905R0693R7', '16905R0693R7 (Q-CON 3 / Area 07)', '{}', 6),

  ('gl_account', '521999', '521999 (อะไหล่ / ซ่อมบำรุงทั่วไป)', '{}', 1),

  ('department', 'ผลิต Q-CON', 'ผลิต Q-CON', '{}', 1),
  ('department', 'ผลิต RLC', 'ผลิต RLC', '{}', 2),
  ('department', 'ซ่อมเครื่องกล', 'ซ่อมเครื่องกล', '{}', 3),
  ('department', 'ซ่อมไฟฟ้า', 'ซ่อมไฟฟ้า', '{}', 4),
  ('department', 'ส่วนกลาง', 'ส่วนกลาง', '{}', 5),
  ('department', 'Operation support', 'Operation support', '{}', 6),
  ('department', 'PM เครื่องกล', 'PM เครื่องกล', '{}', 7),
  ('department', 'PM ไฟฟ้า', 'PM ไฟฟ้า', '{}', 8),

  ('category', 'วัตถุดิบ', 'วัตถุดิบ', '{}', 1),
  ('category', 'วัสดุการผลิต', 'วัสดุการผลิต', '{}', 2),
  ('category', 'บรรจุภัณฑ์', 'บรรจุภัณฑ์', '{}', 3),
  ('category', 'ซื้อมาขายไป', 'ซื้อมาขายไป', '{}', 4),
  ('category', 'โฆษณาและส่งเสริมการขาย', 'โฆษณาและส่งเสริมการขาย', '{}', 5),
  ('category', 'เครื่องใช้และอุปกรณ์สำนักงาน', 'เครื่องใช้และอุปกรณ์สำนักงาน', '{}', 6),
  ('category', 'เครื่องมือ', 'เครื่องมือ', '{}', 7),
  ('category', 'อะไหล่', 'อะไหล่', '{}', 8),
  ('category', 'อื่น ๆ', 'อื่น ๆ', '{}', 9),
  ('category', 'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง', 'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง', '{}', 10),
  ('category', 'สินค้าต่างประเทศ', 'สินค้าต่างประเทศ', '{}', 11),
  ('category', 'สิ้นเปลืองโรงงาน / วัสดุทั่วไป', 'สิ้นเปลืองโรงงาน / วัสดุทั่วไป', '{}', 12),

  ('unit', 'JOB', 'JOB', '{}', 1),
  ('unit', 'EA', 'EA', '{}', 2),
  ('unit', 'ROLL', 'ROLL', '{}', 3),
  ('unit', 'SET', 'SET', '{}', 4),
  ('unit', 'PCS', 'PCS', '{}', 5),
  ('unit', 'M', 'M', '{}', 6),
  ('unit', 'LOT', 'LOT', '{}', 7)
on conflict (data_type, code) do nothing;
