const dayjs = require('dayjs');
const { normalizeLines } = require('../utils/lines');
const {
  readWeeklyTasks,
  writeWeeklyTasks,
} = require('../repositories/weeklyTaskRepo');

async function readWeekly() {
  return readWeeklyTasks();
}

async function writeWeekly(rows) {
  return writeWeeklyTasks(rows);
}

exports.getMyWeeklyTasks = async (req, res) => {
  try {
    const user = req.session.user;
    const weekStart = String(req.query.weekStart || '').trim();

    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
    if (!weekStart) return res.status(400).json({ error: 'Thiếu weekStart' });

    const all = await readWeekly();

    const tasks = all
      .filter(t => String(t.weekStart) === weekStart && String(t.assigneeId) === String(user.id))
      .filter(t => String(t.status || '').toUpperCase() !== 'CANCELLED')
      .map(t => {
        const arr = normalizeLines(t.line || '');
        const line = arr.length ? arr.join(',') : String(t.line || '');
        return { ...t, line };
      })
      .sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')));

    return res.json({ tasks });
  } catch (err) {
    console.error('[getMyWeeklyTasks] ERROR:', err);
    return res.status(500).json({ error: 'Không tải được nhiệm vụ tuần' });
  }
};

function parseWeeklyDue(raw) {
  if (!raw) return null;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw;

  const s = String(raw).trim();
  if (!s) return null;

  const direct = new Date(s);
  if (Number.isFinite(direct.getTime())) return direct;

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

exports.updateMyWeeklyTask = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const { id, status } = req.body || {};
    if (!id || !status) return res.status(400).json({ error: 'Thiếu id/status' });

    const all = await readWeekly();
    const idx = all.findIndex(t => String(t.id) === String(id));
    if (idx === -1) return res.status(404).json({ error: 'Không tìm thấy nhiệm vụ' });

    const task = all[idx];

    const canEdit =
      String(task.assigneeId) === String(user.id) ||
      user.role === 'admin';

    if (!canEdit) return res.status(403).json({ error: 'Không đủ quyền' });

    if (String(task.status || '').toUpperCase() === 'CANCELLED') {
      return res.status(400).json({ error: 'Nhiệm vụ đã bị hủy' });
    }

    const s = String(status).toUpperCase();
    if (!['OPEN', 'DONE', 'DONE_LATE'].includes(s)) {
      return res.status(400).json({ error: 'status không hợp lệ' });
    }

    task.status = s === 'OPEN' ? 'OPEN' : resolveWeeklyDoneStatus(task, s);
    task.updatedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');

    all[idx] = task;
    await writeWeekly(all);

    return res.json({ ok: true, task });
  } catch (err) {
    console.error('[updateMyWeeklyTask] ERROR:', err);
    return res.status(500).json({ error: 'Không cập nhật được nhiệm vụ tuần' });
  }
};