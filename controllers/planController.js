const { v4: uuidv4 } = require('uuid');
const { normalizeLines } = require('../utils/lines');
const { readDb, writeDb } = require('../repositories/planTargetRepo');


function getAllowedLines(req) {
  const user = req.session?.user;
  if (!user) return [];

  const role = String(user.role || '').trim().toLowerCase();
  if (role === 'admin') return null; // all

  // Supervisor/employee: restrict by session user.lines
  return normalizeLines(user.lines);
}

function assertInt(name, v, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error(`${name} phải là số nguyên`);
  if (min != null && n < min) throw new Error(`${name} phải >= ${min}`);
  if (max != null && n > max) throw new Error(`${name} phải <= ${max}`);
  return n;
}

function isoDate(s) {
  // YYYY-MM-DD (simple)
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new Error('date không đúng định dạng YYYY-MM-DD');
  }
  return s;
}

function buildTree(items) {
  // flat -> children
  const byId = new Map();
  items.forEach(t => byId.set(String(t.id), { ...t, children: [] }));

  const roots = [];
  for (const node of byId.values()) {
    const pid = node.parentId ? String(node.parentId) : null;
    if (pid && byId.has(pid)) {
      byId.get(pid).children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Sort children by time key
  const sortRec = (arr) => {
    arr.sort((a, b) => {
      const ka = `${a.year || ''}-${a.quarter || ''}-${a.month || ''}-${a.isoYear || ''}-${a.isoWeek || ''}-${a.date || ''}`;
      const kb = `${b.year || ''}-${b.quarter || ''}-${b.month || ''}-${b.isoYear || ''}-${b.isoWeek || ''}-${b.date || ''}`;
      if (ka < kb) return -1;
      if (ka > kb) return 1;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
    arr.forEach(n => sortRec(n.children));
  };
  sortRec(roots);
  return roots;
}

function descendants(idsToRemove, list) {
  const set = new Set(idsToRemove.map(String));
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of list) {
      const pid = t.parentId ? String(t.parentId) : null;
      if (pid && set.has(pid) && !set.has(String(t.id))) {
        set.add(String(t.id));
        changed = true;
      }
    }
  }
  return set;
}

function canWriteLine(req, line) {
  const allowed = getAllowedLines(req);
  if (allowed === null) return true;
  if (!line) return true; // higher-level targets
  return allowed.includes(String(line));
}

function pickEditable(body) {
  const out = {};
  const fields = ['title', 'metric', 'target', 'unit', 'note'];
  for (const f of fields) {
    if (body[f] !== undefined) out[f] = body[f];
  }
  return out;
}

// ------------------------------
// Handlers
// ------------------------------

// GET /api/plan/tree?year=2026
exports.getPlanTree = async (req, res) => {
  try {
    const year = req.query.year ? assertInt('year', req.query.year, 2000, 2100) : new Date().getFullYear();
    const list = (await readDb()).filter(t => Number(t.year) === year);

    // Filter by allowed lines for non-admin (only for records that have line)
    const allowed = getAllowedLines(req);
    const filtered = (allowed === null)
      ? list
      : list.filter(t => !t.line || allowed.includes(String(t.line)));

    const tree = buildTree(filtered);
    res.json({ year, items: filtered, tree });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};

// POST /api/plan/quarter
// body: { year, quarter, area, title, metric, target, unit, note }
exports.addQuarterTarget = async (req, res) => {
  try {
    const body = req.body || {};
    const year = assertInt('year', body.year, 2000, 2100);
    const quarter = assertInt('quarter', body.quarter, 1, 4);
    const area = String(body.area || '').trim();
    if (!area) throw new Error('area (khu vực) không được trống');

    const title = String(body.title || '').trim();
    if (!title) throw new Error('title không được trống');

    const metric = String(body.metric || '').trim();
    const unit = String(body.unit || '').trim();
    const target = body.target ?? '';
    const note = String(body.note || '').trim();

    const now = new Date().toISOString();
    const user = req.session?.user;

    const t = {
      id: uuidv4(),
      level: 'quarter',
      year,
      quarter,
      month: null,
      isoYear: null,
      isoWeek: null,
      date: null,
      area,
      line: null,
      parentId: null,
      title,
      metric,
      target,
      unit,
      note,
      done: false,
      doneAt: null,
      doneBy: null,
      createdBy: user?.id ?? null,
      createdAt: now,
      updatedAt: now,
    };

    const list = await readDb();
    list.push(t);
    await writeDb(list);
    res.json({ ok: true, item: t });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};

// POST /api/plan/month
// body: { parentId, month, line, title, metric, target, unit, note }
exports.addMonthTarget = async (req, res) => {
  try {
    const body = req.body || {};
    const parentId = String(body.parentId || '').trim();
    if (!parentId) throw new Error('parentId không được trống');

    const month = assertInt('month', body.month, 1, 12);
    const line = String(body.line || '').trim();
    if (!line) throw new Error('line không được trống');
    if (!canWriteLine(req, line)) throw new Error('Không có quyền với line này');

    const title = String(body.title || '').trim();
    if (!title) throw new Error('title không được trống');

    const metric = String(body.metric || '').trim();
    const unit = String(body.unit || '').trim();
    const target = body.target ?? '';
    const note = String(body.note || '').trim();

    const list = await readDb();
    const parent = list.find(x => String(x.id) === parentId);
    if (!parent) throw new Error('Không tìm thấy quarter target (parentId)');
    if (parent.level !== 'quarter') throw new Error('parentId phải trỏ tới target level=quarter');

    const year = Number(parent.year);
    const quarter = Number(parent.quarter);
    const area = parent.area;

    const now = new Date().toISOString();
    const user = req.session?.user;

    const t = {
      id: uuidv4(),
      level: 'month',
      year,
      quarter,
      month,
      isoYear: null,
      isoWeek: null,
      date: null,
      area,
      line,
      parentId,
      title,
      metric,
      target,
      unit,
      note,
      done: false,
      doneAt: null,
      doneBy: null,
      createdBy: user?.id ?? null,
      createdAt: now,
      updatedAt: now,
    };

    list.push(t);
    await writeDb(list);
    res.json({ ok: true, item: t });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};

// POST /api/plan/week
// body: { parentId, isoYear, isoWeek, title, metric, target, unit, note }
exports.addWeekTarget = async (req, res) => {
  try {
    const body = req.body || {};
    const parentId = String(body.parentId || '').trim();
    if (!parentId) throw new Error('parentId không được trống');

    const isoYear = assertInt('isoYear', body.isoYear, 2000, 2100);
    const isoWeek = assertInt('isoWeek', body.isoWeek, 1, 53);

    const title = String(body.title || '').trim();
    if (!title) throw new Error('title không được trống');

    const metric = String(body.metric || '').trim();
    const unit = String(body.unit || '').trim();
    const target = body.target ?? '';
    const note = String(body.note || '').trim();

    const list = await readDb();
    const parent = list.find(x => String(x.id) === parentId);
    if (!parent) throw new Error('Không tìm thấy month target (parentId)');
    if (parent.level !== 'month') throw new Error('parentId phải trỏ tới target level=month');

    if (!canWriteLine(req, parent.line)) throw new Error('Không có quyền với line này');

    const now = new Date().toISOString();
    const user = req.session?.user;

    const t = {
      id: uuidv4(),
      level: 'week',
      year: Number(parent.year),
      quarter: Number(parent.quarter),
      month: Number(parent.month),
      isoYear,
      isoWeek,
      date: null,
      area: parent.area,
      line: parent.line,
      parentId,
      title,
      metric,
      target,
      unit,
      note,
      done: false,
      doneAt: null,
      doneBy: null,
      createdBy: user?.id ?? null,
      createdAt: now,
      updatedAt: now,
    };

    list.push(t);
    await writeDb(list);
    res.json({ ok: true, item: t });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};

// POST /api/plan/day
// body: { parentId, date, title, metric, target, unit, note }
exports.addDayTarget = async (req, res) => {
  try {
    const body = req.body || {};
    const parentId = String(body.parentId || '').trim();
    if (!parentId) throw new Error('parentId không được trống');

    const date = isoDate(body.date);

    const title = String(body.title || '').trim();
    if (!title) throw new Error('title không được trống');

    const metric = String(body.metric || '').trim();
    const unit = String(body.unit || '').trim();
    const target = body.target ?? '';
    const note = String(body.note || '').trim();

    const list = await readDb();
    const parent = list.find(x => String(x.id) === parentId);
    if (!parent) throw new Error('Không tìm thấy week target (parentId)');
    if (parent.level !== 'week') throw new Error('parentId phải trỏ tới target level=week');

    if (!canWriteLine(req, parent.line)) throw new Error('Không có quyền với line này');

    const now = new Date().toISOString();
    const user = req.session?.user;

    const t = {
      id: uuidv4(),
      level: 'day',
      year: Number(parent.year),
      quarter: Number(parent.quarter),
      month: Number(parent.month),
      isoYear: Number(parent.isoYear),
      isoWeek: Number(parent.isoWeek),
      date,
      area: parent.area,
      line: parent.line,
      parentId,
      title,
      metric,
      target,
      unit,
      note,
      done: false,
      doneAt: null,
      doneBy: null,
      createdBy: user?.id ?? null,
      createdAt: now,
      updatedAt: now,
    };

    list.push(t);
    await writeDb(list);
    res.json({ ok: true, item: t });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};


// PATCH /api/plan/:id/done  (mark day target done/pending)
// body: { done: true|false }
exports.toggleDayDone = async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) throw new Error('id không hợp lệ');

    const body = req.body || {};
    const done = !!body.done;

    const list = await readDb();
    const idx = list.findIndex(x => String(x.id) === id);
    if (idx < 0) throw new Error('Không tìm thấy target');

    const cur = list[idx];
    if (cur.level !== 'day') throw new Error('Chỉ xác nhận cho target level=day');
    if (!canWriteLine(req, cur.line)) throw new Error('Không có quyền với line này');

    const now = new Date().toISOString();
    const user = req.session?.user;

    list[idx] = {
      ...cur,
      done,
      doneAt: done ? now : null,
      doneBy: done ? (user?.id ?? null) : null,
      updatedAt: now,
    };

    await writeDb(list);
    res.json({ ok: true, item: list[idx] });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};

// PATCH /api/plan/:id
exports.updateTarget = async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) throw new Error('id không hợp lệ');

    const list = await readDb();
    const idx = list.findIndex(x => String(x.id) === id);
    if (idx < 0) throw new Error('Không tìm thấy target');

    const cur = list[idx];
    if (!canWriteLine(req, cur.line)) throw new Error('Không có quyền với line này');

    const patch = pickEditable(req.body || {});
    list[idx] = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    await writeDb(list);
    res.json({ ok: true, item: list[idx] });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};

// DELETE /api/plan/:id (delete target + descendants)
exports.deleteTarget = async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) throw new Error('id không hợp lệ');

    const list = await readDb();
    const target = list.find(x => String(x.id) === id);
    if (!target) throw new Error('Không tìm thấy target');
    if (!canWriteLine(req, target.line)) throw new Error('Không có quyền với line này');

    const toRemove = descendants([id], list);
    const kept = list.filter(x => !toRemove.has(String(x.id)));
    await writeDb(kept);
    res.json({ ok: true, removedCount: toRemove.size });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Bad Request' });
  }
};
