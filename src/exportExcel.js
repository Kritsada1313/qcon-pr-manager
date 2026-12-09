import * as XLSX from 'xlsx';
import { formatThaiDate, todayISO } from './utils.js';

export function exportHistoryToExcel(prs) {
  const summaryRows = prs.map((pr, idx) => {
    const est = Number(pr.estimated_total) || 0;
    const act = pr.actual_cost !== null && pr.actual_cost !== undefined ? Number(pr.actual_cost) : null;
    const variance = act !== null ? act - est : null;
    return {
      'ลำดับ': idx + 1,
      'เลขที่ PR': pr.pr_no,
      'วันที่เปิด PR': formatThaiDate(pr.pr_date),
      'วันที่ต้องการ': formatThaiDate(pr.required_date),
      'สถานะ': pr.status === 'closed' ? 'ปิดงานแล้ว' : pr.status === 'cancelled' ? 'ยกเลิก' : 'รอรับของ/งาน',
      'ผู้เสนอซื้อ': pr.requester || '',
      'หน่วยงาน': pr.department || '',
      'Purch Group': pr.purch_group || '',
      'ประเภท': pr.category || '',
      'โรงงาน': pr.plant || '',
      'พื้นที่': pr.area || '',
      'Job No.': pr.job_no || '',
      'ทรัพย์สิน/เครื่องจักร': pr.asset_name || '',
      'วัตถุประสงค์': pr.objective || '',
      'Cost Center': pr.cost_center || '',
      'I/O No.': pr.io_no || '',
      'GL Account': pr.gl_account || '',
      'MOC': pr.need_moc ? `จำเป็น (${pr.moc_no || '-'})` : 'ไม่จำเป็น',
      'งบประมาณการ (บาท)': est,
      'วันรับงานจริง': pr.actual_receive_date ? formatThaiDate(pr.actual_receive_date) : '',
      'ค่าใช้จ่ายจริง (บาท)': act !== null ? act : '',
      'ส่วนต่าง (จริง-ประมาณการ)': variance !== null ? variance : '',
      'จำนวนไฟล์แนบ': (pr.pr_attachments || []).length,
      'หมายเหตุ': pr.remarks || '',
      'หมายเหตุปิดงาน': pr.close_note || ''
    };
  });

  const itemRows = [];
  for (const pr of prs) {
    for (const item of pr.pr_items || []) {
      itemRows.push({
        'เลขที่ PR': pr.pr_no,
        'วันที่เปิด PR': formatThaiDate(pr.pr_date),
        'ผู้เสนอซื้อ': pr.requester || '',
        'โรงงาน': pr.plant || '',
        'Cost Center': pr.cost_center || '',
        'I/O No.': pr.io_no || '',
        'ลำดับรายการ': item.line_no,
        'รหัสสินค้า': item.item_code || '',
        'รายการ': item.description || '',
        'Specifications': item.specification || '',
        'Part No.': item.part_no || '',
        'หน่วยนับ': item.unit || '',
        'ราคา/หน่วย': Number(item.unit_price) || 0,
        'จำนวน': Number(item.quantity) || 0,
        'ราคารวม': (Number(item.unit_price) || 0) * (Number(item.quantity) || 0)
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 6 }, { wch: 16 }, { wch: 13 }, { wch: 13 }, { wch: 14 },
    { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 24 }, { wch: 12 },
    { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 30 }, { wch: 14 },
    { wch: 16 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 13 },
    { wch: 16 }, { wch: 18 }, { wch: 10 }, { wch: 25 }, { wch: 25 }
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'PR_History');

  if (itemRows.length > 0) {
    const wsItems = XLSX.utils.json_to_sheet(itemRows);
    wsItems['!cols'] = [
      { wch: 16 }, { wch: 13 }, { wch: 16 }, { wch: 12 }, { wch: 14 },
      { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 36 }, { wch: 28 },
      { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 16 }
    ];
    XLSX.utils.book_append_sheet(wb, wsItems, 'PR_Items');
  }

  XLSX.writeFile(wb, `QCON_PR_History_${todayISO()}.xlsx`);
}

export function exportHistoryToCSV(prs) {
  const headers = [
    'PR No', 'วันที่เปิด PR', 'วันที่ต้องการ', 'สถานะ', 'ผู้เสนอซื้อ',
    'หน่วยงาน', 'Purch Group', 'โรงงาน', 'พื้นที่', 'Job No',
    'ทรัพย์สิน/เครื่องจักร', 'วัตถุประสงค์', 'Cost Center', 'I/O No',
    'GL Account', 'งบประมาณการ', 'วันรับจริง', 'ค่าใช้จ่ายจริง', 'ส่วนต่าง'
  ];

  const rows = prs.map((pr) => {
    const est = Number(pr.estimated_total) || 0;
    const act = pr.actual_cost !== null && pr.actual_cost !== undefined ? Number(pr.actual_cost) : '';
    const diff = act !== '' ? Number(act) - est : '';
    return [
      pr.pr_no,
      formatThaiDate(pr.pr_date),
      formatThaiDate(pr.required_date),
      pr.status === 'closed' ? 'ปิดงานแล้ว' : 'รอรับของ/งาน',
      pr.requester || '',
      pr.department || '',
      pr.purch_group || '',
      pr.plant || '',
      pr.area || '',
      pr.job_no || '',
      pr.asset_name || '',
      pr.objective || '',
      pr.cost_center || '',
      pr.io_no || '',
      pr.gl_account || '',
      est,
      pr.actual_receive_date ? formatThaiDate(pr.actual_receive_date) : '',
      act,
      diff
    ];
  });

  const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csvContent = '\uFEFF' + [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `QCON_PR_History_${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportSinglePRToExcel(pr) {
  const rows = [
    ['Rev.1 (2/05/66)', '', 'ใบเสนอซื้อ / ใบเสนอจ้าง', '', '', '', 'เลขที่ PR:', pr.pr_no, 'วันที่:', formatThaiDate(pr.pr_date)],
    [],
    ['หน่วยงาน:', pr.department || '', '', 'Purch Group:', pr.purch_group || '', '', 'Job No.:', pr.job_no || ''],
    ['ประเภท:', pr.category || '', '', 'โรงงาน / พื้นที่:', `${pr.plant || ''}${pr.area ? ' / ' + pr.area : ''}`, '', 'เครื่องจักร:', pr.asset_name || ''],
    ['MOC:', pr.need_moc ? `จำเป็น (${pr.moc_no || '-'})` : 'ไม่จำเป็น', '', 'วันที่ต้องการ:', formatThaiDate(pr.required_date)],
    ['วัตถุประสงค์:', pr.objective || ''],
    ['I/O No.:', pr.io_no || '', '', 'GL Account No.:', pr.gl_account || '', '', 'Cost Center:', pr.cost_center || ''],
    [],
    ['ลำดับ', 'รหัสสินค้า', 'รายการ', 'Specifications', 'Part No.', 'หน่วยนับ', 'ราคา/หน่วย (บาท)', 'จำนวน', 'ราคารวม (บาท)']
  ];

  const items = pr.pr_items || [];
  let sum = 0;
  items.forEach((it, idx) => {
    const lineTotal = (Number(it.unit_price) || 0) * (Number(it.quantity) || 0);
    sum += lineTotal;
    rows.push([
      idx + 1,
      it.item_code || '',
      it.description || '',
      it.specification || '',
      it.part_no || '',
      it.unit || '',
      Number(it.unit_price) || 0,
      Number(it.quantity) || 0,
      lineTotal
    ]);
  });

  rows.push([]);
  rows.push(['', '', '', '', '', '', '', 'รวมราคา:', sum]);
  rows.push(['หมายเหตุ:', pr.remarks || '']);
  rows.push(['ผู้เสนอซื้อ:', pr.requester || '', '', 'ผู้จัดการฝ่าย:', pr.approver || '']);

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 12 }, { wch: 14 }, { wch: 38 }, { wch: 26 },
    { wch: 14 }, { wch: 10 }, { wch: 16 }, { wch: 10 }, { wch: 16 }
  ];
  XLSX.utils.book_append_sheet(wb, ws, pr.pr_no || 'PR');
  XLSX.writeFile(wb, `${pr.pr_no || 'PR'}.xlsx`);
}
