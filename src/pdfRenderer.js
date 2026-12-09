const PDFJS_CDN_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

let pdfjsLoadPromise = null;

function loadPdfJs() {
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    return Promise.resolve(window.pdfjsLib);
  }
  if (!pdfjsLoadPromise) {
    pdfjsLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PDFJS_CDN_URL;
      script.async = true;
      script.onload = () => {
        if (window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
          resolve(window.pdfjsLib);
        } else {
          reject(new Error('ไม่สามารถโหลดตัวอ่าน PDF (PDF.js) ได้'));
        }
      };
      script.onerror = () => reject(new Error('โหลด PDF.js จาก CDN ไม่สำเร็จ (ตรวจสอบอินเทอร์เน็ต)'));
      document.head.appendChild(script);
    });
  }
  return pdfjsLoadPromise;
}

/**
 * แปลงทุกหน้าของไฟล์ PDF (จาก Signed URL) เป็นภาพ Data URL เพื่อสั่งพิมพ์รวมกับใบ PR ได้ทุกหน้า
 */
export async function renderPdfUrlToImages(signedUrl, { scale = 1.85, maxPages = 20 } = {}) {
  const pdfjsLib = await loadPdfJs();
  const res = await fetch(signedUrl);
  if (!res.ok) {
    throw new Error(`ดาวน์โหลดไฟล์ PDF ไม่สำเร็จ (HTTP ${res.status})`);
  }
  const arrayBuffer = await res.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;

  const totalPages = pdfDoc.numPages;
  const pagesToRender = Math.min(totalPages, maxPages);
  const images = [];

  for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    images.push(canvas.toDataURL('image/jpeg', 0.9));
  }

  return {
    pages: images,
    totalPages,
    truncated: totalPages > maxPages
  };
}
