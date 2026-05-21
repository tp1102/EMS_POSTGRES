// Admin Tasks UI (weekly)
(function () {
  const $ = (q) => document.querySelector(q);
  const $$ = (q) => [...document.querySelectorAll(q)];

  // ------------------------------
  // Chart.js (local) loader + charts
  // ------------------------------
  function loadScriptOnce(src, id) {
    return new Promise((resolve, reject) => {
      if (id && document.getElementById(id)) return resolve();
      const s = document.createElement('script');
      if (id) s.id = id;
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Không thể tải ${src}`));
      document.head.appendChild(s);
    });
  }

  async function ensureChartJs() {
    if (window.Chart) return;
    await loadScriptOnce('/public/lib/chart.umd.min.js', 'chartjs-umd');
  }

  const CH = {
    role: null,
    donut: null,
    priority: null,
    line: null,
    dow: null,
    shift: null,
    trend: null,
    assignee: null,
  };

  // Trend mode (Day / Week)
  let TREND_MODE = 'day';

  // Cache tasks of weeks for week-trend (key: weekStart YYYY-MM-DD)
  const WEEK_CACHE = new Map();

  const COLORS = {
    done: 'rgba(22,163,74,.85)',
    open: 'rgba(245,158,11,.85)',
    overdue: 'rgba(239,68,68,.85)',
    cancel: 'rgba(100,116,139,.75)',
    doneLate: 'rgba(249,115,22,.88)',
    assigned: 'rgba(43,110,242,.85)',
  };

  const centerTextPlugin = {
    id: 'centerText',
    afterDraw(chart, args, opts) {
      if (!opts || !opts.text) return;
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      const cx = (chartArea.left + chartArea.right) / 2;
      const cy = (chartArea.top + chartArea.bottom) / 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = opts.color || '#111827';
      ctx.font = `900 ${opts.fontSize || 22}px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial`;
      ctx.fillText(String(opts.text), cx, cy - 6);
      if (opts.subText) {
        ctx.fillStyle = opts.subColor || 'rgba(0,0,0,.55)';
        ctx.font = `700 ${opts.subFontSize || 12}px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial`;
        ctx.fillText(String(opts.subText), cx, cy + 16);
      }
      ctx.restore();
    }
  };

  function ctxOf(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    return el.getContext('2d');
  }

  function initChartsIfNeeded() {
    if (!window.Chart) return;

    // 1) Role stacked bar
    if (!CH.role && ctxOf('dashRoleChart')) {
      CH.role = new Chart(ctxOf('dashRoleChart'), {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' }, tooltip: { mode: 'index', intersect: false } },
          scales: {
            x: { stacked: true, grid: { display: false } },
            y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } },
          }
        }
      });
    }

    // 2) Completion donut
    if (!CH.donut && ctxOf('dashDonutChart')) {
      CH.donut = new Chart(ctxOf('dashDonutChart'), {
        type: 'doughnut',
        plugins: [centerTextPlugin],
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '70%',
          plugins: {
            legend: { position: 'bottom' },
            centerText: { text: '', subText: 'Hoàn thành' }
          }
        }
      });
    }

    // 3) Priority
    if (!CH.priority && ctxOf('dashPriorityChart')) {
      CH.priority = new Chart(ctxOf('dashPriorityChart'), {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: { intersect: false } },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, ticks: { precision: 0 } },
          }
        }
      });
    }

    // 4) Lines (horizontal)
    if (!CH.line && ctxOf('dashLineChart')) {
      CH.line = new Chart(ctxOf('dashLineChart'), {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: { intersect: false } },
          scales: {
            x: { beginAtZero: true, ticks: { precision: 0 } },
            y: { grid: { display: false } },
          }
        }
      });
    }

    // 5) DOW
    if (!CH.dow && ctxOf('dashDowChart')) {
      CH.dow = new Chart(ctxOf('dashDowChart'), {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, ticks: { precision: 0 } },
          }
        }
      });
    }

    // 5.5) Shift stacked
    if (!CH.shift && ctxOf('dashShiftChart')) {
      CH.shift = new Chart(ctxOf('dashShiftChart'), {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' }, tooltip: { mode: 'index', intersect: false } },
          scales: {
            x: { stacked: true, beginAtZero: true, ticks: { precision: 0 } },
            y: { stacked: true, grid: { display: false } },
          }
        }
      });
    }

    // 5.6) Trend
    if (!CH.trend && ctxOf('dashTrendChart')) {
      CH.trend = new Chart(ctxOf('dashTrendChart'), {
        type: 'line',
        data: { labels: [], datasets: [] },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' }, tooltip: { intersect: false } },
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, ticks: { precision: 0 } },
          }
        }
      });
    }

    // Assignees (horizontal stacked)
    if (!CH.assignee && ctxOf('dashAssigneeChart')) {
      CH.assignee = new Chart(ctxOf('dashAssigneeChart'), {
        type: 'bar',
        data: { labels: [], datasets: [] },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' }, tooltip: { mode: 'index', intersect: false } },
          scales: {
            x: { stacked: true, beginAtZero: true, ticks: { precision: 0 } },
            y: { stacked: true, grid: { display: false } },
          }
        }
      });
    }
  }

  function mondayOfWeek(d) {
    const x = new Date(d);
    const day = x.getDay();
    const diff = (day === 0 ? -6 : 1 - day);
    x.setDate(x.getDate() + diff);
    x.setHours(0, 0, 0, 0);
    return x;
  }
  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }
  function fmtISODate(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function isoWeekKeyFromDate(date) {
    // ISO week key: YYYY-Www (local date, but ISO calculation)
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function dueDateKey(t) {
    if (!t?.due) return null;
    const d = new Date(t.due);
    if (!Number.isFinite(d.getTime())) return null;
    return fmtISODate(d);
  }

  function getLastNWeekStarts(selectedWeekStartISO, n = 6) {
    // Returns weekStart ISO dates from oldest -> newest
    const base = new Date(selectedWeekStartISO);
    base.setHours(0, 0, 0, 0);
    const arr = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(d.getDate() - i * 7);
      arr.push(fmtISODate(d));
    }
    return arr;
  }

  // --- ISO week helpers for <input type="week"> (YYYY-Www) ---
  function isoToWeekValue(date = new Date()) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = d.getUTCDay() || 7; // 1..7
    d.setUTCDate(d.getUTCDate() + 4 - day); // move to Thursday
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
  }

  function weekValueToMondayISO(weekValue) {
    // weekValue: "2025-W50"
    const [yStr, wStr] = String(weekValue || "").split("-W");
    const y = Number(yStr);
    const w = Number(wStr);
    if (!y || !w) return fmtISODate(mondayOfWeek(new Date()));

    const jan4 = new Date(Date.UTC(y, 0, 4));
    const jan4Day = jan4.getUTCDay() || 7;
    const mondayWeek1 = new Date(jan4);
    mondayWeek1.setUTCDate(jan4.getUTCDate() - (jan4Day - 1));
    const monday = new Date(mondayWeek1);
    monday.setUTCDate(mondayWeek1.getUTCDate() + (w - 1) * 7);
    return monday.toISOString().slice(0, 10);
  }
  function fmtLocalInput(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  async function api(url, opts) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      ...(opts || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function statusBadge(t) {
    const status = String(t.status || "OPEN").toUpperCase();
    const prio = t.priority || "Normal";

    if (status === "CANCELLED") {
      return `<span class="adm-badge"><span class="adm-dot bad"></span>CANCELLED · ${esc(prio)}</span>`;
    }

    if (status === "DONE_LATE") {
      return `<span class="adm-badge"><span class="adm-dot warn"></span>DONE LATE · ${esc(prio)}</span>`;
    }

    const dot = status === "DONE" ? "good" : (prio === "Critical" ? "bad" : "warn");
    return `<span class="adm-badge"><span class="adm-dot ${dot}"></span>${status === "DONE" ? "DONE" : "OPEN"} · ${esc(prio)}</span>`;
  }
  function fmtDue(raw) {
    if (!raw) return "";
    const d = new Date(raw);
    if (!Number.isFinite(d.getTime())) return String(raw); // fallback nếu raw lạ
    return d.toLocaleString("vi-VN", { hour12: false }); // hoặc thêm timeZone nếu muốn cố định
  }
  function rowTemplate(t) {
    const lineShift = `${esc(t.line || "")}${t.shift ? " / " + esc(t.shift) : ""}`;
    const due = t.due ? esc(fmtDue(t.due)) : "";
    const assignee = `${esc(t.assigneeName || "")}`;
    const roleLabel = t.assigneeRole === "supervisor" ? "Giám sát" : (t.assigneeRole === "admin" ? "Admin" : "Nhân viên");

    return `
      <tr data-id="${esc(t.id)}">
        <td>
          <p class="adm-rowtitle">${esc(t.title || "")}</p>
        </td>
        <td>
          <p class="adm-rowtitle">${assignee}</p>
          <p class="adm-rowmeta">${esc(roleLabel)}</p>
        </td>
        <td>
          <p class="adm-rowtitle">${lineShift || "-"}</p>
          <p class="adm-rowmeta">Tuần: ${esc(t.weekStart || "")}</p>
        </td>
        <td>
          <p class="adm-rowtitle">${due || "-"}</p>
          <p class="adm-rowmeta">${t.remindMinutes ? ("Nhắc: " + esc(t.remindMinutes) + "p") : "Nhắc: -"} </p>
        </td>
        <td>${statusBadge(t)}</td>
        <td>
          <div class="adm-actions">
            ${String(t.status || '').toUpperCase() === 'CANCELLED'
        ? `<button class="adm-iconbtn" title="Khôi phục" type="button" data-act="restore">↩</button>`
        : `<button class="adm-iconbtn" title="Toggle hoàn thành" type="button" data-act="toggle">✓</button>
                 <button
  class="adm-iconbtn danger"
  data-act="delete"
  title="Xóa vĩnh viễn"
>🗑</button>
`}
          </div>
        </td>
      </tr>
    `;
  }

  function renderKPIs(tasks) {
    const total = tasks.length;
    const done = tasks.filter((x) => String(x.status).toUpperCase() === "DONE").length;
    const doneLate = tasks.filter((x) => String(x.status).toUpperCase() === "DONE_LATE").length;
    const cancelled = tasks.filter((x) => String(x.status).toUpperCase() === "CANCELLED").length;
    const open = total - done - doneLate - cancelled;

    $("#kpiTotal").textContent = total;
    $("#kpiOpen").textContent = open;
    $("#kpiDone").textContent = done;

    if ($("#kpiDoneLate")) {
      $("#kpiDoneLate").textContent = doneLate;
    }
  }

  function renderWorkload(tasks) {
    const map = new Map();
    for (const t of tasks) {
      const key = String(t.assigneeId || "");
      const cur = map.get(key) || { name: t.assigneeName || key, meta: `${t.assigneeRole || ""}${t.line ? " — " + t.line : ""}`, open: 0, total: 0 };
      cur.total += 1;
      const st = String(t.status).toUpperCase();
      if (!["DONE", "DONE_LATE", "CANCELLED"].includes(st)) cur.open += 1;
      map.set(key, cur);
    }
    const arr = [...map.values()].sort((a, b) => b.open - a.open);
    $("#workloadList").innerHTML = arr
      .map((w) => {
        const dot = w.open === 0 ? "good" : "warn";
        return `
          <div class="adm-mini-item">
            <div>
              <div class="name">${esc(w.name)}</div>
              <div class="meta">${esc(w.meta)}</div>
            </div>
            <span class="adm-badge"><span class="adm-dot ${dot}"></span>${w.open} mở / ${w.total}</span>
          </div>
        `;
      })
      .join("");
  }
  function renderDashboard(tasks, filterState) {
    const dashRoot = document.getElementById('admDashboard');
    if (!dashRoot) return;
    if (!window.Chart) return; // Chart.js chưa load

    initChartsIfNeeded();

    const list = Array.isArray(tasks) ? tasks : [];
    const stOf = (t) => String(t?.status || 'OPEN').toUpperCase();
    const roleOf = (t) => String(t?.assigneeRole || 'employee');
    const prOf = (t) => String(t?.priority || 'Normal');
    const shiftOf = (t) => String(t?.shift || '').trim() || '(No shift)';
    const lineOf = (t) => String(t?.line || '').trim() || '(No line)';

    const now = new Date();
    const setText = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(v);
    };

    // header meta
    const weekPicker = document.getElementById('weekPicker');
    const weekLabel = document.getElementById('weekLabel');
    const dashWeekText = document.getElementById('dashWeekText');
    const dashRangeText = document.getElementById('dashRangeText');
    if (dashWeekText) dashWeekText.textContent = weekPicker?.value ? `Tuần: ${weekPicker.value}` : 'Tuần: —';
    if (dashRangeText) dashRangeText.textContent = weekLabel?.textContent ? `Khoảng: ${weekLabel.textContent}` : 'Khoảng: —';

    // aggregations
    let total = 0, done = 0, doneLate = 0, cancelled = 0, overdue = 0;
    const roleAgg = new Map(); // role -> {DONE, DONE_LATE, OPEN, CANCELLED}
    const prAgg = { Critical: 0, High: 0, Normal: 0 };
    const lineAgg = new Map(); // line -> count
    const dowAgg = [0, 0, 0, 0, 0, 0, 0]; // Mon..Sun by due
    const shiftAgg = new Map(); // shift -> {done, open, overdue}
    const assAgg = new Map(); // assignee key -> agg

    const overdueItems = [];

    for (const t of list) {
      total++;
      const st = stOf(t);
      const role = roleOf(t);
      const pr = prOf(t);
      const line = lineOf(t);
      const shift = shiftOf(t);

      if (st === 'DONE') done++;
      if (st === 'DONE_LATE') doneLate++;
      if (st === 'CANCELLED') cancelled++;

      // role agg
      if (!roleAgg.has(role)) roleAgg.set(role, { DONE: 0, DONE_LATE: 0, OPEN: 0, CANCELLED: 0 });
      roleAgg.get(role)[st] = (roleAgg.get(role)[st] || 0) + 1;

      // priority
      prAgg[pr] = (prAgg[pr] || 0) + 1;

      // line
      lineAgg.set(line, (lineAgg.get(line) || 0) + 1);

      // due / overdue / dow
      const due = t?.due ? new Date(t.due) : null;
      const dueOk = due && Number.isFinite(due.getTime());
      const isOverdue = st === 'OPEN' && dueOk && due.getTime() < now.getTime();
      if (isOverdue) {
        overdue++;
        overdueItems.push({
          title: String(t.title || 'Nhiệm vụ'),
          meta: `${t.assigneeName || ''} • ${t.line || ''}${t.shift ? ' • ' + t.shift : ''} • due: ${due.toLocaleString('vi-VN', { hour12: false })}`,
        });
      }
      if (dueOk && st !== 'CANCELLED') {
        const js = due.getDay(); // 0 Sun..6 Sat
        const idx = js === 0 ? 6 : js - 1; // 0 Mon..6 Sun
        dowAgg[idx] = (dowAgg[idx] || 0) + 1;
      }

      // shift agg (ignore cancelled)
      if (!shiftAgg.has(shift)) shiftAgg.set(shift, { done: 0, doneLate: 0, open: 0, overdue: 0 });
      if (st !== 'CANCELLED') {
        const cur = shiftAgg.get(shift);
        if (st === 'DONE') cur.done++;
        else if (st === 'DONE_LATE') cur.doneLate++;
        else if (isOverdue) cur.overdue++;
        else cur.open++;
      }

      // assignee agg
      const key = String(t.assigneeId || '') || String(t.assigneeName || '');
      if (!assAgg.has(key)) {
        assAgg.set(key, {
          name: t.assigneeName || key,
          meta: `${t.assigneeRole || ''}${t.line ? ' — ' + t.line : ''}`,
          done: 0, doneLate: 0, open: 0, overdue: 0, cancelled: 0, total: 0,
        });
      }
      const a = assAgg.get(key);
      a.total++;
      if (st === 'DONE') a.done++;
      else if (st === 'DONE_LATE') a.doneLate++;
      else if (st === 'CANCELLED') a.cancelled++;
      else if (isOverdue) a.overdue++;
      else a.open++;
    }

    const completed = done + doneLate;
    const open = total - completed - cancelled;
    const openNonOverdue = Math.max(0, open - overdue);
    const denom = Math.max(1, total - cancelled);
    const rate = Math.round((completed / denom) * 100);

    // KPI
    setText('dashTotal', total);
    setText('dashDone', completed);
    setText('dashOpen', open);
    setText('dashCancelled', cancelled);
    setText('dashDoneRate', `Tỷ lệ: ${rate}%`);
    setText('dashOverdue', `Quá hạn: ${overdue}`);

    // Donut legend numbers
    setText('dashDonutDone', done);
    setText('dashDonutOpen', openNonOverdue);
    setText('dashDonutOverdue', overdue);
    setText('dashDonutCancel', cancelled);

    // ----- Charts update -----
    const roleOrder = ['employee', 'supervisor', 'admin'];
    const roleLabel = (r) => (r === 'supervisor' ? 'Giám sát' : (r === 'admin' ? 'Admin' : 'Nhân viên'));
    const roleLabels = roleOrder.filter((r) => roleAgg.has(r)).concat([...roleAgg.keys()].filter(r => !roleOrder.includes(r))).map(roleLabel);
    const roleKeys = roleOrder.filter((r) => roleAgg.has(r)).concat([...roleAgg.keys()].filter(r => !roleOrder.includes(r)));
    if (CH.role) {
      CH.role.data.labels = roleLabels;
      CH.role.data.datasets = [
        { label: 'DONE', data: roleKeys.map(r => (roleAgg.get(r)?.DONE || 0)), backgroundColor: COLORS.done },
        { label: 'DONE_LATE', data: roleKeys.map(r => (roleAgg.get(r)?.DONE_LATE || 0)), backgroundColor: COLORS.doneLate },
        { label: 'OPEN', data: roleKeys.map(r => (roleAgg.get(r)?.OPEN || 0)), backgroundColor: COLORS.open },
        { label: 'CANCELLED', data: roleKeys.map(r => (roleAgg.get(r)?.CANCELLED || 0)), backgroundColor: COLORS.cancel },
      ];
      CH.role.update();
    }

    if (CH.donut) {
      CH.donut.data.labels = ['DONE', 'DONE_LATE', 'OPEN', 'OVERDUE', 'CANCELLED'];
      CH.donut.data.datasets = [{
        data: [done, doneLate, openNonOverdue, overdue, cancelled],
        backgroundColor: [COLORS.done, COLORS.doneLate, COLORS.open, COLORS.overdue, COLORS.cancel],
        borderWidth: 0,
      }];
      CH.donut.options.plugins.centerText.text = `${rate}%`;
      CH.donut.options.plugins.centerText.subText = 'Hoàn thành';
      CH.donut.update();
    }

    if (CH.priority) {
      const labels = ['Critical', 'High', 'Normal'];
      CH.priority.data.labels = labels;
      CH.priority.data.datasets = [{
        label: 'Số nhiệm vụ',
        data: labels.map(l => prAgg[l] || 0),
        backgroundColor: [COLORS.overdue, COLORS.open, COLORS.assigned],
      }];
      CH.priority.update();
    }

    if (CH.line) {
      const arr = [...lineAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
      CH.line.data.labels = arr.map(x => x[0]);
      CH.line.data.datasets = [{ label: 'Tổng', data: arr.map(x => x[1]), backgroundColor: COLORS.assigned }];
      CH.line.update();
    }

    if (CH.dow) {
      const labels = ['Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'CN'];
      CH.dow.data.labels = labels;
      CH.dow.data.datasets = [{ label: 'Nhiệm vụ', data: dowAgg.map(n => Number(n || 0)), backgroundColor: COLORS.assigned }];
      CH.dow.update();
    }

    if (CH.shift) {
      const sKeys = [...shiftAgg.keys()];
      const order = ['HC', 'SX', 'V', 'Ca sáng', 'Ca chiều', 'Ca đêm', '(No shift)'];
      sKeys.sort((a, b) => {
        const ia = order.indexOf(a); const ib = order.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return String(a).localeCompare(String(b));
      });
      CH.shift.data.labels = sKeys;
      CH.shift.data.datasets = [
        { label: 'DONE', data: sKeys.map(k => shiftAgg.get(k)?.done || 0), backgroundColor: COLORS.done },
        { label: 'DONE_LATE', data: sKeys.map(k => shiftAgg.get(k)?.doneLate || 0), backgroundColor: COLORS.doneLate },
        { label: 'OPEN', data: sKeys.map(k => shiftAgg.get(k)?.open || 0), backgroundColor: COLORS.open },
        { label: 'OVERDUE', data: sKeys.map(k => shiftAgg.get(k)?.overdue || 0), backgroundColor: COLORS.overdue },
      ];
      CH.shift.update();
    }

    // Trend chart
    if (CH.trend) {
      if (TREND_MODE === 'day') {
        const buckets = new Map(); // dateKey -> {assigned, done}
        for (const t of list) {
          if (stOf(t) === 'CANCELLED') continue;
          const k = dueDateKey(t);
          if (!k) continue;
          if (!buckets.has(k)) buckets.set(k, { assigned: 0, done: 0 });
          const b = buckets.get(k);
          b.assigned++;
          if (stOf(t) === 'DONE' || stOf(t) === 'DONE_LATE') b.done++;
        }
        const keys = [...buckets.keys()].sort();
        const limited = keys.slice(-14); // tránh quá dài
        CH.trend.data.labels = limited;
        CH.trend.data.datasets = [
          { label: 'Được giao', data: limited.map(k => buckets.get(k).assigned), borderColor: COLORS.assigned, backgroundColor: COLORS.assigned, tension: 0.25 },
          { label: 'Hoàn thành', data: limited.map(k => buckets.get(k).done), borderColor: COLORS.done, backgroundColor: COLORS.done, tension: 0.25 },
        ];
        CH.trend.update();
      } else {
        const weekStarts = getLastNWeekStarts(getWeekStartSelected(), 6);
        const state = filterState || { q: '', role: '', line: '' };
        const series = weekStarts.map((ws) => {
          const allW = WEEK_CACHE.get(ws) || [];
          const ft = filterTasksByState(allW, state);
          const assigned = ft.filter(x => stOf(x) !== 'CANCELLED').length;
          const doneW = ft.filter(x => ['DONE', 'DONE_LATE'].includes(stOf(x))).length;
          return { ws, assigned, done: doneW };
        });
        CH.trend.data.labels = series.map(x => x.ws);
        CH.trend.data.datasets = [
          { label: 'Được giao', data: series.map(x => x.assigned), borderColor: COLORS.assigned, backgroundColor: COLORS.assigned, tension: 0.25 },
          { label: 'Hoàn thành', data: series.map(x => x.done), borderColor: COLORS.done, backgroundColor: COLORS.done, tension: 0.25 },
        ];
        CH.trend.update();
      }
    }

    // Assignees chart
    if (CH.assignee) {
      const top = [...assAgg.values()].sort((a, b) => b.total - a.total).slice(0, 10);
      CH.assignee.data.labels = top.map(x => x.name);
      CH.assignee.data.datasets = [
        { label: 'DONE', data: top.map(x => x.done), backgroundColor: COLORS.done },
        { label: 'DONE_LATE', data: top.map(x => x.doneLate), backgroundColor: COLORS.doneLate },
        { label: 'OPEN', data: top.map(x => x.open), backgroundColor: COLORS.open },
        { label: 'OVERDUE', data: top.map(x => x.overdue), backgroundColor: COLORS.overdue },
        { label: 'CANCEL', data: top.map(x => x.cancelled), backgroundColor: COLORS.cancel },
      ];
      CH.assignee.update();
    }

    // Overdue list (keep tiny text)
    const odEl = document.getElementById('dashOverdueList');
    if (odEl) {
      const items = overdueItems.slice(0, 6);
      odEl.innerHTML = items.length
        ? items.map(x => `<div class="adm-list-item"><div class="t">${esc(x.title)}</div><div class="m">${esc(x.meta)}</div></div>`).join('')
        : `<div class="adm-sub">Không có nhiệm vụ quá hạn (OPEN).</div>`;
    }
  }

  function getFilterState() {
    return {
      q: String($("#search")?.value || "").toLowerCase().trim(),
      role: String($("#roleFilter")?.value || ""),
      line: String($("#lineFilter")?.value || ""),
    };
  }

  function filterTasksByState(all, state) {
    const q = (state?.q || "").toLowerCase().trim();
    const role = state?.role || "";
    const line = state?.line || "";

    return (Array.isArray(all) ? all : []).filter((t) => {
      const matchQ =
        !q ||
        String(t.title || "").toLowerCase().includes(q) ||
        String(t.assigneeName || "").toLowerCase().includes(q) ||
        String(t.id || "").toLowerCase().includes(q);
      const matchRole = !role || String(t.assigneeRole || "") === role;
      const lineVal = String(t.line || "");
      const matchLine = !line || lineVal.split(',').map(s => s.trim()).filter(Boolean).includes(line);
      return matchQ && matchRole && matchLine;
    });
  }

  function applyFilters(all) {
    const state = getFilterState();
    const filtered = filterTasksByState(all, state);

    $("#tbody").innerHTML = filtered.map(rowTemplate).join("");
    renderKPIs(filtered);
    renderWorkload(filtered);
    renderDashboard(filtered, state);

    // bind actions
    $("#tbody").querySelectorAll("tr[data-id]").forEach((tr) => {
      const id = tr.getAttribute("data-id");
      tr.querySelectorAll("button[data-act]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const act = btn.getAttribute("data-act");
          if (act === "cancel") {
            const reason = prompt("Lý do hủy (có thể bỏ trống):", "");
            if (reason === null) return; // cancel prompt
            if (!confirm("Xác nhận HỦY nhiệm vụ này?")) return;

            await api(`/api/admin/weekly-tasks/${encodeURIComponent(id)}`, {
              method: "PUT",
              body: JSON.stringify({ status: "CANCELLED", cancelledReason: reason || "" }),
            });

            await reload();

          } else if (act === "delete") {
            if (!confirm("Xác nhận XÓA VĨNH VIỄN nhiệm vụ này? Không thể khôi phục.")) return;

            await api(`/api/admin/weekly-tasks/${encodeURIComponent(id)}`, {
              method: "DELETE",
            });

            await reload();

          } else if (act === "restore") {
            if (!confirm("Khôi phục nhiệm vụ về OPEN?")) return;

            await api(`/api/admin/weekly-tasks/${encodeURIComponent(id)}`, {
              method: "PUT",
              body: JSON.stringify({ status: "OPEN" }),
            });

            await reload();

          } else if (act === "toggle") {
            const t = all.find((x) => String(x.id) === String(id));
            const cur = String(t?.status || "OPEN").toUpperCase();
            if (cur === "CANCELLED") return;

            const next = ["DONE", "DONE_LATE"].includes(cur) ? "OPEN" : "DONE";
            await api(`/api/admin/weekly-tasks/${encodeURIComponent(id)}`, {
              method: "PUT",
              body: JSON.stringify({ status: next }),
            });

            await reload();
          }

        });
      });
    });
  }

  let remindMin = 15;
  $$("#chipRow .adm-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      $$("#chipRow .adm-chip").forEach((c) => c.classList.remove("on"));
      chip.classList.add("on");
      remindMin = Number(chip.dataset.min);
    });
  });

  function openModal() {
    $("#backdrop").classList.add("show");
    $("#backdrop").setAttribute("aria-hidden", "false");
    const d = addDays(new Date(), 1);
    $("#fDue").value = fmtLocalInput(d);
  }
  function closeModal() {
    $("#backdrop").classList.remove("show");
    $("#backdrop").setAttribute("aria-hidden", "true");
  }

  // --- Week selection state ---
  let selectedWeekValue = isoToWeekValue(new Date());
  let selectedWeekStart = weekValueToMondayISO(selectedWeekValue); // YYYY-MM-DD

  function setWeekValue(weekValue) {
    selectedWeekValue = weekValue;
    selectedWeekStart = weekValueToMondayISO(weekValue);
    const wp = $("#weekPicker");
    if (wp) wp.value = selectedWeekValue;
    const wl = $("#weekLabel");
    if (wl) wl.textContent = `Tuần bắt đầu: ${selectedWeekStart}`;
  }
  function getWeekStartSelected() {
    return selectedWeekStart;
  }

  let _all = [];

  async function prefetchTrendWeeks() {
    const base = getWeekStartSelected();
    const weekStarts = getLastNWeekStarts(base, 6);
    const missing = weekStarts.filter((ws) => !WEEK_CACHE.has(ws));
    if (!missing.length) return weekStarts;

    const results = await Promise.all(
      missing.map((ws) => api(`/api/admin/weekly-tasks?weekStart=${encodeURIComponent(ws)}`).catch(() => ({ tasks: [] })))
    );
    results.forEach((res, idx) => {
      WEEK_CACHE.set(missing[idx], res?.tasks || []);
    });

    // nếu đang xem trend theo tuần thì refresh chart ngay
    if (TREND_MODE === 'week') {
      const state = getFilterState();
      const filtered = filterTasksByState(_all, state);
      renderDashboard(filtered, state);
    }
    return weekStarts;
  }

  async function reload() {
    const weekStart = getWeekStartSelected();
    const data = await api(`/api/admin/weekly-tasks?weekStart=${encodeURIComponent(weekStart)}`);
    _all = data.tasks || [];
    WEEK_CACHE.set(weekStart, _all);
    applyFilters(_all);

    // Prefetch thêm 5 tuần trước (để toggle tuần mượt)
    prefetchTrendWeeks().catch(() => void 0);
  }

  let _users = [];
  async function loadUsersAndLines() {
    const data = await api("/api/admin/users");
    const users = data.users || [];
    _users = users;

    // assignee select
    const ass = $("#fAssignee");
    ass.innerHTML = users
      .filter((u) => u.role === "employee" || u.role === "supervisor" || u.role === "admin")
      .map((u) => `<option value="${esc(u.id)}">${esc(u.fullName)} (${esc(u.role)})${u.lines ? " — " + esc(u.lines) : ""}</option>`)
      .join("");

    // lineFilter: union lines (đã normalize từ backend)
    const lines = new Set();
    users.forEach((u) => {
      const arr = Array.isArray(u.linesArr) ? u.linesArr : String(u.lines || "").split(/[;,/]/);
      arr.map((s) => String(s).trim()).filter(Boolean).forEach((l) => lines.add(l));
    });

    const lineArr = [...lines].sort((a, b) => {
      const na = Number(a), nb = Number(b);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return String(a).localeCompare(String(b));
    });
    $("#lineFilter").innerHTML = `<option value="">Tất cả Lines</option>` + lineArr.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join("");
  }

  async function createTask() {
    const title = ($("#fTitle").value || "").trim();
    if (!title) return alert("Nhập tiêu đề nhiệm vụ");

    const assigneeId = $("#fAssignee").value;
    const shift = $("#fShift").value || "";
    const priority = $("#fPriority").value || "Normal";
    const due = $("#fDue").value ? new Date($("#fDue").value).toISOString() : "";
    const description = ($("#fDesc").value || "").trim();

    const weekStart = getWeekStartSelected();

    await api("/api/admin/weekly-tasks", {
      method: "POST",
      body: JSON.stringify({
        weekStart,
        title,
        description,
        priority,
        assigneeId,
        shift,
        due,
        remindMinutes: remindMin,
      }),
    });

    closeModal();
    $("#fTitle").value = "";
    $("#fDesc").value = "";
    await reload();
    alert("Đã tạo nhiệm vụ. (Đã gửi push ngay nếu user đã subscribe)");
  }

  async function boot() {
    // gate
    const me = await api("/api/me");
    const role = me?.user?.role;
    if (!(role === "supervisor" || role === "admin")) {
      document.body.innerHTML = `<div style="padding:16px;color:#ff6b6b">Không đủ quyền.</div>`;
      return;
    }

    // Charts (local)
    await ensureChartJs();
    initChartsIfNeeded();

    // Trend toggle
    const dayBtn = document.getElementById('dashTrendDay');
    const weekBtn = document.getElementById('dashTrendWeek');
    const setTrendModeUI = () => {
      dayBtn?.classList.toggle('is-active', TREND_MODE === 'day');
      weekBtn?.classList.toggle('is-active', TREND_MODE === 'week');
    };
    const setTrendMode = (mode) => {
      TREND_MODE = mode;
      setTrendModeUI();
      const state = getFilterState();
      const filtered = filterTasksByState(_all, state);
      renderDashboard(filtered, state);
      if (TREND_MODE === 'week') prefetchTrendWeeks().catch(() => void 0);
    };
    dayBtn?.addEventListener('click', () => setTrendMode('day'));
    weekBtn?.addEventListener('click', () => setTrendMode('week'));
    setTrendModeUI();

    // Week picker init
    setWeekValue(selectedWeekValue);
    const weekPicker = $("#weekPicker");
    if (weekPicker) {
      weekPicker.addEventListener("change", async () => {
        setWeekValue(weekPicker.value);
        await reload();
      });
    }
    const prevBtn = $("#prevWeekBtn");
    const nextBtn = $("#nextWeekBtn");
    prevBtn?.addEventListener("click", async () => {
      const d = new Date(selectedWeekStart);
      d.setDate(d.getDate() - 7);
      setWeekValue(isoToWeekValue(d));
      await reload();
    });
    nextBtn?.addEventListener("click", async () => {
      const d = new Date(selectedWeekStart);
      d.setDate(d.getDate() + 7);
      setWeekValue(isoToWeekValue(d));
      await reload();
    });

    await loadUsersAndLines();
    await reload();

    // filter wiring
    ["keyup", "change"].forEach((evt) => {
      $("#search").addEventListener(evt, () => applyFilters(_all));
      $("#roleFilter").addEventListener(evt, () => applyFilters(_all));
      $("#lineFilter").addEventListener(evt, () => applyFilters(_all));
    });

    $("#btnNew").addEventListener("click", openModal);
    $("#btnClose").addEventListener("click", closeModal);
    $("#btnCancel").addEventListener("click", closeModal);
    $("#backdrop").addEventListener("click", (e) => {
      if (e.target.id === "backdrop") closeModal();
    });
    $("#btnCreate").addEventListener("click", createTask);

    // Bulk Assign
    const bulkBackdrop = document.getElementById('bulkBackdrop');
    const openBulk = () => {
      bulkBackdrop.classList.add('show');
      bulkBackdrop.setAttribute('aria-hidden', 'false');
      const d = addDays(new Date(), 1);
      document.getElementById('bDue').value = fmtLocalInput(d);
      renderBulkUserList();
    };
    const closeBulk = () => {
      bulkBackdrop.classList.remove('show');
      bulkBackdrop.setAttribute('aria-hidden', 'true');
    };

    let bulkRemindMin = 15;
    $$('#bChipRow .adm-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $$('#bChipRow .adm-chip').forEach((c) => c.classList.remove('on'));
        chip.classList.add('on');
        bulkRemindMin = Number(chip.dataset.min);
      });
    });

    function renderBulkUserList() {
      const q = (document.getElementById('bSearch').value || '').toLowerCase().trim();
      const r = document.getElementById('bRole').value;
      const list = document.getElementById('bUserList');
      const users = (_users || [])
        .filter(u => (u.role === 'employee' || u.role === 'supervisor' || u.role === 'admin'))
        .filter(u => !r || String(u.role) === r)
        .filter(u => !q || String(u.fullName || '').toLowerCase().includes(q));
      list.innerHTML = users.map(u => {
        const lines = (u.lines || '').trim();
        return `
          <label class="adm-userrow">
            <input type="checkbox" data-uid="${esc(u.id)}" />
            <div>
              <div><b>${esc(u.fullName)}</b> <span class="meta">(${esc(u.role)})${lines ? ' — ' + esc(lines) : ''}</span></div>
            </div>
          </label>
        `;
      }).join('') || '<div class="adm-help">Không tìm thấy người phù hợp.</div>';
    }

    document.getElementById('bSearch').addEventListener('keyup', renderBulkUserList);
    document.getElementById('bRole').addEventListener('change', renderBulkUserList);
    document.getElementById('bSelectAll').addEventListener('click', () => {
      document.querySelectorAll('#bUserList input[type="checkbox"][data-uid]').forEach(cb => cb.checked = true);
    });
    document.getElementById('bClearAll').addEventListener('click', () => {
      document.querySelectorAll('#bUserList input[type="checkbox"][data-uid]').forEach(cb => cb.checked = false);
    });

    async function createBulk() {
      const title = (document.getElementById('bTitle').value || '').trim();
      if (!title) return alert('Nhập tiêu đề nhiệm vụ');
      const ids = [...document.querySelectorAll('#bUserList input[type="checkbox"][data-uid]')]
        .filter(cb => cb.checked)
        .map(cb => cb.getAttribute('data-uid'))
        .filter(Boolean);
      if (ids.length === 0) return alert('Chọn ít nhất 1 người nhận');
      const priority = document.getElementById('bPriority').value || 'Normal';
      const shift = document.getElementById('bShift').value || '';
      const due = document.getElementById('bDue').value ? new Date(document.getElementById('bDue').value).toISOString() : '';
      const description = (document.getElementById('bDesc').value || '').trim();
      const weekStart = getWeekStartSelected();

      await api('/api/admin/weekly-tasks', {
        method: 'POST',
        body: JSON.stringify({ weekStart, title, description, priority, assigneeIds: ids, shift, due, remindMinutes: bulkRemindMin })
      });

      closeBulk();
      document.getElementById('bTitle').value = '';
      document.getElementById('bDesc').value = '';
      await reload();
      alert('Đã tạo nhiệm vụ hàng loạt.');
    }

    $("#btnBulk").addEventListener("click", openBulk);
    document.getElementById('bulkClose').addEventListener('click', closeBulk);
    document.getElementById('bulkCancel').addEventListener('click', closeBulk);
    bulkBackdrop.addEventListener('click', (e) => { if (e.target.id === 'bulkBackdrop') closeBulk(); });
    document.getElementById('bulkCreate').addEventListener('click', createBulk);

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeModal();
    });
  }

  boot().catch((e) => {
    console.error(e);
    document.body.innerHTML = `<div style="padding:16px;color:#ff6b6b">Lỗi: ${esc(e.message || e)}</div>`;
  });
})();
