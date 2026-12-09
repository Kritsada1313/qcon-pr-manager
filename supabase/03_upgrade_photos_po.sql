-- ============================================================================
-- Q-CON PR Manager — Migration v2 (03_upgrade_photos_po.sql)
-- รันไฟล์นี้ใน Supabase -> SQL Editor สำหรับฐานข้อมูลเดิมที่สร้างไว้แล้ว
-- เพิ่ม: 1) คอลัมน์ po_no ในตาราง purchase_requests
--       2) รองรับภาพประกอบ (attachment_type = 'photo') และคำอธิบายภาพ (caption)
-- ============================================================================

-- 1. เพิ่มคอลัมน์เลขที่ PO ในตาราง purchase_requests
alter table public.purchase_requests
  add column if not exists po_no text;

create index if not exists idx_pr_po_no on public.purchase_requests(po_no);

-- 2. เพิ่มคอลัมน์คำอธิบายภาพ (caption) และอัปเดต CHECK constraint ให้รองรับ 'photo'
alter table public.pr_attachments
  add column if not exists caption text;

do $$
declare
  v_constraint_name text;
begin
  select conname into v_constraint_name
  from pg_constraint
  where conrelid = 'public.pr_attachments'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%attachment_type%';

  if v_constraint_name is not null then
    execute format('alter table public.pr_attachments drop constraint %I', v_constraint_name);
  end if;
end $$;

alter table public.pr_attachments
  add constraint pr_attachments_attachment_type_check
  check (attachment_type in ('file', 'link', 'photo'));

-- 3. ตรวจสอบสิทธิ์ GRANT อีกครั้งให้มั่นใจว่า authenticated ใช้งานได้ครบทุกตาราง
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table
  public.purchase_requests,
  public.pr_items,
  public.pr_attachments,
  public.master_data
to authenticated;
grant usage, select on all sequences in schema public to authenticated;
