// routes/ems.js
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const {
  SCORING_SHEETS,
  readScoringSheet,
  writeScoringSheet,
} = require('../repositories/scoringRepo');

const {
  readCriticalTasks,
  writeCriticalTasks,
} = require('../repositories/criticalControlRepo');

const {
  updateDeviceById,
  readMachineHourRecords,
  writeMachineHourRecords,
} = require('../repositories/legacyCleanupRepo');

const dayjs = require('dayjs');
const weekOfYear = require('dayjs/plugin/weekOfYear');
dayjs.extend(weekOfYear);

// Yêu cầu: user đã đăng nhập & có role supervisor
function requireLogin(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
}
function requireSupervisor(req, res, next) {
  const role = req.session.user?.role;
  if (role !== 'supervisor' && role !== 'admin') {
    return res.status(403).json({ error: 'Not authorized' });
  }
  next();
}

function getISOWeekYear(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return { week: weekNo, year: d.getUTCFullYear() };
}

function getCurrentScoreWeekYear() {
  const nowISO = getISOWeekYear(new Date());
  let scoreWeek = nowISO.week - 1;
  let scoreYear = nowISO.year;

  if (scoreWeek < 1) {
    scoreYear = nowISO.year - 1;
    scoreWeek = getISOWeekYear(new Date(scoreYear, 11, 28)).week;
  }

  return { scoreWeek, scoreYear };
}

function upsertRowsById(oldRows, newRows) {
  const rows = Array.isArray(oldRows) ? [...oldRows] : [];
  const map = new Map();

  rows.forEach((r, idx) => {
    const id = r?.ID;
    if (id !== undefined && id !== null && String(id).trim() !== '') {
      map.set(String(id), idx);
    }
  });

  let nextSTT = 0;
  for (const r of rows) {
    const n = Number(r?.STT);
    if (Number.isFinite(n) && n > nextSTT) nextSTT = n;
  }

  for (const row of Array.isArray(newRows) ? newRows : []) {
    const idVal = row?.ID;
    if (idVal === undefined || idVal === null || String(idVal).trim() === '') continue;

    const idKey = String(idVal);

    if (map.has(idKey)) {
      const idx = map.get(idKey);
      rows[idx] = { ...rows[idx], ...row };
    } else {
      const newRow = { ...row };
      if (newRow.STT === undefined || newRow.STT === null || String(newRow.STT).trim() === '') {
        nextSTT += 1;
        newRow.STT = nextSTT;
      }
      rows.push(newRow);
      map.set(idKey, rows.length - 1);
    }
  }

  return rows;
}

function upsertHistoryRows(historyRows, sourceRows, { week, year, baseHeaders }) {
  const historyData = Array.isArray(historyRows) ? [...historyRows] : [];

  const weekLabel = `Tuần ${week} - ${year}`;
  const timeStr = new Date().toLocaleString('vi-VN');

  const roleHeader = 'Chức vụ';
  const excludeCols = ['Personal Image', 'MTTR', 'MTTTR', 'Điểm_1'];
  const extraCols = ['Tuần', 'Năm', 'Tuần hiển thị', 'Ngày lưu'];

  const headers = Array.isArray(baseHeaders) && baseHeaders.length
    ? baseHeaders
    : Object.keys((sourceRows || [])[0] || {});

  const keepHeaders = headers.filter(h => !excludeCols.includes(h) && h !== roleHeader);

  const existingMap = new Map();
  for (let i = 0; i < historyData.length; i++) {
    const r = historyData[i];
    if (r && r.ID && r['Tuần hiển thị'] === weekLabel) {
      existingMap.set(String(r.ID), i);
    }
  }

  let nextSTT = 0;
  for (const r of historyData) {
    const n = Number(r?.STT);
    if (Number.isFinite(n) && n > nextSTT) nextSTT = n;
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const row of Array.isArray(sourceRows) ? sourceRows : []) {
    if (!row || row.ID === undefined || row.ID === null || String(row.ID).trim() === '') {
      skipped += 1;
      continue;
    }

    const idKey = String(row.ID);

    const base = {};
    for (const h of keepHeaders) base[h] = row[h] ?? '';

    const newRow = {
      STT: null,
      ...base,
      Tuần: week,
      Năm: year,
      'Tuần hiển thị': weekLabel,
      'Ngày lưu': timeStr,
      [roleHeader]: row[roleHeader] ?? '',
    };

    if (existingMap.has(idKey)) {
      const idx = existingMap.get(idKey);
      const oldSTT = historyData[idx]?.STT;
      newRow.STT = oldSTT ?? '';
      historyData[idx] = newRow;
      updated += 1;
    } else {
      nextSTT += 1;
      newRow.STT = nextSTT;
      historyData.push(newRow);
      existingMap.set(idKey, historyData.length - 1);
      inserted += 1;
    }
  }

  return {
    rows: historyData,
    weekLabel,
    inserted,
    updated,
    skipped,
  };
}

// Chuẩn hoá map giữa nhãn popup ↔ tiêu đề cột trong sheet
const LABEL_TO_SHEET = {
  'ID': 'ID',
  'VỊ TRÍ': 'VỊ TRÍ',
  'LOẠI ĐỘNG CƠ': 'LOẠI ĐỘNG CƠ',
  'NGÀY KIỂM TRA': 'NGÀY KIỂM TRA',
  'CHU KÌ BẢO DƯỠNG (THÁNG)': 'CHU KÌ BẢO DƯỠNG (THÁNG)',
  'NHIỆT ĐỘ ĐỘNG CƠ': 'NHIỆT ĐỘ ĐỘNG CƠ',
  'ĐIỆN ÁP ĐỊNH MỨC': 'ĐIỆN ÁP ĐỊNH MỨC',
  'DÒNG ĐỘNG CƠ KHI CÓ TẢI': 'DÒNG ĐỘNG CƠ KHI CÓ TẢI',
  'NHIỆT ĐỘ HỘP SỐ': 'NHIỆT ĐỘ HỘP SỐ',
  'LOẠI DẦU MỠ VÀ LƯỢNG SỬ DỤNG': 'LOẠI DẦU MỠ VÀ LƯỢNG SỬ DỤNG',
  'RADIAL SEALING': 'RADIAL SEALING'
};

router.post('/update-device', requireLogin, requireSupervisor, async (req, res) => {
  try {
    const payload = req.body || {};
    const id = String(payload['ID'] || '').trim();

    if (!id) return res.status(400).json({ error: 'Thiếu ID thiết bị' });

    const row = await updateDeviceById(payload, LABEL_TO_SHEET);

    return res.json({ ok: true, id, row });
  } catch (err) {
    console.error('update-device error:', err);
    return res.status(err.status || 500).json({
      error: err.message || 'Lỗi server khi lưu thiết bị'
    });
  }
});

// =======================================
// ✅ SCORING: cập nhật sheet "BẢNG ĐIỂM"
// Frontend gửi: { data: [ {col1:.., col2:..}, ... ] }
// Frontend kỳ vọng: { success: true }
// =======================================
router.post('/update-score', requireLogin, requireSupervisor, async (req, res) => {
  try {
    const body = req.body || {};
    const data = Array.isArray(body.data) ? body.data : null;

    const week = Number(body.week);
    const year = Number(body.year);

    if (!data || data.length === 0) {
      return res.status(400).json({ success: false, error: 'Dữ liệu rỗng' });
    }

    if (!week || !year) {
      return res.status(400).json({ success: false, error: 'Thiếu week/year' });
    }

    const { scoreWeek, scoreYear } = getCurrentScoreWeekYear();
    const isScoreWeek = week === scoreWeek && year === scoreYear;

    let scoreRows = await readScoringSheet(SCORING_SHEETS.score);
    let historyRows = await readScoringSheet(SCORING_SHEETS.history);

    const baseHeaders = Object.keys((scoreRows || [])[0] || data[0] || {});

    if (isScoreWeek) {
      scoreRows = upsertRowsById(scoreRows, data);
      await writeScoringSheet(SCORING_SHEETS.score, scoreRows);
    }

    const hist = upsertHistoryRows(historyRows, data, {
      week,
      year,
      baseHeaders,
    });

    await writeScoringSheet(SCORING_SHEETS.history, hist.rows);

    console.log(
      `[UPDATE_SCORE] ${new Date().toLocaleString('vi-VN')} | ${hist.weekLabel} | scoreWeek=${isScoreWeek} | inserted=${hist.inserted}, updated=${hist.updated}, skipped=${hist.skipped}, totalHistory=${hist.rows.length}`
    );

    if (isScoreWeek) {
      return res.json({
        success: true,
        target: 'BẢNG ĐIỂM',
        alsoSavedTo: 'HISTORY',
        week,
        year,
        inserted: hist.inserted,
        updated: hist.updated,
        skipped: hist.skipped,
      });
    }

    return res.json({
      success: true,
      target: 'HISTORY',
      week,
      year,
      inserted: hist.inserted,
      updated: hist.updated,
      skipped: hist.skipped,
    });
  } catch (err) {
    console.error('❌ update-score error:', err);
    return res.status(500).json({ success: false, error: 'Lỗi server khi lưu dữ liệu' });
  }
});

// =======================================
// ✅ SCORING: chốt dữ liệu sang HISTORY (tuần hiện tại - 1)
// Frontend kỳ vọng: { success: true }
// =======================================
router.post('/save-weekly', requireLogin, requireSupervisor, async (req, res) => {
  try {
    const sourceRows = await readScoringSheet(SCORING_SHEETS.score);
    const historyRows = await readScoringSheet(SCORING_SHEETS.history);

    if (!Array.isArray(sourceRows) || sourceRows.length === 0) {
      return res.status(400).json({ success: false, error: 'Sheet BẢNG ĐIỂM đang rỗng' });
    }

    const { scoreWeek, scoreYear } = getCurrentScoreWeekYear();

    const hist = upsertHistoryRows(historyRows, sourceRows, {
      week: scoreWeek,
      year: scoreYear,
      baseHeaders: Object.keys(sourceRows[0] || {}),
    });

    await writeScoringSheet(SCORING_SHEETS.history, hist.rows);

    console.log(
      `[SAVE_WEEKLY][API] ${new Date().toLocaleString('vi-VN')} | ${hist.weekLabel} | inserted=${hist.inserted}, updated=${hist.updated}, skipped=${hist.skipped}, totalHistory=${hist.rows.length}`
    );

    return res.json({
      success: true,
      weekLabel: hist.weekLabel,
      inserted: hist.inserted,
      updated: hist.updated,
      skipped: hist.skipped,
    });
  } catch (err) {
    console.error('save-weekly error:', err);
    return res.status(500).json({ success: false, error: 'Lỗi server khi cập nhật HISTORY' });
  }
});

// ======================================================
// ✅ EMS - GIỜ CHẠY MÁY THEO TUẦN + NĂM
// Lưu: data/EMS_MACHINE_HOURS.xlsx
// Link sang Critical Control: ghi Main!K2 của cr-control {line}.xlsx
// ======================================================

const MACHINE_HOURS_FILE = path.join(__dirname, '..', 'data', 'EMS_MACHINE_HOURS.xlsx');
const MACHINE_HOURS_TEMPLATE_FILE = path.join(__dirname, '..', 'data', 'Form giờ chạy máy.xlsx');
const MACHINE_HOURS_SHEET = 'GIỜ CHẠY MÁY';
const MACHINE_HOURS_HISTORY_SHEET = 'HISTORY';

const DEFAULT_MACHINE_HOUR_LINES = ['1', '2', '12', '7', '8', '9', '11', '23', '15', '16', '25', '29'];

function mhEnsureDataDir() {
  const dir = path.join(__dirname, '..', 'data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function mhNormalizeLine(line) {
  const s = String(line ?? '').trim();
  if (!s) return '';

  // Nếu là số, bỏ số 0 đầu để so sánh linh hoạt: 01 -> 1
  if (/^\d+$/.test(s)) return String(Number(s));

  return s;
}

function mhSortLines(lines) {
  return [...new Set(lines.map(x => String(x).trim()).filter(Boolean))]
    .sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);

      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;

      return String(a).localeCompare(String(b), 'vi');
    });
}

function mhParseLines(value) {
  if (value == null) return [];

  const s = String(value).trim().replace(/\s+/g, '');
  if (!s) return [];

  if (s.includes(',') || s.includes(';')) {
    return s.split(/[;,]/).map(x => x.trim()).filter(Boolean);
  }

  if (s.includes('.')) {
    return s.split('.').map(x => x.trim()).filter(Boolean);
  }

  return [s];
}

function mhCanEdit(req) {
  const role = String(req.session?.user?.role || '').trim().toLowerCase();
  return role === 'admin' || role === 'supervisor';
}

function mhAllowedLinesForUser(req) {
  const user = req.session?.user;
  if (!user) return [];

  const role = String(user.role || '').trim().toLowerCase();

  if (role === 'admin') return null;

  const raw = user.lines ?? user.line ?? user.Line ?? '';
  return mhParseLines(raw).map(mhNormalizeLine).filter(Boolean);
}

function mhFilterAllowedLines(req, lines) {
  const allowed = mhAllowedLinesForUser(req);

  if (allowed === null) return mhSortLines(lines);

  const allowedSet = new Set(allowed.map(mhNormalizeLine));
  return mhSortLines(lines).filter(line => allowedSet.has(mhNormalizeLine(line)));
}

function mhWeekHeaders() {
  const arr = [];
  for (let i = 1; i <= 53; i++) arr.push(`W${i}`);
  return arr;
}

function mhMainHeaders() {
  return ['Năm', 'LINE', ...mhWeekHeaders(), 'UpdatedAt', 'UpdatedBy'];
}

function mhReadLinesFromTemplate() {
  try {
    if (!fs.existsSync(MACHINE_HOURS_TEMPLATE_FILE)) return [];

    const wb = XLSX.readFile(MACHINE_HOURS_TEMPLATE_FILE);
    const ws = wb.Sheets[MACHINE_HOURS_SHEET] || wb.Sheets[wb.SheetNames[0]];
    if (!ws) return [];

    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

    const headerIndex = rows.findIndex(r => {
      return Array.isArray(r) && r.some(c => String(c).trim().toUpperCase() === 'LINE');
    });

    if (headerIndex === -1) return [];

    const headerRow = rows[headerIndex];
    const lineCol = headerRow.findIndex(c => String(c).trim().toUpperCase() === 'LINE');

    if (lineCol === -1) return [];

    return rows
      .slice(headerIndex + 1)
      .map(r => String(r[lineCol] ?? '').trim())
      .filter(Boolean);
  } catch (err) {
    console.error('[MACHINE_HOURS] read template lines error:', err);
    return [];
  }
}

function mhReadLinesFromCriticalFiles() {
  try {
    const folder = path.join(__dirname, '..', 'data', 'Critical_Control');
    if (!fs.existsSync(folder)) return [];

    return fs.readdirSync(folder)
      .filter(f => /^cr-control\s+.+\.xlsx$/i.test(f))
      .map(f => f.replace(/\.xlsx$/i, '').replace(/^cr-control\s+/i, '').trim())
      .filter(Boolean);
  } catch (err) {
    console.error('[MACHINE_HOURS] read critical lines error:', err);
    return [];
  }
}

function mhGetAllLines(req) {
  const fromTemplate = mhReadLinesFromTemplate();
  const fromCritical = mhReadLinesFromCriticalFiles();

  const all = mhSortLines([
    ...DEFAULT_MACHINE_HOUR_LINES,
    ...fromTemplate,
    ...fromCritical
  ]);

  return mhFilterAllowedLines(req, all);
}

function mhCreateEmptyWorkbook() {
  const wb = XLSX.utils.book_new();

  const aoa = [
    ['GIỜ CHẠY MÁY'],
    [],
    mhMainHeaders()
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws['!cols'] = [
    { wch: 10 },
    { wch: 10 },
    ...mhWeekHeaders().map(() => ({ wch: 9 })),
    { wch: 22 },
    { wch: 22 }
  ];

  XLSX.utils.book_append_sheet(wb, ws, MACHINE_HOURS_SHEET);

  const hisWs = XLSX.utils.aoa_to_sheet([[
    'Time',
    'Action',
    'Năm',
    'Tuần',
    'Line',
    'OldHours',
    'NewHours',
    'SyncedCritical',
    'ActorId',
    'ActorName',
    'ActorRole'
  ]]);

  XLSX.utils.book_append_sheet(wb, hisWs, MACHINE_HOURS_HISTORY_SHEET);

  return wb;
}

function mhLoadWorkbook() {
  mhEnsureDataDir();

  if (!fs.existsSync(MACHINE_HOURS_FILE)) {
    const wb = mhCreateEmptyWorkbook();
    XLSX.writeFile(wb, MACHINE_HOURS_FILE, { bookType: 'xlsx' });
    return wb;
  }

  const wb = XLSX.readFile(MACHINE_HOURS_FILE, { cellDates: true });

  if (!wb.Sheets[MACHINE_HOURS_SHEET]) {
    const fresh = mhCreateEmptyWorkbook();
    wb.Sheets[MACHINE_HOURS_SHEET] = fresh.Sheets[MACHINE_HOURS_SHEET];
    if (!wb.SheetNames.includes(MACHINE_HOURS_SHEET)) wb.SheetNames.push(MACHINE_HOURS_SHEET);
  }

  if (!wb.Sheets[MACHINE_HOURS_HISTORY_SHEET]) {
    const fresh = mhCreateEmptyWorkbook();
    wb.Sheets[MACHINE_HOURS_HISTORY_SHEET] = fresh.Sheets[MACHINE_HOURS_HISTORY_SHEET];
    if (!wb.SheetNames.includes(MACHINE_HOURS_HISTORY_SHEET)) wb.SheetNames.push(MACHINE_HOURS_HISTORY_SHEET);
  }

  return wb;
}

function mhReadRecordsFromSheet(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  const headerIndex = rows.findIndex(r => {
    return Array.isArray(r)
      && r.some(c => String(c).trim() === 'LINE')
      && r.some(c => String(c).trim() === 'Năm');
  });

  if (headerIndex === -1) return [];

  const headers = rows[headerIndex].map(h => String(h || '').trim());

  return rows
    .slice(headerIndex + 1)
    .filter(r => Array.isArray(r) && r.some(c => String(c ?? '').trim() !== ''))
    .map(r => {
      const obj = {};
      headers.forEach((h, idx) => {
        if (!h) return;
        obj[h] = r[idx] ?? '';
      });
      return obj;
    });
}

function mhBuildMachineHoursSheet(records) {
  const headers = mhMainHeaders();

  const aoa = [
    ['GIỜ CHẠY MÁY'],
    [],
    headers
  ];

  for (const rec of records) {
    aoa.push(headers.map(h => rec[h] ?? ''));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws['!cols'] = [
    { wch: 10 },
    { wch: 10 },
    ...mhWeekHeaders().map(() => ({ wch: 9 })),
    { wch: 22 },
    { wch: 22 }
  ];

  return ws;
}

function mhFindCriticalFile(line) {
  const folder = path.join(__dirname, '..', 'data', 'Critical_Control');
  if (!fs.existsSync(folder)) return null;

  const exact = path.join(folder, `cr-control ${line}.xlsx`);
  if (fs.existsSync(exact)) return exact;

  const targetNorm = mhNormalizeLine(line);

  const match = fs.readdirSync(folder).find(f => {
    if (!/^cr-control\s+.+\.xlsx$/i.test(f)) return false;

    const fileLine = f.replace(/\.xlsx$/i, '').replace(/^cr-control\s+/i, '').trim();
    return mhNormalizeLine(fileLine) === targetNorm;
  });

  return match ? path.join(folder, match) : null;
}

async function mhReadCriticalCurrentHours(line) {
  try {
    const payload = await readCriticalTasks(line);

    return {
      hasCriticalFile: true,
      criticalHours: payload?.currentHours ?? ''
    };
  } catch (err) {
    console.error('[MACHINE_HOURS] read critical current hours error:', err);

    return {
      hasCriticalFile: false,
      criticalHours: ''
    };
  }
}

async function mhWriteCriticalCurrentHours(line, hours) {
  try {
    const payload = await readCriticalTasks(line);

    await writeCriticalTasks(line, {
      currentHours: Number(hours) || 0,
      tasks: payload?.tasks || [],
    });

    return {
      ok: true,
      file: `cr-control ${line}.xlsx`
    };
  } catch (err) {
    console.error('[MACHINE_HOURS] write critical current hours error:', err);

    return {
      ok: false,
      reason: err.message || 'Không ghi được Critical Control'
    };
  }
}

function mhAppendHistory(wb, entries) {
  if (!entries || !entries.length) return;

  let ws = wb.Sheets[MACHINE_HOURS_HISTORY_SHEET];

  if (!ws) {
    ws = XLSX.utils.aoa_to_sheet([[
      'Time',
      'Action',
      'Năm',
      'Tuần',
      'Line',
      'OldHours',
      'NewHours',
      'SyncedCritical',
      'ActorId',
      'ActorName',
      'ActorRole'
    ]]);

    wb.Sheets[MACHINE_HOURS_HISTORY_SHEET] = ws;
    if (!wb.SheetNames.includes(MACHINE_HOURS_HISTORY_SHEET)) {
      wb.SheetNames.push(MACHINE_HOURS_HISTORY_SHEET);
    }
  }

  const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
  const startRow = range ? range.e.r + 1 : 1;

  XLSX.utils.sheet_add_aoa(ws, entries, {
    origin: {
      r: startRow,
      c: 0
    }
  });
}

// GET: đọc giờ chạy máy theo tuần + năm
router.get('/machine-hours', requireLogin, async (req, res) => {
  try {
    const week = Number(req.query.week);
    const year = Number(req.query.year);

    if (!week || week < 1 || week > 53) {
      return res.status(400).json({ success: false, error: 'Tuần không hợp lệ' });
    }

    if (!year || year < 2020 || year > 2100) {
      return res.status(400).json({ success: false, error: 'Năm không hợp lệ' });
    }

    const records = await readMachineHourRecords();
    const allLines = mhGetAllLines(req);

    const weekKey = `W${week}`;

    const items = await Promise.all(allLines.map(async (line) => {
      const rec = records.find(r => {
        return Number(r['Năm']) === year && mhNormalizeLine(r['LINE']) === mhNormalizeLine(line);
      });

      const critical = await mhReadCriticalCurrentHours(line);

      return {
        line,
        year,
        week,
        hours: rec ? (rec[weekKey] ?? '') : '',
        criticalHours: critical.criticalHours,
        hasCriticalFile: critical.hasCriticalFile
      };
    }));

    return res.json({
      success: true,
      canEdit: mhCanEdit(req),
      year,
      week,
      items
    });
  } catch (err) {
    console.error('[MACHINE_HOURS] GET error:', err);
    return res.status(500).json({ success: false, error: 'Không đọc được giờ chạy máy' });
  }
});

// POST: lưu giờ chạy máy + cập nhật sang Critical Control
router.post('/machine-hours', requireLogin, requireSupervisor, async (req, res) => {
  try {
    const body = req.body || {};
    const week = Number(body.week);
    const year = Number(body.year);
    const items = Array.isArray(body.items) ? body.items : [];

    if (!week || week < 1 || week > 53) {
      return res.status(400).json({ success: false, error: 'Tuần không hợp lệ' });
    }

    if (!year || year < 2020 || year > 2100) {
      return res.status(400).json({ success: false, error: 'Năm không hợp lệ' });
    }

    if (!items.length) {
      return res.status(400).json({ success: false, error: 'Không có dữ liệu để lưu' });
    }

    const allowedLines = mhAllowedLinesForUser(req);
    const allowedSet = Array.isArray(allowedLines)
      ? new Set(allowedLines.map(mhNormalizeLine))
      : null;

    const records = await readMachineHourRecords();
    const weekKey = `W${week}`;

    const nowText = new Date().toLocaleString('vi-VN');
    const actor = req.session?.user || {};
    const actorId = actor.id ?? '';
    const actorName = actor.fullName || actor.name || '';
    const actorRole = actor.role || '';

    const syncedCritical = [];
    const missingCritical = [];
    const historyEntries = [];

    for (const item of items) {
      const line = String(item.line ?? '').trim();
      if (!line) continue;

      if (allowedSet && !allowedSet.has(mhNormalizeLine(line))) {
        continue;
      }

      const rawHours = item.hours;

      let saveValue = '';

      if (rawHours !== '' && rawHours !== null && rawHours !== undefined) {
        const num = Number(rawHours);

        if (!Number.isFinite(num) || num < 0) {
          return res.status(400).json({
            success: false,
            error: `Giờ chạy máy của Line ${line} không hợp lệ`
          });
        }

        saveValue = num;
      }

      let rec = records.find(r => {
        return Number(r['Năm']) === year && mhNormalizeLine(r['LINE']) === mhNormalizeLine(line);
      });

      if (!rec) {
        rec = {
          'Năm': year,
          'LINE': line
        };

        for (const h of mhWeekHeaders()) rec[h] = '';

        records.push(rec);
      }

      const oldHours = rec[weekKey] ?? '';

      rec[weekKey] = saveValue;
      rec['UpdatedAt'] = nowText;
      rec['UpdatedBy'] = actorName || actorId || actorRole || '';

      let syncOk = false;

      // Chỉ sync sang Critical khi ô giờ chạy máy có dữ liệu số.
      // Nếu để trống thì chỉ lưu trống trong EMS, không xóa K2 bên Critical.
      if (saveValue !== '') {
        const sync = await mhWriteCriticalCurrentHours(line, saveValue);

        if (sync.ok) {
          syncOk = true;
          syncedCritical.push({
            line,
            hours: saveValue
          });
        } else {
          missingCritical.push({
            line,
            reason: sync.reason
          });
        }
      }

      historyEntries.push([
        nowText,
        'UPSERT_MACHINE_HOURS',
        year,
        week,
        line,
        oldHours,
        saveValue,
        syncOk ? 'YES' : 'NO',
        actorId,
        actorName,
        actorRole
      ]);
    }

    records.sort((a, b) => {
      const ya = Number(a['Năm']) || 0;
      const yb = Number(b['Năm']) || 0;
      if (ya !== yb) return yb - ya;

      const la = Number(a['LINE']);
      const lb = Number(b['LINE']);
      if (Number.isFinite(la) && Number.isFinite(lb)) return la - lb;

      return String(a['LINE']).localeCompare(String(b['LINE']), 'vi');
    });

    await writeMachineHourRecords(records, historyEntries);

    return res.json({
      success: true,
      year,
      week,
      saved: historyEntries.length,
      syncedCritical,
      missingCritical
    });
  } catch (err) {
    console.error('[MACHINE_HOURS] POST error:', err);
    return res.status(500).json({ success: false, error: 'Không lưu được giờ chạy máy' });
  }
});
module.exports = router;