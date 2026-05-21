const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const dayjs = require('dayjs');
const webpush = require('web-push');
const { readSheet, writeSheet } = require('../utils/excel');
const { normalizeLines } = require('../utils/lines');
const {
  readUsers,
  writeUsers,
  normalizeLinesStr,
} = require('../repositories/userRepo');
const {
  readWeeklyTasks,
  writeWeeklyTasks,
} = require('../repositories/weeklyTaskRepo');
const {
  SCORING_SHEETS,
  readScoringSheet,
  writeScoringSheet,
} = require('../repositories/scoringRepo');

const XLSX = require('xlsx');

const USERS_XLSX = path.join(__dirname, '..', 'data', 'users.xlsx');
// ✅ Scoreboard workbook
const EMS_DATA_XLSX = path.join(__dirname, '..', 'data', 'EMS_DATA.xlsx');
const SCORE_SHEET = 'BẢNG ĐIỂM';

const { sendPushToUser: sendPushToUserCommon } = require('../utils/pushService');

// ===============================
// DATA BROWSER (/data)
// ===============================
const DATA_DIR = path.join(__dirname, "..", "data");

function _safeRelPath(p) {
  // Normalize and block path traversal
  const raw = String(p || "").replace(/\\/g, "/").trim();
  const rel = raw.replace(/^\/+/, "");
  if (!rel) return "";
  if (rel.includes("..")) return null;
  return rel;
}

function _resolveDataPath(rel) {
  const safe = _safeRelPath(rel);
  if (safe === null) return null;

  const abs = path.join(DATA_DIR, safe);

  // block traversal via realpath
  const realBase = fs.realpathSync(DATA_DIR);
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch {
    return null;
  }
  if (!real.startsWith(realBase)) return null;
  return real;
}

function _walk(dirAbs, dirRel, out, depth, maxDepth, maxEntries) {
  if (out.length >= maxEntries) return;
  if (depth > maxDepth) return;

  let items = [];
  try {
    items = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }

  // sort: dirs first then files, alpha
  items.sort((a, b) => {
    if (a.isDirectory() && !b.isDirectory()) return -1;
    if (!a.isDirectory() && b.isDirectory()) return 1;
    return a.name.localeCompare(b.name, "vi");
  });

  // ✅ 1) push tất cả entries của level hiện tại trước (dir + file)
  const dirs = [];
  for (const it of items) {
    if (out.length >= maxEntries) break;
    if (it.name.startsWith(".")) continue;

    const rel = dirRel ? `${dirRel}/${it.name}` : it.name;
    const abs = path.join(dirAbs, it.name);

    let st;
    try {
      st = fs.statSync(abs);
    } catch {
      continue;
    }

    if (it.isDirectory()) {
      out.push({ type: "dir", path: rel, name: it.name, size: 0, mtimeMs: st.mtimeMs });
      dirs.push({ abs, rel });
    } else {
      out.push({ type: "file", path: rel, name: it.name, size: st.size, mtimeMs: st.mtimeMs });
    }
  }

  // ✅ 2) sau đó mới recurse vào các folder con
  for (const d of dirs) {
    if (out.length >= maxEntries) break;
    _walk(d.abs, d.rel, out, depth + 1, maxDepth, maxEntries);
  }
}

// GET /api/admin/data/tree
exports.listDataTree = (req, res) => {
  try {
    if (!fs.existsSync(DATA_DIR)) return res.json({ items: [] });
    const items = [];
    _walk(DATA_DIR, "", items, 0, 20, 20000); // depth=6, max=2000 entries
    res.json({ items });
  } catch (e) {
    console.error("listDataTree error:", e);
    res.status(500).json({ error: "Không quét được thư mục /data" });
  }
};

// GET /api/admin/data/file?action=preview|download|raw&path=...(&sheet=...)
exports.getDataFile = (req, res) => {
  try {
    const action = String(req.query.action || "preview").toLowerCase();
    const rel = String(req.query.path || "");
    const abs = _resolveDataPath(rel);
    if (!abs) return res.status(400).json({ error: "Path không hợp lệ" });

    let st;
    try {
      st = fs.statSync(abs);
    } catch {
      return res.status(404).json({ error: "Không tìm thấy" });
    }
    if (st.isDirectory()) return res.status(400).json({ error: "Không hỗ trợ mở folder ở endpoint này" });

    const ext = path.extname(abs).toLowerCase();
    const baseName = path.basename(abs);

    if (action === "download") {
      res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(baseName)}"`);
      return res.sendFile(abs);
    }

    if (action === "raw") {
      // inline view (images/pdf)
      return res.sendFile(abs);
    }

    // ===== preview =====
    if (ext === ".xlsx" || ext === ".xlsm" || ext === ".xls") {
      const wb = XLSX.readFile(abs, { cellDates: true });
      const sheets = wb.SheetNames || [];
      const sheetName = String(req.query.sheet || sheets[0] || "");

      if (!sheetName || !wb.Sheets[sheetName]) {
        return res.json({ type: "xlsx", sheets, sheet: sheets[0] || "", rows: [], header: [] });
      }

      const ws = wb.Sheets[sheetName];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

      const header = (aoa[0] || []).map((h) => String(h ?? "").trim());
      const rows = [];

      // preview max 50 rows
      for (let i = 1; i < Math.min(aoa.length, 501); i++) {
        const r = aoa[i] || [];
        const obj = {};
        for (let c = 0; c < header.length; c++) obj[header[c] || `C${c + 1}`] = r[c] ?? "";
        rows.push(obj);
      }

      return res.json({ type: "xlsx", sheets, sheet: sheetName, rows, header });
    }

    if ([".json", ".txt", ".log", ".csv", ".md"].includes(ext)) {
      const text = fs.readFileSync(abs, "utf8");
      const clipped = text.length > 200000 ? text.slice(0, 200000) + "\n... (cắt bớt)" : text;
      return res.json({ type: "text", ext, text: clipped });
    }

    if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"].includes(ext)) {
      return res.json({
        type: "image",
        url: `/api/admin/data/file?action=raw&path=${encodeURIComponent(rel)}`,
      });
    }

    if (ext === ".pdf") {
      return res.json({
        type: "pdf",
        url: `/api/admin/data/file?action=raw&path=${encodeURIComponent(rel)}`,
      });
    }

    // fallback: no preview
    return res.json({ type: "binary", name: baseName, size: st.size });
  } catch (e) {
    console.error("getDataFile error:", e);
    res.status(500).json({ error: "Không đọc được file" });
  }
};

function _xlsxCellFromInput(v) {
  if (v === undefined || v === null || v === "") return { t: "s", v: "" };
  if (typeof v === "number" && Number.isFinite(v)) return { t: "n", v };
  if (typeof v === "boolean") return { t: "b", v };

  const s = String(v);
  if (/^(true|false)$/i.test(s)) return { t: "b", v: /^true$/i.test(s) };
  if (/^-?\d+(\.\d+)?$/.test(s) && !/^0\d+/.test(s)) return { t: "n", v: Number(s) };
  return { t: "s", v: s };
}

// POST /api/admin/data/file
// body: { action:'save-xlsx-preview', path:'...', sheet:'...', aoa:[...] }
exports.saveDataFile = (req, res) => {
  try {
    const action = String(req.body?.action || "").toLowerCase();
    const rel = String(req.body?.path || "");
    const abs = _resolveDataPath(rel);
    if (!abs) return res.status(400).json({ error: "Path không hợp lệ" });

    const ext = path.extname(abs).toLowerCase();
    if (![".xlsx", ".xlsm", ".xls"].includes(ext)) {
      return res.status(400).json({ error: "Chỉ hỗ trợ lưu file Excel" });
    }

    if (action !== "save-xlsx-preview") {
      return res.status(400).json({ error: "Action không hợp lệ" });
    }

    const sheetName = String(req.body?.sheet || "").trim();
    const aoa = Array.isArray(req.body?.aoa) ? req.body.aoa : null;

    if (!sheetName) return res.status(400).json({ error: "Thiếu sheet" });
    if (!aoa || !aoa.length) return res.status(400).json({ error: "Thiếu dữ liệu lưu" });

    const wb = XLSX.readFile(abs, { cellDates: true });
    const ws = wb.Sheets[sheetName];
    if (!ws) return res.status(404).json({ error: "Không tìm thấy sheet" });

    const rowCount = aoa.length;
    const colCount = Math.max(0, ...aoa.map(r => Array.isArray(r) ? r.length : 0));
    if (!rowCount || !colCount) return res.status(400).json({ error: "Dữ liệu rỗng" });

    for (let r = 0; r < rowCount; r++) {
      const row = Array.isArray(aoa[r]) ? aoa[r] : [];
      for (let c = 0; c < colCount; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        ws[addr] = _xlsxCellFromInput(row[c]);
      }
    }

    const oldRange = ws["!ref"]
      ? XLSX.utils.decode_range(ws["!ref"])
      : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };

    oldRange.s.r = 0;
    oldRange.s.c = 0;
    oldRange.e.r = Math.max(oldRange.e.r || 0, rowCount - 1);
    oldRange.e.c = Math.max(oldRange.e.c || 0, colCount - 1);
    ws["!ref"] = XLSX.utils.encode_range(oldRange);

    XLSX.writeFile(wb, abs);

    return res.json({
      ok: true,
      path: rel,
      sheet: sheetName,
      savedRows: rowCount,
      savedCols: colCount,
    });
  } catch (e) {
    console.error("saveDataFile error:", e);
    return res.status(500).json({ error: "Không lưu được file Excel" });
  }
};

// ===============================
// EMPLOYEES (users.xlsx)
// ===============================
function _safeStr(v) {
  return String(v ?? '').trim();
}

async function _readUsersFull() {
  // Keep all columns so admin screen can display đầy đủ trường
  return readUsers({ includeInactive: true });
}

async function _writeUsersFull(rows) {
  return writeUsers(rows);
}

function _normLinesStr(lines) {
  return normalizeLinesStr(lines !== undefined ? lines : '');
}

async function _syncScoreboardForUser(userRow) {
  const id = _safeStr(userRow?.id);
  if (!id) return;

  const name = _safeStr(userRow?.fullName || userRow?.name || userRow?.username);
  const roleRaw = _safeStr(userRow?.role);
  const roleVN = (roleRaw === 'admin') ? 'Admin'
    : (roleRaw === 'supervisor') ? 'Giám sát'
      : 'Nhân viên';

  const rows = await readScoringSheet(SCORING_SHEETS.score);
  if (!Array.isArray(rows) || rows.length === 0) return;

  const header = Object.keys(rows[0] || {});
  if (!header.includes('ID')) return;

  const idx = rows.findIndex(r => _safeStr(r.ID) === id);

  if (idx >= 0) {
    rows[idx] = {
      ...rows[idx],
      NAME: name || rows[idx].NAME || '',
      'Chức vụ': roleVN || rows[idx]['Chức vụ'] || '',
    };
  } else {
    const row = {};
    header.forEach(h => row[h] = '');

    row.ID = id;
    if (header.includes('NAME')) row.NAME = name;
    if (header.includes('Chức vụ')) row['Chức vụ'] = roleVN;

    const norm = (s) => String(s ?? '').trim().toLowerCase();

    const INPUT_SCORE_COLS = new Set([
      'mtbf',
      'tag',
      'ngày/tuần',
      'kaizen',
      'rcfa',
      'fpfs',
      'tuân thủ'
    ]);

    const OUTPUT_SCORE_COLS = new Set([
      'điểm',
      'điểm_2',
      'điểm_3',
      'điểm_4',
      'điểm_5',
      'điểm_6',
      'total'
    ]);

    for (const h of header) {
      if (row[h] !== '') continue;

      const nh = norm(h);

      if (INPUT_SCORE_COLS.has(nh)) {
        row[h] = '';
        continue;
      }

      if (OUTPUT_SCORE_COLS.has(nh)) {
        row[h] = 0;
      }
    }

    rows.push(row);
  }

  await writeScoringSheet(SCORING_SHEETS.score, rows);
}

async function _deleteScoreboardForUserId(id) {
  const sid = _safeStr(id);
  if (!sid) return;

  const rows = await readScoringSheet(SCORING_SHEETS.score);
  const out = (Array.isArray(rows) ? rows : [])
    .filter(r => _safeStr(r.ID) !== sid);

  await writeScoringSheet(SCORING_SHEETS.score, out);
}

async function readWeekly() {
  return readWeeklyTasks();
}

async function writeWeekly(rows) {
  return writeWeeklyTasks(rows);
}

function pushToUser(userId, title, body) {
  sendPushToUserCommon(userId, {
    title,
    body,
    icon: '/public/icons/ems-logo.png',
    badge: '/public/icons/ems-logo.png',
  }).catch((err) => {
    console.error('[adminController] pushToUser error:', err);
  });
}

exports.getUsers = async (req, res) => {
  try {
    const users = (await readUsers()).map(u => {
      const rawLines = (u.lines !== undefined ? u.lines : (u.line !== undefined ? u.line : ''));
      const arr = normalizeLines(rawLines);

      return {
        id: u.id,
        fullName: u.fullName || u.name || u.username || '',
        role: u.role,
        lines: arr.join(','),
        linesArr: arr
      };
    });

    return res.json({ users });
  } catch (err) {
    console.error('[admin getUsers] ERROR:', err);
    return res.status(500).json({ error: 'Không tải được danh sách user' });
  }
};

// ✅ FULL list for Employee Management screen
exports.listEmployees = async (req, res) => {
  try {
    const rows = (await _readUsersFull()).map((u) => {
      const out = { ...u };

      if (u.lines !== undefined || u.line !== undefined) {
        out.lines = _normLinesStr(u.lines !== undefined ? u.lines : u.line);
      }

      return out;
    });

    return res.json({ employees: rows });
  } catch (err) {
    console.error('[admin listEmployees] ERROR:', err);
    return res.status(500).json({ error: 'Không tải được danh sách nhân viên' });
  }
};

exports.createEmployee = async (req, res) => {
  try {
    const body = req.body || {};
    const id = _safeStr(body.id);

    if (!id) return res.status(400).json({ error: 'Thiếu id' });

    const rows = await _readUsersFull();

    const exists = rows.some(r => _safeStr(r.id) === id);
    if (exists) return res.status(409).json({ error: 'ID đã tồn tại' });

    const imgPath = req.file
      ? `/public/avatars/${path.basename(req.file.path)}`
      : (_safeStr(body['Personal Image']) || _safeStr(body.image) || '');

    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

    const row = {
      id,
      username: _safeStr(body.username) || id,
      password: _safeStr(body.password) || '1',
      role: _safeStr(body.role) || 'employee',
      fullName: _safeStr(body.fullName),
      lines: _normLinesStr(body.lines),
      email: _safeStr(body.email),
      'Personal Image': imgPath,
      createdAt: now,
      updatedAt: now,
    };

    rows.push(row);
    await _writeUsersFull(rows);

    // sync score sheet vẫn giữ Excel vì scoring chưa migrate ở bước này
    await _syncScoreboardForUser(row);

    return res.json({ ok: true, employee: row });
  } catch (e) {
    console.error('createEmployee error:', e);
    return res.status(500).json({ error: 'Lỗi tạo nhân viên' });
  }
};

exports.updateEmployee = async (req, res) => {
  try {
    const id = _safeStr(req.params.id);

    if (!id) return res.status(400).json({ error: 'Thiếu id' });

    const body = req.body || {};
    const rows = await _readUsersFull();

    const idx = rows.findIndex(r => _safeStr(r.id) === id);
    if (idx < 0) return res.status(404).json({ error: 'Không tìm thấy nhân viên' });

    const cur = rows[idx];

    const imgPath = req.file
      ? `/public/avatars/${path.basename(req.file.path)}`
      : undefined;

    const next = {
      ...cur,

      username: body.username !== undefined ? _safeStr(body.username) : cur.username,
      password: body.password !== undefined ? _safeStr(body.password) : cur.password,
      role: body.role !== undefined ? _safeStr(body.role) : cur.role,
      fullName: body.fullName !== undefined ? _safeStr(body.fullName) : cur.fullName,
      lines: body.lines !== undefined
        ? _normLinesStr(body.lines)
        : _normLinesStr(cur.lines !== undefined ? cur.lines : cur.line),
      email: body.email !== undefined ? _safeStr(body.email) : cur.email,

      'Personal Image': imgPath !== undefined
        ? imgPath
        : (
          body['Personal Image'] !== undefined
            ? _safeStr(body['Personal Image'])
            : (
              body.image !== undefined
                ? _safeStr(body.image)
                : cur['Personal Image']
            )
        ),

      updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    };

    rows[idx] = next;
    await _writeUsersFull(rows);

    // sync score sheet vẫn giữ Excel vì scoring chưa migrate ở bước này
    await _syncScoreboardForUser(next);

    return res.json({ ok: true, employee: next });
  } catch (e) {
    console.error('updateEmployee error:', e);
    return res.status(500).json({ error: 'Lỗi cập nhật nhân viên' });
  }
};

exports.deleteEmployee = async (req, res) => {
  try {
    const id = _safeStr(req.params.id);

    if (!id) return res.status(400).json({ error: 'Thiếu id' });

    const rows = await _readUsersFull();

    const idx = rows.findIndex(r => _safeStr(r.id) === id);
    if (idx < 0) return res.status(404).json({ error: 'Không tìm thấy nhân viên' });

    const removed = rows[idx];
    const out = rows.filter((_, i) => i !== idx);

    await _writeUsersFull(out);

    // sync score sheet vẫn giữ Excel vì scoring chưa migrate ở bước này
    await _deleteScoreboardForUserId(id);

    return res.json({ ok: true, removed });
  } catch (e) {
    console.error('deleteEmployee error:', e);
    return res.status(500).json({ error: 'Lỗi xoá nhân viên' });
  }
};

exports.getWeeklyTasks = async (req, res) => {
  try {
    const weekStart = String(req.query.weekStart || '').trim();
    if (!weekStart) return res.status(400).json({ error: 'Thiếu weekStart' });

    const all = (await readWeekly()).map(t => {
      // normalize line cho các record cũ, ví dụ: 11.23
      const arr = normalizeLines(t.line || '');
      const line = arr.length ? arr.join(',') : String(t.line || '');
      return { ...t, line };
    });

    const tasks = all.filter(t => String(t.weekStart) === weekStart);

    return res.json({ tasks });
  } catch (err) {
    console.error('[admin getWeeklyTasks] ERROR:', err);
    return res.status(500).json({ error: 'Không tải được nhiệm vụ tuần' });
  }
};

exports.createWeeklyTask = async (req, res) => {
  try {
    const user = req.session.user;

    const {
      weekStart,
      title,
      description = '',
      priority = 'Normal',
      assigneeId,
      assigneeIds,
      shift = '',
      due = '',
      remindMinutes = 15
    } = req.body || {};

    const ids = Array.isArray(assigneeIds)
      ? assigneeIds.map(x => String(x)).filter(Boolean)
      : (assigneeId ? [String(assigneeId)] : []);

    if (!weekStart || !title || ids.length === 0) {
      return res.status(400).json({ error: 'Thiếu dữ liệu (weekStart/title/assigneeId(s))' });
    }

    const users = await readUsers();
    const userMap = new Map(users.map(u => [String(u.id), u]));

    const resolved = ids
      .map(id => ({ id, u: userMap.get(String(id)) }))
      .filter(x => x.u);

    if (resolved.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy người nhận' });
    }

    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

    const all = await readWeekly();
    const created = [];

    for (const r of resolved) {
      const ass = r.u;

      const linesArr = normalizeLines(
        ass.lines !== undefined
          ? ass.lines
          : (ass.line !== undefined ? ass.line : '')
      );

      const linesStr = linesArr.join(',');

      const row = {
        id: uuidv4(),
        weekStart: String(weekStart),
        title: String(title),
        description: String(description),
        priority: String(priority),
        assigneeId: String(r.id),
        assigneeName: ass.fullName || ass.name || ass.username || '',
        assigneeRole: ass.role || '',

        // Không chọn line khi tạo: tự lấy theo user
        line: linesStr,

        shift: String(shift),
        due: String(due),
        remindMinutes: Number(remindMinutes) || 0,

        status: 'OPEN',

        cancelledReason: '',
        cancelledAt: '',
        cancelledById: '',
        cancelledByName: '',

        createdById: user?.id || '',
        createdByName: user?.fullName || user?.name || '',

        createdAt: now,
        updatedAt: now
      };

      all.push(row);
      created.push(row);

      // Push ngay để user notice
      pushToUser(r.id, 'Nhiệm vụ mới', `${row.title}${row.due ? ' | Hạn: ' + row.due : ''}`);
    }

    await writeWeekly(all);

    return res.json({
      ok: true,
      createdCount: created.length,
      tasks: created
    });
  } catch (err) {
    console.error('[admin createWeeklyTask] ERROR:', err);
    return res.status(500).json({ error: 'Không tạo được nhiệm vụ tuần' });
  }
};
function parseWeeklyDue(raw) {
  if (!raw) return null;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw;

  const s = String(raw).trim();
  if (!s) return null;

  // ISO / datetime-local / format JS parse được
  const direct = new Date(s);
  if (Number.isFinite(direct.getTime())) return direct;

  // dd/mm/yyyy hoặc dd/mm/yyyy hh:mm hoặc dd/mm/yyyy hh:mm:ss
  const m = s.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (!m) return null;

  const [, dd, mm, yyyy, hh = '23', mi = '59', ss = '59'] = m;
  const d = new Date(
    Number(yyyy),
    Number(mm) - 1,
    Number(dd),
    Number(hh),
    Number(mi),
    Number(ss)
  );

  return Number.isFinite(d.getTime()) ? d : null;
}

function resolveWeeklyDoneStatus(taskLike, requestedStatus) {
  const requested = String(requestedStatus || '').toUpperCase();
  if (requested === 'DONE_LATE') return 'DONE_LATE';

  const due = parseWeeklyDue(taskLike?.due);
  if (!due) return 'DONE';

  return Date.now() > due.getTime() ? 'DONE_LATE' : 'DONE';
}
exports.updateWeeklyTask = async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Thiếu id' });

    const patch = req.body || {};
    const all = await readWeekly();

    const idx = all.findIndex(t => String(t.id) === id);
    if (idx === -1) return res.status(404).json({ error: 'Không tìm thấy nhiệm vụ' });

    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

    // Chỉ cho phép cập nhật một số field
    const allowed = [
      'title',
      'description',
      'priority',
      'shift',
      'due',
      'status',
      'remindMinutes',
      'cancelledReason'
    ];

    const next = { ...all[idx] };

    for (const k of allowed) {
      if (patch[k] !== undefined) next[k] = patch[k];
    }

    const s = String(next.status || '').toUpperCase();

    if (s === 'CANCELLED') {
      next.status = 'CANCELLED';
      next.cancelledAt = next.cancelledAt || now;
      next.cancelledById = next.cancelledById || (req.session.user?.id || '');
      next.cancelledByName = next.cancelledByName || (req.session.user?.fullName || req.session.user?.name || '');
    } else if (s === 'OPEN' || s === 'DONE' || s === 'DONE_LATE') {
      next.status = s === 'OPEN' ? 'OPEN' : resolveWeeklyDoneStatus(next, s);
      next.cancelledAt = '';
      next.cancelledById = '';
      next.cancelledByName = '';
      next.cancelledReason = '';
    } else {
      return res.status(400).json({ error: 'status không hợp lệ' });
    }

    next.updatedAt = now;

    all[idx] = next;
    await writeWeekly(all);

    return res.json({ ok: true, task: next });
  } catch (err) {
    console.error('[admin updateWeeklyTask] ERROR:', err);
    return res.status(500).json({ error: 'Không cập nhật được nhiệm vụ tuần' });
  }
};

exports.deleteWeeklyTask = async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Thiếu id' });

    const all = await readWeekly();
    const out = all.filter(t => String(t.id) !== id);

    await writeWeekly(out);

    return res.json({ ok: true });
  } catch (err) {
    console.error('[admin deleteWeeklyTask] ERROR:', err);
    return res.status(500).json({ error: 'Không xoá được nhiệm vụ tuần' });
  }
};