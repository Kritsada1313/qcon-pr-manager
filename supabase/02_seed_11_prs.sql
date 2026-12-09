-- ============================================================================
-- Q-CON PR Manager — ข้อมูลตั้งต้นใบ PR 11 ใบจากไฟล์ Purchase_Request_Form.xlsx
-- (ไม่บังคับรัน: รันเฉพาะเมื่อต้องการนำข้อมูลประวัติ 11 ใบเข้าฐานข้อมูลทันที)
-- ============================================================================

do $$
declare
  v_pr_id uuid;
begin
  -- 1. PR (11)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0011') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0011', '2026-11-17', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15004184', 'Q-CON 1', 'Area 04', 'Waste Cutting Tank', false,
      'ท่อโค้งบ่อ Waste Cutting Tank ผุ',
      '16905R0691R4', '', '1691-10001', 'กฤษฎา', 11500, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'ท่อแป๊ปดำหนา 4.5 มม. Size 5"', 'JOB', 9500, 1),
      (v_pr_id, 2, 'Transportation', 'JOB', 2000, 1);
  end if;

  -- 2. PR (10)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0010') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0010', '2026-11-17', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15004142', 'Q-CON 2', 'Area 05', 'Autoclave no.1', false,
      'ฐานเตา Autoclave no. 1 ชำรุด',
      '16905R0692R5', '', '1691-10002', 'กฤษฎา', 363120, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'ซ่อมฐานเตา Autoclave no.1', 'JOB', 363120, 1);
  end if;

  -- 3. PR (9)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0009') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0009', '2026-11-17', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15004040', 'Q-CON 3', 'Area 05', 'Main Steam Line', false,
      'เปลี่ยนไลน์ท่อน้ำ Condensate',
      '16905R0693R5', '', '1691-10003', 'กฤษฎา', 194850, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'เปลี่ยนไลน์ท่อน้ำ Condensate ใต้ห้อง Control', 'JOB', 194850, 1);
  end if;

  -- 4. PR (8)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0008') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0008', '2026-11-17', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15004039', 'Q-CON 3', 'Area 07', 'Unloading Crane', false,
      'เปลี่ยน I-Beam รองรับรางสายแพร',
      '16905R0693R7', '', '1691-10003', 'กฤษฎา', 60000, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'งานเปลี่ยน I-Beam รองรับรางสายแพร', 'JOB', 60000, 1);
  end if;

  -- 5. PR (7)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0007') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0007', '2026-11-17', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15004037', 'Q-CON 2', 'Area 05', 'Autoclave no.1', false,
      'งานซ่อมปรับระดับราง Autoclave no.1',
      '16905R0692R5', '', '1691-10002', 'กฤษฎา', 363120, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'ซ่อมปรับระดับเตา Autoclave no.1', 'JOB', 363120, 1);
  end if;

  -- 6. PR (6)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0006') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0006', '2026-11-09', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15003943', 'Q-CON 2', 'Area 05', 'Autoclave Platform', false,
      'Set Alignment Autoclave Platform',
      '16905R0692R5', '', '1691-10002', 'กฤษฎา', 170000, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'งานเปลี่ยนปะกับรางซ่อม Plate Autoclave Platform', 'JOB', 170000, 1);
  end if;

  -- 7. PR (5)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0005') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0005', '2026-11-09', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15003941', 'Q-CON 2', 'Area 05', 'Autoclave Platform', false,
      'เปลี่ยนสะพาน Autoclave Platform',
      '16905R0692R5', '', '1691-10002', 'กฤษฎา', 55000, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'งานเปลี่ยนสะพาน Autoclave Platform พร้อมล้อ', 'JOB', 55000, 1);
  end if;

  -- 8. PR (4)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0004') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0004', '2026-11-09', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15003940', 'Q-CON 3', 'Area 01', 'Bucket Elevator', false,
      'เปลี่ยนสายพาน Bucket Elevator',
      '16905R0693R1', '', '1691-10003', 'กฤษฎา', 45000, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, specification, unit, unit_price, quantity) values
      (v_pr_id, 1, 'งานเปลี่ยนติดตั้งสายพานกระพ้อ + ลูกกระพ้อ W-300 mm.', 'W-300 mm. (12") Length 58 M.', 'JOB', 45000, 1);
  end if;

  -- 9. PR (3)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0003') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status
    ) values (
      'PR-2569-0003', '2026-11-09', '2026-12-20', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15003939', 'Q-CON 2', 'Area 01', 'Belt Conveyor no.1-2', false,
      'เปลี่ยนสายพาน Belt Conveyor no.1-2',
      '16905R0692R1', '', '1691-10002', 'กฤษฎา', 83600, 'open'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, specification, unit, unit_price, quantity) values
      (v_pr_id, 1, 'สายพานลำเลียงเรียบ BW-500 mm.', 'EP120/4Ply (3.5+1.5) Length 15 M. (Open)', 'ROLL', 12600, 1),
      (v_pr_id, 2, 'ค่าบริการต่อร้อนสายพาน BW-500 mm. 15 ม.', '', 'JOB', 11000, 1),
      (v_pr_id, 3, 'สายพานลำเลียงเรียบ BW-500 mm. Grade P', 'EP120/4Ply (3.5+1.5) Length 25 M. (Open)', 'ROLL', 21000, 1),
      (v_pr_id, 4, 'ค่าบริการต่อร้อนสายพาน BW-500 mm. 25 ม.', '', 'JOB', 11000, 1),
      (v_pr_id, 5, 'ค่าทำงานที่สูง', '', 'JOB', 5000, 1),
      (v_pr_id, 6, 'Mobilization', '', 'JOB', 3000, 1),
      (v_pr_id, 7, 'ค่าบริการรถเครน + OT', '', 'JOB', 20000, 1);
  end if;

  -- 10. PR (2)
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0002') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status,
      actual_receive_date, actual_cost, close_note
    ) values (
      'PR-2569-0002', '2026-09-17', '2026-10-15', 'ส่วนกลาง', '6A2',
      'อะไหล่',
      '15003548', 'Q-CON 1', '', 'Fire Hose System', false,
      'สั่งอะไหล่ซ่อม Fire Hose',
      '', '521999', '1691-01001', 'กฤษฎา', 18860, 'closed',
      '2026-10-14', 18860, 'ตรวจรับอะไหล่ครบถ้วน'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'Fire Hose สายดับเพลิง 1.5" x 100''', 'EA', 4030, 2),
      (v_pr_id, 2, 'Fire Hose Coupling 1.5"', 'EA', 1650, 2),
      (v_pr_id, 3, 'Adjustable Nozzle', 'EA', 1950, 2),
      (v_pr_id, 4, 'Hose Rack Mounting Nipple 1.5"', 'EA', 1800, 2);
  end if;

  -- 11. PR
  if not exists (select 1 from public.purchase_requests where pr_no = 'PR-2569-0001') then
    insert into public.purchase_requests (
      pr_no, pr_date, required_date, department, purch_group, category,
      job_no, plant, area, asset_name, need_moc, objective,
      io_no, gl_account, cost_center, requester, estimated_total, status,
      actual_receive_date, actual_cost, close_note
    ) values (
      'PR-2569-0001', '2026-09-17', '2026-09-10', 'ซ่อมเครื่องกล', '6A4',
      'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
      '15003544', 'Q-CON 3', '', 'ท่อลำเลียงปูนขาวและซีเมนท์', false,
      'เปลี่ยนท่อตามสภาพ',
      '16905R0693R1', '', '1691-10003', 'กฤษฎา', 295000, 'closed',
      '2026-09-25', 292000, 'ส่งมอบงานเรียบร้อย ต่ำกว่างบ 3,000 บาท'
    ) returning id into v_pr_id;

    insert into public.pr_items (pr_id, line_no, description, unit, unit_price, quantity) values
      (v_pr_id, 1, 'งานเปลี่ยนท่อลำเลียงปูนขาวและซีเมนท์โรงงาน Q-CON 3', 'JOB', 295000, 1);
  end if;
end $$;
