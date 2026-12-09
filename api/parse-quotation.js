import { createClient } from '@supabase/supabase-js';

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    vendor_name: { type: 'STRING', description: 'ชื่อบริษัทผู้ขาย/ผู้รับเหมา' },
    quotation_no: { type: 'STRING', description: 'เลขที่ใบเสนอราคา' },
    quotation_date: { type: 'STRING', description: 'วันที่ในใบเสนอราคา (YYYY-MM-DD หากระบุ)' },
    delivery_lead_time_text: { type: 'STRING', description: 'ข้อความระยะเวลาส่งมอบ เช่น ภายใน 15 วัน' },
    delivery_lead_time_days: { type: 'INTEGER', description: 'จำนวนวันส่งมอบโดยประมาณเป็นตัวเลข หากไม่ระบุใส่ 0' },
    validity_text: { type: 'STRING', description: 'กำหนดยืนราคา เช่น 30 วัน' },
    currency: { type: 'STRING', description: 'สกุลเงิน เช่น THB, USD' },
    suggested_objective: { type: 'STRING', description: 'สรุปวัตถุประสงค์การซื้อ/จ้างแบบกระชับเป็นภาษาไทย' },
    subtotal_before_vat: { type: 'NUMBER', description: 'ยอดรวมก่อน VAT หลังหักส่วนลด' },
    discount_amount: { type: 'NUMBER', description: 'ส่วนลดท้ายบิลเป็นตัวเลขบวก (0 หากไม่มี)' },
    vat_amount: { type: 'NUMBER', description: 'ยอดภาษีมูลค่าเพิ่ม VAT (0 หากไม่มี)' },
    grand_total: { type: 'NUMBER', description: 'ยอดรวมสุทธิในใบเสนอราคา' },
    price_note: { type: 'STRING', description: 'หมายเหตุสำคัญเรื่องราคา VAT ส่วนลด หรือเงื่อนไขพิเศษ' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          item_code: { type: 'STRING', description: 'รหัสสินค้า (ถ้ามี)' },
          description: { type: 'STRING', description: 'ชื่อรายการสินค้าหรืองานจ้าง' },
          specification: { type: 'STRING', description: 'ขนาด / วัสดุ / เกรด / รายละเอียดสเปกเพิ่มเติม' },
          part_no: { type: 'STRING', description: 'รหัสอะไหล่ Part No. / Model (ถ้ามี)' },
          unit: { type: 'STRING', description: 'หน่วยนับ เช่น JOB, EA, ROLL, SET, PCS, M' },
          unit_price: { type: 'NUMBER', description: 'ราคาต่อหน่วยก่อน VAT (หากเป็นส่วนลดท้ายบิลให้ใส่ค่าติดลบ)' },
          quantity: { type: 'NUMBER', description: 'จำนวนสั่งซื้อ' }
        },
        required: ['description', 'unit', 'unit_price', 'quantity']
      }
    }
  },
  required: ['vendor_name', 'items']
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const geminiApiKey = process.env.GEMINI_API_KEY;
    const geminiModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

    if (!geminiApiKey) {
      return res.status(503).json({
        error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Vercel Environment Variables'
      });
    }

    if (!supabaseUrl || !supabaseAnonKey) {
      return res.status(500).json({
        error: 'ยังไม่ได้ตั้งค่า SUPABASE_URL / SUPABASE_ANON_KEY บน Server'
      });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน AI อ่านใบเสนอราคา' });
    }

    const { storagePath, mimeType, fileName } = req.body || {};
    if (!storagePath) {
      return res.status(400).json({ error: 'ไม่พบข้อมูล storagePath ของไฟล์ใบเสนอราคา' });
    }

    // สร้าง Supabase client โดยใช้สิทธิ์ของผู้ใช้ที่ล็อกอิน (ผ่าน RLS ตรงๆ ปลอดภัยไม่ต้องใช้ Service Key)
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } }
    });

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData?.user) {
      return res.status(401).json({ error: 'Session หมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่' });
    }

    // ดาวน์โหลดไฟล์จาก Supabase Storage (Private Bucket)
    const { data: fileBlob, error: downloadErr } = await supabase.storage
      .from('pr-quotations')
      .download(storagePath);

    if (downloadErr || !fileBlob) {
      return res.status(404).json({
        error: `ไม่สามารถดึงไฟล์จาก Storage ได้: ${downloadErr?.message || 'ไม่พบไฟล์'}`
      });
    }

    const arrayBuffer = await fileBlob.arrayBuffer();
    const base64Data = Buffer.from(arrayBuffer).toString('base64');
    const resolvedMime = mimeType || fileBlob.type || (fileName?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

    const prompt = `คุณคือผู้ช่วยฝ่ายวิศวกรรมและจัดซื้อโรงงานอุตสาหกรรม (Q-CON)
หน้าที่ของคุณคืออ่านใบเสนอราคา (Quotation) ที่แนบมานี้ แล้วสกัดข้อมูลเป็น JSON ตาม Schema ที่กำหนดอย่างแม่นยำ

กฎสำคัญในการดึงข้อมูล:
1. ดึงรายการสินค้า/งานจ้างทุกบรรทัดลงใน items โดยแยกรายละเอียดขนาด/วัสดุ/เกรด/ความยาว ใส่ในช่อง specification และรหัสอะไหล่/Model ใส่ในช่อง part_no
2. ราคาต่อหน่วย (unit_price) ต้องเป็นราคา "ก่อน VAT (Excluding VAT)" เสมอ หากใบเสนอราคามีแต่ราคารวม VAT 7% ให้หาร 1.07 หรือระบุแจ้งเตือนใน price_note
3. หากมี "ส่วนลดท้ายบิล" (Discount) ที่แยกออกมาจากรายการสินค้า ให้เพิ่มเป็นอีก 1 รายการใน items โดยใส่ description = "ส่วนลดท้ายบิล", unit = "JOB", quantity = 1, unit_price = ค่าติดลบ (เช่น -500) เพื่อให้ผลรวม items ตรงกับ subtotal_before_vat
4. หน่วยนับ (unit) ให้แปลงเป็นรหัสสั้นมาตรฐานหากเป็นไปได้ เช่น งาน/เหมา -> JOB, ชิ้น/อัน/ชุด -> EA หรือ SET, ม้วน -> ROLL, เมตร -> M
5. แปลงตัวเลขทั้งหมดเป็นตัวเลขบริสุทธิ์ไม่มีคอมม่า (เช่น 12500.50)
6. เขียน suggested_objective สรุปวัตถุประสงค์การขอซื้อ/จ้างแบบกระชับเป็นภาษาไทย 1 ประโยค
7. หากข้อมูลช่องใดไม่มีในเอกสาร ให้ใส่ค่าว่าง "" หรือ 0 ห้ามเดามั่ว`;

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

    const geminiRes = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: resolvedMime,
                  data: base64Data
                }
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA
        }
      })
    });

    const geminiJson = await geminiRes.json();

    if (!geminiRes.ok) {
      const msg = geminiJson?.error?.message || 'Gemini API error';
      return res.status(502).json({ error: `Gemini API ตอบกลับผิดพลาด: ${msg}` });
    }

    const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return res.status(502).json({ error: 'AI ไม่สามารถอ่านข้อความจากเอกสารนี้ได้ กรุณาลองไฟล์ที่ชัดขึ้น' });
    }

    const parsed = JSON.parse(rawText);
    return res.status(200).json({
      success: true,
      model: geminiModel,
      data: parsed
    });
  } catch (err) {
    console.error('parse-quotation error:', err);
    return res.status(500).json({
      error: `เกิดข้อผิดพลาดระหว่างประมวลผลใบเสนอราคา: ${err.message}`
    });
  }
}
