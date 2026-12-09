# Q-CON PR Manager (Vercel + Supabase + AI Quotation OCR)

ระบบเปิดใบเสนอซื้อ / ใบเสนอจ้าง (`Rev.1 2/05/66`), ติดตามงบประมาณแยกตาม Cost Center & I/O No., พยากรณ์ค่าใช้จ่ายตามวันส่งมอบ, ปิดงานพร้อมบันทึกค่าใช้จ่ายจริง, ตั้งค่า Master Data, แนบไฟล์ใบเสนอราคา และ **อ่านใบเสนอราคาอัตโนมัติด้วย Gemini 2.5 Flash**

---

## โครงสร้างไฟล์ในโปรเจกต์

```text
qcon-pr-manager/
├── api/
│   └── parse-quotation.js    # Vercel Serverless Function: ยืนยันตัวตน Supabase JWT -> ดึงไฟล์จาก Storage -> ส่งให้ Gemini AI สกัดข้อมูลเป็น JSON
├── supabase/
│   ├── 01_schema.sql         # สร้างตาราง, Trigger, Index, RLS, Private Bucket และ Master Data ตั้งต้น
│   └── 02_seed_11_prs.sql    # (ไม่บังคับ) นำเข้าข้อมูลใบ PR เดิม 11 ใบจาก Purchase_Request_Form.xlsx
├── src/
│   ├── main.js               # หน้าจอหลัก 5 แท็บ + ระบบล็อกอิน + AI Auto-Fill + Modals
│   ├── supabase.js           # เชื่อมต่อ Supabase Auth / DB / Private Storage + บีบอัดรูปอัตโนมัติ
│   ├── printTemplate.js      # แบบฟอร์ม A4 มาตรฐาน Rev.1 (2/05/66) พร้อมสั่งพิมพ์/บันทึก PDF
│   ├── exportExcel.js        # ส่งออกประวัติ (.xlsx / .csv) และใบ PR เดี่ยว (.xlsx)
│   ├── utils.js              # ฟังก์ชันวันที่ พ.ศ., เงินบาท, เลขที่ PR อัตโนมัติ
│   └── styles.css            # Tailwind CSS + @media print สำหรับหน้า A4
├── .env.example
├── package.json
└── vercel.json
```

---

## ขั้นตอนการ Deploy ตั้งแต่ต้นจนใช้งานจริง

### ขั้นตอนที่ 1: ตั้งค่า Supabase (ฐานข้อมูล + Storage + Login)

1. สมัครและสร้างโปรเจกต์ใหม่ที่ [supabase.com](https://supabase.com) เลือก Region เป็น **Southeast Asia (Singapore)**
2. ไปที่เมนู **SQL Editor** → กด **New query**
   - คัดลอกโค้ดทั้งหมดในไฟล์ `supabase/01_schema.sql` มาวางแล้วกด **Run**
   - *(ถ้าต้องการนำใบ PR เดิม 11 ใบเข้าฐานข้อมูลทันที)* เปิด New query อีกรอบ คัดลอกไฟล์ `supabase/02_seed_11_prs.sql` มาวางแล้วกด **Run**
3. สร้างบัญชีผู้ใช้งานสำหรับทีม:
   - ไปที่ **Authentication → Sign In / Providers → Email** → แนะนำให้ปิด **Confirm email** และปิด **Allow new users to sign up** (ในหน้า User Signups) เพื่อกันคนนอกสมัครเข้ามาเอง
   - ไปที่ **Authentication → Users → Add user → Create new user** เพื่อสร้างอีเมลและรหัสผ่านให้คนในทีม (อย่าลืมติ๊ก **Auto Confirm User**)
4. เก็บค่าเชื่อมต่อจาก **Project Settings → API**:
   - `Project URL` (ใช้เป็น `VITE_SUPABASE_URL`)
   - `anon / public key` (ใช้เป็น `VITE_SUPABASE_ANON_KEY`)

---

### ขั้นตอนที่ 2: ขอ Gemini API Key (สำหรับระบบอ่านใบเสนอราคาอัตโนมัติ)

1. เข้าไปที่ [Google AI Studio (aistudio.google.com/apikey)](https://aistudio.google.com/apikey)
2. กด **Create API Key** แล้วคัดลอกเก็บไว้ (ใช้เป็น `GEMINI_API_KEY`)
   - *หมายเหตุ:* ถ้ายังไม่ใส่ Key นี้ ตัวโปรแกรมหลักยังใช้งานได้ 100% (เปิด PR, แนบใบเสนอราคา, กราฟ, พิมพ์ A4) จะมีเฉพาะปุ่ม **AI อ่านใบเสนอราคา** ที่รอให้คุณมาเพิ่ม Key ทีหลังได้

---

### ขั้นตอนที่ 3: นำโค้ดขึ้น GitHub และ Deploy บน Vercel

1. สร้าง **Private Repository** ใหม่บน GitHub (เช่น `qcon-pr-manager`) แล้วอัปโหลดไฟล์ในโฟลเดอร์นี้ขึ้นไป
2. เข้า [vercel.com](https://vercel.com) → **Add New... → Project** → เลือก Repository `qcon-pr-manager`
3. ในหน้าตั้งค่าก่อนกด Deploy เปิดหัวข้อ **Environment Variables** แล้วเพิ่มตัวแปร 3–4 ค่านี้:

| Key | Value | หมายเหตุ |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | `https://xxxx.supabase.co` | จาก Supabase Project Settings → API |
| `VITE_SUPABASE_ANON_KEY` | `eyJhbGci...` | จาก Supabase Project Settings → API |
| `GEMINI_API_KEY` | `AIzaSy...` | จาก Google AI Studio (**ห้ามใส่ VITE_ นำหน้า** เพื่อเก็บเป็นความลับบน Server) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | *(ไม่ใส่ก็ได้ ระบบตั้งค่าเริ่มต้นให้แล้ว)* |

4. กด **Deploy** รอประมาณ 30–60 วินาที เมื่อเสร็จจะได้ลิงก์ `https://xxxx.vercel.app` พร้อมล็อกอินใช้งานได้ทันที!

---

## การทดสอบรันบนเครื่อง (Local Development)

```bash
npm install
cp .env.example .env.local
# แก้ไขค่าใน .env.local ให้เรียบร้อย
npm run dev
```
*(หมายเหตุ: ถ้าต้องการทดสอบ Serverless Function `/api/parse-quotation` บนเครื่อง แนะนำให้รันผ่าน `npx vercel dev`)*
