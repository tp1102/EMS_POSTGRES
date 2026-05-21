const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const ExcelJS = require('exceljs');

const ctrl = require('../controllers/LineMachineController');
const { readSheet } = require('../utils/excel');
const { readUsers } = require('../repositories/userRepo');
const { issueToken, requireQrEdit } = require('../middleware/qrEdit');

const router = express.Router();

// ============ AUDIT EXCEL (append rows) ============
// File: data/Audit/public-qr-edit.xlsx  |  Sheet: audit
const AUDIT_DIR = path.join(__dirname, '..', 'data', 'Audit');
const AUDIT_XLSX = path.join(AUDIT_DIR, 'public-qr-edit.xlsx');
fs.mkdirSync(AUDIT_DIR, { recursive: true });

// Serialize writes to prevent Excel corruption when concurrent requests
let _auditQueue = Promise.resolve();

function _ip(req) {
  const xff = (req.headers['x-forwarded-for'] || '').toString();
  return (xff.split(',')[0] || req.socket?.remoteAddress || '').trim();
}

/**
 * Canonical line key:
 * - "Line_01" -> "1"
 * - "01"      -> "1"
 * - 1         -> "1"
 * - "LINE_1"  -> "1"
 * - non-numeric -> lowercase trimmed
 */
function _normLineKey(v) {
  let s = String(v ?? '').trim();
  if (!s) return '';
  s = s.replace(/^Line_/i, '').trim();
  if (/^\d+$/.test(s)) return String(parseInt(s, 10));
  return s.toLowerCase();
}

/**
 * Parse allowed lines from users.xlsx (hit.lines)
 * Handles Excel number conversion: 15.16 => 15 and 16
 */
function _parseAllowedLineKeys(rawLines) {
  const keys = new Set();

  const addToken = (t) => {
    const k = _normLineKey(t);
    if (k) keys.add(k);
  };

  if (typeof rawLines === 'number') {
    if (Number.isInteger(rawLines)) {
      addToken(String(rawLines));
    } else {
      const s = String(rawLines); // "15.16"
      const parts = s.split('.');
      addToken(parts[0]);
      const dec = (parts[1] || '').replace(/0+$/g, '');
      if (dec) addToken(dec);
    }
  } else {
    let s = String(rawLines || '').trim();
    // user typed "15.16" as list => "15,16"
    if (/^\s*\d+\.\d+\s*$/.test(s)) s = s.replace('.', ',');
    s.split(/[,\s;|/]+/g).forEach(addToken);
  }

  return keys;
}

/**
 * Extract line segment from a relative path used in /excel/update.
 * Supports:
 * - "Line_01/Machines/..."
 * - "Line_Machine/Line_01/Machines/..."
 * - "data/Line_Machine/Line_01/Machines/..."
 */
function _extractLineFromRelPath(rel) {
  const segs = String(rel || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (!segs.length) return '';

  // if there is "Line_Machine" segment -> take next
  const idxLM = segs.findIndex((s) => s.toLowerCase() === 'line_machine');
  if (idxLM >= 0 && segs[idxLM + 1]) return segs[idxLM + 1];

  // else find a segment like "Line_XX"
  const hit = segs.find((s) => /^Line_/i.test(s));
  if (hit) return hit;

  // fallback: first segment
  return segs[0] || '';
}

async function _ensureAuditWorkbook() {
  const wb = new ExcelJS.Workbook();

  if (fs.existsSync(AUDIT_XLSX)) {
    await wb.xlsx.readFile(AUDIT_XLSX);
  } else {
    wb.addWorksheet('audit');
  }

  const ws = wb.getWorksheet('audit') || wb.addWorksheet('audit');

  // Create header if empty
  if (ws.rowCount === 0) {
    ws.addRow([
      'ts', 'action', 'ok', 'status', 'ms',
      'employeeCode', 'username', 'fullName', 'role', 'lines',
      'lineId', 'machineId', 'detailId',
      'path', 'sheet', 'changeCount',
      'fileOriginalName', 'fileSize',
      'ip', 'ua', 'reason'
    ]);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: 'A1', to: 'U1' };

    ws.columns = [
      { width: 24 }, { width: 22 }, { width: 6 }, { width: 8 }, { width: 8 },
      { width: 14 }, { width: 14 }, { width: 20 }, { width: 10 }, { width: 22 },
      { width: 10 }, { width: 12 }, { width: 10 },
      { width: 40 }, { width: 16 }, { width: 12 },
      { width: 28 }, { width: 10 },
      { width: 16 }, { width: 50 }, { width: 18 }
    ];
  }

  return { wb, ws };
}

function auditExcelAppend(req, payload) {
  _auditQueue = _auditQueue.then(async () => {
    const { wb, ws } = await _ensureAuditWorkbook();

    const editor = payload.editor || null;
    const lines = Array.isArray(editor?.lines) ? editor.lines.join(',') : (editor?.lines || '');

    ws.addRow([
      new Date().toISOString(),
      payload.action || '',
      payload.ok ? 1 : 0,
      payload.status ?? '',
      payload.ms ?? '',
      editor?.id || payload.employeeCode || '',
      editor?.username || '',
      editor?.fullName || '',
      editor?.role || '',
      lines,
      payload.lineId || '',
      payload.machineId || '',
      payload.detailId || '',
      payload.path || '',
      payload.sheet || '',
      payload.changeCount ?? '',
      payload.fileOriginalName || '',
      payload.fileSize ?? '',
      _ip(req),
      String(req.headers['user-agent'] || ''),
      payload.reason || ''
    ]);

    await wb.xlsx.writeFile(AUDIT_XLSX);
  }).catch((e) => {
    console.error('[AUDIT_XLSX] write failed:', e.message);
  });

  return _auditQueue;
}

// Log on response finish
function auditMwExcel(action, extraFn) {
  return (req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => {
      const editor = req.qrEditor ? {
        id: req.qrEditor.id,
        username: req.qrEditor.username,
        fullName: req.qrEditor.fullName,
        role: req.qrEditor.role,
        lines: req.qrEditor.lines
      } : null;

      const extra = (typeof extraFn === 'function') ? (extraFn(req) || {}) : {};
      auditExcelAppend(req, {
        action,
        ok: res.statusCode < 400,
        status: res.statusCode,
        ms: Date.now() - t0,
        editor,
        ...extra
      });
    });
    next();
  };
}

/**
 * Enforce line permission at route level (to override old requireQrEdit checks).
 * - If user has configured lines => only allow if requested line matches.
 * - If user has NO lines configured => allow all (optional mode). Change policy below if you want fail-closed.
 */
function enforceLinePermissionFromParam() {
  return (req, res, next) => {
    try {
      const user = req.qrEditor || {};
      const allowedKeys = _parseAllowedLineKeys(user.lines);

      // OPTIONAL mode: no lines => do not restrict
      if (!allowedKeys.size) return next();

      const lineId = String(req.params?.lineId || '').trim();  // e.g. "Line_01"
      const lineKey = _normLineKey(lineId);                    // e.g. "1"

      if (!lineKey || !allowedKeys.has(lineKey)) {
        return res.status(403).json({ ok: false, error: 'Mã nhân viên không có quyền chỉnh sửa line này' });
      }
      return next();
    } catch (e) {
      return res.status(400).json({ ok: false, error: e.message });
    }
  };
}

// ============
// Auth by employee code (id/username in users.xlsx)
// ============
const USERS_XLSX = path.join(__dirname, '..', 'data', 'users.xlsx');

router.post('/auth', express.json(), async (req, res) => {
  try {
    const code = String(req.body?.employeeCode || '').trim();

    if (!code) {
      auditExcelAppend(req, {
        action: 'AUTH_FAIL',
        ok: false,
        status: 400,
        ms: 0,
        employeeCode: code,
        reason: 'missing_code'
      });

      return res.status(400).json({ ok: false, error: 'Thiếu mã nhân viên' });
    }

    const users = await readUsers();

    const hit = (Array.isArray(users) ? users : []).find((u) => {
      const id = String(u.id || '').trim();
      const username = String(u.username || '').trim();

      return id === code || username.toLowerCase() === code.toLowerCase();
    });

    if (!hit) {
      auditExcelAppend(req, {
        action: 'AUTH_FAIL',
        ok: false,
        status: 401,
        ms: 0,
        employeeCode: code,
        reason: 'invalid_code'
      });

      return res.status(401).json({ ok: false, error: 'Mã nhân viên không hợp lệ' });
    }

    const user = {
      id: hit.id,
      username: hit.username,
      fullName: hit.fullName,
      role: hit.role,
      lines: hit.lines,
    };

    const token = issueToken(user, 30 * 60 * 1000);

    auditExcelAppend(req, {
      action: 'AUTH_OK',
      ok: true,
      status: 200,
      ms: 0,
      editor: user
    });

    return res.json({ ok: true, token, user });
  } catch (e) {
    console.error('[PUBLIC_QR_AUTH] error:', e);
    return res.status(500).json({ ok: false, error: e.message });
  }
});

// ============
// READ APIs (public - no login)
// ============
router.get('/lines', ctrl.getLines);
router.get('/lines/:lineId/machines', ctrl.getMachines);
router.get('/lines/:lineId/machines/:machineId/details', ctrl.getDetails);
router.get('/lines/:lineId/machines/:machineId/details/:detailId/files', ctrl.getFiles);
router.get('/download', ctrl.download);
router.get('/preview', ctrl.preview);
router.get('/qr', ctrl.lookupQr);

// Checklist assignee options (require valid edit token)
router.get(
  '/lines/:lineId/checklist-assignees',
  requireQrEdit,
  enforceLinePermissionFromParam(),
  ctrl.getChecklistAssignees
);

// ============
// WRITE APIs (require employee code token)
// ============
const TMP_DIR = path.join(__dirname, '..', 'data', '_uploads_tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });

const upload = multer({
  dest: TMP_DIR,
  limits: { fileSize: 200 * 1024 * 1024 },
});

router.post(
  '/lines/:lineId/machines/:machineId/components',
  requireQrEdit,
  enforceLinePermissionFromParam(),
  auditMwExcel('ADD_COMPONENT', (req) => ({
    lineId: req.params.lineId,
    machineId: req.params.machineId
  })),
  express.json(),
  ctrl.addComponent
);

router.post(
  '/lines/:lineId/machines/:machineId/details/:detailId/upload',
  requireQrEdit,
  enforceLinePermissionFromParam(),
  upload.single('file'),
  auditMwExcel('UPLOAD_DETAIL_FILE', (req) => ({
    lineId: req.params.lineId,
    machineId: req.params.machineId,
    detailId: req.params.detailId,
    fileOriginalName: req.file?.originalname || '',
    fileSize: req.file?.size || ''
  })),
  ctrl.uploadDetailFile
);

// ============================
// XLSX inline edit (Public QR)
// ============================
router.post(
  '/excel/update',
  requireQrEdit,
  express.json({ limit: '10mb' }),
  (req, res, next) => {
    try {
      const rel = String(req.body?.path || '').trim();
      const user = req.qrEditor || {};
      const allowedKeys = _parseAllowedLineKeys(user.lines);

      // OPTIONAL mode: no lines => do not restrict
      if (!allowedKeys.size) return next();

      const relLine = _extractLineFromRelPath(rel); // e.g. "Line_01"
      const relKey = _normLineKey(relLine);         // e.g. "1"

      if (!relKey || !allowedKeys.has(relKey)) {
        return res.status(403).json({
          ok: false,
          error: 'Mã nhân viên không có quyền chỉnh sửa line này',
          // Debug bật khi cần: bỏ comment để soi
          // debug: { rel, relLine, relKey, allowed: Array.from(allowedKeys) }
        });
      }

      return next();
    } catch (e) {
      return res.status(400).json({ ok: false, error: e.message });
    }
  },
  auditMwExcel('EXCEL_UPDATE', (req) => ({
    path: String(req.body?.path || ''),
    sheet: req.body?.sheet || '',
    changeCount: Array.isArray(req.body?.changes) ? req.body.changes.length : 0
  })),
  ctrl.updateExcelCells
);

// ============
// Audit download (supervisor/admin only)
// ============
router.get('/audit/download', requireQrEdit, (req, res) => {
  const role = String(req.qrEditor?.role || '');
  if (!['supervisor', 'admin'].includes(role)) {
    return res.status(403).json({ ok: false, error: 'Không đủ quyền' });
  }
  if (!fs.existsSync(AUDIT_XLSX)) {
    return res.status(404).json({ ok: false, error: 'Chưa có audit file' });
  }
  return res.download(AUDIT_XLSX, 'public-qr-edit.xlsx');
});


// ============================
// ✅ TODO APIs (Public QR view)
// - GET is public
// - POST requires QR edit token
// ============================

router.get(
  "/lines/:lineId/machines/:machineId/todo",
  ctrl.getTodo
);

router.post(
  "/lines/:lineId/machines/:machineId/todo/add",
  requireQrEdit,
  express.json(),
  ctrl.todoAdd
);

router.post(
  "/lines/:lineId/machines/:machineId/todo/toggle",
  requireQrEdit,
  express.json(),
  ctrl.todoToggle
);

router.post(
  "/lines/:lineId/machines/:machineId/todo/import",
  requireQrEdit,
  upload.single("file"),
  ctrl.todoImport
);

router.post(
  "/lines/:lineId/machines/:machineId/todo/delete",
  requireQrEdit,
  express.json(),
  ctrl.todoDelete
);

// ============================
// ✅ CHECKLIST APIs (Public QR view)
// ============================

router.get(
  "/lines/:lineId/work-summary",
  ctrl.getLineWorkSummary
);

router.get(
  "/lines/:lineId/machines/:machineId/checklist",
  ctrl.getChecklist
);

router.get(
  "/lines/:lineId/checklist-analytics",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  ctrl.getChecklistAnalytics
);

router.post(
  "/lines/:lineId/machines/:machineId/checklist/add",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  upload.fields([{ name: "taskImages", maxCount: 10 }]),
  ctrl.checklistAdd
);

router.post(
  "/lines/:lineId/machines/:machineId/checklist/done",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  upload.fields([{ name: "doneEvidence", maxCount: 10 }]),
  ctrl.checklistDone
);

router.post(
  "/lines/:lineId/machines/:machineId/checklist/delete",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  express.json(),
  ctrl.checklistDelete
);

// ============================
// ✅ FORMAT CHANGE APIs (Public QR view)
// - GET: public (xem theo ngày)
// - POST ensure/evaluate/confirm: require QR edit token
// ============================

router.get(
  "/lines/:lineId/machines/:machineId/format-change",
  ctrl.getFormatChange
);

router.post(
  "/lines/:lineId/machines/:machineId/format-change/ensure",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  express.json(),
  ctrl.ensureFormatChange
);

router.post(
  "/lines/:lineId/machines/:machineId/format-change/evaluate",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  upload.fields([{ name: "evaluationImages", maxCount: 10 }]),
  ctrl.evaluateFormatChangeItem
);

router.post(
  "/lines/:lineId/machines/:machineId/format-change/confirm",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  express.json(),
  ctrl.confirmFormatChangeItem
);

router.post(
  "/lines/:lineId/machines/:machineId/format-change/export",
  requireQrEdit,
  enforceLinePermissionFromParam(),
  express.json(),
  ctrl.exportFormatChangeExcel
);

module.exports = router;