export function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMoney(val) {
  const num = Number(val) || 0;
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function formatMoneyShort(val) {
  const num = Number(val) || 0;
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysISO(baseIso, days) {
  const d = baseIso ? new Date(baseIso + 'T00:00:00') : new Date();
  d.setDate(d.getDate() + Number(days || 0));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatThaiDate(isoStr) {
  if (!isoStr) return '-';
  const parts = String(isoStr).slice(0, 10).split('-');
  if (parts.length !== 3) return isoStr;
  const y = Number(parts[0]) + 543;
  const m = parts[1];
  const d = parts[2];
  return `${d}/${m}/${y}`;
}

export function formatThaiMonth(ymStr) {
  if (!ymStr || ymStr.length < 7) return ymStr || '-';
  const [y, m] = ymStr.split('-');
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const idx = Number(m) - 1;
  return `${months[idx] || m} ${String(Number(y) + 543).slice(-2)}`;
}

export function getWeekKey(isoStr) {
  if (!isoStr) return 'ไม่ระบุวัน';
  const d = new Date(isoStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return 'ไม่ระบุวัน';
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, '0');
  const dd = String(monday.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export function isOverdue(pr) {
  if (!pr || pr.status !== 'open' || !pr.required_date) return false;
  return pr.required_date < todayISO();
}

export function formatFileSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

export function generateNextPrNo(existingPrs = []) {
  const thaiYear = new Date().getFullYear() + 543;
  const prefix = `PR-${thaiYear}-`;
  let maxNum = 0;
  for (const pr of existingPrs) {
    if (pr.pr_no && pr.pr_no.startsWith(prefix)) {
      const n = parseInt(pr.pr_no.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

export function formatThaiDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return formatThaiDate(isoStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear() + 543;
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}
