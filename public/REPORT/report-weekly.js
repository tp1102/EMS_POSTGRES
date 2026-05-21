(function () {
  const $ = (id) => document.getElementById(id);
  const LE_OK_THRESHOLD = 96.75;

  function dom() {
    return {
      toast: $('repToast'),

      // top picker
      wStartText: $('repWeekStartText'),
      wRangeText: $('repWeekRange'),
      wLabel: $('repWeekLabel'),
      wAnchor: $('repWeekAnchor'),

      btnPrev: $('repWeekPrev'),
      btnNext: $('repWeekNext'),
      btnReload: $('repWeekReload'),

      // // sidebar
      // btnUp: $('repWeekUp'),
      // btnDown: $('repWeekDown'),
      // weekList: $('repWeekList'),

      // meta
      weekMeta: $('repWeekMeta'),

      // admin supervisor
      supervisorField: $('repSupervisorField'),
      supervisor: $('repSupervisor'),

      // KPIs
      kpiAvgLe: $('kpiAvgLe'),
      kpiAvgEpl: $('kpiAvgEpl'),
      kpiProducing: $('kpiProducing'),
      kpiFail: $('kpiFail'),
      kpiDowntime: $('kpiDowntime'),
      kpiFreq: $('kpiFreq'),

      // chart notes
      trendNote: $('repTrendNote'),
      downNote: $('repDownNote'),
      failNote: $('repFailNote'),

      // charts
      cTrend: $('repWeekTrendChart'),
      cDown: $('repWeekDownChart'),
      cFail: $('repWeekFailChart'),

      // tables
      topLinesBody: $('repTopLinesBody'),
      topReasons: $('repTopReasons'),
    };
  }

  // ===== state =====
  let inited = false;
  let me = null;
  let role = null;

  const dailyCache = new Map(); // key = `${sid}|${dateISO}`
  let weekStart = isoWeekStart(new Date());

  // ===== helpers =====
  function toastMsg(msg, type = 'ok') {
    const { toast } = dom();
    if (!toast) return;
    toast.textContent = msg;
    toast.className = `rep-toast ${type}`;
    toast.style.opacity = '1';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (toast.style.opacity = '0'), 2400);
  }

  async function api(url, opt = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) },
      ...opt
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data?.error || data?.message || 'Lỗi';
      throw new Error(err);
    }
    return data;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function toISODate(d) {
    const x = new Date(d);
    return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
  }

  function fmtDDMMYYYY(d) {
    const x = new Date(d);
    return `${pad2(x.getDate())}/${pad2(x.getMonth() + 1)}/${x.getFullYear()}`;
  }

  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + Number(n || 0));
    return x;
  }

  function isoWeekStart(d) {
    const x = new Date(d);
    const day = x.getDay(); // 0..6 (Sun..Sat)
    const diff = (day === 0 ? -6 : 1 - day); // Monday
    const m = addDays(x, diff);
    m.setHours(0, 0, 0, 0);
    return addDays(m, -1);
  }

  function isoWeekNumber(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() + 3 - ((x.getDay() + 6) % 7));
    const week1 = new Date(x.getFullYear(), 0, 4);
    return 1 + Math.round(((x - week1) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
  }

  function weekRange(start) {
    const s = new Date(start);
    const e = addDays(s, 6);
    return { start: s, end: e };
  }

  function selectedSupervisorId() {
    const { supervisor } = dom();
    if (role === 'admin') return String(supervisor?.value || '').trim();
    return String(me?.id || '').trim();
  }

  function fmtWho() {
    const { supervisor } = dom();
    if (role === 'admin') return supervisor?.selectedOptions?.[0]?.textContent || '—';
    return me?.fullName || me?.username || '—';
  }

  function numOrNull(x) {
    const s = String(x ?? '').trim();
    if (!s) return null;
    const v = Number(s);
    return isFinite(v) ? v : null;
  }

  function sumExplain(rows, key) {
    const arr = Array.isArray(rows) ? rows : [];
    return arr.reduce((acc, r) => {
      const v = Number(String(r?.[key] ?? '').trim());
      return acc + (isFinite(v) ? v : 0);
    }, 0);
  }

  // ===== fetch daily (cached) =====
  async function fetchDailyReport(dateISO) {
    const sid = selectedSupervisorId();
    const key = `${sid}|${dateISO}`;
    if (dailyCache.has(key)) return dailyCache.get(key);

    let p;
    if (role === 'admin') {
      if (!sid) throw new Error('Chưa chọn giám sát');
      if (sid === '__all__') {
        p = api(`/api/admin/report/daily-all?date=${encodeURIComponent(dateISO)}`).then(d => d.report || null);
      } else {
        p = api(`/api/admin/report/daily?date=${encodeURIComponent(dateISO)}&supervisorId=${encodeURIComponent(sid)}`).then(d => d.report || null);
      }
    } else {
      p = api(`/api/supervisor/report/daily?date=${encodeURIComponent(dateISO)}`).then(d => d.report || null);
    }

    dailyCache.set(key, p);
    return p;
  }

  // ===== aggregate =====
  function buildWeekDates(start) {
    const s = new Date(start);
    return Array.from({ length: 7 }).map((_, i) => addDays(s, i));
  }

  function aggregateWeek(reports, dates) {
    const perDay = dates.map((d, i) => {
      const rep = reports[i];
      const items = Array.isArray(rep?.items) ? rep.items : [];

      const producing = items.filter(it => numOrNull(it?.le) != null && numOrNull(it?.epl) != null);
      const leVals = producing.map(it => Number(it.le)).filter(isFinite);
      const eplVals = producing.map(it => Number(it.epl)).filter(isFinite);

      const avgLe = leVals.length ? leVals.reduce((a, b) => a + b, 0) / leVals.length : null;
      const avgEpl = eplVals.length ? eplVals.reduce((a, b) => a + b, 0) / eplVals.length : null;

      const failCount = producing.filter(it => Number(it.le) < LE_OK_THRESHOLD).length;
      const downtime = items.reduce((acc, it) => acc + sumExplain(it?.explainRows, 'stopMinutes'), 0);
      const freq = items.reduce((acc, it) => acc + sumExplain(it?.explainRows, 'frequency'), 0);

      return { date: new Date(d), producingCount: producing.length, avgLe, avgEpl, failCount, downtime, freq, items };
    });

    const totalProducing = perDay.reduce((a, x) => a + x.producingCount, 0);
    const weightedAvg = (key) => {
      const num = perDay.reduce((acc, x) => {
        if (x[key] == null) return acc;
        return acc + x[key] * (x.producingCount || 0);
      }, 0);
      return totalProducing ? (num / totalProducing) : null;
    };

    const weekAvgLe = weightedAvg('avgLe');
    const weekAvgEpl = weightedAvg('avgEpl');

    const totalFail = perDay.reduce((a, x) => a + x.failCount, 0);
    const totalDown = perDay.reduce((a, x) => a + x.downtime, 0);
    const totalFreq = perDay.reduce((a, x) => a + x.freq, 0);

    // per-line
    const lineMap = new Map();
    perDay.forEach((d) => {
      d.items.forEach((it) => {
        const line = String(it?.line || '').trim();
        if (!line) return;

        if (!lineMap.has(line)) lineMap.set(line, { line, le: [], epl: [], downtime: 0, failDays: 0 });
        const st = lineMap.get(line);

        const le = numOrNull(it?.le);
        const epl = numOrNull(it?.epl);
        if (le != null && epl != null) {
          st.le.push(le);
          st.epl.push(epl);
          if (le < LE_OK_THRESHOLD) st.failDays += 1;
        }
        st.downtime += sumExplain(it?.explainRows, 'stopMinutes');
      });
    });

    const linesAgg = Array.from(lineMap.values()).map(x => ({
      line: x.line,
      avgLe: x.le.length ? x.le.reduce((a, b) => a + b, 0) / x.le.length : null,
      avgEpl: x.epl.length ? x.epl.reduce((a, b) => a + b, 0) / x.epl.length : null,
      downtime: x.downtime,
      failDays: x.failDays
    }));

    // reasons
    const reasonCount = new Map();
    perDay.forEach(d => {
      d.items.forEach(it => {
        (Array.isArray(it?.explainRows) ? it.explainRows : []).forEach(r => {
          const reason = String(r?.reason || '').trim().replace(/\s+/g, ' ');
          if (!reason) return;
          reasonCount.set(reason, (reasonCount.get(reason) || 0) + 1);
        });
      });
    });

    const topReasons = Array.from(reasonCount.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([reason, count]) => ({ reason, count }));

    return { perDay, weekAvgLe, weekAvgEpl, totalProducing, totalFail, totalDown, totalFreq, linesAgg, topReasons };
  }

  // ===== charts (giữ nguyên) =====
  function fitCanvas(canvas, cssH = 280) {
    if (!canvas) return { w: 0, h: 0, dpr: 1 };
    const parent = canvas.parentElement;
    const w = Math.max(320, Math.floor(parent?.clientWidth || canvas.clientWidth || 640));
    const h = Math.max(220, Math.floor(cssH));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    return { w, h, dpr };
  }

  function clearBg(ctx, w, h, dpr) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }

  function drawGrid(ctx, padL, padT, plotW, plotH, ticks = 4) {
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    for (let i = 0; i <= ticks; i++) {
      const y = padT + (plotH * i / ticks);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
    }
  }

  function drawTrend(perDay) {
    const { cTrend, trendNote } = dom();
    if (!cTrend) return;

    const { w, h, dpr } = fitCanvas(cTrend, 300);
    const ctx = cTrend.getContext('2d');
    if (!ctx) return;
    clearBg(ctx, w, h, dpr);

    const padL = 36, padR = 46, padT = 14, padB = 40;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    drawGrid(ctx, padL, padT, plotW, plotH, 4);

    const xs = perDay.map((_, i) => padL + (plotW * (i / 6)));

    const leVals = perDay.map(d => d.avgLe);
    const eplVals = perDay.map(d => d.avgEpl).filter(v => v != null);
    let eplMax = Math.max(...(eplVals.length ? eplVals : [0]));
    if (!isFinite(eplMax) || eplMax <= 0) eplMax = 40;
    eplMax = Math.max(40, Math.ceil(eplMax));

    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.fillStyle = '#64748b';

    for (let i = 0; i <= 4; i++) {
      const v = Math.round(100 * (1 - i / 4));
      const y = padT + plotH * i / 4;
      ctx.fillText(String(v), 8, y + 4);
    }

    for (let i = 0; i <= 4; i++) {
      const v = (eplMax * (1 - i / 4));
      const y = padT + plotH * i / 4;
      ctx.textAlign = 'left';
      ctx.fillText(String(Math.round(v)), padL + plotW + 8, y + 4);
      ctx.textAlign = 'start';
    }

    ctx.fillStyle = '#0f172a';
    perDay.forEach((_, i) => {
      const txt = ['CN','T2','T3','T4','T5','T6','T7'][i];
      ctx.textAlign = 'center';
      ctx.fillText(txt, xs[i], padT + plotH + 26);
      ctx.textAlign = 'start';
    });

    const yThr = padT + plotH - (plotH * (LE_OK_THRESHOLD / 100));
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = 'rgba(239, 68, 68, .85)';
    ctx.beginPath();
    ctx.moveTo(padL, yThr);
    ctx.lineTo(padL + plotW, yThr);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    leVals.forEach((v, i) => {
      if (v == null) return;
      const y = padT + plotH - (plotH * (v / 100));
      if (i === 0 || leVals.slice(0, i).every(x => x == null)) ctx.moveTo(xs[i], y);
      else ctx.lineTo(xs[i], y);
    });
    ctx.stroke();

    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    perDay.forEach((d, i) => {
      const v = d.avgEpl;
      if (v == null) return;
      const y = padT + plotH - (plotH * (v / eplMax));
      if (i === 0 || perDay.slice(0, i).every(x => x.avgEpl == null)) ctx.moveTo(xs[i], y);
      else ctx.lineTo(xs[i], y);
    });
    ctx.stroke();

    perDay.forEach((d, i) => {
      if (d.avgLe != null) {
        const y = padT + plotH - (plotH * (d.avgLe / 100));
        ctx.fillStyle = '#2563eb';
        ctx.beginPath(); ctx.arc(xs[i], y, 3, 0, Math.PI * 2); ctx.fill();
      }
      if (d.avgEpl != null) {
        const y = padT + plotH - (plotH * (d.avgEpl / eplMax));
        ctx.fillStyle = '#22c55e';
        ctx.beginPath(); ctx.arc(xs[i], y, 3, 0, Math.PI * 2); ctx.fill();
      }
    });

    if (trendNote) trendNote.textContent = `Ngưỡng LE: ${LE_OK_THRESHOLD} | EPL max: ${eplMax}`;
  }

  function drawBars(canvas, perDay, getVal, noteEl, noteFmt, cssH = 260) {
    if (!canvas) return;
    const { w, h, dpr } = fitCanvas(canvas, cssH);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    clearBg(ctx, w, h, dpr);

    const padL = 36, padR = 16, padT = 14, padB = 40;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    drawGrid(ctx, padL, padT, plotW, plotH, 4);

    const vals = perDay.map(getVal).map(v => (isFinite(v) ? Number(v) : 0));
    const maxV = Math.max(1, ...vals);

    const groupW = plotW / 7;
    const barW = Math.max(10, Math.min(34, groupW * 0.55));

    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.fillStyle = '#0f172a';

    perDay.forEach((_, i) => {
      const x = padL + groupW * (i + 0.5);
      const txt = ['CN','T2','T3','T4','T5','T6','T7'][i];
      ctx.textAlign = 'center';
      ctx.fillText(txt, x, padT + plotH + 26);
    });
    ctx.textAlign = 'start';

    vals.forEach((v, i) => {
      const xC = padL + groupW * (i + 0.5);
      const hBar = Math.max(0, plotH * (v / maxV));
      const x = xC - barW / 2;
      const y = padT + plotH - hBar;

      ctx.fillStyle = '#0ea5e9';
      if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, barW, hBar, 8); ctx.fill(); }
      else ctx.fillRect(x, y, barW, hBar);

      ctx.fillStyle = '#64748b';
      ctx.font = '11px system-ui, -apple-system, Segoe UI, Roboto, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.round(v)), xC, Math.max(padT + 4, y - 8));
      ctx.textAlign = 'start';
    });

    if (noteEl) noteEl.textContent = noteFmt ? noteFmt(maxV) : `Max: ${Math.round(maxV)}`;
  }

  // ===== tables =====
  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderTopLines(linesAgg) {
    const { topLinesBody } = dom();
    if (!topLinesBody) return;
    topLinesBody.innerHTML = '';

    const rows = (Array.isArray(linesAgg) ? linesAgg : [])
      .sort((a, b) => {
        const fd = (b.failDays || 0) - (a.failDays || 0);
        if (fd !== 0) return fd;
        const leA = (a.avgLe == null ? 999 : a.avgLe);
        const leB = (b.avgLe == null ? 999 : b.avgLe);
        if (leA !== leB) return leA - leB;
        return (b.downtime || 0) - (a.downtime || 0);
      })
      .slice(0, 10);

    rows.forEach(r => {
      const tr = document.createElement('tr');
      tr.classList.toggle('repw-rowBad', r.avgLe != null && r.avgLe < LE_OK_THRESHOLD);
      tr.innerHTML = `
        <td><div class="rep-line">L${escapeHtml(r.line)}</div></td>
        <td>${r.avgLe == null ? '—' : r.avgLe.toFixed(2)}</td>
        <td>${r.avgEpl == null ? '—' : r.avgEpl.toFixed(2)}</td>
        <td>${Math.round(r.downtime || 0)} phút</td>
        <td>${String(r.failDays || 0)}</td>
      `;
      topLinesBody.appendChild(tr);
    });

    if (!rows.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="5" style="color:#64748b;font-weight:800;">Không có dữ liệu tuần.</td>`;
      topLinesBody.appendChild(tr);
    }
  }

  function renderTopReasons(topReasons) {
    const { topReasons: elTop } = dom();
    if (!elTop) return;
    elTop.innerHTML = '';

    const rows = Array.isArray(topReasons) ? topReasons : [];
    if (!rows.length) {
      elTop.innerHTML = `<div class="repw-miniEmpty">Không có giải trình trong tuần.</div>`;
      return;
    }

    rows.forEach((r, i) => {
      const div = document.createElement('div');
      div.className = 'repw-miniItem';
      div.innerHTML = `
        <div class="n">${String(i + 1).padStart(2, '0')}</div>
        <div class="txt">${escapeHtml(r.reason)}</div>
        <div class="c">${r.count}</div>
      `;
      elTop.appendChild(div);
    });
  }

  // ===== week UI =====
  function renderWeekHeader() {
    const { wStartText, wRangeText, wLabel, wAnchor, weekMeta } = dom();
    const { start, end } = weekRange(weekStart);
    const monday = addDays(start, 1);
    const wn = isoWeekNumber(monday);

    if (wLabel) wLabel.textContent = `W${wn} · ${monday.getFullYear()}`;
    if (wAnchor) wAnchor.value = toISODate(start);

    if (wStartText) wStartText.textContent = toISODate(start);
    if (wRangeText) wRangeText.textContent = `${fmtDDMMYYYY(start)} – ${fmtDDMMYYYY(end)}`;

    if (weekMeta) weekMeta.textContent =
      `${toISODate(start)} → ${toISODate(end)} · ${fmtWho()} · LE ngưỡng: ${LE_OK_THRESHOLD}`;
  }

  function renderWeekList() {
    const { weekList } = dom();
    if (!weekList) return;

    weekList.innerHTML = '';
    const base = new Date(weekStart);

    for (let i = -5; i <= 5; i++) {
      const ws = addDays(base, i * 7);
      const { start, end } = weekRange(ws);
      const wn = isoWeekNumber(ws);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'repw-weekItem' + (i === 0 ? ' is-active' : '');
      btn.innerHTML = `
        <div class="a">W${wn}</div>
        <div class="b">${fmtDDMMYYYY(start)} – ${fmtDDMMYYYY(end)}</div>
      `;
      btn.addEventListener('click', () => {
        weekStart = isoWeekStart(ws);
        refresh();
      });
      weekList.appendChild(btn);
    }
  }

  function shiftWeek(deltaWeeks) {
    weekStart = isoWeekStart(addDays(weekStart, deltaWeeks * 7));
    refresh();
  }

  async function loadWeek() {
    const d = dom();

    renderWeekHeader();
    // renderWeekList();

    const sid = selectedSupervisorId();
    if (role === 'admin' && !sid) {
      toastMsg('Chưa chọn giám sát', 'warn');
      return;
    }

    const dates = buildWeekDates(weekStart);
    const dateISOs = dates.map(toISODate);

    try {
      toastMsg('Đang tải dữ liệu tuần...', 'ok');

      const settled = await Promise.allSettled(dateISOs.map(fetchDailyReport));
      const reports = settled.map(s => (s.status === 'fulfilled' ? s.value : null));
      const missing = settled.filter(s => s.status !== 'fulfilled').length;

      const agg = aggregateWeek(reports, dates);

      if (missing) toastMsg(`Thiếu dữ liệu ${missing}/7 ngày (tự bỏ qua)`, 'warn');

      d.kpiAvgLe && (d.kpiAvgLe.textContent = agg.weekAvgLe == null ? '—' : agg.weekAvgLe.toFixed(2));
      d.kpiAvgEpl && (d.kpiAvgEpl.textContent = agg.weekAvgEpl == null ? '—' : agg.weekAvgEpl.toFixed(2));
      d.kpiProducing && (d.kpiProducing.textContent = String(agg.totalProducing || 0));
      d.kpiFail && (d.kpiFail.textContent = String(agg.totalFail || 0));
      d.kpiDowntime && (d.kpiDowntime.textContent = `${Math.round(agg.totalDown || 0)}`);
      d.kpiFreq && (d.kpiFreq.textContent = `${Math.round(agg.totalFreq || 0)}`);

      drawTrend(agg.perDay);
      drawBars(d.cDown, agg.perDay, x => x.downtime, d.downNote, m => `Max: ${Math.round(m)} phút`);
      drawBars(d.cFail, agg.perDay, x => x.failCount, d.failNote, m => `Max: ${Math.round(m)} line`);

      renderTopLines(agg.linesAgg);
      renderTopReasons(agg.topReasons);

      toastMsg('Đã tải xong', 'ok');
    } catch (e) {
      d.kpiAvgLe && (d.kpiAvgLe.textContent = '—');
      d.kpiAvgEpl && (d.kpiAvgEpl.textContent = '—');
      d.kpiProducing && (d.kpiProducing.textContent = '0');
      d.kpiFail && (d.kpiFail.textContent = '0');
      d.kpiDowntime && (d.kpiDowntime.textContent = '0');
      d.kpiFreq && (d.kpiFreq.textContent = '0');

      d.trendNote && (d.trendNote.textContent = '—');
      d.downNote && (d.downNote.textContent = '—');
      d.failNote && (d.failNote.textContent = '—');

      renderTopLines([]);
      renderTopReasons([]);

      toastMsg(`Chưa có dữ liệu (${e.message})`, 'warn');
    }
  }

  function refresh() {
    const { wRangeText } = dom();
    if (!wRangeText) return;
    loadWeek().catch(err => toastMsg(err.message || 'Lỗi', 'bad'));
  }

  // ===== admin =====
  async function loadMe() {
    const data = await api('/api/me');
    me = data.user;
    role = me?.role;
    if (!role) throw new Error('Chưa đăng nhập');
  }

  async function loadSupervisorsIfAdmin() {
    const d = dom();
    if (role !== 'admin') return;

    const data = await api('/api/admin/report/supervisors');
    const supervisors = Array.isArray(data.supervisors) ? data.supervisors : [];

    d.supervisorField && (d.supervisorField.style.display = '');
    if (!d.supervisor) return;

    d.supervisor.innerHTML = '';

    const optAll = document.createElement('option');
    optAll.value = '__all__';
    optAll.textContent = 'Tất cả line';
    d.supervisor.appendChild(optAll);

    supervisors.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `${s.fullName || s.username || s.id} (${s.lines || ''})`;
      d.supervisor.appendChild(opt);
    });

    if (supervisors.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Không có giám sát';
      d.supervisor.appendChild(opt);
    }
  }

  // ===== public API =====
  async function init() {
    if (inited) return;
    if (!$('repWeekRange') && !$('repWeekStartText')) return;

    inited = true;
    await loadMe();
    await loadSupervisorsIfAdmin();
    wireEvents();

    const nav = document.getElementById('repWeekNav');
    if (nav) nav.remove();

    const dISO = $('repDate')?.value;
    if (dISO) setWeekFromDateISO(dISO, { refresh: false });
    else {
      renderWeekHeader();
    }
  }

  function setWeekFromDateISO(dateISO, opt = { refresh: true }) {
    if (!dateISO) return;
    const d = new Date(dateISO);
    if (isNaN(d.getTime())) return;

    weekStart = isoWeekStart(d);
    renderWeekHeader();
    // renderWeekList();
    if (opt?.refresh) refresh();
  }

  function wireEvents() {
    const d = dom();

    d.btnPrev?.addEventListener('click', () => shiftWeek(-1));
    d.btnNext?.addEventListener('click', () => shiftWeek(1));
    d.btnReload?.addEventListener('click', () => refresh());

    // d.btnUp?.addEventListener('click', () => shiftWeek(1));
    // d.btnDown?.addEventListener('click', () => shiftWeek(-1));

    d.supervisor?.addEventListener('change', () => {
      dailyCache.clear();
      refresh();
    });

    let raf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => refresh());
    }, { passive: true });
  }

  window.ReportWeekly = { init, refresh, setWeekFromDateISO };
})();
