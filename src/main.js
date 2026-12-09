import './styles.css';
import Chart from 'chart.js/auto';
import {
  supabase,
  isSupabaseConfigured,
  uploadQuotationFile,
  uploadPhotoFile,
  getSignedQuotationUrl,
  getSignedUrlsBatch,
  deleteQuotationFile,
  parseQuotationWithAI
} from './supabase.js';
import {
  esc,
  formatMoney,
  formatMoneyShort,
  todayISO,
  addDaysISO,
  formatThaiDate,
  formatThaiDateTime,
  formatThaiMonth,
  getWeekKey,
  isOverdue,
  formatFileSize,
  generateNextPrNo
} from './utils.js';
import {
  exportHistoryToExcel,
  exportHistoryToCSV,
  exportSinglePRToExcel
} from './exportExcel.js';
import { renderPrintSheetHTML } from './printTemplate.js';
import { renderPdfUrlToImages } from './pdfRenderer.js';

// ============================================================================
// Application State
// ============================================================================
const MASTER_TYPES = [
  { key: 'requester', label: 'ผู้เสนอซื้อ', codePh: 'ชื่อ-สกุล / ชื่อเล่น', labelPh: 'ชื่อที่แสดงในระบบ' },
  { key: 'purch_group', label: 'กลุ่มจัดซื้อ (Purch Group)', codePh: 'เช่น 6A8', labelPh: 'เช่น 6A8 - สมชาย (ชาย)' },
  { key: 'plant', label: 'โรงงาน (Plant)', codePh: 'เช่น Q-CON 4', labelPh: 'เช่น Q-CON 4' },
  { key: 'cost_center', label: 'Cost Center', codePh: 'เช่น 1691-10004', labelPh: 'เช่น 1691-10004 (Q-CON 4)' },
  { key: 'io_no', label: 'I/O No.', codePh: 'เช่น 16905R0694R1', labelPh: 'เช่น 16905R0694R1 (รายละเอียด)' },
  { key: 'gl_account', label: 'GL Account', codePh: 'เช่น 521999', labelPh: 'เช่น 521999 (อะไหล่)' },
  { key: 'department', label: 'หน่วยงาน', codePh: 'ชื่อหน่วยงาน', labelPh: 'ชื่อหน่วยงาน' },
  { key: 'category', label: 'ประเภทงาน/สินค้า', codePh: 'ชื่อประเภท', labelPh: 'ชื่อประเภท' },
  { key: 'unit', label: 'หน่วยนับ', codePh: 'เช่น SET', labelPh: 'เช่น SET' },
  { key: 'approver_email', label: 'ผู้อนุมัติ (อีเมล)', codePh: 'เช่น manager@company.com', labelPh: 'เช่น ผู้จัดการฝ่าย (สมชาย)' }
];

const state = {
  user: null,
  loading: false,
  activeTab: 'dashboard', // dashboard | form | history | print | settings
  prs: [],
  masterData: [],
  charts: {},

  // Cache Signed URLs & rendered PDF pages for print attachments
  signedUrlCache: {},
  pdfPagesCache: {},
  photosLoading: false,
  attachmentsLoading: false,

  // Dashboard filters
  dashFilter: {
    requester: 'all',
    plant: 'all',
    status: 'all',
    period: 'all',
    forecastMode: 'month' // month | week
  },

  // History filters & inline PO/Final Cost editing
  histFilter: {
    search: '',
    requester: 'all',
    plant: 'all',
    costCenter: 'all',
    status: 'all',
    approval: 'all',
    sapStatus: 'all'
  },
  inlinePoEditId: null,
  inlineFocusField: 'po',

  // Form state
  form: null,
  editingId: null,
  isDuplicateMode: false,
  aiSummary: null,
  aiBusy: false,
  removedSavedAttachments: [],

  // Print tab
  printPrId: null,
  printOptions: {
    printMode: 'with_attachments', // 'pr_only' | 'with_attachments'
    includePhotos: true,
    includeFiles: true,
    photoCols: 2
  },

  // Settings tab
  settingsType: 'requester',

  // Modals
  detailPrId: null,
  closePrId: null,
  viewerModal: null // { title, url, mimeType }
};

// ============================================================================
// Cost & Attachment Helpers
// ============================================================================
function hasActualCost(pr) {
  return pr && pr.actual_cost !== null && pr.actual_cost !== undefined && pr.actual_cost !== '';
}

function getActualCost(pr) {
  return hasActualCost(pr) ? (Number(pr.actual_cost) || 0) : 0;
}

function getEffectiveCost(pr) {
  return hasActualCost(pr) ? (Number(pr.actual_cost) || 0) : (Number(pr?.estimated_total) || 0);
}

function getPrPhotos(pr) {
  return (pr?.pr_attachments || []).filter((a) => a.attachment_type === 'photo');
}

function getPrQuotations(pr) {
  return (pr?.pr_attachments || []).filter((a) => a.attachment_type !== 'photo');
}

function isApproved(pr) {
  return pr?.approval_status === 'approved';
}

function getActiveApprovers() {
  return state.masterData.filter(
    (m) => m.data_type === 'approver_email' && m.is_active
  );
}

function getCurrentUserApprover() {
  const email = (state.user?.email || '').trim().toLowerCase();
  if (!email) return null;
  return getActiveApprovers().find(
    (m) => (m.code || '').trim().toLowerCase() === email
  ) || null;
}

function isCurrentUserApprover() {
  return Boolean(getCurrentUserApprover());
}

async function ensurePhotoUrlsLoaded(photos = []) {
  const missing = (photos || [])
    .filter((p) => p && p.storage_path && !p._previewUrl && !state.signedUrlCache[p.storage_path])
    .map((p) => p.storage_path);

  if (missing.length === 0) return;

  state.photosLoading = true;
  try {
    const map = await getSignedUrlsBatch(missing);
    Object.assign(state.signedUrlCache, map);
  } catch (err) {
    console.error('Failed to load signed photo URLs:', err);
  } finally {
    state.photosLoading = false;
    renderApp();
  }
}

function isPdfAttachment(att) {
  const mime = (att?.mime_type || '').toLowerCase();
  const name = (att?.file_name || '').toLowerCase();
  return mime.includes('pdf') || name.endsWith('.pdf');
}

async function ensurePrintAttachmentsReady(pr) {
  if (!pr || state.printOptions.printMode !== 'with_attachments') return;

  const photos = state.printOptions.includePhotos ? getPrPhotos(pr) : [];
  const files = state.printOptions.includeFiles
    ? getPrQuotations(pr).filter((a) => a.attachment_type === 'file')
    : [];

  const allTargets = [...photos, ...files];
  if (allTargets.length === 0) return;

  // Step 1: Fetch signed URLs for any missing photos or file attachments
  const missingPaths = allTargets
    .filter((a) => a.storage_path && !a._previewUrl && !state.signedUrlCache[a.storage_path])
    .map((a) => a.storage_path);

  let changed = false;
  if (missingPaths.length > 0) {
    state.attachmentsLoading = true;
    renderApp();
    try {
      const map = await getSignedUrlsBatch(missingPaths);
      Object.assign(state.signedUrlCache, map);
      changed = true;
    } catch (err) {
      console.error('Failed to load signed attachment URLs:', err);
    }
  }

  // Step 2: Render any attached PDFs to page images for crisp A4 printing
  const pendingPdfs = files.filter(
    (att) => isPdfAttachment(att) && att.storage_path && !state.pdfPagesCache[att.storage_path]
  );

  if (pendingPdfs.length > 0) {
    state.attachmentsLoading = true;
    renderApp();
    for (const att of pendingPdfs) {
      const url = state.signedUrlCache[att.storage_path];
      if (!url) continue;
      state.pdfPagesCache[att.storage_path] = { status: 'loading', pages: [], totalPages: 0 };
      try {
        const rendered = await renderPdfUrlToImages(url);
        state.pdfPagesCache[att.storage_path] = {
          status: 'done',
          pages: rendered.pages,
          totalPages: rendered.totalPages,
          truncated: rendered.truncated
        };
      } catch (err) {
        console.error('PDF render error:', err);
        state.pdfPagesCache[att.storage_path] = {
          status: 'error',
          pages: [],
          totalPages: 0,
          error: err.message
        };
      }
      changed = true;
    }
  }

  state.attachmentsLoading = false;
  if (changed) renderApp();
}

// ============================================================================
// Toast & Form Factory Helpers
// ============================================================================
function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'fixed bottom-5 right-5 z-[100] flex flex-col gap-2 max-w-sm no-print';
    document.body.appendChild(container);
  }
  const colors = {
    success: 'bg-emerald-600 text-white',
    error: 'bg-rose-600 text-white',
    warning: 'bg-amber-500 text-white',
    info: 'bg-slate-800 text-white'
  };
  const el = document.createElement('div');
  el.className = `${colors[type] || colors.info} px-4 py-3 rounded-xl shadow-lg text-sm font-medium flex items-center gap-2 transition-all`;
  el.innerHTML = `<span class="flex-1">${esc(message)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 250);
  }, 3800);
}

function getMasterList(type, activeOnly = true) {
  return state.masterData.filter(
    (m) => m.data_type === type && (!activeOnly || m.is_active)
  );
}

function createEmptyForm() {
  const defaultRequester = getMasterList('requester')[0]?.code || '';
  return {
    pr_no: generateNextPrNo(state.prs),
    sap_pr_no: '',
    po_no: '',
    pr_date: todayISO(),
    required_date: addDaysISO(todayISO(), 14),
    department: 'ซ่อมเครื่องกล',
    purch_group: '6A4',
    category: 'งานจ้างบริการ / ส่งซ่อม /สั่งผลิตตามแบบ / สร้าง',
    job_no: '',
    plant: 'Q-CON 1',
    area: '',
    asset_name: '',
    need_moc: false,
    moc_no: '',
    objective: '',
    io_no: '',
    gl_account: '',
    cost_center: '1691-10001',
    requester: defaultRequester,
    approver: '',
    remarks: '',
    items: [
      { item_code: '', description: '', specification: '', part_no: '', unit: 'JOB', unit_price: 0, quantity: 1 }
    ],
    attachments: [], // quotations: file / link
    photos: []       // supporting photos: photo
  };
}

// ============================================================================
// Data Loading from Supabase
// ============================================================================
async function loadAllData() {
  if (!supabase || !state.user) return;
  state.loading = true;
  renderApp();

  try {
    const [prRes, mdRes] = await Promise.all([
      supabase
        .from('purchase_requests')
        .select('*, pr_items(*), pr_attachments(*)')
        .order('pr_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('master_data')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('code', { ascending: true })
    ]);

    if (prRes.error) throw prRes.error;
    if (mdRes.error) throw mdRes.error;

    state.prs = (prRes.data || []).map((pr) => ({
      ...pr,
      pr_items: (pr.pr_items || []).sort((a, b) => (a.line_no || 0) - (b.line_no || 0)),
      pr_attachments: (pr.pr_attachments || []).sort(
        (a, b) => new Date(a.created_at) - new Date(b.created_at)
      )
    }));
    state.masterData = mdRes.data || [];

    if (!state.form) {
      state.form = createEmptyForm();
    }
    if (!state.printPrId && state.prs.length > 0) {
      state.printPrId = state.prs[0].id;
    }
  } catch (err) {
    console.error(err);
    showToast(`โหลดข้อมูลไม่สำเร็จ: ${err.message}`, 'error');
  } finally {
    state.loading = false;
    renderApp();
    // Preload photo URLs if currently viewing Print or Detail Modal
    if (state.activeTab === 'print' && state.printPrId) {
      const pr = state.prs.find((p) => p.id === state.printPrId);
      if (pr) ensurePrintAttachmentsReady(pr);
    }
    if (state.detailPrId) {
      const pr = state.prs.find((p) => p.id === state.detailPrId);
      if (pr) ensurePhotoUrlsLoaded(getPrPhotos(pr));
    }
  }
}

// ============================================================================
// Auth & Setup Screens
// ============================================================================
function renderConfigMissingScreen() {
  return `
    <div class="min-h-screen flex items-center justify-center p-6 bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950">
      <div class="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-8">
        <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold mb-4">
          ยังไม่ได้เชื่อมต่อ Supabase
        </div>
        <h1 class="text-2xl font-bold text-slate-900 mb-2">Q-CON PR Manager</h1>
        <p class="text-slate-600 text-sm mb-6">
          กรุณาตั้งค่า Environment Variables ใน Vercel (หรือไฟล์ <code class="bg-slate-100 px-1.5 py-0.5 rounded">.env.local</code>) ให้ครบก่อนเริ่มใช้งาน
        </p>
        <div class="bg-slate-900 text-emerald-300 rounded-xl p-4 text-xs font-mono space-y-1.5 mb-6 overflow-x-auto">
          <div>VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co</div>
          <div>VITE_SUPABASE_ANON_KEY=eyJhbGciOi...</div>
          <div class="text-violet-300 pt-1"># สำหรับระบบ AI อ่านใบเสนอราคา (ตั้งใน Vercel Env)</div>
          <div class="text-violet-300">GEMINI_API_KEY=AIzaSy...</div>
          <div class="text-violet-300">GEMINI_MODEL=gemini-3.5-flash-lite</div>
        </div>
        <p class="text-xs text-slate-500">ดูขั้นตอนการตั้งค่าแบบละเอียดได้ในไฟล์ <span class="font-semibold text-slate-700">README.md</span> ภายในโปรเจกต์</p>
      </div>
    </div>
  `;
}

function renderLoginScreen() {
  return `
    <div class="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md p-8">
        <div class="flex items-center gap-3 mb-6">
          <div class="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-lg shadow-md">
            PR
          </div>
          <div>
            <h1 class="text-xl font-bold text-slate-900">Q-CON PR Manager</h1>
            <p class="text-xs text-slate-500">ระบบเปิดใบเสนอซื้อ/จ้าง & ติดตามงบประมาณ</p>
          </div>
        </div>

        <form id="login-form" class="space-y-4">
          <div>
            <label class="block text-sm font-semibold text-slate-700 mb-1">อีเมล (Email)</label>
            <input type="email" id="login-email" required autocomplete="email"
              placeholder="name@company.com"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm" />
          </div>
          <div>
            <label class="block text-sm font-semibold text-slate-700 mb-1">รหัสผ่าน (Password)</label>
            <input type="password" id="login-password" required autocomplete="current-password"
              placeholder="••••••••"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm" />
          </div>
          <div id="login-error" class="hidden text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"></div>
          <button type="submit" id="login-submit-btn"
            class="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl shadow-sm transition text-sm">
            เข้าสู่ระบบ
          </button>
        </form>

        <p class="mt-6 text-[11px] text-slate-400 text-center">
          เข้าใช้งานด้วยบัญชีทีมที่สร้างใน Supabase Auth • ข้อมูลและใบเสนอราคาถูกปกป้องด้วย RLS
        </p>
      </div>
    </div>
  `;
}

// ============================================================================
// Dashboard Rendering & Charts (Actual Cost calculated strictly from actual_cost!)
// ============================================================================
function getFilteredDashboardPrs() {
  const { requester, plant, status, period } = state.dashFilter;
  const now = new Date();

  return state.prs.filter((pr) => {
    if (requester !== 'all' && (pr.requester || '') !== requester) return false;
    if (plant !== 'all' && (pr.plant || '') !== plant) return false;
    if (status === 'open' && pr.status !== 'open') return false;
    if (status === 'closed' && pr.status !== 'closed') return false;
    if (status === 'overdue' && !isOverdue(pr)) return false;

    if (period !== 'all' && pr.pr_date) {
      const d = new Date(pr.pr_date + 'T00:00:00');
      const diffDays = (now - d) / (1000 * 60 * 60 * 24);
      if (period === '30d' && diffDays > 30) return false;
      if (period === '90d' && diffDays > 90) return false;
      if (period === 'year' && d.getFullYear() !== now.getFullYear()) return false;
    }
    return true;
  });
}

function renderDashboardTab() {
  const list = getFilteredDashboardPrs();
  const totalEst = list.reduce((s, p) => s + (Number(p.estimated_total) || 0), 0);
  const openList = list.filter((p) => p.status === 'open');
  const openForecast = openList.reduce((s, p) => s + getEffectiveCost(p), 0);
  const overdueList = openList.filter(isOverdue);

  // ยอดจ่ายจริง / ราคาท้ายสุด: คำนวณจากราคาจ่ายจริง (actual_cost) เท่านั้น ไม่นำราคาตั้งต้นมาแทน
  const actualRecordedList = list.filter(hasActualCost);
  const totalActualPaid = actualRecordedList.reduce((s, p) => s + getActualCost(p), 0);
  const totalEstOfRecorded = actualRecordedList.reduce((s, p) => s + (Number(p.estimated_total) || 0), 0);
  const closedCount = list.filter((p) => p.status === 'closed').length;
  const variance = totalActualPaid - totalEstOfRecorded;

  const requesters = Array.from(new Set([
    ...getMasterList('requester', false).map((m) => m.code),
    ...state.prs.map((p) => p.requester).filter(Boolean)
  ]));
  const plants = Array.from(new Set([
    ...getMasterList('plant', false).map((m) => m.code),
    ...state.prs.map((p) => p.plant).filter(Boolean)
  ]));

  const reqMap = {};
  state.prs.forEach((p) => {
    const r = p.requester || 'ไม่ระบุผู้เปิด';
    if (!reqMap[r]) reqMap[r] = { count: 0, open: 0, est: 0, act: 0 };
    reqMap[r].count += 1;
    if (p.status === 'open') reqMap[r].open += 1;
    reqMap[r].est += Number(p.estimated_total) || 0;
    reqMap[r].act += getActualCost(p);
  });

  const upcoming = [...openList].sort((a, b) => (a.required_date || '9999').localeCompare(b.required_date || '9999'));

  return `
    <div class="space-y-5">
      <!-- Filter Bar -->
      <div class="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3 shadow-sm">
        <div class="text-sm font-bold text-slate-700 mr-1">ตัวกรองภาพรวม:</div>
        <select id="dash-f-requester" class="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="all">ผู้เปิด PR ทั้งหมด</option>
          ${requesters.map((r) => `<option value="${esc(r)}" ${state.dashFilter.requester === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
        </select>
        <select id="dash-f-plant" class="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="all">โรงงานทั้งหมด</option>
          ${plants.map((p) => `<option value="${esc(p)}" ${state.dashFilter.plant === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
        </select>
        <select id="dash-f-status" class="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="all" ${state.dashFilter.status === 'all' ? 'selected' : ''}>ทุกสถานะ</option>
          <option value="open" ${state.dashFilter.status === 'open' ? 'selected' : ''}>รอรับของ/งาน</option>
          <option value="overdue" ${state.dashFilter.status === 'overdue' ? 'selected' : ''}>เลยกำหนดรับของ</option>
          <option value="closed" ${state.dashFilter.status === 'closed' ? 'selected' : ''}>ปิดงานแล้ว</option>
        </select>
        <select id="dash-f-period" class="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="all" ${state.dashFilter.period === 'all' ? 'selected' : ''}>ทุกช่วงเวลา</option>
          <option value="30d" ${state.dashFilter.period === '30d' ? 'selected' : ''}>30 วันล่าสุด</option>
          <option value="90d" ${state.dashFilter.period === '90d' ? 'selected' : ''}>90 วันล่าสุด</option>
          <option value="year" ${state.dashFilter.period === 'year' ? 'selected' : ''}>ปีนี้</option>
        </select>
        ${(state.dashFilter.requester !== 'all' || state.dashFilter.plant !== 'all' || state.dashFilter.status !== 'all' || state.dashFilter.period !== 'all')
          ? `<button id="dash-f-reset" class="text-xs text-blue-600 hover:underline font-semibold ml-auto">ล้างตัวกรอง</button>`
          : ''}
      </div>

      <!-- KPI Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div class="text-xs font-semibold text-slate-500">มูลค่า PR ทั้งหมด (ราคาตั้งต้น)</div>
          <div class="text-2xl font-bold text-slate-900 mt-1">฿${formatMoneyShort(totalEst)}</div>
          <div class="text-xs text-slate-500 mt-1">จำนวน ${list.length} ใบ PR</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div class="text-xs font-semibold text-amber-600">ค้างรับของ / กำลังดำเนินการ</div>
          <div class="text-2xl font-bold text-amber-700 mt-1">฿${formatMoneyShort(openForecast)}</div>
          <div class="text-xs mt-1 flex items-center gap-2">
            <span class="text-slate-600">${openList.length} ใบ</span>
            ${overdueList.length > 0 ? `<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-semibold">เลยกำหนด ${overdueList.length} ใบ</span>` : `<span class="text-emerald-600">ยังไม่เลยกำหนด</span>`}
          </div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div class="text-xs font-semibold text-emerald-600">ยอดจ่ายจริง / ราคาท้ายสุด</div>
          <div class="text-2xl font-bold text-emerald-700 mt-1">฿${formatMoneyShort(totalActualPaid)}</div>
          <div class="text-xs text-slate-500 mt-1">ลงราคาท้ายสุด ${actualRecordedList.length} ใบ (ปิดงาน ${closedCount} ใบ)</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div class="text-xs font-semibold text-slate-500">ส่วนต่างงบ (ราคาท้ายสุด - ตั้งต้น)</div>
          <div class="text-2xl font-bold mt-1 ${variance > 0 ? 'text-rose-600' : variance < 0 ? 'text-emerald-600' : 'text-slate-700'}">
            ${variance > 0 ? '+' : ''}฿${formatMoneyShort(variance)}
          </div>
          <div class="text-xs text-slate-500 mt-1">${actualRecordedList.length === 0 ? 'ยังไม่มีรายการลงราคาท้ายสุด' : variance < 0 ? 'ประหยัดกว่าราคาตั้งต้น' : variance > 0 ? 'สูงกว่าราคาตั้งต้น' : 'ตรงตามราคาตั้งต้น'}</div>
        </div>
      </div>

      <!-- Requester Summary Strip -->
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-sm font-bold text-slate-800">สรุปยอดแยกตามผู้เปิด PR (คลิกเพื่อกรองกราฟ)</h2>
          <span class="text-xs text-slate-400">คลิกซ้ำเพื่อดูทั้งหมด</span>
        </div>
        <div class="flex flex-wrap gap-2.5">
          ${Object.entries(reqMap).map(([name, info]) => {
            const active = state.dashFilter.requester === name;
            return `
              <button data-pick-requester="${esc(name)}"
                class="px-3.5 py-2 rounded-xl border text-left transition ${active ? 'bg-blue-600 text-white border-blue-600 shadow' : 'bg-slate-50 hover:bg-blue-50 border-slate-200 text-slate-800'}">
                <div class="text-xs font-bold">${esc(name)}</div>
                <div class="text-xs mt-0.5 ${active ? 'text-blue-100' : 'text-slate-500'}">
                  ตั้งต้น ฿${formatMoneyShort(info.est)} • จ่ายจริง ฿${formatMoneyShort(info.act)} (${info.count} ใบ)
                </div>
              </button>`;
          }).join('')}
        </div>
      </div>

      <!-- Charts Grid -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div class="mb-3">
            <h3 class="text-sm font-bold text-slate-800">ค่าใช้จ่ายแยกตาม Cost Center (ราคาตั้งต้น vs จ่ายจริง)</h3>
            <p class="text-[11px] text-slate-500">แท่งสีเขียวคำนวณจากราคาท้ายสุด/จ่ายจริงที่บันทึกไว้เท่านั้น</p>
          </div>
          <div class="h-72"><canvas id="chart-cost-center"></canvas></div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div class="mb-3">
            <h3 class="text-sm font-bold text-slate-800">ค่าใช้จ่ายแยกตาม I/O No. — Top 10 (ราคาตั้งต้น vs จ่ายจริง)</h3>
            <p class="text-[11px] text-slate-500">เปรียบเทียบราคาตั้งต้นกับราคาจ่ายจริงของแต่ละ I/O</p>
          </div>
          <div class="h-72"><canvas id="chart-io"></canvas></div>
        </div>
      </div>

      <!-- Forecast Chart -->
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 class="text-sm font-bold text-slate-800">ประมาณการค่าใช้จ่ายตามวันที่คาดว่าจะได้รับของ (Cashflow Forecast)</h3>
            <p class="text-xs text-slate-500">งานค้างรับใช้ราคาท้ายสุด PO (ถ้าใส่แล้ว) หรือราคาตั้งต้น • งานปิดแล้วคำนวณจากราคาจ่ายจริงเท่านั้น</p>
          </div>
          <div class="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-100 text-xs">
            <button data-forecast-mode="month" class="px-3 py-1 rounded-md font-semibold ${state.dashFilter.forecastMode === 'month' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600'}">รายเดือน</button>
            <button data-forecast-mode="week" class="px-3 py-1 rounded-md font-semibold ${state.dashFilter.forecastMode === 'week' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600'}">รายสัปดาห์</button>
          </div>
        </div>
        <div class="h-72"><canvas id="chart-forecast"></canvas></div>
      </div>

      <!-- Upcoming / Overdue Table -->
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
        <h3 class="text-sm font-bold text-slate-800 mb-3">รายการงานค้างรับของตามกำหนดส่งมอบ (${upcoming.length} รายการ)</h3>
        ${upcoming.length === 0
          ? `<div class="text-center py-8 text-slate-400 text-sm">ไม่มีรายการค้างรับของ</div>`
          : `
            <div class="overflow-x-auto">
              <table class="w-full text-sm text-left">
                <thead class="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                  <tr>
                    <th class="py-2.5 px-3">วันที่ต้องการ</th>
                    <th class="py-2.5 px-3">เลขที่ PR / PO</th>
                    <th class="py-2.5 px-3">โรงงาน / เครื่องจักร</th>
                    <th class="py-2.5 px-3">วัตถุประสงค์ / รายการหลัก</th>
                    <th class="py-2.5 px-3">Cost Center / I/O</th>
                    <th class="py-2.5 px-3">ผู้เปิด</th>
                    <th class="py-2.5 px-3 text-right">ราคาตั้งต้น / ท้ายสุด</th>
                    <th class="py-2.5 px-3 text-center">จัดการ</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  ${upcoming.slice(0, 15).map((pr) => {
                    const late = isOverdue(pr);
                    const hasAct = hasActualCost(pr);
                    return `
                      <tr class="hover:bg-blue-50/50 cursor-pointer" data-open-detail="${pr.id}">
                        <td class="py-2.5 px-3 whitespace-nowrap">
                          <span class="font-semibold ${late ? 'text-rose-600' : 'text-slate-700'}">${formatThaiDate(pr.required_date)}</span>
                          ${late ? `<span class="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-rose-100 text-rose-700 font-bold">เลยกำหนด</span>` : ''}
                        </td>
                        <td class="py-2.5 px-3 whitespace-nowrap">
                          <div class="font-semibold text-blue-700">${esc(pr.pr_no)}</div>
                          ${pr.sap_pr_no ? `<div class="text-[11px] font-mono text-teal-700 font-semibold">SAP: ${esc(pr.sap_pr_no)}</div>` : ''}
                          ${pr.po_no ? `<div class="text-[11px] font-mono text-indigo-600">PO: ${esc(pr.po_no)}</div>` : ''}
                        </td>
                        <td class="py-2.5 px-3">
                          <div class="font-medium text-slate-800">${esc(pr.plant || '-')}</div>
                          <div class="text-xs text-slate-500">${esc(pr.asset_name || '-')}</div>
                        </td>
                        <td class="py-2.5 px-3 max-w-xs truncate">${esc(pr.objective || pr.pr_items?.[0]?.description || '-')}</td>
                        <td class="py-2.5 px-3 text-xs">
                          <div class="font-mono font-semibold text-slate-700">${esc(pr.cost_center || '-')}</div>
                          <div class="font-mono text-slate-400">${esc(pr.io_no || '-')}</div>
                        </td>
                        <td class="py-2.5 px-3 text-xs">${esc(pr.requester || '-')}</td>
                        <td class="py-2.5 px-3 text-right whitespace-nowrap">
                          <div class="font-mono font-bold text-slate-900">฿${formatMoney(pr.estimated_total)}</div>
                          ${hasAct ? `<div class="text-[11px] font-mono font-semibold text-emerald-700">ท้ายสุด ฿${formatMoney(pr.actual_cost)}</div>` : ''}
                        </td>
                        <td class="py-2.5 px-3 text-center whitespace-nowrap" onclick="event.stopPropagation()">
                          <button data-open-close="${pr.id}" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold">ปิดงาน</button>
                        </td>
                      </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
      </div>
    </div>
  `;
}

function mountDashboardCharts() {
  Object.values(state.charts).forEach((c) => c?.destroy());
  state.charts = {};

  const list = getFilteredDashboardPrs();

  // 1. Cost Center Chart (ราคาตั้งต้น vs จ่ายจริง/ราคาท้ายสุด)
  const ccMap = {};
  list.forEach((p) => {
    const key = p.cost_center || 'ไม่ระบุ CC';
    if (!ccMap[key]) ccMap[key] = { est: 0, act: 0 };
    ccMap[key].est += Number(p.estimated_total) || 0;
    // คำนวณยอดจ่ายจริงจาก actual_cost เท่านั้น (ไม่ใช้ estimated_total แทน)
    if (hasActualCost(p)) {
      ccMap[key].act += getActualCost(p);
    }
  });
  const ccSorted = Object.entries(ccMap).sort((a, b) => Math.max(b[1].est, b[1].act) - Math.max(a[1].est, a[1].act));
  const ccCanvas = document.getElementById('chart-cost-center');
  if (ccCanvas) {
    state.charts.cc = new Chart(ccCanvas, {
      type: 'bar',
      data: {
        labels: ccSorted.map(([k]) => k),
        datasets: [
          { label: 'ราคาตั้งต้น / ประมาณการ (บาท)', data: ccSorted.map(([, v]) => v.est), backgroundColor: '#3b82f6', borderRadius: 6 },
          { label: 'จ่ายจริง / ราคาท้ายสุด (บาท)', data: ccSorted.map(([, v]) => v.act), backgroundColor: '#10b981', borderRadius: 6 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } },
        scales: { y: { beginAtZero: true } }
      }
    });
  }

  // 2. I/O Chart (ราคาตั้งต้น vs จ่ายจริง/ราคาท้ายสุด)
  const ioMap = {};
  list.forEach((p) => {
    const key = p.io_no || 'ไม่มี I/O (GL)';
    if (!ioMap[key]) ioMap[key] = { est: 0, act: 0 };
    ioMap[key].est += Number(p.estimated_total) || 0;
    if (hasActualCost(p)) {
      ioMap[key].act += getActualCost(p);
    }
  });
  const ioSorted = Object.entries(ioMap)
    .sort((a, b) => Math.max(b[1].est, b[1].act) - Math.max(a[1].est, a[1].act))
    .slice(0, 10);
  const ioCanvas = document.getElementById('chart-io');
  if (ioCanvas) {
    state.charts.io = new Chart(ioCanvas, {
      type: 'bar',
      data: {
        labels: ioSorted.map(([k]) => k),
        datasets: [
          { label: 'ราคาตั้งต้น (บาท)', data: ioSorted.map(([, v]) => v.est), backgroundColor: '#6366f1', borderRadius: 6 },
          { label: 'จ่ายจริง / ราคาท้ายสุด (บาท)', data: ioSorted.map(([, v]) => v.act), backgroundColor: '#10b981', borderRadius: 6 }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } },
        scales: { x: { beginAtZero: true } }
      }
    });
  }

  // 3. Forecast Chart (Closed uses actual_cost strictly; Open uses final PO cost if known else initial PR estimate)
  const fcMap = {};
  const mode = state.dashFilter.forecastMode;
  list.forEach((p) => {
    const refDate = p.status === 'closed'
      ? (p.actual_receive_date || p.required_date || p.pr_date)
      : (p.required_date || p.pr_date);
    if (!refDate) return;
    const key = mode === 'month' ? refDate.slice(0, 7) : getWeekKey(refDate);
    if (!fcMap[key]) fcMap[key] = { open: 0, closed: 0 };
    if (p.status === 'closed') {
      // คำนวณยอดปิดงานจ่ายจริงจาก actual_cost เท่านั้น
      fcMap[key].closed += getActualCost(p);
    } else if (p.status === 'open') {
      fcMap[key].open += getEffectiveCost(p);
    }
  });
  const fcSorted = Object.entries(fcMap).sort((a, b) => a[0].localeCompare(b[0]));
  const fcCanvas = document.getElementById('chart-forecast');
  if (fcCanvas) {
    state.charts.fc = new Chart(fcCanvas, {
      type: 'bar',
      data: {
        labels: fcSorted.map(([k]) => (mode === 'month' ? formatThaiMonth(k) : `สัปดาห์ ${formatThaiDate(k)}`)),
        datasets: [
          { label: 'รอรับของ (ราคาท้ายสุด/ตั้งต้น)', data: fcSorted.map(([, v]) => v.open), backgroundColor: '#f59e0b', borderRadius: 6 },
          { label: 'ปิดงานจ่ายจริงแล้ว (ราคาจ่ายจริง)', data: fcSorted.map(([, v]) => v.closed), backgroundColor: '#10b981', borderRadius: 6 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } },
        scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } }
      }
    });
  }
}

// ============================================================================
// Form Tab (Create / Edit / Duplicate + AI Quotation OCR + Supporting Photos)
// ============================================================================
function renderFormTab() {
  const f = state.form || createEmptyForm();
  const plants = getMasterList('plant');
  const requesters = getMasterList('requester');
  const purchGroups = getMasterList('purch_group');
  const departments = getMasterList('department');
  const categories = getMasterList('category');
  const costCenters = getMasterList('cost_center');
  const ios = getMasterList('io_no');
  const gls = getMasterList('gl_account');
  const units = getMasterList('unit');

  const grandTotal = (f.items || []).reduce(
    (s, it) => s + (Number(it.unit_price) || 0) * (Number(it.quantity) || 0),
    0
  );

  const dupCls = state.isDuplicateMode ? 'dup-highlight' : '';
  const photos = f.photos || [];

  return `
    <div class="space-y-5 max-w-6xl mx-auto">
      <!-- Top Action Header -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-slate-900">
            ${state.editingId ? `แก้ไขใบ PR: ${esc(f.pr_no)}` : state.isDuplicateMode ? 'คัดลอกเปิดใบ PR ใหม่ (Duplicate Mode)' : 'เปิดใบเสนอซื้อ / ใบเสนอจ้างใหม่ (Rev.1 2/05/66)'}
          </h2>
          <p class="text-xs text-slate-500">กรอกข้อมูลหรือโยนไฟล์ใบเสนอราคาให้ AI อ่านลงช่องให้อัตโนมัติ พร้อมแนบภาพประกอบสำหรับหน้าพิมพ์ A4</p>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" id="btn-reset-form" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">
            เริ่มฟอร์มว่างใหม่
          </button>
          <button type="button" id="btn-save-pr-top" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-sm">
            ${state.editingId ? 'บันทึกการแก้ไข' : 'บันทึกใบ PR'}
          </button>
        </div>
      </div>

      ${state.isDuplicateMode ? `
        <div class="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div class="text-sm font-bold text-amber-900">โหมดคัดลอกงานซ้ำ (Duplicate) — ระบบรันเลข PR ใหม่และล้างไฟล์ใบเสนอราคา/ภาพประกอบเดิมให้แล้ว</div>
            <div class="text-xs text-amber-800 mt-0.5">ช่องที่ไฮไลต์สีเหลืองคือช่องที่มักต้องเปลี่ยน (วันที่, โรงงาน, Job No., Cost Center, I/O) — กดสลับโรงงานด่วนด้านขวาได้เลย</div>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${plants.map((pl) => `
              <button type="button" data-quick-plant="${esc(pl.code)}" data-quick-cc="${esc(pl.meta?.default_cost_center || '')}"
                class="px-3 py-1.5 rounded-lg text-xs font-bold border transition ${f.plant === pl.code ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-100'}">
                ${esc(pl.code)}
              </button>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <!-- ✨ AI Quotation Auto-Fill Card -->
      <div class="bg-gradient-to-r from-violet-50 via-indigo-50 to-blue-50 border border-violet-200 rounded-2xl p-5 shadow-sm">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-600 text-white text-[11px] font-bold mb-1.5">
              ✨ AI Quotation Auto-Fill (Gemini 3.5 Flash-Lite)
            </div>
            <h3 class="text-sm font-bold text-slate-900">อัปโหลดใบเสนอราคา (PDF หรือรูปถ่าย) เพื่ออ่านข้อมูลลงฟอร์ม + แนบไฟล์อัตโนมัติ</h3>
            <p class="text-xs text-slate-600 mt-0.5">AI จะดึงรายการสินค้า สเปก หน่วยนับ ราคาต่อหน่วย (ก่อน VAT) จำนวน วัตถุประสงค์ และหมายเหตุ Vendor ให้ทันที ส่วนรหัสภายใน (Cost Center / I/O / Job No.) คุณเลือกเองด้านล่าง</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <label class="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm transition ${state.aiBusy ? 'opacity-60 pointer-events-none' : ''}">
              <span>${state.aiBusy ? '⏳ กำลังอัปโหลดและอ่านใบเสนอราคา...' : '📄 เลือกไฟล์ใบเสนอราคาให้ AI อ่าน'}</span>
              <input type="file" id="ai-quotation-input" accept="application/pdf,image/jpeg,image/png,image/webp" class="hidden" ${state.aiBusy ? 'disabled' : ''} />
            </label>
          </div>
        </div>

        ${state.aiSummary ? `
          <div class="mt-4 bg-white/90 border border-violet-300 rounded-xl p-4 text-xs space-y-2">
            <div class="flex items-center justify-between">
              <span class="font-bold text-violet-800">✨ AI อ่านข้อมูลจากใบเสนอราคาเรียบร้อยแล้ว — กรุณาตรวจเช็กตัวเลขและเลือก Cost Center / I/O ก่อนบันทึก</span>
              <button type="button" id="btn-dismiss-ai-summary" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>
            <div class="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1 text-slate-700">
              <div><span class="text-slate-400">ผู้ขาย:</span> <span class="font-semibold">${esc(state.aiSummary.vendor_name || '-')}</span></div>
              <div><span class="text-slate-400">เลขที่ใบเสนอราคา:</span> <span class="font-semibold">${esc(state.aiSummary.quotation_no || '-')}</span></div>
              <div><span class="text-slate-400">ยอดก่อน VAT:</span> <span class="font-semibold">฿${formatMoney(state.aiSummary.subtotal_before_vat)}</span></div>
              <div><span class="text-slate-400">VAT / สุทธิ:</span> <span class="font-semibold">฿${formatMoney(state.aiSummary.vat_amount)} / ฿${formatMoney(state.aiSummary.grand_total)}</span></div>
            </div>
            ${state.aiSummary.price_note ? `<div class="text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">หมายเหตุราคาจาก AI: ${esc(state.aiSummary.price_note)}</div>` : ''}
          </div>
        ` : ''}
      </div>

      <!-- Main PR Form -->
      <div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-6">
        <!-- Row 1: Basic Dates & Numbers -->
        <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">เลขที่ PR *</label>
            <input type="text" data-field="pr_no" value="${esc(f.pr_no)}" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold ${dupCls}" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">วันที่เปิด PR *</label>
            <input type="date" data-field="pr_date" value="${esc(f.pr_date)}" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm ${dupCls}" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">วันที่ต้องการของ/งาน *</label>
            <input type="date" data-field="required_date" value="${esc(f.required_date)}" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm ${dupCls}" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ผู้เสนอซื้อ (คนเปิด PR) *</label>
            <input type="text" list="dl-requesters" data-field="requester" value="${esc(f.requester)}" placeholder="เลือกหรือพิมพ์ชื่อ"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            <datalist id="dl-requesters">
              ${requesters.map((r) => `<option value="${esc(r.code)}">${esc(r.label)}</option>`).join('')}
            </datalist>
          </div>
        </div>

        <!-- Row 2: Department, Purch Group, Category -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">หน่วยงาน</label>
            <select data-field="department" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
              <option value="">-- เลือกหน่วยงาน --</option>
              ${departments.map((d) => `<option value="${esc(d.code)}" ${f.department === d.code ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}
              ${f.department && !departments.some((d) => d.code === f.department) ? `<option value="${esc(f.department)}" selected>${esc(f.department)}</option>` : ''}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Purch Group (เจ้าหน้าที่จัดซื้อ)</label>
            <select data-field="purch_group" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
              <option value="">-- เลือกกลุ่มจัดซื้อ --</option>
              ${purchGroups.map((p) => `<option value="${esc(p.code)}" ${f.purch_group === p.code ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
              ${f.purch_group && !purchGroups.some((p) => p.code === f.purch_group) ? `<option value="${esc(f.purch_group)}" selected>${esc(f.purch_group)}</option>` : ''}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ประเภทการซื้อ/จ้าง</label>
            <select data-field="category" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
              <option value="">-- เลือกประเภท --</option>
              ${categories.map((c) => `<option value="${esc(c.code)}" ${f.category === c.code ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
              ${f.category && !categories.some((c) => c.code === f.category) ? `<option value="${esc(f.category)}" selected>${esc(f.category)}</option>` : ''}
            </select>
          </div>
        </div>

        <!-- Row 3: Plant, Area, Job No, Asset -->
        <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">โรงงาน (Plant)</label>
            <select data-field="plant" id="form-plant-select" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white ${dupCls}">
              <option value="">-- เลือกโรงงาน --</option>
              ${plants.map((p) => `<option value="${esc(p.code)}" ${f.plant === p.code ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
              ${f.plant && !plants.some((p) => p.code === f.plant) ? `<option value="${esc(f.plant)}" selected>${esc(f.plant)}</option>` : ''}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">พื้นที่ (Area)</label>
            <input type="text" data-field="area" value="${esc(f.area)}" placeholder="เช่น Area 05" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm ${dupCls}" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Job No.</label>
            <input type="text" data-field="job_no" value="${esc(f.job_no)}" placeholder="เช่น 15004184" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono ${dupCls}" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ชื่อทรัพย์สิน / เครื่องจักร</label>
            <input type="text" data-field="asset_name" value="${esc(f.asset_name)}" placeholder="เช่น Autoclave no.1" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        <!-- Row 4: Accounting (Cost Center, I/O, GL) -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Cost Center</label>
            <input type="text" list="dl-cc" data-field="cost_center" value="${esc(f.cost_center)}" placeholder="เช่น 1691-10002"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono bg-white ${dupCls}" />
            <datalist id="dl-cc">
              ${costCenters.map((c) => `<option value="${esc(c.code)}">${esc(c.label)}</option>`).join('')}
            </datalist>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">I/O No.</label>
            <input type="text" list="dl-io" data-field="io_no" value="${esc(f.io_no)}" placeholder="เช่น 16905R0692R5"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono bg-white ${dupCls}" />
            <datalist id="dl-io">
              ${ios.map((i) => `<option value="${esc(i.code)}">${esc(i.label)}</option>`).join('')}
            </datalist>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">GL Account No.</label>
            <input type="text" list="dl-gl" data-field="gl_account" value="${esc(f.gl_account)}" placeholder="เช่น 521999"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono bg-white" />
            <datalist id="dl-gl">
              ${gls.map((g) => `<option value="${esc(g.code)}">${esc(g.label)}</option>`).join('')}
            </datalist>
          </div>
        </div>

        <!-- Row 5: MOC & Objective -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
          <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <label class="block text-xs font-bold text-slate-700 mb-2">จำเป็นต้องออก MOC หรือไม่?</label>
            <div class="flex items-center gap-4 text-sm">
              <label class="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="radio" name="need_moc" value="false" ${!f.need_moc ? 'checked' : ''} /> ไม่จำเป็น
              </label>
              <label class="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="radio" name="need_moc" value="true" ${f.need_moc ? 'checked' : ''} /> จำเป็น
              </label>
            </div>
            <input type="text" data-field="moc_no" value="${esc(f.moc_no)}" placeholder="ระบุ MOC No."
              class="mt-2 w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white ${f.need_moc ? '' : 'opacity-50'}" ${f.need_moc ? '' : 'disabled'} />
          </div>
          <div class="md:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">วัตถุประสงค์เพื่อ</label>
            <textarea data-field="objective" rows="3" placeholder="ระบุเหตุผล/ปัญหาเครื่องจักรที่ต้องจัดซื้อหรือซ่อม..."
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm ${state.aiSummary ? 'ai-highlight' : ''}">${esc(f.objective)}</textarea>
          </div>
        </div>

        <!-- Row 6: Line Items Table -->
        <div>
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-sm font-bold text-slate-800">รายการสินค้า / งานจ้าง (ราคาต่อหน่วยก่อน VAT)</h3>
            <button type="button" id="btn-add-item-row" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold">
              + เพิ่มรายการ
            </button>
          </div>
          <div class="overflow-x-auto border border-slate-200 rounded-xl">
            <table class="w-full text-xs">
              <thead class="bg-slate-100 text-slate-700 font-bold">
                <tr>
                  <th class="p-2 w-10 text-center">#</th>
                  <th class="p-2 w-24">รหัสสินค้า</th>
                  <th class="p-2 min-w-[200px]">รายการ *</th>
                  <th class="p-2 min-w-[160px]">Specifications</th>
                  <th class="p-2 w-24">Part No.</th>
                  <th class="p-2 w-20">หน่วยนับ</th>
                  <th class="p-2 w-28 text-right">ราคา/หน่วย</th>
                  <th class="p-2 w-20 text-right">จำนวน</th>
                  <th class="p-2 w-28 text-right">ราคารวม</th>
                  <th class="p-2 w-10"></th>
                </tr>
              </thead>
              <tbody id="pr-items-tbody" class="divide-y divide-slate-100">
                ${(f.items || []).map((it, idx) => {
                  const lineTotal = (Number(it.unit_price) || 0) * (Number(it.quantity) || 0);
                  const aiCls = it._aiFilled ? 'bg-violet-50/60' : '';
                  return `
                    <tr class="${aiCls}">
                      <td class="p-1.5 text-center font-semibold text-slate-500">${idx + 1}</td>
                      <td class="p-1.5"><input type="text" data-item-idx="${idx}" data-item-field="item_code" value="${esc(it.item_code)}" class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white" /></td>
                      <td class="p-1.5"><input type="text" data-item-idx="${idx}" data-item-field="description" value="${esc(it.description)}" placeholder="ชื่อรายการ..." class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-medium" /></td>
                      <td class="p-1.5"><input type="text" data-item-idx="${idx}" data-item-field="specification" value="${esc(it.specification)}" placeholder="ขนาด/วัสดุ/เกรด" class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white" /></td>
                      <td class="p-1.5"><input type="text" data-item-idx="${idx}" data-item-field="part_no" value="${esc(it.part_no)}" class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white" /></td>
                      <td class="p-1.5">
                        <input type="text" list="dl-units" data-item-idx="${idx}" data-item-field="unit" value="${esc(it.unit)}" class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-center" />
                      </td>
                      <td class="p-1.5"><input type="number" step="0.01" data-item-idx="${idx}" data-item-field="unit_price" value="${it.unit_price ?? 0}" class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-right font-mono" /></td>
                      <td class="p-1.5"><input type="number" step="0.01" data-item-idx="${idx}" data-item-field="quantity" value="${it.quantity ?? 1}" class="w-full px-2 py-1.5 rounded border border-slate-200 bg-white text-right font-mono" /></td>
                      <td class="p-1.5 text-right font-bold font-mono text-slate-800 whitespace-nowrap" data-line-total="${idx}">${formatMoney(lineTotal)}</td>
                      <td class="p-1.5 text-center">
                        <button type="button" data-del-item="${idx}" class="text-rose-500 hover:text-rose-700 font-bold px-1" title="ลบแถว">✕</button>
                      </td>
                    </tr>`;
                }).join('')}
              </tbody>
              <tfoot class="bg-slate-50 font-bold">
                <tr>
                  <td colspan="8" class="p-3 text-right text-sm text-slate-700">รวมราคาตั้งต้น / ประมาณการทั้งสิ้น (ก่อน VAT):</td>
                  <td id="form-grand-total" class="p-3 text-right text-base text-blue-700 font-mono whitespace-nowrap">฿${formatMoney(grandTotal)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <datalist id="dl-units">
            ${units.map((u) => `<option value="${esc(u.code)}">${esc(u.label)}</option>`).join('')}
          </datalist>
        </div>

        <!-- Row 7A: Supporting Photos Section (Shown in A4 Print Appendix!) -->
        <div class="border border-sky-200 rounded-xl p-4 bg-sky-50/50 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-slate-900">🖼️ ภาพประกอบงาน / หน้างาน / เครื่องจักร (${photos.length} รูป)</h3>
              <p class="text-xs text-slate-600">รูปภาพที่แนบในส่วนนี้จะแสดงเป็น <strong>Section ภาพประกอบ (หน้าแนบท้าย A4)</strong> ตอนกด Print อัตโนมัติ พร้อมใส่คำอธิบายใต้ภาพได้</p>
            </div>
            <label class="cursor-pointer px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition">
              + เพิ่มภาพประกอบ (JPG / PNG)
              <input type="file" id="form-photo-input" accept="image/jpeg,image/png,image/webp" multiple class="hidden" />
            </label>
          </div>

          ${photos.length === 0
            ? `<div class="text-xs text-slate-400 italic py-3 text-center border border-dashed border-sky-200 rounded-xl bg-white/60">ยังไม่มีภาพประกอบ (สามารถเลือกอัปโหลดได้หลายรูปพร้อมกัน)</div>`
            : `
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                ${photos.map((ph, idx) => {
                  const thumbUrl = ph._previewUrl || (ph.storage_path ? state.signedUrlCache[ph.storage_path] : '');
                  return `
                    <div class="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col">
                      <div class="relative h-40 bg-slate-100 flex items-center justify-center overflow-hidden">
                        ${thumbUrl
                          ? `<img src="${esc(thumbUrl)}" alt="${esc(ph.caption || ph.file_name)}" class="max-w-full max-h-full object-contain cursor-pointer" data-preview-form-photo="${idx}" />`
                          : `<span class="text-xs text-slate-400">⏳ กำลังโหลดรูป...</span>`}
                        <span class="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold">รูปที่ ${idx + 1}</span>
                        <div class="absolute top-2 right-2 flex items-center gap-1">
                          ${idx > 0 ? `<button type="button" data-move-photo-left="${idx}" class="w-6 h-6 rounded bg-white/90 hover:bg-white text-slate-700 text-xs font-bold shadow" title="ย้ายไปทางซ้าย">◀</button>` : ''}
                          ${idx < photos.length - 1 ? `<button type="button" data-move-photo-right="${idx}" class="w-6 h-6 rounded bg-white/90 hover:bg-white text-slate-700 text-xs font-bold shadow" title="ย้ายไปทางขวา">▶</button>` : ''}
                          <button type="button" data-remove-form-photo="${idx}" class="w-6 h-6 rounded bg-rose-600/90 hover:bg-rose-600 text-white text-xs font-bold shadow" title="ลบรูป">✕</button>
                        </div>
                      </div>
                      <div class="p-2.5 space-y-1">
                        <input type="text" data-photo-caption-idx="${idx}" value="${esc(ph.caption || '')}"
                          placeholder="คำอธิบายภาพ (เช่น สภาพท่อผุ / จุดติดตั้ง)..."
                          class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:ring-2 focus:ring-sky-400 outline-none" />
                        <div class="text-[10px] text-slate-400 truncate">${esc(ph.file_name)} • ${formatFileSize(ph.file_size)}</div>
                      </div>
                    </div>`;
                }).join('')}
              </div>
            `}
        </div>

        <!-- Row 7B: Quotation Attachments Section -->
        <div class="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-slate-800">📎 ใบเสนอราคาและเอกสารแนบอ้างอิง (${(f.attachments || []).length} รายการ)</h3>
              <p class="text-xs text-slate-500">เก็บไฟล์ PDF/รูปภาพลง Supabase Storage (Private Bucket สูงสุด 5MB/ไฟล์) หรือแนบลิงก์ Google Drive / SharePoint</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <label class="cursor-pointer px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-700">
                + อัปโหลดใบเสนอราคา
                <input type="file" id="form-attach-file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple class="hidden" />
              </label>
              <button type="button" id="btn-form-add-link" class="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-700">
                + แนบลิงก์ภายนอก
              </button>
            </div>
          </div>

          ${(f.attachments || []).length === 0
            ? `<div class="text-xs text-slate-400 italic py-2">ยังไม่มีไฟล์ใบเสนอราคาแนบ</div>`
            : `
              <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                ${f.attachments.map((att, idx) => `
                  <div class="bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-bold text-slate-800 truncate">${att.attachment_type === 'link' ? '🔗' : '📎'} ${esc(att.file_name)}</div>
                      <div class="text-[11px] text-slate-400">
                        ${att.attachment_type === 'link' ? esc(att.external_url) : `${esc(att.mime_type || '')} • ${formatFileSize(att.file_size)}`}
                      </div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                      ${att.attachment_type === 'file' ? `
                        <button type="button" data-ai-rescan-idx="${idx}" class="px-2 py-1 rounded-lg bg-violet-100 hover:bg-violet-200 text-violet-700 text-[11px] font-bold" title="ให้ AI อ่านใบนี้ลงฟอร์ม">✨ AI อ่าน</button>
                      ` : ''}
                      <button type="button" data-preview-form-att="${idx}" class="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold">เปิดดู</button>
                      <button type="button" data-remove-form-att="${idx}" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-semibold">ลบ</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            `}
        </div>

        <!-- Row 8: Approver, PR SAP No., PO No. (Optional) & Remarks -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ผู้จัดการฝ่าย / ผู้อนุมัติ</label>
            <input type="text" data-field="approver" value="${esc(f.approver)}" placeholder="ชื่อผู้อนุมัติ (ระบุหรือเว้นว่าง)"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">เลข PR SAP (ถ้าเปิดใน SAP แล้ว)</label>
            <input type="text" data-field="sap_pr_no" value="${esc(f.sap_pr_no || '')}" placeholder="กรอกทีหลังในหน้าประวัติได้"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">เลขที่ PO (ถ้ามีแล้ว)</label>
            <input type="text" data-field="po_no" value="${esc(f.po_no || '')}" placeholder="กรอกทีหลังในหน้าประวัติได้"
              class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono" />
          </div>
          <div class="md:col-span-3">
            <label class="block text-xs font-bold text-slate-700 mb-1">หมายเหตุ (เช่น ชื่อ Vendor, เลขที่ใบเสนอราคา, เงื่อนไขยืนราคา)</label>
            <textarea data-field="remarks" rows="2" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm ${state.aiSummary ? 'ai-highlight' : ''}">${esc(f.remarks)}</textarea>
          </div>
        </div>

        <div class="flex justify-end gap-3 pt-3 border-t border-slate-200">
          <button type="button" id="btn-save-pr-bottom" class="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow">
            ${state.editingId ? 'บันทึกการแก้ไขใบ PR' : 'บันทึกใบ PR และดูเอกสาร'}
          </button>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// History Tab (with Inline PO No. & Final Price editing!)
// ============================================================================
function getFilteredHistoryPrs() {
  const { search, requester, plant, costCenter, status, approval, sapStatus } = state.histFilter;
  const q = search.trim().toLowerCase();

  return state.prs.filter((pr) => {
    if (requester !== 'all' && (pr.requester || '') !== requester) return false;
    if (plant !== 'all' && (pr.plant || '') !== plant) return false;
    if (costCenter !== 'all' && (pr.cost_center || '') !== costCenter) return false;
    if (status === 'open' && pr.status !== 'open') return false;
    if (status === 'closed' && pr.status !== 'closed') return false;
    if (status === 'overdue' && !isOverdue(pr)) return false;
    if (approval === 'approved' && !isApproved(pr)) return false;
    if (approval === 'pending' && isApproved(pr)) return false;
    const hasSap = Boolean((pr.sap_pr_no || '').trim());
    if (sapStatus === 'entered' && !hasSap) return false;
    if (sapStatus === 'not_entered' && hasSap) return false;

    if (q) {
      const hay = [
        pr.pr_no, pr.sap_pr_no, pr.po_no, pr.job_no, pr.plant, pr.area, pr.asset_name,
        pr.objective, pr.cost_center, pr.io_no, pr.requester, pr.remarks,
        pr.approved_by_email, pr.approved_by_name,
        ...(pr.pr_items || []).map((i) => `${i.description} ${i.specification} ${i.part_no}`)
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderHistoryTab() {
  const list = getFilteredHistoryPrs();
  const sapEnteredCount = list.filter((p) => Boolean((p.sap_pr_no || '').trim())).length;
  const requesters = Array.from(new Set([...getMasterList('requester', false).map((m) => m.code), ...state.prs.map((p) => p.requester).filter(Boolean)]));
  const plants = Array.from(new Set([...getMasterList('plant', false).map((m) => m.code), ...state.prs.map((p) => p.plant).filter(Boolean)]));
  const ccs = Array.from(new Set([...getMasterList('cost_center', false).map((m) => m.code), ...state.prs.map((p) => p.cost_center).filter(Boolean)]));
  const activeApprovers = getActiveApprovers();
  const canApprove = isCurrentUserApprover();
  const approverEmailsHint = activeApprovers.map((a) => a.code).join(', ');

  return `
    <div class="space-y-4">
      ${activeApprovers.length === 0 ? `
        <div class="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div>
            <strong>⚠️ ยังไม่ได้กำหนดอีเมลผู้อนุมัติ:</strong> เพื่อเปิดใช้งานปุ่ม <strong>อนุมัติใบ PR</strong> กรุณาเพิ่มอีเมลผู้ที่มีสิทธิ์กดอนุมัติในหน้าตั้งค่าก่อน
          </div>
          <button type="button" id="btn-goto-approver-settings" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shadow-sm">
            ⚙️ ไปตั้งค่าอีเมลผู้อนุมัติ
          </button>
        </div>
      ` : ''}

      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-base font-bold text-slate-900">ประวัติใบ PR ทั้งหมด (${list.length} รายการ)</h2>
              <span class="px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold">
                ลง SAP แล้ว ${sapEnteredCount} / ${list.length} ใบ
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              คลิกช่อง <strong>เลข PR SAP / เลขที่ PO / ราคาท้ายสุด</strong> เพื่อกรอกหรือแก้ไขด่วนในตารางได้เลย
              ${canApprove ? `<span class="ml-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">✓ บัญชีของคุณมีสิทธิ์อนุมัติ</span>` : ''}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="btn-export-xlsx" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm">
              📊 Export Excel (.xlsx)
            </button>
            <button id="btn-export-csv" class="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold shadow-sm">
              📄 Export CSV
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
          <input type="text" id="hist-search" value="${esc(state.histFilter.search)}"
            placeholder="🔍 ค้นหา PR, PR SAP, PO, รายการ..."
            class="px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          <select id="hist-requester" class="px-2.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all">ผู้เปิด PR ทั้งหมด</option>
            ${requesters.map((r) => `<option value="${esc(r)}" ${state.histFilter.requester === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          </select>
          <select id="hist-plant" class="px-2.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all">โรงงานทั้งหมด</option>
            ${plants.map((p) => `<option value="${esc(p)}" ${state.histFilter.plant === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
          </select>
          <select id="hist-cc" class="px-2.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all">Cost Center ทั้งหมด</option>
            ${ccs.map((c) => `<option value="${esc(c)}" ${state.histFilter.costCenter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <select id="hist-sap" class="px-2.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all" ${state.histFilter.sapStatus === 'all' ? 'selected' : ''}>ทุกสถานะ SAP</option>
            <option value="not_entered" ${state.histFilter.sapStatus === 'not_entered' ? 'selected' : ''}>⏳ ยังไม่ลง SAP</option>
            <option value="entered" ${state.histFilter.sapStatus === 'entered' ? 'selected' : ''}>✓ ลง SAP แล้ว</option>
          </select>
          <select id="hist-approval" class="px-2.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all" ${state.histFilter.approval === 'all' ? 'selected' : ''}>ทุกสถานะอนุมัติ</option>
            <option value="pending" ${state.histFilter.approval === 'pending' ? 'selected' : ''}>⏳ รออนุมัติ</option>
            <option value="approved" ${state.histFilter.approval === 'approved' ? 'selected' : ''}>✓ อนุมัติแล้ว</option>
          </select>
          <select id="hist-status" class="px-2.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all" ${state.histFilter.status === 'all' ? 'selected' : ''}>ทุกสถานะรับของ</option>
            <option value="open" ${state.histFilter.status === 'open' ? 'selected' : ''}>รอรับของ/งาน</option>
            <option value="overdue" ${state.histFilter.status === 'overdue' ? 'selected' : ''}>เลยกำหนดรับของ</option>
            <option value="closed" ${state.histFilter.status === 'closed' ? 'selected' : ''}>ปิดงานแล้ว</option>
          </select>
        </div>
      </div>

      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm text-left">
            <thead class="bg-slate-50 text-slate-600 text-xs uppercase border-b">
              <tr>
                <th class="py-3 px-3">เลขที่ PR / วันที่</th>
                <th class="py-3 px-3">เลข PR SAP</th>
                <th class="py-3 px-3">การอนุมัติ / อีเมลผู้อนุมัติ</th>
                <th class="py-3 px-3">เลขที่ PO</th>
                <th class="py-3 px-3">โรงงาน / เครื่องจักร</th>
                <th class="py-3 px-3">วัตถุประสงค์ / รายการ</th>
                <th class="py-3 px-3">Cost Center / I/O</th>
                <th class="py-3 px-3">ผู้เปิด</th>
                <th class="py-3 px-3">กำหนดรับ</th>
                <th class="py-3 px-3 text-right">ราคาตั้งต้น</th>
                <th class="py-3 px-3 text-right">ราคาท้ายสุด / สถานะ</th>
                <th class="py-3 px-3 text-center">จัดการ</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${list.length === 0
                ? `<tr><td colspan="12" class="py-12 text-center text-slate-400">ไม่พบข้อมูลที่ตรงกับเงื่อนไข</td></tr>`
                : list.map((pr) => {
                    const late = isOverdue(pr);
                    const approved = isApproved(pr);
                    const quoteCount = getPrQuotations(pr).length;
                    const photoCount = getPrPhotos(pr).length;
                    const isInlineEdit = state.inlinePoEditId === pr.id;
                    const hasAct = hasActualCost(pr);
                    const diff = hasAct ? getActualCost(pr) - (Number(pr.estimated_total) || 0) : null;
                    return `
                      <tr class="${isInlineEdit ? 'bg-indigo-50/70' : 'hover:bg-blue-50/50 cursor-pointer'}" ${isInlineEdit ? '' : `data-open-detail="${pr.id}"`}>
                        <td class="py-3 px-3 whitespace-nowrap">
                          <div class="font-bold text-blue-700">${esc(pr.pr_no)}</div>
                          <div class="text-xs text-slate-400">
                            ${formatThaiDate(pr.pr_date)}
                            ${quoteCount ? ` • 📎${quoteCount}` : ''}
                            ${photoCount ? ` • 🖼${photoCount}` : ''}
                          </div>
                        </td>

                        <!-- PR SAP No. Column (Track SAP Entry — Inline Editable) -->
                        <td class="py-3 px-3 whitespace-nowrap" onclick="event.stopPropagation()">
                          ${isInlineEdit
                            ? `<input type="text" id="inline-sap-pr-input" value="${esc(pr.sap_pr_no || '')}" placeholder="เช่น 1000456789"
                                class="w-32 px-2 py-1.5 rounded-lg border-2 border-teal-500 bg-white text-xs font-mono font-bold focus:outline-none" />`
                            : (pr.sap_pr_no || '').trim()
                              ? `
                                <button type="button" data-inline-po-edit="${pr.id}" data-focus-field="sap"
                                  class="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 font-mono text-xs font-bold border border-teal-200 inline-flex items-center gap-1"
                                  title="ลงระบบ SAP แล้ว — คลิกเพื่อแก้ไขเลข PR SAP / PO / ราคาท้ายสุด">
                                  <span>✓</span><span>${esc(pr.sap_pr_no)}</span>
                                </button>`
                              : `
                                <button type="button" data-inline-po-edit="${pr.id}" data-focus-field="sap"
                                  class="px-2 py-1 rounded-lg border border-dashed border-amber-300 bg-amber-50/50 hover:border-teal-500 hover:text-teal-700 text-amber-700 text-[11px] font-semibold"
                                  title="ยังไม่ลง SAP — คลิกเพื่อใส่เลข PR SAP">
                                  + ใส่ PR SAP
                                </button>`}
                        </td>

                        <!-- Approval Column (Restricted to authorized approver emails + displays approver email) -->
                        <td class="py-3 px-3 whitespace-nowrap" onclick="event.stopPropagation()">
                          ${approved
                            ? `
                              <div class="flex flex-col gap-0.5">
                                <div class="flex items-center gap-1.5">
                                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">✓ อนุมัติแล้ว</span>
                                  ${canApprove ? `<button type="button" data-unapprove-pr="${pr.id}" class="text-[10px] text-slate-400 hover:text-rose-600 underline" title="ยกเลิกการอนุมัติ">ยกเลิก</button>` : ''}
                                </div>
                                <div class="text-[11px] font-mono text-slate-700 font-semibold" title="อีเมลผู้อนุมัติ">${esc(pr.approved_by_email || '-')}</div>
                                ${pr.approved_at ? `<div class="text-[10px] text-slate-400">${formatThaiDateTime(pr.approved_at)}</div>` : ''}
                              </div>`
                            : canApprove
                              ? `
                                <button type="button" data-approve-pr="${pr.id}"
                                  class="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition inline-flex items-center gap-1">
                                  ✓ อนุมัติ
                                </button>`
                              : `
                                <div class="flex flex-col gap-0.5" title="${approverEmailsHint ? `เฉพาะผู้อนุมัติ: ${esc(approverEmailsHint)}` : 'ยังไม่ได้ตั้งค่าอีเมลผู้อนุมัติในหน้า Settings'}">
                                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold w-fit">⏳ รออนุมัติ</span>
                                  <span class="text-[10px] text-slate-400">🔒 เฉพาะผู้อนุมัติ</span>
                                </div>`}
                        </td>

                        <!-- PO No. Column (Inline Editable) -->
                        <td class="py-3 px-3 whitespace-nowrap" onclick="event.stopPropagation()">
                          ${isInlineEdit
                            ? `<input type="text" id="inline-po-input" value="${esc(pr.po_no || '')}" placeholder="เช่น 4500123456"
                                class="w-32 px-2 py-1.5 rounded-lg border-2 border-indigo-400 bg-white text-xs font-mono font-bold focus:outline-none" />`
                            : pr.po_no
                              ? `<button type="button" data-inline-po-edit="${pr.id}" data-focus-field="po" class="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-mono text-xs font-bold border border-indigo-200" title="คลิกเพื่อแก้ไขเลข PO / ราคาท้ายสุด">${esc(pr.po_no)}</button>`
                              : `<button type="button" data-inline-po-edit="${pr.id}" data-focus-field="po" class="px-2 py-1 rounded-lg border border-dashed border-slate-300 hover:border-indigo-400 hover:text-indigo-600 text-slate-400 text-[11px]" title="คลิกเพื่อใส่เลข PO และราคาท้ายสุด">+ ใส่ PO</button>`}
                        </td>

                        <td class="py-3 px-3">
                          <div class="font-semibold text-slate-800">${esc(pr.plant || '-')} ${pr.area ? `<span class="text-xs text-slate-400">(${esc(pr.area)})</span>` : ''}</div>
                          <div class="text-xs text-slate-500">${esc(pr.asset_name || '-')}</div>
                        </td>
                        <td class="py-3 px-3 max-w-[200px]">
                          <div class="font-medium text-slate-800 truncate">${esc(pr.objective || pr.pr_items?.[0]?.description || '-')}</div>
                          <div class="text-xs text-slate-400">Job: ${esc(pr.job_no || '-')} • ${(pr.pr_items || []).length} รายการ</div>
                        </td>
                        <td class="py-3 px-3 text-xs font-mono">
                          <div class="font-semibold text-slate-700">${esc(pr.cost_center || '-')}</div>
                          <div class="text-slate-400">${esc(pr.io_no || pr.gl_account || '-')}</div>
                        </td>
                        <td class="py-3 px-3 text-xs whitespace-nowrap">${esc(pr.requester || '-')}</td>
                        <td class="py-3 px-3 text-xs whitespace-nowrap">
                          <div class="${late ? 'text-rose-600 font-bold' : 'text-slate-700'}">${formatThaiDate(pr.required_date)}</div>
                          ${late ? `<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">เลยกำหนด</span>` : ''}
                        </td>

                        <!-- Initial Estimate -->
                        <td class="py-3 px-3 text-right font-mono font-semibold text-slate-600 whitespace-nowrap">
                          ฿${formatMoney(pr.estimated_total)}
                        </td>

                        <!-- Final / Actual Price & Status (Inline Editable) -->
                        <td class="py-3 px-3 text-right whitespace-nowrap" onclick="event.stopPropagation()">
                          ${isInlineEdit
                            ? `
                              <div class="flex flex-col items-end gap-1">
                                <input type="number" step="0.01" id="inline-final-cost-input" value="${hasAct ? pr.actual_cost : ''}" placeholder="ราคาท้ายสุด (บาท)"
                                  class="w-32 px-2 py-1.5 rounded-lg border-2 border-emerald-400 bg-white text-xs font-mono font-bold text-right focus:outline-none" />
                                <div class="flex items-center gap-1">
                                  <button type="button" data-save-inline-po="${pr.id}" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold">💾 บันทึก</button>
                                  <button type="button" id="btn-cancel-inline-po" class="px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold">✕</button>
                                </div>
                              </div>`
                            : `
                              <div class="cursor-pointer group" data-inline-po-edit="${pr.id}" data-focus-field="cost" title="คลิกเพื่อแก้ไขเลข PR SAP / เลข PO / ราคาท้ายสุด">
                                ${hasAct
                                  ? `
                                    <div class="font-mono font-bold text-emerald-700 group-hover:underline">฿${formatMoney(pr.actual_cost)}</div>
                                    <div class="text-[11px] ${diff > 0 ? 'text-rose-600' : 'text-emerald-600'}">
                                      ${pr.status === 'closed' ? 'ปิดแล้ว' : 'รอรับ'} (${diff > 0 ? '+' : ''}${formatMoneyShort(diff)})
                                    </div>`
                                  : `
                                    <div class="text-xs text-slate-400 group-hover:text-emerald-700">+ ใส่ราคาท้ายสุด</div>
                                    <span class="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${pr.status === 'closed' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}">
                                      ${pr.status === 'closed' ? 'ปิดแล้ว' : 'รอรับของ'}
                                    </span>`}
                              </div>`}
                        </td>

                        <td class="py-3 px-3 text-center whitespace-nowrap" onclick="event.stopPropagation()">
                          <div class="inline-flex items-center gap-1">
                            <button data-open-detail="${pr.id}" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs" title="ดูรายละเอียด">👁</button>
                            <button data-inline-po-edit="${pr.id}" data-focus-field="sap" class="px-2 py-1 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-800 text-xs font-semibold" title="ใส่/แก้ เลข PR SAP, เลข PO และราคาท้ายสุด">SAP/PO</button>
                            <button data-duplicate-pr="${pr.id}" class="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-semibold" title="คัดลอกเปิดใบใหม่">คัดลอก</button>
                            <button data-open-close="${pr.id}" class="px-2 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-semibold" title="ปิดงาน/วันรับจริง">${pr.status === 'closed' ? 'แก้ปิดงาน' : 'ปิดงาน'}</button>
                            <button data-print-pr="${pr.id}" class="px-2 py-1 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-700 text-xs" title="พิมพ์ A4">🖨</button>
                          </div>
                        </td>
                      </tr>`;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// Print Tab (with Supporting Photos Toggle & Grid Size!)
// ============================================================================
function renderPrintTab() {
  const pr = state.prs.find((p) => p.id === state.printPrId) || state.prs[0] || null;
  if (pr && !state.printPrId) state.printPrId = pr.id;
  const photos = pr ? getPrPhotos(pr) : [];
  const quotes = pr ? getPrQuotations(pr) : [];
  const totalAttachments = photos.length + quotes.length;
  const mode = state.printOptions.printMode;
  const isBusy = state.photosLoading || state.attachmentsLoading;

  return `
    <div class="space-y-4">
      <div class="no-print bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 flex-wrap">
            <label class="text-sm font-bold text-slate-700">เลือกใบ PR:</label>
            <select id="print-pr-select" class="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white min-w-[260px]">
              ${state.prs.map((p) => `<option value="${p.id}" ${pr?.id === p.id ? 'selected' : ''}>${esc(p.pr_no)} ${p.sap_pr_no ? `[SAP:${esc(p.sap_pr_no)}]` : ''} ${p.po_no ? `(PO:${esc(p.po_no)})` : ''} — ${esc(p.plant || '')} ${esc(p.objective || p.pr_items?.[0]?.description || '')}</option>`).join('')}
            </select>
          </div>

          ${pr ? `
            <div class="flex flex-wrap items-center gap-2">
              <button id="btn-do-print" class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm ${isBusy ? 'opacity-70' : ''}">
                ${isBusy ? '⏳ กำลังเตรียมไฟล์แนบ...' : mode === 'pr_only' ? '🖨 พิมพ์เฉพาะใบ PR (A4)' : '🖨 พิมพ์รวมไฟล์แนบ (A4)'}
              </button>
              <button id="btn-export-single-xlsx" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm">📊 ดาวน์โหลด Excel ใบนี้</button>
              <button data-duplicate-pr="${pr.id}" class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-sm">📋 คัดลอกเปิดใบใหม่</button>
            </div>
          ` : ''}
        </div>

        <!-- Print Mode Switcher: Print PR Only vs Print with Attachments -->
        <div class="flex flex-wrap items-center gap-2.5 pt-2.5 border-t border-slate-100">
          <span class="text-xs font-bold text-slate-600">รูปแบบการพิมพ์:</span>
          <div class="inline-flex rounded-xl border border-slate-200 p-0.5 bg-slate-100 text-xs">
            <button type="button" data-print-mode="pr_only"
              class="px-3.5 py-1.5 rounded-lg font-bold transition ${mode === 'pr_only' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}">
              📄 พิมพ์เฉพาะใบ PR
            </button>
            <button type="button" data-print-mode="with_attachments"
              class="px-3.5 py-1.5 rounded-lg font-bold transition ${mode === 'with_attachments' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">
              📚 พิมพ์รวมไฟล์แนบ (${totalAttachments})
            </button>
          </div>

          ${mode === 'with_attachments' ? `
            <div class="flex flex-wrap items-center gap-2 ml-1">
              ${photos.length > 0 ? `
                <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-xs font-bold text-sky-800 cursor-pointer">
                  <input type="checkbox" id="print-include-photos" ${state.printOptions.includePhotos ? 'checked' : ''} class="rounded" />
                  🖼️ ภาพประกอบ (${photos.length})
                </label>
                ${state.printOptions.includePhotos ? `
                  <select id="print-photo-cols" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold">
                    <option value="2" ${state.printOptions.photoCols === 2 ? 'selected' : ''}>2 รูป/แถว</option>
                    <option value="3" ${state.printOptions.photoCols === 3 ? 'selected' : ''}>3 รูป/แถว</option>
                  </select>
                ` : ''}
              ` : ''}

              ${quotes.length > 0 ? `
                <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-50 border border-violet-200 text-xs font-bold text-violet-800 cursor-pointer">
                  <input type="checkbox" id="print-include-files" ${state.printOptions.includeFiles ? 'checked' : ''} class="rounded" />
                  📎 ใบเสนอราคา/ไฟล์แนบ (${quotes.length})
                </label>
              ` : ''}

              ${totalAttachments === 0 ? `<span class="text-xs text-slate-400">ใบนี้ยังไม่มีภาพประกอบหรือไฟล์แนบ</span>` : ''}
            </div>
          ` : `<span class="text-xs text-slate-500">แสดงเฉพาะหน้าแบบฟอร์ม PR 1 หน้า (ไม่รวมภาพประกอบและไฟล์แนบ)</span>`}
        </div>
      </div>

      <div class="overflow-x-auto pb-8 print-reset-container">
        ${renderPrintSheetHTML(pr, state.masterData, {
          signedUrls: state.signedUrlCache,
          pdfPagesCache: state.pdfPagesCache,
          printMode: mode,
          includePhotos: state.printOptions.includePhotos,
          includeFiles: state.printOptions.includeFiles,
          photoCols: state.printOptions.photoCols
        })}
      </div>
    </div>
  `;
}

// ============================================================================
// Settings Tab (Master Data + Storage Usage)
// ============================================================================
function renderSettingsTab() {
  const currentMeta = MASTER_TYPES.find((t) => t.key === state.settingsType) || MASTER_TYPES[0];
  const items = getMasterList(state.settingsType, false);

  const allFileAtts = state.prs.flatMap((p) => p.pr_attachments || []).filter((a) => a.attachment_type !== 'link');
  const totalBytes = allFileAtts.reduce((s, a) => s + (Number(a.file_size) || 0), 0);
  const pctUsed = Math.min(100, (totalBytes / (1024 * 1024 * 1024)) * 100);

  return `
    <div class="space-y-5 max-w-6xl mx-auto">
      <!-- Storage & Backup Bar -->
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div class="flex-1">
          <div class="text-sm font-bold text-slate-800">พื้นที่จัดเก็บใบเสนอราคา & ภาพประกอบบน Supabase Storage (Free Tier 1 GB)</div>
          <div class="text-xs text-slate-500 mt-0.5">
            ใช้ไปแล้ว <span class="font-bold text-slate-800">${formatFileSize(totalBytes)}</span> จาก 1 GB (${allFileAtts.length} ไฟล์) • ใบ PR ทั้งหมด ${state.prs.length} ใบ
          </div>
          <div class="w-full max-w-md h-2 bg-slate-100 rounded-full overflow-hidden mt-2">
            <div class="h-full bg-blue-600 rounded-full" style="width:${Math.max(pctUsed, totalBytes > 0 ? 1 : 0)}%"></div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button id="btn-backup-json" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold">
            💾 สำรองข้อมูลทั้งหมด (JSON Backup)
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-4 gap-5">
        <!-- Sidebar Categories -->
        <div class="bg-white rounded-2xl border border-slate-200 p-3 shadow-sm space-y-1 h-fit">
          <div class="text-xs font-bold text-slate-400 px-3 py-1.5 uppercase">หมวด Master Data</div>
          ${MASTER_TYPES.map((t) => {
            const cnt = state.masterData.filter((m) => m.data_type === t.key && m.is_active).length;
            const active = state.settingsType === t.key;
            return `
              <button data-settings-type="${t.key}"
                class="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm font-semibold transition ${active ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100'}">
                <span>${esc(t.label)}</span>
                <span class="text-xs px-2 py-0.5 rounded-full ${active ? 'bg-blue-500 text-white' : 'bg-slate-100 text-slate-500'}">${cnt}</span>
              </button>`;
          }).join('')}
        </div>

        <!-- Management Panel -->
        <div class="lg:col-span-3 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 class="text-base font-bold text-slate-900">จัดการ: ${esc(currentMeta.label)}</h3>
              <p class="text-xs text-slate-500">
                ${state.settingsType === 'approver_email'
                  ? 'กำหนดอีเมลบัญชีที่ได้รับอนุญาตให้กดปุ่ม "✓ อนุมัติ" ใบ PR (ตรวจสอบสิทธิ์ทั้งหน้าเว็บและระดับฐานข้อมูล Supabase)'
                  : 'แนะนำให้ใช้ปุ่ม "ปิดใช้งาน" (Soft Delete) แทนการลบถาวร เพื่อให้ใบ PR เก่าในประวัติยังคงแสดงผลและกรองข้อมูลได้ปกติ'}
              </p>
            </div>
            ${state.settingsType === 'approver_email' && state.user?.email ? `
              <button type="button" id="btn-fill-my-email" class="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold">
                + ใช้อีเมลของฉัน (${esc(state.user.email)})
              </button>
            ` : ''}
          </div>

          <form id="settings-add-form" class="grid grid-cols-1 md:grid-cols-12 gap-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <input type="text" id="md-code" required placeholder="${esc(currentMeta.codePh)}"
              class="md:col-span-4 px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white" />
            <input type="text" id="md-label" placeholder="${esc(currentMeta.labelPh)} (เว้นว่างจะใช้ค่าเดียวกับรหัส)"
              class="${state.settingsType === 'plant' ? 'md:col-span-4' : 'md:col-span-6'} px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white" />
            ${state.settingsType === 'plant' ? `
              <input type="text" id="md-default-cc" placeholder="Default Cost Center"
                class="md:col-span-2 px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white font-mono" />
            ` : ''}
            <button type="submit" class="md:col-span-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold">
              + เพิ่ม
            </button>
          </form>

          <div class="overflow-x-auto border border-slate-200 rounded-xl">
            <table class="w-full text-sm text-left">
              <thead class="bg-slate-50 text-slate-600 text-xs uppercase border-b">
                <tr>
                  <th class="py-2.5 px-3">รหัส / ค่า</th>
                  <th class="py-2.5 px-3">ชื่อที่แสดง</th>
                  ${state.settingsType === 'plant' ? `<th class="py-2.5 px-3">Default Cost Center</th>` : ''}
                  <th class="py-2.5 px-3 text-center">สถานะ</th>
                  <th class="py-2.5 px-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${items.length === 0
                  ? `<tr><td colspan="5" class="py-8 text-center text-slate-400">ยังไม่มีรายการ</td></tr>`
                  : items.map((m) => `
                    <tr class="${m.is_active ? '' : 'bg-slate-50 opacity-60'}">
                      <td class="py-2.5 px-3 font-mono font-semibold text-slate-800">${esc(m.code)}</td>
                      <td class="py-2.5 px-3">${esc(m.label)}</td>
                      ${state.settingsType === 'plant' ? `<td class="py-2.5 px-3 font-mono text-xs text-slate-600">${esc(m.meta?.default_cost_center || '-')}</td>` : ''}
                      <td class="py-2.5 px-3 text-center">
                        <span class="px-2 py-0.5 rounded-full text-xs font-bold ${m.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}">
                          ${m.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                        </span>
                      </td>
                      <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                        <button data-toggle-md="${m.id}" data-active="${m.is_active}" class="px-2.5 py-1 rounded-lg border border-slate-300 hover:bg-slate-100 text-xs font-semibold">
                          ${m.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}
                        </button>
                        <button data-del-md="${m.id}" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-semibold">
                          ลบถาวร
                        </button>
                      </td>
                    </tr>
                  `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// Modals (Detail, Close Job, Attachment Viewer)
// ============================================================================
function renderDetailModal() {
  if (!state.detailPrId) return '';
  const pr = state.prs.find((p) => p.id === state.detailPrId);
  if (!pr) return '';

  const late = isOverdue(pr);
  const approved = isApproved(pr);
  const canApprove = isCurrentUserApprover();
  const hasAct = hasActualCost(pr);
  const diff = hasAct ? getActualCost(pr) - (Number(pr.estimated_total) || 0) : null;
  const photos = getPrPhotos(pr);
  const quotes = getPrQuotations(pr);

  return `
    <div class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print" id="modal-detail-backdrop">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <!-- Header -->
        <div class="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-lg font-bold text-slate-900">${esc(pr.pr_no)}</h3>
              ${(pr.sap_pr_no || '').trim()
                ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-teal-100 text-teal-800">✓ PR SAP: ${esc(pr.sap_pr_no)}</span>`
                : `<span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 border border-amber-200 text-amber-700">ยังไม่ลง SAP</span>`}
              ${pr.po_no ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-indigo-100 text-indigo-800">PO: ${esc(pr.po_no)}</span>` : ''}
              <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${approved ? 'bg-blue-100 text-blue-800' : 'bg-slate-200 text-slate-700'}">
                ${approved ? '✓ อนุมัติแล้ว' : '⏳ รออนุมัติ'}
              </span>
              <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${pr.status === 'closed' ? 'bg-emerald-100 text-emerald-700' : late ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}">
                ${pr.status === 'closed' ? 'ปิดงานแล้ว' : late ? 'เลยกำหนดรับของ' : 'รอรับของ/งาน'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">เปิดเมื่อ ${formatThaiDate(pr.pr_date)} • ต้องการ ${formatThaiDate(pr.required_date)} • ผู้เปิด: ${esc(pr.requester || '-')}</p>
          </div>
          <button id="btn-close-detail" class="w-8 h-8 rounded-full hover:bg-slate-200 flex items-center justify-center text-slate-600 font-bold">✕</button>
        </div>

        <!-- Body -->
        <div class="p-6 overflow-y-auto space-y-5 text-sm">
          <!-- Approval Info Banner -->
          <div class="${approved ? 'bg-blue-50 border-blue-200' : 'bg-slate-50 border-slate-200'} border rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            ${approved ? `
              <div class="space-y-0.5">
                <div class="font-bold text-blue-900">✓ อนุมัติใบ PR แล้ว</div>
                <div class="text-slate-700">
                  อีเมลผู้อนุมัติ: <span class="font-mono font-bold text-blue-800">${esc(pr.approved_by_email || '-')}</span>
                  ${pr.approved_by_name && pr.approved_by_name !== pr.approved_by_email ? ` (${esc(pr.approved_by_name)})` : ''}
                  ${pr.approved_at ? ` • เมื่อ ${formatThaiDateTime(pr.approved_at)}` : ''}
                </div>
              </div>
              ${canApprove ? `<button type="button" data-unapprove-pr="${pr.id}" class="px-3 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 text-rose-600 font-bold">ยกเลิกอนุมัติ</button>` : ''}
            ` : `
              <div class="text-slate-600">
                <span class="font-bold text-slate-800">⏳ สถานะการอนุมัติ: รออนุมัติ</span>
                ${!canApprove ? `<span class="ml-2 text-slate-400">(🔒 เฉพาะอีเมลผู้อนุมัติที่กำหนดใน Settings)</span>` : ''}
              </div>
              ${canApprove ? `<button type="button" data-approve-pr="${pr.id}" class="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-sm">✓ กดอนุมัติใบ PR นี้</button>` : ''}
            `}
          </div>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
            <div><span class="text-slate-400 block">หน่วยงาน</span><span class="font-bold text-slate-800">${esc(pr.department || '-')}</span></div>
            <div><span class="text-slate-400 block">Purch Group</span><span class="font-bold text-slate-800">${esc(pr.purch_group || '-')}</span></div>
            <div><span class="text-slate-400 block">โรงงาน / พื้นที่</span><span class="font-bold text-slate-800">${esc(pr.plant || '-')} ${pr.area ? `/ ${esc(pr.area)}` : ''}</span></div>
            <div><span class="text-slate-400 block">Job No. / PO No.</span><span class="font-mono font-bold text-slate-800">${esc(pr.job_no || '-')} ${pr.po_no ? `/ PO ${esc(pr.po_no)}` : ''}</span></div>
            <div><span class="text-slate-400 block">Cost Center</span><span class="font-mono font-bold text-blue-700">${esc(pr.cost_center || '-')}</span></div>
            <div><span class="text-slate-400 block">I/O No.</span><span class="font-mono font-bold text-indigo-700">${esc(pr.io_no || '-')}</span></div>
            <div><span class="text-slate-400 block">GL Account</span><span class="font-mono font-bold text-slate-800">${esc(pr.gl_account || '-')}</span></div>
            <div><span class="text-slate-400 block">MOC</span><span class="font-bold text-slate-800">${pr.need_moc ? `จำเป็น (${esc(pr.moc_no || '-')})` : 'ไม่จำเป็น'}</span></div>
            <div class="col-span-2"><span class="text-slate-400 block">ทรัพย์สิน/เครื่องจักร</span><span class="font-bold text-slate-800">${esc(pr.asset_name || '-')}</span></div>
            <div class="col-span-2"><span class="text-slate-400 block">ประเภท</span><span class="font-bold text-slate-800">${esc(pr.category || '-')}</span></div>
          </div>

          <div>
            <div class="text-xs font-bold text-slate-500 mb-1">วัตถุประสงค์</div>
            <div class="bg-white border border-slate-200 rounded-xl p-3 text-slate-800">${esc(pr.objective || '-')}</div>
          </div>

          <!-- Items -->
          <div>
            <div class="text-xs font-bold text-slate-500 mb-1.5">รายการสินค้า / งานจ้าง</div>
            <div class="border border-slate-200 rounded-xl overflow-hidden">
              <table class="w-full text-xs">
                <thead class="bg-slate-100 text-slate-700">
                  <tr>
                    <th class="p-2 text-center w-10">#</th>
                    <th class="p-2 text-left">รายการ / Specifications</th>
                    <th class="p-2 text-center w-16">หน่วย</th>
                    <th class="p-2 text-right w-24">ราคา/หน่วย</th>
                    <th class="p-2 text-right w-16">จำนวน</th>
                    <th class="p-2 text-right w-28">ราคารวม</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  ${(pr.pr_items || []).map((it, idx) => `
                    <tr>
                      <td class="p-2 text-center text-slate-500">${idx + 1}</td>
                      <td class="p-2">
                        <div class="font-semibold text-slate-800">${esc(it.description)}</div>
                        ${it.specification || it.part_no ? `<div class="text-slate-500">${esc(it.specification || '')} ${it.part_no ? `(Part: ${esc(it.part_no)})` : ''}</div>` : ''}
                      </td>
                      <td class="p-2 text-center">${esc(it.unit || '-')}</td>
                      <td class="p-2 text-right font-mono">${formatMoney(it.unit_price)}</td>
                      <td class="p-2 text-right font-mono">${Number(it.quantity) || 0}</td>
                      <td class="p-2 text-right font-mono font-bold">${formatMoney((Number(it.unit_price) || 0) * (Number(it.quantity) || 0))}</td>
                    </tr>
                  `).join('')}
                </tbody>
                <tfoot class="bg-slate-50 font-bold">
                  <tr>
                    <td colspan="5" class="p-2.5 text-right">รวมราคาตั้งต้น / ประมาณการ (ก่อน VAT):</td>
                    <td class="p-2.5 text-right font-mono text-blue-700 text-sm">฿${formatMoney(pr.estimated_total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          ${(pr.status === 'closed' || hasAct || pr.po_no || pr.sap_pr_no) ? `
            <div class="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs space-y-1">
              <div class="font-bold text-emerald-800 text-sm">ข้อมูล PR SAP / PO / ราคาท้ายสุด / การปิดงาน</div>
              <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                <div>เลข PR SAP: <span class="font-bold font-mono text-teal-800">${esc(pr.sap_pr_no || '-')}</span></div>
                <div>เลขที่ PO: <span class="font-bold font-mono text-indigo-800">${esc(pr.po_no || '-')}</span></div>
                <div>วันรับงานจริง: <span class="font-bold">${pr.actual_receive_date ? formatThaiDate(pr.actual_receive_date) : '-'}</span></div>
                <div>ราคาท้ายสุด/จ่ายจริง: <span class="font-bold font-mono">${hasAct ? `฿${formatMoney(pr.actual_cost)}` : '-'}</span></div>
                <div>ส่วนต่างงบ: <span class="font-bold font-mono ${diff !== null ? (diff > 0 ? 'text-rose-600' : 'text-emerald-700') : ''}">${diff !== null ? `${diff > 0 ? '+' : ''}฿${formatMoney(diff)}` : '-'}</span></div>
              </div>
              ${pr.close_note ? `<div class="text-slate-600 pt-1">หมายเหตุปิดงาน: ${esc(pr.close_note)}</div>` : ''}
            </div>
          ` : ''}

          <!-- Supporting Photos inside Detail Modal -->
          <div class="border border-sky-200 rounded-xl p-4 bg-sky-50/50 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-bold text-slate-800">🖼️ ภาพประกอบ (${photos.length} รูป — แสดงตอนพิมพ์ A4)</div>
              <label class="cursor-pointer px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold">
                + เพิ่มภาพประกอบ
                <input type="file" id="detail-attach-photo" accept="image/jpeg,image/png,image/webp" multiple class="hidden" />
              </label>
            </div>
            ${photos.length === 0
              ? `<div class="text-xs text-slate-400">ยังไม่มีภาพประกอบ</div>`
              : `
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  ${photos.map((ph, idx) => {
                    const thumb = ph.storage_path ? state.signedUrlCache[ph.storage_path] : '';
                    return `
                      <div class="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
                        <div class="h-32 bg-slate-100 flex items-center justify-center overflow-hidden relative">
                          ${thumb
                            ? `<img src="${esc(thumb)}" alt="${esc(ph.caption || ph.file_name)}" class="max-w-full max-h-full object-contain cursor-pointer" data-view-saved-att="${ph.id}" />`
                            : `<span class="text-[11px] text-slate-400">⏳ โหลดรูป...</span>`}
                          <span class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-bold">รูปที่ ${idx + 1}</span>
                          <button data-delete-saved-att="${ph.id}" class="absolute top-1.5 right-1.5 w-5 h-5 rounded bg-rose-600 text-white text-[10px] font-bold" title="ลบรูป">✕</button>
                        </div>
                        <div class="p-2 text-[11px] text-slate-700 truncate">${esc(ph.caption || ph.file_name)}</div>
                      </div>`;
                  }).join('')}
                </div>
              `}
          </div>

          <!-- Quotation Attachments inside Detail Modal -->
          <div class="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-bold text-slate-700">📎 ใบเสนอราคา / เอกสารแนบ (${quotes.length})</div>
              <div class="flex items-center gap-2">
                <label class="cursor-pointer px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold">
                  + อัปโหลดไฟล์เพิ่ม
                  <input type="file" id="detail-attach-file" accept="application/pdf,image/jpeg,image/png,image/webp" class="hidden" />
                </label>
                <button type="button" id="btn-detail-add-link" class="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold">
                  + แนบลิงก์
                </button>
              </div>
            </div>
            ${quotes.length === 0
              ? `<div class="text-xs text-slate-400">ยังไม่มีใบเสนอราคาแนบ</div>`
              : `
                <div class="space-y-1.5">
                  ${quotes.map((att) => `
                    <div class="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div class="min-w-0">
                        <div class="font-semibold text-slate-800 truncate">${att.attachment_type === 'link' ? '🔗' : '📎'} ${esc(att.file_name)}</div>
                        <div class="text-[11px] text-slate-400">${att.attachment_type === 'link' ? esc(att.external_url) : formatFileSize(att.file_size)}</div>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <button data-view-saved-att="${att.id}" class="px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold">เปิดดู</button>
                        <button data-delete-saved-att="${att.id}" class="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-600 font-semibold">ลบ</button>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
          </div>

          ${pr.remarks ? `
            <div>
              <div class="text-xs font-bold text-slate-500 mb-1">หมายเหตุ</div>
              <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs whitespace-pre-line text-slate-700">${esc(pr.remarks)}</div>
            </div>
          ` : ''}
        </div>

        <!-- Footer Actions -->
        <div class="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <button data-delete-pr="${pr.id}" class="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold">ลบใบ PR</button>
          <div class="flex flex-wrap items-center gap-2">
            <button data-edit-pr="${pr.id}" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold">✏️ แก้ไข</button>
            <button data-duplicate-pr="${pr.id}" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold">📋 คัดลอก (Duplicate)</button>
            <button data-open-close="${pr.id}" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">✅ ${pr.status === 'closed' ? 'แก้ไขปิดงาน' : 'ปิดงาน / ใส่ยอดจริง'}</button>
            <button data-print-pr="${pr.id}" class="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold">🖨 พิมพ์ A4</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderCloseModal() {
  if (!state.closePrId) return '';
  const pr = state.prs.find((p) => p.id === state.closePrId);
  if (!pr) return '';

  const initDate = pr.actual_receive_date || todayISO();
  const initCost = hasActualCost(pr) ? pr.actual_cost : pr.estimated_total;
  const est = Number(pr.estimated_total) || 0;
  const diff = (Number(initCost) || 0) - est;

  return `
    <div class="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4 no-print">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-emerald-50">
          <div>
            <h3 class="text-base font-bold text-emerald-900">ปิดงานรับของ / บันทึก PO & ค่าใช้จ่ายจริง</h3>
            <p class="text-xs text-emerald-700">${esc(pr.pr_no)} • ราคาตั้งต้น ฿${formatMoney(est)}</p>
          </div>
          <button id="btn-cancel-close" class="text-slate-500 hover:text-slate-800 font-bold">✕</button>
        </div>
        <form id="close-job-form" class="p-5 space-y-4">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">เลข PR SAP</label>
              <input type="text" id="close-sap-pr-no" value="${esc(pr.sap_pr_no || '')}" placeholder="เช่น 1000456789"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">เลขที่ PO</label>
              <input type="text" id="close-po-no" value="${esc(pr.po_no || '')}" placeholder="เช่น 4500123456"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono font-bold" />
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">วันที่รับของ / ปิดงานจริง *</label>
            <input type="date" id="close-actual-date" required value="${esc(initDate)}" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ราคาท้ายสุด / ค่าใช้จ่ายจริง (บาท ก่อน VAT) *</label>
            <input type="number" step="0.01" id="close-actual-cost" required value="${initCost}" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono font-bold" />
            <div id="close-variance-preview" class="text-xs mt-1.5 font-semibold ${diff > 0 ? 'text-rose-600' : 'text-emerald-600'}">
              ส่วนต่างจากราคาตั้งต้น: ${diff > 0 ? '+' : ''}฿${formatMoney(diff)}
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">หมายเหตุการรับงาน / Invoice</label>
            <textarea id="close-note" rows="2" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm">${esc(pr.close_note || '')}</textarea>
          </div>
          <div class="flex items-center justify-between pt-2">
            ${pr.status === 'closed'
              ? `<button type="button" id="btn-reopen-pr" class="text-xs font-bold text-amber-700 hover:underline">↩ ยกเลิกปิดงาน (กลับไปรอรับของ)</button>`
              : `<span></span>`}
            <div class="flex gap-2">
              <button type="button" id="btn-cancel-close-2" class="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold">ยกเลิก</button>
              <button type="submit" class="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow">บันทึกปิดงาน</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderViewerModal() {
  if (!state.viewerModal) return '';
  const { title, url, mimeType } = state.viewerModal;
  const isPdf = (mimeType || '').includes('pdf') || title.toLowerCase().endsWith('.pdf');

  return `
    <div class="fixed inset-0 z-[70] bg-slate-900/80 flex items-center justify-center p-4 no-print">
      <div class="bg-white rounded-2xl shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
        <div class="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div class="font-bold text-sm text-slate-800 truncate">${esc(title)}</div>
          <div class="flex items-center gap-2">
            <a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold">เปิดแท็บใหม่ / ดาวน์โหลด</a>
            <button id="btn-close-viewer" class="w-8 h-8 rounded-full hover:bg-slate-200 font-bold text-slate-700">✕</button>
          </div>
        </div>
        <div class="flex-1 bg-slate-100 flex items-center justify-center overflow-auto p-2">
          ${isPdf
            ? `<iframe src="${esc(url)}" class="w-full h-full rounded-lg bg-white"></iframe>`
            : `<img src="${esc(url)}" alt="${esc(title)}" class="max-w-full max-h-full object-contain rounded-lg shadow" />`}
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// Main App Shell Render
// ============================================================================
function renderApp() {
  const root = document.getElementById('app');

  if (!isSupabaseConfigured) {
    root.innerHTML = renderConfigMissingScreen();
    return;
  }

  if (!state.user) {
    root.innerHTML = renderLoginScreen();
    bindLoginEvents();
    return;
  }

  const tabs = [
    { id: 'dashboard', label: '📊 ภาพรวม & กราฟ' },
    { id: 'form', label: state.editingId ? '✏️ แก้ไขใบ PR' : '➕ เปิดใบ PR ใหม่' },
    { id: 'history', label: `📁 ประวัติ & PO (${state.prs.length})` },
    { id: 'print', label: '🖨 พิมพ์ A4' },
    { id: 'settings', label: '⚙️ ตั้งค่า Master Data' }
  ];

  let bodyHtml = '';
  if (state.activeTab === 'dashboard') bodyHtml = renderDashboardTab();
  else if (state.activeTab === 'form') bodyHtml = renderFormTab();
  else if (state.activeTab === 'history') bodyHtml = renderHistoryTab();
  else if (state.activeTab === 'print') bodyHtml = renderPrintTab();
  else if (state.activeTab === 'settings') bodyHtml = renderSettingsTab();

  root.innerHTML = `
    <div class="min-h-screen flex flex-col">
      <!-- Top Navbar -->
      <header class="no-print bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm">
        <div class="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-sm shadow-sm">PR</div>
            <div>
              <div class="font-bold text-slate-900 text-sm leading-tight">Q-CON PR Manager</div>
              <div class="text-[11px] text-slate-400">Supabase Cloud + AI Quotation OCR</div>
            </div>
          </div>

          <nav class="flex flex-wrap items-center gap-1">
            ${tabs.map((t) => `
              <button data-tab="${t.id}"
                class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${state.activeTab === t.id ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}">
                ${t.label}
              </button>
            `).join('')}
          </nav>

          <div class="flex items-center gap-2">
            <button id="btn-refresh-data" class="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs text-slate-600" title="รีเฟรชข้อมูล">
              ${state.loading ? '⏳' : '🔄'}
            </button>
            ${isCurrentUserApprover() ? `<span class="hidden md:inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[11px] font-bold">✓ ผู้อนุมัติ</span>` : ''}
            <span class="hidden sm:inline text-xs text-slate-500 max-w-[160px] truncate">${esc(state.user.email)}</span>
            <button id="btn-logout" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-xs font-semibold text-slate-700">
              ออกจากระบบ
            </button>
          </div>
        </div>
      </header>

      <!-- Main Content -->
      <main class="flex-1 max-w-7xl w-full mx-auto px-4 py-5 print-reset-container">
        ${state.loading && state.prs.length === 0
          ? `<div class="py-24 text-center text-slate-500 font-semibold">⏳ กำลังโหลดข้อมูลจาก Supabase...</div>`
          : bodyHtml}
      </main>
    </div>

    ${renderDetailModal()}
    ${renderCloseModal()}
    ${renderViewerModal()}
  `;

  bindGlobalEvents();
  if (state.activeTab === 'dashboard') {
    mountDashboardCharts();
  }
}

// ============================================================================
// Event Handlers & Business Logic
// ============================================================================
function bindLoginEvents() {
  const form = document.getElementById('login-form');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const btn = document.getElementById('login-submit-btn');
    const errEl = document.getElementById('login-error');
    btn.disabled = true;
    btn.textContent = 'กำลังเข้าสู่ระบบ...';
    errEl.classList.add('hidden');

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      errEl.textContent = `เข้าสู่ระบบไม่สำเร็จ: ${error.message}`;
      errEl.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = 'เข้าสู่ระบบ';
      return;
    }
    state.user = data.user;
    showToast('เข้าสู่ระบบสำเร็จ', 'success');
    await loadAllData();
  });
}

function bindGlobalEvents() {
  // Tabs
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      state.inlinePoEditId = null;
      renderApp();
      if (state.activeTab === 'print' && state.printPrId) {
        const pr = state.prs.find((p) => p.id === state.printPrId);
        if (pr) ensurePrintAttachmentsReady(pr);
      } else if (state.activeTab === 'form' && state.form?.photos?.length) {
        ensurePhotoUrlsLoaded(state.form.photos);
      }
    });
  });

  document.getElementById('btn-refresh-data')?.addEventListener('click', () => loadAllData());
  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    state.user = null;
    state.prs = [];
    renderApp();
  });

  // Dashboard filters
  document.getElementById('dash-f-requester')?.addEventListener('change', (e) => { state.dashFilter.requester = e.target.value; renderApp(); });
  document.getElementById('dash-f-plant')?.addEventListener('change', (e) => { state.dashFilter.plant = e.target.value; renderApp(); });
  document.getElementById('dash-f-status')?.addEventListener('change', (e) => { state.dashFilter.status = e.target.value; renderApp(); });
  document.getElementById('dash-f-period')?.addEventListener('change', (e) => { state.dashFilter.period = e.target.value; renderApp(); });
  document.getElementById('dash-f-reset')?.addEventListener('click', () => {
    state.dashFilter = { requester: 'all', plant: 'all', status: 'all', period: 'all', forecastMode: state.dashFilter.forecastMode };
    renderApp();
  });
  document.querySelectorAll('[data-pick-requester]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.pickRequester;
      state.dashFilter.requester = state.dashFilter.requester === val ? 'all' : val;
      renderApp();
    });
  });
  document.querySelectorAll('[data-forecast-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dashFilter.forecastMode = btn.dataset.forecastMode;
      renderApp();
    });
  });

  // History filters & exports
  document.getElementById('hist-search')?.addEventListener('input', (e) => {
    state.histFilter.search = e.target.value;
    const pos = e.target.selectionStart;
    renderApp();
    const inp = document.getElementById('hist-search');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  });
  document.getElementById('hist-requester')?.addEventListener('change', (e) => { state.histFilter.requester = e.target.value; renderApp(); });
  document.getElementById('hist-plant')?.addEventListener('change', (e) => { state.histFilter.plant = e.target.value; renderApp(); });
  document.getElementById('hist-cc')?.addEventListener('change', (e) => { state.histFilter.costCenter = e.target.value; renderApp(); });
  document.getElementById('hist-sap')?.addEventListener('change', (e) => { state.histFilter.sapStatus = e.target.value; renderApp(); });
  document.getElementById('hist-approval')?.addEventListener('change', (e) => { state.histFilter.approval = e.target.value; renderApp(); });
  document.getElementById('hist-status')?.addEventListener('change', (e) => { state.histFilter.status = e.target.value; renderApp(); });
  document.getElementById('btn-goto-approver-settings')?.addEventListener('click', () => {
    state.settingsType = 'approver_email';
    state.activeTab = 'settings';
    renderApp();
  });
  document.querySelectorAll('[data-approve-pr]').forEach((btn) => {
    btn.addEventListener('click', () => handleApprovePR(btn.dataset.approvePr));
  });
  document.querySelectorAll('[data-unapprove-pr]').forEach((btn) => {
    btn.addEventListener('click', () => handleUnapprovePR(btn.dataset.unapprovePr));
  });

  document.getElementById('btn-export-xlsx')?.addEventListener('click', () => {
    exportHistoryToExcel(getFilteredHistoryPrs());
    showToast('ส่งออกไฟล์ Excel เรียบร้อยแล้ว', 'success');
  });
  document.getElementById('btn-export-csv')?.addEventListener('click', () => {
    exportHistoryToCSV(getFilteredHistoryPrs());
    showToast('ส่งออกไฟล์ CSV เรียบร้อยแล้ว', 'success');
  });

  // History Inline PR SAP, PO & Final Price editing
  document.querySelectorAll('[data-inline-po-edit]').forEach((el) => {
    el.addEventListener('click', () => {
      state.inlinePoEditId = el.dataset.inlinePoEdit;
      state.inlineFocusField = el.dataset.focusField || 'sap';
      renderApp();
      const targetId = state.inlineFocusField === 'sap'
        ? 'inline-sap-pr-input'
        : state.inlineFocusField === 'cost'
          ? 'inline-final-cost-input'
          : 'inline-po-input';
      const inp = document.getElementById(targetId);
      if (inp) inp.focus();
    });
  });

  document.getElementById('btn-cancel-inline-po')?.addEventListener('click', () => {
    state.inlinePoEditId = null;
    renderApp();
  });

  const saveInlinePoHandler = async (prId) => {
    const sapPrVal = (document.getElementById('inline-sap-pr-input')?.value || '').trim();
    const poVal = (document.getElementById('inline-po-input')?.value || '').trim();
    const costRaw = (document.getElementById('inline-final-cost-input')?.value || '').trim();
    const actualCost = costRaw === '' ? null : Number(costRaw);

    if (costRaw !== '' && Number.isNaN(actualCost)) {
      showToast('กรุณากรอกราคาท้ายสุดเป็นตัวเลข', 'warning');
      return;
    }

    const { error } = await supabase
      .from('purchase_requests')
      .update({ sap_pr_no: sapPrVal, po_no: poVal, actual_cost: actualCost })
      .eq('id', prId);

    if (error) {
      showToast(`บันทึกเลข PR SAP / PO / ราคาท้ายสุดไม่สำเร็จ: ${error.message}`, 'error');
      return;
    }
    state.inlinePoEditId = null;
    showToast('อัปเดตเลข PR SAP, PO และราคาท้ายสุดเรียบร้อยแล้ว', 'success');
    await loadAllData();
  };

  document.querySelectorAll('[data-save-inline-po]').forEach((btn) => {
    btn.addEventListener('click', () => saveInlinePoHandler(btn.dataset.saveInlinePo));
  });

  ['inline-sap-pr-input', 'inline-po-input', 'inline-final-cost-input'].forEach((id) => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && state.inlinePoEditId) {
        e.preventDefault();
        saveInlinePoHandler(state.inlinePoEditId);
      } else if (e.key === 'Escape') {
        state.inlinePoEditId = null;
        renderApp();
      }
    });
  });

  // Print tab
  document.getElementById('print-pr-select')?.addEventListener('change', (e) => {
    state.printPrId = e.target.value;
    renderApp();
    const pr = state.prs.find((p) => p.id === state.printPrId);
    if (pr) ensurePrintAttachmentsReady(pr);
  });
  document.querySelectorAll('[data-print-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.printOptions.printMode = btn.dataset.printMode;
      renderApp();
      const pr = state.prs.find((p) => p.id === state.printPrId);
      if (pr && state.printOptions.printMode === 'with_attachments') {
        ensurePrintAttachmentsReady(pr);
      }
    });
  });
  document.getElementById('print-include-photos')?.addEventListener('change', (e) => {
    state.printOptions.includePhotos = e.target.checked;
    renderApp();
    const pr = state.prs.find((p) => p.id === state.printPrId);
    if (pr && e.target.checked) ensurePrintAttachmentsReady(pr);
  });
  document.getElementById('print-include-files')?.addEventListener('change', (e) => {
    state.printOptions.includeFiles = e.target.checked;
    renderApp();
    const pr = state.prs.find((p) => p.id === state.printPrId);
    if (pr && e.target.checked) ensurePrintAttachmentsReady(pr);
  });
  document.getElementById('print-photo-cols')?.addEventListener('change', (e) => {
    state.printOptions.photoCols = Number(e.target.value) || 2;
    renderApp();
  });
  document.getElementById('btn-do-print')?.addEventListener('click', async () => {
    const pr = state.prs.find((p) => p.id === state.printPrId);
    if (pr && state.printOptions.printMode === 'with_attachments') {
      await ensurePrintAttachmentsReady(pr);
    }
    window.print();
  });
  document.getElementById('btn-export-single-xlsx')?.addEventListener('click', () => {
    const pr = state.prs.find((p) => p.id === state.printPrId);
    if (pr) exportSinglePRToExcel(pr);
  });

  // Global Row / Modal triggers
  document.querySelectorAll('[data-open-detail]').forEach((el) => {
    el.addEventListener('click', () => {
      state.detailPrId = el.dataset.openDetail;
      renderApp();
      const pr = state.prs.find((p) => p.id === state.detailPrId);
      if (pr) ensurePhotoUrlsLoaded(getPrPhotos(pr));
    });
  });
  document.querySelectorAll('[data-open-close]').forEach((el) => {
    el.addEventListener('click', () => {
      state.closePrId = el.dataset.openClose;
      renderApp();
    });
  });
  document.querySelectorAll('[data-print-pr]').forEach((el) => {
    el.addEventListener('click', () => {
      state.printPrId = el.dataset.printPr;
      state.detailPrId = null;
      state.activeTab = 'print';
      renderApp();
      const pr = state.prs.find((p) => p.id === state.printPrId);
      if (pr) ensurePrintAttachmentsReady(pr);
    });
  });
  document.querySelectorAll('[data-duplicate-pr]').forEach((el) => {
    el.addEventListener('click', () => startDuplicatePR(el.dataset.duplicatePr));
  });
  document.querySelectorAll('[data-edit-pr]').forEach((el) => {
    el.addEventListener('click', () => startEditPR(el.dataset.editPr));
  });
  document.querySelectorAll('[data-delete-pr]').forEach((el) => {
    el.addEventListener('click', () => handleDeletePR(el.dataset.deletePr));
  });

  if (state.activeTab === 'form') bindFormEvents();
  if (state.activeTab === 'settings') bindSettingsEvents();
  bindModalEvents();
}

function bindFormEvents() {
  const f = state.form;
  if (!f) return;

  document.querySelectorAll('[data-field]').forEach((el) => {
    el.addEventListener('input', (e) => {
      f[el.dataset.field] = e.target.value;
    });
    el.addEventListener('change', (e) => {
      f[el.dataset.field] = e.target.value;
      if (el.dataset.field === 'plant') {
        const plObj = getMasterList('plant').find((p) => p.code === e.target.value);
        if (plObj?.meta?.default_cost_center) {
          f.cost_center = plObj.meta.default_cost_center;
          renderApp();
        }
      }
    });
  });

  document.querySelectorAll('input[name="need_moc"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      f.need_moc = e.target.value === 'true';
      if (!f.need_moc) f.moc_no = '';
      renderApp();
    });
  });

  document.querySelectorAll('[data-quick-plant]').forEach((btn) => {
    btn.addEventListener('click', () => {
      f.plant = btn.dataset.quickPlant;
      if (btn.dataset.quickCc) f.cost_center = btn.dataset.quickCc;
      showToast(`สลับเป็น ${f.plant} (Cost Center: ${f.cost_center})`, 'info');
      renderApp();
    });
  });

  document.querySelectorAll('[data-item-field]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(inp.dataset.itemIdx);
      const key = inp.dataset.itemField;
      if (!f.items[idx]) return;
      f.items[idx][key] = (key === 'unit_price' || key === 'quantity') ? Number(e.target.value) || 0 : e.target.value;
      const lt = (Number(f.items[idx].unit_price) || 0) * (Number(f.items[idx].quantity) || 0);
      const cell = document.querySelector(`[data-line-total="${idx}"]`);
      if (cell) cell.textContent = formatMoney(lt);
      const grand = f.items.reduce((s, it) => s + (Number(it.unit_price) || 0) * (Number(it.quantity) || 0), 0);
      const grandEl = document.getElementById('form-grand-total');
      if (grandEl) grandEl.textContent = `฿${formatMoney(grand)}`;
    });
  });

  document.getElementById('btn-add-item-row')?.addEventListener('click', () => {
    f.items.push({ item_code: '', description: '', specification: '', part_no: '', unit: 'JOB', unit_price: 0, quantity: 1 });
    renderApp();
  });

  document.querySelectorAll('[data-del-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.delItem);
      if (f.items.length <= 1) {
        showToast('ต้องมีอย่างน้อย 1 รายการ', 'warning');
        return;
      }
      f.items.splice(idx, 1);
      renderApp();
    });
  });

  // ✨ AI Quotation Upload + Auto-Fill
  document.getElementById('ai-quotation-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await handleAIUploadAndParse(file);
  });

  document.getElementById('btn-dismiss-ai-summary')?.addEventListener('click', () => {
    state.aiSummary = null;
    renderApp();
  });

  // 🖼️ Supporting Photos upload, caption, reorder, preview, delete
  document.getElementById('form-photo-input')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    f.photos = f.photos || [];
    for (const file of files) {
      try {
        showToast(`กำลังอัปโหลดภาพประกอบ ${file.name}...`, 'info');
        const uploaded = await uploadPhotoFile(file, f.pr_no || 'draft');
        f.photos.push(uploaded);
        showToast(`เพิ่มภาพประกอบ ${file.name} สำเร็จ`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
    renderApp();
  });

  document.querySelectorAll('[data-photo-caption-idx]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(inp.dataset.photoCaptionIdx);
      if (f.photos?.[idx]) f.photos[idx].caption = e.target.value;
    });
  });

  document.querySelectorAll('[data-move-photo-left]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.movePhotoLeft);
      if (idx > 0 && f.photos?.[idx]) {
        [f.photos[idx - 1], f.photos[idx]] = [f.photos[idx], f.photos[idx - 1]];
        renderApp();
      }
    });
  });

  document.querySelectorAll('[data-move-photo-right]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.movePhotoRight);
      if (f.photos && idx < f.photos.length - 1) {
        [f.photos[idx + 1], f.photos[idx]] = [f.photos[idx], f.photos[idx + 1]];
        renderApp();
      }
    });
  });

  document.querySelectorAll('[data-preview-form-photo]').forEach((img) => {
    img.addEventListener('click', async () => {
      const ph = f.photos?.[Number(img.dataset.previewFormPhoto)];
      if (!ph) return;
      if (ph._previewUrl) {
        state.viewerModal = { title: ph.caption || ph.file_name, url: ph._previewUrl, mimeType: ph.mime_type || 'image/jpeg' };
        renderApp();
      } else {
        await openAttachmentPreview(ph);
      }
    });
  });

  document.querySelectorAll('[data-remove-form-photo]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.removeFormPhoto);
      const ph = f.photos?.[idx];
      if (!ph) return;
      if (ph.id) {
        state.removedSavedAttachments.push(ph);
      } else if (ph.storage_path) {
        await deleteQuotationFile(ph.storage_path);
      }
      f.photos.splice(idx, 1);
      renderApp();
    });
  });

  // Manual quotation file attachments on form
  document.getElementById('form-attach-file')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    for (const file of files) {
      try {
        showToast(`กำลังอัปโหลด ${file.name}...`, 'info');
        const uploaded = await uploadQuotationFile(file, f.pr_no || 'draft');
        f.attachments.push(uploaded);
        showToast(`แนบไฟล์ ${file.name} สำเร็จ`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
    renderApp();
  });

  document.getElementById('btn-form-add-link')?.addEventListener('click', () => {
    const url = prompt('วางลิงก์ใบเสนอราคา / Drawing (เช่น Google Drive, SharePoint):');
    if (!url || !url.trim()) return;
    const name = prompt('ตั้งชื่อเอกสารแนบ:', 'ลิงก์ใบเสนอราคา / BOQ') || 'ลิงก์แนบ';
    f.attachments.push({
      attachment_type: 'link',
      file_name: name.trim(),
      caption: '',
      external_url: url.trim(),
      storage_path: null,
      mime_type: 'text/uri-list',
      file_size: 0
    });
    renderApp();
  });

  document.querySelectorAll('[data-ai-rescan-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const att = f.attachments[Number(btn.dataset.aiRescanIdx)];
      if (att?.storage_path) await runAIParseOnAttachment(att);
    });
  });

  document.querySelectorAll('[data-preview-form-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const att = f.attachments[Number(btn.dataset.previewFormAtt)];
      if (att) await openAttachmentPreview(att);
    });
  });

  document.querySelectorAll('[data-remove-form-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.removeFormAtt);
      const att = f.attachments[idx];
      if (!att) return;
      if (att.id) {
        state.removedSavedAttachments.push(att);
      } else if (att.storage_path) {
        await deleteQuotationFile(att.storage_path);
      }
      f.attachments.splice(idx, 1);
      renderApp();
    });
  });

  document.getElementById('btn-reset-form')?.addEventListener('click', () => {
    state.editingId = null;
    state.isDuplicateMode = false;
    state.aiSummary = null;
    state.removedSavedAttachments = [];
    state.form = createEmptyForm();
    renderApp();
  });

  document.getElementById('btn-save-pr-top')?.addEventListener('click', handleSavePR);
  document.getElementById('btn-save-pr-bottom')?.addEventListener('click', handleSavePR);
}

async function handleAIUploadAndParse(file) {
  state.aiBusy = true;
  renderApp();
  try {
    const uploaded = await uploadQuotationFile(file, state.form.pr_no || 'draft');
    state.form.attachments.push(uploaded);
    await runAIParseOnAttachment(uploaded);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.aiBusy = false;
    renderApp();
  }
}

async function runAIParseOnAttachment(att) {
  state.aiBusy = true;
  renderApp();
  try {
    showToast('✨ AI กำลังอ่านใบเสนอราคา...', 'info');
    const result = await parseQuotationWithAI({
      storagePath: att.storage_path,
      mimeType: att.mime_type,
      fileName: att.file_name
    });
    const d = result.data || {};
    state.aiSummary = d;

    if (Array.isArray(d.items) && d.items.length > 0) {
      state.form.items = d.items.map((it) => ({
        item_code: it.item_code || '',
        description: it.description || '',
        specification: it.specification || '',
        part_no: it.part_no || '',
        unit: it.unit || 'JOB',
        unit_price: Number(it.unit_price) || 0,
        quantity: Number(it.quantity) || 1,
        _aiFilled: true
      }));
    }

    if (d.suggested_objective && !state.form.objective) {
      state.form.objective = d.suggested_objective;
    }

    if (Number(d.delivery_lead_time_days) > 0) {
      state.form.required_date = addDaysISO(state.form.pr_date || todayISO(), Number(d.delivery_lead_time_days));
    }

    const noteParts = [];
    if (d.vendor_name) noteParts.push(`Vendor: ${d.vendor_name}`);
    if (d.quotation_no) noteParts.push(`Quotation No: ${d.quotation_no}`);
    if (d.delivery_lead_time_text) noteParts.push(`ส่งมอบ: ${d.delivery_lead_time_text}`);
    if (d.validity_text) noteParts.push(`ยืนราคา: ${d.validity_text}`);
    if (d.price_note) noteParts.push(`หมายเหตุราคา: ${d.price_note}`);

    if (noteParts.length > 0) {
      const aiNote = noteParts.join(' | ');
      state.form.remarks = state.form.remarks ? `${state.form.remarks}\n${aiNote}` : aiNote;
    }

    showToast(`อ่านใบเสนอราคาสำเร็จ! ดึงได้ ${(d.items || []).length} รายการ กรุณาตรวจเช็กก่อนบันทึก`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.aiBusy = false;
    renderApp();
  }
}

async function handleSavePR() {
  const f = state.form;
  if (!f.pr_no?.trim()) {
    showToast('กรุณาระบุเลขที่ PR', 'warning');
    return;
  }
  const validItems = (f.items || []).filter((it) => (it.description || '').trim() !== '');
  if (validItems.length === 0) {
    showToast('กรุณากรอกรายการสินค้าหรืองานจ้างอย่างน้อย 1 รายการ', 'warning');
    return;
  }

  const estimatedTotal = validItems.reduce(
    (s, it) => s + (Number(it.unit_price) || 0) * (Number(it.quantity) || 0),
    0
  );

  const payload = {
    pr_no: f.pr_no.trim(),
    sap_pr_no: (f.sap_pr_no || '').trim(),
    po_no: (f.po_no || '').trim(),
    pr_date: f.pr_date || todayISO(),
    required_date: f.required_date || null,
    department: f.department || '',
    purch_group: f.purch_group || '',
    category: f.category || '',
    job_no: f.job_no || '',
    plant: f.plant || '',
    area: f.area || '',
    asset_name: f.asset_name || '',
    need_moc: !!f.need_moc,
    moc_no: f.need_moc ? (f.moc_no || '') : '',
    objective: f.objective || '',
    io_no: f.io_no || '',
    gl_account: f.gl_account || '',
    cost_center: f.cost_center || '',
    requester: f.requester || '',
    approver: f.approver || '',
    remarks: f.remarks || '',
    estimated_total: estimatedTotal
  };

  const allFormAttachments = [...(f.attachments || []), ...(f.photos || [])];

  try {
    let savedPrId = state.editingId;

    if (state.editingId) {
      const { error: upErr } = await supabase
        .from('purchase_requests')
        .update(payload)
        .eq('id', state.editingId);
      if (upErr) throw upErr;

      await supabase.from('pr_items').delete().eq('pr_id', state.editingId);
      const { error: itemErr } = await supabase.from('pr_items').insert(
        validItems.map((it, idx) => ({
          pr_id: state.editingId,
          line_no: idx + 1,
          item_code: it.item_code || '',
          description: it.description.trim(),
          specification: it.specification || '',
          part_no: it.part_no || '',
          unit: it.unit || 'JOB',
          unit_price: Number(it.unit_price) || 0,
          quantity: Number(it.quantity) || 1
        }))
      );
      if (itemErr) throw itemErr;

      // Delete removed attachments/photos
      for (const rem of state.removedSavedAttachments) {
        if (rem.id) await supabase.from('pr_attachments').delete().eq('id', rem.id);
        if (rem.storage_path) await deleteQuotationFile(rem.storage_path);
      }

      // Update captions on existing saved photos
      for (const ph of (f.photos || []).filter((p) => p.id)) {
        await supabase
          .from('pr_attachments')
          .update({ caption: ph.caption || '' })
          .eq('id', ph.id);
      }

      // Insert newly added attachments & photos
      const newAtts = allFormAttachments.filter((a) => !a.id);
      if (newAtts.length > 0) {
        const { error: attErr } = await supabase.from('pr_attachments').insert(
          newAtts.map((a) => ({
            pr_id: state.editingId,
            attachment_type: a.attachment_type,
            file_name: a.file_name,
            caption: a.caption || '',
            storage_path: a.storage_path,
            external_url: a.external_url,
            mime_type: a.mime_type,
            file_size: a.file_size || 0,
            uploaded_by: state.user.id
          }))
        );
        if (attErr) throw attErr;
      }

      showToast(`บันทึกการแก้ไข ${payload.pr_no} เรียบร้อยแล้ว`, 'success');
    } else {
      const { data: inserted, error: insErr } = await supabase
        .from('purchase_requests')
        .insert({ ...payload, created_by: state.user.id })
        .select('id')
        .single();
      if (insErr) throw insErr;
      savedPrId = inserted.id;

      const { error: itemErr } = await supabase.from('pr_items').insert(
        validItems.map((it, idx) => ({
          pr_id: savedPrId,
          line_no: idx + 1,
          item_code: it.item_code || '',
          description: it.description.trim(),
          specification: it.specification || '',
          part_no: it.part_no || '',
          unit: it.unit || 'JOB',
          unit_price: Number(it.unit_price) || 0,
          quantity: Number(it.quantity) || 1
        }))
      );
      if (itemErr) throw itemErr;

      if (allFormAttachments.length > 0) {
        const { error: attErr } = await supabase.from('pr_attachments').insert(
          allFormAttachments.map((a) => ({
            pr_id: savedPrId,
            attachment_type: a.attachment_type,
            file_name: a.file_name,
            caption: a.caption || '',
            storage_path: a.storage_path,
            external_url: a.external_url,
            mime_type: a.mime_type,
            file_size: a.file_size || 0,
            uploaded_by: state.user.id
          }))
        );
        if (attErr) throw attErr;
      }

      showToast(`เปิดใบ PR ${payload.pr_no} สำเร็จ!`, 'success');
    }

    state.editingId = null;
    state.isDuplicateMode = false;
    state.aiSummary = null;
    state.removedSavedAttachments = [];
    state.printPrId = savedPrId;
    state.activeTab = 'print';
    await loadAllData();
    state.form = createEmptyForm();
    renderApp();
  } catch (err) {
    console.error(err);
    showToast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error');
  }
}

function startDuplicatePR(prId) {
  const src = state.prs.find((p) => p.id === prId);
  if (!src) return;
  state.editingId = null;
  state.isDuplicateMode = true;
  state.aiSummary = null;
  state.removedSavedAttachments = [];
  state.detailPrId = null;
  state.form = {
    pr_no: generateNextPrNo(state.prs),
    sap_pr_no: '',
    po_no: '',
    pr_date: todayISO(),
    required_date: addDaysISO(todayISO(), 14),
    department: src.department || '',
    purch_group: src.purch_group || '',
    category: src.category || '',
    job_no: '',
    plant: src.plant || '',
    area: src.area || '',
    asset_name: src.asset_name || '',
    need_moc: !!src.need_moc,
    moc_no: '',
    objective: src.objective || '',
    io_no: src.io_no || '',
    gl_account: src.gl_account || '',
    cost_center: src.cost_center || '',
    requester: src.requester || '',
    approver: src.approver || '',
    remarks: src.remarks || '',
    items: (src.pr_items || []).map((it) => ({
      item_code: it.item_code || '',
      description: it.description || '',
      specification: it.specification || '',
      part_no: it.part_no || '',
      unit: it.unit || 'JOB',
      unit_price: Number(it.unit_price) || 0,
      quantity: Number(it.quantity) || 1
    })),
    attachments: [],
    photos: []
  };
  state.activeTab = 'form';
  showToast(`คัดลอกจาก ${src.pr_no} แล้ว — กรุณาตรวจเปลี่ยนโรงงาน/วันที่/Job No.`, 'info');
  renderApp();
}

function startEditPR(prId) {
  const src = state.prs.find((p) => p.id === prId);
  if (!src) return;
  state.editingId = src.id;
  state.isDuplicateMode = false;
  state.aiSummary = null;
  state.removedSavedAttachments = [];
  state.detailPrId = null;
  const photos = getPrPhotos(src).map((a) => ({ ...a }));
  const quotes = getPrQuotations(src).map((a) => ({ ...a }));
  state.form = {
    pr_no: src.pr_no,
    sap_pr_no: src.sap_pr_no || '',
    po_no: src.po_no || '',
    pr_date: src.pr_date || todayISO(),
    required_date: src.required_date || '',
    department: src.department || '',
    purch_group: src.purch_group || '',
    category: src.category || '',
    job_no: src.job_no || '',
    plant: src.plant || '',
    area: src.area || '',
    asset_name: src.asset_name || '',
    need_moc: !!src.need_moc,
    moc_no: src.moc_no || '',
    objective: src.objective || '',
    io_no: src.io_no || '',
    gl_account: src.gl_account || '',
    cost_center: src.cost_center || '',
    requester: src.requester || '',
    approver: src.approver || '',
    remarks: src.remarks || '',
    items: (src.pr_items || []).length
      ? src.pr_items.map((it) => ({
          item_code: it.item_code || '',
          description: it.description || '',
          specification: it.specification || '',
          part_no: it.part_no || '',
          unit: it.unit || 'JOB',
          unit_price: Number(it.unit_price) || 0,
          quantity: Number(it.quantity) || 1
        }))
      : [{ item_code: '', description: '', specification: '', part_no: '', unit: 'JOB', unit_price: 0, quantity: 1 }],
    attachments: quotes,
    photos
  };
  state.activeTab = 'form';
  renderApp();
  if (photos.length > 0) ensurePhotoUrlsLoaded(photos);
}

async function handleApprovePR(prId) {
  const pr = state.prs.find((p) => p.id === prId);
  if (!pr) return;
  const approverRec = getCurrentUserApprover();
  if (!approverRec) {
    showToast('บัญชีของคุณไม่มีสิทธิ์อนุมัติใบ PR (กรุณาตรวจสอบอีเมลในหน้าตั้งค่า)', 'error');
    return;
  }
  if (!confirm(`ยืนยันการอนุมัติใบ PR ${pr.pr_no}\nโดยอีเมล: ${state.user.email} ?`)) return;
  try {
    const { error } = await supabase
      .from('purchase_requests')
      .update({
        approval_status: 'approved',
        approved_by_email: (state.user.email || '').trim().toLowerCase(),
        approved_by_name: approverRec.label || state.user.email,
        approved_at: new Date().toISOString()
      })
      .eq('id', prId);
    if (error) throw error;
    showToast(`อนุมัติใบ PR ${pr.pr_no} เรียบร้อยแล้ว (${state.user.email})`, 'success');
    await loadAllData();
  } catch (err) {
    showToast(`อนุมัติไม่สำเร็จ: ${err.message}`, 'error');
  }
}

async function handleUnapprovePR(prId) {
  const pr = state.prs.find((p) => p.id === prId);
  if (!pr) return;
  if (!isCurrentUserApprover()) {
    showToast('บัญชีของคุณไม่มีสิทธิ์ยกเลิกการอนุมัติ', 'error');
    return;
  }
  if (!confirm(`ยืนยันยกเลิกการอนุมัติใบ PR ${pr.pr_no} กลับเป็นสถานะ "รออนุมัติ"?`)) return;
  try {
    const { error } = await supabase
      .from('purchase_requests')
      .update({
        approval_status: 'pending',
        approved_by_email: null,
        approved_by_name: null,
        approved_at: null
      })
      .eq('id', prId);
    if (error) throw error;
    showToast(`ยกเลิกอนุมัติใบ PR ${pr.pr_no} เรียบร้อยแล้ว`, 'info');
    await loadAllData();
  } catch (err) {
    showToast(`ยกเลิกอนุมัติไม่สำเร็จ: ${err.message}`, 'error');
  }
}

async function handleDeletePR(prId) {
  const pr = state.prs.find((p) => p.id === prId);
  if (!pr) return;
  if (!confirm(`ยืนยันการลบใบ PR ${pr.pr_no} ถาวร? (ไฟล์แนบและภาพประกอบทั้งหมดในใบนี้จะถูกลบด้วย)`)) return;
  try {
    for (const att of pr.pr_attachments || []) {
      if (att.storage_path) await deleteQuotationFile(att.storage_path);
    }
    const { error } = await supabase.from('purchase_requests').delete().eq('id', prId);
    if (error) throw error;
    state.detailPrId = null;
    if (state.printPrId === prId) state.printPrId = null;
    showToast(`ลบใบ PR ${pr.pr_no} เรียบร้อยแล้ว`, 'success');
    await loadAllData();
  } catch (err) {
    showToast(`ลบไม่สำเร็จ: ${err.message}`, 'error');
  }
}

async function openAttachmentPreview(att) {
  if (att.attachment_type === 'link' && att.external_url) {
    window.open(att.external_url, '_blank', 'noopener,noreferrer');
    return;
  }
  if (!att.storage_path) return;
  try {
    const cached = state.signedUrlCache[att.storage_path];
    const signedUrl = cached || await getSignedQuotationUrl(att.storage_path);
    state.signedUrlCache[att.storage_path] = signedUrl;
    state.viewerModal = {
      title: att.caption || att.file_name,
      url: signedUrl,
      mimeType: att.mime_type || ''
    };
    renderApp();
  } catch (err) {
    showToast(`เปิดไฟล์ไม่สำเร็จ: ${err.message}`, 'error');
  }
}

function bindModalEvents() {
  // Detail modal
  document.getElementById('btn-close-detail')?.addEventListener('click', () => {
    state.detailPrId = null;
    renderApp();
  });

  // Upload supporting photos inside Detail Modal
  document.getElementById('detail-attach-photo')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    const pr = state.prs.find((p) => p.id === state.detailPrId);
    if (!files.length || !pr) return;
    for (const file of files) {
      try {
        showToast(`กำลังอัปโหลดภาพประกอบ ${file.name}...`, 'info');
        const uploaded = await uploadPhotoFile(file, pr.pr_no);
        const { _previewUrl, ...dbRow } = uploaded;
        const { error } = await supabase.from('pr_attachments').insert({
          pr_id: pr.id,
          ...dbRow,
          uploaded_by: state.user.id
        });
        if (error) throw error;
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
    showToast('เพิ่มภาพประกอบเรียบร้อยแล้ว', 'success');
    await loadAllData();
  });

  document.getElementById('detail-attach-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    const pr = state.prs.find((p) => p.id === state.detailPrId);
    if (!file || !pr) return;
    try {
      showToast(`กำลังอัปโหลด ${file.name}...`, 'info');
      const uploaded = await uploadQuotationFile(file, pr.pr_no);
      const { error } = await supabase.from('pr_attachments').insert({
        pr_id: pr.id,
        ...uploaded,
        uploaded_by: state.user.id
      });
      if (error) throw error;
      showToast('แนบใบเสนอราคาสำเร็จ', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-detail-add-link')?.addEventListener('click', async () => {
    const pr = state.prs.find((p) => p.id === state.detailPrId);
    if (!pr) return;
    const url = prompt('วางลิงก์ใบเสนอราคา / Google Drive:');
    if (!url || !url.trim()) return;
    const name = prompt('ชื่อเอกสาร:', 'ลิงก์ใบเสนอราคา') || 'ลิงก์แนบ';
    const { error } = await supabase.from('pr_attachments').insert({
      pr_id: pr.id,
      attachment_type: 'link',
      file_name: name.trim(),
      external_url: url.trim(),
      uploaded_by: state.user.id
    });
    if (error) showToast(error.message, 'error');
    else {
      showToast('แนบลิงก์เรียบร้อยแล้ว', 'success');
      await loadAllData();
    }
  });

  document.querySelectorAll('[data-view-saved-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pr = state.prs.find((p) => p.id === state.detailPrId);
      const att = pr?.pr_attachments?.find((a) => a.id === btn.dataset.viewSavedAtt);
      if (att) await openAttachmentPreview(att);
    });
  });

  document.querySelectorAll('[data-delete-saved-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('ยืนยันลบไฟล์แนบ/รูปภาพนี้?')) return;
      const pr = state.prs.find((p) => p.id === state.detailPrId);
      const att = pr?.pr_attachments?.find((a) => a.id === btn.dataset.deleteSavedAtt);
      if (!att) return;
      if (att.storage_path) await deleteQuotationFile(att.storage_path);
      await supabase.from('pr_attachments').delete().eq('id', att.id);
      showToast('ลบรายการแล้ว', 'success');
      await loadAllData();
    });
  });

  // Close job modal
  const closeCancel = () => { state.closePrId = null; renderApp(); };
  document.getElementById('btn-cancel-close')?.addEventListener('click', closeCancel);
  document.getElementById('btn-cancel-close-2')?.addEventListener('click', closeCancel);

  document.getElementById('close-actual-cost')?.addEventListener('input', (e) => {
    const pr = state.prs.find((p) => p.id === state.closePrId);
    if (!pr) return;
    const diff = (Number(e.target.value) || 0) - (Number(pr.estimated_total) || 0);
    const prev = document.getElementById('close-variance-preview');
    if (prev) {
      prev.className = `text-xs mt-1.5 font-semibold ${diff > 0 ? 'text-rose-600' : 'text-emerald-600'}`;
      prev.textContent = `ส่วนต่างจากราคาตั้งต้น: ${diff > 0 ? '+' : ''}฿${formatMoney(diff)}`;
    }
  });

  document.getElementById('close-job-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prId = state.closePrId;
    const sapPrNo = (document.getElementById('close-sap-pr-no')?.value || '').trim();
    const poNo = (document.getElementById('close-po-no')?.value || '').trim();
    const actualDate = document.getElementById('close-actual-date').value;
    const actualCost = Number(document.getElementById('close-actual-cost').value) || 0;
    const closeNote = document.getElementById('close-note').value.trim();

    const { error } = await supabase
      .from('purchase_requests')
      .update({
        status: 'closed',
        sap_pr_no: sapPrNo,
        po_no: poNo,
        actual_receive_date: actualDate,
        actual_cost: actualCost,
        close_note: closeNote
      })
      .eq('id', prId);

    if (error) {
      showToast(`ปิดงานไม่สำเร็จ: ${error.message}`, 'error');
      return;
    }
    state.closePrId = null;
    showToast('บันทึกปิดงานและราคาจ่ายจริงเรียบร้อยแล้ว', 'success');
    await loadAllData();
  });

  document.getElementById('btn-reopen-pr')?.addEventListener('click', async () => {
    const prId = state.closePrId;
    const { error } = await supabase
      .from('purchase_requests')
      .update({ status: 'open', actual_receive_date: null })
      .eq('id', prId);
    if (error) showToast(error.message, 'error');
    else {
      state.closePrId = null;
      showToast('เปลี่ยนสถานะกลับเป็นรอรับของแล้ว (ยังคงเลข PO และราคาท้ายสุดไว้)', 'info');
      await loadAllData();
    }
  });

  // Viewer modal
  document.getElementById('btn-close-viewer')?.addEventListener('click', () => {
    state.viewerModal = null;
    renderApp();
  });
}

function bindSettingsEvents() {
  document.querySelectorAll('[data-settings-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settingsType = btn.dataset.settingsType;
      renderApp();
    });
  });

  document.getElementById('btn-fill-my-email')?.addEventListener('click', () => {
    const codeInp = document.getElementById('md-code');
    if (codeInp && state.user?.email) {
      codeInp.value = state.user.email.trim().toLowerCase();
      document.getElementById('md-label')?.focus();
    }
  });

  document.getElementById('settings-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    let code = document.getElementById('md-code').value.trim();
    if (state.settingsType === 'approver_email') {
      code = code.toLowerCase();
      if (!code.includes('@')) {
        showToast('กรุณากรอกรูปแบบอีเมลให้ถูกต้อง (เช่น manager@company.com)', 'warning');
        return;
      }
    }
    const label = document.getElementById('md-label').value.trim() || code;
    const defaultCc = document.getElementById('md-default-cc')?.value.trim() || '';
    const meta = state.settingsType === 'plant' && defaultCc ? { default_cost_center: defaultCc } : {};

    const { error } = await supabase.from('master_data').insert({
      data_type: state.settingsType,
      code,
      label,
      meta,
      is_active: true
    });
    if (error) {
      showToast(`เพิ่มไม่สำเร็จ: ${error.message}`, 'error');
      return;
    }
    showToast(`เพิ่ม "${label}" เรียบร้อยแล้ว`, 'success');
    await loadAllData();
  });

  document.querySelectorAll('[data-toggle-md]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.toggleMd;
      const currentlyActive = btn.dataset.active === 'true';
      const { error } = await supabase
        .from('master_data')
        .update({ is_active: !currentlyActive })
        .eq('id', id);
      if (error) showToast(error.message, 'error');
      else {
        showToast(currentlyActive ? 'ปิดการใช้งานแล้ว (ใบ PR เก่ายังคงแสดงผลได้)' : 'เปิดใช้งานอีกครั้งแล้ว', 'success');
        await loadAllData();
      }
    });
  });

  document.querySelectorAll('[data-del-md]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('ยืนยันลบถาวร? (หากเคยใช้ใน PR เก่า แนะนำให้กดปิดใช้งานแทน)')) return;
      const { error } = await supabase.from('master_data').delete().eq('id', btn.dataset.delMd);
      if (error) showToast(error.message, 'error');
      else {
        showToast('ลบรายการแล้ว', 'success');
        await loadAllData();
      }
    });
  });

  document.getElementById('btn-backup-json')?.addEventListener('click', () => {
    const backup = {
      exported_at: new Date().toISOString(),
      master_data: state.masterData,
      purchase_requests: state.prs
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `QCON_PR_Backup_${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('ดาวน์โหลดไฟล์ Backup เรียบร้อยแล้ว', 'success');
  });
}

// ============================================================================
// Bootstrap
// ============================================================================
async function init() {
  if (!isSupabaseConfigured) {
    renderApp();
    return;
  }

  const { data } = await supabase.auth.getSession();
  state.user = data?.session?.user || null;

  supabase.auth.onAuthStateChange((_event, session) => {
    const newUser = session?.user || null;
    if (newUser?.id !== state.user?.id) {
      state.user = newUser;
      if (state.user) loadAllData();
      else renderApp();
    }
  });

  if (state.user) {
    await loadAllData();
  } else {
    renderApp();
  }
}

init();
