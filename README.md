# Q-CON PR Manager (Vercel + Supabase + AI Quotation OCR)

ระบบเปิดใบเสนอซื้อ / ใบเสนอจ้าง (`Rev.1 2/05/66`), แนบ **ภาพประกอบพร้อม Section ภาพประกอบตอน Print A4**, บันทึก **เลขที่ PO และราคาท้ายสุด** จากหน้าประวัติได้ทันที, กราฟ Dashboard เปรียบเทียบ **ราคาตั้งต้น vs ราคาจ่ายจริง**, พยากรณ์ค่าใช้จ่ายตามวันส่งมอบ, ตั้งค่า Master Data, แนบไฟล์ใบเสนอราคา และ **อ่านใบเสนอราคาอัตโนมัติด้วย Gemini 3.5 Flash-Lite**

---

## โครงสร้างไฟล์ในโปรเจกต์

```text
qcon-pr-manager/
├── api/
│   └── parse-quotation.js        # Vercel Serverless Function: ยืนยันตัวตน Supabase JWT -> ดึงไฟล์จาก Storage -> ส่งให้ Gemini AI สกัดข้อมูลเป็น JSON
├── supabase/
│   ├── 01_schema.sql             # (สำหรับติดตั้งใหม่) สร้างตาราง, Trigger, Index, GRANT, RLS, Private Bucket และ Master Data ตั้งต้น
│   ├── 02_seed_11_prs.sql        # (ไม่บังคับ) นำเข้าข้อมูลใบ PR เดิม 11 ใบจาก Purchase_Request_Form.xlsx
│   └── 03_upgrade_photos_po.sql  # (สำหรับผู้ที่มีฐานข้อมูลเดิมอยู่แล้ว) อัปเกรดเพิ่มคอลัมน์ po_no, caption และรองรับภาพประกอบ ('photo')
├── src/
│   ├── main.js                   # หน้าจอหลัก 5 แท็บ + ระบบล็อกอิน + AI Auto-Fill + ภาพประกอบ + PO/ราคาท้ายสุด
│   ├── supabase.js               # เชื่อมต่อ Supabase Auth / DB / Private Storage + บีบอัดรูปอัตโนมัติ + Batch Signed URLs
│   ├── printTemplate.js          # แบบฟอร์ม A4 เต็มหน้า Rev.1 (2/05/66) + หน้า Section ภาพประกอบตอนพิมพ์
│   ├── exportExcel.js            # ส่งออกประวัติ (.xlsx / .csv) พร้อมเลข PO / ราคาท้ายสุด และใบ PR เดี่ยว (.xlsx)
│   ├── utils.js                  # ฟังก์ชันวันที่ พ.ศ., เงินบาท, เลขที่ PR อัตโนมัติ
│   └── styles.css                # Tailwind CSS + @media print สำหรับหน้า A4 และหน้าภาพประกอบ
├── .env.example
├── package.json
└── vercel.json
```

---

## ขั้นตอนการอัปเดตสำหรับระบบที่ Deploy ไว้แล้ว

1. **อัปเดตฐานข้อมูลบน Supabase:** เปิด **SQL Editor → New query** → วางโค้ดจากไฟล์ `supabase/03_upgrade_photos_po.sql` แล้วกด **Run** (คำสั่งปลอดภัย ไม่ลบข้อมูลเดิม)
2. **อัปเดตโค้ดขึ้น GitHub:** นำไฟล์ในโฟลเดอร์ `qcon-pr-manager` อัปเดตทับลงใน Repository เดิม (Vercel จะ Deploy อัตโนมัติภายใน ~1 นาที)
3. ตรวจสอบตัวแปรใน **Vercel → Settings → Environment Variables**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL` = `gemini-3.5-flash-lite`
