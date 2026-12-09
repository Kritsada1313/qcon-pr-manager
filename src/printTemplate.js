import { esc, formatMoney, formatThaiDate } from './utils.js';

function chk(cond) {
  return `<span class="a4-check">${cond ? '✓' : '&nbsp;'}</span>`;
}

function isPdfAttachment(att) {
  const mime = (att?.mime_type || '').toLowerCase();
  const name = (att?.file_name || '').toLowerCase();
  return mime.includes('pdf') || name.endsWith('.pdf');
}

export function renderPrintSheetHTML(pr, masterData = [], options = {}) {
  if (!pr) {
    return `<div class="text-center py-16 text-slate-400">กรุณาเลือกใบ PR เพื่อดูตัวอย่างเอกสาร</div>`;
  }

  const {
    signedUrls = {},
    pdfPagesCache = {},
    printMode = 'with_attachments', // 'pr_only' | 'with_attachments'
    includePhotos = true,
    includeFiles = true,
    photoCols = 2
  } = options;

  const showPhotos = printMode === 'with_attachments' && includePhotos;
  const showFiles = printMode === 'with_attachments' && includeFiles;

  const purchGroups = masterData.filter((m) => m.data_type === 'purch_group');
  const pgList = purchGroups.length
    ? purchGroups.slice(0, 6)
    : [
        { code: '6A2', label: '6A2 - ชนานันท์ (ต่าย)' },
        { code: '6A3', label: '6A3 - อังคนา (อัง)' },
        { code: '6A4', label: '6A4 - พัชรี (หมวย)' },
        { code: '6A5', label: '6A5 - พิชชาภา (นุ้ย)' },
        { code: '6A7', label: '6A7 - สุภาวดี (น้ำ)' }
      ];

  const items = pr.pr_items || [];
  const total = items.reduce((s, it) => s + (Number(it.unit_price) || 0) * (Number(it.quantity) || 0), 0);
  const isMultiPage = items.length > 24;
  const minRows = Math.max(22, items.length);

  let itemRowsHtml = '';
  for (let i = 0; i < minRows; i++) {
    const it = items[i];
    if (it) {
      const lineTotal = (Number(it.unit_price) || 0) * (Number(it.quantity) || 0);
      itemRowsHtml += `
        <tr>
          <td class="text-center">${i + 1}</td>
          <td class="text-center">${esc(it.item_code || '')}</td>
          <td>${esc(it.description || '')}</td>
          <td>${esc(it.specification || '')}</td>
          <td class="text-center">${esc(it.part_no || '')}</td>
          <td class="text-center">${esc(it.unit || '')}</td>
          <td class="text-right">${formatMoney(it.unit_price)}</td>
          <td class="text-center">${Number(it.quantity) || 0}</td>
          <td class="text-right font-semibold">${formatMoney(lineTotal)}</td>
        </tr>`;
    } else {
      itemRowsHtml += `
        <tr>
          <td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td>
        </tr>`;
    }
  }

  const dept = (pr.department || '').trim();
  const cat = (pr.category || '').trim();
  const pg = (pr.purch_group || '').trim();
  const areaText = [pr.plant, pr.area].filter(Boolean).join(' / ');

  const allAtts = pr.pr_attachments || [];
  const photos = allAtts.filter((a) => a.attachment_type === 'photo');
  const fileAtts = allAtts.filter((a) => a.attachment_type === 'file');
  const linkAtts = allAtts.filter((a) => a.attachment_type === 'link');

  const colClass = Number(photoCols) === 3 ? 'grid-cols-3' : 'grid-cols-2';
  const frameClass = Number(photoCols) === 3 ? 'cols-3' : 'cols-2';

  // Appendix 1: Supporting Photos
  const photoSectionHtml = showPhotos && photos.length > 0
    ? `
      <div class="a4-photo-sheet">
        <div class="flex items-start justify-between border-b-2 border-slate-900 pb-1.5 mb-2">
          <div class="text-[10px] text-slate-700 w-44">
            <div>เอกสารแนบ (ภาพประกอบ)</div>
            <div class="font-bold text-slate-900 text-[11px] mt-0.5">PR No: ${esc(pr.pr_no)}</div>
            ${pr.sap_pr_no ? `<div class="text-[10px] font-semibold text-slate-700">PR SAP: ${esc(pr.sap_pr_no)}</div>` : ''}
            ${pr.po_no ? `<div class="text-[10px] text-slate-700">PO No: ${esc(pr.po_no)}</div>` : ''}
          </div>
          <div class="text-center flex-1">
            <div class="text-[16px] font-bold tracking-wide leading-tight">ภาพประกอบใบเสนอซื้อ / ใบเสนอจ้าง</div>
            <div class="text-[10px] text-slate-600">SUPPORTING PHOTOS &amp; SITE REFERENCE</div>
          </div>
          <div class="text-right w-44 text-[10.5px]">
            <div><span class="font-bold">วันที่ :</span> ${formatThaiDate(pr.pr_date)}</div>
            <div><span class="font-bold">จำนวนรูป :</span> ${photos.length} รูป</div>
          </div>
        </div>

        <table class="a4-table mb-3 text-[10.5px]">
          <tr class="bg-slate-50">
            <td class="w-1/3"><span class="font-bold">โรงงาน / พื้นที่ :</span> ${esc(areaText || '-')}</td>
            <td class="w-1/3"><span class="font-bold">เครื่องจักร/ทรัพย์สิน :</span> ${esc(pr.asset_name || '-')}</td>
            <td class="w-1/3"><span class="font-bold">Job No. :</span> ${esc(pr.job_no || '-')}</td>
          </tr>
          <tr>
            <td colspan="3"><span class="font-bold">วัตถุประสงค์ :</span> ${esc(pr.objective || '-')}</td>
          </tr>
        </table>

        <div class="grid ${colClass} gap-3">
          ${photos.map((ph, idx) => {
            const imgUrl = ph._previewUrl || (ph.storage_path ? signedUrls[ph.storage_path] : '') || '';
            const captionText = (ph.caption || '').trim() || ph.file_name || `ภาพประกอบ ${idx + 1}`;
            return `
              <div class="a4-photo-card">
                <div class="a4-photo-frame ${frameClass}">
                  ${imgUrl
                    ? `<img src="${esc(imgUrl)}" alt="${esc(captionText)}" />`
                    : `<div class="text-slate-400 text-[10px]">⏳ กำลังโหลดรูปภาพ...</div>`}
                </div>
                <div class="border-t border-slate-900 px-2 py-1.5 text-[10px] bg-slate-50">
                  <span class="font-bold">รูปที่ ${idx + 1} :</span> ${esc(captionText)}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  // Appendix 2: Quotation & File Attachments (Images + Rendered PDF Pages + External Links)
  let filesSectionHtml = '';
  if (showFiles && (fileAtts.length > 0 || linkAtts.length > 0)) {
    const refMeta = [
      `PR: ${pr.pr_no}`,
      pr.sap_pr_no ? `PR SAP: ${pr.sap_pr_no}` : '',
      pr.po_no ? `PO: ${pr.po_no}` : ''
    ].filter(Boolean).join(' | ');

    fileAtts.forEach((att, fileIdx) => {
      if (isPdfAttachment(att)) {
        const cacheEntry = att.storage_path ? pdfPagesCache[att.storage_path] : null;
        if (cacheEntry?.status === 'done' && Array.isArray(cacheEntry.pages) && cacheEntry.pages.length > 0) {
          cacheEntry.pages.forEach((dataUrl, pageIdx) => {
            filesSectionHtml += `
              <div class="a4-attachment-sheet">
                <div class="flex items-center justify-between border-b border-slate-800 pb-1 mb-2 text-[10px] shrink-0">
                  <div class="font-bold text-slate-900 truncate max-w-[65%]">เอกสารแนบ #${fileIdx + 1}: ${esc(att.file_name)} (หน้า ${pageIdx + 1}/${cacheEntry.totalPages})</div>
                  <div class="text-slate-600 font-mono">${esc(refMeta)}</div>
                </div>
                <div class="a4-attachment-frame">
                  <img src="${dataUrl}" alt="${esc(att.file_name)} หน้า ${pageIdx + 1}" />
                </div>
              </div>
            `;
          });
        } else if (cacheEntry?.status === 'error') {
          filesSectionHtml += `
            <div class="a4-attachment-sheet">
              <div class="flex items-center justify-between border-b border-slate-800 pb-1 mb-3 text-[10px]">
                <div class="font-bold text-slate-900">เอกสารแนบ #${fileIdx + 1}: ${esc(att.file_name)}</div>
                <div class="text-slate-600 font-mono">${esc(refMeta)}</div>
              </div>
              <div class="border border-dashed border-amber-400 bg-amber-50 rounded-lg p-6 text-center text-xs text-amber-900">
                ไม่สามารถแปลงหน้า PDF เพื่อพิมพ์อัตโนมัติได้ (${esc(cacheEntry.error || 'ไฟล์อาจติดรหัสผ่าน')})<br/>
                กรุณาเปิดไฟล์ต้นฉบับจากหน้าต่างรายละเอียดเพื่อสั่งพิมพ์แยก
              </div>
            </div>
          `;
        } else {
          filesSectionHtml += `
            <div class="a4-attachment-sheet">
              <div class="flex items-center justify-between border-b border-slate-800 pb-1 mb-3 text-[10px]">
                <div class="font-bold text-slate-900">เอกสารแนบ #${fileIdx + 1}: ${esc(att.file_name)}</div>
                <div class="text-slate-600 font-mono">${esc(refMeta)}</div>
              </div>
              <div class="flex-1 flex items-center justify-center text-slate-400 text-xs">
                ⏳ กำลังเตรียมหน้าเอกสาร PDF สำหรับการพิมพ์...
              </div>
            </div>
          `;
        }
      } else {
        const imgUrl = att._previewUrl || (att.storage_path ? signedUrls[att.storage_path] : '') || '';
        filesSectionHtml += `
          <div class="a4-attachment-sheet">
            <div class="flex items-center justify-between border-b border-slate-800 pb-1 mb-2 text-[10px] shrink-0">
              <div class="font-bold text-slate-900 truncate max-w-[65%]">เอกสารแนบ #${fileIdx + 1}: ${esc(att.file_name)}</div>
              <div class="text-slate-600 font-mono">${esc(refMeta)}</div>
            </div>
            <div class="a4-attachment-frame">
              ${imgUrl
                ? `<img src="${esc(imgUrl)}" alt="${esc(att.file_name)}" />`
                : `<div class="text-slate-400 text-xs">⏳ กำลังโหลดไฟล์แนบ...</div>`}
            </div>
          </div>
        `;
      }
    });

    if (linkAtts.length > 0) {
      filesSectionHtml += `
        <div class="a4-photo-sheet">
          <div class="flex items-center justify-between border-b-2 border-slate-900 pb-1.5 mb-3">
            <div class="text-[14px] font-bold">รายการลิงก์เอกสารแนบภายนอก (External Attachments)</div>
            <div class="text-[10px] font-mono text-slate-600">${esc(refMeta)}</div>
          </div>
          <table class="a4-table text-[10.5px]">
            <thead>
              <tr class="bg-slate-100 font-bold text-center">
                <th class="w-12">ลำดับ</th>
                <th class="w-1/3">ชื่อเอกสาร</th>
                <th>ลิงก์อ้างอิง (URL)</th>
              </tr>
            </thead>
            <tbody>
              ${linkAtts.map((lk, i) => `
                <tr>
                  <td class="text-center">${i + 1}</td>
                  <td class="font-semibold">${esc(lk.file_name)}</td>
                  <td class="break-all font-mono text-[9.5px]">${esc(lk.external_url || '')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  }

  const remarkHints = [];
  if (showPhotos && photos.length > 0) remarkHints.push(`ภาพประกอบ ${photos.length} รูป`);
  if (showFiles && (fileAtts.length + linkAtts.length) > 0) remarkHints.push(`ไฟล์แนบ ${fileAtts.length + linkAtts.length} รายการ`);

  return `
    <div class="a4-sheet ${isMultiPage ? 'a4-multipage' : ''}">
      <!-- Header -->
      <div class="flex items-start justify-between border-b-2 border-slate-900 pb-1.5 mb-1.5 shrink-0">
        <div class="text-[10px] text-slate-700 w-44">
          <div>Rev.1 (2/05/66)</div>
          <div class="font-bold text-slate-900 text-[11px] mt-0.5">PR No: ${esc(pr.pr_no)}</div>
          ${pr.sap_pr_no ? `<div class="text-[10px] font-semibold text-slate-800">PR SAP: ${esc(pr.sap_pr_no)}</div>` : ''}
          ${pr.po_no ? `<div class="text-[10px] font-semibold text-slate-700">PO No: ${esc(pr.po_no)}</div>` : ''}
        </div>
        <div class="text-center flex-1">
          <div class="text-[19px] font-bold tracking-wide leading-tight">ใบเสนอซื้อ / ใบเสนอจ้าง</div>
          <div class="text-[10px] text-slate-600">PURCHASE REQUISITION FORM</div>
        </div>
        <div class="text-right w-44 text-[11px]">
          <div><span class="font-bold">วันที่ :</span> ${formatThaiDate(pr.pr_date)}</div>
          <div class="mt-0.5"><span class="font-bold">วันที่ต้องการ :</span> ${formatThaiDate(pr.required_date)}</div>
        </div>
      </div>

      <!-- Section 1: Department & Purch Group -->
      <table class="a4-table mb-1.5 shrink-0">
        <tr>
          <td class="w-[62%] align-top py-1.5">
            <div class="font-bold mb-1">หน่วยงาน</div>
            <div class="grid grid-cols-2 gap-y-1 text-[10.5px]">
              <div class="flex items-center">${chk(dept === 'ผลิต Q-CON')}ผลิต Q-CON</div>
              <div class="flex items-center">${chk(dept === 'ส่วนกลาง')}ส่วนกลาง</div>
              <div class="flex items-center">${chk(dept === 'ผลิต RLC')}ผลิต RLC</div>
              <div class="flex items-center">${chk(dept === 'Operation support' || dept === 'Oeration support')}Operation support</div>
              <div class="flex items-center">${chk(dept === 'ซ่อมเครื่องกล')}ซ่อมเครื่องกล</div>
              <div class="flex items-center">${chk(dept === 'PM เครื่องกล')}PM เครื่องกล</div>
              <div class="flex items-center">${chk(dept === 'ซ่อมไฟฟ้า')}ซ่อมไฟฟ้า</div>
              <div class="flex items-center">${chk(dept === 'PM ไฟฟ้า')}PM ไฟฟ้า</div>
            </div>
            ${dept && !['ผลิต Q-CON','ส่วนกลาง','ผลิต RLC','Operation support','Oeration support','ซ่อมเครื่องกล','PM เครื่องกล','ซ่อมไฟฟ้า','PM ไฟฟ้า'].includes(dept)
              ? `<div class="mt-1 text-[10.5px] flex items-center">${chk(true)}อื่นๆ: <span class="underline ml-1">${esc(dept)}</span></div>`
              : ''}
          </td>
          <td class="w-[38%] align-top py-1.5">
            <div class="font-bold mb-1">Purch Group</div>
            <div class="space-y-0.5 text-[10.5px]">
              ${pgList.map((p) => {
                const isSel = pg === p.code || pg.startsWith(p.code);
                return `<div class="flex items-center">${chk(isSel)}${esc(p.label)}</div>`;
              }).join('')}
            </div>
          </td>
        </tr>
      </table>

      <!-- Section 2: Category & Job / Plant / Asset -->
      <table class="a4-table mb-1.5 shrink-0">
        <tr>
          <td class="w-[62%] align-top py-1.5">
            <div class="font-bold mb-1">ประเภท</div>
            <div class="grid grid-cols-2 gap-y-0.5 text-[10px]">
              <div class="flex items-center">${chk(cat === 'วัตถุดิบ')}วัตถุดิบ</div>
              <div class="flex items-center">${chk(cat === 'เครื่องมือ')}เครื่องมือ</div>
              <div class="flex items-center">${chk(cat === 'วัสดุการผลิต')}วัสดุการผลิต</div>
              <div class="flex items-center">${chk(cat === 'อะไหล่')}อะไหล่</div>
              <div class="flex items-center">${chk(cat === 'บรรจุภัณฑ์')}บรรจุภัณฑ์</div>
              <div class="flex items-center">${chk(cat === 'ซื้อมาขายไป')}ซื้อมาขายไป</div>
              <div class="flex items-center">${chk(cat === 'โฆษณาและส่งเสริมการขาย')}โฆษณาและส่งเสริมการขาย</div>
              <div class="flex items-center">${chk(cat === 'สินค้าต่างประเทศ')}สินค้าต่างประเทศ</div>
              <div class="flex items-center">${chk(cat === 'เครื่องใช้และอุปกรณ์สำนักงาน')}เครื่องใช้และอุปกรณ์สำนักงาน</div>
              <div class="flex items-center">${chk(cat.includes('สิ้นเปลือง'))}สิ้นเปลืองโรงงาน / วัสดุทั่วไป</div>
              <div class="col-span-2 flex items-center">${chk(cat.includes('งานจ้างบริการ'))}งานจ้างบริการ / ส่งซ่อม / สั่งผลิตตามแบบ / สร้าง</div>
              <div class="col-span-2 flex items-center">${chk(cat === 'อื่น ๆ' || cat === 'อื่นๆ')}อื่น ๆ</div>
            </div>
          </td>
          <td class="w-[38%] align-top py-1.5 text-[10.5px]">
            <div class="mb-2"><span class="font-bold">Job No. :</span> <span class="border-b border-dotted border-slate-700 inline-block min-w-[125px] px-1">${esc(pr.job_no || '-')}</span></div>
            <div class="mb-2"><span class="font-bold">ระบุพื้นที่ :</span> <span class="border-b border-dotted border-slate-700 inline-block min-w-[125px] px-1">${esc(areaText || '-')}</span></div>
            <div><span class="font-bold">ชื่อทรัพย์สิน/เครื่องจักร :</span><div class="border-b border-dotted border-slate-700 min-h-[18px] px-1 mt-0.5">${esc(pr.asset_name || '-')}</div></div>
          </td>
        </tr>
      </table>

      <!-- Section 3: MOC & Objective & Accounting -->
      <table class="a4-table mb-1.5 text-[10.5px] shrink-0">
        <tr>
          <td colspan="3" class="py-1">
            <span class="font-bold mr-3">ในการเสนอซื้อ/เสนอจ้างครั้งนี้ จำเป็นต้องออก MOC หรือไม่ :</span>
            <span class="mr-4 inline-flex items-center">${chk(!pr.need_moc)}ไม่จำเป็น</span>
            <span class="inline-flex items-center">${chk(!!pr.need_moc)}จำเป็นต้องออก MOC อ้างอิง MOC No. : <span class="underline px-1">${esc(pr.moc_no || '....................')}</span></span>
          </td>
        </tr>
        <tr>
          <td colspan="3" class="py-1.5">
            <span class="font-bold">วัตถุประสงค์เพื่อ :</span>
            <span class="ml-1">${esc(pr.objective || '-')}</span>
          </td>
        </tr>
        <tr class="bg-slate-50">
          <td class="w-1/3 py-1"><span class="font-bold">I/O No :</span> <span class="font-semibold">${esc(pr.io_no || '-')}</span></td>
          <td class="w-1/3 py-1"><span class="font-bold">GL Account No. :</span> <span class="font-semibold">${esc(pr.gl_account || '-')}</span></td>
          <td class="w-1/3 py-1"><span class="font-bold">Cost Center :</span> <span class="font-semibold">${esc(pr.cost_center || '-')}</span></td>
        </tr>
      </table>

      <!-- Section 4: Items Table (Stretches to fill full A4 vertical height) -->
      <div class="a4-items-wrap">
        <table class="a4-items-table text-[10.5px]">
          <thead>
            <tr class="bg-slate-100 text-center font-bold">
              <th class="w-[5%]">ลำดับ</th>
              <th class="w-[9%]">รหัสสินค้า</th>
              <th class="w-[29%]">รายการ</th>
              <th class="w-[18%]">Specifications<br/><span class="font-normal text-[9px]">ขนาด / วัสดุ / เกรด / ชุบ</span></th>
              <th class="w-[9%]">รหัสอะไหล่<br/><span class="font-normal text-[9px]">(Part No.)</span></th>
              <th class="w-[6%]">หน่วยนับ</th>
              <th class="w-[9%]">ราคา<br/><span class="font-normal text-[9px]">(บาท/Unit)</span></th>
              <th class="w-[5%]">จำนวน</th>
              <th class="w-[10%]">ราคารวม</th>
            </tr>
          </thead>
          <tbody>
            ${itemRowsHtml}
          </tbody>
          <tfoot>
            <tr class="bg-slate-100 font-bold text-[11px]">
              <td colspan="7" class="text-right pr-3 py-1.5">รวมราคาทั้งสิ้น (ก่อน VAT) :</td>
              <td colspan="2" class="text-right pr-2 py-1.5">${formatMoney(total)} บาท</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <!-- Section 5: Remarks & Signatures (Pinned to bottom of A4) -->
      <table class="a4-table text-[10.5px] shrink-0">
        <tr>
          <td class="w-[48%] align-top p-2">
            <div class="font-bold mb-2 border-b border-slate-300 pb-0.5">ส่วนเสนอซื้อ</div>
            <div class="grid grid-cols-2 gap-3 text-center mt-9">
              <div>
                <div class="border-b border-slate-800 pb-0.5 min-h-[18px]">${esc(pr.requester || '')}</div>
                <div class="text-[9.5px] mt-1">ผู้เสนอซื้อ / วันที่ ${formatThaiDate(pr.pr_date)}</div>
              </div>
              <div>
                <div class="border-b border-slate-800 pb-0.5 min-h-[18px] ${pr.approval_status === 'approved' ? 'font-bold text-emerald-900' : ''}">
                  ${pr.approval_status === 'approved'
                    ? esc(pr.approved_by_name || pr.approved_by_email || pr.approver || '')
                    : esc(pr.approver || '')}
                </div>
                <div class="text-[9.5px] mt-1">
                  ${pr.approval_status === 'approved'
                    ? `ผู้จัดการฝ่าย / วันที่ ${formatThaiDate(pr.approved_at)}`
                    : 'ผู้จัดการฝ่าย / วันที่ ...................'}
                </div>
                ${pr.approval_status === 'approved' && pr.approved_by_email
                  ? `<div class="text-[8.5px] text-slate-600 mt-0.5">✓ อนุมัติโดย: ${esc(pr.approved_by_email)}</div>`
                  : ''}
              </div>
            </div>
          </td>
          <td class="w-[52%] align-top p-2">
            <div class="font-bold mb-1">หมายเหตุ : ${remarkHints.length > 0 ? `<span class="font-normal text-[9.5px] text-slate-600">(แนบท้าย: ${remarkHints.join(', ')})</span>` : ''}</div>
            <div class="whitespace-pre-line text-[10px] min-h-[72px]">${esc(pr.remarks || '-')}</div>
          </td>
        </tr>
      </table>
    </div>
    ${photoSectionHtml}
    ${filesSectionHtml}
  `;
}
