// controllers/scoringAutoController.js
// Auto import SCORING: MTBF, TAGGING, FPFS, Ngày/Tuần, KAIZEN, RCFA

const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const {
  readCriticalTasks,
  writeCriticalTasks,
} = require('../repositories/criticalControlRepo');
const dayjs = require('dayjs');
const isoWeek = require('dayjs/plugin/isoWeek');
const isoWeeksInYear = require('dayjs/plugin/isoWeeksInYear');
const isLeapYear = require('dayjs/plugin/isLeapYear');

const { readSheet, writeSheet } = require('../utils/excel');
const { normalizeLines } = require('../utils/lines');

const { readShifts } = require('../repositories/shiftRepo');
const { readImprovements } = require('../repositories/improvementRepo');
const { readRcfaTrackingRows } = require('../repositories/rcfaTrackingRepo');

const {
  SCORING_SHEETS,
  readScoringSheet,
  writeScoringSheet,
} = require('../repositories/scoringRepo');

dayjs.extend(isoWeek);
dayjs.extend(isLeapYear);
dayjs.extend(isoWeeksInYear);

const DATA_DIR = path.join(__dirname, '..', 'data');
const EMS_DATA_XLSX = path.join(DATA_DIR, 'EMS_DATA.xlsx');
const USERS_XLSX = path.join(DATA_DIR, 'users.xlsx');
const SHIFTS_XLSX = path.join(DATA_DIR, 'shifts.xlsx');
const IMPROVEMENTS_XLSX = path.join(DATA_DIR, 'improvements.xlsx');
const RCFA_TRACKING_XLSX = path.join(DATA_DIR, 'REPORT', 'RCFA', 'RCFA_Tracking.xlsx');

const SCORE_SHEET = 'BẢNG ĐIỂM';
const HISTORY_SHEET = 'HISTORY';
const META_SHEET = 'SCORING_AUTO_META';

const OLD_SCORING_KPI_API_URL = process.env.OLD_SCORING_KPI_API_URL || '';
const OLD_FPFS_API_URL = process.env.OLD_FPFS_API_URL || '';
const OLD_SCORING_API_TOKEN = process.env.OLD_SCORING_API_TOKEN || process.env.OLD_LE_API_TOKEN || '';

const AUTO_COLS = ['MTBF', 'TAG', 'Ngày/Tuần', 'KAIZEN', 'RCFA', 'FPFS'];
const RECALC_INPUT_COLS = ['MTBF', 'TAG', 'Ngày/Tuần', 'KAIZEN', 'RCFA', 'FPFS', 'TUÂN THỦ'];
const SCORING_AUTO_DEBUG = process.env.SCORING_AUTO_DEBUG === '1';


function stripVN(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normKey(s) {
  return stripVN(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normEmail(s) {
  return String(s ?? '').trim().toLowerCase();
}

function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return dayjs(v).format('YYYY-MM-DD');
  return String(v).trim();
}

async function readScoreRows() {
  return readScoringSheet(SCORING_SHEETS.score);
}

async function writeScoreRows(rows) {
  return writeScoringSheet(SCORING_SHEETS.score, rows);
}

async function readScoreHistoryRows() {
  return readScoringSheet(SCORING_SHEETS.history);
}

async function writeScoreHistoryRows(rows) {
  return writeScoringSheet(SCORING_SHEETS.history, rows);
}

async function readScoreAutoMetaRows() {
  return readScoringSheet(SCORING_SHEETS.autoMeta);
}

async function writeScoreAutoMetaRows(rows) {
  return writeScoringSheet(SCORING_SHEETS.autoMeta, rows);
}

function jsonRowsToSheet(rows) {
  const list = Array.isArray(rows) ? rows : [];

  if (list.length > 0) {
    return XLSX.utils.json_to_sheet(list);
  }

  return XLSX.utils.aoa_to_sheet([[]]);
}

function parseDateLoose(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) return dayjs(v).format('YYYY-MM-DD');

  if (typeof v === 'number' && Number.isFinite(v)) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return dayjs(new Date(d.y, d.m - 1, d.d)).format('YYYY-MM-DD');
  }

  const s = String(v).trim();
  if (!s) return '';

  const iso = dayjs(s);
  if (iso.isValid()) return iso.format('YYYY-MM-DD');

  const m = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (m) {
    const d = dayjs(`${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`);
    if (d.isValid()) return d.format('YYYY-MM-DD');
  }

  return '';
}

function weekRange(week, year) {
  const y = Number(year);
  const w = Number(week);
  if (!Number.isFinite(y) || !Number.isFinite(w) || w < 1 || w > 53) {
    const err = new Error('week/year không hợp lệ');
    err.status = 400;
    throw err;
  }

  const maxWeek = dayjs(`${y}-12-28`).isoWeeksInYear();
  if (w > maxWeek) {
    const err = new Error(`Năm ${y} chỉ có ${maxWeek} tuần ISO`);
    err.status = 400;
    throw err;
  }

  const start = dayjs(`${y}-01-04`).isoWeek(w).isoWeekday(1).startOf('day');
  const end = start.add(6, 'day').endOf('day');
  return {
    week: w,
    year: y,
    from: start.format('YYYY-MM-DD'),
    to: end.format('YYYY-MM-DD'),
  };
}

function toNumber(v, fallback = 0) {
  if (v == null || v === '') return fallback;
  const n = Number(String(v).replace(',', '.').trim());
  return Number.isFinite(n) ? n : fallback;
}

function round0(v) {
  const n = toNumber(v, 0);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function safeRead(file, sheet) {
  try {
    if (!fs.existsSync(file)) return [];
    return readSheet(file, sheet) || [];
  } catch (e) {
    console.warn('[SCORING_AUTO] read sheet failed:', file, sheet, e?.message || e);
    return [];
  }
}

function readUsers() {
  const rows = safeRead(USERS_XLSX, 'users');
  return rows
    .map((u) => {
      const id = cellText(u.id || u.ID || u.employeeId);
      const name = cellText(u.fullName || u.name || u.fname || u.username || u.NAME);
      const email = normEmail(u.email || u.Email || u.mail);
      const role = cellText(u.role || u.Role).toLowerCase();
      const title = cellText(u.chucVu || u['Chức vụ'] || u.chuc_vu || u.position || u.title || u.Title);
      const lines = normalizeLines(u.lines || u.line || u.Line || u.LINE).map(String);
      return { raw: u, id, name, email, role, title, lines };
    })
    .filter((u) => u.id || u.name || u.email);
}

function userIndexes(users) {
  const byId = new Map();
  const byName = new Map();
  const byEmail = new Map();

  for (const u of users) {
    if (u.id) byId.set(String(u.id), u);
    if (u.name) byName.set(normKey(u.name), u);
    if (u.email) byEmail.set(normEmail(u.email), u);
  }

  return { byId, byName, byEmail };
}

async function readScoringPeople(week, year) {
  try {
    const rows = await readScoreRows();

    if (!Array.isArray(rows) || rows.length === 0) return [];

    const out = [];

    for (const r of rows) {
      const id = cellText(
        r.ID ||
        r.id ||
        r.employeeId ||
        r.employee_id ||
        r.userId
      );

      if (!id) continue;

      const rwRaw = r['Tuần'] ?? r.week ?? r.Week;
      const ryRaw = r['Năm'] ?? r.year ?? r.Year;

      if (rwRaw !== undefined && ryRaw !== undefined && String(rwRaw).trim() && String(ryRaw).trim()) {
        const rw = Number(cellText(rwRaw));
        const ry = Number(cellText(ryRaw));

        if (
          Number.isFinite(rw) &&
          Number.isFinite(ry) &&
          (rw !== Number(week) || ry !== Number(year))
        ) {
          continue;
        }
      }

      out.push({
        raw: r,
        id,
        name: cellText(
          r.NAME ||
          r.Name ||
          r['HỌ TÊN'] ||
          r['Họ tên'] ||
          r.employeeName ||
          r.fullName
        ),
        email: '',
        role: '',
        title: cellText(r['Chức vụ'] || r.Role || r.role),
        lines: [],
      });
    }

    return out;
  } catch (e) {
    console.warn('[SCORING_AUTO] read scoring people failed:', e?.message || e);
    return [];
  }
}

function mergeUsers(primaryUsers, fallbackUsers) {
  const byId = new Map();

  for (const u of fallbackUsers || []) {
    if (u?.id) byId.set(String(u.id), u);
  }

  for (const u of primaryUsers || []) {
    if (!u?.id) continue;
    const old = byId.get(String(u.id)) || {};
    byId.set(String(u.id), {
      ...old,
      ...u,
      name: u.name || old.name || '',
      email: u.email || old.email || '',
      role: u.role || old.role || '',
      title: u.title || old.title || '',
      lines: Array.isArray(u.lines) && u.lines.length ? u.lines : (old.lines || []),
    });
  }

  return Array.from(byId.values()).filter((u) => u.id || u.name || u.email);
}

function resolveUserFromLegacy(row, indexes) {
  const email = normEmail(row?.email || row?.Email || row?.employee_email);
  const name = cellText(row?.employee_name || row?.employee || row?.name || row?.fname || row?.nguoi_phat_hien);
  if (email && indexes.byEmail.has(email)) return indexes.byEmail.get(email);
  if (name && indexes.byName.has(normKey(name))) return indexes.byName.get(normKey(name));
  return null;
}

function initScoreMap(users) {
  const map = new Map();
  users.forEach((u) => {
    if (!u.id) return;
    map.set(String(u.id), {
      id: String(u.id),
      name: u.name,
      MTBF: '',
      TAG: '',
      FPFS: '',
      'Ngày/Tuần': '',
      KAIZEN: '',
      RCFA: '',
      sources: {},
    });
  });
  return map;
}

async function postLegacyJson(url, formObj, label) {
  if (!url) {
    const err = new Error(`Thiếu URL ${label} trong .env`);
    err.status = 500;
    throw err;
  }
  if (!OLD_SCORING_API_TOKEN) {
    const err = new Error('Thiếu OLD_SCORING_API_TOKEN hoặc OLD_LE_API_TOKEN trong .env');
    err.status = 500;
    throw err;
  }

  const body = new URLSearchParams();
  Object.entries(formObj || {}).forEach(([k, v]) => body.append(k, String(v ?? '')));
  body.append('token', OLD_SCORING_API_TOKEN);

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-API-TOKEN': OLD_SCORING_API_TOKEN,
    },
    body: body.toString(),
  });

  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`${label} HTTP ${resp.status}: ${text.slice(0, 300)}`);
    err.status = 502;
    throw err;
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    const err = new Error(`${label} không trả JSON hợp lệ: ${text.slice(0, 300)}`);
    err.status = 502;
    throw err;
  }

  if (json.ok === false || json.success === false) {
    const err = new Error(json.error || json.message || `${label} báo lỗi`);
    err.status = 502;
    throw err;
  }
  return json;
}

async function fetchLegacyKpi({ from, to }) {
  const json = await postLegacyJson(
    OLD_SCORING_KPI_API_URL,
    { op: 'api_scoring_kpi', from, to, line: 'all' },
    'OLD_SCORING_KPI_API_URL'
  );
  return Array.isArray(json.rows) ? json.rows : [];
}

async function fetchLegacyFpfs({ from, to }) {
  const json = await postLegacyJson(
    OLD_FPFS_API_URL,
    { op: 'api_fpfs', from, to },
    'OLD_FPFS_API_URL'
  );
  return Array.isArray(json.rows) ? json.rows : [];
}

function applyLegacyKpi(scoreMap, rows, indexes) {
  let matched = 0;
  for (const row of rows || []) {
    const user = resolveUserFromLegacy(row, indexes);
    if (!user?.id) continue;
    const rec = scoreMap.get(String(user.id));
    if (!rec) continue;

    if (row.MTBF != null || row.mtbf != null || row.mtbf_minutes != null) {
      rec.MTBF = round0(row.MTBF ?? row.mtbf ?? row.mtbf_minutes);
      rec.sources.MTBF = 'legacy_mtbf';
    }
    if (row.TAG != null || row.tag != null || row.tag_process_count != null) {
      rec.TAG = round0(row.TAG ?? row.tag ?? row.tag_process_count);
      rec.sources.TAG = 'legacy_tagging';
    }
    matched += 1;
  }
  return matched;
}

function applyLegacyFpfs(scoreMap, rows, indexes) {
  let matched = 0;
  for (const row of rows || []) {
    const user = resolveUserFromLegacy(row, indexes);
    if (!user?.id) continue;
    const rec = scoreMap.get(String(user.id));
    if (!rec) continue;

    rec.FPFS = round0(row.FPFS ?? row.fpfs ?? row.count ?? row.total_count);
    rec.sources.FPFS = 'legacy_fpfs';
    matched += 1;
  }
  return matched;
}

async function countShifts(scoreMap, { from, to }) {
  const rows = await readShifts();
  const fromD = dayjs(from);
  const toD = dayjs(to);

  const cnt = new Map();

  rows.forEach((r) => {
    const id = cellText(r.employeeId || r.userId || r.id || r.ID);
    if (!id) return;

    const d = parseDateLoose(r.date || r.ngay || r.Date);
    if (!d) return;

    const dd = dayjs(d);
    if (dd.isBefore(fromD, 'day') || dd.isAfter(toD, 'day')) return;

    cnt.set(String(id), (cnt.get(String(id)) || 0) + 1);
  });

  let matched = 0;

  for (const [id, n] of cnt.entries()) {
    const rec = scoreMap.get(String(id));
    if (!rec) continue;

    rec['Ngày/Tuần'] = n;
    rec.sources['Ngày/Tuần'] =
      process.env.SHIFT_STORAGE_MODE === 'postgres'
        ? 'postgres:shifts'
        : 'shifts.xlsx';

    matched += 1;
  }

  return matched;
}

function isKaizenConfirmedStatus(statusRaw) {
  const s = normKey(statusRaw);
  return [
    'confirmed',
    'approved',
    'confirm',
    'approve',
    'xac nhan',
    'da xac nhan',
    'duyet',
    'da duyet',
    'dong y',
    'accepted',
    'accept',
  ].includes(s);
}

function isKaizenRejectedStatus(statusRaw) {
  const s = normKey(statusRaw);
  return [
    'rejected',
    'reject',
    'cancelled',
    'canceled',
    'huy',
    'da huy',
    'tu choi',
    'bi tu choi',
  ].includes(s);
}

function splitPeopleNames(value) {
  return String(value ?? '')
    .split(/[,;\n，；]+/g)
    .map((x) => cellText(x))
    .filter(Boolean);
}

function resolveKaizenUsers(row, indexes) {
  const out = new Map();
  const add = (u, fallbackName = '') => {
    if (!u?.id) return;
    const id = String(u.id);
    if (!out.has(id)) {
      out.set(id, {
        id,
        name: u.name || fallbackName || '',
      });
    }
  };

  const employeeId = cellText(row.employeeId || row.userId || row.ID || row.idNhanVien || row.maNhanVien);
  const employeeName = cellText(row.employeeName || row.nhanVien || row.fullName || row.name || row['Họ tên']);

  // Ưu tiên ID trong file improvements. Nếu users.xlsx thiếu người này,
  // vẫn giữ ID để ghi được vào dòng SCORING có cùng ID.
  if (employeeId) {
    add(indexes.byId.get(employeeId) || { id: employeeId, name: employeeName }, employeeName);
  }

  // Một số đề xuất được lưu người thực hiện dạng: "A, B, C".
  // Tách ra để không bị bỏ sót nếu employeeId là admin/người nhập hộ.
  const peopleText = row.nhanVienThucHien || row.employeeName || row.fullName || row.name || '';
  for (const personName of splitPeopleNames(peopleText)) {
    const u = indexes.byName.get(normKey(personName));
    if (u) add(u, personName);
  }

  if (!out.size && employeeName) {
    const u = indexes.byName.get(normKey(employeeName));
    if (u) add(u, employeeName);
  }

  return Array.from(out.values());
}

async function countKaizen(scoreMap, users, { from, to }) {
  const rows = await readImprovements();
  const idx = userIndexes(users);
  const fromD = dayjs(from);
  const toD = dayjs(to);

  const cnt = new Map();
  rows.forEach((r) => {
    const status = r.status ?? r.trangThai ?? r['Trạng thái'] ?? '';

    // Pending, confirmed, approved đều được tính nếu được tạo trong tuần.
    // Chỉ loại các đề xuất bị hủy / từ chối.
    if (isKaizenRejectedStatus(status)) return;

    // KAIZEN tính theo tuần TẠO đề xuất.
    // Không dùng confirmedAt làm điều kiện chính, tránh createdAt tuần 16/17 nhưng confirmedAt tuần sau.
    const d = parseDateLoose(
      r.createdAt ||
      r.createAt ||
      r.ngayTao ||
      r['Ngày tạo'] ||
      r.date ||
      r.confirmedAt ||
      r.approvedAt ||
      r.updatedAt
    );
    if (!d) return;

    const dd = dayjs(d);
    if (dd.isBefore(fromD, 'day') || dd.isAfter(toD, 'day')) return;

    const targets = resolveKaizenUsers(r, idx);
    if (!targets.length) return;

    targets.forEach((u) => {
      if (!u?.id) return;
      const id = String(u.id);
      if (!scoreMap.has(id)) {
        scoreMap.set(id, {
          id,
          name: u.name || '',
          MTBF: '',
          TAG: '',
          FPFS: '',
          'Ngày/Tuần': '',
          KAIZEN: '',
          RCFA: '',
          sources: {},
        });
      }
      cnt.set(id, (cnt.get(id) || 0) + 1);
    });
  });

  let matched = 0;
  for (const [id, n] of cnt.entries()) {
    const rec = scoreMap.get(String(id));
    if (!rec) continue;
    rec.KAIZEN = n;
    rec.sources.KAIZEN =
      process.env.IMPROVEMENT_STORAGE_MODE === 'postgres'
        ? 'postgres:improvements:createdAt'
        : 'improvements.xlsx:createdAt';
    matched += 1;
  }

  if (SCORING_AUTO_DEBUG) {
    console.log('[SCORING_AUTO][KAIZEN]', {
      from,
      to,
      sourceFile: IMPROVEMENTS_XLSX,
      sourceRows: rows.length,
      matched,
      counts: Object.fromEntries(cnt.entries()),
    });
  }

  return matched;
}

function normLineKey(line) {
  let s = stripVN(line).toLowerCase().trim();
  s = s.replace(/^line\s*/i, '').trim();
  s = s.replace(/^l\s*/i, '').trim();
  return s;
}

function isRcfaOwnerUser(u) {
  const roleTitle = normKey(`${u.role || ''} ${u.title || ''}`);
  return [
    'supervisor',
    'admin',
    'giam sat',
    'truong ca',
    'quan ly',
    'manager',
    'leader',
  ].some((x) => roleTitle.includes(x));
}

async function countRcfa(scoreMap, users, { from, to }) {
  const rows = await readRcfaTrackingRows();
  const fromD = dayjs(from);
  const toD = dayjs(to);

  const lineOwners = new Map();
  users.forEach((u) => {
    if (!u.id) return;
    if (!isRcfaOwnerUser(u)) return;
    (u.lines || []).forEach((ln) => {
      const key = normLineKey(ln);
      if (!key) return;
      if (!lineOwners.has(key)) lineOwners.set(key, []);
      lineOwners.get(key).push(String(u.id));
    });
  });

  const cnt = new Map();
  rows.forEach((r) => {
    const d = parseDateLoose(r.date || r.createdAt || r.updatedAt);
    if (!d) return;
    const dd = dayjs(d);
    if (dd.isBefore(fromD, 'day') || dd.isAfter(toD, 'day')) return;

    const line = normLineKey(r.line);
    if (!line) return;
    const owners = lineOwners.get(line) || [];
    owners.forEach((id) => cnt.set(id, (cnt.get(id) || 0) + 1));
  });

  let matched = 0;
  for (const [id, n] of cnt.entries()) {
    const rec = scoreMap.get(String(id));
    if (!rec) continue;
    rec.RCFA = n;
    rec.sources.RCFA =
      process.env.RCFA_STORAGE_MODE === 'postgres'
        ? 'postgres:rcfa_tracking'
        : 'RCFA_Tracking.xlsx';
    matched += 1;
  }
  return matched;
}

async function buildAutoScores({ week, year }) {
  const range = weekRange(week, year);
  const users = mergeUsers(readUsers(), await readScoringPeople(week, year));
  const indexes = userIndexes(users);
  const scoreMap = initScoreMap(users);

  const summary = {
    legacyKpiRows: 0,
    legacyKpiMatched: 0,
    fpfsRows: 0,
    fpfsMatched: 0,
    shiftMatched: 0,
    kaizenMatched: 0,
    rcfaMatched: 0,
  };

  const legacyKpiRows = await fetchLegacyKpi(range);
  summary.legacyKpiRows = legacyKpiRows.length;
  summary.legacyKpiMatched = applyLegacyKpi(scoreMap, legacyKpiRows, indexes);

  const fpfsRows = await fetchLegacyFpfs(range);
  summary.fpfsRows = fpfsRows.length;
  summary.fpfsMatched = applyLegacyFpfs(scoreMap, fpfsRows, indexes);

  summary.shiftMatched = await countShifts(scoreMap, range);
  summary.kaizenMatched = await countKaizen(scoreMap, users, range);
  summary.rcfaMatched = await countRcfa(scoreMap, users, range);

  const rows = Array.from(scoreMap.values());
  return { ok: true, ...range, rows, summary };
}

function getHeaderIndex(header) {
  const map = new Map();
  header.forEach((h, i) => map.set(cellText(h), i));
  return map;
}

function findHeaderIndex(header, candidates) {
  const cand = Array.isArray(candidates) ? candidates : [candidates];
  const normMap = new Map();
  header.forEach((h, i) => normMap.set(normKey(h), i));
  for (const c of cand) {
    const idx = normMap.get(normKey(c));
    if (idx != null) return idx;
  }
  return -1;
}

function valueAt(row, header, candidates) {
  const idx = findHeaderIndex(header, candidates);
  return idx >= 0 ? row[idx] : '';
}

function setValueAt(row, header, candidates, value) {
  const idx = findHeaderIndex(header, candidates);
  if (idx < 0) return false;
  row[idx] = value;
  return true;
}

function recalcScoreRow(row, header) {
  const get = (name) => toNumber(valueAt(row, header, name), NaN);
  const hasNum = (x) => Number.isFinite(x);

  const MTBF = get('MTBF');
  const TAG = get('TAG');
  const NgayTuan = get('Ngày/Tuần');
  const KAIZEN = get('KAIZEN');
  const RCFA = get('RCFA');
  const FPFS = get('FPFS');
  const TUANTHU = get('TUÂN THỦ');

  let Diem = 0;
  if (MTBF >= 500) Diem = 10 * 1.15;
  else if (MTBF >= 450) Diem = 5 * 1.15;

  let Diem_2 = 0;
  if (hasNum(TAG) && hasNum(NgayTuan)) {
    const target = 2 * NgayTuan;
    if (TAG >= target) Diem_2 = 10 * 1.2;
    else if (TAG >= target * (2 / 3)) Diem_2 = 5 * 1.2;
  }

  let Diem_3 = 0;
  if (KAIZEN >= 1) Diem_3 = 10 * 1.1;

  let Diem_4 = 0;
  if (RCFA <= 1) Diem_4 = 10 * 1.1;
  else if (RCFA === 2) Diem_4 = 5 * 1.1;

  let Diem_5 = 0;
  if (FPFS >= 4) Diem_5 = 10 * 1.15;
  else if (FPFS === 3) Diem_5 = 5 * 1.15;

  let Diem_6 = 0;
  if (TUANTHU === 100) Diem_6 = 12;
  else if (TUANTHU >= 90 && TUANTHU < 100) Diem_6 = 12 * 0.75;
  else if (TUANTHU < 90) Diem_6 = 0;

  const Total = Diem + Diem_2 + Diem_3 + Diem_4 + Diem_5 + Diem_6;

  const out = {
    'Điểm': Diem,
    'Điểm_2': Diem_2,
    'Điểm_3': Diem_3,
    'Điểm_4': Diem_4,
    'Điểm_5': Diem_5,
    'Điểm_6': Diem_6,
    Total,
  };

  Object.entries(out).forEach(([k, v]) => {
    setValueAt(row, header, k, Math.ceil(Number.isFinite(v) ? v : 0));
  });
}

function updateMetaSheet(wb, metaRows) {
  let existing = [];
  if (wb.Sheets[META_SHEET]) {
    existing = XLSX.utils.sheet_to_json(wb.Sheets[META_SHEET], { defval: '' });
  }

  const newKey = new Set(metaRows.map((r) => `${r.ID}|${r.week}|${r.year}|${r.column}`));
  const kept = existing.filter((r) => !newKey.has(`${r.ID}|${r.week}|${r.year}|${r.column}`));
  const all = [...kept, ...metaRows];

  wb.Sheets[META_SHEET] = XLSX.utils.json_to_sheet(all, {
    header: ['ID', 'NAME', 'week', 'year', 'column', 'value', 'source', 'status', 'note', 'updatedAt'],
    skipHeader: false,
  });
  if (!wb.SheetNames.includes(META_SHEET)) wb.SheetNames.push(META_SHEET);
}


function rowMatchesPayloadWeekYear(row, header, payload) {
  const weekIdx = findHeaderIndex(header, ['Tuần', 'Week']);
  const yearIdx = findHeaderIndex(header, ['Năm', 'Year']);

  // Nếu sheet chưa có cột Tuần/Năm thì giữ hành vi cũ.
  if (weekIdx < 0 || yearIdx < 0) return true;

  const rw = Number(cellText(row[weekIdx]));
  const ry = Number(cellText(row[yearIdx]));

  // Có cột Tuần/Năm nhưng dòng không parse được thì không update để tránh ghi nhầm tuần.
  if (!Number.isFinite(rw) || !Number.isFinite(ry)) return false;

  return rw === Number(payload.week) && ry === Number(payload.year);
}

function pushAutoMeta(metaMap, item) {
  const key = `${item.ID}|${item.week}|${item.year}|${item.column}`;
  if (!metaMap.has(key)) metaMap.set(key, item);
}

function updateAutoRowsInSheet(wb, sheetName, payload, updatedAt, metaMap) {
  const ws = wb.Sheets[sheetName];
  if (!ws) {
    return { sheetName, updatedRows: 0, updatedCells: 0, skipped: 'sheet_not_found' };
  }

  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (!aoa.length) {
    return { sheetName, updatedRows: 0, updatedCells: 0, skipped: 'empty_sheet' };
  }

  const header = aoa[0].map(cellText);
  const idIdx = findHeaderIndex(header, 'ID');
  const nameIdx = findHeaderIndex(header, ['NAME', 'Name', 'HỌ TÊN', 'Họ tên']);
  if (idIdx < 0) {
    return { sheetName, updatedRows: 0, updatedCells: 0, skipped: 'missing_id_column' };
  }

  const byId = new Map((payload.rows || []).map((r) => [String(r.id), r]));
  let updatedRows = 0;
  let updatedCells = 0;

  for (let r = 1; r < aoa.length; r++) {
    const row = aoa[r];

    // Nếu sheet có Tuần/Năm thì chỉ update đúng tuần/năm đang import.
    // Việc này đặc biệt quan trọng với HISTORY vì UI tuần cũ đang đọc từ HISTORY.
    if (!rowMatchesPayloadWeekYear(row, header, payload)) continue;

    const id = cellText(row[idIdx]);
    if (!id || !byId.has(id)) continue;

    const src = byId.get(id);
    let touched = false;

    for (const col of AUTO_COLS) {
      const idx = findHeaderIndex(header, col);
      if (idx < 0) continue;

      const hasRealSource = Object.prototype.hasOwnProperty.call(src.sources || {}, col);
      const rawValue = hasRealSource ? src[col] : 0;
      const value = rawValue === '' || rawValue == null ? 0 : rawValue;

      row[idx] = value;
      updatedCells += 1;
      touched = true;

      pushAutoMeta(metaMap, {
        ID: id,
        NAME: nameIdx >= 0 ? cellText(row[nameIdx]) : src.name,
        week: payload.week,
        year: payload.year,
        column: col,
        value,
        source: hasRealSource ? src.sources[col] : 'no_data_default_zero',
        status: hasRealSource ? 'fetched' : 'no_data',
        note: hasRealSource
          ? `Đã lấy được dữ liệu từ nguồn (${sheetName})`
          : `Không có bản ghi phù hợp trong nguồn, hệ thống tự điền 0 (${sheetName})`,
        updatedAt,
      });
    }

    if (touched) {
      recalcScoreRow(row, header);
      updatedRows += 1;
    }
  }

  wb.Sheets[sheetName] = XLSX.utils.aoa_to_sheet(aoa);
  return { sheetName, updatedRows, updatedCells };
}

async function saveAutoScoresToWorkbook(payload) {
  const scoreRows = await readScoreRows();
  const historyRows = await readScoreHistoryRows();
  const oldMetaRows = await readScoreAutoMetaRows();

  if (!Array.isArray(scoreRows) || scoreRows.length === 0) {
    const err = new Error(`Không có dữ liệu sheet '${SCORE_SHEET}'`);
    err.status = 500;
    throw err;
  }

  const wb = {
    SheetNames: [SCORE_SHEET, HISTORY_SHEET, META_SHEET],
    Sheets: {
      [SCORE_SHEET]: jsonRowsToSheet(scoreRows),
      [HISTORY_SHEET]: jsonRowsToSheet(historyRows),
      [META_SHEET]: jsonRowsToSheet(oldMetaRows),
    },
  };

  const updatedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const metaMap = new Map();

  // Tuần hiện tại trên màn hình đọc từ BẢNG ĐIỂM.
  const scoreResult = updateAutoRowsInSheet(wb, SCORE_SHEET, payload, updatedAt, metaMap);

  // Các tuần cũ trên màn hình đọc từ HISTORY.
  const historyResult = updateAutoRowsInSheet(wb, HISTORY_SHEET, payload, updatedAt, metaMap);

  const metaRows = Array.from(metaMap.values());
  updateMetaSheet(wb, metaRows);

  const nextScoreRows = XLSX.utils.sheet_to_json(wb.Sheets[SCORE_SHEET], { defval: '' });
  const nextHistoryRows = XLSX.utils.sheet_to_json(wb.Sheets[HISTORY_SHEET], { defval: '' });
  const nextMetaRows = XLSX.utils.sheet_to_json(wb.Sheets[META_SHEET], { defval: '' });

  await writeScoreRows(nextScoreRows);
  await writeScoreHistoryRows(nextHistoryRows);
  await writeScoreAutoMetaRows(nextMetaRows);

  const updatedRows = scoreResult.updatedRows + historyResult.updatedRows;
  const updatedCells = scoreResult.updatedCells + historyResult.updatedCells;

  if (SCORING_AUTO_DEBUG) {
    console.log('[SCORING_AUTO][SAVE]', {
      week: payload.week,
      year: payload.year,
      scoreResult,
      historyResult,
      updatedRows,
      updatedCells,
      dangCongSaMeta: metaRows.filter((r) => String(r.ID) === '200104'),
    });
  }

  return {
    updatedRows,
    updatedCells,
    sheets: {
      [SCORE_SHEET]: scoreResult,
      [HISTORY_SHEET]: historyResult,
    },
    metaRows,
  };
}

function getISOWeekYearFromDayjs(d) {
  const isoDow = d.isoWeekday();
  return d.add(4 - isoDow, 'day').year();
}

async function autoImportScoringWeek({ week, year }) {
  const payload = await buildAutoScores({
    week: Number(week),
    year: Number(year),
  });

  const saved = await saveAutoScoresToWorkbook(payload);

  return {
    ok: true,
    ...payload,
    saved,
  };
}

async function autoImportScoringPreviousWeek(baseDate = dayjs()) {
  const target = dayjs(baseDate).subtract(1, 'week');

  return autoImportScoringWeek({
    week: target.isoWeek(),
    year: getISOWeekYearFromDayjs(target),
  });
}

exports.autoImportScoringWeek = autoImportScoringWeek;
exports.autoImportScoringPreviousWeek = autoImportScoringPreviousWeek;

exports.previewAutoScoring = async (req, res) => {
  try {
    const week = Number(req.query.week);
    const year = Number(req.query.year);
    const payload = await buildAutoScores({ week, year });
    return res.json(payload);
  } catch (e) {
    console.error('[SCORING_AUTO][preview] error:', e);
    return res.status(e.status || 500).json({ ok: false, error: e.message || String(e) });
  }
};

exports.importAutoScoring = async (req, res) => {
  try {
    const week = Number(req.body.week || req.query.week);
    const year = Number(req.body.year || req.query.year);
    const payload = await buildAutoScores({ week, year });
    if (SCORING_AUTO_DEBUG) {
      const dangCongSa = (payload.rows || []).find((r) => String(r.id) === '200104');
      console.log('[SCORING_AUTO][IMPORT]', { week, year, dangCongSa, summary: payload.summary });
    }
    const saved = await saveAutoScoresToWorkbook(payload);
    return res.json({ ok: true, ...payload, saved });
  } catch (e) {
    console.error('[SCORING_AUTO][import] error:', e);
    return res.status(e.status || 500).json({ ok: false, error: e.message || String(e) });
  }
};

exports.getAutoMeta = async (req, res) => {
  try {
    const week = Number(req.query.week);
    const year = Number(req.query.year);

    if (!week || !year) {
      return res.status(400).json({ ok: false, error: 'Thiếu week/year' });
    }

    const rows = await readScoreAutoMetaRows();

    const items = (Array.isArray(rows) ? rows : [])
      .filter((r) => Number(r.week) === week && Number(r.year) === year)
      .map((r) => ({
        id: cellText(r.ID),
        name: cellText(r.NAME),
        column: cellText(r.column),
        value: r.value,
        source: cellText(r.source),
        status: cellText(r.status) || (cellText(r.source) === 'no_data_default_zero' ? 'no_data' : 'fetched'),
        note: cellText(r.note),
        updatedAt: cellText(r.updatedAt),
      }))
      .filter((r) => r.id && r.column);

    return res.json({ ok: true, week, year, items });
  } catch (e) {
    console.error('[SCORING_AUTO][meta] error:', e);
    return res.status(500).json({ ok: false, error: e.message || String(e) });
  }
};