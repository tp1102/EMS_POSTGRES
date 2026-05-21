// middleware/qrEdit.js
// Public edit gating for QR view: require a valid "employee code" (id/username in users.xlsx)
//
// Flow:
// 1) Client POST /api/public/line-machine/auth { employeeCode }
// 2) Server returns { token, user }
// 3) Client sends token in header: x-qr-edit-token

const crypto = require('crypto');

// In-memory token store (no DB)
// token -> { exp: number(ms), user: { id, username, fullName, role, lines } }
const _TOKENS = new Map();

function _now() {
  return Date.now();
}

function _cleanup() {
  const t = _now();
  for (const [k, v] of _TOKENS.entries()) {
    if (!v || !v.exp || v.exp <= t) _TOKENS.delete(k);
  }
}

function issueToken(user, ttlMs = 30 * 60 * 1000) {
  _cleanup();
  const token = crypto.randomBytes(24).toString('hex');
  _TOKENS.set(token, { exp: _now() + ttlMs, user });
  return token;
}

function getTokenInfo(token) {
  _cleanup();
  if (!token) return null;
  const info = _TOKENS.get(token);
  if (!info) return null;
  if (info.exp <= _now()) {
    _TOKENS.delete(token);
    return null;
  }
  return info;
}

function parseLinesCsv(lines) {
  if (lines === null || lines === undefined) return [];

  // Excel thường làm "15,16" thành số 15.16 (hoặc 15,16 theo locale)
  // Mục tiêu: đưa về mảng ["15","16"] hoặc ["Line_15",...]
  const out = [];

  const pushToken = (t) => {
    t = String(t || "").trim();
    if (!t) return;
    out.push(t);
  };

  // 1) Nếu là số: 15 -> ["15"], 15.16 -> ["15","16"]
  if (typeof lines === "number") {
    if (Number.isInteger(lines)) {
      pushToken(String(lines));
    } else {
      // chuyển sang string và tách phần thập phân
      const s = String(lines); // thường là "15.16"
      const parts = s.split(".");
      if (parts.length === 2) {
        const a = parts[0];
        let b = parts[1] || "";
        b = b.replace(/0+$/g, ""); // bỏ trailing zeros
        pushToken(a);
        if (b) pushToken(b);
      } else {
        pushToken(s);
      }
    }
  } else {
    // 2) Nếu là chuỗi: split theo nhiều kiểu phân tách
    let s = String(lines);

    // nếu ai đó nhập "15.16" như list (không phải số) -> coi như "15,16"
    // chỉ áp dụng khi pattern giống list line
    if (/^\s*\d+\.\d+\s*$/.test(s)) s = s.replace(".", ",");

    s.split(/[,\s;|/]+/g).forEach(pushToken);
  }

  // Normalize: cho phép match cả "15" và "Line_15"
  const norm = new Set();
  for (const t of out) {
    const tt = String(t).trim();
    if (!tt) continue;

    norm.add(tt);
    // add stripped / prefixed variants
    const stripped = tt.replace(/^Line_/i, "").trim();
    if (stripped) norm.add(stripped);
    if (!/^Line_/i.test(tt)) norm.add(`Line_${tt}`);
  }

  return Array.from(norm);
}
// Middleware: require edit token
function requireQrEdit(req, res, next) {
  const token =
    String(req.headers['x-qr-edit-token'] || '').trim() ||
    String(req.query.token || '').trim();

  const info = getTokenInfo(token);
  if (!info) return res.status(401).json({ ok: false, error: 'Cần nhập mã nhân viên hợp lệ để chỉnh sửa' });

    // Optional scope: if user has allowed lines, restrict edit to those lines
  const normLineKey = (v) => {
    let s = String(v ?? '').trim();
    if (!s) return '';
    s = s.replace(/^Line_/i, '').trim();
    if (/^\d+$/.test(s)) return String(parseInt(s, 10));
    return s.toLowerCase();
  };

  const lineId = String(req.params?.lineId || '').trim();  // "Line_01"
  const allowed = parseLinesCsv(info.user?.lines);         // ["1","Line_1",...]
  const allowedKeys = new Set(allowed.map(normLineKey).filter(Boolean));
  const lineKey = normLineKey(lineId);                     // -> "1"

  if (lineKey && allowedKeys.size && !allowedKeys.has(lineKey)) {
    return res.status(403).json({ ok: false, error: 'Mã nhân viên không có quyền chỉnh sửa line này' });
  }
  req.qrEditor = info.user;
  next();
}

module.exports = { issueToken, requireQrEdit };
