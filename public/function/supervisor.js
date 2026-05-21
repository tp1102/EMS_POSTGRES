function loadScriptOnce(src, id) {
  return new Promise((resolve, reject) => {
    if (document.getElementById(id)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.id = id;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Không thể tải ' + src));
    document.body.appendChild(s);
  });
}

// ===============================================================
// 📌 HELPER: CALL API
// ===============================================================
async function api(path, options = {}) {
  const res = await fetch(path, options);
  if (!res.ok) {
    let err;
    try {
      err = await res.json();
    } catch (e) {
      err = { error: res.statusText || 'Lỗi không xác định' };
    }
    throw err;
  }
  return res.json();
}

// ===============================================================
// 📌 CONVERT DATE (Excel serial / yyyy-mm-dd / dd/mm/yyyy)
// → hiển thị chuẩn dd/mm/yyyy
// ===============================================================
function formatDateDisplay(d) {
  if (!d) return "";

  // Nếu là số serial Excel
  if (!isNaN(d)) {
    const excelStart = new Date(1899, 11, 30);
    const dt = new Date(excelStart.getTime() + d * 86400000);
    const dd = String(dt.getDate()).padStart(2, "0");
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const yyyy = dt.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  let s = String(d).trim();

  // yyyy-mm-dd → dd/mm/yyyy
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [yyyy, mm, dd] = s.split("-");
    return `${dd}/${mm}/${yyyy}`;
  }

  // dd-mm-yyyy → dd/mm/yyyy
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("-");
    return `${dd}/${mm}/${yyyy}`;
  }

  // dd/mm/yyyy → giữ nguyên
  return s;
}

function formatLocalYMD(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) return "";
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

// ===============================================================
// 📌 SCHEDULE GRID (ngày ngang, tên dọc) + chế độ thao tác
// ===============================================================
let __scheduleMeta = null;
let __empNameById = new Map();
// Map: shiftName (tên đầy đủ) -> shiftCode (mã ca)
let __shiftCodeByName = new Map();
let __scheduleMode = "view"; // view | edit | delete
let __scheduleSelected = new Set(); // Set<"emp|date|shiftId">
let __scheduleLastItems = [];
let __scheduleClickBound = false;

function normalizeDateKey(d) {
  if (!d) return "";

  // Excel serial
  if (!isNaN(d)) {
    const excelStart = new Date(1899, 11, 30);
    const dt = new Date(excelStart.getTime() + Number(d) * 86400000);
    return formatLocalYMD(dt);
  }

  const s = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // dd/mm/yyyy
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("/");
    return `${yyyy}-${mm}-${dd}`;
  }

  // dd-mm-yyyy
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("-");
    return `${yyyy}-${mm}-${dd}`;
  }

  return s;
}

function dateRangeISO(fromISO, toISO) {
  const out = [];
  const start = new Date(fromISO + "T00:00:00");
  const end = new Date(toISO + "T00:00:00");
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return out;

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    out.push(formatLocalYMD(d));
  }

  return out;
}

function getEmpName(empId) {
  const id = String(empId || "");
  return __empNameById.get(id) || id;
}

function setScheduleMode(mode) {
  __scheduleMode = mode;
  __scheduleSelected.clear();
  updateScheduleModeUI();
  renderSchedulePivot(__scheduleLastItems);
}

function updateScheduleModeUI() {
  const hint = document.getElementById("scheduleModeHint");
  const btnView = document.getElementById("btnScheduleViewMode");
  const btnEdit = document.getElementById("btnScheduleEditMode");
  const btnDel = document.getElementById("btnScheduleDeleteMode");
  const btnConfirm = document.getElementById("btnScheduleDeleteConfirm");
  const btnCancel = document.getElementById("btnScheduleDeleteCancel");

  if (btnView) btnView.style.fontWeight = __scheduleMode === "view" ? "700" : "500";
  if (btnEdit) btnEdit.style.fontWeight = __scheduleMode === "edit" ? "700" : "500";
  if (btnDel) btnDel.style.fontWeight = __scheduleMode === "delete" ? "700" : "500";

  if (btnConfirm) {
    btnConfirm.style.display = __scheduleMode === "delete" ? "inline-flex" : "none";
    btnConfirm.textContent = `Xác nhận xoá (${__scheduleSelected.size})`;
  }
  if (btnCancel) btnCancel.style.display = __scheduleMode === "delete" ? "inline-flex" : "none";

  if (hint) {
    hint.textContent =
      __scheduleMode === "edit"
        ? ""
        : __scheduleMode === "delete"
          ? ""
          : "";
  }
}

async function confirmDeleteSelected() {
  if (!__scheduleSelected.size) {
    alert("Chưa chọn ca nào để xoá");
    return;
  }
  if (!confirm(`Xoá ${__scheduleSelected.size} ca đã chọn?`)) return;

  const ids = [...__scheduleSelected];
  try {
    for (const id of ids) {
      await api(`/api/supervisor/schedule/delete/${id}`, { method: "DELETE" });
    }
    setScheduleMode("view");
    loadSchedule();
  } catch (e) {
    alert(e.error || "Lỗi xoá lịch!");
  }
}

function setupScheduleModeButtons() {
  const btnView = document.getElementById("btnScheduleViewMode");
  const btnEdit = document.getElementById("btnScheduleEditMode");
  const btnDel = document.getElementById("btnScheduleDeleteMode");
  const btnConfirm = document.getElementById("btnScheduleDeleteConfirm");
  const btnCancel = document.getElementById("btnScheduleDeleteCancel");

  if (btnView) btnView.onclick = () => setScheduleMode("view");
  if (btnEdit) btnEdit.onclick = () => setScheduleMode("edit");
  if (btnDel) btnDel.onclick = () => setScheduleMode("delete");
  if (btnConfirm) btnConfirm.onclick = () => confirmDeleteSelected();
  if (btnCancel) btnCancel.onclick = () => setScheduleMode("view");

  updateScheduleModeUI();

  const table = document.getElementById("tableSchedule");
  if (table && !__scheduleClickBound) {
    __scheduleClickBound = true;
    table.addEventListener("click", (e) => {
      const pill = e.target.closest(".shift-pill");
      if (!pill) return;

      const id = pill.dataset.id;
      if (!id) return;

      if (__scheduleMode === "delete") {
        if (__scheduleSelected.has(id)) {
          __scheduleSelected.delete(id);
          pill.classList.remove("is-selected");
        } else {
          __scheduleSelected.add(id);
          pill.classList.add("is-selected");
        }
        updateScheduleModeUI();
        return;
      }

      if (__scheduleMode === "edit") {
        editSchedule(
          pill.dataset.emp,
          pill.dataset.date,
          pill.dataset.shiftid,
          pill.dataset.shiftname,
          pill.dataset.start,
          pill.dataset.end,
          pill.dataset.line
        );
      }
    });
  }
}

// =======================
// ROUTE (Supervisor Handover Tabs)
// =======================
const SUP_TAB_SLUG = {
  hist: "hist",
  adjust: "adjust",
  schedule: "schedule",
  tasks: "tasks",
  improve: "improve",
  pmreport: "pmreport",
};

function supDetectBasePath() {
  const p = location.pathname || "";
  if (p.startsWith("/menu/handover")) return "/menu/handover";
  if (p.startsWith("/handover")) return "/handover";
  if (p.startsWith("/supervisor")) return "/supervisor";
  return "/menu/handover";
}

function supSlugFromPath() {
  const base = supDetectBasePath();
  const p = (location.pathname || "").replace(/\/+$/, "");
  const rest = p.startsWith(base) ? p.slice(base.length) : "";
  const parts = rest.split("/").filter(Boolean);
  const slug = parts[0] || "hist";
  return SUP_TAB_SLUG[slug] ? slug : "hist";
}

function supSetTab(slug, { push = true } = {}) {
  const id = SUP_TAB_SLUG[slug] ? slug : "hist";

  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  const btn = document.querySelector(`.tab-btn[data-tab="${id}"]`);
  if (btn) btn.classList.add('active');

  document.querySelectorAll("#hist, #adjust, #schedule, #tasks, #improve, #pmreport")
    .forEach(el => (el.style.display = "none"));

  const box = document.getElementById(id);
  if (box) box.style.display = 'block';

  if (id === "tasks") {
    loadTaskHistory();
  } else if (id === "improve") {
    loadImproveSup();
  } else if (id === "pmreport") {
    // ✅ tránh crash nếu file PM report chưa load kịp
    const init = window.initPmReportSup || initPmReportSup;
    const load = window.pmReportSupLoad || pmReportSupLoad;
    if (typeof init === "function") init();
    if (typeof load === "function") load();
  }

  if (push) {
    const base = supDetectBasePath();
    history.pushState({ screen: "handover", sub: id }, "", `${base}/${id}`);
  }
}

// expose for Menu router
window.__handoverNavigate = (slug, opts = {}) => supSetTab(slug || "hist", { push: !!opts.push });
// ===============================================================
// 📌 CHUYỂN TAB (event delegation - works even if HTML is injected later)
// ===============================================================
(function supBindTabsOnce() {
  if (window.__SUP_TAB_BOUND__) return;
  window.__SUP_TAB_BOUND__ = true;

  // Click delegation: tab buttons can appear later and still work
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    const slug = btn.dataset?.tab || "hist";
    supSetTab(slug, { push: true });
  });

  // Initial tab (defer 1 tick so all `var` assignments & functions are ready)
  setTimeout(() => {
    supSetTab(supSlugFromPath(), { push: false });
  }, 0);

  // back/forward
  window.addEventListener("popstate", () => {
    supSetTab(supSlugFromPath(), { push: false });
  });
})();

// ===============================================================
// 🚀 IMPROVEMENTS (Supervisor): Đề xuất cải tiến
// ===============================================================
let __IMPROVE_ALL = [];
let __IMPROVE_BOUND = false;
let __IMPROVE_CUR_ID = null;
let __IMPROVE_CUR_STATUS = null;
let __IMPROVE_WEEK_START = null; // Monday 00:00 (ISO week)

/** helpers for week nav (ISO Monday->Sunday) */
function _impPad2(n) { return String(n).padStart(2, '0'); }

function _impParseCreatedAt(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  // backend format: 'YYYY-MM-DD HH:mm:ss' (or 'YYYY-MM-DD')
  const iso = t.includes(' ') ? t.replace(' ', 'T') : (t.length === 10 ? (t + 'T00:00:00') : t);
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function _impStartOfISOWeek(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = x.getDay(); // 0 Sun .. 6 Sat
  const diff = (day === 0 ? -6 : 1) - day; // shift to Monday
  x.setDate(x.getDate() + diff);
  x.setHours(0, 0, 0, 0);
  return x;
}

function _impISOWeekInfo(date) {
  // ISO week number + ISO week-year
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Thursday of current week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return { week: weekNo, year: d.getUTCFullYear() };
}

function _impFmtDDMMYYYY(d) {
  return `${_impPad2(d.getDate())}/${_impPad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function _impWeekInputValue(weekStart) {
  const { week, year } = _impISOWeekInfo(weekStart);
  return `${year}-W${_impPad2(week)}`;
}

function _impWeekStartFromInput(val) {
  // val: YYYY-Www
  const m = String(val || '').match(/^(\d{4})-W(\d{2})$/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const week = parseInt(m[2], 10);

  // ISO week 1 contains Jan 4
  const jan4 = new Date(year, 0, 4);
  const week1Mon = _impStartOfISOWeek(jan4);
  const out = new Date(week1Mon);
  out.setDate(out.getDate() + (week - 1) * 7);
  out.setHours(0, 0, 0, 0);
  return out;
}

// Try multiple ids so HTML có thể dùng *_Sup hoặc không suffix
function _impGetEl(...ids) {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) return el;
  }
  return null;
}

function improveSupUpdateWeekUI() {
  const ws = __IMPROVE_WEEK_START;
  if (!ws) return;

  const { week, year } = _impISOWeekInfo(ws);
  const we = new Date(ws); we.setDate(we.getDate() + 6);

  const titleEl = _impGetEl('improveWeekTitleSup', 'improveWeekTitle');
  const rangeEl = _impGetEl('improveWeekRangeSup', 'improveWeekRange');
  const inputEl = _impGetEl('improveWeekInputSup', 'improveWeekInput');

  if (titleEl) titleEl.textContent = `Tuần ${week}. ${year}`;
  if (rangeEl) rangeEl.textContent = `${_impFmtDDMMYYYY(ws)} - ${_impFmtDDMMYYYY(we)}`;
  if (inputEl) inputEl.value = _impWeekInputValue(ws);
}

function improveSupShiftWeek(delta) {
  const ws = __IMPROVE_WEEK_START || _impStartOfISOWeek(new Date());
  const d = new Date(ws);
  d.setDate(d.getDate() + delta * 7);
  __IMPROVE_WEEK_START = _impStartOfISOWeek(d);
  improveSupUpdateWeekUI();
  improveApplyFilters();
}

function improveSupBindWeekNav() {
  const nav = _impGetEl('improveWeekNavSup', 'improveWeekNav');
  if (!nav || nav.__bound) return;
  nav.__bound = true;

  if (!__IMPROVE_WEEK_START) __IMPROVE_WEEK_START = _impStartOfISOWeek(new Date());

  const btnPrev = _impGetEl('improveWeekPrevSup', 'improveWeekPrev');
  const btnNext = _impGetEl('improveWeekNextSup', 'improveWeekNext');
  const pill = _impGetEl('improveWeekPillSup', 'improveWeekPill');
  const input = _impGetEl('improveWeekInputSup', 'improveWeekInput');

  if (btnPrev) btnPrev.onclick = () => improveSupShiftWeek(-1);
  if (btnNext) btnNext.onclick = () => improveSupShiftWeek(1);

  if (pill && input) {
    pill.addEventListener('click', () => {
      if (typeof input.showPicker === 'function') input.showPicker();
      else input.click();
    });
  }

  if (input) {
    input.addEventListener('change', () => {
      const ws = _impWeekStartFromInput(input.value);
      if (!ws) return;
      __IMPROVE_WEEK_START = ws;
      improveSupUpdateWeekUI();
      improveApplyFilters();
    });
  }

  improveSupUpdateWeekUI();
}

function improveNormStatus(st) {
  const k = String(st || "").toLowerCase().trim();
  if (k === "confirmed" || k === "confirm") return "confirmed";
  if (k === "approved" || k === "ok") return "approved";
  if (k === "rejected") return "rejected";
  if (k === "neededit" || k === "need_edit" || k === "edit") return "neededit";
  return "pending";
}

function improveStatusLabel(st) {
  const k = improveNormStatus(st);
  if (k === "confirmed") return "Đã xác nhận";
  if (k === "approved") return "Đã duyệt";
  if (k === "rejected") return "Từ chối";
  if (k === "neededit") return "Yêu cầu chỉnh sửa";
  return "Chờ duyệt";
}

function improveStatusBadge(st) {
  const k = improveNormStatus(st);
  let bg = "#fef3c7", fg = "#92400e", bd = "#fcd34d"; // pending

  if (k === "confirmed") { bg = "#dbeafe"; fg = "#1d4ed8"; bd = "#93c5fd"; }
  if (k === "approved") { bg = "#dcfce7"; fg = "#166534"; bd = "#86efac"; }
  if (k === "rejected") { bg = "#fee2e2"; fg = "#991b1b"; bd = "#fecaca"; }
  if (k === "neededit") { bg = "#e0f2fe"; fg = "#075985"; bd = "#7dd3fc"; }

  return `<span style="display:inline-flex; padding:2px 8px; border-radius:999px; font-weight:700; font-size:12px; border:1px solid ${bd}; background:${bg}; color:${fg};">${escapeHtml(improveStatusLabel(k))}</span>`;
}

function improveReviewBtnLabel(st) {
  return improveNormStatus(st) === "confirmed" ? "Duyệt" : "Xác nhận";
}

function improvePrimaryAction(st) {
  return improveNormStatus(st) === "confirmed" ? "approved" : "confirmed";
}

function improvePrimaryButtonText(st) {
  return improveNormStatus(st) === "confirmed" ? "Duyệt đề xuất" : "Xác nhận cải tiến";
}

function improveCanEditSup(st) {
  const k = improveNormStatus(st);
  return k === "pending" || k === "confirmed" || k === "neededit";
}

function improveIsApprover() {
  const role = String(window.__ME?.user?.role || "").toLowerCase();
  return role === "admin" || role === "superadmin";
}

// ✅ Preview excel (y hệt template) — dùng API /api/supervisor/improvements/model/:id
async function openImproveEditSup(id) {
  try {
    const j = await api(`/api/supervisor/improvements/edit-data/${encodeURIComponent(id)}`);
    if (!j || !j.ok || !j.item) {
      alert(j?.error || "Không tải được dữ liệu để sửa.");
      return;
    }

    if (!window.__IMPROVE_EXCEL_SUP || typeof window.__IMPROVE_EXCEL_SUP.openEdit !== "function") {
      alert("Form sửa chưa sẵn sàng.");
      return;
    }

    window.__IMPROVE_EXCEL_SUP.openEdit(j.item);
  } catch (e) {
    console.error(e);
    alert(e?.error || e?.message || "Lỗi tải dữ liệu chỉnh sửa");
  }
}

async function openImproveEditSup(id) {
  try {
    const j = await api(`/api/supervisor/improvements/edit-data/${encodeURIComponent(id)}`);
    if (!j || !j.ok || !j.item) {
      alert(j?.error || "Không tải được dữ liệu để sửa.");
      return;
    }

    if (!window.__IMPROVE_EXCEL_SUP || typeof window.__IMPROVE_EXCEL_SUP.openEdit !== "function") {
      alert("Form sửa chưa sẵn sàng.");
      return;
    }

    window.__IMPROVE_EXCEL_SUP.openEdit(j.item);
  } catch (e) {
    console.error(e);
    alert(e?.error || e?.message || "Lỗi tải dữ liệu chỉnh sửa");
  }
}

async function loadImproveSup() {
  try {
    improveBindOnce();

    const tbody = document.querySelector('#improveSupTable tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#64748b; padding:10px;">Đang tải...</td></tr>`;

    const res = await api('/api/supervisor/improvements');
    __IMPROVE_ALL = Array.isArray(res?.items) ? res.items : [];

    // Fill line filter (từ schedule meta nếu có)
    try {
      if (__scheduleMeta?.lines) {
        const sel = document.getElementById('improveLineFilter');
        if (sel && !sel.__filled) {
          sel.__filled = true;
          sel.innerHTML = `<option value="">Tất cả</option>` + __scheduleMeta.lines.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
        }
      }
    } catch { }

    improveApplyFilters();
  } catch (e) {
    console.error(e);
    const tbody = document.querySelector('#improveSupTable tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#ef4444; padding:10px;">Không tải được danh sách.</td></tr>`;
  }
}

function improveApplyFilters() {
  const st = String(document.getElementById('improveStatusFilter')?.value || '').trim();
  const line = String(document.getElementById('improveLineFilter')?.value || '').trim();
  const kw = normalizeStr(document.getElementById('improveKeyword')?.value || '');

  let items = Array.isArray(__IMPROVE_ALL) ? __IMPROVE_ALL.slice() : [];

  // update week pill UI
  improveSupUpdateWeekUI();
  // week filter (ISO Monday->Sunday)
  const ws = __IMPROVE_WEEK_START;
  if (ws) {
    const we = new Date(ws); we.setDate(we.getDate() + 7); // exclusive
    items = items.filter(x => {
      const d = _impParseCreatedAt(x?.createdAt);
      if (!d) return false;
      return d >= ws && d < we;
    });
  }

  if (st) {
    items = items.filter(x => improveNormStatus(x.status) === improveNormStatus(st));
  }
  if (line) {
    items = items.filter(x => String(x.line || '') === String(line));
  }
  if (kw) {
    items = items.filter(x => {
      const hay = normalizeStr([x.tenDeXuat, x.code, x.khuVuc, x.may, x.vanDe, x.yTuong, x.employeeName, x.employeeId].join(' ')); return hay.includes(kw);
    });
  }

  improveRenderTable(items);
}

function improveRenderTable(items) {
  const tbody = document.querySelector('#improveSupTable tbody');
  if (!tbody) return;

  if (!items || !items.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:#64748b; padding:10px;">Không có dữ liệu.</td></tr>`;
    return;
  }

  const canApprove = improveIsApprover();

  tbody.innerHTML = '';
  items.forEach(it => {
    const tr = document.createElement('tr');
    const id = String(it.id || '');
    const fileUrl = id ? `/api/supervisor/improvements/file/${encodeURIComponent(id)}` : '#';
    const emp = String(it.employeeName || it.employeeId || '').trim();
    const displayName = it.tenDeXuat || it.name || it.title || it.code || "";

    const normStatus = improveNormStatus(it.status);
    const canReviewThisRow = canApprove && id && (normStatus === "pending" || normStatus === "confirmed");
    const canEditThisRow = id && improveCanEditSup(it.status);

    tr.innerHTML = `
      <td>${escapeHtml(displayName)}</td>
      <td>${escapeHtml(it.createdAt || '')}</td>
      <td>${escapeHtml(emp)}</td>
      <td>${escapeHtml(it.khuVuc || '')}</td>
      <td>${escapeHtml(it.line || '')}</td>
      <td>${escapeHtml(it.may || '')}</td>
      <td>${improveStatusBadge(it.status)}</td>
      <td style="text-align:center; white-space:nowrap;">
        ${id ? `<button type="button" class="btn-secondary" style="padding:6px 10px;" data-act="preview">Xem</button>` : ''}
        ${id ? `<a class="btn-secondary" style="text-decoration:none; padding:6px 10px; margin-left:6px;" href="${fileUrl}" target="_blank">Tải file</a>` : ''}
        ${canEditThisRow ? `<button type="button" class="btn-secondary" style="padding:6px 10px; margin-left:6px;" data-act="edit">Sửa</button>` : ''}
        ${String(window.__ME?.user?.role || "").toLowerCase() === "admin" ? `<button type="button" class="btn-danger" style="padding:6px 10px; margin-left:6px; " data-act="delete">Xóa</button>` : ''}
        ${canReviewThisRow ? `<button type="button" class="btn-primary" style="padding:6px 10px; margin-left:6px;background: cornflowerblue;" data-act="review">${escapeHtml(improveReviewBtnLabel(it.status))}</button>` : ''}
      </td>
    `;

    tr.querySelector('button[data-act="preview"]')?.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      openImprovePreviewSup(it);
    });

    tr.querySelector('button[data-act="edit"]')?.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      openImproveEditSup(id);
    });

    tr.querySelector('button[data-act="delete"]')?.addEventListener('click', async (ev) => {
      ev?.stopPropagation?.();
      if (!id) return;

      const ok = confirm(`Xóa đề xuất cải tiến "${displayName}"?`);
      if (!ok) return;

      try {
        const r = await fetch(`/api/supervisor/improvements/${encodeURIComponent(id)}`, {
          method: "DELETE",
          credentials: "include",
        });

        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j?.ok) {
          alert(j?.error || "Xóa thất bại");
          return;
        }

        // Xóa ngay dòng hiện tại khỏi bảng, không reload cả trang
        tr.remove();

        // Nếu có ô "không có dữ liệu" thì xử lý lại khi bảng rỗng
        const tbody = tr.parentElement;
        if (tbody && !tbody.querySelector('tr')) {
          const empty = document.createElement('tr');
          empty.innerHTML = `<td colspan="99" style="text-align:center; color:#64748b; padding:12px;">Không có dữ liệu</td>`;
          tbody.appendChild(empty);
        }

      } catch (e) {
        console.error("[delete improvement] ERROR:", e);
        alert("Lỗi xóa đề xuất cải tiến");
      }
    });

    tr.addEventListener('click', () => openImprovePreviewSup(it));

    if (canReviewThisRow) {
      tr.querySelector('button[data-act="review"]')?.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        openImproveApprovePopup(it);
      });
    }

    tbody.appendChild(tr);
  });
}

function openImprovePreviewSup(it) {
  if (window.__IMPROVE_EXCEL_SUP && typeof window.__IMPROVE_EXCEL_SUP.openPreview === "function") {
    window.__IMPROVE_EXCEL_SUP.openPreview(it);
    return;
  }

  alert("Popup xem trước chưa sẵn sàng.");
}

function openImproveApprovePopup(it) {
  const box = document.getElementById("improveApprovePopup");
  const meta = document.getElementById("improveApproveMeta");
  const ta = document.getElementById("improveApproveComment");
  const btnApprove = document.getElementById("btnImproveApprove");
  const titleEl = box?.querySelector("h3");

  if (!box || !meta || !ta) return;

  __IMPROVE_CUR_ID = String(it?.id || "");
  __IMPROVE_CUR_STATUS = improveNormStatus(it?.status || "pending");

  const emp = String(it?.employeeName || it?.employeeId || "").trim();

  meta.innerHTML = `
    <div><b>Tên:</b> ${escapeHtml(it?.tenDeXuat || it?.code || "")}</div>
    <div><b>Mã:</b> ${escapeHtml(it?.code || "")}</div>
    <div><b>Nhân viên:</b> ${escapeHtml(emp)}</div>
    <div><b>Khu vực/Line/Máy:</b> ${escapeHtml(it?.khuVuc || "")} / ${escapeHtml(it?.line || "")} / ${escapeHtml(it?.may || "")}</div>
    <div><b>Trạng thái hiện tại:</b> ${escapeHtml(improveStatusLabel(__IMPROVE_CUR_STATUS))}</div>
  `;

  ta.value = String(it?.approveComment || it?.comment || "").trim();

  if (btnApprove) {
    btnApprove.textContent = improvePrimaryButtonText(__IMPROVE_CUR_STATUS);
  }

  if (titleEl) {
    titleEl.textContent = (__IMPROVE_CUR_STATUS === "confirmed")
      ? "Duyệt đề xuất cải tiến"
      : "Xác nhận đề xuất cải tiến";
  }

  box.style.display = "flex";
}

function closeImproveApprovePopup() {
  const box = document.getElementById("improveApprovePopup");
  if (box) box.style.display = "none";
  __IMPROVE_CUR_ID = null;
  __IMPROVE_CUR_STATUS = null;
}

async function improveApproveAction(action) {
  const id = String(__IMPROVE_CUR_ID || '').trim();
  if (!id) return;

  const taEl = document.getElementById('improveApproveComment');
  const comment = String(taEl?.value || '').trim();

  // ✅ NEW: bắt buộc lý do khi từ chối / yêu cầu chỉnh sửa
  if ((action === 'rejected' || action === 'neededit') && !comment) {
    alert(action === 'rejected'
      ? 'Vui lòng nhập LÝ DO TỪ CHỐI.'
      : 'Vui lòng nhập NỘI DUNG YÊU CẦU CHỈNH SỬA.'
    );
    taEl?.focus?.();
    return;
  }

  try {
    await api('/api/supervisor/improvements/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action, comment })
    });

    closeImproveApprovePopup();
    await loadImproveSup();
  } catch (e) {
    console.error(e);
    alert(e?.error || 'Lỗi duyệt đề xuất');
  }
}

async function improveApprovePrimary() {
  const action = improvePrimaryAction(__IMPROVE_CUR_STATUS || "pending");
  return improveApproveAction(action);
}

function improveBindOnce() {
  if (__IMPROVE_BOUND) return;
  __IMPROVE_BOUND = true;
  improveSupBindWeekNav();
  const btnReload = document.getElementById('btnImproveReload');
  if (btnReload) btnReload.onclick = () => loadImproveSup();

  const btnNew = document.getElementById('btnNewImproveSup');
  if (btnNew) btnNew.onclick = () => window.__IMPROVE_EXCEL_SUP?.openCreate?.();

  const f1 = document.getElementById('improveStatusFilter');
  const f2 = document.getElementById('improveLineFilter');
  const f3 = document.getElementById('improveKeyword');
  [f1, f2].forEach(x => x && x.addEventListener('change', improveApplyFilters));
  if (f3) f3.addEventListener('input', () => {
    clearTimeout(window.__IMPROVE_T);
    window.__IMPROVE_T = setTimeout(improveApplyFilters, 200);
  });

  // popup approve
  const btnClose = document.getElementById('btnCloseImproveApprove');
  if (btnClose) btnClose.onclick = () => closeImproveApprovePopup();

  const btnApprove = document.getElementById('btnImproveApprove');
  const btnReject = document.getElementById('btnImproveReject');
  const btnNeed = document.getElementById('btnImproveNeedEdit');

  if (btnApprove) btnApprove.onclick = () => improveApprovePrimary();
  if (btnReject) btnReject.onclick = () => improveApproveAction('rejected');
  if (btnNeed) btnNeed.onclick = () => improveApproveAction('neededit');
}


// ===============================================================
// 📌 LOAD LỊCH SỬ GIAO CA
// ===============================================================
async function loadHistAll() {
  const data = await api('/api/supervisor/lines/history');
  const tb = document.querySelector('#tableHist tbody');
  tb.innerHTML = '';

  data.items.forEach(r => {
    const tr = document.createElement('tr');

    const summary = String(r.handoverContent || "").replace(/\r\n|\r/g, "\n").split("\n")[0].slice(0, 40) + "...";
    const empDisplay = (r.employeeName && String(r.employeeName).trim()) ? r.employeeName : r.employeeId;

    tr.innerHTML = `
      <td>${formatDateDisplay(r.date)}</td>
      <td>${r.line}</td>
      <td>${empDisplay}</td>
      <td>${r.shiftName}</td>
      <td>${r.submittedAt || ''}</td>
      <td>${summary}</td>
    `;

    tr.style.cursor = 'pointer';
    tr.onclick = () => openHistDetail(r);

    tb.appendChild(tr);
  });
}

let __histReqId = 0;

async function openHistDetail(row) {
  const reqId = ++__histReqId;

  const box = document.getElementById("histDetailPopup");
  const content = document.getElementById("histDetailContent");
  if (!box || !content) return;

  box.style.display = "flex";
  content.innerHTML = "Đang tải...";

  // helper: normalize bool (checkbox)
  const toBool = (v) =>
    v === true || v === 1 || v === "1" || v === "true" || v === "on" || v === "yes";

  try {
    const qs = new URLSearchParams();

    // Ưu tiên id bản ghi giao ca để tránh nhầm task khi nhiều người cùng date + shiftId
    if (row.id) qs.set("handoverId", row.id);

    // Fallback cho dữ liệu cũ chưa có id
    if (row.date) qs.set("date", row.date);
    if (row.shiftId) qs.set("shiftId", row.shiftId);
    if (row.employeeId) qs.set("employeeId", row.employeeId);

    const [detail, taskRes, me] = await Promise.all([
      api(`/api/supervisor/lines/handover/detail?${qs.toString()}`),
      api(`/api/supervisor/lines/handover/tasks?${qs.toString()}`),
      api("/api/me").catch(() => null),
    ]);

    // ✅ nếu có click mới hơn thì bỏ kết quả cũ
    if (reqId !== __histReqId) return;

    if (!detail || !detail.ok) {
      console.warn("[openHistDetail] ❌ detail NOT OK");
      content.innerHTML = detail?.message || "Không lấy được chi tiết";
      return;
    }

    // ============================
    // INSPECTION JSON + TEXT
    // ============================
    let insp = {};
    try {
      if (detail.inspectionJson) {
        if (typeof detail.inspectionJson === "string") {
          insp = JSON.parse(detail.inspectionJson);
        } else {
          insp = detail.inspectionJson;
        }
      }
    } catch (e) {
      console.warn("[openHistDetail] Lỗi parse inspectionJson:", e);
      insp = {};
    }

    // ✅ FALLBACK dữ liệu cũ: nhanA3H -> nhan3H + xoá hẳn key nhanA3H
    if (insp && typeof insp === "object") {
      if (insp.nhan3H == null && insp.nhanA3H != null) insp.nhan3H = toBool(insp.nhanA3H);
      if ("nhanA3H" in insp) delete insp.nhanA3H;

      // ✅ bỏ hoàn toàn thiết bị thay thế/bảo trì khỏi lịch sử
      if ("trongCaThietBi" in insp) delete insp.trongCaThietBi;
    }

    const inspectionText = detail.inspection || "";

    // ============================
    // THÔNG TIN CƠ BẢN CỦA CA
    // ============================
    const shiftName = detail.shiftName || row.shiftName || "Không rõ";
    const line = detail.line || row.line || "Không rõ";
    const employeeId = detail.employeeId || row.employeeId || "";
    const submittedAt = detail.submittedAt || row.submittedAt || "";

    // ID giám sát (để phân biệt nhiệm vụ giám sát giao vs ca trước bàn giao)
    const supervisorId =
      me && me.user && me.user.id ? String(me.user.id) : null;

    // ============================
    // TASKS CỦA CA (từ tasks.xlsx)
    // ============================
    const allTasks =
      taskRes && taskRes.ok && Array.isArray(taskRes.tasks)
        ? taskRes.tasks
        : [];

    // Chỉ lấy nhiệm vụ của đúng nhân viên nhận ca
    const empTasks = allTasks.filter(
      (t) => String(t.employeeId) === String(employeeId)
    );

    // --- 1) NHIỆM VỤ CỦA GIÁM SÁT GIAO ---
    let supervisorTasks = empTasks;
    let handedFromPrevTasks = [];

    // 👉 Parse ảnh từ cột photoPath trong handovers.xlsx
    let photos = [];
    try {
      if (detail.photoPath) {
        const parsed = JSON.parse(detail.photoPath);
        if (Array.isArray(parsed)) photos = parsed;
      }
    } catch (e) {
      console.warn("[openHistDetail] Không parse được photoPath:", e);
    }

    if (supervisorId) {
      supervisorTasks = empTasks.filter(
        (t) => String(t.byId || "") === supervisorId
      );
      handedFromPrevTasks = empTasks.filter(
        (t) => String(t.byId || "") !== supervisorId
      );
    } else {
      supervisorTasks = empTasks;
      handedFromPrevTasks = [];
    }

    // --- 3) NHIỆM VỤ CA NÀY CHƯA HOÀN THÀNH (CHUYỂN SANG CA SAU) ---
    const unfinishedTasks = empTasks.filter(
      (t) => String(t.carryToNext || "").toUpperCase() === "TRUE"
    );

    // ============================
    // RENDER HTML
    // ============================
    let html = `
      <div style="
        padding: 20px;
        font-family: 'Segoe UI', Tahoma, sans-serif;
        color: #2d3436;
        line-height: 1.55;
      ">

        <!-- HEADER -->
        <div style="
          font-size: 22px;
          font-weight: 700;
          margin-bottom: 16px;
          color: #0984e3;
          display:flex;
          align-items:center;
        ">
          <span style="font-size:26px; margin-right:8px;">📋</span>
          NỘI DUNG
        </div>

        <!-- CARD THÔNG TIN CA -->
        <div style="
          background:#ffffff;
          border-radius:10px;
          padding:16px 20px;
          border:1px solid #e0e0e0;
          margin-bottom:22px;
          box-shadow:0 2px 6px rgba(0,0,0,0.05);
        ">
          <div style="font-weight:600; margin-bottom:10px; color:#2d3436;">📅 THÔNG TIN CA</div>

          <div style="margin-left:10px;">
            <p><b>Ngày:</b> ${detail.date}</p>
            <p><b>Ca:</b> ${shiftName}</p>
            <p><b>Mã ca:</b> ${detail.shiftId}</p>
            <p><b>Line:</b> ${line}</p>
            <p><b>Nhân viên nhận ca:</b> ${detail.employeeName || employeeId}</p>
            <p><b>Nộp lúc:</b> ${submittedAt}</p>
          </div>
        </div>
    `;

    // ============================
    // CARD: TOÀN BỘ NỘI DUNG GIAO CA (HANDOVERS)
    // ============================
    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:16px 20px;
        border:1px solid #e0e0e0;
        margin-bottom:22px;
        box-shadow:0 2px 6px rgba(0,0,0,0.05);
      ">
        <div style="font-weight:600; margin-bottom:10px; color:#2d3436;">
          📑 Toàn bộ nội dung báo cáo ca (handovers)
        </div>
        <div style="margin-left:5px; font-size:14px;">
    `;

    // ✅ fields: dùng nhan3H/3H, không còn nhanA3H/A3H
    const fields = [
      ["nhanCaNoiDung", "Nội dung nhận ca"],
      ["nhan3H", "3H"],
      ["nhan5S", "5S"],
      ["nhanCCDC", "CCDC"],
      ["nhanBHLD", "BHLD"],
      ["trongCaSuCo", "Sự cố trong ca"],
      ["giaoCaTinhTrang", "Tình trạng giao ca"],
      ["giaoCaCongViec", "Công việc trong ca"],
      ["giaoCaTonDong", "Công việc tồn đọng"],
      ["handoverItems", "Bàn giao máy"],
    ];

    let hasField = false;

    fields.forEach(([key, label]) => {
      if (!insp || insp[key] == null) return;

      // ✅ có field hợp lệ
      hasField = true;

      const val = insp[key];

      // checkbox fields
      if (
        key === "nhan3H" ||
        key === "nhan5S" ||
        key === "nhanCCDC" ||
        key === "nhanBHLD"
      ) {
        html += `<p><b>${label}:</b> ${toBool(val) ? "✔" : "✖"}</p>`;
        return;
      }

      if (key === "handoverItems") {
        html += `<p><b>${label}:</b></p>`;

        // Chuẩn hoá thành mảng object
        let items = [];
        let v = val;

        // nếu backend trả dạng string JSON
        if (typeof v === "string") {
          try { v = JSON.parse(v); } catch { /* ignore */ }
        }

        if (Array.isArray(v)) {
          items = v;
        } else if (v && typeof v === "object") {
          items = [v];
        }

        if (!items.length) {
          html += `<p style="color:#636e72;">Không có dữ liệu bàn giao máy.</p>`;
          return;
        }

        // Lấy tất cả các cột (key) xuất hiện trong items
        const colSet = new Set();
        items.forEach((it) => {
          if (it && typeof it === "object") {
            Object.keys(it).forEach((k) => colSet.add(k));
          }
        });
        const cols = Array.from(colSet);

        html += `
          <div style="overflow-x:auto;">
            <table style="width:100%; border-collapse:collapse; font-size:13px;">
              <thead>
                <tr>
                  ${cols
            .map(
              (c) =>
                `<th style="border-bottom:1px solid #e5e7eb; text-align:left; padding:4px 6px;">${escapeHtml(c)}</th>`
            )
            .join("")}
                </tr>
              </thead>
              <tbody>
        `;

        items.forEach((it) => {
          html += `<tr>`;
          cols.forEach((c) => {
            const cell = it && typeof it === "object" ? it[c] : "";
            html += `
              <td style="border-top:1px solid #e5e7eb; padding:4px 6px; white-space:pre-wrap; word-break:break-word;">
                ${formatMultilineHtml(cell)}
              </td>
            `;
          });
          html += `</tr>`;
        });

        html += `
              </tbody>
            </table>
          </div>
        `;
        return;
      }

      // text fields
      html += `<p style="margin:0 0 10px 0;"><b>${label}:</b> <span style="white-space:pre-wrap;word-break:break-word;">${formatMultilineHtml(val)}</span></p>`;
    });

    // fallback nếu không có field nào
    if (!hasField) {
      html += `
        <pre style="
          background:#f8fafc;
          padding:10px 12px;
          border-radius:6px;
          white-space:pre-wrap;
          font-size:13px;
        ">${formatMultilineHtml(inspectionText || "Không có dữ liệu chi tiết.")}</pre>
      `;
    }

    html += `
        </div>
      </div>
    `;

    // CARD: ẢNH GIAO CA
    if (photos.length) {
      html += `
        <div style="
          background:#ffffff;
          border-radius:10px;
          padding:16px 20px;
          border:1px solid #e0e0e0;
          margin-bottom:22px;
          box-shadow:0 2px 6px rgba(0,0,0,0.05);
        ">
          <div style="font-weight:600; margin-bottom:10px; color:#2d3436;">📷 Ảnh giao ca</div>
          <div style="display:flex; flex-wrap:wrap; gap:10px;">
      `;

      photos.forEach((p) => {
        const src = p.startsWith("/") ? p : "/" + p;
        html += `
          <img
            src="${src}"
            alt="Ảnh giao ca"
            style="
              width: 140px;
              height: 140px;
              object-fit: cover;
              border-radius:6px;
              border:1px solid #dfe6e9;
              cursor:pointer;
            "
            onclick="openPopupPhotoViewer('${src}')"
          >
        `;
      });

      html += `
          </div>
        </div>
      `;
    }

    // ============================
    // 1) NHIỆM VỤ GIÁM SÁT GIAO
    // ============================
    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:16px 20px;
        border:1px solid #e0e0e0;
        margin-bottom:22px;
        box-shadow:0 2px 6px rgba(0,0,0,0.05);
      ">
        <div style="font-weight:600; margin-bottom:10px; color:#2d3436;">
          🧾 NHIỆM VỤ GIÁM SÁT GIAO
        </div>
        <div style="margin-left:5px;">
    `;

    if (!supervisorTasks.length) {
      html += `<p style="color:#636e72;">Không có nhiệm vụ nào do giám sát giao.</p>`;
    } else {
      html += `<ul style="list-style:none; padding-left:0;">`;
      supervisorTasks.forEach((t) => {
        const done = String(t.isDone).toUpperCase() === "TRUE";
        const badgeColor = done ? "#00b894" : "#d63031";
        const badgeText = done ? "Hoàn thành" : "Chưa hoàn thành";
        const badgeBG = done ? "rgba(0,184,148,0.15)" : "rgba(214,48,49,0.15)";

        html += `
          <li style="
            padding:12px 16px;
            border-radius:8px;
            border:1px solid #e0e0e0;
            background:#ffffff;
            margin-bottom:12px;
            box-shadow:0 1px 4px rgba(0,0,0,0.06);
          ">
            <div style="font-size:15px; font-weight:600; margin-bottom:6px;">
              ${t.task}
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="
                font-size:13px;
                padding:4px 10px;
                border-radius:20px;
                background:${badgeBG};
                color:${badgeColor};
                font-weight:600;
              ">${badgeText}</span>

              <div style="text-align:right; font-size:12px; color:#636e72;">
                <div>👤 Giao bởi: <b>${t.byId || "-"}</b></div>
                <div>⏱ Tạo lúc: ${t.createdAt || "-"}</div>
                ${String(t.carryToNext || "").toUpperCase() === "TRUE"
            ? `<div>📌 Đã chuyển sang ca sau</div>`
            : ""
          }
              </div>
            </div>
          </li>
        `;
      });
      html += `</ul>`;
    }

    html += `
        </div>
      </div>
    `;

    // ============================
    // 2) NHIỆM VỤ CA TRƯỚC BÀN GIAO
    // ============================
    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:16px 20px;
        border:1px solid #e0e0e0;
        margin-bottom:22px;
        box-shadow:0 2px 6px rgba(0,0,0,0.05);
      ">
        <div style="font-weight:600; margin-bottom:10px; color:#2d3436;">
          🔁 NHIỆM VỤ CA TRƯỚC BÀN GIAO
        </div>
        <div style="margin-left:5px;">
    `;

    if (!handedFromPrevTasks.length) {
      html += `<p style="color:#636e72;">Không có nhiệm vụ nào được bàn giao từ ca trước.</p>`;
    } else {
      html += `<ul style="list-style:none; padding-left:0;">`;
      handedFromPrevTasks.forEach((t) => {
        const done = String(t.isDone).toUpperCase() === "TRUE";
        const badgeColor = done ? "#00b894" : "#d63031";
        const badgeText = done ? "Hoàn thành" : "Chưa hoàn thành";
        const badgeBG = done ? "rgba(0,184,148,0.15)" : "rgba(214,48,49,0.15)";

        html += `
          <li style="
            padding:12px 16px;
            border-radius:8px;
            border:1px solid #e0e0e0;
            background:#ffffff;
            margin-bottom:12px;
            box-shadow:0 1px 4px rgba(0,0,0,0.06);
          ">
            <div style="font-size:15px; font-weight:600; margin-bottom:6px;">
              ${t.task}
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="
                font-size:13px;
                padding:4px 10px;
                border-radius:20px;
                background:${badgeBG};
                color:${badgeColor};
                font-weight:600;
              ">${badgeText}</span>

              <div style="text-align:right; font-size:12px; color:#636e72;">
                <div>👤 Bàn giao từ: <b>${t.byId || "-"}</b></div>
                <div>⏱ Tạo lúc: ${t.createdAt || "-"}</div>
                ${String(t.carryToNext || "").toUpperCase() === "TRUE"
            ? `<div>📌 Tiếp tục chuyển sang ca sau</div>`
            : ""
          }
              </div>
            </div>
          </li>
        `;
      });
      html += `</ul>`;
    }

    html += `
        </div>
      </div>
    `;

    // ============================
    // 3) NHIỆM VỤ CHƯA HOÀN THÀNH
    // ============================
    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:16px 20px;
        border:1px solid #e0e0e0;
        margin-bottom:22px;
        box-shadow:0 2px 6px rgba(0,0,0,0.05);
      ">
        <div style="font-weight:600; margin-bottom:10px; color:#d63031;">
          ⚠️ NHIỆM VỤ CA TRƯỚC CHƯA HOÀN THÀNH
        </div>
        <div style="margin-left:5px;">
    `;

    if (!unfinishedTasks.length) {
      html += `<p style="color:#636e72;">Tất cả nhiệm vụ của ca này đã được hoàn thành.</p>`;
    } else {
      html += `
        <table style="width:100%; border-collapse:collapse; font-size:13px;">
          <thead>
            <tr>
              <th style="text-align:center; padding:4px; border-bottom:1px solid #e5e7eb;">Nhiệm vụ</th>
              <th style="text-align:center; padding:4px; border-bottom:1px solid #e5e7eb;">Trạng thái</th>
              <th style="text-align:center; padding:4px; border-bottom:1px solid #e5e7eb;">Giao/Bàn giao bởi</th>
              <th style="text-align:center; padding:4px; border-bottom:1px solid #e5e7eb;">Tạo lúc</th>
            </tr>
          </thead>
          <tbody>
      `;

      unfinishedTasks.forEach((t) => {
        const done = String(t.isDone).toUpperCase() === "TRUE";
        html += `
          <tr>
            <td style="text-align:center;padding:4px; border-top:1px solid #e5e7eb;">${t.task}</td>
            <td style="text-align:center;padding:4px; border-top:1px solid #e5e7eb;">
              ${done ? "Hoàn thành" : "Chưa hoàn thành"}
            </td>
            <td style="text-align:center;padding:4px; border-top:1px solid #e5e7eb;">${t.byId || "-"}</td>
            <td style="text-align:center;padding:4px; border-top:1px solid #e5e7eb;">${t.createdAt || "-"}</td>
          </tr>
        `;
      });

      html += `
          </tbody>
        </table>
      `;
    }

    html += `
        </div>
      </div>

      </div> <!-- end wrapper -->
    `;

    content.innerHTML = html;
  } catch (err) {
    console.error("[openHistDetail] ❌ ERROR:", err);
    content.innerHTML = "Lỗi tải dữ liệu";
  }
}

function closeHistDetail() {
  const box = document.getElementById("histDetailPopup");
  if (box) box.style.display = "none";
}
// ===============================================================
// 📌 LOAD LỊCH SỬ CHỈNH GIỜ
// ===============================================================
async function loadAdj() {
  try {
    const data = await api('/api/supervisor/lines/adjustments');
    const tb = document.querySelector('#tableAdj tbody');
    if (!tb) return;

    tb.innerHTML = "";
    data.items.forEach(r => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${formatDateDisplay(r.date)}</td>
        <td>${r.line}</td>
        <td>${r.employeeId}</td>
        <td>${r.oldStart}</td>
        <td>${r.oldEnd}</td>
        <td>${r.newStart}</td>
        <td>${r.newEnd}</td>
        <td>${fmtTime(r.updatedAt)}</td>
      `;
      tb.appendChild(tr);
    });
  } catch (e) {
    alert(e.error || "Lỗi tải lịch sử chỉnh sửa");
  }
}

// ===============================================================
// 📌 FORMAT DATETIME
// ===============================================================
function fmtTime(t) {
  if (!t) return '';
  const d = new Date(t);
  if (isNaN(d.getTime())) return t;
  return d.toLocaleString("vi-VN", { hour12: false });
}

// ===============================================================
// 📌 LOAD THÔNG TIN NGƯỜI DÙNG
// ===============================================================
async function loadMe() {
  try {
    const me = await api('/api/me');
    window.__ME = me; // dùng để check quyền duyệt cải tiến

    const who = document.getElementById('who');
    if (who && me?.user) {
      const role = String(me.user.role || '').toLowerCase();
      const label = role === 'admin' ? 'Admin' : 'Giám sát';
      who.textContent = `${me.user.fullName || me.user.username || me.user.id} (${label})`;
    }
  } catch (e) {
    // ignore
  }
}

// ===============================================================
// 📌 LOAD META: Line + Nhân viên
// ===============================================================
async function initScheduleFilters() {
  try {
    const meta = await api('/api/supervisor/schedule/meta');

    // cache meta để render tên nhân viên trong bảng lịch
    __scheduleMeta = meta;
    __empNameById = new Map((meta.employees || []).map(e => [String(e.id), e.name]));

    // cache mã ca để hiển thị trong bảng (tên ca đầy đủ -> mã ca)
    __shiftCodeByName = new Map(
      (meta.shifts || [])
        .filter(s => s && s.name)
        .map(s => [String(s.name).trim(), String(s.code || "").trim()])
    );

    const addEmp = document.getElementById("addEmp");
    const addLine = document.getElementById("addLine");

    const scEmp = document.getElementById("scEmp");
    const scLine = document.getElementById("scLine");

    const editEmp = document.getElementById("editEmp");
    const editLine = document.getElementById("editLine");

    // Dropdown thêm lịch
    addEmp.innerHTML = meta.employees.map(e => `<option value="${e.id}">${e.name}</option>`).join("");
    addLine.innerHTML = meta.lines.map(l => `<option value="${l}">${l}</option>`).join("");

    // Dropdown lọc
    scEmp.innerHTML = `<option value="">Chọn nhân viên</option>` +
      meta.employees.map(e => `<option value="${e.id}">${e.name}</option>`).join("");

    scLine.innerHTML = `<option value="">Chọn line</option>` +
      meta.lines.map(l => `<option value="${l}">${l}</option>`).join("");

    // Dropdown edit popup
    editEmp.innerHTML = meta.employees.map(e => `<option value="${e.id}">${e.name}</option>`).join("");
    editLine.innerHTML = meta.lines.map(l => `<option value="${l}">${l}</option>`).join("");

    // ========== DROPDOWN CA CHO TAB "SẮP XẾP LỊCH" ==========

    function setupShiftSelect(selectId, startId, endId) {
      const sel = document.getElementById(selectId);
      if (!sel || !meta.shifts) return;

      sel.innerHTML = meta.shifts
        .map(s => {
          const time = s.startTime && s.endTime ? ` (${s.startTime} - ${s.endTime})` : "";
          const label = (s.code || s.name || "").trim();
          return `<option value="${s.name}">${label}${time}</option>`;
        })
        .join("");

      const inpStart = document.getElementById(startId);
      const inpEnd = document.getElementById(endId);

      sel.onchange = () => {
        const val = sel.value;
        const found = meta.shifts.find(s => s.name === val);
        if (!found) return;
        if (inpStart) inpStart.value = found.startTime || "";
        if (inpEnd) inpEnd.value = found.endTime || "";
      };

      // set mặc định
      if (meta.shifts.length) {
        sel.value = meta.shifts[0].name;
        sel.dispatchEvent(new Event("change"));
      }
    }

    // dropdown ca khi THÊM lịch
    setupShiftSelect("addShiftName", "addStart", "addEnd");

    // dropdown ca khi SỬA lịch
    setupShiftSelect("editShiftName", "editStart", "editEnd");

    // setup chọn tháng (tự set scFrom/scTo theo 26->25 + có nút chuyển tháng)
    setupScheduleMonthControls();

  } catch (e) {
    console.error("Lỗi load meta:", e);
  }
}

// ====================
// GÁN META CHO TAB TASKS
// ====================
async function initTaskTab() {
  const meta = await api('/api/supervisor/schedule/meta');

  __TASK_EMP_MAP = new Map((meta.employees || []).map(e => [String(e.id), String(e.name || e.id)]));

  // dropdown nhân viên (multi-choice; nếu không chọn ai = giao tất cả)
  const taskEmp = document.getElementById("task-employee");
  if (taskEmp) {
    taskEmp.innerHTML = `<option value="">Chọn ngày + ca để lọc nhân viên</option>`;
    taskEmp.disabled = true;
    // bind multi dropdown UI (nếu có markup multi-dd trong HTML)
    if (typeof taskInitMultiDropdown === "function") taskInitMultiDropdown(taskEmp);
  }

  // dropdown line (deprecated - giữ để tương thích, có thể ẩn trên UI)
  const taskLine = document.getElementById("task-line");
  if (taskLine) {
    taskLine.innerHTML = meta.lines
      .map(l => `<option value="${l}">Line ${l}</option>`)
      .join("");
  }
  // ✅ checkbox line multi choice
  const box = document.getElementById("task-lines-box");
  if (box) {
    box.innerHTML = meta.lines
      .map(l => `
        <label style="display:flex; align-items:center; gap:4px; margin-right:8px;">
          <input type="checkbox" class="task-line-checkbox" value="${l}">
          <span>Line ${l}</span>
        </label>
      `)
      .join("");
  }

  // dropdown ca
  const taskShift = document.getElementById("task-shift");
  if (taskShift && meta.shifts) {
    taskShift.innerHTML = meta.shifts
      .map(s => {
        const labelTime =
          s.startTime && s.endTime ? ` (${s.startTime} - ${s.endTime})` : "";
        return `<option value="${s.id}">${s.name}${labelTime}</option>`;
      })
      .join("");
  }
}

initTaskTab();

// ===============================================================
// 📌 LOAD LỊCH
// ===============================================================
function renderSchedulePivot(items) {
  const table = document.getElementById("tableSchedule");
  if (!table) return;

  const thead = table.querySelector("thead");
  const tbody = table.querySelector("tbody");
  if (!thead || !tbody) return;

  const from = (document.getElementById("scFrom")?.value || "").trim();
  const to = (document.getElementById("scTo")?.value || "").trim();

  // cột ngày (ngang)
  let dateKeys = [];
  if (from && to) {
    dateKeys = dateRangeISO(from, to);
  } else {
    dateKeys = [...new Set((items || []).map(s => normalizeDateKey(s.date)).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }

  // hàng nhân viên (dọc)
  const empFilter = (document.getElementById("scEmp")?.value || "").trim();
  let empIds = [];
  if (empFilter) {
    empIds = [String(empFilter)];
  } else {
    const empSet = new Set((items || []).map(s => String(s.employeeId || "")));

    if (__scheduleMeta?.employees?.length) {
      // ưu tiên thứ tự theo meta
      empIds = __scheduleMeta.employees
        .map(e => String(e.id))
        .filter(id => empSet.has(id));
      // fallback các id lạ
      for (const id of empSet) {
        if (!empIds.includes(id)) empIds.push(id);
      }
    } else {
      empIds = [...empSet].sort((a, b) => a.localeCompare(b));
    }
  }

  // map cell: emp|date -> [shifts]
  const cellMap = new Map();
  (items || []).forEach(s => {
    const empId = String(s.employeeId || "");
    const d = normalizeDateKey(s.date);
    if (!empId || !d) return;
    const k = `${empId}|${d}`;
    if (!cellMap.has(k)) cellMap.set(k, []);
    cellMap.get(k).push(s);
  });
  cellMap.forEach(arr =>
    arr.sort((a, b) => String(a.startTime || "").localeCompare(String(b.startTime || "")))
  );

  // render header
  const headCells = [
    `<th style="position:sticky; left:0; z-index:3; background:#fff; min-width:180px;">Nhân viên</th>`,
    ...dateKeys.map(d => `<th style="min-width:120px; white-space:nowrap;">${formatDateDisplay(d)}</th>`),
  ];
  thead.innerHTML = `<tr>${headCells.join("")}</tr>`;

  // render body
  tbody.innerHTML = "";
  empIds.forEach(empId => {
    const tr = document.createElement("tr");
    const empName = getEmpName(empId);

    let rowHtml = `
      <td style="position:sticky; left:0; z-index:2; background:#fff; min-width:180px; vertical-align:top;">
        <div style="font-weight:600;">${empName}</div>
        <div style="font-size:12px; color:#64748b;">${empId}</div>
      </td>
    `;

    dateKeys.forEach(d => {
      const k = `${empId}|${d}`;
      const shifts = cellMap.get(k) || [];

      if (!shifts.length) {
        rowHtml += `<td></td>`;
        return;
      }

      const pills = shifts
        .map(s => {
          const id = `${empId}|${d}|${s.shiftId}`;
          const selected = __scheduleSelected.has(id);
          const cursor = (__scheduleMode === "delete" || __scheduleMode === "edit") ? "pointer" : "default";
          const border = __scheduleMode === "delete"
            ? (selected ? "2px solid #ef4444" : "1px solid #cbd5e1")
            : "1px solid #cbd5e1";
          const bg = selected ? "rgba(239,68,68,0.10)" : "#fff";

          const shiftName = String(s.shiftName || "-");
          const shiftCode = (__shiftCodeByName.get(shiftName) || "").trim();
          const shiftLabel = shiftCode || shiftName;
          const start = String(s.startTime || "");
          const end = String(s.endTime || "");
          const safeShiftName = shiftName.replace(/\"/g, "&quot;");

          return `
            <div class="shift-pill ${selected ? "is-selected" : ""}"
              data-id="${id}"
              data-emp="${empId}"
              data-date="${d}"
              data-shiftid="${String(s.shiftId || "")}"
              data-shiftname="${safeShiftName}"
              data-start="${start}"
              data-end="${end}"
              data-line="${String(s.line || "")}"
              style="margin:4px 0; padding:6px 8px; border-radius:8px; border:${border}; background:${bg}; cursor:${cursor}; font-size:13px; line-height:1.2;">
              <div style="font-weight:600;">${shiftLabel}</div>
              <div style="font-size:12px; color:#64748b;">${start}${start || end ? " - " : ""}${end}</div>
            </div>
          `;
        })
        .join("");

      rowHtml += `<td style="vertical-align:top; padding:6px 8px;">${pills}</td>`;
    });

    tr.innerHTML = rowHtml;
    tbody.appendChild(tr);
  });
}

async function loadSchedule() {
  const table = document.getElementById("tableSchedule");
  if (!table) return;

  const qs = new URLSearchParams({
    line: document.getElementById("scLine").value || "",
    employeeId: document.getElementById("scEmp").value || "",
    from: document.getElementById("scFrom").value || "",
    to: document.getElementById("scTo").value || ""
  });

  try {
    const data = await api(`/api/supervisor/schedule?${qs.toString()}`);

    __scheduleLastItems = data.items || [];
    renderSchedulePivot(__scheduleLastItems);

  } catch (e) {
    alert(e.error || "Lỗi tải lịch");
  }
}

// ===============================================================
// 📌 THÁNG LỊCH: chỉ hiển thị từ 26 tháng trước -> 25 tháng này + chuyển tháng
// ===============================================================
function _pad2(n) {
  return String(n).padStart(2, "0");
}

function _fmtYMD(y, m, d) {
  return `${y}-${_pad2(m)}-${_pad2(d)}`;
}

function _parseYm(str) {
  const m = String(str || "").trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  return { y: parseInt(m[1], 10), m: parseInt(m[2], 10) };
}

function setScheduleMonth(ym, { autoLoad = true } = {}) {
  const parsed = _parseYm(ym);
  if (!parsed) return;

  const { y, m } = parsed; // m: 1-12

  // from = 26 của tháng trước
  let py = y;
  let pm = m - 1;
  if (pm <= 0) {
    pm = 12;
    py = y - 1;
  }

  const from = _fmtYMD(py, pm, 26);
  const to = _fmtYMD(y, m, 25);

  const scMonth = document.getElementById("scMonth");
  const scFrom = document.getElementById("scFrom");
  const scTo = document.getElementById("scTo");
  const lbl = document.getElementById("scRangeLabel");

  if (scMonth) scMonth.value = `${y}-${_pad2(m)}`;
  if (scFrom) scFrom.value = from;
  if (scTo) scTo.value = to;
  if (lbl) lbl.textContent = `Hiển thị: ${from} → ${to}`;

  if (autoLoad) loadSchedule();
}

function setupScheduleMonthControls() {
  const scMonth = document.getElementById("scMonth");
  const btnPrev = document.getElementById("btnScPrevMonth");
  const btnNext = document.getElementById("btnScNextMonth");
  if (!scMonth || !btnPrev || !btnNext) return;

  // default:
  // - từ ngày 01 -> 25: hiển thị tháng hiện tại  (26 tháng trước -> 25 tháng này)
  // - sau ngày 25:   hiển thị tháng sau         (26 tháng này   -> 25 tháng sau)
  if (!scMonth.value) {
    const now = new Date();
    let y = now.getFullYear();
    let m = now.getMonth() + 1; // 1-12

    if (now.getDate() > 25) {
      m += 1;
      if (m >= 13) {
        m = 1;
        y += 1;
      }
    }

    scMonth.value = `${y}-${_pad2(m)}`;
  }

  // set range ngay khi init (không auto load ở đây để tránh load 2 lần)
  // (cuối file đã có loadSchedule() sau initScheduleFilters)
  setScheduleMonth(scMonth.value, { autoLoad: false });

  scMonth.onchange = () => setScheduleMonth(scMonth.value, { autoLoad: true });

  function _shiftMonth(delta) {
    const cur = _parseYm(scMonth.value);
    if (!cur) return;
    let y = cur.y;
    let m = cur.m + delta;
    while (m <= 0) { m += 12; y -= 1; }
    while (m >= 13) { m -= 12; y += 1; }
    setScheduleMonth(`${y}-${_pad2(m)}`, { autoLoad: true });
  }

  btnPrev.onclick = () => _shiftMonth(-1);
  btnNext.onclick = () => _shiftMonth(1);
}

// ===============================================================
// 📌 THÊM LỊCH
// ===============================================================
async function addSchedule() {
  const body = {
    employeeId: document.getElementById("addEmp").value,
    line: document.getElementById("addLine").value,
    date: document.getElementById("addDate").value,
    shiftName: document.getElementById("addShiftName").value,
    startTime: document.getElementById("addStart").value,
    endTime: document.getElementById("addEnd").value,
  };

  try {
    await api('/api/supervisor/schedule/add', {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    loadSchedule();
    alert("Đã thêm lịch!");

  } catch (e) {
    alert(e.error || "Lỗi thêm lịch!");
  }
}

// ===============================================================
// 📌 XOÁ LỊCH
// ===============================================================
async function deleteSchedule(id) {
  if (!confirm("Xóa lịch này?")) return;

  try {
    await api(`/api/supervisor/schedule/delete/${id}`, { method: "DELETE" });
    loadSchedule();

  } catch (e) {
    alert(e.error || "Lỗi xóa!");
  }
}

// ===============================================================
// 📌 POPUP SỬA LỊCH
// ===============================================================
function editSchedule(empId, date, shiftId, shiftName, startTime, endTime, line) {
  document.getElementById("editEmp").value = empId;
  document.getElementById("editDate").value = date;
  document.getElementById("editShiftId").value = shiftId;

  document.getElementById("editShiftName").value = shiftName;
  document.getElementById("editStart").value = startTime;
  document.getElementById("editEnd").value = endTime;

  setTimeout(() => {
    document.getElementById("editLine").value = line;
  }, 20);

  document.getElementById("editPopup").style.display = "flex";
}

function closePopup() {
  document.getElementById("editPopup").style.display = "none";
}

// ===============================================================
// 📌 LƯU SỬA LỊCH
// ===============================================================
async function applyEditSchedule() {
  const body = {
    employeeId: document.getElementById("editEmp").value,
    date: document.getElementById("editDate").value,
    shiftId: document.getElementById("editShiftId").value,
    shiftName: document.getElementById("editShiftName").value,
    startTime: document.getElementById("editStart").value,
    endTime: document.getElementById("editEnd").value,
    line: document.getElementById("editLine").value,
  };

  try {
    await api('/api/supervisor/schedule/update', {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    closePopup();
    loadSchedule();

  } catch (e) {
    alert(e.error || "Lỗi cập nhật!");
  }
}

// ===============================================================
// 📌 EXPORT LỊCH
// ===============================================================
function exportSchedule() {
  const qs = new URLSearchParams({
    line: document.getElementById("scLine").value || "",
    employeeId: document.getElementById("scEmp").value || "",
    from: document.getElementById("scFrom").value || "",
    to: document.getElementById("scTo").value || ""
  });
  window.location = `/api/supervisor/schedule/export?${qs.toString()}`;
}
// ======================
// GIAO NHIỆM VỤ
// ======================
document.getElementById("btn-assign-task").onclick = async () => {
  const inputs = [...document.querySelectorAll(".task-input")];

  const tasks = inputs
    .map(i => i.value.trim())
    .filter(v => v !== "");

  if (!tasks.length) {
    alert("Nhập ít nhất 1 nhiệm vụ!");
    return;
  }

  const date = document.getElementById("task-date").value;
  const shiftId = document.getElementById("task-shift").value;

  if (!date || !shiftId) {
    alert("Chọn ngày và ca trước khi giao nhiệm vụ!");
    return;
  }

  // ✅ lấy các line được chọn
  const selectedLines = [...document.querySelectorAll(".task-line-checkbox:checked")]
    .map(c => c.value);

  const employeeIds = Array.from(document.getElementById("task-employee")?.selectedOptions || [])
    .map(o => String(o.value || "").trim())
    .filter(v => v !== "");

  const body = {
    date,
    shiftId,
    tasks,
    twoShifts: document.getElementById("task-two-shifts").checked,
    // nếu không chọn line nào → backend sẽ hiểu là tất cả line thuộc quyền
    lines: selectedLines,
    // nếu chọn nhân viên cụ thể thì chỉ giao cho danh sách đã chọn (rỗng = tất cả)
    employeeIds
  };

  const res = await fetch("/api/tasks/supervisor/add", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  const j = await res.json();

  if (j.ok) {
    alert("Đã giao nhiệm vụ!");

    document.getElementById("task-list-box").innerHTML = `
      <div class="task-row" style="display:flex; gap:6px; margin-bottom:6px;">
        <input class="task-input form-control" placeholder="Nhập nhiệm vụ">
        <button type="button" class="delete-task-btn">❌</button>
      </div>
    `;
    attachDeleteEvents();
    loadTaskHistory();
  } else {
    alert(j.error || "Lỗi khi giao nhiệm vụ");
  }
};

document.getElementById("btn-add-task-input").onclick = () => {
  const box = document.getElementById("task-list-box");

  const div = document.createElement("div");
  div.className = "task-row";
  div.style = "display:flex; align-items:center; gap:6px; margin-bottom:6px;";
  div.innerHTML = `
    <input class="task-input form-control" placeholder="Nhập nhiệm vụ" style="flex:1;">
    <button type="button" class="delete-task-btn">✖</button>
  `;
  box.appendChild(div);
  attachDeleteEvents();
};
function attachDeleteEvents() {
  document.querySelectorAll(".delete-task-btn").forEach(btn => {
    btn.onclick = () => {
      const row = btn.parentElement;
      const box = document.getElementById("task-list-box");

      // Ít nhất phải còn 1 dòng — không cho xoá hết
      if (box.querySelectorAll(".task-row").length <= 1) {
        // chỉ reset input nếu còn 1 dòng
        row.querySelector(".task-input").value = "";
        return;
      }
      row.remove();
    };
  });
}

// ===============================================================
// 📌 TASK HISTORY + CHẾ ĐỘ HỦY NHIỆM VỤ (Supervisor)
// ===============================================================
let __taskCancelMode = false;
let __taskSelectedIds = new Set();
let __taskHistoryItems = [];
let __taskCancelBound = false;

function __isTaskCancelled(r) {
  return String(r?.isCancelled || "").toUpperCase() === "TRUE";
}

function __setTaskCancelMode(on) {
  __taskCancelMode = !!on;
  if (!__taskCancelMode) __taskSelectedIds.clear();
  __updateTaskCancelUI();
  __renderTaskHistory();
}

function __updateTaskCancelUI() {
  const btnMode = document.getElementById("btnTaskCancelMode");
  const btnConfirm = document.getElementById("btnTaskCancelConfirm");
  const btnExit = document.getElementById("btnTaskCancelExit");

  if (btnMode) btnMode.style.display = __taskCancelMode ? "none" : "inline-flex";
  if (btnConfirm) {
    btnConfirm.style.display = __taskCancelMode ? "inline-flex" : "none";
    btnConfirm.textContent = `Xác nhận hủy (${__taskSelectedIds.size})`;
  }
  if (btnExit) btnExit.style.display = __taskCancelMode ? "inline-flex" : "none";

  // Ẩn/hiện cột checkbox (th + td)
  document.querySelectorAll(".task-cancel-col").forEach(el => {
    el.style.display = __taskCancelMode ? "" : "none";
  });
}

function __bindTaskCancelControlsOnce() {
  if (__taskCancelBound) return;
  __taskCancelBound = true;

  const btnMode = document.getElementById("btnTaskCancelMode");
  const btnConfirm = document.getElementById("btnTaskCancelConfirm");
  const btnExit = document.getElementById("btnTaskCancelExit");
  const chkShowCancelled = document.getElementById("chkShowCancelledTasks");
  const table = document.getElementById("taskHistoryTable");

  if (btnMode) btnMode.onclick = () => __setTaskCancelMode(true);
  if (btnExit) btnExit.onclick = () => __setTaskCancelMode(false);
  if (chkShowCancelled) chkShowCancelled.onchange = () => __renderTaskHistory();

  if (btnConfirm) {
    btnConfirm.onclick = async () => {
      if (!__taskSelectedIds.size) {
        alert("Chưa chọn nhiệm vụ nào để hủy.");
        return;
      }

      const reason = prompt("Lý do hủy (tuỳ chọn):", "") || "";

      try {
        const ids = Array.from(__taskSelectedIds);
        await api("/api/tasks/supervisor/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids, reason })
        });

        alert(`Đã hủy ${ids.length} nhiệm vụ.`);
        __setTaskCancelMode(false);
        loadTaskHistory();
      } catch (e) {
        alert(e.error || "Lỗi huỷ nhiệm vụ");
      }
    };
  }

  // Click trong bảng để chọn/deselect (khi đang ở cancel mode)
  if (table) {
    table.addEventListener("click", (ev) => {
      if (!__taskCancelMode) return;

      const cb = ev.target.closest(".task-cancel-checkbox");
      if (cb) {
        const id = String(cb.dataset.id || "");
        if (!id) return;
        if (cb.disabled) return;

        if (cb.checked) __taskSelectedIds.add(id);
        else __taskSelectedIds.delete(id);

        __updateTaskCancelUI();
        return;
      }

      const tr = ev.target.closest("tbody tr");
      if (!tr) return;

      const id = String(tr.dataset.taskId || "");
      if (!id) return;

      if (String(tr.dataset.cancelled || "") === "true") return;

      if (__taskSelectedIds.has(id)) __taskSelectedIds.delete(id);
      else __taskSelectedIds.add(id);

      // sync checkbox
      const cb2 = tr.querySelector(".task-cancel-checkbox");
      if (cb2) cb2.checked = __taskSelectedIds.has(id);

      __updateTaskCancelUI();
    });
  }

  __updateTaskCancelUI();
}

function __renderTaskHistory() {
  const tb = document.querySelector("#taskHistoryTable tbody");
  if (!tb) return;

  const showCancelled = !!document.getElementById("chkShowCancelledTasks")?.checked;

  tb.innerHTML = "";

  const items = Array.isArray(__taskHistoryItems) ? __taskHistoryItems : [];
  const filtered = showCancelled ? items : items.filter(r => !__isTaskCancelled(r));

  filtered.forEach(r => {
    const id = String(r.id || "");
    const cancelled = __isTaskCancelled(r);

    const tr = document.createElement("tr");
    tr.dataset.taskId = id;
    tr.dataset.cancelled = cancelled ? "true" : "false";

    // row background by status
    if (cancelled) tr.classList.add("task-status-cancelled");
    else if (String(r.isDone || "").toUpperCase() === "TRUE") tr.classList.add("task-status-done");
    else tr.classList.add("task-status-pending");


    const cancelInfo = cancelled
      ? `Đã hủy lúc: ${r.cancelledAt || ""}\nLý do: ${r.cancelReason || ""}`
      : "";

    const doneCell = cancelled
      ? `<span title="${cancelInfo.replace(/"/g, "'")}">🚫 Đã hủy</span>`
      : (r.isDone === "TRUE" ? "✔" : "❌");

    // checkbox chỉ hiện trong cancel mode (ẩn bằng .task-cancel-col)
    const checkboxCell = `
      <td class="task-cancel-col" style="display:none;">
        <input
          type="checkbox"
          class="task-cancel-checkbox"
          data-id="${id}"
          ${__taskSelectedIds.has(id) ? "checked" : ""}
          ${cancelled ? "disabled" : ""}
          title="${cancelled ? cancelInfo.replace(/"/g, "'") : "Chọn để hủy"}"
        />
      </td>
    `;
    const empName = __TASK_EMP_MAP.get(String(r.employeeId || "")) || r.employeeId || "";
    tr.innerHTML = `
      ${checkboxCell}
      <td>${formatDateDisplay(r.date)}</td>
      <td title="${escapeHtml(String(r.employeeId || ""))}">${escapeHtml(empName)}</td>
      <td>${r.line || ""}</td>
      <td>${r.shiftName || ""}</td>
      <td style="${cancelled ? "text-decoration:line-through; opacity:0.7;" : ""}" title="${cancelInfo.replace(/"/g, "'")}">${r.task || ""}</td>
      <td>${doneCell}</td>
      <td>${r.createdAt || ""}</td>
    `;

    tb.appendChild(tr);
  });
}

async function loadTaskHistory() {
  try {
    // Bind controls 1 lần (nút bật/tắt cancel mode, confirm, show cancelled...)
    __bindTaskCancelControlsOnce();

    const data = await api("/api/tasks/supervisor/history");

    // Lưu data vào state dùng chung cho renderer mới
    __taskHistoryItems = Array.isArray(data.items) ? data.items : [];
    // ✅ sort mới -> cũ theo createdAt (fallback date)
    function __taskTs(t) {
      const c = (t && (t.createdAt || t.created_at)) ? String(t.createdAt || t.created_at).trim() : "";
      if (c) {
        // hỗ trợ "YYYY-MM-DD HH:mm:ss" và ISO
        const iso = c.includes("T") ? c : c.replace(" ", "T");
        const ts = Date.parse(iso);
        if (!Number.isNaN(ts)) return ts;
      }
      const d = t && t.date ? String(t.date).trim() : "";
      const ts2 = Date.parse(d);
      return Number.isNaN(ts2) ? 0 : ts2;
    }

    __taskHistoryItems.sort((a, b) => {
      const ta = __taskTs(a);
      const tb = __taskTs(b);
      if (tb !== ta) return tb - ta;

      // fallback ổn định nếu cùng timestamp
      const da = String(a.date || "");
      const db = String(b.date || "");
      if (db !== da) return db.localeCompare(da);

      return String(b.id || "").localeCompare(String(a.id || ""));
    });

    // Nếu đang ở cancel mode nhưng selected ids không còn tồn tại (do reload), dọn lại
    if (typeof __taskSelectedIds !== "undefined" && __taskSelectedIds?.size) {
      const idSet = new Set(__taskHistoryItems.map(r => String(r.id || "")));
      __taskSelectedIds.forEach(id => {
        if (!idSet.has(String(id))) __taskSelectedIds.delete(id);
      });
    }

    __renderTaskHistory();

    // Cập nhật UI cancel (đếm số đã chọn, ẩn/hiện cột checkbox...)
    __updateTaskCancelUI();

    // Dashboard (đồ thị)
    taskDashSetAll(__taskHistoryItems);
    taskDashInitOnce();

    // Render sau 1 frame để tránh canvas 0-size khi vừa chuyển tab
    requestAnimationFrame(() => taskDashRender());

  } catch (e) {
    console.error(e);

    // Fail-safe: vẫn init dashboard cho khỏi "đứng"
    __taskHistoryItems = [];
    try { __renderTaskHistory(); } catch (_) { }
    try { __updateTaskCancelUI(); } catch (_) { }

    taskDashSetAll([]);
    taskDashInitOnce();
    requestAnimationFrame(() => taskDashRender());
  }
}

function exportHandoverHistory() {
  // route backend: /api/supervisor + /lines/history/export
  window.location = "/api/supervisor/lines/history/export";
}
function triggerTimesheetUpload() {
  const inp = document.getElementById("tsFile");
  if (!inp) return;
  inp.click();

  inp.onchange = () => {
    if (!inp.files || !inp.files.length) return;
    importTimesheetFile(inp.files[0]);
    // reset để lần sau chọn lại cùng file vẫn triger được onchange
    inp.value = "";
  };
}

function showTimesheetImportResult(json) {
  alert(
    `Import xong.\n` +
    `Đã xoá ca cũ: ${json.deletedOld || 0}\n` +
    `Thêm mới: ${json.inserted || 0}\n` +
    `Bỏ qua (không map được mã ca): ${json.skippedNoMap || 0}\n` +
    `Bỏ qua (không xác định line hoặc không thuộc line giám sát): ${json.skippedNoLine || 0}\n` +
    `Bỏ qua (trùng ca): ${json.skippedOverlap || 0}`
  );
}

async function importTimesheetFile(file) {
  if (!file) {
    alert("Chưa chọn file");
    return;
  }

  const fd = new FormData();
  fd.append("file", file);

  try {
    const res = await fetch("/api/supervisor/schedule/import-timesheet", {
      method: "POST",
      body: fd,
    });

    if (!res.ok) {
      let err;
      try {
        err = await res.json();
      } catch {
        err = { error: "Lỗi import" };
      }
      alert(err.error || "Lỗi import");
      return;
    }

    const json = await res.json();
    showTimesheetImportResult(json);
    loadSchedule();
  } catch (e) {
    console.error(e);
    alert(e?.error || e?.message || "Lỗi import timesheet");
  }
}

async function importTimesheetFromApi() {
  try {
    const from = document.getElementById("scFrom")?.value || "";
    const to = document.getElementById("scTo")?.value || "";
    const line = document.getElementById("scLine")?.value || "";
    const employeeId = document.getElementById("scEmp")?.value || "";

    if (!from || !to) {
      alert("Thiếu khoảng ngày để lấy timesheet API");
      return;
    }

    const res = await fetch("/api/supervisor/schedule/import-timesheet-remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, line, employeeId }),
    });

    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (!res.ok || !json?.ok) {
      alert(json?.error || "Không lấy được dữ liệu từ timesheet API");
      return;
    }

    showTimesheetImportResult(json);
    loadSchedule();
  } catch (e) {
    console.error(e);
    alert(e?.error || e?.message || "Lỗi lấy timesheet API");
  }
}

function openPopupPhotoViewer(src) {
  const box = document.getElementById("popupPhotoViewer");
  const img = document.getElementById("popupPhotoViewerImg");
  if (!box || !img) return;

  img.src = src;
  box.style.display = "flex";
}

function closePopupPhotoViewer() {
  const box = document.getElementById("popupPhotoViewer");
  if (!box) return;
  box.style.display = "none";
}
// =========================
// PM REPORT - IMAGE VIEWER (Zoom / Prev / Next / Wheel zoom / Drag)
// Chỉ cần trong cell có <img class="pm-thumb" src="..."> là hoạt động
// =========================
(function pmReportImgViewerInitOnce() {
  if (window.__PM_IMG_VIEWER__) return;
  window.__PM_IMG_VIEWER__ = true;

  const box = document.getElementById("pmImgViewer");
  const imgEl = document.getElementById("pmImgViewerImg");
  const metaEl = document.getElementById("pmImgViewerMeta");
  const stripEl = document.getElementById("pmImgViewerStrip");
  const stageEl = document.getElementById("pmImgViewerStage");

  if (!box || !imgEl || !metaEl || !stripEl || !stageEl) return;

  let urls = [];
  let idx = 0;
  let thumbEls = [];
  let loadToken = 0;
  const preloadSet = new Set();

  // transform state
  let scale = 1;
  let tx = 0;
  let ty = 0;

  // drag
  let dragging = false;
  let startX = 0, startY = 0;
  let startTx = 0, startTy = 0;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function applyTransform() {
    imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  }

  function resetTransform() {
    scale = 1;
    tx = 0;
    ty = 0;
    applyTransform();
  }

  function setMeta() {
    metaEl.textContent = `${urls.length ? (idx + 1) : 0}/${urls.length || 0}`;
  }

  function setActiveThumb() {
    thumbEls.forEach((el, i) => {
      el.classList.toggle("is-active", i === idx);
    });
  }

  function preloadImage(url) {
    if (!url || preloadSet.has(url)) return;
    preloadSet.add(url);

    const im = new Image();
    im.decoding = "async";
    im.loading = "eager";
    im.src = url;
  }

  function preloadAround(index) {
    if (!urls.length) return;
    preloadImage(urls[index]);
    if (urls.length > 1) {
      preloadImage(urls[(index + 1) % urls.length]);
      preloadImage(urls[(index - 1 + urls.length) % urls.length]);
    }
  }

  function renderStrip() {
    stripEl.innerHTML = "";
    thumbEls = urls.map((u, i) => {
      const t = document.createElement("img");
      t.className = "pmviewer__thumb" + (i === idx ? " is-active" : "");
      t.src = u;
      t.alt = "thumb";
      t.onclick = () => openAt(i);
      stripEl.appendChild(t);
      preloadImage(u);
      return t;
    });
  }

  function fitToStage() {
    tx = 0;
    ty = 0;

    const sw = stageEl.clientWidth || 1;
    const sh = stageEl.clientHeight || 1;
    const iw = imgEl.naturalWidth || 1;
    const ih = imgEl.naturalHeight || 1;

    const s = Math.min(sw / iw, sh / ih);
    scale = clamp(s, 0.1, 6);
    applyTransform();
  }

  function openAt(i) {
    if (!urls.length) return;

    idx = clamp(i, 0, urls.length - 1);
    const nextUrl = urls[idx];

    setMeta();
    setActiveThumb();
    resetTransform();
    preloadAround(idx);

    const currentSrc = (imgEl.getAttribute("src") || "").trim();

    if (currentSrc === nextUrl) {
      if (imgEl.complete && imgEl.naturalWidth) {
        fitToStage();
      } else {
        const token = ++loadToken;
        imgEl.onload = () => {
          if (token !== loadToken) return;
          fitToStage();
        };
      }
      return;
    }

    const token = ++loadToken;
    imgEl.onload = () => {
      if (token !== loadToken) return;
      fitToStage();
    };

    imgEl.src = nextUrl;

    if (imgEl.complete && imgEl.naturalWidth) {
      fitToStage();
    }
  }

  function openViewer(list, startIndex = 0) {
    urls = Array.isArray(list) ? [...new Set(list.filter(Boolean))] : [];
    if (!urls.length) return;

    idx = clamp(startIndex, 0, urls.length - 1);

    box.classList.add("is-open");
    box.setAttribute("aria-hidden", "false");

    renderStrip();
    openAt(idx);
  }

  function closeViewer() {
    box.classList.remove("is-open");
    box.setAttribute("aria-hidden", "true");
    urls = [];
    idx = 0;
    thumbEls = [];
    stripEl.innerHTML = "";
    loadToken++;
    imgEl.onload = null;
    resetTransform();
    // không xóa imgEl.src để lần mở lại mượt hơn
  }

  function next() {
    if (urls.length) openAt((idx + 1) % urls.length);
  }

  function prev() {
    if (urls.length) openAt((idx - 1 + urls.length) % urls.length);
  }

  function zoom(delta, cx, cy) {
    const prevScale = scale;
    scale = clamp(scale + delta, 0.1, 6);

    const rect = stageEl.getBoundingClientRect();
    const x = cx - rect.left - rect.width / 2;
    const y = cy - rect.top - rect.height / 2;

    const k = scale / prevScale;
    tx = x - k * (x - tx);
    ty = y - k * (y - ty);

    applyTransform();
  }

  box.addEventListener("click", (e) => {
    const act = e.target?.dataset?.act;
    if (!act) return;

    if (act === "close") closeViewer();
    else if (act === "next") next();
    else if (act === "prev") prev();
    else if (act === "zoomin") {
      const r = stageEl.getBoundingClientRect();
      zoom(0.15, r.left + stageEl.clientWidth / 2, r.top + stageEl.clientHeight / 2);
    } else if (act === "zoomout") {
      const r = stageEl.getBoundingClientRect();
      zoom(-0.15, r.left + stageEl.clientWidth / 2, r.top + stageEl.clientHeight / 2);
    } else if (act === "fit") {
      fitToStage();
    }

    e.stopPropagation();
  });

  box.addEventListener("mousedown", (e) => {
    if (e.target === box) closeViewer();
  });

  document.addEventListener("keydown", (e) => {
    if (!box.classList.contains("is-open")) return;
    if (e.key === "Escape") closeViewer();
    if (e.key === "ArrowRight") next();
    if (e.key === "ArrowLeft") prev();
  });

  stageEl.addEventListener("wheel", (e) => {
    if (!box.classList.contains("is-open")) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.12 : 0.12;
    zoom(delta, e.clientX, e.clientY);
  }, { passive: false });

  imgEl.addEventListener("mousedown", (e) => {
    if (!box.classList.contains("is-open")) return;
    dragging = true;
    imgEl.classList.add("is-dragging");
    startX = e.clientX;
    startY = e.clientY;
    startTx = tx;
    startTy = ty;
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    tx = startTx + (e.clientX - startX);
    ty = startTy + (e.clientY - startY);
    applyTransform();
  });

  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    imgEl.classList.remove("is-dragging");
  });

  window.addEventListener("resize", () => {
    if (!box.classList.contains("is-open")) return;
    if (imgEl.complete && imgEl.naturalWidth) fitToStage();
  });

  document.addEventListener("click", (e) => {
    const thumb = e.target.closest("img.pm-thumb");
    if (!thumb) return;

    const table = thumb.closest("table.pmreport-table");
    if (!table) return;

    const cell = thumb.closest("td") || thumb.parentElement;
    if (!cell) return;

    const all = [...cell.querySelectorAll("img.pm-thumb")]
      .map(x => (x.getAttribute("src") || "").trim())
      .filter(Boolean);

    if (!all.length) return;

    const startIndex = Math.max(0, all.indexOf((thumb.getAttribute("src") || "").trim()));
    openViewer(all, startIndex);
  });

  window.pmOpenImgViewer = openViewer;
  window.pmCloseImgViewer = closeViewer;
})();

// ===================== LỊCH SỬ GIAO CA: FILTERS + EXPORT =====================
let HIST_ALL = [];
let HIST_META = { lines: [], employees: [], shifts: [] };
let HIST_EMP_MAP = new Map(); // employeeId -> name
let HIST_DEBOUNCE = null;

function qs(sel) { return document.querySelector(sel); }
function qsv(id) { const el = qs(id); return el ? (el.value || "").trim() : ""; }

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatMultilineHtml(s) {
  return escapeHtml(s).replace(/\r\n|\r|\n/g, "<br>");
}

function normalizeStr(s) {
  return String(s || "").toLowerCase().trim();
}

function dateInRange(dateStr, fromStr, toStr) {
  // dateStr kỳ vọng "YYYY-MM-DD" (excelDateToString đang trả dạng này)
  if (!dateStr) return true;
  if (fromStr && dateStr < fromStr) return false;
  if (toStr && dateStr > toStr) return false;
  return true;
}

async function histLoadMetaAndFillFilters() {
  // dùng chung meta với tab khác nếu bạn đã có, nhưng ở đây tự fetch luôn cho chắc
  const res = await fetch("/api/supervisor/schedule/meta");
  if (!res.ok) throw new Error("Không tải được schedule meta");
  HIST_META = await res.json();

  // map tên nhân viên
  HIST_EMP_MAP = new Map((HIST_META.employees || []).map(e => [String(e.id), String(e.name || e.id)]));

  // fill Line
  const selLine = qs("#histLine");
  if (selLine) {
    const keep = selLine.value;
    selLine.innerHTML = `<option value="">Tất cả</option>` +
      (HIST_META.lines || []).map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join("");
    selLine.value = keep;
  }

  // fill Employee
  const selEmp = qs("#histEmployee");
  if (selEmp) {
    const keep = selEmp.value;
    selEmp.innerHTML = `<option value="">Tất cả</option>` +
      (HIST_META.employees || []).map(e => {
        const id = String(e.id);
        const name = String(e.name || e.id);
        return `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`;
      }).join("");
    selEmp.value = keep;
  }

  // fill Shift
  const selShift = qs("#histShift");
  if (selShift) {
    const keep = selShift.value;
    const uniq = new Set();
    (HIST_META.shifts || []).forEach(s => {
      const name = String(s.name || "").trim();
      if (name) uniq.add(name);
    });
    const arr = Array.from(uniq);
    selShift.innerHTML = `<option value="">Tất cả</option>` +
      arr.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
    selShift.value = keep;
  }
}

async function histFetchAll() {
  const res = await fetch("/api/supervisor/lines/history");
  if (!res.ok) throw new Error("Không tải được lịch sử giao ca");
  const data = await res.json();
  HIST_ALL = Array.isArray(data.items) ? data.items : [];
}

function histRenderTable(items) {
  const tbody = qs("#tableHist tbody");
  if (!tbody) return;

  tbody.innerHTML = "";

  (items || []).forEach(r => {
    const tr = document.createElement("tr");

    const empName = HIST_EMP_MAP.get(String(r.employeeId)) || r.employeeId || "";
    const raw = (r.handoverContent || "");
    const firstLine = raw.split("\n")[0] || "";
    const summary = (firstLine.slice(0, 40) + (firstLine.length > 40 ? "..." : ""));

    tr.innerHTML = `
      <td>${escapeHtml(formatDateDisplay(r.date))}</td>
      <td>${escapeHtml(r.line || "")}</td>
      <td>${escapeHtml(empName)}</td>
      <td>${escapeHtml(r.shiftName || "")}</td>
      <td>${escapeHtml(r.submittedAt || "")}</td>
      <td>${escapeHtml(summary)}</td>
    `;

    tr.style.cursor = "pointer";
    tr.onclick = () => openHistDetail(r);

    tbody.appendChild(tr);
  });
}

function applyHistFilters() {
  const from = qsv("#histFromDate");
  const to = qsv("#histToDate");
  const line = qsv("#histLine");
  const empId = qsv("#histEmployee");
  const shift = qsv("#histShift");
  const kw = normalizeStr(qsv("#histKeyword"));

  const filtered = HIST_ALL.filter(r => {
    const dKey = normalizeDateKey(r.date); // đã có sẵn trong file
    if (!dateInRange(String(dKey || ""), from, to)) return false;
    if (line && String(r.line || "") !== line) return false;
    if (empId && String(r.employeeId || "") !== empId) return false;
    if (shift && String(r.shiftName || "") !== shift) return false;

    if (kw) {
      const empName = normalizeStr(HIST_EMP_MAP.get(String(r.employeeId)) || "");
      const hay = normalizeStr(r.handoverContent) + " " + empName;
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  histRenderTable(filtered);
}

function bindHistFilterEvents() {
  const ids = ["#histFromDate", "#histToDate", "#histLine", "#histEmployee", "#histShift"];
  ids.forEach(sel => {
    const el = qs(sel);
    if (!el) return;
    el.addEventListener("change", () => applyHistFilters());
  });

  const kw = qs("#histKeyword");
  if (kw) {
    kw.addEventListener("input", () => {
      clearTimeout(HIST_DEBOUNCE);
      HIST_DEBOUNCE = setTimeout(applyHistFilters, 250);
    });
  }
}

// gọi từ nút "Xóa lọc"
function resetHistFilters() {
  const set = (id, v) => { const el = qs(id); if (el) el.value = v; };
  set("#histFromDate", "");
  set("#histToDate", "");
  set("#histLine", "");
  set("#histEmployee", "");
  set("#histShift", "");
  set("#histKeyword", "");
  applyHistFilters();
}

// gọi từ nút "Xuất Excel"
function exportHandoverHistory() {
  // Nếu backend export của bạn đã hỗ trợ query, giữ nguyên để xuất theo filter.
  const params = new URLSearchParams();
  const add = (k, v) => { if (v) params.set(k, v); };

  add("from", qsv("#histFromDate"));
  add("to", qsv("#histToDate"));
  add("line", qsv("#histLine"));
  add("employeeId", qsv("#histEmployee"));
  add("shiftName", qsv("#histShift"));
  add("keyword", qsv("#histKeyword"));

  const qsStr = params.toString();
  window.location = "/api/supervisor/lines/history/export" + (qsStr ? `?${qsStr}` : "");
}

async function initHistTabFilters() {
  if (!qs("#tableHist")) return;

  await histLoadMetaAndFillFilters();
  await histFetchAll();
  bindHistFilterEvents();
  applyHistFilters();
  // ✅ Load biểu đồ tuần (mặc định: tuần hiện tại)
  await initHistWeekCharts();
}


// ===============================================================
// 📌 BIỂU ĐỒ TUẦN: CHECK-IN vs GIAO CA
// ===============================================================
let HIST_WEEK_LAST = null; // { weekStr, line, payload }

function getIsoWeekString(date = new Date()) {
  // return "YYYY-Www" (ISO week)
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // nearest Thu
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function formatRangeText(start, end) {
  if (!start || !end) return "—";
  const s = start.split("-"); // YYYY-MM-DD
  const e = end.split("-");
  return `${s[2]}/${s[1]}/${s[0]} → ${e[2]}/${e[1]}/${e[0]}`;
}

function histCanvasFit(canvas, cssHeight = null) {
  if (!canvas) return null;
  const dpr = window.devicePixelRatio || 1;

  // Nếu canvas chưa có kích thước hiển thị, lấy từ parent
  const parent = canvas.parentElement;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(10, Math.floor(rect.width || parent?.clientWidth || 600));
  const hCss = Math.max(10, Math.floor((cssHeight ?? rect.height) || 280));

  canvas.style.width = w + "px";
  canvas.style.height = hCss + "px";
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(hCss * dpr);

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // vẽ theo đơn vị CSS px
  return { ctx, w, h: hCss };
}

const drawValueLabel = (x, y, val, color) => {
  // nếu muốn 0 không hiện thì bật dòng dưới:
  // if (!val) return;

  const text = String(val);
  ctx.save();
  ctx.font = "600 11px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // đặt label phía trên điểm, nếu sát mép trên thì đặt xuống dưới
  const offset = (y < padT + 16) ? 14 : -12;
  const tx = x;
  const ty = y + offset;

  // background nhỏ để dễ đọc
  const paddingX = 6, paddingY = 4;
  const tw = ctx.measureText(text).width;
  const bw = tw + paddingX * 2;
  const bh = 11 + paddingY * 2;

  ctx.globalAlpha = 0.85;
  ctx.fillStyle = "rgba(255,255,255,0.9)"; // nền trắng nhẹ
  ctx.beginPath();
  const r = 7;
  const bx = tx - bw / 2, by = ty - bh / 2;
  ctx.moveTo(bx + r, by);
  ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
  ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
  ctx.arcTo(bx, by + bh, bx, by, r);
  ctx.arcTo(bx, by, bx + bw, by, r);
  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.fillStyle = color;   // cho label cùng màu line
  ctx.fillText(text, tx, ty);

  ctx.restore();
};

function histDrawLineChart(canvas, labels, seriesA, seriesB) {
  const fit = histCanvasFit(canvas, 280);
  if (!fit) return;
  const { ctx, w, h } = fit;

  // ---------- helpers ----------
  const toNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const ensureLen = (arr, n) => Array.from({ length: n }, (_, i) => toNum(arr?.[i]));

  const getTheme = () => {
    // ưu tiên CSS variables nếu có, fallback màu cố định
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const a = (cs.getPropertyValue("--hist-a") || "").trim() || "#2563eb";      // Check-in
    const b = (cs.getPropertyValue("--hist-b") || "").trim() || "#f97316";      // Giao ca
    const grid = (cs.getPropertyValue("--hist-grid") || "").trim() || "rgba(15,23,42,0.14)";
    const axis = (cs.getPropertyValue("--hist-axis") || "").trim() || "rgba(15,23,42,0.55)";
    const text = (cs.getPropertyValue("--hist-text") || "").trim() || "rgba(15,23,42,0.85)";
    const labelBg = (cs.getPropertyValue("--hist-label-bg") || "").trim() || "rgba(255,255,255,0.92)";
    return { a, b, grid, axis, text, labelBg };
  };

  const niceMax = (maxV) => {
    if (maxV <= 0) return 1;
    const exp = Math.floor(Math.log10(maxV));
    const base = Math.pow(10, exp);
    const m = maxV / base;
    let step;
    if (m <= 1) step = 1;
    else if (m <= 2) step = 2;
    else if (m <= 5) step = 5;
    else step = 10;
    return step * base;
  };

  // ---------- sanitize data ----------
  const n = Math.max(
    0,
    Array.isArray(labels) ? labels.length : 0,
    Array.isArray(seriesA) ? seriesA.length : 0,
    Array.isArray(seriesB) ? seriesB.length : 0
  );

  const labs = n > 0 ? Array.from({ length: n }, (_, i) => String(labels?.[i] ?? "")) : [];
  const A = ensureLen(seriesA, n);
  const B = ensureLen(seriesB, n);

  // ---------- layout ----------
  ctx.clearRect(0, 0, w, h);

  const padL = 44, padR = 14, padT = 16, padB = 36;
  const plotW = Math.max(10, w - padL - padR);
  const plotH = Math.max(10, h - padT - padB);

  const theme = getTheme();

  const maxV = Math.max(0, ...A, ...B);
  const yMax = niceMax(Math.ceil(maxV * 1.12));

  const xAt = (i) => (n <= 1 ? padL + plotW / 2 : padL + (plotW * i) / (n - 1));
  const yAt = (v) => padT + plotH - (plotH * v) / Math.max(1, yMax);

  // label step (đỡ rối trên mobile / nhiều điểm)
  const labelStep = (() => {
    if (n <= 0) return 1;
    if (w < 420) return Math.max(1, Math.ceil(n / 7));   // mobile: tối đa ~7 nhãn
    return Math.max(1, Math.ceil(n / 10));               // desktop: tối đa ~10 nhãn
  })();

  const drawValueLabel = (x, y, val, color) => {
    // Nếu muốn 0 không hiện, bật dòng dưới:
    // if (!val) return;

    const text = String(val);
    ctx.save();

    ctx.font = "600 11px system-ui, -apple-system, Segoe UI, Roboto, Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // đặt label phía trên điểm, nếu sát mép trên thì đặt xuống dưới
    const offset = (y < padT + 16) ? 14 : -12;
    const tx = x;
    const ty = y + offset;

    const paddingX = 6, paddingY = 4;
    const tw = ctx.measureText(text).width;
    const bw = tw + paddingX * 2;
    const bh = 11 + paddingY * 2;

    // clamp để không bị out khỏi canvas
    const clampedX = Math.min(Math.max(tx, bw / 2 + 2), w - bw / 2 - 2);
    const clampedY = Math.min(Math.max(ty, bh / 2 + 2), h - bh / 2 - 2);

    // background pill
    const bx = clampedX - bw / 2;
    const by = clampedY - bh / 2;
    const r = 7;

    ctx.globalAlpha = 1;
    ctx.fillStyle = theme.labelBg;
    ctx.beginPath();
    ctx.moveTo(bx + r, by);
    ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
    ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
    ctx.arcTo(bx, by + bh, bx, by, r);
    ctx.arcTo(bx, by, bx + bw, by, r);
    ctx.closePath();
    ctx.fill();

    // text
    ctx.fillStyle = color;
    ctx.fillText(text, clampedX, clampedY);

    ctx.restore();
  };

  // ---------- grid + axes ----------
  ctx.save();
  ctx.lineWidth = 1;

  // y grid
  const ticks = 4;
  ctx.font = "12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.fillStyle = theme.text;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= ticks; i++) {
    const v = Math.round((yMax / ticks) * i);
    const y = padT + plotH - (plotH * i) / ticks;

    ctx.strokeStyle = theme.grid;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillText(String(v), padL - 8, y);
  }

  // x labels (ngày)
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const maxXLabels = 7;
  const xStep = n <= maxXLabels ? 1 : Math.ceil(n / maxXLabels);

  for (let i = 0; i < n; i += xStep) {
    const x = xAt(i);
    ctx.fillStyle = theme.text;
    ctx.fillText(labs[i] || "", x, padT + plotH + 10);
  }
  if (n > 1 && (n - 1) % xStep !== 0) {
    ctx.fillText(labs[n - 1] || "", xAt(n - 1), padT + plotH + 10);
  }

  // axes
  ctx.strokeStyle = theme.axis;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();
  ctx.restore();

  if (!n) {
    ctx.save();
    ctx.fillStyle = theme.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 13px system-ui, -apple-system, Segoe UI, Roboto, Arial";
    ctx.fillText("Không có dữ liệu", w / 2, h / 2);
    ctx.restore();
    return;
  }

  // ---------- series A (Check-in) ----------
  ctx.save();
  ctx.strokeStyle = theme.a;
  ctx.fillStyle = theme.a;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(A[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(A[i]);
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();

    if (i % labelStep === 0 || i === n - 1) {
      drawValueLabel(x, y, A[i], theme.a);
    }
  }
  ctx.restore();

  // ---------- series B (Giao ca) ----------
  ctx.save();
  ctx.strokeStyle = theme.b;
  ctx.fillStyle = theme.b;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(B[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(B[i]);
    ctx.beginPath();
    ctx.rect(x - 3.2, y - 3.2, 6.4, 6.4);
    ctx.fill();

    if (i % labelStep === 0 || i === n - 1) {
      drawValueLabel(x, y, B[i], theme.b);
    }
  }
  ctx.restore();

  // ---------- legend (top-right) ----------
  ctx.save();
  const lx = padL + plotW - 8;
  const ly = padT + 8;

  ctx.font = "12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.text;

  // A
  ctx.strokeStyle = theme.a;
  ctx.fillStyle = theme.a;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(lx - 118, ly);
  ctx.lineTo(lx - 86, ly);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(lx - 102, ly, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = theme.text;
  ctx.fillText("Check-in", lx, ly);

  // B
  const ly2 = ly + 18;
  ctx.strokeStyle = theme.b;
  ctx.fillStyle = theme.b;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(lx - 118, ly2);
  ctx.lineTo(lx - 86, ly2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.rect(lx - 105, ly2 - 3.2, 6.4, 6.4);
  ctx.fill();
  ctx.fillStyle = theme.text;
  ctx.fillText("Giao ca", lx, ly2);

  ctx.restore();
}

function histDrawDonut(canvas, a, b) {
  const fit = histCanvasFit(canvas, 260);
  if (!fit) return;
  const { ctx, w, h } = fit;

  // ---------- helpers ----------
  const toNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const getTheme = () => {
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const aC = (cs.getPropertyValue("--hist-a") || "").trim() || "#2563eb";
    const bC = (cs.getPropertyValue("--hist-b") || "").trim() || "#f97316";
    const bg = (cs.getPropertyValue("--hist-ring") || "").trim() || "rgba(15,23,42,0.10)";
    const text = (cs.getPropertyValue("--hist-text") || "").trim() || "rgba(15,23,42,0.85)";
    return { aC, bC, bg, text };
  };

  // ---------- sanitize ----------
  const A = Math.max(0, toNum(a));
  const B = Math.max(0, toNum(b));
  const total = A + B;

  // ---------- layout ----------
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2 + 6;
  const r = Math.min(w, h) * 0.32;
  const thickness = Math.max(14, r * 0.36);
  const start = -Math.PI / 2;

  const theme = getTheme();

  // background ring
  ctx.save();
  ctx.strokeStyle = theme.bg;
  ctx.lineWidth = thickness;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  if (total > 0) {
    const aAngle = (A / total) * Math.PI * 2;

    // slice A
    ctx.save();
    ctx.strokeStyle = theme.aC;
    ctx.lineWidth = thickness;
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + aAngle);
    ctx.stroke();
    ctx.restore();

    // slice B (dashed để phân biệt)
    ctx.save();
    ctx.strokeStyle = theme.bC;
    ctx.lineWidth = thickness;
    ctx.lineCap = "round";
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, start + aAngle, start + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // center text
  const pctA = total > 0 ? Math.round((A / total) * 100) : 0;
  const pctB = total > 0 ? 100 - pctA : 0;

  ctx.save();
  ctx.fillStyle = theme.text;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.font = "700 16px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.fillText("Tổng tuần", cx, cy - 14);

  ctx.font = "12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.fillText(`Check-in: ${A} (${pctA}%)`, cx, cy + 6);
  ctx.fillText(`Giao ca: ${B} (${pctB}%)`, cx, cy + 22);

  ctx.restore();
}

async function initHistWeekCharts() {
  if (!qs("#histLineChart") || !qs("#histDonutChart") || !qs("#histWeek")) return;

  const weekInput = qs("#histWeek");
  if (!weekInput.value) weekInput.value = getIsoWeekString(new Date());

  // đổi tuần thì tự load
  weekInput.addEventListener("change", () => histLoadWeekCharts());

  // đổi line filter thì tự load (để chart match filter)
  const lineSel = qs("#histLine");
  if (lineSel) lineSel.addEventListener("change", () => histLoadWeekCharts());

  // load lần đầu
  await histLoadWeekCharts();

  // responsive redraw
  window.addEventListener("resize", () => {
    if (!HIST_WEEK_LAST) return;
    const { payload } = HIST_WEEK_LAST;
    if (!payload?.days) return;
    histRenderWeekCharts(payload);
  });
}

// gọi từ nút "Xem biểu đồ" ở HTML
async function histLoadWeekCharts() {
  try {
    const weekStr = qsv("#histWeek") || getIsoWeekString(new Date());
    const line = qsv("#histLine") || ""; // filter theo dropdown Line (Tất cả -> "")
    const params = new URLSearchParams();
    params.set("week", weekStr);
    if (line) params.set("line", line);

    const payload = await api(`/api/supervisor/lines/weekly-stats?${params.toString()}`);

    HIST_WEEK_LAST = { weekStr, line, payload };

    const rangeEl = qs("#histWeekRangeText");
    if (rangeEl && payload?.range) {
      rangeEl.textContent = formatRangeText(payload.range.start, payload.range.end);
    }

    histRenderWeekCharts(payload);
  } catch (e) {
    console.error(e);
    const rangeEl = qs("#histWeekRangeText");
    if (rangeEl) rangeEl.textContent = "Không tải được biểu đồ tuần";
  }
}

function histRenderWeekCharts(payload) {
  const lineCanvas = qs("#histLineChart");
  const donutCanvas = qs("#histDonutChart");
  if (!lineCanvas || !donutCanvas) return;

  const days = Array.isArray(payload?.days) ? payload.days : [];
  const labels = days.map(d => {
    const ds = String(d?.date || "");
    if (!ds) return "";
    const p = ds.split("-");
    return `${p[2]}/${p[1]}`; // dd/MM
  });

  const checkins = days.map(d => Number(d?.checkins || 0));
  const handovers = days.map(d => Number(d?.handovers || 0));

  histDrawLineChart(lineCanvas, labels, checkins, handovers);

  const totA = Number(payload?.totals?.checkins || checkins.reduce((a, b) => a + b, 0));
  const totB = Number(payload?.totals?.handovers || handovers.reduce((a, b) => a + b, 0));

  histDrawDonut(donutCanvas, totA, totB);
}

function isIOSDevice() {
  try {
    return /iphone|ipad|ipod/i.test(navigator.userAgent || "");
  } catch {
    return false;
  }
}

function isStandalonePWA() {
  try {
    return !!(window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)')?.matches);
  } catch {
    return false;
  }
}

// ===========================
// 🔔 PUSH NOTIFICATIONS (Supervisor)
// ===========================
async function initPushNotifications() {
  try {
    if (!window.isSecureContext) return;
    if (!("serviceWorker" in navigator)) return;
    if (!("PushManager" in window) || typeof Notification === "undefined") return;
    if (isIOSDevice() && !isStandalonePWA()) return;

    try {
      await navigator.serviceWorker.register("/sw.js");
    } catch (e) {
      console.warn("SW register failed:", e);
    }

    const permission = Notification.permission;

    if (permission === "denied") return;

    if (permission === "default") {
      return;
    }

    if (permission === "granted") {
      await subscribePush();
    }
  } catch (err) {
    console.error("Push init error", err);
  }
}

async function subscribePush() {
  try {
    const reg = await navigator.serviceWorker.ready;

    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(
        "BA7SyHg0N2sEZ5oCcfSQ7A7hPdjgVs41TYf-s7ahUr__hwNjfScBUiF47xKkWtpvQS10WFG2JYxWEJShBu-9sNk"
      ),
    });

    // giống employee: save subscription lên server
    const res = await fetch("/api/tasks/push/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub),
    });

    if (!res.ok) {
      console.warn("Push save failed:", await res.text());
    }
  } catch (e) {
    console.error("subscribePush error:", e);
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

// ===============================================================
// 📌 KHỞI ĐỘNG
// ===============================================================
(async () => {
  await loadMe();
  await initPushNotifications();
  // Weekly tasks widget ...
  try {
    await loadScriptOnce('/public/function/weeklyTasksWidget.js', 'weeklyTasksWidgetScript');
    if (window.initWeeklyTasksWidget) {
      await window.initWeeklyTasksWidget({ mountId: 'weeklyTasksWidget' });
    }
  } catch (e) {
    console.error('weekly widget:', e);
  }

  // ✅ Init filter + load data cho tab lịch sử giao ca (fill dropdown)
  await initHistTabFilters();

  // ❗Nếu bạn dùng initHistTabFilters() thì KHÔNG cần loadHistAll() nữa
  // vì histFetchAll + applyHistFilters sẽ render table.

  await loadAdj();
  await initScheduleFilters();
  setupScheduleModeButtons();
  await initTaskTab();
  await loadSchedule();
  attachDeleteEvents();
})();


// ===============================================================
// 📊 TASK DASHBOARD (Supervisor > Tab "Giao nhiệm vụ")
// - Không dùng thư viện ngoài (vẽ trực tiếp canvas)
// - Dữ liệu lấy từ /api/tasks/supervisor/history
// ===============================================================
let __TASK_ALL = [];
let __TASK_DASH_BOUND = false;
let __TASK_TREND_MODE = "daily"; // daily | weekly
let __TASK_RESIZE_T = null;
let __TASK_EMP_MAP = new Map(); // employeeId -> name

function taskDashSetAll(items) {
  __TASK_ALL = Array.isArray(items) ? items : [];
}

function taskDashEls() {
  return {
    from: document.getElementById("taskFromDate"),
    to: document.getElementById("taskToDate"),
    line: document.getElementById("taskLineFilter"),
    emp: document.getElementById("taskEmployeeFilter"),
    shift: document.getElementById("taskShiftFilter"),
    status: document.getElementById("taskStatusFilter"),
    kw: document.getElementById("taskKeyword"),
    reset: document.getElementById("btnTaskResetFilters"),
    btnDaily: document.getElementById("taskTrendDaily"),
    btnWeekly: document.getElementById("taskTrendWeekly"),
    cDonut: document.getElementById("taskDashDonut"),
    cShift: document.getElementById("taskDashShift"),
    cTrend: document.getElementById("taskDashTrend"),
  };
}

function taskDashInitOnce() {
  if (__TASK_DASH_BOUND) return;
  const el = taskDashEls();
  // Không có dashboard DOM → bỏ qua
  if (!el.from || !el.cDonut || !el.cTrend) return;


  // Init checkbox dropdowns for multi-select filters
  taskInitMultiDropdown(el.line);
  taskInitMultiDropdown(el.emp);
  taskInitMultiDropdown(el.shift);
  taskInitMultiDropdown(el.status);
  const rerender = () => taskDashRender();

  const onChange = () => {
    // debounce nhẹ
    clearTimeout(__TASK_RESIZE_T);
    __TASK_RESIZE_T = setTimeout(rerender, 180);
  };

  [el.from, el.to, el.line, el.emp, el.shift, el.status].forEach(x => {
    if (!x) return;
    x.addEventListener("change", onChange);
  });
  if (el.kw) el.kw.addEventListener("input", onChange);

  if (el.reset) {
    el.reset.addEventListener("click", () => {
      if (el.from) el.from.value = "";
      if (el.to) el.to.value = "";
      if (el.line) taskClearSelect(el.line);
      if (el.emp) taskClearSelect(el.emp);
      if (el.shift) taskClearSelect(el.shift);
      if (el.status) taskClearSelect(el.status);
      if (el.kw) el.kw.value = "";
      taskDashRender();
    });
  }

  if (el.btnDaily) {
    el.btnDaily.addEventListener("click", () => {
      __TASK_TREND_MODE = "daily";
      el.btnDaily.classList.add("is-active");
      if (el.btnWeekly) el.btnWeekly.classList.remove("is-active");
      taskDashRender();
    });
  }
  if (el.btnWeekly) {
    el.btnWeekly.addEventListener("click", () => {
      __TASK_TREND_MODE = "weekly";
      el.btnWeekly.classList.add("is-active");
      if (el.btnDaily) el.btnDaily.classList.remove("is-active");
      taskDashRender();
    });
  }

  window.addEventListener("resize", () => {
    clearTimeout(__TASK_RESIZE_T);
    __TASK_RESIZE_T = setTimeout(rerender, 200);
  });

  __TASK_DASH_BOUND = true;
}

function taskNormalizeISO(d) {
  // reuse normalizeDateKey if exists
  try { return normalizeDateKey(d); } catch { }
  if (!d) return "";
  const s = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // dd/mm/yyyy
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("/");
    return `${yyyy}-${mm}-${dd}`;
  }
  // dd-mm-yyyy
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("-");
    return `${yyyy}-${mm}-${dd}`;
  }
  return s;
}

function taskIsDone(r) {
  return String(r?.isDone || "").toUpperCase() === "TRUE";
}

function taskIsCarry(r) {
  return String(r?.carryToNext || "").toUpperCase() === "TRUE";
}

function taskIsOverdue(r, todayISO) {
  const d = taskNormalizeISO(r?.date);
  if (!d) return false;
  return !taskIsDone(r) && d < todayISO;
}

function taskGetSelectedValues(selectEl) {
  if (!selectEl) return [];
  const opts = Array.from(selectEl.selectedOptions || []);
  return opts.map(o => String(o.value || "").trim()).filter(v => v !== "");
}

function taskClearSelect(selectEl) {
  if (!selectEl) return;
  Array.from(selectEl.options || []).forEach(o => { o.selected = false; });
  try { selectEl.value = ""; } catch { }
}

/**
 * Build a checkbox dropdown UI bound to a hidden <select multiple>.
 * Markup expected:
 *  <select id="X" multiple style="display:none"></select>
 *  <div class="multi-dd" data-select="X">...</div>
 */
function taskInitMultiDropdown(selectEl) {
  if (!selectEl || !selectEl.multiple) return;

  const dd = document.querySelector(`.multi-dd[data-select="${selectEl.id}"]`);
  if (!dd) return;
  if (dd.__bound) return;
  dd.__bound = true;

  const btn = dd.querySelector(".multi-dd-btn");
  const text = dd.querySelector(".multi-dd-text");
  const panel = dd.querySelector(".multi-dd-panel");
  if (!btn || !text || !panel) return;

  function renderOptions() {
    const selected = new Set(taskGetSelectedValues(selectEl));

    const opts = Array.from(selectEl.options || []);
    // Exclude the empty "Tất cả" option from checkbox list; we treat "none selected" as All.
    const real = opts.filter(o => String(o.value || "").trim() !== "");

    panel.innerHTML = real.map(o => {
      const val = String(o.value || "").trim();
      const lab = String(o.textContent || o.label || val).trim();
      const checked = selected.has(val) ? "checked" : "";
      return `
        <label class="multi-dd-opt">
          <input type="checkbox" data-val="${escapeHtml(val)}" ${checked}>
          <span>${escapeHtml(lab)}</span>
        </label>
      `;
    }).join("");

    if (!real.length) {
      panel.innerHTML = `<div class="multi-dd-opt multi-dd-muted">Không có lựa chọn</div>`;
    }

    updateText();
  }

  function updateText() {
    const vals = taskGetSelectedValues(selectEl);
    if (!vals.length) {
      text.textContent = "Tất cả";
      return;
    }
    // show up to 2 labels then +n
    const labelByVal = new Map(Array.from(selectEl.options || []).map(o => [String(o.value || "").trim(), String(o.textContent || "").trim()]));
    const labels = vals.map(v => labelByVal.get(v) || v).filter(Boolean);
    if (labels.length <= 2) text.textContent = labels.join(", ");
    else text.textContent = `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
  }

  function open() {
    dd.classList.add("is-open");
    btn.setAttribute("aria-expanded", "true");
  }
  function close() {
    dd.classList.remove("is-open");
    btn.setAttribute("aria-expanded", "false");
  }
  function toggle() {
    dd.classList.contains("is-open") ? close() : open();
  }

  btn.addEventListener("click", (e) => {
    e.preventDefault();
    toggle();
  });

  // Click outside closes
  document.addEventListener("mousedown", (e) => {
    if (!dd.classList.contains("is-open")) return;
    if (dd.contains(e.target)) return;
    close();
  });

  // Checkbox change -> update select selections -> trigger select change
  panel.addEventListener("change", (e) => {
    const cb = e.target;
    if (!(cb instanceof HTMLInputElement)) return;
    const val = String(cb.dataset.val || "").trim();
    if (!val) return;

    const opt = Array.from(selectEl.options || []).find(o => String(o.value || "").trim() === val);
    if (!opt) return;

    opt.selected = cb.checked;

    // Fire change so charts rerender
    selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    updateText();
  });

  // When the underlying select changes (e.g., options are refilled), re-render UI
  selectEl.addEventListener("change", () => {
    // Keep checkbox states in sync (do not rebuild if same options count)
    // safest: rebuild
    renderOptions();
  });

  // Initial render
  renderOptions();
}

function taskApplyFilters(items) {
  const el = taskDashEls();

  const from = el.from?.value || "";
  const to = el.to?.value || "";
  const lines = taskGetSelectedValues(el.line);
  const emps = taskGetSelectedValues(el.emp);
  const shifts = taskGetSelectedValues(el.shift);
  const statuses = taskGetSelectedValues(el.status);
  const kw = (el.kw?.value || "").trim().toLowerCase();

  const todayISO = new Date().toISOString().slice(0, 10);

  return items.filter(r => {
    const dateISO = taskNormalizeISO(r.date);
    if (from && (!dateISO || dateISO < from)) return false;
    if (to && (!dateISO || dateISO > to)) return false;

    if (lines.length && !lines.includes(String(r.line))) return false;
    if (emps.length && !emps.includes(String(r.employeeId))) return false;
    if (shifts.length && !shifts.includes(String(r.shiftName || "").trim())) return false;

    const done = taskIsDone(r);
    const overdue = taskIsOverdue(r, todayISO);
    const pending = !done && !overdue;

    if (statuses.length) {
      const ok =
        (statuses.includes("done") && done) ||
        (statuses.includes("overdue") && overdue) ||
        (statuses.includes("pending") && pending);
      if (!ok) return false;
    }
    if (kw) {
      const t = String(r.task || "").toLowerCase();
      if (!t.includes(kw)) return false;
    }
    return true;
  });
}

function taskFillSelect(selectEl, values, keepValue = true) {
  if (!selectEl) return;

  const isMulti = !!selectEl.multiple;
  let prevMulti = [];
  let prevSingle = "";

  if (keepValue) {
    if (isMulti) prevMulti = taskGetSelectedValues(selectEl);
    else prevSingle = (selectEl.value || "");
  }

  const opts = ['<option value="">Tất cả</option>'].concat(
    values.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`)
  );
  selectEl.innerHTML = opts.join("");

  if (!keepValue) return;

  if (isMulti) {
    const keep = new Set(prevMulti.filter(v => values.includes(v)));
    Array.from(selectEl.options || []).forEach(o => {
      o.selected = keep.has(String(o.value));
    });
    // notify dropdown UI
    selectEl.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    if (prevSingle && values.includes(prevSingle)) selectEl.value = prevSingle;
  }
}

function taskFillSelectKV(selectEl, options, keepValue = true) {
  if (!selectEl) return;

  const isMulti = !!selectEl.multiple;
  let prevMulti = [];
  let prevSingle = "";

  if (keepValue) {
    if (isMulti) prevMulti = taskGetSelectedValues(selectEl);
    else prevSingle = (selectEl.value || "");
  }

  const opts = ['<option value="">Tất cả</option>'].concat(
    (options || []).map(o => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
  );
  selectEl.innerHTML = opts.join("");

  if (!keepValue) return;

  if (isMulti) {
    const values = new Set((options || []).map(o => String(o.value)));
    const keep = new Set(prevMulti.filter(v => values.has(v)));
    Array.from(selectEl.options || []).forEach(o => {
      o.selected = keep.has(String(o.value));
    });
    selectEl.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    const values = new Set((options || []).map(o => String(o.value)));
    if (prevSingle && values.has(prevSingle)) selectEl.value = prevSingle;
  }
}

function taskUpdateFilterOptions(allItems) {
  const el = taskDashEls();
  if (!el.line || !el.emp || !el.shift) return;

  const lines = Array.from(new Set(allItems.map(r => String(r.line || "").trim()).filter(Boolean))).sort();
  const shifts = Array.from(new Set(allItems.map(r => String((r.shiftName || "")).trim()).filter(Boolean))).sort();

  const empIds = Array.from(new Set(allItems.map(r => String(r.employeeId || "").trim()).filter(Boolean))).sort();
  const empOptions = empIds.map(id => ({
    value: id,
    label: (__TASK_EMP_MAP.get(id) || id)
  }));

  taskFillSelect(el.line, lines);
  taskFillSelect(el.shift, shifts);
  taskFillSelectKV(el.emp, empOptions);
}

function canvasFit(canvas) {
  const wrap = canvas?.parentElement;
  if (!canvas || !wrap) return null;
  const rect = wrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(240, Math.floor(rect.width));
  const h = Math.max(180, Math.floor(rect.height));
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

function measureAndTruncate(ctx, text, maxWidth) {
  const s = String(text ?? "");
  if (!s) return "";
  if (ctx.measureText(s).width <= maxWidth) return s;
  const ell = "…";
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const t = s.slice(0, mid) + ell;
    if (ctx.measureText(t).width <= maxWidth) lo = mid + 1;
    else hi = mid;
  }
  return s.slice(0, Math.max(0, lo - 1)) + ell;
}

function pathRoundRect(ctx, x, y, w, h, r) {
  const rr = clamp(r, 0, Math.min(w, h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawNoData(ctx, w, h, text = "Không có dữ liệu") {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 14px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2);
}

function drawDonut(canvas, done, pending, overdue) {
  const fit = canvasFit(canvas);
  if (!fit) return;
  const { ctx, w, h } = fit;

  const total = done + pending + overdue;
  if (!total) return drawNoData(ctx, w, h, "0 nhiệm vụ");

  ctx.clearRect(0, 0, w, h);

  const cx = w / 2, cy = h / 2;
  const r = Math.min(w, h) * 0.34;
  const thick = clamp(r * 0.26, 10, 18);

  // Track
  ctx.lineWidth = thick;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  const segs = [
    { v: done, c: "#22c55e", label: "Done" },
    { v: pending, c: "#f59e0b", label: "Open" },
    { v: overdue, c: "#ef4444", label: "Overdue" },
  ];

  // draw segments with small gap
  const gap = 0.018 * Math.PI * 2;
  let a = -Math.PI / 2;
  segs.forEach(s => {
    if (!s.v) return;
    const ang = (s.v / total) * (Math.PI * 2);
    const a0 = a + gap / 2;
    const a1 = a + ang - gap / 2;
    if (a1 > a0) {
      ctx.strokeStyle = s.c;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a1);
      ctx.stroke();
    }
    a += ang;
  });

  // Center text
  const pct = Math.round((done / total) * 100);
  ctx.fillStyle = "#0f172a";
  ctx.font = "900 28px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pct + "%", cx, cy - 6);

  ctx.fillStyle = "#64748b";
  ctx.font = "800 12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.fillText("Hoàn thành", cx, cy + 18);

  // Legend (bottom, responsive)
  ctx.font = "800 12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const items = segs.map(s => ({ ...s, text: `${s.label}: ${s.v}` }));
  const pad = 14;
  const box = 10;
  const gapX = 14;
  const itemW = (it) => box + 6 + ctx.measureText(it.text).width + gapX;

  const totalW = items.reduce((acc, it) => acc + itemW(it), 0);
  let x = Math.max(pad, (w - totalW) / 2);
  const y = h - 18;

  items.forEach(it => {
    ctx.fillStyle = it.c;
    pathRoundRect(ctx, x, y - 6, box, box, 2);
    ctx.fill();
    ctx.fillStyle = "#334155";
    ctx.fillText(it.text, x + box + 6, y);
    x += itemW(it);
  });
}

function drawShift(canvas, byShift) {
  const fit = canvasFit(canvas);
  if (!fit) return;
  const { ctx, w, h } = fit;
  ctx.clearRect(0, 0, w, h);

  const shifts = Object.keys(byShift);
  if (!shifts.length) return drawNoData(ctx, w, h);

  const order = ["Ca sáng", "Ca chiều", "Ca đêm"];
  shifts.sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });

  const padX = 14;
  const padY = 16;
  const rowH = clamp(Math.floor((h - padY * 2) / Math.max(shifts.length, 3)), 30, 44);

  const colors = { done: "#22c55e", pending: "#f59e0b", overdue: "#ef4444" };

  ctx.font = "900 12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textBaseline = "middle";

  // compute label width (truncate if too long)
  const maxLabelW = clamp(w * 0.28, 88, 160);
  const pctW = 44;
  const gap = 10;
  const xLabel = padX;
  const xBar = xLabel + maxLabelW + gap;
  const barW = Math.max(40, w - xBar - padX - pctW);

  // subtle grid line
  ctx.strokeStyle = "#eef2f7";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(xBar, padY - 6);
  ctx.lineTo(xBar, h - padY + 6);
  ctx.stroke();

  shifts.forEach((name, idx) => {
    const y = padY + idx * rowH + rowH / 2;
    const s = byShift[name] || { done: 0, pending: 0, overdue: 0 };
    const total = s.done + s.pending + s.overdue;

    // label (truncated)
    ctx.fillStyle = "#0f172a";
    ctx.textAlign = "left";
    const label = measureAndTruncate(ctx, name, maxLabelW);
    ctx.fillText(label, xLabel, y);

    // background bar
    const barH = 14;
    ctx.fillStyle = "#e2e8f0";
    pathRoundRect(ctx, xBar, y - barH / 2, barW, barH, 7);
    ctx.fill();

    if (total > 0) {
      let x = xBar;
      const segs = [
        { v: s.done, c: colors.done },
        { v: s.pending, c: colors.pending },
        { v: s.overdue, c: colors.overdue },
      ];
      segs.forEach((seg, i) => {
        if (!seg.v) return;
        const ww = Math.max(1, (seg.v / total) * barW);
        ctx.fillStyle = seg.c;
        // round only first/last visible segment
        const isFirst = x === xBar;
        const isLast = (x + ww) >= (xBar + barW - 0.5);
        if (isFirst || isLast) {
          pathRoundRect(ctx, x, y - barH / 2, ww, barH, 7);
          ctx.fill();
        } else {
          ctx.fillRect(x, y - barH / 2, ww, barH);
        }
        x += ww;
      });
    }

    const pct = total ? Math.round((s.done / total) * 100) : 0;
    ctx.textAlign = "right";
    ctx.fillStyle = "#334155";
    ctx.fillText(pct + "%", w - padX, y);
  });

  // legend (top-left)
  ctx.font = "900 12px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  const ly = 10, lx = 14;
  const items = [
    { c: colors.done, t: "Done" },
    { c: colors.pending, t: "Open" },
    { c: colors.overdue, t: "Overdue" },
  ];
  let x = lx;
  items.forEach(it => {
    ctx.fillStyle = it.c;
    pathRoundRect(ctx, x, ly, 10, 10, 2);
    ctx.fill();
    ctx.fillStyle = "#475569";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(it.t, x + 14, ly - 1);
    x += 14 + ctx.measureText(it.t).width + 14;
  });
}

function isoWeekKey(dateISO) {
  // ISO week number
  const d0 = new Date(dateISO + "T00:00:00");
  if (isNaN(d0.getTime())) return { key: dateISO, label: dateISO };
  const d = new Date(Date.UTC(d0.getFullYear(), d0.getMonth(), d0.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  const y = d.getUTCFullYear();
  const key = `${y}-W${String(weekNo).padStart(2, "0")}`;
  return { key, label: `W${String(weekNo).padStart(2, "0")}/${y}` };
}

function drawTrend(canvas, buckets, modeLabel) {
  const fit = canvasFit(canvas);
  if (!fit) return;
  const { ctx, w, h } = fit;
  ctx.clearRect(0, 0, w, h);

  const keys = Object.keys(buckets);
  if (!keys.length) return drawNoData(ctx, w, h);

  keys.sort();

  const maxN = (modeLabel === "weekly") ? 10 : 14;
  const show = keys.length > maxN ? keys.slice(keys.length - maxN) : keys;

  const padL = 44, padR = 16, padT = 28, padB = 34;
  const plotW = Math.max(10, w - padL - padR);
  const plotH = Math.max(10, h - padT - padB);

  // collect series
  const totalArr = show.map(k => buckets[k].total || 0);
  const doneArr = show.map(k => buckets[k].done || 0);
  const maxV = Math.max(1, ...totalArr);

  const xAt = (i) => padL + (plotW * (show.length === 1 ? 0.5 : (i / (show.length - 1))));
  const yAt = (v) => padT + (plotH * (1 - (v / maxV)));

  // grid
  ctx.strokeStyle = "#eef2f7";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * (i / 4));
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }

  // y labels (0, mid, max)
  ctx.fillStyle = "#94a3b8";
  ctx.font = "800 11px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  [0, Math.round(maxV / 2), maxV].forEach(v => {
    const y = yAt(v);
    ctx.fillText(String(v), padL - 8, y);
  });

  // total line
  const drawLine = (arr, stroke, width) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    arr.forEach((v, i) => {
      const x = xAt(i), y = yAt(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  drawLine(totalArr, "#94a3b8", 3);
  drawLine(doneArr, "#22c55e", 3);

  // points
  const drawPoints = (arr, fill) => {
    ctx.fillStyle = fill;
    arr.forEach((v, i) => {
      const x = xAt(i), y = yAt(v);
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
  };
  drawPoints(totalArr, "#94a3b8");
  drawPoints(doneArr, "#22c55e");

  // x labels
  ctx.fillStyle = "#475569";
  ctx.font = "900 11px system-ui, -apple-system, Segoe UI, Roboto, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  show.forEach((k, i) => {
    // show fewer labels when crowded
    const step = show.length > 10 ? 2 : 1;
    if (i % step !== 0 && i !== show.length - 1) return;

    const x = xAt(i);
    const lbl = (modeLabel === "daily")
      ? formatDateDisplay(k).slice(0, 5)   // dd/mm
      : (buckets[k].label || k);
    ctx.fillText(lbl, x, padT + plotH + 6);
  });

  // legend (top-right)
  const lx = w - padR - 160;
  const ly = 10;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = "900 12px system-ui, -apple-system, Segoe UI, Roboto, Arial";

  // Total
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 18, ly); ctx.stroke();
  ctx.fillStyle = "#475569";
  ctx.fillText("Total", lx + 24, ly);

  // Done
  ctx.strokeStyle = "#22c55e";
  ctx.beginPath(); ctx.moveTo(lx + 80, ly); ctx.lineTo(lx + 98, ly); ctx.stroke();
  ctx.fillStyle = "#475569";
  ctx.fillText("Done", lx + 104, ly);
}

function taskDashRender() {
  const el = taskDashEls();
  if (!el.cDonut || !el.cShift || !el.cTrend) return;

  // Update options from full dataset
  taskUpdateFilterOptions(__TASK_ALL);

  const filtered = taskApplyFilters(__TASK_ALL);

  const todayISO = new Date().toISOString().slice(0, 10);
  let done = 0, overdue = 0, pending = 0;

  const byShift = {};
  filtered.forEach(r => {
    const sName = String(r.shiftName || "").trim() || "Khác";
    const od = taskIsOverdue(r, todayISO);
    const dn = taskIsDone(r);
    if (dn) done++;
    else if (od) overdue++;
    else pending++;

    if (!byShift[sName]) byShift[sName] = { done: 0, pending: 0, overdue: 0 };
    if (dn) byShift[sName].done++;
    else if (od) byShift[sName].overdue++;
    else byShift[sName].pending++;
  });

  // Donut + shift
  drawDonut(el.cDonut, done, pending, overdue);
  drawShift(el.cShift, byShift);

  // Trend buckets
  const buckets = {};
  if (__TASK_TREND_MODE === "daily") {
    filtered.forEach(r => {
      const d = taskNormalizeISO(r.date);
      if (!d) return;
      if (!buckets[d]) buckets[d] = { total: 0, done: 0, label: d };
      buckets[d].total++;
      if (taskIsDone(r)) buckets[d].done++;
    });
    drawTrend(el.cTrend, buckets, "daily");
  } else {
    filtered.forEach(r => {
      const d = taskNormalizeISO(r.date);
      if (!d) return;
      const wk = isoWeekKey(d);
      if (!buckets[wk.key]) buckets[wk.key] = { total: 0, done: 0, label: wk.label };
      buckets[wk.key].total++;
      if (taskIsDone(r)) buckets[wk.key].done++;
    });
    drawTrend(el.cTrend, buckets, "weekly");
  }
}
(() => {
  const $ = (id) => document.getElementById(id);

  function splitLines(v) {
    return String(v || "")
      .replace(/[.;]/g, ",")
      .split(/[,\s;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  // Dùng lại helper api/normalizeDateKey nếu file chính đã định nghĩa
  const callApi = async (path, options = {}) => {
    if (typeof api === "function") return api(path, options);
    const res = await fetch(path, options);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  };

  const normDateKey = (d) => {
    if (typeof normalizeDateKey === "function") return normalizeDateKey(d);
    if (!d) return "";
    const s = String(d).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
      const [dd, mm, yyyy] = s.split("/");
      return `${yyyy}-${mm}-${dd}`;
    }
    if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
      const [dd, mm, yyyy] = s.split("-");
      return `${yyyy}-${mm}-${dd}`;
    }
    return s;
  };

  const escape = (typeof window.escapeHtml === "function")
    ? window.escapeHtml
    : (s) =>
      String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\"/g, "&quot;")
        .replace(/'/g, "&#039;");

  let EMP_NAME_MAP = null;

  async function ensureEmpMap() {
    // ưu tiên map global nếu đã có
    if (window.__TASK_EMP_MAP instanceof Map) {
      EMP_NAME_MAP = window.__TASK_EMP_MAP;
      return;
    }
    if (EMP_NAME_MAP) return;

    try {
      const meta = await callApi("/api/supervisor/schedule/meta");
      const list = Array.isArray(meta.employees) ? meta.employees : [];
      EMP_NAME_MAP = new Map(list.map((e) => [String(e.id), String(e.name || e.id)]));
      window.__TASK_EMP_MAP = EMP_NAME_MAP;
    } catch (e) {
      console.error("[task patch] ensureEmpMap error", e);
      EMP_NAME_MAP = new Map();
      window.__TASK_EMP_MAP = EMP_NAME_MAP;
    }
  }

  function setSelectOptions(sel, html, disabled) {
    sel.innerHTML = html;
    sel.disabled = !!disabled;
    // keep multi-dd UI in sync
    try { sel.dispatchEvent(new Event("change", { bubbles: true })); } catch { }
  }

  function getSelectedLines() {
    return [...document.querySelectorAll(".task-line-checkbox:checked")].map((x) => String(x.value));
  }

  // cache + chống request trùng
  let _assigneeLastKey = "";
  let _assigneeInFlight = null;
  let _assigneeReqId = 0;

  async function refreshAssignees({ force = false } = {}) {
    await ensureEmpMap();

    const sel = $("task-employee");
    if (!sel) return;

    const date = $("task-date")?.value || "";
    const shift = $("task-shift")?.value || "";
    const selectedLines = getSelectedLines();

    const key = `${date}|${shift}|${selectedLines.slice().sort().join(",")}`;
    if (!force && key === _assigneeLastKey && _assigneeInFlight) {
      return _assigneeInFlight; // reuse request đang chạy
    }
    _assigneeLastKey = key;

    if (!date || !shift) {
      setSelectOptions(sel, `<option value="">Chọn ngày + ca để lọc nhân viên</option>`, true);
      return;
    }

    // loading
    setSelectOptions(sel, `<option value="">Đang tải danh sách...</option>`, true);

    const reqId = ++_assigneeReqId;

    _assigneeInFlight = (async () => {
      try {
        // NOTE: giữ nguyên logic gọi schedule theo ngày
        const qs = new URLSearchParams({ from: date, to: date, line: "", employeeId: "" });
        const data = await callApi(`/api/supervisor/schedule?${qs.toString()}`);
        const items = Array.isArray(data.items) ? data.items : [];

        // nếu có request mới hơn thì bỏ kết quả cũ
        if (reqId !== _assigneeReqId) return;

        const filtered = items.filter((it) => {
          const sameDay = String(normDateKey(it.date)) === String(date);
          const sameShift = String(it.shiftName || it.shiftId || "") === String(shift);
          const itLines = splitLines(it.line || "");
          const lineOk = !selectedLines.length || itLines.some((l) => selectedLines.includes(String(l)));
          return sameDay && sameShift && lineOk;
        });

        const ids = [...new Set(filtered.map((it) => String(it.employeeId || "")).filter(Boolean))];
        const prevSelected = Array.from(sel.selectedOptions || [])
          .map((o) => String(o.value || "").trim())
          .filter((v) => v !== "");

        if (ids.length) {
          ids.sort((a, b) =>
            (EMP_NAME_MAP.get(a) || a).localeCompare(EMP_NAME_MAP.get(b) || b, "vi", { sensitivity: "base" })
          );

          const opts = [
            `<option value="">(Tất cả nhân viên trong ca)</option>`,
            ...ids.map((id) => {
              const name = EMP_NAME_MAP.get(id) || id;
              return `<option value="${escape(id)}">${escape(name)}</option>`;
            }),
          ];

          setSelectOptions(sel, opts.join(""), false);
          // restore previous selections (multi)
          const keepSet = new Set(prevSelected.filter((id) => ids.includes(String(id))));
          Array.from(sel.options || []).forEach((o) => {
            const v = String(o.value || "").trim();
            o.selected = keepSet.has(v);
          });
          if (!keepSet.size) {
            const emptyOpt = Array.from(sel.options || []).find((o) => String(o.value || "") === "");
            if (emptyOpt) emptyOpt.selected = true;
          }
          if (typeof taskInitMultiDropdown === "function") taskInitMultiDropdown(sel);
        } else {
          setSelectOptions(sel, `<option value="">Không tìm thấy nhân viên cho ca/ngày đã chọn</option>`, false);
        }
      } catch (e) {
        if (reqId !== _assigneeReqId) return;
        console.error("[task patch] refreshAssignees error", e);
        setSelectOptions(sel, `<option value="">Lỗi tải danh sách nhân viên</option>`, false);
      }
    })();

    return _assigneeInFlight;
  }

  function bindPatch() {
    const btn = $("btn-assign-task");
    if (!btn) return;

    // init multi-dd for assignee select
    const empSel = $("task-employee");
    if (empSel && typeof taskInitMultiDropdown === "function") taskInitMultiDropdown(empSel);

    // tránh bind nhiều lần
    if (btn.__taskPatchBound) return;
    btn.__taskPatchBound = true;

    // Override handler giao nhiệm vụ (giữ nguyên hành vi bạn đang có)
    btn.onclick = async () => {
      const inputs = [...document.querySelectorAll(".task-input")];
      const tasks = inputs.map((i) => i.value.trim()).filter(Boolean);
      if (!tasks.length) return alert("Nhập ít nhất 1 nhiệm vụ!");

      const date = $("task-date")?.value;
      const shiftId = $("task-shift")?.value;
      if (!date || !shiftId) return alert("Chọn ngày và ca trước khi giao nhiệm vụ!");

      const lines = getSelectedLines();
      const employeeIds = Array.from($("task-employee")?.selectedOptions || [])
        .map((o) => String(o.value || "").trim())
        .filter((v) => v !== "");

      const body = {
        date,
        shiftId,
        tasks,
        twoShifts: !!$("task-two-shifts")?.checked,
        lines,
      };

      if (employeeIds.length) {
        body.employeeIds = employeeIds;
      } else {
        body.assignAllInShift = true;
      }

      const resp = await fetch("/api/tasks/supervisor/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const j = await resp.json().catch(() => ({}));

      if (j && j.ok) {
        alert("Đã giao nhiệm vụ!");

        const box = $("task-list-box");
        if (box) {
          box.innerHTML = `
            <div class="task-row" style="display:flex; gap:6px; margin-bottom:6px;">
              <input class="task-input form-control" placeholder="Nhập nhiệm vụ">
              <button type="button" class="delete-task-btn">❌</button>
            </div>
          `;
          if (typeof attachDeleteEvents === "function") attachDeleteEvents();
        }

        // ✅ refresh bảng history 1 lần (tránh gọi 2 lần)
        try {
          if (typeof loadTaskHistory === "function") await loadTaskHistory();
        } catch (e) {
          console.error("[tasks] reload history failed", e);
        }
      } else {
        alert((j && j.error) || "Lỗi khi giao nhiệm vụ");
      }
    };

    // Re-bind: chọn ngày/ca/line => tự refresh danh sách nhân viên
    const d = $("task-date");
    const s = $("task-shift");

    if (d && !d.__taskPatchBound) {
      d.__taskPatchBound = true;
      d.addEventListener("change", () => refreshAssignees());
    }
    if (s && !s.__taskPatchBound) {
      s.__taskPatchBound = true;
      s.addEventListener("change", () => refreshAssignees());
    }

    if (!document.__taskPatchDocBound) {
      document.__taskPatchDocBound = true;

      document.addEventListener("change", (ev) => {
        if (ev.target?.classList?.contains("task-line-checkbox")) refreshAssignees();
      });

      // Khi chuyển sang tab tasks → refresh lại
      document.querySelectorAll(".tab-btn").forEach((t) => {
        t.addEventListener("click", () => {
          if (t.dataset?.tab === "tasks") setTimeout(() => refreshAssignees({ force: true }), 100);
        });
      });
    }

    // initial
    setTimeout(() => refreshAssignees(), 300);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindPatch);
  } else {
    bindPatch();
  }
})();


// ===================================================================
// ✅ UPGRADE: Đề xuất cải tiến (Supervisor/Admin) — render y hệt Excel
// ===================================================================
(function improveExcelUpgradeSupervisor() {
  const COL_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  function colLetter(n) {
    let s = "";
    let x = n;
    while (x > 0) {
      const m = (x - 1) % 26;
      s = COL_LETTERS[m] + s;
      x = Math.floor((x - 1) / 26);
    }
    return s;
  }

  function colToNum(s) {
    const t = String(s || "").toUpperCase();
    let n = 0;
    for (let i = 0; i < t.length; i++) {
      n = n * 26 + (t.charCodeAt(i) - 64);
    }
    return n;
  }

  function parseRange(a1) {
    const s = String(a1 || "").replace(/\$/g, "").trim();
    const m = s.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
    if (!m) return null;
    const c1 = colToNum(m[1]);
    const r1 = parseInt(m[2], 10);
    const c2 = colToNum(m[3]);
    const r2 = parseInt(m[4], 10);
    return { r1, c1, r2, c2 };
  }

  function borderCss(style, color) {
    if (!style) return "none";
    let w = 1;
    if (style === "medium" || style === "thick") w = 2;
    if (style === "double") w = 2;
    const c = color || "#000";
    return `${w}px solid ${c}`;
  }

  function applyCellStyle(td, s) {
    if (!s) return;
    const f = s.font || {};
    const al = s.alignment || {};
    const fill = s.fill || {};
    const b = s.border || {};

    if (f.name) td.style.fontFamily = f.name;
    if (f.size) td.style.fontSize = `${f.size}px`;
    if (f.bold) td.style.fontWeight = "700";
    if (f.italic) td.style.fontStyle = "italic";
    if (f.underline) td.style.textDecoration = "underline";
    if (f.color) td.style.color = f.color;

    if (fill.bg) td.style.background = fill.bg;

    if (al.h) td.style.textAlign = al.h;
    if (al.v) td.style.verticalAlign = al.v;
    td.style.whiteSpace = al.wrap ? "pre-wrap" : "pre";
    td.style.lineHeight = "1.15";

    td.style.borderLeft = borderCss(b.left, b.leftColor);
    td.style.borderRight = borderCss(b.right, b.rightColor);
    td.style.borderTop = borderCss(b.top, b.topColor);
    td.style.borderBottom = borderCss(b.bottom, b.bottomColor);
  }

  function renderExcelModel(scrollerEl, model) {
    scrollerEl.innerHTML = "";
    scrollerEl.style.position = "relative";

    const table = document.createElement("table");
    table.className = "excel-like-table";
    table.style.borderCollapse = "collapse";
    table.style.tableLayout = "fixed";
    table.style.width = "max-content";

    const cg = document.createElement("colgroup");
    const cw = Array.isArray(model.colWidthsPx) ? model.colWidthsPx : [];
    for (let c = 1; c <= model.cols; c++) {
      const col = document.createElement("col");
      col.style.width = `${cw[c - 1] || 90}px`;
      cg.appendChild(col);
    }
    table.appendChild(cg);

    const skip = new Set();
    const mergeTL = new Map();
    const mergeOwner = new Map();

    (model.merges || []).forEach(rng => {
      const rg = parseRange(rng);
      if (!rg) return;

      const rs = rg.r2 - rg.r1 + 1;
      const cs = rg.c2 - rg.c1 + 1;
      mergeTL.set(`${rg.r1},${rg.c1}`, { rs, cs });

      for (let r = rg.r1; r <= rg.r2; r++) {
        for (let c = rg.c1; c <= rg.c2; c++) {
          mergeOwner.set(`${r},${c}`, { r: rg.r1, c: rg.c1 });
          if (r === rg.r1 && c === rg.c1) continue;
          skip.add(`${r},${c}`);
        }
      }
    });

    const rh = Array.isArray(model.rowHeightsPx) ? model.rowHeightsPx : [];

    for (let r = 1; r <= model.rows; r++) {
      const tr = document.createElement("tr");
      tr.style.height = `${rh[r - 1] || 20}px`;

      for (let c = 1; c <= model.cols; c++) {
        if (skip.has(`${r},${c}`)) continue;

        const td = document.createElement("td");
        td.dataset.r = String(r);
        td.dataset.c = String(c);
        const addr = `${colLetter(c)}${r}`;
        td.dataset.addr = addr;

        const span = mergeTL.get(`${r},${c}`);
        if (span) {
          td.rowSpan = span.rs;
          td.colSpan = span.cs;
        }

        const cell = model.cells?.[addr];
        const v = cell?.v ?? "";
        td.textContent = String(v);
        applyCellStyle(td, cell?.s);

        tr.appendChild(td);
      }
      table.appendChild(tr);
    }

    scrollerEl.appendChild(table);

    try {
      const groups = new Map();

      (model.images || []).forEach(img => {
        if (!img?.dataUrl) return;

        const tl = img.tl || {};
        const rawR = Math.max(1, Math.floor(Number(tl.r || 1)));
        const rawC = Math.max(1, Math.floor(Number(tl.c || 1)));

        const owner = mergeOwner.get(`${rawR},${rawC}`) || { r: rawR, c: rawC };
        const addr = `${colLetter(owner.c)}${owner.r}`;

        if (!groups.has(addr)) groups.set(addr, []);
        groups.get(addr).push(img.dataUrl);
      });

      groups.forEach((urls, addr) => {
        const td = table.querySelector(`td[data-addr="${addr}"]`);
        if (!td) return;

        td.innerHTML = "";
        td.style.padding = "2px";

        const box = document.createElement("div");
        box.style.display = "flex";
        box.style.alignItems = "center";
        box.style.justifyContent = "center";
        box.style.gap = "4px";
        box.style.width = "100%";
        box.style.height = "100%";

        urls.forEach((url) => {
          const im = document.createElement("img");
          im.src = url;
          im.style.display = "block";
          im.style.flex = "1 1 0";
          im.style.minWidth = "0";
          im.style.maxWidth = "100%";
          im.style.maxHeight = "100%";
          im.style.objectFit = "contain";
          box.appendChild(im);
        });

        td.appendChild(box);
      });
    } catch { }

    return table;
  }

  function mountOverlays(scrollerEl, tableEl, fields) {
    const layer = document.createElement("div");
    layer.style.position = "absolute";
    layer.style.left = "0";
    layer.style.top = "0";
    layer.style.width = "1px";
    layer.style.height = "1px";
    layer.style.pointerEvents = "none";
    scrollerEl.appendChild(layer);

    const els = {};

    fields.forEach(f => {
      let el;
      if (f.type === "select") {
        el = document.createElement("select");
        el.className = "excel-input excel-select";
        (f.options || []).forEach(opt => {
          const o = document.createElement("option");
          o.value = opt;
          o.textContent = opt;
          el.appendChild(o);
        });
      } else if (f.type === "textarea") {
        el = document.createElement("textarea");
        el.className = "excel-input excel-textarea";
      } else {
        el = document.createElement("input");
        el.type = f.type || "text";
        el.className = "excel-input";
      }

      if (f.readonly) el.disabled = true;
      if (f.placeholder) el.placeholder = f.placeholder;

      el.style.position = "absolute";
      el.style.pointerEvents = "auto";
      el.style.font = "inherit";

      layer.appendChild(el);
      els[f.name] = el;
    });

    function relayout() {
      const cr = scrollerEl.getBoundingClientRect();
      fields.forEach(f => {
        const td = tableEl.querySelector(`td[data-addr="${f.addr}"]`);
        const el = els[f.name];
        if (!td || !el) return;

        const r = td.getBoundingClientRect();
        const left = (r.left - cr.left) + scrollerEl.scrollLeft;
        const top = (r.top - cr.top) + scrollerEl.scrollTop;

        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.width = `${td.offsetWidth}px`;
        el.style.height = `${td.offsetHeight}px`;
      });

      layer.style.width = `${tableEl.offsetWidth}px`;
      layer.style.height = `${tableEl.offsetHeight}px`;
    }

    let raf = null;
    const req = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(relayout);
    };

    scrollerEl.addEventListener("scroll", req);
    window.addEventListener("resize", () => setTimeout(req, 50));
    setTimeout(req, 30);

    return { els, relayout };
  }

  function mountPhotoBox(scrollerEl, tableEl, addr, label, options = {}) {
    const opt = options || {};
    const multiple = !!opt.multiple;
    const maxCount = Math.max(1, Math.min(6, Number(opt.maxCount || (multiple ? 3 : 1)) || 1));

    const cell = tableEl.querySelector(`[data-addr="${addr}"]`);
    if (!cell) return null;

    const box = document.createElement("div");
    box.className = "excel-photo-box";

    const btnPick = document.createElement("button");
    btnPick.type = "button";
    btnPick.className = "photo-pick";
    btnPick.textContent = multiple ? `${label} (1-${maxCount})` : label;

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "photo-del";
    btnDel.textContent = "×";
    btnDel.title = "Xóa ảnh";
    btnDel.style.display = "none";

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    if (multiple) input.multiple = true;
    input.style.display = "none";

    const img = document.createElement("img");
    img.style.display = "none";
    img.style.width = "100%";
    img.style.height = "100%";
    img.style.objectFit = "cover";
    img.style.borderRadius = "10px";

    const thumbs = document.createElement("div");
    thumbs.style.display = "none";
    thumbs.style.width = "100%";
    thumbs.style.height = "100%";
    thumbs.style.boxSizing = "border-box";
    thumbs.style.padding = "6px";
    thumbs.style.gap = "6px";
    thumbs.style.alignItems = "center";
    thumbs.style.justifyContent = "center";
    thumbs.style.flexWrap = "nowrap";

    let files = [];
    let objectUrls = [];
    let existingUrls = [];

    function toPreviewUrl(u) {
      const s = String(u || "").trim().replace(/\\/g, "/");
      if (!s) return "";

      if (/^(https?:)?\/\//i.test(s)) return s;
      if (/^(blob:|data:)/i.test(s)) return s;

      const clean = s.replace(/^\/+/, "");
      const fileName = clean.split("/").pop();
      if (!fileName) return "";

      if (/^uploads\/improve_uploads\//i.test(clean)) return `/${clean}`;
      if (/^uploads\//i.test(clean)) return `/uploads/improve_uploads/${fileName}`;
      return `/uploads/improve_uploads/${fileName}`;
    }

    function normUrlList(arr) {
      return Array.from(
        new Set(
          (Array.isArray(arr) ? arr : [])
            .map((x) => toPreviewUrl(x))
            .filter(Boolean)
        )
      ).slice(0, maxCount);
    }

    function revokeAllObjectUrls() {
      objectUrls.forEach((u) => {
        try { URL.revokeObjectURL(u); } catch { }
      });
      objectUrls = [];
    }

    function getPreviewList() {
      const filePreviewUrls = (files || []).slice(0, maxCount).map((f) => URL.createObjectURL(f));
      revokeAllObjectUrls();
      objectUrls = filePreviewUrls.slice();

      const existingItems = existingUrls.map((u, idx) => ({
        kind: "existing",
        idx,
        url: u,
      }));

      const fileItems = filePreviewUrls.map((u, idx) => ({
        kind: "file",
        idx,
        url: u,
      }));

      return [...existingItems, ...fileItems].slice(0, maxCount);
    }

    function updateEmptyState() {
      const hasAny = existingUrls.length || files.length;
      btnPick.style.display = hasAny ? "none" : "";
      btnDel.style.display = hasAny ? "" : "none";
    }

    function clearAll() {
      revokeAllObjectUrls();
      files = [];
      existingUrls = [];
      input.value = "";
      img.src = "";
      img.style.display = "none";
      thumbs.innerHTML = "";
      thumbs.style.display = "none";
      updateEmptyState();
    }

    function renderMulti() {
      thumbs.innerHTML = "";
      const items = getPreviewList();

      if (!items.length) {
        thumbs.style.display = "none";
        img.style.display = "none";
        updateEmptyState();
        return;
      }

      img.style.display = "none";
      thumbs.style.display = "flex";
      updateEmptyState();

      const viewerUrls = items.map((x) => x.url);

      items.forEach((item, visualIdx) => {
        const wrap = document.createElement("div");
        wrap.style.position = "relative";
        wrap.style.flex = "1 1 0";
        wrap.style.height = "100%";
        wrap.style.minWidth = "0";
        wrap.style.borderRadius = "10px";
        wrap.style.overflow = "hidden";
        wrap.style.background = "rgba(0,0,0,0.04)";

        const im = document.createElement("img");
        im.src = item.url;
        im.alt = `${label} ${visualIdx + 1}`;
        im.style.width = "100%";
        im.style.height = "100%";
        im.style.objectFit = "cover";
        im.style.display = "block";
        im.style.cursor = "pointer";
        im.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof openViewer === "function") openViewer(viewerUrls, visualIdx);
        });

        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "×";
        x.title = "Xóa ảnh này";
        x.style.position = "absolute";
        x.style.top = "6px";
        x.style.right = "6px";
        x.style.width = "26px";
        x.style.height = "26px";
        x.style.borderRadius = "999px";
        x.style.border = "1px solid rgba(0,0,0,0.15)";
        x.style.background = "rgba(255,255,255,0.9)";
        x.style.cursor = "pointer";
        x.style.fontSize = "18px";
        x.style.lineHeight = "22px";

        x.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();

          if (item.kind === "existing") {
            existingUrls.splice(item.idx, 1);
          } else {
            files.splice(item.idx, 1);
          }

          renderMulti();
        });

        wrap.appendChild(im);
        wrap.appendChild(x);
        thumbs.appendChild(wrap);
      });
    }

    function renderSingle() {
      revokeAllObjectUrls();

      const file = files[0] || null;
      const existing = existingUrls[0] || "";
      const previewUrl = file ? URL.createObjectURL(file) : existing;

      if (file) objectUrls = [previewUrl];

      if (!previewUrl) {
        img.src = "";
        img.style.display = "none";
        thumbs.innerHTML = "";
        thumbs.style.display = "none";
        updateEmptyState();
        return;
      }

      img.src = previewUrl;
      img.style.display = "block";
      img.style.cursor = "pointer";
      img.onclick = () => {
        if (typeof openViewer === "function") openViewer([previewUrl], 0);
      };

      thumbs.innerHTML = "";
      thumbs.style.display = "none";
      updateEmptyState();
    }

    function setExistingUrls(list) {
      existingUrls = normUrlList(list);
      files = [];
      input.value = "";

      if (multiple) renderMulti();
      else renderSingle();
    }

    btnPick.addEventListener("click", () => {
      input.value = "";
      input.click();
    });

    btnDel.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      clearAll();
    });

    input.addEventListener("change", () => {
      const picked = Array.from(input.files || []);

      // chọn ảnh mới => thay cho ảnh cũ ở box đó
      existingUrls = [];

      if (multiple) {
        files = picked.slice(0, maxCount);
        renderMulti();
      } else {
        files = picked[0] ? [picked[0]] : [];
        renderSingle();
      }
    });

    box.appendChild(btnPick);
    box.appendChild(btnDel);
    box.appendChild(img);
    box.appendChild(thumbs);
    box.appendChild(input);
    scrollerEl.appendChild(box);

    function relayout() {
      const rCell = cell.getBoundingClientRect();
      const rSc = scrollerEl.getBoundingClientRect();
      box.style.position = "absolute";
      box.style.left = (rCell.left - rSc.left + scrollerEl.scrollLeft) + "px";
      box.style.top = (rCell.top - rSc.top + scrollerEl.scrollTop) + "px";
      box.style.width = rCell.width + "px";
      box.style.height = rCell.height + "px";
    }

    const onReq = () => requestAnimationFrame(relayout);
    scrollerEl.addEventListener("scroll", onReq, { passive: true });
    window.addEventListener("resize", onReq);
    relayout();

    return {
      input,
      relayout,
      clear: clearAll,
      getFile: () => (files && files[0]) || null,
      getFiles: () => (files || []).slice(0, maxCount),
      getExistingUrls: () => existingUrls.slice(0, maxCount),
      setExistingUrls,
    };
  }

  function getLineOptions() {
    if (Array.isArray(window.__scheduleMeta?.lines) && window.__scheduleMeta.lines.length) {
      return window.__scheduleMeta.lines.map(String);
    }
    const raw = String(window.__ME?.user?.lines || window.__ME?.user?.line || "");
    const arr = raw.replace(/[.;|]+/g, ",").split(",").map(s => s.trim()).filter(Boolean);
    return arr.length ? arr : [""];
  }

  function openCreate() {
    const modal = document.getElementById("improveCreateModalSup");
    const scroller = document.getElementById("improveExcelScrollerSup");
    if (!modal || !scroller) return;

    modal.style.display = "flex";
    scroller.innerHTML = `<div style="padding:12px; color:#64748b;">Đang tải template...</div>`;

    Promise.resolve()
      .then(() => api("/api/supervisor/improvements/template-model"))
      .then((res) => {
        const model = res?.model;
        if (!model) throw new Error("no model");
        const table = renderExcelModel(scroller, model);

        const lines = getLineOptions();
        const fields = [
          { name: "tenDeXuat", addr: "C3", type: "text", placeholder: "Tên đề xuất cải tiến..." },
          { name: "khuVuc", addr: "D2", type: "text", placeholder: "Khu vực..." },
          { name: "line", addr: "F2", type: "select", options: lines },
          { name: "may", addr: "H2", type: "text", placeholder: "Máy..." },

          { name: "vanDe", addr: "C6", type: "textarea", placeholder: "Vấn đề hiện tại..." },
          { name: "yTuong", addr: "C7", type: "textarea", placeholder: "Nội dung / Ý tưởng..." },
          { name: "loiIch", addr: "C8", type: "textarea", placeholder: "Lợi ích dự kiến..." },
          { name: "chiPhi", addr: "C9", type: "text", placeholder: "Chi phí dự kiến..." },
        ];

        const overlay = mountOverlays(scroller, table, fields);
        const photoProblem = mountPhotoBox(scroller, table, "G6", "Ảnh vấn đề", { multiple: true, maxCount: 3 });
        const photoIdea = mountPhotoBox(scroller, table, "G7", "Ảnh ý tưởng", { multiple: true, maxCount: 3 });

        const resultPhotos = ["C17", "D17", "E17", "F17", "G17", "H17"]
          .map((addr, i) => mountPhotoBox(scroller, table, addr, `Ảnh kết quả ${i + 1}`));

        api("/api/supervisor/schedule/meta").then((m) => {
          if (m?.lines && Array.isArray(m.lines)) {
            // nếu meta có lines thì update options (giữ giá trị)
            const prev = overlay.els.line?.value || "";
            overlay.els.line.innerHTML = "";
            m.lines.map(String).forEach(l => {
              const o = document.createElement("option");
              o.value = l; o.textContent = l;
              overlay.els.line.appendChild(o);
            });
            if (prev) overlay.els.line.value = prev;
          }
        }).catch(() => { });

        state._create = { overlay, photoProblem, photoIdea, resultPhotos };
      })
      .catch((e) => {
        console.error(e);
        scroller.innerHTML = `<div style="padding:12px; color:#ef4444;">Không tải được template. Kiểm tra route /api/supervisor/improvements/template-model</div>`;
      });
  }

  function closeCreate() {
    state._editId = null;
    state._editItem = null;
    resetCreateModeUI();
    const modal = document.getElementById("improveCreateModalSup");
    if (modal) modal.style.display = "none";
    state._create = null;
  }

  async function submitCreate() {
    const st = state._create;
    if (!st?.overlay?.els) return;

    const els = st.overlay.els;
    const data = {
      tenDeXuat: String(els.tenDeXuat?.value || "").trim(),
      khuVuc: String(els.khuVuc?.value || "").trim(),
      line: String(els.line?.value || "").trim(),
      may: String(els.may?.value || "").trim(),
      vanDe: String(els.vanDe?.value || "").trim(),
      yTuong: String(els.yTuong?.value || "").trim(),
      loiIch: String(els.loiIch?.value || "").trim(),
      chiPhi: String(els.chiPhi?.value || "").trim(),
    };

    const must = ["tenDeXuat", "khuVuc", "line", "may", "vanDe", "yTuong", "loiIch"];
    for (const k of must) {
      if (!data[k]) {
        alert("Vui lòng nhập đầy đủ thông tin bắt buộc.");
        return;
      }
    }

    const fd = new FormData();
    Object.entries(data).forEach(([k, v]) => fd.append(k, v));

    // giữ lại ảnh cũ mà supervisor chưa xóa
    fd.append("oldProblemPhotos", JSON.stringify(st.photoProblem?.getExistingUrls?.() || []));
    fd.append("oldIdeaPhotos", JSON.stringify(st.photoIdea?.getExistingUrls?.() || []));
    fd.append(
      "oldResultPhotos",
      JSON.stringify(
        (st.resultPhotos || []).flatMap((p) => p?.getExistingUrls?.() || [])
      )
    );

    const probFiles = (st.photoProblem?.getFiles?.() || [])
      .filter(Boolean)
      .slice(0, 3);
    const ideaFiles = (st.photoIdea?.getFiles?.() || [])
      .filter(Boolean)
      .slice(0, 3);

    probFiles.forEach(f => fd.append("problemPhoto", f));
    ideaFiles.forEach(f => fd.append("ideaPhoto", f));

    (st.resultPhotos || []).forEach(p => {
      const f = p?.getFile?.();
      if (f) fd.append("resultPhotos", f);
    });

    try {
      const url = state._editId
        ? `/api/supervisor/improvements/update/${encodeURIComponent(state._editId)}`
        : "/api/supervisor/improvements/create";

      const res = await fetch(url, { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));

      if (!res.ok || !j?.ok) {
        alert(j?.error || "Lưu thất bại");
        return;
      }

      state._editId = null;
      state._editItem = null;
      resetCreateModeUI();

      closeCreate();
      await loadImproveSup();
    } catch (e) {
      console.error(e);
      alert("Lỗi lưu đề xuất");
    }
  }

  function openPreview(it) {
    const modal = document.getElementById("improvePreviewModalSup");
    const scroller = document.getElementById("improvePreviewScrollerSup");
    const title = document.getElementById("improvePreviewTitleSup");
    if (!modal || !scroller) return;

    const id = String(it?.id || "").trim();
    if (!id) return;

    if (title) {
      const emp = String(it?.employeeName || it?.employeeId || "").trim();
      title.textContent = `Xem trước: ${String(it?.code || id)} — ${emp ? emp : ""}`;
    }

    modal.style.display = "flex";
    scroller.innerHTML = `<div style="padding:12px; color:#64748b;">Đang tải...</div>`;

    Promise.resolve()
      .then(() => api(`/api/supervisor/improvements/model/${encodeURIComponent(id)}`))
      .then((res) => {
        const model = res?.model;
        if (!model) throw new Error("no model");
        renderExcelModel(scroller, model);
      })
      .catch((e) => {
        console.error(e);
        scroller.innerHTML = `<div style="padding:12px; color:#ef4444;">Không tải được xem trước. Kiểm tra route /api/supervisor/improvements/model/:id</div>`;
      });
  }

  function closePreview() {
    const modal = document.getElementById("improvePreviewModalSup");
    if (modal) modal.style.display = "none";
  }

  const state = { _create: null, _editId: null, _editItem: null };

  function resetCreateModeUI() {
    const title = document.getElementById("improveCreateTitleSup");
    const btnSave = document.getElementById("btnSaveImproveCreateSup");
    if (title) title.textContent = "Tạo đề xuất cải tiến";
    if (btnSave) btnSave.textContent = "Lưu đề xuất";
  }

  function applyEditModeUI() {
    const title = document.getElementById("improveCreateTitleSup");
    const btnSave = document.getElementById("btnSaveImproveCreateSup");
    if (title) title.textContent = "Sửa đề xuất cải tiến";
    if (btnSave) btnSave.textContent = "Lưu thay đổi";
  }

  async function waitImproveCreateReady(timeoutMs = 4000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const st = state._create;
      if (st?.overlay?.els) return st;
      await new Promise(r => setTimeout(r, 60));
    }
    throw new Error("Form đề xuất chưa sẵn sàng");
  }

  function fillCreateFormFromItem(item) {
    const st = state._create;
    const els = st?.overlay?.els || {};
    if (!els || !item) return;

    if (els.tenDeXuat) els.tenDeXuat.value = item.tenDeXuat || "";
    if (els.khuVuc) els.khuVuc.value = item.khuVuc || "";
    if (els.line) els.line.value = item.line || "";
    if (els.may) els.may.value = item.may || "";
    if (els.vanDe) els.vanDe.value = item.vanDe || "";
    if (els.yTuong) els.yTuong.value = item.yTuong || "";
    if (els.loiIch) els.loiIch.value = item.loiIch || "";
    if (els.chiPhi) els.chiPhi.value = item.chiPhi || "";

    st.photoProblem?.setExistingUrls?.(Array.isArray(item.problemPhotos) ? item.problemPhotos : []);
    st.photoIdea?.setExistingUrls?.(Array.isArray(item.ideaPhotos) ? item.ideaPhotos : []);

    const oldResults = Array.isArray(item.resultPhotos) ? item.resultPhotos : [];
    (st.resultPhotos || []).forEach((box, i) => {
      box?.setExistingUrls?.(oldResults[i] ? [oldResults[i]] : []);
    });
  }

  function openEdit(item) {
    state._editId = String(item?.id || "").trim() || null;
    state._editItem = item || null;
    applyEditModeUI();
    openCreate();

    waitImproveCreateReady()
      .then(() => fillCreateFormFromItem(item))
      .catch((e) => {
        console.error(e);
        alert("Không mở được form sửa đề xuất.");
      });
  }

  // expose
  window.__IMPROVE_EXCEL_SUP = { openCreate, closeCreate, submitCreate, openPreview, closePreview, openEdit };

  // bind buttons once
  function bindOnce() {
    const bNew = document.getElementById("btnNewImproveSup");
    if (bNew && !bNew.__bound) {
      bNew.__bound = true;
      bNew.onclick = () => {
        state._editId = null;
        state._editItem = null;
        resetCreateModeUI();
        openCreate();
      };
    }

    const bClose = document.getElementById("btnCloseImproveCreateSup");
    if (bClose && !bClose.__bound) { bClose.__bound = true; bClose.onclick = () => closeCreate(); }

    const bCancel = document.getElementById("btnCancelImproveCreateSup");
    if (bCancel && !bCancel.__bound) { bCancel.__bound = true; bCancel.onclick = () => closeCreate(); }

    const bSave = document.getElementById("btnSaveImproveCreateSup");
    if (bSave && !bSave.__bound) { bSave.__bound = true; bSave.onclick = () => submitCreate(); }

    const bClosePrev = document.getElementById("btnCloseImprovePreviewSup");
    if (bClosePrev && !bClosePrev.__bound) { bClosePrev.__bound = true; bClosePrev.onclick = () => closePreview(); }
  }

  // script loaded at end of body; bind now + safe retry
  bindOnce();
  setTimeout(bindOnce, 300);
})();

// =======================
// PM REPORT — SUPERVISOR TAB
// =======================

// ✅ HARDCODE máy + cụm máy theo từng LINE (điền danh mục của bạn ở đây)
const PM_LINE_MACHINE_MAP = {
  "1": {
    "CFA 124 - 36": ["DRIVE", "MAGAZINE", "OPENING STATION", "PUSHING FEEDER", "MANDREL WHEEL", "BOTTOM HEATER", "LAT BOTTOM FOLDER", "LONGITUD BOT FOLDER", "BOTTOM PRESS", "TRANSFER STATION", "POCKET CHAIN", "BOTTOM GUIDE", "TOP PREFOLD STATION", "FILLING STATION", "VALVE ASSEMBLY", "TOP FORMING STATION", "PUSHER", "TRANSFER STATION", "SHEATHING", "POCKET CLEANING", "LUBRICATION", "COOLING", "PNEUMATIC", "TOP SEALING", "STEAM INJECTION", "H2O2 SYSTEM", "STERI HOODS FIL STAT", "STERILE AIR GENERATION", "EXHAUST SYSTEM", "ELEC PARTS GENERAL", "ELEC CONTROL SYSTEM"],
    "BUFFER": ["BELT SPIDER", "Chain and Extrusion", "Infeed Outfeed Assembly", "Take-up Assembly", "Interface Asssembly", "Drive Assembly", "Lube Assembly", "Sprockets Assembly"],
    "SA": ["Drum box unit", "Straw cutting unit", "Straw ejecting unit", "Belt conveyor unit", "Main conveyor unit", "Separation unit", "Heating unit & Sensor unit", "Hotmelt gun unit", "Drum slant unit"],
    "SK": ["Separation and divider", "Grouping", "Film unwinding device", "Film draw forth", "Folding and lengthways sealing", " Crossways sealing and discharge", "Shrinking", "Aligning station"],
    "TP": ["Separation and divider", "Grouping", "Turning cassette and cross pusher", "Main infeed", "Flap guides", "Magazine", "Blank withdraw", "Tray transport", "Hold down flaps and", "Hotmelt application", "Wrap-around-attachment"],
    "ROBOT": [],
  },
  "2": {
    "CFA 124 - 36": ["DRIVE", "MAGAZINE", "OPENING STATION", "PUSHING FEEDER", "MANDREL WHEEL", "BOTTOM HEATER", "LAT BOTTOM FOLDER", "LONGITUD BOT FOLDER", "BOTTOM PRESS", "TRANSFER STATION", "POCKET CHAIN", "BOTTOM GUIDE", "TOP PREFOLD STATION", "FILLING STATION", "VALVE ASSEMBLY", "TOP FORMING STATION", "PUSHER", "TRANSFER STATION", "SHEATHING", "POCKET CLEANING", "LUBRICATION", "COOLING", "PNEUMATIC", "TOP SEALING", "STEAM INJECTION", "H2O2 SYSTEM", "STERI HOODS FIL STAT", "STERILE AIR GENERATION", "EXHAUST SYSTEM", "ELEC PARTS GENERAL", "ELEC CONTROL SYSTEM"],
    "BUFFER": ["BELT SPIDER", "Chain and Extrusion", "Infeed Outfeed Assembly", "Take-up Assembly", "Interface Asssembly", "Drive Assembly", "Lube Assembly", "Sprockets Assembly"],
    "SA": ["Drum box unit", "Straw cutting unit", "Straw ejecting unit", "Belt conveyor unit", "Main conveyor unit", "Separation unit", "Heating unit & Sensor unit", "Hotmelt gun unit", "Drum slant unit"],
    "SK": ["Separation and divider", "Grouping", "Film unwinding device", "Film draw forth", "Folding and lengthways sealing", " Crossways sealing and discharge", "Shrinking", "Aligning station"],
    "TP": ["Separation and divider", "Grouping", "Turning cassette and cross pusher", "Main infeed", "Flap guides", "Magazine", "Blank withdraw", "Tray transport", "Hold down flaps and", "Hotmelt application", "Wrap-around-attachment"],
    "ROBOT": [],
  },
  "12": {
    "CFA 124 - 36": ["DRIVE", "MAGAZINE", "OPENING STATION", "PUSHING FEEDER", "MANDREL WHEEL", "BOTTOM HEATER", "LAT BOTTOM FOLDER", "LONGITUD BOT FOLDER", "BOTTOM PRESS", "TRANSFER STATION", "POCKET CHAIN", "BOTTOM GUIDE", "TOP PREFOLD STATION", "FILLING STATION", "VALVE ASSEMBLY", "TOP FORMING STATION", "PUSHER", "TRANSFER STATION", "SHEATHING", "POCKET CLEANING", "LUBRICATION", "COOLING", "PNEUMATIC", "TOP SEALING", "STEAM INJECTION", "H2O2 SYSTEM", "STERI HOODS FIL STAT", "STERILE AIR GENERATION", "EXHAUST SYSTEM", "ELEC PARTS GENERAL", "ELEC CONTROL SYSTEM"],
    "BUFFER": ["BELT SPIDER", "Chain and Extrusion", "Infeed Outfeed Assembly", "Take-up Assembly", "Interface Asssembly", "Drive Assembly", "Lube Assembly", "Sprockets Assembly"],
    "SA": ["Drum box unit", "Straw cutting unit", "Straw ejecting unit", "Belt conveyor unit", "Main conveyor unit", "Separation unit", "Heating unit & Sensor unit", "Hotmelt gun unit", "Drum slant unit"],
    "SK": ["Separation and divider", "Grouping", "Film unwinding device", "Film draw forth", "Folding and lengthways sealing", " Crossways sealing and discharge", "Shrinking", "Aligning station"],
    "TP": ["Separation and divider", "Grouping", "Turning cassette and cross pusher", "Main infeed", "Flap guides", "Magazine", "Blank withdraw", "Tray transport", "Hold down flaps and", "Hotmelt application", "Wrap-around-attachment"],
  },
  "15": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MEURER": ["INFEED DIVIDER", "SEPARATING", "GROUPING", "FOLDING CHANNEL"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "16": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MEURER": ["INFEED DIVIDER", "SEPARATING", "GROUPING", "FOLDING CHANNEL", "SHRINKER", "FILM"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "25": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "SW40": ["DIVIDER", "WRAPPER MODULE 1", "WRAPPER MODULE 2", "SHRINKER", "CONVEYOR MODULE"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "29": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MEURER": ["INFEED DIVIDER", "SEPARATING", "GROUPING", "FOLDING CHANNEL"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "3(2X3)": {
    "A3F": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "CAP25": ["CAPPING UNIT", "CAPPING SORTING UNIT", "ELECTRICAL EQUIPMENT"],
    "DIMC": ["PAPER WEB", "PUNCH ARRANGEMENT", "MOULDING ARRANGEMENT", "GRANULATE UNIT", "PNEUMATIC UNITS", "COOLING SYSTEM", "ELECTRICAL SYSTEM"],
    "CBP32": ["Infeed Unit", "Pattern Forming", "Tray Forming", "Magazine Unit", "Wrap Around Unit", "Electrical Equipment"],
  },
  "3(2X6)": {
    "A3F": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "CAP25": ["CAPPING UNIT", "CAPPING SORTING UNIT", "ELECTRICAL EQUIPMENT"],
    "DIMC": ["PAPER WEB", "PUNCH ARRANGEMENT", "MOULDING ARRANGEMENT", "GRANULATE UNIT", "PNEUMATIC UNITS", "COOLING SYSTEM", "ELECTRICAL SYSTEM"],
    "CBP32": ["Infeed Unit", "Pattern Forming", "Tray Forming", "Magazine Unit", "Wrap Around Unit", "Electrical Equipment"],
  },
  "7": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MS30": ["Infeed Unit", "Flight Bar", "Film Magazine", "Machine Body", "Cutting Unit", "Wrapping", "Shrink Tunnel"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "8": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MS30": ["Infeed Unit", "Flight Bar", "Film Magazine", "Machine Body", "Cutting Unit", "Wrapping", "Shrink Tunnel"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "9": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MS30": ["Infeed Unit", "Flight Bar", "Film Magazine", "Machine Body", "Cutting Unit", "Wrapping", "Shrink Tunnel"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "11": {
    "A1": ["AUTOMATIC SPLICING UNIT", "SUPPER STRUCTURE", "PLATFORM", "MAIN BODY"],
    "ROBOT": ["MÁY CẤP THÙNG", "ROBOT", "MÁY DÁN THÙNG"],
  },
  "23": {
    "A1": ["AUTOMATIC SPLICING UNIT", "SUPPER STRUCTURE", "PLATFORM", "MAIN BODY"],
    "CBP12": ["INFEED UNIT", "GROUPING UNIT", "MERGE UNIT", "MAGAZINE UNIT", "BLANK PICKER", "BOX FOLDING UNIT", "BOX TRANSPORT", "OUTFEED", "FRAME", "DOOR AND COVER", "SUPPLY UNIT"],
  },
};

function _pmEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[m]));
}

function _pmParseImgList(v) {
  const s = String(v || "").trim();
  if (!s) return [];
  // JSON array
  try {
    const a = JSON.parse(s);
    if (Array.isArray(a)) return a.map(x => String(x || "").trim()).filter(Boolean);
  } catch { }
  // legacy delimiter
  if (s.includes("||")) return s.split("||").map(x => x.trim()).filter(Boolean);
  // legacy single
  return [s];
}

function _pmSetImgList(hiddenEl, arr) {
  const uniq = Array.from(new Set((arr || []).map(x => String(x || "").trim()).filter(Boolean)));
  hiddenEl.value = JSON.stringify(uniq);
  return uniq;
}

async function _pmApiJson(url, method, data) {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || j.ok === false) throw new Error(j?.error || res.statusText || "Request failed");
  return j;
}

function _pmNormalizeLineKey(line) {
  let s = String(line || "").trim();
  if (!s) return "";

  s = s.toLowerCase();
  s = s.replace(/^line\s*/i, ""); // "Line 3(2x3)" -> "3(2x3)"
  s = s.replace(/\s+/g, "");      // bỏ khoảng trắng
  s = s.replace(/[–—]/g, "-");    // chuẩn hóa dấu gạch nếu có

  return s;
}

function _pmResolvePmLineMap(line) {
  const exact = PM_LINE_MACHINE_MAP[line];
  if (exact) return exact;

  const norm = _pmNormalizeLineKey(line);
  if (!norm) return null;

  const matchedKey = Object.keys(PM_LINE_MACHINE_MAP).find(
    (k) => _pmNormalizeLineKey(k) === norm
  );

  return matchedKey ? PM_LINE_MACHINE_MAP[matchedKey] : null;
}

function _pmGetCumMayOptions(line) {
  const map = _pmResolvePmLineMap(line);
  return map ? Object.keys(map) : [];
}

function _pmGetMayOptions(line, cumMay) {
  const map = _pmResolvePmLineMap(line);
  if (!map) return [];
  return Array.isArray(map[cumMay]) ? map[cumMay] : [];
}

let __pmSupBound = false;
// =========================
// PM REPORT - PEOPLE BY LINE (multi dropdown)
// =========================
window.__PM_LINE_EMPLOYEES = window.__PM_LINE_EMPLOYEES || {}; // cache { [line]: [{id,name}] }

async function _pmLoadEmployeesByLine(line) {
  const l = String(line || "").trim();
  const cacheKey = _pmNormalizeLineKey(l);

  if (!l) return [];
  if (cacheKey && Array.isArray(window.__PM_LINE_EMPLOYEES[cacheKey])) {
    return window.__PM_LINE_EMPLOYEES[cacheKey];
  }

  const res = await _pmApiJson(
    `/api/supervisor/pm-report/employees?line=${encodeURIComponent(l)}`,
    "GET"
  );
  const items = Array.isArray(res.items) ? res.items : [];

  if (cacheKey) window.__PM_LINE_EMPLOYEES[cacheKey] = items;
  return items;
}

function _pmParseSelectedNames(raw) {
  const s = String(raw || "").trim();
  if (!s) return [];
  // hỗ trợ cả "a, b" và "a||b" (nếu dữ liệu cũ có)
  if (s.includes("||")) return s.split("||").map(x => x.trim()).filter(Boolean);
  return s.split(",").map(x => x.trim()).filter(Boolean);
}

function _pmSetUserDdButtonText(wrap, names) {
  const btn = wrap?.querySelector(".pm-userdd-btn");
  if (!btn) return;
  btn.textContent = (names && names.length) ? names.join(", ") : "Chọn người...";
}

async function _pmBindUserMultiDropdown(tr) {
  const wrap = tr.querySelector(".pm-userdd");
  if (!wrap) return;

  const hidden = wrap.querySelector("input.pm-nguoi"); // hidden input
  const btn = wrap.querySelector(".pm-userdd-btn");
  const menu = wrap.querySelector(".pm-userdd-menu");
  const listEl = wrap.querySelector(".pm-userdd-list");
  const btnAll = wrap.querySelector(".pm-userdd-all");
  const btnNone = wrap.querySelector(".pm-userdd-none");

  const lineEl = tr.querySelector(".pm-line");
  const getLine = () => String(lineEl?.value || "").trim();

  const syncFromHidden = () => {
    const selected = new Set(_pmParseSelectedNames(hidden?.value));
    _pmSetUserDdButtonText(wrap, Array.from(selected));
    // tick UI nếu list đã render
    listEl?.querySelectorAll('input[type="checkbox"][data-name]').forEach(cb => {
      const name = cb.getAttribute("data-name") || "";
      cb.checked = selected.has(name);
    });
  };

  const renderListForLine = async () => {
    const line = getLine();
    const selected = new Set(_pmParseSelectedNames(hidden?.value));
    const people = await _pmLoadEmployeesByLine(line);

    listEl.innerHTML = people.map(p => {
      const name = String(p?.name || "").trim();
      const safe = _pmEsc(name);
      const checked = selected.has(name) ? "checked" : "";
      return `
        <label style="display:flex; gap:8px; align-items:center;">
          <input type="checkbox" data-name="${safe}" ${checked}>
          <span>${safe}</span>
        </label>
      `;
    }).join("");

    // bind checkbox events
    listEl.querySelectorAll('input[type="checkbox"][data-name]').forEach(cb => {
      cb.addEventListener("change", () => {
        const picked = [];
        listEl.querySelectorAll('input[type="checkbox"][data-name]').forEach(x => {
          if (x.checked) picked.push(x.getAttribute("data-name"));
        });
        hidden.value = picked.join(", ");
        _pmSetUserDdButtonText(wrap, picked);
      });
    });

    _pmSetUserDdButtonText(wrap, Array.from(selected));
  };

  // toggle dropdown
  btn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const isOpen = menu.style.display === "block";
    if (isOpen) { menu.style.display = "none"; return; }

    await renderListForLine();
    menu.style.display = "block";
  });

  // close when click outside
  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target)) menu.style.display = "none";
  });

  // select all / none
  btnAll?.addEventListener("click", () => {
    const picked = [];
    listEl.querySelectorAll('input[type="checkbox"][data-name]').forEach(cb => {
      cb.checked = true;
      picked.push(cb.getAttribute("data-name"));
    });
    hidden.value = picked.join(", ");
    _pmSetUserDdButtonText(wrap, picked);
  });

  btnNone?.addEventListener("click", () => {
    listEl.querySelectorAll('input[type="checkbox"][data-name]').forEach(cb => cb.checked = false);
    hidden.value = "";
    _pmSetUserDdButtonText(wrap, []);
  });

  // nếu đổi line thì reset selection (để đúng “người thuộc line đó”)
  lineEl?.addEventListener("change", async () => {
    hidden.value = "";
    _pmSetUserDdButtonText(wrap, []);
    if (menu.style.display === "block") await renderListForLine();
  });

  // init
  syncFromHidden();
}
function initPmReportSup() {
  if (__pmSupBound) return;
  __pmSupBound = true;

  document.getElementById("btnPmSupReload")?.addEventListener("click", pmReportSupLoad);
  document.getElementById("btnPmSupAdd")?.addEventListener("click", pmReportSupAddEmptyRow);
  document.getElementById("pmSupLineFilter")?.addEventListener("change", pmReportSupLoad);
}

async function pmReportSupLoadMeta() {
  const meta = await _pmApiJson("/api/supervisor/pm-report/meta", "GET");
  const lines = Array.isArray(meta.lines) ? meta.lines : [];
  window.__PM_SUP_LINES = lines;

  const sel = document.getElementById("pmSupLineFilter");
  if (!sel) return;

  const cur = sel.value;
  sel.innerHTML =
    `<option value="">Tất cả</option>` +
    lines.map((l) => `<option value="${_pmEsc(l)}">${_pmEsc(l)}</option>`).join("");

  if (cur && lines.includes(cur)) sel.value = cur;
}

function _pmDateToTs(v) {
  if (v == null) return 0;
  if (v instanceof Date && !isNaN(v.getTime())) return v.getTime();

  const s = String(v).trim();
  if (!s) return 0;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00`);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("/");
    const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00`);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("-");
    const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00`);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  const d = new Date(s);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

function _pmSortNewestFirst(items) {
  return [...(Array.isArray(items) ? items : [])].sort((a, b) => {
    const timeA = Math.max(
      _pmDateToTs(a?.ngayLam),
      _pmDateToTs(a?.updatedAt),
      _pmDateToTs(a?.createdAt)
    );
    const timeB = Math.max(
      _pmDateToTs(b?.ngayLam),
      _pmDateToTs(b?.updatedAt),
      _pmDateToTs(b?.createdAt)
    );

    if (timeB !== timeA) return timeB - timeA;

    const ttA = Number.parseInt(String(a?.tt ?? "").replace(/[^\d-]/g, ""), 10);
    const ttB = Number.parseInt(String(b?.tt ?? "").replace(/[^\d-]/g, ""), 10);

    if (Number.isFinite(ttB) && Number.isFinite(ttA) && ttB !== ttA) {
      return ttB - ttA;
    }

    return String(b?.tt || "").localeCompare(String(a?.tt || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

async function pmReportSupLoad() {
  await pmReportSupLoadMeta();

  const sel = document.getElementById("pmSupLineFilter");
  const line = (sel?.value || "").trim();

  const url = line
    ? `/api/supervisor/pm-report?line=${encodeURIComponent(line)}`
    : `/api/supervisor/pm-report`;

  const data = await _pmApiJson(url, "GET");
  const items = _pmSortNewestFirst(Array.isArray(data.items) ? data.items : []);

  pmReportSupRender(items);
}

function pmReportSupRender(items) {
  const tbody = document.querySelector("#pmSupTable tbody");
  if (!tbody) return;

  const lines = window.__PM_SUP_LINES || [];
  tbody.innerHTML = items.map((it) => pmReportSupRowHtml(it, lines)).join("");
  tbody.querySelectorAll("tr[data-tt]").forEach((tr) => pmReportSupBindRow(tr));
}

function pmReportSupRowHtml(it, lines) {
  const tt = String(it.tt || "").trim();
  const lineVal = String(it.line || "").trim();
  const cumVal = String(it.cumMay || "").trim();
  const mayVal = String(it.may || "").trim();
  const hinhAnh = String(it.hinhAnh || "").trim();

  const imgUrl = !hinhAnh
    ? ""
    : (hinhAnh.startsWith("data:image")
      ? hinhAnh
      : `/api/supervisor/pm-report/image/${encodeURIComponent(hinhAnh)}`);

  const lineOptions = (lines || []).map(l => {
    const v = String(l || "").trim();
    const sel = v === lineVal ? "selected" : "";
    return `<option value="${_pmEsc(v)}" ${sel}>${_pmEsc(v)}</option>`;
  }).join("");

  return `
  <tr data-tt="${_pmEsc(tt)}" data-cum="${_pmEsc(cumVal)}" data-may="${_pmEsc(mayVal)}">
    <td>
  <div class="pm-userdd" style="position:relative;">
    <button type="button" class="pm-userdd-btn" style="width:100%; text-align:left; padding:6px 8px;">
      Chọn người...
    </button>

    <input class="pm-nguoi" type="hidden" value="${_pmEsc(it.nguoiThucHien || "")}">

    <div class="pm-userdd-menu"
      style="display:none; position:absolute; z-index:50; top:100%; left:0; right:0;
             background:#fff; border:1px solid #d1d5db; border-radius:8px; padding:8px; max-height:260px; overflow:auto;">
      <div style="display:flex; gap:8px; margin-bottom:8px;">
        <button type="button" class="pm-userdd-all" style="padding:4px 8px;">Select all</button>
        <button type="button" class="pm-userdd-none" style="padding:4px 8px;">Unselect all</button>
      </div>
      <div class="pm-userdd-list" style="display:flex; flex-direction:column; gap:6px;"></div>
    </div>
  </div>
</td>
    <td><input class="pm-ngay" type="date" value="${_pmEsc(it.ngayLam || "")}"></td>
    <td><input class="pm-nghin" value="${_pmEsc(it.nghinGio || "")}"></td>

    <td>
      <select class="pm-line">
        ${lineOptions}
      </select>
    </td>

    <td><select class="pm-cum"></select></td>
    <td><select class="pm-may"></select></td>

    <td><textarea class="pm-mota">${_pmEsc(it.moTa || "")}</textarea></td>
    <td><input class="pm-mapart" value="${_pmEsc(it.maPart || "")}"></td>
    <td><textarea class="pm-hanhdong">${_pmEsc(it.hanhDong || "")}</textarea></td>
    <td><textarea class="pm-dexuat">${_pmEsc(it.deXuat || "")}</textarea></td>

        <td class="pm-imgcell">
      <div class="pm-imgwrap">
        ${(() => {
      const imgs = _pmParseImgList(hinhAnh);
      if (!imgs.length) {
        return `<img class="pm-thumb pm-thumb--placeholder" src="">`;
      }
      return imgs.map((val, idx) => {
        const url = val.startsWith("data:image")
          ? val
          : `/api/supervisor/pm-report/image/${encodeURIComponent(val)}`;
        return `
              <div class="pm-imgitem" data-idx="${idx}">
                <img class="pm-thumb" src="${_pmEsc(url)}">
                <button type="button" class="pm-imgdel" title="Xóa ảnh">×</button>
              </div>
            `;
      }).join("");
    })()}
      </div>

      <input class="pm-hinhanh" type="hidden" value="${_pmEsc(hinhAnh || "")}">
      <input class="pm-imgfile" type="file" accept="image/*" multiple>
    </td>

    <td><input class="pm-chuy" value="${_pmEsc(it.chuY || "")}"></td>

    <td class="pmreport-actions" style="text-align:center;">
      <button class="pm-save">Lưu</button>
      <button class="pm-del">Xóa</button>
    </td>
  </tr>`;
}

function pmReportSupBindRow(tr) {
  const lineEl = tr.querySelector(".pm-line");
  const cumEl = tr.querySelector(".pm-cum");
  const mayEl = tr.querySelector(".pm-may");
  _pmBindUserMultiDropdown(tr);

  const refreshCumMay = () => {
    const line = (lineEl?.value || "").trim();

    const cums = _pmGetCumMayOptions(line);
    const curCum = cumEl.dataset.cur || "";
    cumEl.innerHTML = cums.length
      ? `<option value=""></option>` + cums.map((c) => `<option value="${_pmEsc(c)}">${_pmEsc(c)}</option>`).join("")
      : `<option value="">(Chưa cấu hình)</option>`;

    if (curCum && cums.includes(curCum)) cumEl.value = curCum;
    else cumEl.value = "";

    refreshMay();
  };

  const refreshMay = () => {
    const line = (lineEl?.value || "").trim();
    const cum = (cumEl?.value || "").trim();

    const mays = _pmGetMayOptions(line, cum);
    const curMay = mayEl.dataset.cur || "";
    mayEl.innerHTML = mays.length
      ? `<option value=""></option>` + mays.map((m) => `<option value="${_pmEsc(m)}">${_pmEsc(m)}</option>`).join("")
      : `<option value="">(Chưa cấu hình)</option>`;

    if (curMay && mays.includes(curMay)) mayEl.value = curMay;
    else mayEl.value = "";
  };

  // init selected from data attributes
  cumEl.dataset.cur = tr.getAttribute("data-cum") || "";
  mayEl.dataset.cur = tr.getAttribute("data-may") || "";

  refreshCumMay();

  lineEl?.addEventListener("change", () => {
    cumEl.dataset.cur = "";
    mayEl.dataset.cur = "";
    refreshCumMay();
  });
  cumEl?.addEventListener("change", () => {
    mayEl.dataset.cur = "";
    refreshMay();
  });

  tr.querySelector(".pm-save")?.addEventListener("click", async () => {
    const tt = String(tr.getAttribute("data-tt") || "").trim();

    const payload = {
      nguoiThucHien: (tr.querySelector(".pm-nguoi")?.value || "").trim(),
      ngayLam: (tr.querySelector(".pm-ngay")?.value || "").trim(),
      nghinGio: (tr.querySelector(".pm-nghin")?.value || "").trim(),
      line: (lineEl?.value || "").trim(),
      cumMay: (cumEl?.value || "").trim(),
      may: (mayEl?.value || "").trim(),
      moTa: (tr.querySelector(".pm-mota")?.value || "").trim(),
      maPart: (tr.querySelector(".pm-mapart")?.value || "").trim(),
      hanhDong: (tr.querySelector(".pm-hanhdong")?.value || "").trim(),
      deXuat: (tr.querySelector(".pm-dexuat")?.value || "").trim(),
      hinhAnh: (tr.querySelector(".pm-hinhanh")?.value || "").trim(),
      chuY: (tr.querySelector(".pm-chuy")?.value || "").trim(),
    };

    try {
      if (!payload.line) throw new Error("Bạn chưa chọn Line");

      if (tt) {
        await _pmApiJson(`/api/supervisor/pm-report/update/${encodeURIComponent(tt)}`, "POST", payload);
      } else {
        await _pmApiJson(`/api/supervisor/pm-report/add`, "POST", payload);
      }
      await pmReportSupLoad();
      alert("Đã lưu");
    } catch (e) {
      console.error(e);
      alert(e.message || "Lỗi lưu");
    }
  });

  tr.querySelector(".pm-del")?.addEventListener("click", async () => {
    const tt = String(tr.getAttribute("data-tt") || "").trim();
    if (!tt) { tr.remove(); return; }
    if (!confirm(`Xóa dòng TT=${tt}?`)) return;

    try {
      await _pmApiJson(`/api/supervisor/pm-report/delete/${encodeURIComponent(tt)}`, "DELETE");
      await pmReportSupLoad();
      alert("Đã xóa");
    } catch (e) {
      console.error(e);
      alert(e.message || "Lỗi xóa");
    }
  });

  // ✅ Upload ảnh
  const fileInput = tr.querySelector(".pm-imgfile");
  const hiddenName = tr.querySelector(".pm-hinhanh");
  const wrap = tr.querySelector(".pm-imgwrap");

  const renderImgs = () => {
    const imgs = _pmParseImgList(hiddenName.value);
    if (!imgs.length) {
      wrap.innerHTML = `<img class="pm-thumb pm-thumb--placeholder" src="">`;
      return;
    }
    wrap.innerHTML = imgs.map((val, idx) => {
      const url = val.startsWith("data:image")
        ? val
        : `/api/supervisor/pm-report/image/${encodeURIComponent(val)}`;
      return `
        <div class="pm-imgitem" data-idx="${idx}">
          <img class="pm-thumb" src="${_pmEsc(url)}">
          <button type="button" class="pm-imgdel" title="Xóa ảnh">×</button>
        </div>
      `;
    }).join("");
  };

  // init render (trường hợp load từ excel đã có ảnh)
  renderImgs();

  // delete one image
  wrap?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".pm-imgdel");
    if (!btn) return;
    const item = btn.closest(".pm-imgitem");
    const idx = Number(item?.dataset?.idx);
    if (!Number.isFinite(idx)) return;

    const imgs = _pmParseImgList(hiddenName.value);
    imgs.splice(idx, 1);
    _pmSetImgList(hiddenName, imgs);
    renderImgs();
  });

  // upload multiple
  fileInput?.addEventListener("change", async () => {
    const files = Array.from(fileInput.files || []);
    if (!files.length) return;

    try {
      const cur = _pmParseImgList(hiddenName.value);

      for (const f of files) {
        const fd = new FormData();
        fd.append("image", f);

        const res = await fetch("/api/supervisor/pm-report/upload-image", {
          method: "POST",
          credentials: "include",
          body: fd,
        });

        const j = await res.json().catch(() => null);
        if (!res.ok || !j || j.ok === false) throw new Error(j?.error || res.statusText || "Upload failed");

        const val = String(j.fileName || j.filename || j.dataUrl || "").trim();
        if (val) cur.push(val);
      }

      _pmSetImgList(hiddenName, cur);
      renderImgs();
      fileInput.value = "";
      toast?.success?.("Đã upload ảnh");
    } catch (e) {
      console.error(e);
      toast?.error?.(e.message || "Lỗi upload ảnh");
      fileInput.value = "";
    }
  });

}

function pmReportSupAddEmptyRow() {
  const tbody = document.querySelector("#pmSupTable tbody");
  if (!tbody) return;

  const lines = window.__PM_SUP_LINES || [];

  const it = {
    tt: "",
    nguoiThucHien: "",
    ngayLam: "",
    nghinGio: "",
    line: lines[0] || "",
    cumMay: "",
    may: "",
    moTa: "",
    maPart: "",
    hanhDong: "",
    deXuat: "",
    hinhAnh: "",
    chuY: "",
  };

  const html = pmReportSupRowHtml(it, lines);
  tbody.insertAdjacentHTML("afterbegin", html);
  const tr = tbody.querySelector("tr[data-tt]");
  pmReportSupBindRow(tr);
}
