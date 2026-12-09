import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
export const QUOTATION_BUCKET = 'pr-quotations';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

/**
 * บีบอัดรูปถ่ายใบเสนอราคาฝั่ง Browser (ลดขนาดจาก 4-5MB เหลือ ~300KB โดยตัวหนังสือยังคมชัด)
 */
export async function compressImageIfNeeded(file, maxDim = 1800, quality = 0.82) {
  if (!file.type.startsWith('image/') || file.size <= 450 * 1024) {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
          } else {
            const newName = file.name.replace(/\.[^.]+$/, '.jpg');
            resolve(new File([blob], newName, { type: 'image/jpeg' }));
          }
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

/**
 * อัปโหลดไฟล์ใบเสนอราคาตรงเข้า Supabase Storage (Private Bucket)
 */
export async function uploadQuotationFile(file, folderPrefix = 'general') {
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');

  const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('รองรับเฉพาะไฟล์ PDF, JPG, PNG และ WEBP เท่านั้น');
  }

  const processed = await compressImageIfNeeded(file);
  if (processed.size > 5 * 1024 * 1024) {
    throw new Error('ขนาดไฟล์เกิน 5 MB (กรุณาย่อไฟล์หรือใช้การแนบลิงก์ Google Drive แทน)');
  }

  const safeFolder = String(folderPrefix).replace(/[^a-zA-Z0-9_-]/g, '_');
  const ext = processed.name.split('.').pop()?.toLowerCase() || 'bin';
  const safeBase = processed.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40) || 'quotation';
  const storagePath = `${safeFolder}/${Date.now()}_${safeBase}.${ext}`;

  const { error } = await supabase.storage
    .from(QUOTATION_BUCKET)
    .upload(storagePath, processed, {
      contentType: processed.type,
      upsert: false
    });

  if (error) throw error;

  return {
    attachment_type: 'file',
    file_name: file.name,
    storage_path: storagePath,
    external_url: null,
    mime_type: processed.type,
    file_size: processed.size
  };
}

/**
 * สร้าง Signed URL ชั่วคราว (15 นาที) สำหรับเปิดดูไฟล์ใบเสนอราคาใน Private Bucket
 */
export async function getSignedQuotationUrl(storagePath) {
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');
  const { data, error } = await supabase.storage
    .from(QUOTATION_BUCKET)
    .createSignedUrl(storagePath, 900);
  if (error) throw error;
  return data.signedUrl;
}

/**
 * ลบไฟล์ออกจาก Supabase Storage
 */
export async function deleteQuotationFile(storagePath) {
  if (!supabase || !storagePath) return;
  await supabase.storage.from(QUOTATION_BUCKET).remove([storagePath]);
}

/**
 * เรียก Vercel Serverless Function (/api/parse-quotation) เพื่อให้ Gemini AI อ่านใบเสนอราคา
 */
export async function parseQuotationWithAI({ storagePath, mimeType, fileName }) {
  if (!supabase) throw new Error('ยังไม่ได้เชื่อมต่อ Supabase');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('กรุณาเข้าสู่ระบบใหม่ก่อนใช้ AI อ่านใบเสนอราคา');

  const response = await fetch('/api/parse-quotation', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ storagePath, mimeType, fileName })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `AI อ่านเอกสารไม่สำเร็จ (HTTP ${response.status})`);
  }
  return payload;
}
