(() => {
  const ROOT = document.querySelector('.lm-app');
  if (!ROOT) return;

  // tránh bind nhiều lần nếu hot-reload / injected
  if (ROOT.dataset.bound === '1') return;
  ROOT.dataset.bound = '1';

  // init edit lock UI
  setTimeout(syncEditUI, 0);

  const state = {
    lines: [],
    machinesByLine: new Map(),
    activeLine: null,
    activeMachine: null,

    // 2 tầng trong Machine:
    // (A) Chi tiết máy (components/areas)
    activeComponent: null,
    components: [],

    // (B) Thông tin (11 mục) – đọc từ folder Details như hiện tại
    activeInfo: null,
    infos: [],
    infoDir: "",
    search: ''
  }

  // Public: khóa chỉnh sửa (ẩn Edit/Download khi chưa bật)
  let editUnlocked = sessionStorage.getItem('ems_public_edit') === '1'

  // ✅ Chỉ giám sát/admin mới được xoá task Todo
  let todoCanDelete = false
    ;

  function syncEditUI() {
    const btn = $('btnToggleEdit');
    if (!btn) return;
    btn.textContent = editUnlocked ? '✏️ Edit' : '🔒 View';
    btn.classList.toggle('lm-btn-secondary', true);
    btn.title = editUnlocked ? 'Đang bật chỉnh sửa (hiện Edit/Download)' : 'Đang ở chế độ xem (ẩn Edit/Download)';
  }
  ;

  const $ = (id) => document.getElementById(id);
  function clearHtml(id) {
    const el = $(id);
    if (el) el.innerHTML = '';
  }

  // ✅ safe helpers (tránh null.style crash)
  function setDisplay(id, value) {
    const el = $(id);
    if (el) el.style.display = value;
  }
  function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = value ?? '';
  }
  function sanitizeId(s) {
    return String(s || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  function uniqueName(name, existing) {
    if (!existing.has(name)) return name;
    const dot = name.lastIndexOf('.');
    const base = dot >= 0 ? name.slice(0, dot) : name;
    const ext = dot >= 0 ? name.slice(dot) : '';
    let i = 1;
    while (existing.has(`${base} (${i})${ext}`)) i++;
    return `${base} (${i})${ext}`;
  }


  // Keep floating panels alive across re-render (renderLinesRows clears DOM)
  function dockPanels() {
    const dock = $('lmDock');
    if (!dock) return;
    const ms = $('machineSection');
    const fp = $('filesPanel');
    if (ms && ms.parentElement !== dock) dock.appendChild(ms);
    if (fp && fp.parentElement !== dock) dock.appendChild(fp);
  }

  // Mount machine/details/files panel right under the selected Line (inline)
  function mountInline(lineId) {
    dockPanels();
    const host = document.getElementById(`inlineHost_${lineId}`);
    if (!host) return;

    // clear host (must happen AFTER dockPanels so panels are not lost)
    while (host.firstChild) host.removeChild(host.firstChild);

    const ms = $('machineSection');
    if (ms) host.appendChild(ms);
  }

  // Move files panel into the correct inline host INSIDE machine:
  // - componentPanelHost: when click "Chi tiết máy"
  // - infoPanelHost: when click "Thông tin (11 mục)"
  function dockFilesPanel() {
    const dock = $('lmDock');
    const fp = $('filesPanel');
    if (dock && fp && fp.parentElement !== dock) dock.appendChild(fp);
  }

  function mountFilesPanel(kind) {
    // ensure panel exists
    const fp = $('filesPanel');
    if (!fp) return;

    // Always dock first to avoid losing the panel when clearing hosts
    dockFilesPanel();

    const compHost = $('componentPanelHost');
    const infoHost = $('infoPanelHost');

    const host = kind === 'component' ? compHost : infoHost;
    const other = kind === 'component' ? infoHost : compHost;

    if (other) other.innerHTML = '';
    if (host) {
      host.innerHTML = '';
      host.appendChild(fp);
    }
    setDisplay('filesPanel', '');
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function actionIconBtn(act, icon, title, extraClass = '') {
    const cls = `lm-btn lm-icon-btn ${extraClass}`.trim();
    return `
    <button
      class="${escapeHtml(cls)}"
      data-act="${escapeHtml(act)}"
      title="${escapeHtml(title)}"
      aria-label="${escapeHtml(title)}"
      type="button"
    >
      <img src="${escapeHtml(icon)}" alt="${escapeHtml(title)}" />
    </button>
  `;
  }

  function actionIconLink(act, icon, title, href, extraClass = '') {
    const cls = `lm-btn lm-icon-btn ${extraClass}`.trim();
    return `
    <a
      class="${escapeHtml(cls)}"
      data-act="${escapeHtml(act)}"
      title="${escapeHtml(title)}"
      aria-label="${escapeHtml(title)}"
      href="${escapeHtml(href)}"
    >
      <img src="${escapeHtml(icon)}" alt="${escapeHtml(title)}" />
    </a>
  `;
  }

  // ===========================
  // ✅ TODO popup (per machine)
  // - Tự tìm file todo/checklist trong 11 mục Details
  // - Parse .xlsx/.csv/.json
  // - Vẽ donut 2 trạng thái: Done / Pending
  // ===========================
  const TODO_FILE_NAME_RE = /(todo|to-do|check\s*list|checklist|pending|todolist|task)/i;

  // cache for mini charts on tiles
  const todoMiniCache = new Map(); // key: `${lineId}::${machineId}` -> {done,pending,ts}
  const TODO_MINI_TTL_MS = 30 * 1000;

  function todoEls() {
    return {
      overlay: $('todoPopup'),
      close: $('todoPopupClose'),
      title: $('todoTitle'),
      kpis: $('todoKpis'),
      hint: $('todoHint'),
      tbody: $('todoTbody'),
      canvas: $('todoChart')
    };
  }

  const todoCtx = { lineId: null, machineId: null, machineName: '' };

  function initTodoPopupBindings() {
    const el = todoEls();
    if (!el.overlay) return;

    // close
    if (el.close) el.close.addEventListener('click', closeTodoPopup);
    el.overlay.addEventListener('click', (ev) => {
      if (ev.target === el.overlay) closeTodoPopup();
    });

    // add task
    const addBtn = $('todoAddBtn');
    const input = $('todoNewText');
    if (addBtn && input) {
      const doAdd = async () => {
        const text = String(input.value || '').trim();
        if (!text || !todoCtx.lineId || !todoCtx.machineId) return;
        input.value = '';
        await api(`/api/line-machine/lines/${encodeURIComponent(todoCtx.lineId)}/machines/${encodeURIComponent(todoCtx.machineId)}/todo/add`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text })
        });
        // reload list (keeps UI consistent)
        await loadTodoForMachine(todoCtx.lineId, todoCtx.machineId);
      };
      addBtn.addEventListener('click', doAdd);
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') doAdd();
      });
    }

    // import file
    const importBtn = $('todoImportBtn');
    const fileInput = $('todoFile');
    if (importBtn && fileInput) {
      importBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f || !todoCtx.lineId || !todoCtx.machineId) return;

        const fd = new FormData();
        fd.append('file', f);
        await api(`/api/line-machine/lines/${encodeURIComponent(todoCtx.lineId)}/machines/${encodeURIComponent(todoCtx.machineId)}/todo/import`, {
          method: 'POST',
          body: fd
        });
        fileInput.value = '';
        await loadTodoForMachine(todoCtx.lineId, todoCtx.machineId);
      });
    }
  }

  function openTodoPopup(lineId, machineId, machineName) {
    const el = todoEls();
    if (!el.overlay) return;

    todoCtx.lineId = lineId;
    todoCtx.machineId = machineId;
    todoCtx.machineName = machineName;

    el.title.textContent = `TODO LIST • ${machineName}`;
    el.hint.textContent = '';
    el.kpis.innerHTML = '';
    const delHead = document.getElementById('todoDeleteHead');
    if (delHead) {
      delHead.style.display = todoCanDelete ? '' : 'none';
    }
    el.tbody.innerHTML = `<tr><td colspan="4" class="todo-muted">Đang tải dữ liệu...</td></tr>`;
    el.overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    // load async (không block UI)
    loadTodoForMachine(lineId, machineId).catch((e) => {
      el.tbody.innerHTML = `<tr><td colspan="4" class="todo-muted">❌ Không đọc được TODO: ${escapeHtml(e.message)}</td></tr>`;
      el.hint.textContent = 'Gợi ý: hệ thống lưu TODO tại Machines/<machine>/todo.json. Nếu chưa có, hệ thống sẽ tự import lần đầu từ file .xlsx/.csv/.json trong Details (tên file chứa todo/checklist/pending).';
      drawTodoDonut(el.canvas, 0, 0);
      renderTodoKpis(0, 0);
    });
  }

  function closeTodoPopup() {
    const el = todoEls();
    if (!el.overlay) return;
    el.overlay.style.display = 'none';
    document.body.style.overflow = '';

    todoCtx.lineId = null;
    todoCtx.machineId = null;
    todoCtx.machineName = '';
  }

  async function loadTodoForMachine(lineId, machineId) {
    const el = todoEls();

    // new source of truth: server persisted todo.json (auto-imports from Details once)
    const r = await api(`/api/line-machine/lines/${encodeURIComponent(lineId)}/machines/${encodeURIComponent(machineId)}/todo`);
    const tasks = (r.tasks || []).map((t, i) => ({
      idx: i + 1,
      id: t.id,
      task: t.text,
      done: !!t.done,
    }));

    const done = Number(r.done || 0);
    const pending = Number(r.pending || 0);

    // show source
    if (r.source?.type === 'json') {
      el.hint.textContent = `Nguồn: ${r.source.relPath}`;
    } else if (r.source?.type === 'imported') {
      el.hint.textContent = `Nguồn: ${r.source.relPath} (đã import vào todo.json)`;
    } else {
      el.hint.textContent = '';
    }

    // render
    drawTodoDonut(el.canvas, done, pending);
    renderTodoKpis(done, pending);
    renderTodoTable(tasks, lineId, machineId);

    // update mini chart near button
    updateTodoMini(lineId, machineId, done, pending);
  }

  async function findTodoFileInDetails(lineId, machineId, details) {
    // ưu tiên: file name match + ext supported
    const exts = new Set(['.xlsx', '.csv', '.json']);
    for (const d of (details || [])) {
      const data = await api(
        `/api/line-machine/lines/${encodeURIComponent(lineId)}` +
        `/machines/${encodeURIComponent(machineId)}` +
        `/details/${encodeURIComponent(d.id)}/files?dir=`
      );
      const entries = data.entries || [];
      const files = entries.filter(e => e.type === 'file' && exts.has(String(e.ext || '').toLowerCase()));
      const hit = files.find(f => TODO_FILE_NAME_RE.test(String(f.name || '')));
      if (hit) return { ...hit, detailId: d.id, detailName: d.name || d.id };
    }
    // fallback: first supported file if only one
    for (const d of (details || [])) {
      const data = await api(
        `/api/line-machine/lines/${encodeURIComponent(lineId)}` +
        `/machines/${encodeURIComponent(machineId)}` +
        `/details/${encodeURIComponent(d.id)}/files?dir=`
      );
      const entries = data.entries || [];
      const hit = entries.find(e => e.type === 'file' && exts.has(String(e.ext || '').toLowerCase()));
      if (hit) return { ...hit, detailId: d.id, detailName: d.name || d.id };
    }
    return null;
  }

  async function readTodoTasks(fileEntry) {
    const ext = String(fileEntry.ext || '').toLowerCase();
    const url = `/api/line-machine/download?path=${encodeURIComponent(fileEntry.relPath)}`;

    if (ext === '.json') {
      const txt = await fetch(url).then(r => r.text());
      const j = JSON.parse(txt);
      const arr = Array.isArray(j) ? j : (Array.isArray(j?.tasks) ? j.tasks : []);
      return arr.map((x, idx) => normalizeTodoRow(x, idx));
    }

    if (ext === '.csv') {
      const txt = await fetch(url).then(r => r.text());
      const rows = csvToRows(txt);
      return rows.map((x, idx) => normalizeTodoRow(x, idx));
    }

    // default: .xlsx
    const buf = await fetch(url).then(r => r.arrayBuffer());
    const wb = XLSX.read(buf, { type: 'array' });
    const sheetName = wb.SheetNames[0];
    const sheet = wb.Sheets[sheetName];
    const json = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    return (json || []).map((x, idx) => normalizeTodoRow(x, idx));
  }

  function normalizeTodoRow(row, idx) {
    // row có thể là object từ XLSX/JSON, hoặc array từ CSV
    let obj = row;
    if (Array.isArray(row)) {
      // CSV: assume [task, status]
      obj = { Task: row[0], Status: row[1] };
    }

    const keys = Object.keys(obj || {});
    const taskKey = keys.find(k => /(task|công\s*việc|noi\s*dung|nội\s*dung|item|hạng\s*mục)/i.test(k)) || keys[0] || 'Task';
    const statusKey = keys.find(k => /(status|done|complete|hoàn\s*thành|tình\s*trạng|kết\s*quả)/i.test(k)) || keys[1] || 'Status';

    const task = String((obj && obj[taskKey]) ?? '').trim();
    const rawStatus = String((obj && obj[statusKey]) ?? '').trim();
    const done = isDoneValue(rawStatus);

    return {
      idx: idx + 1,
      task: task || `Task ${idx + 1}`,
      status: rawStatus || (done ? 'Done' : 'Pending'),
      done,
      raw: obj
    };
  }

  function isDoneValue(v) {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return false;
    if (['done', 'x', 'ok', 'yes', 'y', '1', 'true', 'hoàn thành', 'da hoan thanh', 'đã hoàn thành', 'đã xong', 'xong', 'complete', 'completed'].includes(s)) return true;
    if (/^(done|complete|completed|ok|x|yes|true)$/i.test(s)) return true;
    // ví dụ: "Done - 23/02" hoặc "✅ Done"
    if (/done|complete|completed|hoàn\s*thành|đã\s*xong|xong/i.test(s)) return true;
    return false;
  }

  function csvToRows(csv) {
    // CSV đơn giản: split theo dòng, split theo dấu phẩy; bỏ dòng trống
    const lines = String(csv || '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) return [];
    const out = [];
    for (const line of lines) {
      // handle quotes basic
      const cols = [];
      let cur = '', inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { inQ = !inQ; continue; }
        if (ch === ',' && !inQ) { cols.push(cur.trim()); cur = ''; continue; }
        cur += ch;
      }
      cols.push(cur.trim());
      out.push(cols);
    }
    // nếu có header, bỏ header khi nhìn giống header
    if (out.length && out[0].some(c => /(task|status|công\s*việc|tình\s*trạng)/i.test(c))) {
      out.shift();
    }
    return out;
  }

  function renderTodoTable(tasks, lineId, machineId) {
    const el = todoEls();
    if (!el.tbody) return;

    if (!tasks.length) {
      el.tbody.innerHTML = `<tr><td colspan="${todoCanDelete ? 5 : 4}" class="todo-muted">File TODO trống.</td></tr>`;
      return;
    }

    el.tbody.innerHTML = tasks.map(t => {
      const checked = t.done ? 'checked' : '';
      const pill = t.done
        ? '<span class="todo-pill done">Done</span>'
        : '<span class="todo-pill pending">Pending</span>';
      return `
        <tr>
          <td>${t.idx}</td>
          <td class="todo-col-check"><input type="checkbox" class="todo-check" data-id="${escapeHtml(t.id)}" ${checked} /></td>
          <td>${escapeHtml(t.task)}</td>
          <td class="todo-col-status">${pill}</td>
          ${todoCanDelete ? `<td class="todo-col-del"><button class="todo-del" data-id="${escapeHtml(t.id)}" title="Xoá">🗑️</button></td>` : ''}
        </tr>
      `;
    }).join('');

    // bind checkbox events
    el.tbody.querySelectorAll('.todo-check').forEach(cb => {
      cb.addEventListener('change', async (ev) => {
        const id = ev.target.dataset.id;
        const done = !!ev.target.checked;
        const r = await api(`/api/line-machine/lines/${encodeURIComponent(lineId)}/machines/${encodeURIComponent(machineId)}/todo/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, done })
        });
        const doneN = Number(r.done || 0);
        const pendingN = Number(r.pending || 0);
        drawTodoDonut(todoEls().canvas, doneN, pendingN);
        renderTodoKpis(doneN, pendingN);
        updateTodoMini(lineId, machineId, doneN, pendingN);

        // update pill
        const tr = ev.target.closest('tr');
        if (tr) {
          const pillCell = tr.querySelector('td.todo-col-status');
          if (pillCell) pillCell.innerHTML = done ? '<span class="todo-pill done">Done</span>' : '<span class="todo-pill pending">Pending</span>';
        }
      });
    });
    // bind delete events (supervisor/admin only)
    if (todoCanDelete) {
      el.tbody.querySelectorAll('.todo-del').forEach(btn => {
        btn.addEventListener('click', async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();

          const id = ev.currentTarget.dataset.id;
          if (!id) return;

          if (!confirm('Xoá công việc này?')) return;

          try {
            const r = await api(`/api/line-machine/lines/${encodeURIComponent(lineId)}/machines/${encodeURIComponent(machineId)}/todo/delete`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id })
            });

            // API trả về tasks + done/pending -> render lại UI
            const tasks = (r.tasks || []).map((t, i) => ({
              ...t,
              idx: i + 1,
              task: t.task || t.text || ''
            }));

            const doneN = Number(r.done || 0);
            const pendingN = Number(r.pending || 0);

            drawTodoDonut(todoEls().canvas, doneN, pendingN);
            renderTodoKpis(doneN, pendingN);
            updateTodoMini(lineId, machineId, doneN, pendingN);

            renderTodoTable(tasks, lineId, machineId);
          } catch (e) {
            alert(e?.message || String(e));
          }
        });
      });
    }
  }

  // ===== Mini donut on each machine tile =====
  function miniKey(lineId, machineId) {
    return `${lineId}::${machineId}`;
  }

  function renderMiniDonutSvg(done, pending) {
    const total = Math.max(0, done + pending);
    const pct = total ? (done / total) : 0;
    // circle math
    const r = 18;
    const c = 2 * Math.PI * r;
    const dash = (pct * c).toFixed(2);
    const gap = (c - pct * c).toFixed(2);
    return `
      <svg class="todo-mini-svg" viewBox="0 0 48 48" aria-label="todo chart">
        <circle class="todo-mini-bg" cx="24" cy="24" r="${r}" />
        <circle class="todo-mini-fg" cx="24" cy="24" r="${r}" style="stroke-dasharray:${dash} ${gap};" />
        <text class="todo-mini-txt" x="24" y="27" text-anchor="middle">${total ? Math.round(pct * 100) : 0}%</text>
      </svg>
    `;
  }

  async function ensureTodoMiniLoaded(lineId, machineId, hostEl) {
    const key = miniKey(lineId, machineId);
    const cur = todoMiniCache.get(key);
    const now = Date.now();
    if (cur && (now - cur.ts) < TODO_MINI_TTL_MS) {
      hostEl.innerHTML = renderMiniDonutSvg(cur.done, cur.pending);
      return;
    }
    hostEl.innerHTML = renderMiniDonutSvg(0, 0);
    try {
      const r = await api(`/api/line-machine/lines/${encodeURIComponent(lineId)}/machines/${encodeURIComponent(machineId)}/todo`);
      const done = Number(r.done || 0);
      const pending = Number(r.pending || 0);
      todoMiniCache.set(key, { done, pending, ts: now });
      hostEl.innerHTML = renderMiniDonutSvg(done, pending);
    } catch (_) {
      // keep default
    }
  }

  function updateTodoMini(lineId, machineId, done, pending) {
    const key = miniKey(lineId, machineId);
    todoMiniCache.set(key, { done, pending, ts: Date.now() });
    const el = document.querySelector(`.todo-mini[data-line="${CSS.escape(lineId)}"][data-machine="${CSS.escape(machineId)}"]`);
    if (el) el.innerHTML = renderMiniDonutSvg(done, pending);
  }

  function renderTodoKpis(done, pending) {
    const el = todoEls();
    if (!el.kpis) return;
    const total = done + pending;
    const pct = total ? Math.round((done / total) * 100) : 0;
    el.kpis.innerHTML = `
      <div class="todo-kpi"><b>Total:</b> ${total}</div>
      <div class="todo-kpi"><b>Done:</b> ${done}</div>
      <div class="todo-kpi"><b>Pending:</b> ${pending}</div>
      <div class="todo-kpi"><b>Done%:</b> ${pct}%</div>
    `;
  }

  function drawTodoDonut(canvas, done, pending) {
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const total = done + pending;
    const centerX = w / 2, centerY = h / 2;
    const rOuter = Math.min(w, h) / 2 - 10;
    const rInner = rOuter * 0.62;

    // base ring
    ctx.beginPath();
    ctx.arc(centerX, centerY, rOuter, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();

    if (total > 0) {
      const start = -Math.PI / 2;
      const doneAng = (done / total) * Math.PI * 2;

      // Done slice (green)
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, rOuter, start, start + doneAng);
      ctx.closePath();
      ctx.fillStyle = '#22c55e';
      ctx.fill();

      // Pending slice (amber)
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, rOuter, start + doneAng, start + Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
    }

    // cut inner
    ctx.beginPath();
    ctx.arc(centerX, centerY, rInner, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    // center label
    const pct = total ? Math.round((done / total) * 100) : 0;
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 26px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${pct}%`, centerX, centerY - 6);
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.fillStyle = '#64748b';
    ctx.fillText('Done', centerX, centerY + 18);
  }

  async function api(url, options) {
    const res = await fetch(url, options || {});
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }
  // ---------------------------
  // Access control (MainScreen): only show user's lines
  // - Admin: show all
  // - Supervisor/Employee: show only their allowed lines from session (/api/me)
  // Support users.xlsx lines formats: "01", "1", "Line_01", "Line_1", "15,16", "15.16"
  // ---------------------------
  function parseLines(value) {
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

  function normalizeLineId(token) {
    const t = String(token || '').trim();
    if (!t) return '';

    // already looks like Line_XX
    if (/^line[_-]?\d+/i.test(t)) {
      const m = t.match(/\d+/);
      const n = m ? Number(m[0]) : NaN;
      if (!Number.isFinite(n)) return t;
      return `Line_${String(n).padStart(2, '0')}`;
    }

    // numeric token: 1, 01, 15...
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      if (!Number.isFinite(n)) return '';
      return `Line_${String(n).padStart(2, '0')}`;
    }

    // fallback: keep as-is
    return t;
  }

  async function getCurrentUser() {
    const r = await fetch('/api/me');
    const j = await r.json().catch(() => ({ user: null }));
    return j.user || null;
  }

  function applyLineAccessControl(allLines, user) {
    const role = String(user?.role || '').trim().toLowerCase();
    if (!user) return allLines;
    if (role === 'admin') return allLines;

    const tokens = parseLines(user.lines);

    // canonicalize: lowercase + remove spaces
    const canon = (s) => String(s || '')
      .toLowerCase()
      .replace(/\s+/g, '')
      .trim();

    const allowed = new Set();

    for (const t of tokens) {
      const ct = canon(t);
      if (!ct) continue;

      allowed.add(ct);

      // lấy số line đầu tiên trong token (vd: "3(2x3)" -> 3)
      const m = ct.match(/\d+/);
      if (!m) continue;

      const n = Number(m[0]);
      if (!Number.isFinite(n)) continue;

      const pad = String(n).padStart(2, '0');

      // phần suffix sau số (vd: "(2x3)" hoặc "-a"...)
      const suffix = ct.replace(/^\d+/, ''); // "3(2x3)" -> "(2x3)"

      // add variants without suffix
      allowed.add(`line_${pad}`);     // line_03
      allowed.add(`line_${n}`);       // line_3
      allowed.add(`line${pad}`);      // line03
      allowed.add(`line${n}`);        // line3

      // ✅ add variants with suffix (để match id như Line_03(2x3))
      if (suffix) {
        allowed.add(`line_${pad}${suffix}`);  // line_03(2x3)
        allowed.add(`line_${n}${suffix}`);    // line_3(2x3)
        allowed.add(`line${pad}${suffix}`);   // line03(2x3)
        allowed.add(`line${n}${suffix}`);     // line3(2x3)
      }
    }

    return (allLines || []).filter(l => {
      const idKey = canon(l.id);             // line_03(2x3)
      const nameKey = canon(l.name);         // line03(2x3)
      return allowed.has(idKey) || allowed.has(nameKey);
    });
  }
  function setBreadcrumb() {
    const parts = ['Home'];
    if (state.activeLine) parts.push(state.activeLine);
    if (state.activeMachine) parts.push(state.activeMachine);
    if (state.activeComponent) parts.push(`Chi tiết: ${state.activeComponent}`);
    if (state.activeInfo) parts.push(`Thông tin: ${state.activeInfo}`);
    const bc = $('breadcrumb');
    if (bc) bc.textContent = parts.join(' / ');
  }

  // ---------------------------
  // RENDER: Lines as horizontal rows of machines
  // ---------------------------
  function renderLinesRows() {
    const box = $('linesRows');
    if (!box) return;

    const q = state.search.trim().toLowerCase();
    dockPanels();
    box.innerHTML = '';
    const hasFocus = !!(state.activeLine && state.activeMachine);
    // global flag for CSS overlay/dim
    ROOT.classList.toggle('lm-has-focus', hasFocus);

    if (!state.lines.length) {
      box.innerHTML = `<div class="lm-muted">Chưa có dữ liệu line. Hãy tạo thư mục <b>data/Line_Machine</b>.</div>`;
      return;
    }

    for (const line of state.lines) {
      const machines = state.machinesByLine.get(line.id) || [];

      // filter line/machines by search
      let lineMatch = false;
      if (q) {
        const hayLine = `${line.id} ${line.name || ''} ${line.description || ''}`.toLowerCase();
        lineMatch = hayLine.includes(q);
      }

      const filteredMachines = !q
        ? machines
        : machines.filter(m => {
          const hay = `${m.id} ${m.name || ''} ${m.type || ''} ${m.location || ''}`.toLowerCase();
          return hay.includes(q) || lineMatch;
        });

      if (q && !lineMatch && filteredMachines.length === 0) continue;

      const sec = document.createElement('section');
      sec.className = 'lm-line';
      sec.dataset.lineId = line.id;

      // ✅ Focus line overlay when a machine is opened
      if (hasFocus) {
        sec.classList.add(state.activeLine === line.id ? 'lm-line-focus' : 'lm-line-dim');
      }

      const head = document.createElement('div');
      head.className = 'lm-line-head';
      head.innerHTML = `
        <div>
          <div class="lm-line-name">${escapeHtml(line.name || line.id)}</div>
          <div class="lm-line-sub">${escapeHtml(line.id)} • ${filteredMachines.length}/${machines.length} machines</div>
        </div>
        <div class="lm-line-sub">${escapeHtml(line.description || '')}</div>
      `;

      const row = document.createElement('div');
      row.className = 'lm-row-scroll';

      if (!filteredMachines.length) {
        row.innerHTML = `<div class="lm-muted">Không có machine phù hợp.</div>`;
      } else {
        for (const m of filteredMachines) {
          const tile = document.createElement('div');
          tile.className = 'lm-tile' + (state.activeLine === line.id && state.activeMachine === m.id ? ' active' : '');
          tile.innerHTML = `
            <div class="t">
              <span>${escapeHtml(m.name || m.id)}</span>
              <span class="tag">MACHINE</span>
            </div>
            <div class="s">
              <button class="lm-btn lm-btn-mini lm-btn-todo" data-line="${escapeHtml(line.id)}" data-machine="${escapeHtml(m.id)}">📋 Todo</button>
              <span class="todo-mini" data-line="${escapeHtml(line.id)}" data-machine="${escapeHtml(m.id)}" title="Tỉ lệ Done"></span>
            </div>
          `;
          // click tile -> vẫn cho mở chi tiết máy như cũ
          tile.addEventListener('click', () => openMachine(line.id, m.id));

          // click Todo button -> popup todo list (stop bubbling)
          const todoBtn = tile.querySelector('.lm-btn-todo');
          if (todoBtn) {
            todoBtn.addEventListener('click', (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              openTodoPopup(line.id, m.id, m.name || m.id);
            });
          }

          // load mini chart next to Todo button
          const mini = tile.querySelector('.todo-mini');
          if (mini) ensureTodoMiniLoaded(line.id, m.id, mini);
          row.appendChild(tile);
        }
      }

      sec.appendChild(head);
      sec.appendChild(row);

      // inline area: machine panels will appear right under this line
      const inline = document.createElement('div');
      inline.className = 'lm-inline-host';
      inline.id = `inlineHost_${line.id}`;
      sec.appendChild(inline);

      box.appendChild(sec);
    }

    // re-mount selected machine panel under its line after re-render
    if (state.activeLine && state.activeMachine) mountInline(state.activeLine);

    if (!box.children.length) {
      box.innerHTML = `<div class="lm-muted">Không có dữ liệu phù hợp với từ khóa.</div>`;
    }
  }

  // ---------------------------
  // Machine panel
  // ---------------------------
  function renderMachineSection() {
    const sec = $('machineSection');
    if (!sec) return;

    if (!state.activeLine || !state.activeMachine) {
      setDisplay('machineSection', 'none');
      return;
    }
    setDisplay('machineSection', '');

    const line = state.lines.find(x => x.id === state.activeLine);
    const machines = state.machinesByLine.get(state.activeLine) || [];
    const machine = machines.find(x => x.id === state.activeMachine);

    setText('machineTitle', machine?.name ? `${machine.name}` : `${state.activeMachine}`);
    setText('machineSub', `${line?.name || state.activeLine} / ${state.activeMachine}`);

    renderComponentsRow(machine);
    renderInfoRow();
  }

  // (A) Chi tiết máy
  function renderComponentsRow(machineMeta) {
    const row = $('machineDetailsRow');
    if (!row) return;

    const q = state.search.trim().toLowerCase();
    row.innerHTML = '';

    const comps = Array.isArray(state.components) ? state.components : [];
    const filtered = !q
      ? comps
      : comps.filter(c => (`${c.id} ${c.name || ''}`.toLowerCase().includes(q)));

    if (!filtered.length) {
      return;
    }

    for (const c of filtered) {
      const tile = document.createElement('div');
      const isActive = state.activeComponent === c.id;
      tile.className = 'lm-tile lm-detail-folder' + (isActive ? ' active' : '');
      tile.innerHTML = `
        <div class="t">
          <span>${escapeHtml(c.name || c.id)}</span>
          <span class="tag">DETAIL</span>
        </div>
        <div class="s">
          <div><b>ID:</b> ${escapeHtml(c.id)}</div>
        </div>
      `;
      tile.addEventListener('click', () => openComponent(c.id));
      row.appendChild(tile);
    }
  }


  async function addComponent() {
    if (!state.activeLine || !state.activeMachine) return;

    const name = prompt('Nhập tên Chi tiết máy mới (ví dụ: Băng tải):');
    if (!name) return;

    const rawId = prompt('Nhập ID (tuỳ chọn, ví dụ C04). Bỏ trống để hệ thống tự tạo:') || '';
    const id = sanitizeId(rawId);

    try {
      const data = await api(`/api/line-machine/lines/${encodeURIComponent(state.activeLine)}/machines/${encodeURIComponent(state.activeMachine)}/components`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id || undefined, name })
      });

      // refresh machines cache for active line (to get updated components)
      const r = await api(`/api/line-machine/lines/${encodeURIComponent(state.activeLine)}/machines`);
      state.machinesByLine.set(state.activeLine, r.machines || []);

      // reopen current machine to refresh UI
      await openMachine(state.activeLine, state.activeMachine);
      alert(`Đã thêm chi tiết: ${data.component?.id || ''} - ${data.component?.name || name}`);
    } catch (e) {
      alert(`Thêm chi tiết thất bại: ${e.message}`);
    }
  }

  async function openComponent(componentId) {
    state.activeComponent = componentId;
    state.activeInfo = null;
    setBreadcrumb();
    renderMachineSection();

    // Mock: nếu backend chưa có components/files thì chỉ show placeholder
    setText('filesTitle', `Files - Chi tiết máy: ${componentId}`);
    setText('filesSub', `${state.activeLine} / ${state.activeMachine} / COMPONENTS / ${componentId}`);

    // show panel right under 'CHI TIẾT MÁY'
    mountFilesPanel('component');
    const list = $('fileList');
    if (list) {
      list.innerHTML = `
        <div class="lm-muted">
          (Mockup) Bạn có thể lưu file theo cây thư mục:<br>
          <code>.../Machines/${escapeHtml(state.activeMachine)}/Components/${escapeHtml(componentId)}/</code><br>
          Nếu bạn muốn click vào đây hiện file thật, mình sẽ thêm API <b>/components</b> ở backend.
        </div>`;
    }
    setDisplay('previewBox', 'none');

    dockFilesPanel();
    clearHtml('componentPanelHost');
    clearHtml('infoPanelHost');

    updateUploadUI();
  }

  // (B) Thông tin 11 mục (đọc từ folder Details như hiện tại)
  function renderInfoRow() {
    const box = $('infoTabs');
    if (!box) return;

    const q = state.search.trim().toLowerCase();
    box.innerHTML = '';

    const infos = Array.isArray(state.infos) ? state.infos : [];
    const filtered = !q
      ? infos
      : infos.filter(d => (`${d.id} ${d.name || ''} ${d.description || ''}`.toLowerCase().includes(q)));

    if (!filtered.length) {
      box.innerHTML = `<div class="lm-muted">Không có mục “Thông tin (11 mục)” phù hợp.</div>`;
      return;
    }

    for (const d of filtered) {
      const isActive = state.activeInfo === d.id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lm-tab' + (isActive ? ' active' : '');
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.title = d.name || d.id;

      btn.innerHTML = `
        <span class="lm-tab-text">${escapeHtml(d.name || d.id)}</span>
        ${d.fileCount != null ? `<span class="lm-tab-badge">${escapeHtml(d.fileCount)}</span>` : ''}
      `;

      btn.addEventListener('click', () => openInfo(d.id));
      box.appendChild(btn);
    }
  }

  // ---------------------------
  // Files panel + Excel preview
  // ---------------------------

  function updateUploadUI() {
    const btn = $('btnUploadFile');
    const inp = $('fileUpload');
    if (!btn || !inp) return;

    // Only allow upload when an INFO item is selected
    if (state.activeLine && state.activeMachine && state.activeInfo) {
      btn.style.display = '';
      btn.onclick = () => inp.click();
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        try {
          btn.disabled = true;
          btn.textContent = 'Đang tải...';
          const fd = new FormData();
          fd.append('dir', state.infoDir || "");
          fd.append('file', f);

          await api(`/api/line-machine/lines/${encodeURIComponent(state.activeLine)}/machines/${encodeURIComponent(state.activeMachine)}/details/${encodeURIComponent(state.activeInfo)}/upload`, {
            method: 'POST',
            body: fd
          });

          // reload file list
          await openInfo(state.activeInfo);
        } catch (e) {
          alert(`Upload thất bại: ${e.message}`);
        } finally {
          btn.disabled = false;
          btn.textContent = 'Tải file lên';
        }
      };
    } else {
      btn.style.display = 'none';
      btn.onclick = null;
      inp.onchange = null;
    }
  }

  async function deleteFileEntry(it) {
    if (!editUnlocked) return;
    if (!state.activeLine || !state.activeMachine || !state.activeInfo) return;
    if (!it || it.type !== 'file') return;

    const ok = window.confirm(`Bạn có chắc muốn xoá file "${it.name}" không?`);
    if (!ok) return;

    try {
      await api(
        `/api/line-machine/lines/${encodeURIComponent(state.activeLine)}` +
        `/machines/${encodeURIComponent(state.activeMachine)}` +
        `/details/${encodeURIComponent(state.activeInfo)}/delete-file`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ relPath: it.relPath })
        }
      );

      setDisplay('previewBox', 'none');
      await openInfo(state.activeInfo, state.infoDir || "");
    } catch (e) {
      alert(`Xoá file thất bại: ${e.message}`);
    }
  }

  function showEntries(entries, currentDir) {
    // cache để refresh UI khi toggle Edit/View
    state._lastEntries = entries || [];
    state._lastDir = currentDir || "";
    setDisplay('filesPanel', '');
    const list = $('fileList');
    if (list) list.innerHTML = '';
    setDisplay('previewBox', 'none');

    // Back folder button
    if (currentDir) {
      const up = document.createElement("div");
      up.className = "lm-file";
      up.innerHTML = `
      <div class="lm-folder-row">
        <div>
          <div class="name">.. (Quay lại)</div>
          <div class="ext">Folder</div>
        </div>
        <div class="actions">
          ${actionIconBtn('open', '/public/icons/open-folder.png', 'Open')}
        </div>
      </div>
    `;
      up.querySelector('[data-act="open"]').addEventListener('click', () => {
        const parts = currentDir.split('/').filter(Boolean);
        parts.pop();
        openInfo(state.activeInfo, parts.join('/'));
      });
      list.appendChild(up);
    }

    if (!entries || !entries.length) {
      if (list) list.innerHTML += `<div class="lm-muted">Không có file/thư mục trong mục này.</div>`;
      return;
    }

    for (const it of entries) {
      const row = document.createElement('div');
      row.className = 'lm-file';

      if (it.type === "dir") {
        row.innerHTML = `
    <div class="lm-folder-row">
      <div>
        <div class="name">${escapeHtml(it.name)}</div>
        <div class="ext">Folder</div>
      </div>
      <div class="actions">
          ${actionIconBtn('open', '/public/icons/open-folder.png', 'Open')}
      </div>
    </div>
  `;

        row.querySelector('[data-act="open"]').addEventListener('click', () => openInfo(state.activeInfo, it.dir));
        list.appendChild(row);
        continue;
      }
      // file
      const isXlsx = String(it.ext || '').toLowerCase() === '.xlsx';

      row.innerHTML = `
        <div>
          <div class="name">${escapeHtml(it.name)}</div>
          <div class="ext">${escapeHtml(it.ext || '')}</div>
        </div>
        <div class="actions">
          ${(isXlsx && editUnlocked)
          ? actionIconBtn('edit', '/public/icons/edit.png', 'Edit file')
          : ``}

          ${actionIconBtn('preview', '/public/icons/review.png', 'Preview file')}

          ${editUnlocked
          ? actionIconLink(
            'download',
            '/public/icons/downloads.png',
            'Download file',
            `/api/line-machine/download?path=${encodeURIComponent(it.relPath)}`
          )
          : `<button class="lm-btn lm-icon-btn lm-btn-disabled" disabled title="Bật chỉnh sửa để tải" type="button">
                <img src="/public/icons/downloads.png" alt="Download disabled" />
              </button>`}

          ${editUnlocked
          ? actionIconBtn('delete', '/public/icons/delete.png', 'Delete file')
          : ``}
        </div>
      `;

      const editBtn = row.querySelector('[data-act="edit"]');
      if (editBtn) editBtn.addEventListener('click', () => openExcelEditor(it));

      row.querySelector('[data-act="preview"]').addEventListener('click', () => previewFile(it));

      const delBtn = row.querySelector('[data-act="delete"]');
      if (delBtn) delBtn.addEventListener('click', () => deleteFileEntry(it));

      list.appendChild(row);

    }
  }

  function previewFile(it) {
    setDisplay('previewBox', '');
    setText('previewTitle', `Preview: ${it.name}`);

    const box = $('previewContainer');
    if (!box) return;

    const ext = (it.ext || "").toLowerCase();
    const previewUrl = `/api/line-machine/preview?path=${encodeURIComponent(it.relPath)}`;

    // Images
    if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
      box.innerHTML = `<img class="lm-preview-img" src="${previewUrl}" alt="${escapeHtml(it.name)}" />`;
      return;
    }

    // PDF + Office (Office will be converted to PDF by backend)
    if ([".pdf", ".xlsx", ".xls", ".docx", ".doc", ".pptx", ".ppt"].includes(ext)) {
      // kiểm tra trước để tránh iframe show JSON lỗi
      box.innerHTML = `<div style="padding:12px" class="lm-muted">Loading preview...</div>`;

      fetch(previewUrl, { method: "HEAD" })
        .then((r) => {
          const ct = (r.headers.get("content-type") || "").toLowerCase();
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          if (ct.includes("application/json") || ct.includes("text/plain")) throw new Error("Unsupported preview");
          box.innerHTML = `<iframe class="lm-preview-iframe" src="${previewUrl}" loading="lazy"></iframe>`;
        })
        .catch(async () => {
          // fallback nếu server không support HEAD
          try {
            const r = await fetch(previewUrl, { method: "GET" });
            const ct = (r.headers.get("content-type") || "").toLowerCase();
            if (!r.ok) throw new Error(await r.text());
            if (ct.includes("application/json") || ct.includes("text/plain")) throw new Error(await r.text());
            box.innerHTML = `<iframe class="lm-preview-iframe" src="${previewUrl}" loading="lazy"></iframe>`;
          } catch (e) {
            box.innerHTML = `
        <div style="padding:12px">
          <div style="font-weight:800;color:#dc2626;margin-bottom:6px;">Không preview được file này</div>
          <div class="lm-muted" style="white-space:pre-wrap">${escapeHtml(String(e.message || e))}</div>
          <div style="margin-top:10px" class="lm-muted">
            Gợi ý: đổi <b>.doc/.xls</b> sang <b>.docx/.xlsx</b>.
          </div>
        </div>
      `;
          }
        });
      return;
    }
    // fallback
    box.innerHTML = `
      <div style="padding:12px">
        <div class="lm-muted">Không hỗ trợ preview loại file này. Bạn có thể tải về để xem.</div>
      </div>
    `;
  }
  // ============================
  // XLSX Editor (inline)
  // ============================
  function ensureExcelModal() {
    let modal = document.getElementById('lmExcelModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'lmExcelModal';
    modal.className = 'lm-modal';
    modal.innerHTML = `
    <div class="lm-modal-backdrop" data-act="close"></div>
    <div class="lm-modal-card">
      <div class="lm-modal-head">
        <div>
          <div class="lm-modal-title" id="lmExcelTitle">Excel Editor</div>
          <div class="lm-modal-sub" id="lmExcelSub"></div>
        </div>
        <div class="lm-modal-actions">
          <select id="lmExcelSheet" class="lm-btn" style="max-width:260px">
            <option value="0">Sheet 1</option>
          </select>
          <button class="lm-btn" id="lmExcelSave">Save</button>
          <button class="lm-btn" id="lmExcelClose" data-act="close">Close</button>
        </div>
      </div>
      <div class="lm-modal-body">
        <div class="lm-muted" id="lmExcelHint" style="margin-bottom:8px;">
          Tip: click ô để sửa. Khi Save sẽ ghi lại vào file .xlsx.
        </div>
        <div class="lm-excel-wrap" id="lmExcelWrap"></div>
      </div>
    </div>
  `;
    document.body.appendChild(modal);

    // close handlers
    modal.querySelectorAll('[data-act="close"]').forEach(el => {
      el.addEventListener('click', () => { modal.style.display = 'none'; });
    });
    return modal;
  }

  function _colName(n) {
    // 1->A, 2->B...
    let s = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function _parsePreviewTableToGrid(htmlText, sheetIndex = 0) {
    // backend /preview trả HTML multi-sheet (tabs + sections)
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');

    // sheet list từ các tab (nếu backend có render)
    const sheets = Array.from(doc.querySelectorAll('.tab')).map(b => ({
      i: Number(b.getAttribute('data-i') || 0),
      name: (b.textContent || '').trim() || `Sheet ${Number(b.getAttribute('data-i') || 0) + 1}`
    }));

    // chọn section theo sheetIndex
    const sec =
      doc.querySelector(`section.sheet[data-i="${Number(sheetIndex)}"]`)
      || doc.querySelector('section.sheet')
      || doc;

    // ưu tiên table excel thật trong section sheet
    const table = sec.querySelector('table.xl') || sec.querySelector('table');
    if (!table) {
      return {
        sheets,
        grid: [[{ t: '(Sheet này không có table để edit)', skip: true }]],
        rows: 1,
        cols: 1
      };
    }

    const trs = Array.from(table.querySelectorAll('tr'));

    // grid lưu object: { t: text, skip: boolean }  skip=true => ô bị phủ bởi merge, không edit/không save
    const grid = [];
    const span = new Map(); // key "r,c" -> marker (ô đang bị phủ)

    const key = (r, c) => `${r},${c}`;
    let maxCols = 0;

    for (let r = 0; r < trs.length; r++) {
      const tr = trs[r];
      if (!grid[r]) grid[r] = [];

      let c = 0;

      const nextFreeCol = () => {
        while (span.get(key(r, c)) > 0) {
          grid[r][c] = { t: '', skip: true };
          c++;
        }
      };

      const cells = Array.from(tr.querySelectorAll('td,th'));

      for (const cell of cells) {
        nextFreeCol();

        const rs = Math.max(1, Number(cell.getAttribute('rowspan') || 1));
        const cs = Math.max(1, Number(cell.getAttribute('colspan') || 1));
        const text = (cell.textContent ?? '').replace(/\u00a0/g, '');

        grid[r][c] = { t: text, skip: false };

        // mark covered cells by merge
        for (let rr = 0; rr < rs; rr++) {
          for (let cc = 0; cc < cs; cc++) {
            if (rr === 0 && cc === 0) continue;
            const r2 = r + rr;
            const c2 = c + cc;
            if (!grid[r2]) grid[r2] = [];
            grid[r2][c2] = { t: '', skip: true };
          }
        }

        // mark rowspan coverage
        if (rs > 1) {
          for (let cc = 0; cc < cs; cc++) {
            span.set(key(r, c + cc), 0);
            for (let rr = 1; rr < rs; rr++) {
              span.set(key(r + rr, c + cc), 1);
            }
          }
        }

        c += cs;
        maxCols = Math.max(maxCols, c);
      }

      while (span.get(key(r, c)) > 0) {
        grid[r][c] = { t: '', skip: true };
        c++;
        maxCols = Math.max(maxCols, c);
      }
    }

    // normalize
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < maxCols; c++) {
        if (!grid[r][c]) grid[r][c] = { t: '', skip: false };
      }
    }

    return { sheets, grid, rows: grid.length, cols: maxCols };
  }

  function _renderEditableGrid(grid) {
    const table = document.createElement('table');
    table.className = 'lm-excel';

    // header A,B,C...
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    const corner = document.createElement('th');
    corner.textContent = '';
    hr.appendChild(corner);

    const cols = grid[0]?.length || 1;
    for (let c = 1; c <= cols; c++) {
      const th = document.createElement('th');
      th.textContent = _colName(c);
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');

    for (let r = 0; r < grid.length; r++) {
      const tr = document.createElement('tr');

      const rowHead = document.createElement('th');
      rowHead.textContent = String(r + 1);
      tr.appendChild(rowHead);

      for (let c = 0; c < cols; c++) {
        const cell = grid[r][c];
        const td = document.createElement('td');

        const text = (cell && typeof cell === 'object') ? (cell.t ?? '') : (cell ?? '');
        const skip = (cell && typeof cell === 'object') ? !!cell.skip : false;

        td.textContent = text;
        td.dataset.r = String(r + 1);      // excel row 1-based
        td.dataset.c = String(c + 1);      // excel col 1-based
        td.dataset.orig = td.textContent;  // for diff

        if (skip) {
          td.dataset.skip = '1';
          td.contentEditable = 'false';
          td.classList.add('lm-excel-skip');
        } else {
          td.contentEditable = 'true';
          td.spellcheck = false;
        }

        tr.appendChild(td);
      }

      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    return table;
  }

  async function openExcelEditor(it) {
    // only xlsx
    const ext = String(it.ext || '').toLowerCase();
    if (ext !== '.xlsx') {
      alert('Chỉ hỗ trợ Edit cho file .xlsx');
      return;
    }

    const modal = ensureExcelModal();
    modal.style.display = 'block';

    const title = document.getElementById('lmExcelTitle');
    const sub = document.getElementById('lmExcelSub');
    const wrap = document.getElementById('lmExcelWrap');
    const btnSave = document.getElementById('lmExcelSave');
    const selSheet = document.getElementById('lmExcelSheet');

    if (title) title.textContent = `Edit: ${it.name}`;
    if (sub) sub.textContent = it.relPath || '';

    // load preview html then convert to editable grid
    const previewUrl = `/api/line-machine/preview?path=${encodeURIComponent(it.relPath)}`;
    wrap.innerHTML = `<div class="lm-muted" style="padding:12px">Loading...</div>`;

    let htmlText = '';
    try {
      const r = await fetch(previewUrl, { method: 'GET' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      htmlText = await r.text();
    } catch (e) {
      wrap.innerHTML = `<div class="lm-muted" style="padding:12px;color:#dc2626">Không load được preview: ${escapeHtml(e.message)}</div>`;
      return;
    }

    let currentSheetIndex = 0;
    let currentSheetName = '';

    const renderSheet = (idx) => {
      const parsed = _parsePreviewTableToGrid(htmlText, idx);
      const sheets = parsed.sheets || [];
      currentSheetIndex = Number(idx) || 0;
      currentSheetName = (sheets.find(s => s.i === currentSheetIndex)?.name) || (sheets[0]?.name) || '';

      wrap.innerHTML = '';
      const table = _renderEditableGrid(parsed.grid);
      wrap.appendChild(table);
    };

    // parse default to get sheet list
    const parsed0 = _parsePreviewTableToGrid(htmlText, 0);
    const sheets0 = parsed0.sheets || [];

    if (selSheet) {
      selSheet.innerHTML = sheets0.length
        ? sheets0.map(s => `<option value="${s.i}">${escapeHtml(s.name)}</option>`).join('')
        : `<option value="0">Sheet 1</option>`;

      selSheet.value = '0';
      selSheet.onchange = () => renderSheet(Number(selSheet.value || 0));
    }

    renderSheet(0);


    // bind save (replace handler each open)
    btnSave.onclick = async () => {
      const cells = wrap.querySelectorAll('td[data-r][data-c]');
      const changes = [];

      cells.forEach(td => {
        if (td.dataset.skip === '1') return; // ✅ bỏ ô bị phủ bởi merge

        const cur = td.textContent ?? '';
        const orig = td.dataset.orig ?? '';
        if (cur !== orig) {
          changes.push({ r: Number(td.dataset.r), c: Number(td.dataset.c), value: cur });
        }
      });

      if (!changes.length) {
        alert('Không có thay đổi để lưu.');
        return;
      }

      btnSave.disabled = true;
      btnSave.textContent = 'Saving...';
      try {
        await api('/api/line-machine/excel/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: it.relPath, sheet: currentSheetName, changes })
        });

        alert('Đã lưu thay đổi');
        modal.style.display = 'none';
      } catch (e) {
        alert(`Lưu thất bại: ${e.message}`);
      } finally {
        btnSave.disabled = false;
        btnSave.textContent = 'Save';
      }
    };
  }

  // ---------------------------
  // Navigation
  // ---------------------------
  async function openHome() {
    state.activeLine = null;
    state.activeMachine = null;
    state.activeComponent = null;
    state.activeInfo = null;
    state.components = [];
    state.infos = [];

    setDisplay('filesPanel', 'none');
    setDisplay('previewBox', 'none');
    dockFilesPanel();
    clearHtml('componentPanelHost');
    clearHtml('infoPanelHost');


    setBreadcrumb();
    dockPanels();
    renderLinesRows();
    renderMachineSection();
    updateUploadUI();
  }

  async function openMachine(lineId, machineId) {
    state.activeLine = lineId;
    state.activeMachine = machineId;

    state.activeComponent = null;
    state.activeInfo = null;

    setDisplay('filesPanel', 'none');
    setDisplay('previewBox', 'none');
    dockFilesPanel();
    clearHtml('componentPanelHost');
    clearHtml('infoPanelHost');


    // lấy components từ machine.json (qua getMachines payload)
    const machines = state.machinesByLine.get(lineId) || [];
    const machine = machines.find(x => x.id === machineId);
    state.components = Array.isArray(machine?.components) ? machine.components : [];

    setBreadcrumb();
    renderLinesRows(); // highlight selected tile

    // infos = 11 mục: đọc từ folder Details như backend hiện tại
    const data = await api(`/api/line-machine/lines/${encodeURIComponent(lineId)}/machines/${encodeURIComponent(machineId)}/details`);
    state.infos = data.details || [];

    // show panels right under the selected line
    mountInline(lineId);
    renderMachineSection();
    updateUploadUI();

    // auto scroll tới line đang chọn
    const lineSec = document.querySelector(`.lm-line[data-line-id="${CSS.escape(lineId)}"]`);
    if (lineSec) lineSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function openInfo(infoId, dir = "") {
    if (!state.activeLine || !state.activeMachine) return;

    state.activeInfo = infoId;
    state.activeComponent = null;
    state.infoDir = dir;

    setBreadcrumb();
    renderMachineSection();

    const url =
      `/api/line-machine/lines/${encodeURIComponent(state.activeLine)}` +
      `/machines/${encodeURIComponent(state.activeMachine)}` +
      `/details/${encodeURIComponent(infoId)}/files?dir=${encodeURIComponent(dir || "")}`;

    const data = await api(url);

    const infoObj = (state.infos || []).find(d => d.id === infoId);
    setText('filesTitle', `Files - ${infoObj?.name || infoId}`);
    setText('filesSub', `${state.activeLine} / ${state.activeMachine} / Details / ${infoId}${dir ? " / " + dir : ""}`);

    mountFilesPanel('info');
    showEntries(data.entries || [], data.dir || "");
    updateUploadUI();
  }

  function back() {
    // ưu tiên back theo cấp:
    if (state.activeInfo) {
      state.activeInfo = null;
      setDisplay('filesPanel', 'none');
      setDisplay('previewBox', 'none');
      dockFilesPanel();
      clearHtml('infoPanelHost');
      setBreadcrumb();
      renderMachineSection();
      updateUploadUI();
      return;
    }
    if (state.activeComponent) {
      state.activeComponent = null;
      setDisplay('filesPanel', 'none');
      setDisplay('previewBox', 'none');
      dockFilesPanel();
      clearHtml('componentPanelHost');
      setBreadcrumb();
      renderMachineSection();
      updateUploadUI();
      return;
    }

    if (state.activeMachine) {
      state.activeMachine = null;
      state.activeLine = null;
      state.components = [];
      state.infos = [];
      setDisplay('filesPanel', 'none');
      setDisplay('previewBox', 'none');
      dockFilesPanel();
      setBreadcrumb();
      dockPanels();
      renderLinesRows();
      renderMachineSection();
      updateUploadUI();
      return;
    }

    openHome();
  }

  // ---------------------------
  // Init
  // ---------------------------
  async function init() {
    try {
      const user = await getCurrentUser();
      todoCanDelete = ['supervisor', 'admin'].includes(String(user?.role || '').toLowerCase());

      const data = await api('/api/line-machine/lines');
      const allLines = data.lines || [];

      // ✅ Only show lines that belong to current user (except admin)
      state.lines = applyLineAccessControl(allLines, user);
      // preload machines of all lines (để render rows ngay)
      const jobs = state.lines.map(async (l) => {
        const r = await api(`/api/line-machine/lines/${encodeURIComponent(l.id)}/machines`);
        state.machinesByLine.set(l.id, r.machines || []);
      });
      await Promise.all(jobs);

      await openHome();
    } catch (e) {
      console.error(e);
      const box = $('linesRows');
      if (box) box.innerHTML = `<div class="lm-muted" style="color:#dc2626;">Lỗi load dữ liệu: ${escapeHtml(e.message)}</div>`;
    }
  }

  // events
  $('btnHome')?.addEventListener('click', openHome);
  $('btnToggleEdit')?.addEventListener('click', () => {
    editUnlocked = !editUnlocked;
    sessionStorage.setItem('ems_public_edit', editUnlocked ? '1' : '0');
    syncEditUI();
    if (state.activeInfo) showEntries(state._lastEntries || [], state._lastDir || "");
  });
  $('btnBack')?.addEventListener('click', back);
  $('btnAddComponent')?.addEventListener('click', addComponent);
  $('btnClosePreview')?.addEventListener('click', () => setDisplay('previewBox', 'none'));
  $('searchBox')?.addEventListener('input', (e) => {
    state.search = e.target.value || '';
    renderLinesRows();
    renderMachineSection();
  });

  // init todo popup once
  initTodoPopupBindings();

  // ==========================
  // QR scan - quick jump to Machine (giữ nguyên)
  // ==========================
  let _qr = null;
  let _cameras = [];
  let _camIndex = 0;

  async function openQrPopup() {
    const pop = $('qrPopup');
    if (!pop) return;
    pop.style.display = 'flex';

    try {
      if (!window.Html5Qrcode) throw new Error('Thiếu thư viện QR');
      if (!_qr) _qr = new Html5Qrcode('qrReader');

      _cameras = await Html5Qrcode.getCameras();
      if (!_cameras || !_cameras.length) throw new Error('Không tìm thấy camera');

      const btnSwitch = $('switchCameraBtn');
      if (btnSwitch) btnSwitch.style.display = _cameras.length > 1 ? 'block' : 'none';

      await startQrCamera(_camIndex);
    } catch (e) {
      alert(e.message || String(e));
      closeQrPopup();
    }
  }

  async function closeQrPopup() {
    const pop = $('qrPopup');
    if (pop) pop.style.display = 'none';
    try { if (_qr && _qr.isScanning) await _qr.stop(); } catch (_) { }
    try { if (_qr) await _qr.clear(); } catch (_) { }
  }

  async function startQrCamera(index) {
    if (!_qr) return;
    if (!_cameras.length) return;
    const cam = _cameras[index % _cameras.length];

    try { if (_qr.isScanning) await _qr.stop(); } catch (_) { }

    const config = { fps: 10, qrbox: { width: 250, height: 250 } };

    await _qr.start(
      { deviceId: { exact: cam.id } },
      config,
      async (decodedText) => {
        const code = String(decodedText || '').trim();
        if (!code) return;

        try { await _qr.stop(); } catch (_) { }

        try {
          const hit = await api(`/api/line-machine/qr?code=${encodeURIComponent(code)}`);

          // ensure machines loaded for this line (fallback)
          if (!state.machinesByLine.has(hit.lineId)) {
            const r = await api(`/api/line-machine/lines/${encodeURIComponent(hit.lineId)}/machines`);
            state.machinesByLine.set(hit.lineId, r.machines || []);
          }

          await openMachine(hit.lineId, hit.machineId);
          await closeQrPopup();
        } catch (e) {
          alert(`Không tìm thấy thiết bị với QR/Machine: ${code}`);
          try { await startQrCamera(_camIndex); } catch (_) { }
        }
      },
      () => { }
    );
  }

  // bind QR UI if exists
  try {
    const btnScan = $('scanQRBtn');
    const btnClose = $('qrPopupClose');
    const btnSwitch = $('switchCameraBtn');
    if (btnScan) btnScan.addEventListener('click', openQrPopup);
    if (btnClose) btnClose.addEventListener('click', closeQrPopup);
    if (btnSwitch) {
      btnSwitch.addEventListener('click', async () => {
        if (!_cameras.length) return;
        _camIndex = (_camIndex + 1) % _cameras.length;
        try { await startQrCamera(_camIndex); } catch (_) { }
      });
    }

    const pop = $('qrPopup');
    if (pop) {
      pop.addEventListener('click', (e) => {
        if (e.target === pop) closeQrPopup();
      });
    }
  } catch (_) { }

  // ==========================
  // TODO popup bindings
  // ==========================
  try {
    const el = todoEls();
    if (el.close) el.close.addEventListener('click', closeTodoPopup);
    if (el.overlay) {
      el.overlay.addEventListener('click', (e) => {
        if (e.target === el.overlay) closeTodoPopup();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const cur = todoEls().overlay;
        if (cur && cur.style.display === 'flex') closeTodoPopup();
      }
    });
  } catch (_) { }

  init();
})();