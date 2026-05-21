/*
  PLAN module (vanilla JS)
  - Năm: tạo target Quý + Khu vực
  - Quý: tự render target quý, chẻ xuống target Tháng + Line
  - Tháng: tự render target tháng, chẻ xuống target Tuần (ISO week)
  - Tuần: tự render target tuần, chẻ xuống target Ngày
*/

async function initPlan() {
  const elYear = document.getElementById('plYear');
  const elView = document.getElementById('plView');
  const elQuarter = document.getElementById('plQuarter');
  const elMonth = document.getElementById('plMonth');
  const wrapQuarter = document.getElementById('plQuarterWrap');
  const wrapMonth = document.getElementById('plMonthWrap');
  const btnRefresh = document.getElementById('plRefresh');
  const boxError = document.getElementById('plError');
  const boxContent = document.getElementById('plContent');

  // tabs + charts
  const tabBtnPlan = document.getElementById('plTabBtnPlan');
  const tabBtnCharts = document.getElementById('plTabBtnCharts');
  const tabPlan = document.getElementById('plTabPlan');
  const tabCharts = document.getElementById('plTabCharts');
  const wrapView = document.getElementById('plViewWrap');

  const elChartArea = document.getElementById('plChartArea');
  const elChartLine = document.getElementById('plChartLine');
  const btnChartReset = document.getElementById('plChartReset');
  const boxChartSummary = document.getElementById('plChartSummary');
  const boxChartGrid = document.getElementById('plChartGrid');

  function planDetectBasePath() {
    const p = location.pathname || "";
    if (p.startsWith("/menu/plan")) return "/menu/plan";
    if (p.startsWith("/plan")) return "/plan";
    return "/menu/plan";
  }

  function planSlugFromPath() {
    const base = planDetectBasePath();
    const p = (location.pathname || "").replace(/\/+$/, "");
    const rest = p.startsWith(base) ? p.slice(base.length) : "";
    const parts = rest.split("/").filter(Boolean);
    const slug = parts[0] || "charts";
    return (slug === "plan" || slug === "charts") ? slug : "charts";
  }

  function planSetTab(slug, { push = true } = {}) {
    const s = (slug === "plan") ? "plan" : "charts";

    // PHẢI dùng hàm setTab chung để:
    // - hiện/ẩn đúng tab
    // - hiện lại bộ lọc Chế độ / Quý / Tháng khi vào tab Plan
    // - render chart khi vào tab Charts
    setTab(s);

    if (push) {
      history.pushState({ screen: "plan", sub: s }, "", `${planDetectBasePath()}/${s}`);
    }
  }

  window.__planNavigate = (slug, opts = {}) =>
    planSetTab(slug || 'charts', { push: !!opts.push });

  window.__planNavigate = (slug, opts = {}) => planSetTab(slug || 'charts', { push: !!opts.push });

  // modal
  const modal = document.getElementById('plModal');
  const modalTitle = document.getElementById('plModalTitle');
  const modalBody = document.getElementById('plModalBody');
  const btnClose = document.getElementById('plModalClose');
  const btnCancel = document.getElementById('plModalCancel');
  const btnOk = document.getElementById('plModalOk');

  const now = new Date();
  const currentYear = now.getFullYear();

  // year options
  const years = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2, currentYear + 3, currentYear + 4];
  elYear.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
  elYear.value = String(currentYear);

  // month options
  elMonth.innerHTML = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    return `<option value="${m}">Tháng ${m}</option>`;
  }).join('');
  elMonth.value = String(now.getMonth() + 1);

  const state = {
    year: currentYear,
    view: 'year',
    quarter: 1,
    month: now.getMonth() + 1,
    items: [],
    tab: 'charts',
    chartArea: '',
    chartLine: '',
  };

  // menu.js thường gán window.role từ /api/me,
  // nhưng Plan là module load lazy nên có thể chạy sớm hơn.
  // Vá chắc chắn lại quyền tại đây.
  if (!window.role) {
    try {
      const meRes = await fetch('/api/me', {
        credentials: 'include',
        cache: 'no-store',
      });
      const meData = await meRes.json().catch(() => ({}));
      const meRole = String(meData?.user?.role || meData?.role || '').trim().toLowerCase();
      if (meRole) window.role = meRole;
    } catch (e) {
      console.warn('[PLAN] Không lấy được role từ /api/me:', e);
    }
  }

  window.role = String(window.role || '').trim().toLowerCase();
  const canEdit = (window.role === 'admin');

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showError(msg) {
    if (!msg) {
      boxError.style.display = 'none';
      boxError.textContent = '';
      return;
    }
    boxError.style.display = '';
    boxError.textContent = msg;
  }

  function openModal(title, bodyHtml, onOk) {
    modalTitle.textContent = title;
    modalBody.innerHTML = bodyHtml;
    modal.style.display = 'flex';
    modal._onOk = onOk;
  }

  function closeModal() {
    modal.style.display = 'none';
    modalBody.innerHTML = '';
    modal._onOk = null;
  }

  btnClose.onclick = closeModal;
  btnCancel.onclick = closeModal;
  modal.onclick = (e) => { if (e.target === modal) closeModal(); };

  btnOk.onclick = async () => {
    if (typeof modal._onOk !== 'function') return;
    try {
      btnOk.disabled = true;
      await modal._onOk();
      closeModal();
      await load();
    } catch (e) {
      alert(e?.message || String(e));
    } finally {
      btnOk.disabled = false;
    }
  };

  function qLabel(q) { return `Q${q}`; }
  function quarterOfMonth(m) { return m <= 3 ? 1 : m <= 6 ? 2 : m <= 9 ? 3 : 4; }

  function computeProgressForAll() {
    // Progress = % ngày "done" trong toàn bộ cây con (descendants day)
    const byId = new Map(state.items.map(t => [String(t.id), t]));
    const children = new Map();
    state.items.forEach(t => {
      const pid = t.parentId ? String(t.parentId) : null;
      if (!pid) return;
      if (!children.has(pid)) children.set(pid, []);
      children.get(pid).push(String(t.id));
    });

    const memo = new Map();
    function dfs(id) {
      if (memo.has(id)) return memo.get(id);
      const t = byId.get(id);
      let total = 0, done = 0;

      if (t?.level === 'day') {
        total = 1;
        done = t?.done ? 1 : 0;
      } else {
        const kids = children.get(id) || [];
        for (const cid of kids) {
          const s = dfs(cid);
          total += s.total;
          done += s.done;
        }
      }

      const pct = total > 0 ? Math.round(done * 100 / total) : (t?.level === 'day' && t?.done ? 100 : 0);
      const out = { total, done, pct };
      memo.set(id, out);
      return out;
    }

    state.items.forEach(t => {
      const s = dfs(String(t.id));
      t._totalDays = s.total;
      t._doneDays = s.done;
      t._progress = s.pct;
    });
  }


  function todayIsoLocal() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }

  function isoToTime(iso) {
    // iso: YYYY-MM-DD
    const [y, m, d] = String(iso || '').split('-').map(Number);
    if (!y || !m || !d) return NaN;
    return new Date(y, m - 1, d).getTime();
  }

  function doneAtToDate(doneAt) {
    // doneAt ISO string -> YYYY-MM-DD (local)
    if (!doneAt) return '';
    const d = new Date(doneAt);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }

  function uniqSorted(arr) {
    return Array.from(new Set(arr.filter(Boolean).map(String))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  function setTab(tab) {
    state.tab = tab;

    const isCharts = tab === 'charts';
    tabPlan.style.display = isCharts ? 'none' : '';
    tabCharts.style.display = isCharts ? '' : 'none';

    tabBtnPlan.classList.toggle('is-active', !isCharts);
    tabBtnCharts.classList.toggle('is-active', isCharts);

    // In chart tab: hide plan view selectors to reduce confusion
    if (wrapView) wrapView.style.display = isCharts ? 'none' : '';
    if (isCharts) {
      wrapQuarter.style.display = 'none';
      wrapMonth.style.display = 'none';
    } else {
      setViewUi();
    }

    if (isCharts) renderCharts();
  }

  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) ? v.trim() : fallback;
  }

  function setupCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, Math.floor(rect.width));
    const h = Math.max(10, Math.floor(rect.height));
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function drawBarChart(canvas, labels, values, opts = {}) {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const padL = 42, padR = 12, padT = 14, padB = 30;
    const cw = w - padL - padR;
    const ch = h - padT - padB;

    const maxV = (opts.maxV != null) ? Math.max(1, Number(opts.maxV) || 0) : Math.max(1, ...values.map(v => Number(v) || 0));
    const ySuffix = opts.ySuffix ? String(opts.ySuffix) : '';
    const ticks = (opts.ticks != null) ? Number(opts.ticks) : 4;
    const barW = cw / Math.max(1, values.length);

    const axis = cssVar('--pl-border', '#d9e6ff');
    const text = cssVar('--pl-muted', '#51657a');
    const bar = opts.color || cssVar('--pl-blue2', '#1e88e5');

    // axes
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(padL, padT + ch);
    ctx.lineTo(padL + cw, padT + ch);
    ctx.stroke();

    // grid + y labels
    ctx.fillStyle = text;
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    // ticks configured above
    for (let i = 0; i <= ticks; i++) {
      const y = padT + ch - (ch * i / ticks);
      const v = Math.round(maxV * i / ticks);
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + cw, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(v) + ySuffix, 6, y + 4);
    }

    // bars
    for (let i = 0; i < values.length; i++) {
      const v = Math.max(0, Number(values[i]) || 0);
      const bh = ch * (v / maxV);
      const x = padL + i * barW + 6;
      const y = padT + ch - bh;
      const bw = Math.max(2, barW - 12);

      ctx.fillStyle = bar;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(x, y, bw, bh);
      ctx.globalAlpha = 1;

      // x label (short)
      const lbl = String(labels[i] ?? '');
      const short = lbl.length > 10 ? (lbl.slice(0, 10) + '…') : lbl;
      ctx.fillStyle = text;
      ctx.save();
      ctx.translate(x + bw / 2, padT + ch + 16);
      ctx.rotate(-0.35);
      ctx.textAlign = 'right';
      ctx.fillText(short, 0, 0);
      ctx.restore();
    }

    // value labels (optional)
    if (opts.valueLabel) {
      ctx.fillStyle = cssVar('--pl-text', '#0d1b2a');
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
      for (let i = 0; i < values.length; i++) {
        const v = Math.max(0, Number(values[i]) || 0);
        const bh = ch * (v / maxV);
        const x = padL + i * barW + 6;
        const bw = Math.max(2, barW - 12);
        const y = padT + ch - bh - 6;
        ctx.textAlign = 'center';
        ctx.fillText(String(v), x + bw / 2, Math.max(padT + 12, y));
      }
    }
  }

  function drawLineChart(canvas, labels, values, opts = {}) {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const padL = 42, padR = 12, padT = 14, padB = 30;
    const cw = w - padL - padR;
    const ch = h - padT - padB;

    const maxV = (opts.maxV != null) ? Math.max(1, Number(opts.maxV) || 0) : Math.max(1, ...values.map(v => Number(v) || 0));
    const ySuffix = opts.ySuffix ? String(opts.ySuffix) : '';
    const ticks = (opts.ticks != null) ? Number(opts.ticks) : 4;
    const axis = cssVar('--pl-border', '#d9e6ff');
    const text = cssVar('--pl-muted', '#51657a');
    const line = opts.color || cssVar('--pl-blue', '#1565c0');

    // axes
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(padL, padT + ch);
    ctx.lineTo(padL + cw, padT + ch);
    ctx.stroke();

    // y grid
    ctx.fillStyle = text;
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    // ticks configured above
    for (let i = 0; i <= ticks; i++) {
      const y = padT + ch - (ch * i / ticks);
      const v = Math.round(maxV * i / ticks);
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + cw, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(v) + ySuffix, 6, y + 4);
    }

    const n = Math.max(1, values.length);
    const step = cw / Math.max(1, n - 1);

    // line path
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const v = Math.max(0, Number(values[i]) || 0);
      const x = padL + i * step;
      const y = padT + ch - (ch * v / maxV);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // points + x labels
    ctx.fillStyle = line;
    for (let i = 0; i < n; i++) {
      const v = Math.max(0, Number(values[i]) || 0);
      const x = padL + i * step;
      const y = padT + ch - (ch * v / maxV);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();

      const lbl = String(labels[i] ?? '');
      ctx.fillStyle = text;
      ctx.textAlign = 'center';
      ctx.fillText(lbl, x, padT + ch + 18);
      ctx.fillStyle = line;
    }
  }

  function drawStackedBar(canvas, labels, series, opts = {}) {
    // series: [{name, values, color}]
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const padL = 42, padR = 12, padT = 14, padB = 30;
    const cw = w - padL - padR;
    const ch = h - padT - padB;

    const sums = labels.map((_, i) => series.reduce((acc, s) => acc + (Number(s.values[i]) || 0), 0));
    const maxV = Math.max(1, ...sums);
    const barW = cw / Math.max(1, labels.length);

    const axis = cssVar('--pl-border', '#d9e6ff');
    const text = cssVar('--pl-muted', '#51657a');

    // axes
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(padL, padT + ch);
    ctx.lineTo(padL + cw, padT + ch);
    ctx.stroke();

    // y grid
    ctx.fillStyle = text;
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const y = padT + ch - (ch * i / ticks);
      const v = Math.round(maxV * i / ticks);
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + cw, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(v), 6, y + 4);
    }

    for (let i = 0; i < labels.length; i++) {
      let yBase = padT + ch;
      for (const s of series) {
        const v = Math.max(0, Number(s.values[i]) || 0);
        if (!v) continue;
        const bh = ch * (v / maxV);
        const x = padL + i * barW + 6;
        const y = yBase - bh;
        const bw = Math.max(2, barW - 12);
        ctx.fillStyle = s.color || cssVar('--pl-blue2', '#1e88e5');
        ctx.globalAlpha = 0.9;
        ctx.fillRect(x, y, bw, bh);
        ctx.globalAlpha = 1;
        yBase = y;
      }

      const lbl = String(labels[i] ?? '');
      ctx.fillStyle = text;
      ctx.save();
      ctx.translate(padL + i * barW + (barW / 2), padT + ch + 16);
      ctx.rotate(-0.35);
      ctx.textAlign = 'right';
      ctx.fillText(lbl, 0, 0);
      ctx.restore();
    }

    // legend (draw with a light background so it is always readable)
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';

    let legendW = 0;
    for (const s of series) {
      legendW += 14 + ctx.measureText(String(s.name || '')).width + 18;
    }
    legendW = Math.min(legendW, cw - 12);

    const lx = padL + 6, ly = padT + 12;
    const bgX = lx - 8;
    const bgY = ly - 22;
    const bgH = 22;

    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.fillRect(bgX, bgY, legendW + 16, bgH);
    ctx.strokeRect(bgX, bgY, legendW + 16, bgH);

    let cx = lx;
    for (const s of series) {
      ctx.fillStyle = s.color || cssVar('--pl-blue2', '#1e88e5');
      ctx.fillRect(cx, ly - 12, 10, 10);
      ctx.fillStyle = text;
      ctx.fillText(String(s.name || ''), cx + 14, ly - 3);
      cx += 14 + ctx.measureText(String(s.name || '')).width + 18;
    }
  }

  function drawGroupedBar(canvas, labels, series, opts = {}) {
    // series: [{name, values, color}] -- grouped (not stacked)
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const padL = 42, padR = 12, padT = 14, padB = 30;
    const cw = w - padL - padR;
    const ch = h - padT - padB;

    const ySuffix = opts.ySuffix ? String(opts.ySuffix) : '';
    const ticks = (opts.ticks != null) ? Number(opts.ticks) : 4;

    const maxFromSeries = Math.max(1, ...series.flatMap(s => (s.values || []).map(v => Number(v) || 0)));
    const maxV = (opts.maxV != null) ? Math.max(1, Number(opts.maxV) || 0) : maxFromSeries;

    const axis = cssVar('--pl-border', '#d9e6ff');
    const text = cssVar('--pl-muted', '#51657a');

    // axes
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(padL, padT + ch);
    ctx.lineTo(padL + cw, padT + ch);
    ctx.stroke();

    // y grid
    ctx.fillStyle = text;
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    for (let i = 0; i <= ticks; i++) {
      const y = padT + ch - (ch * i / ticks);
      const v = Math.round(maxV * i / ticks);
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + cw, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(v) + ySuffix, 6, y + 4);
    }

    const groups = Math.max(1, labels.length);
    const groupW = cw / groups;
    const k = Math.max(1, series.length);
    const innerGap = 6;
    const barW = Math.max(2, (groupW - 12 - (k - 1) * innerGap) / k);

    for (let i = 0; i < labels.length; i++) {
      const gx = padL + i * groupW + 6;
      for (let si = 0; si < series.length; si++) {
        const s = series[si];
        const v = Math.max(0, Number((s.values || [])[i]) || 0);
        const bh = ch * (v / maxV);
        const x = gx + si * (barW + innerGap);
        const y = padT + ch - bh;

        ctx.fillStyle = s.color || cssVar('--pl-blue2', '#1e88e5');
        ctx.globalAlpha = 0.9;
        ctx.fillRect(x, y, barW, bh);
        ctx.globalAlpha = 1;
      }

      // x label
      const lbl = String(labels[i] ?? '');
      const short = lbl.length > 10 ? (lbl.slice(0, 10) + '…') : lbl;
      ctx.fillStyle = text;
      ctx.save();
      ctx.translate(gx + (groupW - 12) / 2, padT + ch + 16);
      ctx.rotate(-0.35);
      ctx.textAlign = 'right';
      ctx.fillText(short, 0, 0);
      ctx.restore();
    }

    // legend (light background)
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';

    let legendW = 0;
    for (const s of series) {
      legendW += 14 + ctx.measureText(String(s.name || '')).width + 18;
    }
    legendW = Math.min(legendW, cw - 12);

    const lx = padL + 6, ly = padT + 12;
    const bgX = lx - 8;
    const bgY = ly - 22;
    const bgH = 22;

    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.fillRect(bgX, bgY, legendW + 16, bgH);
    ctx.strokeRect(bgX, bgY, legendW + 16, bgH);

    let cx = lx;
    for (const s of series) {
      ctx.fillStyle = s.color || cssVar('--pl-blue2', '#1e88e5');
      ctx.fillRect(cx, ly - 12, 10, 10);
      ctx.fillStyle = text;
      ctx.fillText(String(s.name || ''), cx + 14, ly - 3);
      cx += 14 + ctx.measureText(String(s.name || '')).width + 18;
    }
  }


  function drawDonut(canvas, parts, opts = {}) {
    // parts: [{label, value, color}]
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);

    const text = cssVar('--pl-muted', '#51657a');
    const axis = cssVar('--pl-border', '#d9e6ff');
    const total = parts.reduce((a, p) => a + (Number(p.value) || 0), 0) || 1;

    // Reserve bottom area for legend so it won't overlap the donut
    const legendPad = 12;
    const lineH = 18;
    const legendH = Math.max(52, parts.length * lineH + legendPad * 2);
    const chartH = Math.max(90, h - legendH);

    const cx = w / 2, cy = chartH / 2 + 2;
    const r = Math.min(w, chartH) * 0.34;
    const r2 = r * 0.62;

    let ang = -Math.PI / 2;
    for (const p of parts) {
      const v = Math.max(0, Number(p.value) || 0);
      const da = (v / total) * Math.PI * 2;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, ang, ang + da);
      ctx.closePath();
      ctx.fillStyle = p.color || cssVar('--pl-blue2', '#1e88e5');
      ctx.globalAlpha = 0.9;
      ctx.fill();
      ctx.globalAlpha = 1;

      ang += da;
    }

    // hole
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(cx, cy, r2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // center label
    ctx.fillStyle = cssVar('--pl-text', '#0d1b2a');
    ctx.font = '900 18px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round((parts.find(p => p.label === 'Done')?.value || 0) * 100 / total)}%`, cx, cy + 6);

    // legend background
    const boxX = 12;
    const boxY = chartH + 6;
    const boxW = w - 24;
    const boxH = h - boxY - 6;

    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    // legend rows
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.fillStyle = text;
    ctx.textAlign = 'left';
    let y = boxY + legendPad;
    for (const p of parts) {
      ctx.fillStyle = p.color || cssVar('--pl-blue2', '#1e88e5');
      ctx.fillRect(boxX + 10, y - 2, 10, 10);

      ctx.fillStyle = text;
      const pct = Math.round((Number(p.value) || 0) * 100 / total);
      ctx.fillText(`${p.label}: ${p.value} (${pct}%)`, boxX + 26, y + 7);
      y += lineH;
    }
  }

  function chartCard(title, note, canvasId) {
    return `
      <div class="pl-chart-card">
        <div class="pl-chart-head">
          <div class="pl-chart-title">${escapeHtml(title)}</div>
          <div class="pl-chart-note">${escapeHtml(note || '')}</div>
        </div>
        <canvas class="pl-chart-canvas" id="${canvasId}"></canvas>
      </div>
    `;
  }

  function renderCharts() {
    if (!boxChartGrid || !boxChartSummary) return;

    const today = todayIsoLocal();
    const todayT = isoToTime(today);

    // only day targets are chartable
    let days = state.items.filter(t => t.level === 'day');

    // apply filters
    if (state.chartArea) days = days.filter(t => String(t.area || '') === String(state.chartArea));
    if (state.chartLine) days = days.filter(t => String(t.line || '') === String(state.chartLine));

    const total = days.length;
    const done = days.filter(d => !!d.done).length;
    const pending = total - done;
    const overdue = days.filter(d => !d.done && isoToTime(d.date) < todayT).length;

    let onTime = 0, late = 0;
    for (const d of days) {
      if (!d.done) continue;
      const doneDate = doneAtToDate(d.doneAt);
      if (!doneDate) continue;
      if (isoToTime(doneDate) <= isoToTime(d.date)) onTime++;
      else late++;
    }

    const pctDone = total ? Math.round(done * 100 / total) : 0;

    // KPI summary
    const scopeTxt = [
      state.chartArea ? `KV: ${state.chartArea}` : 'Tất cả KV',
      state.chartLine ? `Line: ${state.chartLine}` : 'Tất cả line',
    ].join(' • ');

    boxChartSummary.innerHTML = `
      <div class="pl-kpi">
        <div class="kpi-label">Tổng target ngày</div>
        <div class="kpi-value">${total}</div>
        <div class="kpi-sub">${escapeHtml(scopeTxt)}</div>
      </div>
      <div class="pl-kpi">
        <div class="kpi-label">Hoàn thành (Done)</div>
        <div class="kpi-value">${done}</div>
        <div class="kpi-sub">${pctDone}%</div>
      </div>
      <div class="pl-kpi">
        <div class="kpi-label">Chưa hoàn thành</div>
        <div class="kpi-value">${pending}</div>
        <div class="kpi-sub">Pending</div>
      </div>
      <div class="pl-kpi">
        <div class="kpi-label">Quá hạn</div>
        <div class="kpi-value">${overdue}</div>
        <div class="kpi-sub">date < ${escapeHtml(today)}</div>
      </div>
      <div class="pl-kpi">
        <div class="kpi-label">Đúng hạn</div>
        <div class="kpi-value">${onTime}</div>
        <div class="kpi-sub">Done ≤ deadline</div>
      </div>
      <div class="pl-kpi">
        <div class="kpi-label">Trễ hạn</div>
        <div class="kpi-value">${late}</div>
        <div class="kpi-sub">Done > deadline</div>
      </div>
    `;

    // Build selectors
    const areas = uniqSorted(state.items.filter(t => t.level === 'day').map(t => t.area));
    const lines = uniqSorted(state.items.filter(t => t.level === 'day').map(t => t.line));

    if (elChartArea && !elChartArea._wired) {
      elChartArea._wired = true;
      elChartArea.onchange = () => { state.chartArea = elChartArea.value || ''; renderCharts(); };
    }
    if (elChartLine && !elChartLine._wired) {
      elChartLine._wired = true;
      elChartLine.onchange = () => { state.chartLine = elChartLine.value || ''; renderCharts(); };
    }
    if (btnChartReset && !btnChartReset._wired) {
      btnChartReset._wired = true;
      btnChartReset.onclick = () => {
        state.chartArea = '';
        state.chartLine = '';
        elChartArea.value = '';
        elChartLine.value = '';
        renderCharts();
      };
    }

    if (elChartArea) {
      const opts = ['<option value="">(Tất cả)</option>'].concat(areas.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`));
      elChartArea.innerHTML = opts.join('');
      elChartArea.value = state.chartArea || '';
    }
    if (elChartLine) {
      const opts = ['<option value="">(Tất cả)</option>'].concat(lines.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`));
      elChartLine.innerHTML = opts.join('');
      elChartLine.value = state.chartLine || '';
    }

    // --- datasets ---
    // Progress by area (%)
    const byArea = new Map();
    for (const d of days) {
      const k = String(d.area || '(N/A)');
      if (!byArea.has(k)) byArea.set(k, { total: 0, done: 0, overdue: 0 });
      const s = byArea.get(k);
      s.total++;
      if (d.done) s.done++;
      if (!d.done && isoToTime(d.date) < todayT) s.overdue++;
    }
    let areaRows = Array.from(byArea.entries()).map(([k, v]) => ({
      k, pct: v.total ? Math.round(v.done * 100 / v.total) : 0, total: v.total, overdue: v.overdue
    }));
    areaRows.sort((a, b) => (b.total - a.total) || (b.pct - a.pct));
    areaRows = areaRows.slice(0, 12);

    // Progress by line (%)
    const byLine = new Map();
    for (const d of days) {
      const k = String(d.line || '(N/A)');
      if (!byLine.has(k)) byLine.set(k, { total: 0, done: 0, overdue: 0 });
      const s = byLine.get(k);
      s.total++;
      if (d.done) s.done++;
      if (!d.done && isoToTime(d.date) < todayT) s.overdue++;
    }
    let lineRows = Array.from(byLine.entries()).map(([k, v]) => ({
      k, pct: v.total ? Math.round(v.done * 100 / v.total) : 0, total: v.total, overdue: v.overdue
    }));
    lineRows.sort((a, b) => (b.total - a.total) || (b.pct - a.pct));
    lineRows = lineRows.slice(0, 12);

    // Trend by month
    const mDone = Array(12).fill(0);
    const mTotal = Array(12).fill(0);
    const mOver = Array(12).fill(0);
    const mOnTime = Array(12).fill(0);
    const mLate = Array(12).fill(0);

    for (const d of days) {
      const mi = Math.max(1, Number(d.month) || 0) - 1;
      if (mi < 0 || mi >= 12) continue;
      mTotal[mi]++;
      if (d.done) mDone[mi]++;
      if (!d.done && isoToTime(d.date) < todayT) mOver[mi]++;
      if (d.done) {
        const doneDate = doneAtToDate(d.doneAt);
        if (doneDate) {
          if (isoToTime(doneDate) <= isoToTime(d.date)) mOnTime[mi]++; else mLate[mi]++;
        }
      }
    }
    const mPct = mTotal.map((t, i) => t ? Math.round(mDone[i] * 100 / t) : 0);

    // Trend by quarter
    const qDone = [0, 0, 0, 0], qTotal = [0, 0, 0, 0];
    for (const d of days) {
      const q = (Number(d.quarter) || 0) - 1;
      if (q < 0 || q > 3) continue;
      qTotal[q]++;
      if (d.done) qDone[q]++;
    }
    const qPct = qTotal.map((t, i) => t ? Math.round(qDone[i] * 100 / t) : 0);

    // Recent weeks (last 20 by isoYear-isoWeek)
    const byW = new Map();
    for (const d of days) {
      const k = `${d.isoYear || ''}-W${String(d.isoWeek || '').padStart(2, '0')}`;
      if (!byW.has(k)) byW.set(k, { total: 0, done: 0, overdue: 0 });
      const s = byW.get(k);
      s.total++;
      if (d.done) s.done++;
      if (!d.done && isoToTime(d.date) < todayT) s.overdue++;
    }
    let wRows = Array.from(byW.entries()).map(([k, v]) => ({
      k,
      pct: v.total ? Math.round(v.done * 100 / v.total) : 0,
      overdue: v.overdue,
      sort: k
    }));
    wRows.sort((a, b) => a.sort.localeCompare(b.sort, undefined, { numeric: true }));
    if (wRows.length > 20) wRows = wRows.slice(-20);

    // Render chart cards
    boxChartGrid.innerHTML = [
      chartCard('Tiến độ theo Khu vực', '(% Done trên target ngày)', 'cAreaPct'),
      chartCard('Tiến độ theo Line', '(% Done trên target ngày)', 'cLinePct'),
      chartCard('Tiến độ theo Tháng', '(% Done theo tháng trong năm)', 'cMonthPct'),
      chartCard('Tiến độ theo Quý', '(% Done theo quý)', 'cQuarterPct'),
      chartCard('Quá hạn theo Tháng', 'Số target ngày đang quá hạn', 'cMonthOverdue'),
      chartCard('Đúng hạn vs Trễ theo Tháng', 'Số mục Done theo tháng', 'cMonthOnLate'),
      chartCard('Tỷ lệ tổng quan', 'Done / Pending / Overdue', 'cDonut'),
      chartCard('20 tuần gần nhất', '% Done & số quá hạn', 'cWeeks'),
    ].join('');

    // Draw charts
    drawBarChart(document.getElementById('cAreaPct'), areaRows.map(r => r.k), areaRows.map(r => r.pct), { valueLabel: false, color: cssVar('--pl-blue2', '#1e88e5'), maxV: 100, ySuffix: '%', ticks: 4 });
    drawBarChart(document.getElementById('cLinePct'), lineRows.map(r => r.k), lineRows.map(r => r.pct), { valueLabel: false, color: cssVar('--pl-blue', '#1565c0'), maxV: 100, ySuffix: '%', ticks: 4 });

    drawLineChart(document.getElementById('cMonthPct'), Array.from({ length: 12 }, (_, i) => String(i + 1)), mPct, { color: cssVar('--pl-blue2', '#1e88e5'), maxV: 100, ySuffix: '%', ticks: 4 });
    drawBarChart(document.getElementById('cQuarterPct'), ['Q1', 'Q2', 'Q3', 'Q4'], qPct, { color: cssVar('--pl-blue2', '#1e88e5'), maxV: 100, ySuffix: '%', ticks: 4 });

    drawBarChart(document.getElementById('cMonthOverdue'), Array.from({ length: 12 }, (_, i) => String(i + 1)), mOver, { valueLabel: false, color: cssVar('--pl-red', '#dc2626') });

    drawStackedBar(document.getElementById('cMonthOnLate'), Array.from({ length: 12 }, (_, i) => String(i + 1)), [
      { name: 'Đúng hạn', values: mOnTime, color: cssVar('--pl-green', '#16a34a') },
      { name: 'Trễ', values: mLate, color: cssVar('--pl-yellow', '#f59e0b') },
    ]);

    const overAllOverdue = overdue;
    drawDonut(document.getElementById('cDonut'), [
      { label: 'Done', value: done, color: cssVar('--pl-green', '#16a34a') },
      { label: 'Pending', value: pending - overAllOverdue, color: cssVar('--pl-blue2', '#1e88e5') },
      { label: 'Overdue', value: overAllOverdue, color: cssVar('--pl-red', '#dc2626') },
    ]);

    // weeks combined: show pct as line and overdue as bar (simple: draw stacked with overdue on top? We'll use stacked where total is 100 for pct, plus overdue counts is different units => instead show overdue as bar and pct as labels not good.
    // We'll render 2 bars: pct and overdue (scaled) using stacked with normalization.
    const wLabels = wRows.map(r => r.k.replace(/^\d{4}-/, ''));
    const wPct = wRows.map(r => r.pct);
    const wOver = wRows.map(r => r.overdue);

    // Normalize overdue to 0-100 scale for display note.
    const maxOver = Math.max(1, ...wOver);
    const wOverScaled = wOver.map(v => Math.round(v * 100 / maxOver));

    drawGroupedBar(document.getElementById('cWeeks'), wLabels, [
      { name: '% Done', values: wPct, color: cssVar('--pl-blue2', '#1e88e5') },
      { name: 'Overdue (scale)', values: wOverScaled, color: cssVar('--pl-red', '#dc2626') },
    ], { maxV: 100, ySuffix: '%', ticks: 4 });
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  async function load() {
    showError('');
    const data = await api(`/api/plan/tree?year=${state.year}`);
    state.items = data.items || [];
    computeProgressForAll();
    render();
    if (state.tab === 'charts') renderCharts();
  }

  function setViewUi() {
    // year: hide both
    // quarter: show quarter
    // month/week: show month
    wrapQuarter.style.display = (state.view === 'quarter') ? '' : 'none';
    wrapMonth.style.display = (state.view === 'month' || state.view === 'week') ? '' : 'none';
  }

  function rowHtml(t, actions = '') {
    const scope = [t.area ? `KV: ${t.area}` : '', t.line ? `Line: ${t.line}` : ''].filter(Boolean).join(' • ');
    const time = (
      t.level === 'quarter' ? qLabel(t.quarter) :
        t.level === 'month' ? `Tháng ${t.month}` :
          t.level === 'week' ? `W${String(t.isoWeek).padStart(2, '0')}/${t.isoYear}` :
            t.level === 'day' ? t.date : '-'
    );

    const pct = Number(t._progress ?? 0);
    const pctText = `${pct}%`;
    const dayMeta = t._totalDays ? `${t._doneDays}/${t._totalDays} ngày` : 'Chưa có ngày';
    const isDone = (t.level === 'day') && !!t.done;

    const isOverdue = (t.level === 'day') && !t.done && isoToTime(t.date) < isoToTime(todayIsoLocal());

    const targetText = (t.target ?? '') === '' ? '-' : String(t.target ?? '');
    const unitText = t.unit ? String(t.unit) : '';

    const progressHtml = `
      <div>
        <div class="pl-progress"><div class="pl-progress-fill" style="width:${pct}%"></div></div>
        <div class="pl-progress-meta">
          <span>${escapeHtml(pctText)}</span>
          <span>${escapeHtml(t.level === 'day' ? (isDone ? 'Đã xác nhận' : 'Chưa xác nhận') : dayMeta)}</span>
        </div>
      </div>
    `;

    const doneToggle = (t.level === 'day')
      ? `<label class="pl-toggle" title="Xác nhận hoàn thành">
           <input type="checkbox" data-done="${t.id}" ${isDone ? 'checked' : ''} />
           <span></span>
           <em>${isDone ? 'Done' : 'Pending'}</em>
         </label>`
      : '';

    const cls = `pl-row${isDone ? ' is-done' : ''}${isOverdue ? ' is-overdue' : ''}`;

    return `
      <div class="${cls}" data-id="${t.id}">
        <div>
          <div><b>${escapeHtml(t.title || '')}</b></div>
          <div class="muted">${escapeHtml(scope || '-')}</div>
        </div>

        <div>
          <div class="muted">Thời gian</div>
          <div>${escapeHtml(time)}</div>
        </div>

        <div>
          <div class="muted">Metric</div>
          <div>${escapeHtml(t.metric || '-')}</div>
        </div>

        <div>
          <div class="muted">Target</div>
          <div><b>${escapeHtml(targetText)}</b> <span class="muted">${escapeHtml(unitText)}</span></div>
        </div>

        <div>
          <div class="muted">Tiến độ</div>
          ${progressHtml}
        </div>

        <div class="pl-row-actions">
          ${doneToggle}
          ${actions}
        </div>
      </div>
    `;
  }

  function card(title, badge, innerHtml) {
    const div = document.createElement('div');
    div.className = 'pl-card';
    div.innerHTML = `
      <div class="pl-card-head">
        <div class="pl-card-title">${escapeHtml(title)}</div>
        ${badge ? `<div class="pl-badge">${badge}</div>` : ''}
      </div>
      ${innerHtml}
    `;
    return div;
  }

  // ------------------------------
  // Modal forms
  // ------------------------------
  function modalQuarterForm() {
    return `
      <label class="plan-label">Quý
        <select id="mQuarter">
          <option value="1">Q1</option>
          <option value="2">Q2</option>
          <option value="3">Q3</option>
          <option value="4">Q4</option>
        </select>
      </label>
      <label class="plan-label">Khu vực (KV)
        <input id="mArea" placeholder="VD: U4 / Atank 3 / ..." />
      </label>
      <label class="plan-label">Tên target
        <input id="mTitle" placeholder="VD: Giảm downtime..." />
      </label>
      <label class="plan-label">Metric
        <input id="mMetric" placeholder="VD: OEE / Output / ..." />
      </label>
      <label class="plan-label">Target
        <input id="mTarget" placeholder="VD: 95" />
      </label>
      <label class="plan-label">Đơn vị
        <input id="mUnit" placeholder="VD: % / pcs / ..." />
      </label>
      <label class="plan-label">Ghi chú
        <textarea id="mNote" placeholder="(tuỳ chọn)"></textarea>
      </label>
    `;
  }

  function modalMonthForm(parentQuarterTarget) {
    const q = Number(parentQuarterTarget.quarter);
    const monthFrom = (q - 1) * 3 + 1;
    const monthTo = monthFrom + 2;
    const options = Array.from({ length: 3 }, (_, i) => {
      const m = monthFrom + i;
      return `<option value="${m}">Tháng ${m}</option>`;
    }).join('');
    return `
      <label class="plan-label">Tháng (thuộc ${qLabel(q)})
        <select id="mMonth">${options}</select>
      </label>
      <label class="plan-label">Line
        <input id="mLine" placeholder="VD: 15" />
      </label>
      <label class="plan-label">Tên target
        <input id="mTitle" placeholder="VD: Output tháng..." />
      </label>
      <label class="plan-label">Metric
        <input id="mMetric" placeholder="VD: Output / Scrap / ..." />
      </label>
      <label class="plan-label">Target
        <input id="mTarget" placeholder="VD: 10000" />
      </label>
      <label class="plan-label">Đơn vị
        <input id="mUnit" placeholder="VD: pcs" />
      </label>
      <label class="plan-label">Ghi chú
        <textarea id="mNote" placeholder="(tuỳ chọn)"></textarea>
      </label>
    `;
  }

  function modalWeekForm() {
    return `
      <label class="plan-label">ISO Year
        <input id="mIsoYear" value="${state.year}" />
      </label>
      <label class="plan-label">ISO Week
        <input id="mIsoWeek" placeholder="1-53" />
      </label>
      <label class="plan-label">Tên target
        <input id="mTitle" placeholder="VD: Kaizen tuần..." />
      </label>
      <label class="plan-label">Metric
        <input id="mMetric" placeholder="VD: Output / Downtime..." />
      </label>
      <label class="plan-label">Target
        <input id="mTarget" placeholder="VD: 2500" />
      </label>
      <label class="plan-label">Đơn vị
        <input id="mUnit" placeholder="VD: pcs" />
      </label>
      <label class="plan-label">Ghi chú
        <textarea id="mNote" placeholder="(tuỳ chọn)"></textarea>
      </label>
    `;
  }

  function modalDayForm(defaultDate) {
    const yyyy = defaultDate?.slice(0, 4) || String(state.year);
    const mm = String(state.month).padStart(2, '0');
    const dd = '01';
    const value = defaultDate || `${yyyy}-${mm}-${dd}`;
    return `
      <label class="plan-label">Ngày (YYYY-MM-DD)
        <input id="mDate" value="${value}" />
      </label>
      <label class="plan-label">Tên target
        <input id="mTitle" placeholder="VD: Hoàn thành checklist..." />
      </label>
      <label class="plan-label">Metric
        <input id="mMetric" placeholder="VD: Done / Output / ..." />
      </label>
      <label class="plan-label">Target
        <input id="mTarget" placeholder="VD: 1" />
      </label>
      <label class="plan-label">Đơn vị
        <input id="mUnit" placeholder="VD: job" />
      </label>
      <label class="plan-label">Ghi chú
        <textarea id="mNote" placeholder="(tuỳ chọn)"></textarea>
      </label>
    `;
  }

  function modalEditForm(t) {
    return `
      <label class="plan-label">Tên target
        <input id="mTitle" value="${escapeHtml(t.title || '')}" />
      </label>
      <label class="plan-label">Metric
        <input id="mMetric" value="${escapeHtml(t.metric || '')}" />
      </label>
      <label class="plan-label">Target
        <input id="mTarget" value="${escapeHtml(String(t.target ?? ''))}" />
      </label>
      <label class="plan-label">Đơn vị
        <input id="mUnit" value="${escapeHtml(t.unit || '')}" />
      </label>
      <label class="plan-label">Ghi chú
        <textarea id="mNote">${escapeHtml(t.note || '')}</textarea>
      </label>
    `;
  }

  // ------------------------------
  // Actions
  // ------------------------------
  function btnEdit(t) {
    if (!canEdit) return '';
    return `<button class="plan-btn plan-btn-ghost" data-edit="${t.id}">Sửa</button>`;
  }
  function btnDel(t) {
    if (!canEdit) return '';
    return `<button class="plan-btn plan-btn-ghost" data-del="${t.id}">Xoá</button>`;
  }

  function wireCommonActions() {
    if (!canEdit) return;
    document.querySelectorAll('[data-edit]').forEach(b => {
      b.onclick = () => {
        const id = b.getAttribute('data-edit');
        const t = state.items.find(x => x.id === id);
        openModal('Sửa target', modalEditForm(t), async () => {
          const title = document.getElementById('mTitle').value.trim();
          const metric = document.getElementById('mMetric').value.trim();
          const target = document.getElementById('mTarget').value;
          const unit = document.getElementById('mUnit').value.trim();
          const note = document.getElementById('mNote').value.trim();
          await api(`/api/plan/${id}`, { method: 'PATCH', body: JSON.stringify({ title, metric, target, unit, note }) });
        });
      };
    });

    document.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = async () => {
        const id = b.getAttribute('data-del');
        if (!confirm('Xoá target này và toàn bộ target con?')) return;
        await api(`/api/plan/${id}`, { method: 'DELETE' });
        await load();
      };
    });
  }
  function wireDoneActions() {
    // toggle done for day targets (any logged-in user can tick, server will validate line permission)
    document.querySelectorAll('[data-done]').forEach(inp => {
      inp.onchange = async () => {
        const id = inp.getAttribute('data-done');
        const done = inp.checked;
        const prev = !done;
        inp.disabled = true;
        try {
          await api(`/api/plan/${id}/done`, { method: 'PATCH', body: JSON.stringify({ done }) });
          await load();
        } catch (e) {
          alert(e?.message || String(e));
          inp.checked = prev;
        } finally {
          inp.disabled = false;
        }
      };
    });
  }



  // ------------------------------
  // Render
  // ------------------------------
  function render() {
    boxContent.innerHTML = '';
    if (state.view === 'year') renderYear();
    else if (state.view === 'quarter') renderQuarter();
    else if (state.view === 'month') renderMonth();
    else if (state.view === 'week') renderWeek();
    wireDoneActions();
    wireCommonActions();
  }

  function renderYear() {
    const qTargets = state.items.filter(t => t.level === 'quarter');

    boxContent.appendChild(card(
      `Năm ${state.year}`,
      '',
      `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        ${canEdit ? `<button class="plan-btn" id="btnAddQuarter">+ Thêm target Quý</button>` : ''}
      </div>`
    ));

    if (canEdit) document.getElementById('btnAddQuarter').onclick = () => {
      openModal('Thêm target Quý (từ Năm)', modalQuarterForm(), async () => {
        const quarter = Number(document.getElementById('mQuarter').value);
        const area = document.getElementById('mArea').value.trim();
        const title = document.getElementById('mTitle').value.trim();
        const metric = document.getElementById('mMetric').value.trim();
        const target = document.getElementById('mTarget').value;
        const unit = document.getElementById('mUnit').value.trim();
        const note = document.getElementById('mNote').value.trim();
        await api('/api/plan/quarter', { method: 'POST', body: JSON.stringify({ year: state.year, quarter, area, title, metric, target, unit, note }) });
      });
    };

    [1, 2, 3, 4].forEach(q => {
      const list = qTargets.filter(t => Number(t.quarter) === q);
      const html = list.length
        ? list.map(t => rowHtml(t, `${btnEdit(t)}${btnDel(t)}`)).join('')
        : `<div class="muted">Chưa có target ${qLabel(q)}.</div>`;
      boxContent.appendChild(card(`Danh sách target ${qLabel(q)}`, `${list.length} mục`, html));
    });
  }

  function renderQuarter() {
    const qTargets = state.items.filter(t => t.level === 'quarter' && Number(t.quarter) === state.quarter);

    boxContent.appendChild(card(
      `Quý ${qLabel(state.quarter)} - Năm ${state.year} (tạo target Tháng + Line)`,
      '',
      `<div class="muted">Quý tự render target đã tạo ở chế độ <b>Năm</b>. Trong từng target Quý, bạn chẻ xuống các target Tháng.</div>`
    ));

    if (!qTargets.length) {
      boxContent.appendChild(card('Chưa có target quý', '', `<div class="muted">Hãy qua chế độ <b>Năm</b> để tạo target quý trước.</div>`));
      return;
    }

    qTargets.forEach(qt => {
      const months = state.items.filter(m => m.level === 'month' && String(m.parentId) === String(qt.id));
      const inner = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
          <div class="pl-badge">${qLabel(qt.quarter)} • KV: ${escapeHtml(qt.area)}</div>
          ${canEdit ? `<button class="plan-btn" data-add-month="${qt.id}">+ Thêm target Tháng</button>` : ''}
        </div>
        ${rowHtml(qt, `${btnEdit(qt)}${btnDel(qt)}`)}
        <div class="pl-sublist pl-indent">
          <div class="muted"><b>Tháng</b></div>
          ${months.length ? months.map(m => rowHtml(m, `${btnEdit(m)}${btnDel(m)}`)).join('') : `<div class="muted">Chưa có target tháng.</div>`}
        </div>
      `;

      boxContent.appendChild(card('Target Quý', '', inner));
    });

    if (!canEdit) return;
    document.querySelectorAll('[data-add-month]').forEach(btn => {
      btn.onclick = () => {
        const parentId = btn.getAttribute('data-add-month');
        const parent = state.items.find(x => x.id === parentId);
        openModal(`Thêm target Tháng (KV: ${parent.area})`, modalMonthForm(parent), async () => {
          const month = Number(document.getElementById('mMonth').value);
          const line = document.getElementById('mLine').value.trim();
          const title = document.getElementById('mTitle').value.trim();
          const metric = document.getElementById('mMetric').value.trim();
          const target = document.getElementById('mTarget').value;
          const unit = document.getElementById('mUnit').value.trim();
          const note = document.getElementById('mNote').value.trim();
          await api('/api/plan/month', { method: 'POST', body: JSON.stringify({ parentId, month, line, title, metric, target, unit, note }) });
        });
      };
    });
  }

  function renderMonth() {
    const q = quarterOfMonth(state.month);
    const months = state.items.filter(t => t.level === 'month' && Number(t.month) === state.month && Number(t.quarter) === q);

    boxContent.appendChild(card(
      `Tháng ${state.month}/${state.year} (tạo target Tuần)`,
      `Q${q}`,
      `<div class="muted">Tháng tự render target đã tạo ở chế độ <b>Quý</b>. Trong từng target Tháng, bạn chẻ xuống target Tuần (ISO week).</div>`
    ));

    if (!months.length) {
      boxContent.appendChild(card('Chưa có target tháng', '', `<div class="muted">Hãy qua chế độ <b>Quý</b> để tạo target tháng trước.</div>`));
      return;
    }

    months.forEach(mt => {
      const weeks = state.items.filter(w => w.level === 'week' && String(w.parentId) === String(mt.id));
      const inner = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
          <div class="pl-badge">KV: ${escapeHtml(mt.area)} • Line: ${escapeHtml(mt.line)}</div>
          ${canEdit ? `<button class="plan-btn" data-add-week="${mt.id}">+ Thêm target Tuần</button>` : ''}
        </div>
        ${rowHtml(mt, `${btnEdit(mt)}${btnDel(mt)}`)}
        <div class="pl-sublist pl-indent">
          <div class="muted"><b>Tuần</b> (ISO Week):</div>
          ${weeks.length ? weeks.map(w => rowHtml(w, `${btnEdit(w)}${btnDel(w)}`)).join('') : `<div class="muted">Chưa có target tuần.</div>`}
        </div>
      `;
      boxContent.appendChild(card('Target Tháng', '', inner));
    });

    if (!canEdit) return;
    document.querySelectorAll('[data-add-week]').forEach(btn => {
      btn.onclick = () => {
        const parentId = btn.getAttribute('data-add-week');
        openModal('Thêm target Tuần', modalWeekForm(), async () => {
          const isoYear = Number(document.getElementById('mIsoYear').value);
          const isoWeek = Number(document.getElementById('mIsoWeek').value);
          const title = document.getElementById('mTitle').value.trim();
          const metric = document.getElementById('mMetric').value.trim();
          const target = document.getElementById('mTarget').value;
          const unit = document.getElementById('mUnit').value.trim();
          const note = document.getElementById('mNote').value.trim();
          await api('/api/plan/week', { method: 'POST', body: JSON.stringify({ parentId, isoYear, isoWeek, title, metric, target, unit, note }) });
        });
      };
    });
  }

  function renderWeek() {
    const q = quarterOfMonth(state.month);
    const monthTargets = state.items.filter(t => t.level === 'month' && Number(t.month) === state.month && Number(t.quarter) === q);
    const weekTargets = state.items.filter(t => t.level === 'week' && Number(t.month) === state.month && Number(t.quarter) === q);

    boxContent.appendChild(card(
      `Tuần trong Tháng ${state.month}/${state.year} (tạo target Ngày)`,
      `W: ${weekTargets.length}`,
      `<div class="muted"></div>`
    ));

    if (!monthTargets.length) {
      boxContent.appendChild(card('Chưa có target tháng', '', `<div class="muted">Hãy qua chế độ <b>Quý</b>/<b>Tháng</b> để tạo target tháng/tuần trước.</div>`));
      return;
    }

    // group weeks by parent month
    monthTargets.forEach(mt => {
      const weeks = state.items.filter(w => w.level === 'week' && String(w.parentId) === String(mt.id));
      const innerWeeks = weeks.length
        ? weeks.map(w => {
          const days = state.items.filter(d => d.level === 'day' && String(d.parentId) === String(w.id));
          return `
              <div class="pl-card" style="border-style:dashed;">
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
                  <div class="pl-badge">W${String(w.isoWeek).padStart(2, '0')}/${w.isoYear}</div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    ${canEdit ? `<button class="plan-btn" data-add-day="${w.id}">+ Thêm target Ngày</button>` : ''}
                  </div>
                </div>
                ${rowHtml(w, `${btnEdit(w)}${btnDel(w)}`)}
                <div class="pl-sublist pl-indent">
                  <div class="muted"><b>Ngày</b>:</div>
                  ${days.length ? days.map(d => rowHtml(d, `${btnEdit(d)}${btnDel(d)}`)).join('') : `<div class="muted">Chưa có target ngày.</div>`}
                </div>
              </div>
            `;
        }).join('')
        : `<div class="muted">Chưa có target tuần cho tháng này. Hãy qua chế độ <b>Tháng</b> để thêm target tuần.</div>`;

      const inner = `
        <div class="pl-badge" style="margin-bottom:10px;">KV: ${escapeHtml(mt.area)} • Line: ${escapeHtml(mt.line)}</div>
        ${innerWeeks}
      `;
      boxContent.appendChild(card(`Line ${mt.line} • Tháng ${mt.month}`, '', inner));
    });

    if (!canEdit) return;
    document.querySelectorAll('[data-add-day]').forEach(btn => {
      btn.onclick = () => {
        const parentId = btn.getAttribute('data-add-day');
        openModal('Thêm target Ngày', modalDayForm(), async () => {
          const date = document.getElementById('mDate').value.trim();
          const title = document.getElementById('mTitle').value.trim();
          const metric = document.getElementById('mMetric').value.trim();
          const target = document.getElementById('mTarget').value;
          const unit = document.getElementById('mUnit').value.trim();
          const note = document.getElementById('mNote').value.trim();
          await api('/api/plan/day', { method: 'POST', body: JSON.stringify({ parentId, date, title, metric, target, unit, note }) });
        });
      };
    });
  }


  // tabs
  tabBtnPlan && (tabBtnPlan.onclick = () => planSetTab('plan', { push: true }));
  tabBtnCharts && (tabBtnCharts.onclick = () => planSetTab('charts', { push: true }));

  // Re-draw charts on resize (when tab charts)
  let _rz;
  window.addEventListener('resize', () => {
    if (state.tab !== 'charts') return;
    clearTimeout(_rz);
    _rz = setTimeout(() => renderCharts(), 120);
  });


  // ------------------------------
  // Events
  // ------------------------------
  elYear.onchange = () => { state.year = Number(elYear.value); load(); };
  elQuarter.onchange = () => { state.quarter = Number(elQuarter.value); render(); };
  elMonth.onchange = () => { state.month = Number(elMonth.value); render(); };

  elView.onchange = () => {
    state.view = elView.value;
    // sync quarter by month (useful for switching)
    if (state.view !== 'quarter') {
      state.quarter = quarterOfMonth(state.month);
      elQuarter.value = String(state.quarter);
    }
    setViewUi();
    render();
    if (state.tab === 'charts') renderCharts();
  };

  btnRefresh.onclick = load;

  // init
  state.quarter = quarterOfMonth(state.month);
  elQuarter.value = String(state.quarter);
  setViewUi();
  await load();
  setTab('charts');
  planSetTab(planSlugFromPath(), { push: false });
  window.addEventListener("popstate", () => planSetTab(planSlugFromPath(), { push: false }));

}

// expose for menu loader
window.initPlan = initPlan;
