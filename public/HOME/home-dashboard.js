(function () {
  const LE_OK_THRESHOLD = 96.75;
  const CHART_JS_URL = '/public/lib/chart.umd.min.js';
  const XLSX_JS_URL = '/public/lib/xlsx.full.min.js';

  let charts = [];
  let isLoading = false;

  function destroyCharts() {
    charts.forEach(c => {
      try { c.destroy(); } catch (_) { }
    });
    charts = [];
  }

  window.__homeDashboardDestroy = destroyCharts;

  function $(id) {
    return document.getElementById(id);
  }

  function esc(v) {
    return String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function toNum(v, fallback = 0) {
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
  }

  function todayISO() {
    const d = new Date();
    const tz = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - tz).toISOString().slice(0, 10);
  }

  function addDaysISO(baseISO, days) {
    const d = new Date(`${baseISO}T00:00:00`);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function fmtDateTime() {
    return new Date().toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  function isoWeekInfo(date = new Date()) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);

    const year = d.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);

    const start = new Date(date);
    const normalDay = start.getDay() || 7;
    start.setDate(start.getDate() - normalDay + 1);
    start.setHours(0, 0, 0, 0);

    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);

    const toISO = (x) => {
      const tz = x.getTimezoneOffset() * 60000;
      return new Date(x.getTime() - tz).toISOString().slice(0, 10);
    };

    return {
      week,
      year,
      from: toISO(start),
      to: toISO(end),
    };
  }

  function normalizeStatus(v) {
    const s = String(v || '').trim().toLowerCase();

    if (!s) return 'pending';
    if (s === 'confirm' || s === 'confirmed' || s === 'xacnhan') return 'confirmed';
    if (s === 'approve' || s === 'approved' || s === 'ok') return 'approved';
    if (s === 'reject' || s === 'rejected') return 'rejected';
    if (s === 'neededit' || s === 'need_edit' || s === 'edit') return 'neededit';

    return s;
  }

  function labelImproveStatus(status) {
    const s = normalizeStatus(status);
    if (s === 'pending') return 'Pending';
    if (s === 'confirmed') return 'Confirmed';
    if (s === 'approved') return 'Approved';
    if (s === 'rejected') return 'Rejected';
    if (s === 'neededit') return 'Need Edit';
    return status || 'Other';
  }

  function getRowDate(row) {
    return String(
      row?.createdAt ||
      row?.ngayLam ||
      row?.date ||
      row?.updatedAt ||
      ''
    ).slice(0, 10);
  }

  function splitLines(raw) {
    return String(raw || '')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
  }

  function canSeeReport(role) {
    return role === 'admin' || role === 'supervisor';
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
    return data;
  }

  function ensureChartJs() {
    if (window.Chart) return Promise.resolve();

    const existed = document.querySelector(`script[src^="${CHART_JS_URL}"]`);
    if (existed) {
      return new Promise((resolve, reject) => {
        existed.addEventListener('load', resolve, { once: true });
        existed.addEventListener('error', reject, { once: true });
      });
    }

    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = CHART_JS_URL;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Không tải được Chart.js'));
      document.body.appendChild(s);
    });
  }

  function ensureXlsxJs() {
    if (window.XLSX) return Promise.resolve();

    const existed = document.querySelector(`script[src^="${XLSX_JS_URL}"]`);
    if (existed) {
      return new Promise((resolve, reject) => {
        existed.addEventListener('load', resolve, { once: true });
        existed.addEventListener('error', reject, { once: true });
      });
    }

    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = XLSX_JS_URL;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Không tải được XLSX library'));
      document.body.appendChild(s);
    });
  }

  function chartCanvas(id) {
    const el = $(id);
    if (!el) return null;
    return el.getContext('2d');
  }

  function chartCommon() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: {
        duration: 900,
        easing: 'easeOutQuart'
      },
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 8,
            boxHeight: 8,
            padding: 16,
            color: '#334155',
            font: {
              family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
              size: 11,
              weight: '800'
            }
          }
        },
        tooltip: {
          backgroundColor: '#ffffff',
          titleColor: '#0f172a',
          bodyColor: '#334155',
          borderColor: 'rgba(191, 219, 254, 0.95)',
          borderWidth: 1,
          cornerRadius: 14,
          padding: 12,
          titleFont: {
            family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
            weight: '900'
          },
          bodyFont: {
            family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
            weight: '800'
          }
        }
      },
      scales: {
        x: {
          ticks: {
            color: '#64748b',
            font: {
              family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
              size: 11,
              weight: '800'
            }
          },
          grid: {
            display: false
          },
          border: {
            display: false
          }
        },
        y: {
          ticks: {
            color: '#64748b',
            precision: 0,
            font: {
              family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
              size: 11,
              weight: '800'
            }
          },
          grid: {
            color: 'rgba(148, 163, 184, 0.18)'
          },
          border: {
            display: false
          },
          beginAtZero: true
        }
      }
    };
  }

  function makeChart(id, config) {
    const ctx = chartCanvas(id);
    if (!ctx || !window.Chart) return null;
    const c = new Chart(ctx, config);
    charts.push(c);
    return c;
  }

  function kpi(label, value, sub, icon, tone = '', pct = 45) {
    const safePct = Math.max(4, Math.min(100, Number(pct) || 45));

    return `
      <div class="home-kpi ${esc(tone)}">
        <div class="home-kpi-label">
          <span>${esc(label)}</span>
          <span class="home-kpi-icon">${esc(icon)}</span>
        </div>
        <div class="home-kpi-value">${esc(value)}</div>
        <div class="home-kpi-sub" title="${esc(sub)}">${esc(sub)}</div>
        <div class="home-kpi-meter" style="--pct:${safePct}%;">
          <span></span>
        </div>
      </div>
    `;
  }

  function setFoot(id, text) {
    const el = $(id);
    if (el) el.innerHTML = text;
  }

  function setHtml(id, html) {
    const el = $(id);
    if (el) el.innerHTML = html;
  }

  function setDisabledCard(canvasId, message) {
    const canvas = $(canvasId);
    const card = canvas?.closest('.home-card');
    if (card) card.classList.add('is-disabled');
    if (canvas) canvas.parentElement.innerHTML = `<div class="home-skeleton">${esc(message)}</div>`;
  }

  function normalizeRcfaStatus(v) {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return 'No file';
    if (s === 'empty file') return 'No file';
    if (s === 'tracking') return 'Tracking';
    if (s === 'pending') return 'Pending';
    if (s === 'not approved' || s === 'notapproved') return 'Not Approved';
    if (s === 'rejected') return 'Rejected';
    if (s === 'second time') return 'Second time';
    return v || 'Other';
  }

  function computePlan(items) {
    const today = todayISO();
    const days = (items || []).filter(x => String(x.level || '') === 'day');
    const total = days.length;
    const done = days.filter(x => !!x.done).length;
    const overdue = days.filter(x => !x.done && String(x.date || '') < today).length;
    const pending = Math.max(0, total - done);
    const pct = total ? Math.round(done * 100 / total) : 0;

    const byLine = new Map();

    days.forEach(d => {
      const line = String(d.line || 'Chưa gán line').trim() || 'Chưa gán line';
      if (!byLine.has(line)) {
        byLine.set(line, {
          line,
          total: 0,
          done: 0,
          overdue: 0
        });
      }

      const row = byLine.get(line);
      row.total += 1;
      if (d.done) row.done += 1;
      if (!d.done && String(d.date || '') < today) row.overdue += 1;
    });

    const lines = Array.from(byLine.values())
      .map(x => ({
        ...x,
        pct: x.total ? Math.round(x.done * 100 / x.total) : 0
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);

    return {
      total,
      done,
      pending,
      overdue,
      pct,
      lines
    };
  }

  async function loadLineWork(lines) {
    const limited = (lines || []).slice(0, 30);

    const results = await Promise.allSettled(
      limited.map(l => api(`/api/line-machine/lines/${encodeURIComponent(l.id)}/work-summary`))
    );

    const summaries = results
      .filter(r => r.status === 'fulfilled' && r.value?.ok)
      .map(r => r.value);

    const total = summaries.reduce((s, x) => s + toNum(x.todo?.total) + toNum(x.checklist?.total), 0);
    const done = summaries.reduce((s, x) => s + toNum(x.todo?.done) + toNum(x.checklist?.done), 0);
    const pending = summaries.reduce((s, x) => s + toNum(x.todo?.pending) + toNum(x.checklist?.pending), 0);
    const cancel = summaries.reduce((s, x) => s + toNum(x.checklist?.cancel), 0);

    const byLine = summaries.map(x => ({
      line: String(x.lineId || ''),
      todoPending: toNum(x.todo?.pending),
      checklistPending: toNum(x.checklist?.pending),
      totalPending: toNum(x.todo?.pending) + toNum(x.checklist?.pending),
    }))
      .sort((a, b) => b.totalPending - a.totalPending)
      .slice(0, 10);

    return {
      total,
      done,
      pending,
      cancel,
      byLine
    };
  }

  async function loadCritical() {
    const lineResp = await api('/api/critical-lines');
    const lines = (lineResp.files || [])
      .map(x => String(x.line || '').trim())
      .filter(Boolean);

    const results = await Promise.allSettled(
      lines.slice(0, 40).map(line => api(`/api/critical-dashboard?line=${encodeURIComponent(line)}`))
    );

    const items = results
      .filter(r => r.status === 'fulfilled')
      .flatMap(r => Array.isArray(r.value?.items) ? r.value.items : []);

    const total = items.reduce((s, x) => s + toNum(x.total), 0);
    const over = items.reduce((s, x) => s + toNum(x.over), 0);
    const soon = items.reduce((s, x) => s + toNum(x.soon), 0);
    const ok = items.reduce((s, x) => s + toNum(x.ok), 0);

    const byLine = items
      .sort((a, b) => (toNum(b.over) + toNum(b.soon)) - (toNum(a.over) + toNum(a.soon)))
      .slice(0, 10);

    return {
      total,
      over,
      soon,
      ok,
      byLine
    };
  }

  async function loadReportToday(role) {
    if (!canSeeReport(role)) return null;

    const date = todayISO();

    const url = role === 'admin'
      ? `/api/admin/report/daily-all?date=${encodeURIComponent(date)}`
      : `/api/supervisor/report/daily?date=${encodeURIComponent(date)}`;

    const data = await api(url);
    const items = data.report?.items || [];

    const leValues = items.map(x => toNum(x.le, NaN)).filter(Number.isFinite);
    const eplValues = items.map(x => toNum(x.epl, NaN)).filter(Number.isFinite);

    const avgLe = leValues.length
      ? +(leValues.reduce((s, v) => s + v, 0) / leValues.length).toFixed(2)
      : 0;

    const avgEpl = eplValues.length
      ? +(eplValues.reduce((s, v) => s + v, 0) / eplValues.length).toFixed(2)
      : 0;

    const failLines = items.filter(x => Number.isFinite(toNum(x.le, NaN)) && toNum(x.le) < LE_OK_THRESHOLD).length;

    return {
      date,
      items,
      avgLe,
      avgEpl,
      failLines
    };
  }

  async function loadRcfa(role) {
    if (!canSeeReport(role)) return null;

    const to = todayISO();
    const from = addDaysISO(to, -30);

    const data = await api(`/api/report/rcfa-tracking?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&includeMissing=1`);
    const rows = data.rows || [];

    const map = new Map();

    rows.forEach(r => {
      const st = normalizeRcfaStatus(r.status || r.rcfaStatus || r.result);
      map.set(st, (map.get(st) || 0) + 1);
    });

    return {
      from,
      to,
      rows,
      byStatus: Array.from(map.entries()).map(([status, count]) => ({
        status,
        count
      }))
    };
  }

  async function loadFollowStats(role) {
    if (!canSeeReport(role)) return null;

    const to = todayISO();
    const from = addDaysISO(to, -6);

    const data = await api(`/api/report/follow-job/stats?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const stats = Array.isArray(data.stats) ? data.stats : [];

    const planMap = new Map();
    let totalMorning = 0;
    let hasPlanTypeDetail = false;

    stats.forEach(sup => {
      const weeklyCount = toNum(sup.weekly);
      totalMorning += weeklyCount;

      const byPlanType =
        sup?.details?.weekly?.byPlanType ||
        sup?.details?.morning?.byPlanType ||
        [];

      if (Array.isArray(byPlanType) && byPlanType.length) {
        hasPlanTypeDetail = true;

        byPlanType.forEach(x => {
          const name = String(
            x.name ||
            x.type ||
            x.planType ||
            x.workType ||
            x['Loại kế hoạch'] ||
            x['Loại công việc'] ||
            'Chưa phân loại'
          ).trim() || 'Chưa phân loại';

          const count = toNum(x.count);
          planMap.set(name, (planMap.get(name) || 0) + count);
        });
      }
    });

    // Fallback nếu API chỉ trả tổng weekly, chưa trả details.weekly.byPlanType
    if (!hasPlanTypeDetail && totalMorning > 0) {
      planMap.set('Chưa phân loại', totalMorning);
    }

    const byPlanType = Array.from(planMap.entries())
      .map(([name, count]) => ({
        name,
        count
      }))
      .sort((a, b) => b.count - a.count);

    return {
      from,
      to,
      total: totalMorning,
      byPlanType,
      supervisorCount: stats.length
    };
  }

  async function loadImprovements(role) {
    const url = canSeeReport(role)
      ? '/api/supervisor/improvements'
      : '/api/employee/improvements';

    const data = await api(url);
    const items = Array.isArray(data.items) ? data.items : [];

    const statusMap = new Map();

    items.forEach(item => {
      const st = labelImproveStatus(item.status);
      statusMap.set(st, (statusMap.get(st) || 0) + 1);
    });

    const byStatus = Array.from(statusMap.entries()).map(([status, count]) => ({
      status,
      count
    }));

    const pending = items.filter(x => normalizeStatus(x.status) === 'pending').length;
    const confirmed = items.filter(x => normalizeStatus(x.status) === 'confirmed').length;
    const approved = items.filter(x => normalizeStatus(x.status) === 'approved').length;
    const rejected = items.filter(x => normalizeStatus(x.status) === 'rejected').length;
    const neededit = items.filter(x => normalizeStatus(x.status) === 'neededit').length;

    return {
      items,
      byStatus,
      total: items.length,
      pending,
      confirmed,
      approved,
      rejected,
      neededit
    };
  }

  async function loadPmReport(role) {
    const url = canSeeReport(role)
      ? '/api/supervisor/pm-report'
      : '/api/employee/pm-report';

    const data = await api(url);
    const items = Array.isArray(data.items) ? data.items : [];

    const to = todayISO();
    const from = addDaysISO(to, -30);

    const last30 = items.filter(r => {
      const d = String(r.ngayLam || r.date || '').slice(0, 10);
      if (!d) return true;
      return d >= from && d <= to;
    });

    const lineMap = new Map();

    last30.forEach(r => {
      const line = String(r.line || 'Chưa gán line').trim() || 'Chưa gán line';
      lineMap.set(line, (lineMap.get(line) || 0) + 1);
    });

    const byLine = Array.from(lineMap.entries())
      .map(([line, count]) => ({ line, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const imageCount = last30.filter(r => String(r.hinhAnh || '').trim()).length;

    return {
      items,
      last30,
      byLine,
      from,
      to,
      total: items.length,
      total30: last30.length,
      imageCount
    };
  }

  async function loadWeeklyShifts(role) {
    const wk = isoWeekInfo();

    let items = [];
    let weekLabel = `Tuần ${wk.week} • ${wk.year}`;

    if (canSeeReport(role)) {
      const data = await api(`/api/supervisor/schedule?from=${encodeURIComponent(wk.from)}&to=${encodeURIComponent(wk.to)}`);
      items = Array.isArray(data.items) ? data.items : [];
    } else {
      const data = await api('/api/employee/schedule');
      items = Array.isArray(data.items) ? data.items : [];
      weekLabel = data.weekLabel || weekLabel;
    }

    const shiftMap = new Map();
    const employeeSet = new Set();

    items.forEach(r => {
      const shift = String(r.shiftName || r.shiftId || 'Chưa gán ca').trim() || 'Chưa gán ca';
      shiftMap.set(shift, (shiftMap.get(shift) || 0) + 1);

      const emp = String(r.employeeId || r.id || '').trim();
      if (emp) employeeSet.add(emp);
    });

    const byShift = Array.from(shiftMap.entries())
      .map(([shift, count]) => ({ shift, count }))
      .sort((a, b) => b.count - a.count);

    return {
      items,
      byShift,
      weekLabel,
      week: wk.week,
      year: wk.year,
      from: wk.from,
      to: wk.to,
      total: items.length,
      employeeCount: employeeSet.size
    };
  }

  function pickScoreValue(row) {
    const keys = [
      'Total',
      'TOTAL',
      'Tổng',
      'Tong',
      'Điểm',
      'Diem',
      'Score',
      'SCORE',
      'KPI',
      'KPI Score'
    ];

    for (const k of keys) {
      if (row && row[k] !== undefined && row[k] !== '') {
        const n = toNum(row[k], NaN);
        if (Number.isFinite(n)) return n;
      }
    }

    return 0;
  }

  function pickScoreName(row) {
    return String(
      row?.NAME ||
      row?.Name ||
      row?.name ||
      row?.['Họ tên'] ||
      row?.['Họ và tên'] ||
      row?.fullName ||
      row?.ID ||
      row?.id ||
      'N/A'
    ).trim();
  }

  function isScoreMetaKey(key) {
    const k = String(key || '').trim().toLowerCase();

    const metaKeys = [
      'id', 'msnv', 'mã nv', 'ma nv', 'mã nhân viên', 'ma nhan vien',
      'name', 'fullName'.toLowerCase(), 'họ tên', 'họ và tên',
      'tuần', 'week', 'năm', 'year',
      'total', 'tong', 'tổng', 'điểm', 'diem', 'score', 'kpi', 'kpi score',
      'line', 'role', 'chức danh', 'chuc danh'
    ];

    return metaKeys.includes(k);
  }

  function getScoreComponents(rows) {
    if (!Array.isArray(rows) || !rows.length) return [];

    const sums = new Map();
    const counts = new Map();

    rows.forEach(row => {
      Object.keys(row || {}).forEach(key => {
        if (isScoreMetaKey(key)) return;

        const n = toNum(row[key], NaN);
        if (!Number.isFinite(n)) return;

        sums.set(key, (sums.get(key) || 0) + n);
        counts.set(key, (counts.get(key) || 0) + 1);
      });
    });

    return Array.from(sums.entries())
      .map(([name, sum]) => ({
        name,
        avg: counts.get(name) ? +(sum / counts.get(name)).toFixed(1) : 0,
        count: counts.get(name) || 0
      }))
      .filter(x => x.count >= 1)
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 5);
  }

  function getScoreBuckets(rows) {
    const list = Array.isArray(rows) ? rows : [];

    const buckets = [
      { label: '>= 90', count: 0 },
      { label: '80-89', count: 0 },
      { label: '65-79', count: 0 },
      { label: '< 65', count: 0 },
    ];

    list.forEach(r => {
      const s = toNum(r.total);
      if (s >= 90) buckets[0].count += 1;
      else if (s >= 80) buckets[1].count += 1;
      else if (s >= 65) buckets[2].count += 1;
      else buckets[3].count += 1;
    });

    const max = Math.max(1, ...buckets.map(x => x.count));

    return buckets.map(x => ({
      ...x,
      pct: Math.round(x.count * 100 / max)
    }));
  }

  function renderKpiScoreDetails(score) {
    const rows = Array.isArray(score?.rows) ? score.rows : [];
    const top = Array.isArray(score?.top) ? score.top : [];
    const buckets = Array.isArray(score?.buckets) ? score.buckets : [];
    const components = Array.isArray(score?.components) ? score.components : [];

    const max = rows.length ? Math.max(...rows.map(x => toNum(x.total))) : 0;
    const min = rows.length ? Math.min(...rows.map(x => toNum(x.total))) : 0;
    const zeroCount = rows.filter(x => toNum(x.total) === 0).length;

    setHtml('homeKpiScoreMini', `
    <div class="home-mini-card">
      <div class="home-mini-label">Điểm TB</div>
      <div class="home-mini-value">${esc(score?.avg || 0)}</div>
      <div class="home-mini-sub">Tuần ${esc(score?.week || '-')} • ${esc(score?.year || '-')}</div>
    </div>

    <div class="home-mini-card">
      <div class="home-mini-label">Cao nhất</div>
      <div class="home-mini-value">${esc(max)}</div>
      <div class="home-mini-sub">${esc(top?.[0]?.name || 'N/A')}</div>
    </div>

    <div class="home-mini-card">
      <div class="home-mini-label">Thấp nhất</div>
      <div class="home-mini-value">${esc(min)}</div>
      <div class="home-mini-sub">Không tính nhân sự không có dữ liệu nếu đã lọc</div>
    </div>

    <div class="home-mini-card">
      <div class="home-mini-label">Nhân sự</div>
      <div class="home-mini-value">${esc(score?.totalPeople || 0)}</div>
      <div class="home-mini-sub">${esc(zeroCount)} người đang 0 điểm</div>
    </div>
  `);

    setHtml('homeKpiScoreBuckets', buckets.map(b => `
    <div class="home-score-bucket">
      <div>${esc(b.label)}</div>
      <div class="home-score-bucket-bar" style="--pct:${esc(b.pct)}%;">
        <span></span>
      </div>
      <div>${esc(b.count)}</div>
    </div>
  `).join('') || `<div class="home-mini-sub">Không có dữ liệu phân nhóm.</div>`);

    setHtml('homeKpiScoreRank', top.slice(0, 5).map((r, idx) => `
    <div class="home-score-rank-item">
      <div class="home-score-rank-no">${idx + 1}</div>
      <div class="home-score-rank-name" title="${esc(r.name)}">${esc(r.name)}</div>
      <div class="home-score-rank-score">${esc(r.total)}</div>
    </div>
  `).join('') || `<div class="home-mini-sub">Không có dữ liệu top nhân sự.</div>`);

    setHtml('homeKpiScoreComponents', components.map(c => `
    <div class="home-component-pill">
      <div class="home-component-label" title="${esc(c.name)}">${esc(c.name)}</div>
      <div class="home-component-value">${esc(c.avg)}</div>
    </div>
  `).join('') || '');
  }

  async function loadWeeklyKpiScore() {
    await ensureXlsxJs();

    const wk = isoWeekInfo();
    const scoreWeekDate = new Date();
    scoreWeekDate.setDate(scoreWeekDate.getDate() - 7);
    const scoreWk = isoWeekInfo(scoreWeekDate);

    const res = await fetch(`/data/EMS_DATA.xlsx?t=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'same-origin'
    });

    if (!res.ok) throw new Error('Không thể tải /data/EMS_DATA.xlsx');

    const buffer = await res.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });

    const scoreSheet = workbook.Sheets['BẢNG ĐIỂM'];
    const historySheet = workbook.Sheets['HISTORY'];

    let rows = [];

    if (historySheet) {
      const history = XLSX.utils.sheet_to_json(historySheet, { defval: '' });

      rows = history.filter(r => {
        const w = Number(r['Tuần'] || r['Week'] || r['week']);
        const y = Number(r['Năm'] || r['Year'] || r['year']);
        return w === scoreWk.week && y === scoreWk.year;
      });
    }

    if (!rows.length && scoreSheet) {
      rows = XLSX.utils.sheet_to_json(scoreSheet, { defval: '' });
    }

    const sourceRows = rows;

    const normalized = rows
      .map(r => ({
        raw: r,
        name: pickScoreName(r),
        total: pickScoreValue(r)
      }))
      .filter(r => r.name && r.name !== 'N/A');

    const avg = normalized.length
      ? +(normalized.reduce((s, r) => s + toNum(r.total), 0) / normalized.length).toFixed(1)
      : 0;

    const sorted = [...normalized].sort((a, b) => toNum(b.total) - toNum(a.total));
    const top = sorted.slice(0, 8);

    const bottom = [...normalized]
      .sort((a, b) => toNum(a.total) - toNum(b.total))
      .slice(0, 5);

    const buckets = getScoreBuckets(normalized);
    const components = getScoreComponents(sourceRows);

    return {
      week: scoreWk.week,
      year: scoreWk.year,
      rows: normalized,
      top,
      bottom,
      buckets,
      components,
      avg,
      totalPeople: normalized.length
    };
  }

  function renderQuickActions(role) {
    const actions = [
      ['handover', 'Giao ca', 'Nhận ca / giao ca / lịch sử'],
      ['handover:schedule', 'Ca làm việc', 'Lịch làm việc theo tuần'],
      ['handover:improve', 'Đề xuất cải tiến', 'Kaizen / Improvement'],
      ['handover:pmreport', 'PM Report', 'Báo cáo sau bảo dưỡng'],
      ['devices:main', 'Machine Detail', 'Line → Máy → thông tin'],
      ['devices:machine-hours', 'Giờ chạy máy', 'Theo tuần + năm'],
      ['critical', 'Critical Control', 'Audit và kiểm soát định kỳ'],
      ['plan:charts', 'Plan Dashboard', 'Target và tiến độ'],
    ];

    if (role === 'admin') {
      actions.push(['admin', 'Admin Tasks', 'Quản trị nhiệm vụ']);
    }

    if (canSeeReport(role)) {
      actions.push(['report:day', 'Report', 'LE / EPL / RCFA']);
    }

    if (role !== 'employee') {
      actions.push(['devices:scoring', 'Scoring', 'Chấm điểm tuần']);
    }

    const box = $('homeQuickActions');
    if (!box) return;

    box.innerHTML = actions.map(([go, title, sub]) => `
      <button class="home-quick-btn" type="button" data-home-go="${esc(go)}">
        <span><b>${esc(title)}</b><small>${esc(sub)}</small></span>
        <span>➜</span>
      </button>
    `).join('');
  }

  function bindNavigate() {
    document.querySelectorAll('[data-home-go]').forEach(btn => {
      if (btn.__homeBound) return;

      btn.__homeBound = true;

      btn.addEventListener('click', () => {
        const raw = String(btn.getAttribute('data-home-go') || '').trim();
        if (!raw) return;

        const [screen, sub = ''] = raw.split(':');

        if (typeof window.navigateMenu === 'function') {
          window.navigateMenu(screen, sub, { push: true });
        } else {
          const path = `/menu/${encodeURIComponent(screen)}${sub ? '/' + encodeURIComponent(sub) : ''}`;
          window.location.href = path;
        }
      });
    });
  }

  function renderCharts(data) {
    destroyCharts();

    const task = data.tasks || { summary: {} };
    const sum = task.summary || {};

    makeChart('homeTaskChart', {
      type: 'doughnut',
      data: {
        labels: ['Pending', 'Done', 'Cancel'],
        datasets: [{
          data: [
            toNum(sum.pending),
            toNum(sum.done),
            toNum(sum.cancelled)
          ],
          backgroundColor: ['#f59e0b', '#16a34a', '#ef4444'],
          borderWidth: 0
        }]
      },
      options: {
        ...chartCommon(),
        cutout: '66%',
        scales: {}
      }
    });

    setFoot(
      'homeTaskFoot',
      `Tổng ${toNum(sum.total)} nhiệm vụ • Badge hiện tại: ${toNum(sum.badgeCount)}`
    );

    const ems = data.emsWork || { byLine: [] };

    makeChart('homeEmsChart', {
      type: 'bar',
      data: {
        labels: ems.byLine.map(x => `Line ${x.line}`),
        datasets: [
          {
            label: 'TODO pending',
            data: ems.byLine.map(x => x.todoPending),
            backgroundColor: '#2563eb',
            borderRadius: 8
          },
          {
            label: 'Checklist pending',
            data: ems.byLine.map(x => x.checklistPending),
            backgroundColor: '#38bdf8',
            borderRadius: 8
          },
        ]
      },
      options: {
        ...chartCommon(),
        plugins: {
          ...chartCommon().plugins,
          legend: { position: 'bottom' }
        }
      }
    });

    setFoot(
      'homeEmsFoot',
      `${toNum(ems.pending)} việc đang mở • ${toNum(ems.done)} đã hoàn thành • ${toNum(ems.cancel)} hủy`
    );

    const cri = data.critical || { byLine: [] };

    makeChart('homeCriticalChart', {
      type: 'bar',
      data: {
        labels: cri.byLine.map(x => `Line ${x.line}`),
        datasets: [
          {
            label: 'Quá hạn',
            data: cri.byLine.map(x => toNum(x.over)),
            backgroundColor: '#ef4444',
            borderRadius: 8
          },
          {
            label: 'Sắp tới hạn',
            data: cri.byLine.map(x => toNum(x.soon)),
            backgroundColor: '#f59e0b',
            borderRadius: 8
          },
          {
            label: 'OK',
            data: cri.byLine.map(x => toNum(x.ok)),
            backgroundColor: '#16a34a',
            borderRadius: 8
          },
        ]
      },
      options: {
        ...chartCommon(),
        plugins: {
          ...chartCommon().plugins,
          legend: { position: 'bottom' }
        }
      }
    });

    setFoot(
      'homeCriticalFoot',
      `${toNum(cri.over)} quá hạn • ${toNum(cri.soon)} sắp tới hạn • ${toNum(cri.ok)} OK`
    );

    const pl = data.plan || {
      done: 0,
      pending: 0,
      overdue: 0
    };

    makeChart('homePlanChart', {
      type: 'doughnut',
      data: {
        labels: ['Done', 'Pending', 'Overdue'],
        datasets: [{
          data: [
            pl.done,
            Math.max(0, pl.pending - pl.overdue),
            pl.overdue
          ],
          backgroundColor: ['#16a34a', '#2563eb', '#ef4444'],
          borderWidth: 0
        }]
      },
      options: {
        ...chartCommon(),
        cutout: '66%',
        scales: {}
      }
    });

    setFoot(
      'homePlanFoot',
      `${toNum(pl.pct)}% hoàn thành • ${toNum(pl.overdue)} target quá hạn`
    );

    if (data.report) {
      const items = data.report.items || [];

      makeChart('homeReportChart', {
        type: 'bar',
        data: {
          labels: items.map(x => `Line ${x.line}`),
          datasets: [
            {
              label: 'LE %',
              data: items.map(x => toNum(x.le)),
              backgroundColor: '#2563eb',
              borderRadius: 8
            },
            {
              label: 'EPL',
              data: items.map(x => toNum(x.epl)),
              backgroundColor: '#38bdf8',
              borderRadius: 8
            },
          ]
        },
        options: {
          ...chartCommon(),
          plugins: {
            ...chartCommon().plugins,
            legend: { position: 'bottom' }
          }
        }
      });

      setFoot(
        'homeReportFoot',
        `LE TB ${data.report.avgLe || 0}% • EPL TB ${data.report.avgEpl || 0} • ${data.report.failLines || 0} line dưới ngưỡng ${LE_OK_THRESHOLD}`
      );
    } else {
      setDisabledCard('homeReportChart', 'Tài khoản này không có quyền xem Report.');
      setFoot('homeReportFoot', 'Chỉ supervisor/admin xem được dữ liệu Report.');
    }

    if (data.rcfa) {
      const rows = data.rcfa.byStatus || [];

      makeChart('homeRcfaChart', {
        type: 'doughnut',
        data: {
          labels: rows.map(x => x.status),
          datasets: [{
            data: rows.map(x => x.count),
            backgroundColor: ['#2563eb', '#f59e0b', '#16a34a', '#ef4444', '#8b5cf6', '#94a3b8'],
            borderWidth: 0
          }]
        },
        options: {
          ...chartCommon(),
          cutout: '64%',
          scales: {}
        }
      });

      setFoot(
        'homeRcfaFoot',
        `${data.rcfa.rows.length} RCFA từ ${data.rcfa.from} đến ${data.rcfa.to}`
      );
    } else {
      setDisabledCard('homeRcfaChart', 'Tài khoản này không có quyền xem RCFA.');
      setFoot('homeRcfaFoot', 'Chỉ supervisor/admin xem được RCFA Report.');
    }

    if (data.follow) {
      const rows = Array.isArray(data.follow.byPlanType)
        ? data.follow.byPlanType.filter(x => toNum(x.count) > 0)
        : [];

      const labels = rows.length
        ? rows.map(x => x.name)
        : ['Không có dữ liệu'];

      const values = rows.length
        ? rows.map(x => x.count)
        : [0];

      makeChart('homeFollowChart', {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: 'Morning Report',
            data: values,
            backgroundColor: '#2563eb',
            borderRadius: 10
          }]
        },
        options: {
          ...chartCommon(),
          indexAxis: rows.length > 4 ? 'y' : 'x',
          plugins: {
            ...chartCommon().plugins,
            legend: { display: false }
          }
        }
      });

      setFoot(
        'homeFollowFoot',
        `${toNum(data.follow.total)} Morning Report trong 7 ngày gần nhất • ${rows.length} loại công việc (${data.follow.from} → ${data.follow.to})`
      );
    } else {
      setDisabledCard('homeFollowChart', 'Tài khoản này không có quyền xem Morning Report.');
      setFoot('homeFollowFoot', 'Chỉ supervisor/admin xem được Morning Report.');
    }

    if (data.improve) {
      const rows = data.improve.byStatus || [];

      makeChart('homeImproveChart', {
        type: 'doughnut',
        data: {
          labels: rows.map(x => x.status),
          datasets: [{
            data: rows.map(x => x.count),
            backgroundColor: ['#f59e0b', '#38bdf8', '#2563eb', '#16a34a', '#ef4444', '#94a3b8'],
            borderWidth: 0
          }]
        },
        options: {
          ...chartCommon(),
          cutout: '64%',
          scales: {}
        }
      });

      setFoot(
        'homeImproveFoot',
        `${data.improve.total} đề xuất • ${data.improve.pending} pending • ${data.improve.approved} approved`
      );
    } else {
      setDisabledCard('homeImproveChart', 'Không tải được dữ liệu đề xuất cải tiến.');
      setFoot('homeImproveFoot', 'Kiểm tra API improvements theo quyền tài khoản.');
    }

    if (data.pm) {
      const rows = data.pm.byLine || [];

      makeChart('homePmChart', {
        type: 'bar',
        data: {
          labels: rows.map(x => `Line ${x.line}`),
          datasets: [{
            label: 'Số báo cáo',
            data: rows.map(x => x.count),
            backgroundColor: '#2563eb',
            borderRadius: 10
          }]
        },
        options: {
          ...chartCommon(),
          plugins: {
            ...chartCommon().plugins,
            legend: { display: false }
          }
        }
      });

      setFoot(
        'homePmFoot',
        `${data.pm.total30} báo cáo trong 30 ngày • ${data.pm.imageCount} báo cáo có hình ảnh`
      );
    } else {
      setDisabledCard('homePmChart', 'Không tải được dữ liệu báo cáo sau bảo dưỡng.');
      setFoot('homePmFoot', 'Kiểm tra API pm-report theo quyền tài khoản.');
    }

    if (data.shift) {
      const rows = data.shift.byShift || [];

      makeChart('homeShiftChart', {
        type: 'bar',
        data: {
          labels: rows.map(x => x.shift),
          datasets: [{
            label: 'Số ca',
            data: rows.map(x => x.count),
            backgroundColor: '#38bdf8',
            borderRadius: 10
          }]
        },
        options: {
          ...chartCommon(),
          plugins: {
            ...chartCommon().plugins,
            legend: { display: false }
          }
        }
      });

      setFoot(
        'homeShiftFoot',
        `${data.shift.total} ca • ${data.shift.employeeCount} nhân sự • ${data.shift.weekLabel}`
      );
    } else {
      setDisabledCard('homeShiftChart', 'Không tải được dữ liệu ca làm việc tuần.');
      setFoot('homeShiftFoot', 'Kiểm tra API schedule hoặc quyền tài khoản.');
    }

    if (data.kpiScore) {
      const rows = data.kpiScore.top || [];

      makeChart('homeKpiScoreChart', {
        type: 'bar',
        data: {
          labels: rows.map(x => x.name),
          datasets: [{
            label: 'Điểm KPI',
            data: rows.map(x => x.total),
            backgroundColor: '#2563eb',
            borderRadius: 12
          }]
        },
        options: {
          ...chartCommon(),
          indexAxis: 'y',
          plugins: {
            ...chartCommon().plugins,
            legend: { display: false }
          },
          scales: {
            x: {
              ...chartCommon().scales.x,
              beginAtZero: true,
              suggestedMax: 100
            },
            y: {
              ...chartCommon().scales.y,
              grid: { display: false }
            }
          }
        }
      });

      renderKpiScoreDetails(data.kpiScore);

      setFoot(
        'homeKpiScoreFoot',
        `Tuần ${data.kpiScore.week} • ${data.kpiScore.year} • Điểm TB ${data.kpiScore.avg} • ${data.kpiScore.totalPeople} nhân sự • Hiển thị top ${rows.length}`
      );
    } else {
      setDisabledCard('homeKpiScoreChart', 'Không tải được dữ liệu điểm KPI.');
      setHtml('homeKpiScoreMini', `<div class="home-mini-card">Không có dữ liệu KPI.</div>`);
      setHtml('homeKpiScoreBuckets', '');
      setHtml('homeKpiScoreRank', '');
      setHtml('homeKpiScoreComponents', '');
      setFoot('homeKpiScoreFoot', 'Kiểm tra file /data/EMS_DATA.xlsx hoặc sheet HISTORY/BẢNG ĐIỂM.');
    }
  }

  function renderKpis(data) {
    const grid = $('homeKpiGrid');
    if (!grid) return;

    const lineCount = data.lines?.visibleLines?.length || 0;
    const machineCount = (data.lines?.visibleLines || []).reduce((s, x) => s + toNum(x.machineCount), 0);
    const taskPending = toNum(data.tasks?.summary?.pending);
    const emsPending = toNum(data.emsWork?.pending);
    const criOver = toNum(data.critical?.over);
    const criSoon = toNum(data.critical?.soon);
    const planPct = toNum(data.plan?.pct);
    const reportLe = data.report ? `${data.report.avgLe || 0}%` : '—';

    grid.innerHTML = [
      kpi(
        'Line / Máy',
        `${lineCount} / ${machineCount}`,
        'Theo line của từng người',
        '🏭',
        'ok',
        lineCount ? 82 : 10
      ),
      kpi(
        'Task đang mở',
        taskPending,
        'Nhiệm vụ chưa hoàn thành',
        '🔔',
        taskPending ? 'warning' : 'ok',
        taskPending ? Math.min(100, 25 + taskPending * 8) : 8
      ),
      kpi(
        'EMS pending',
        emsPending,
        'TODO + Checklist đang mở',
        '🧾',
        emsPending ? 'warning' : 'ok',
        emsPending ? Math.min(100, 28 + emsPending * 5) : 8
      ),
      kpi(
        'Critical Alert',
        criOver + criSoon,
        `${criOver} quá hạn • ${criSoon} sắp tới hạn`,
        '⚠️',
        criOver ? 'danger' : criSoon ? 'warning' : 'ok',
        criOver ? 95 : criSoon ? 68 : 8
      ),
      kpi(
        'Plan Progress',
        `${planPct}%`,
        `${toNum(data.plan?.done)}/${toNum(data.plan?.total)} target ngày`,
        '📈',
        planPct >= 80 ? 'ok' : planPct >= 50 ? 'warning' : 'danger',
        planPct
      ),
      kpi(
        'LE hôm nay',
        reportLe,
        data.report ? `${data.report.failLines || 0} line dưới ngưỡng` : 'Không có quyền Report',
        '📊',
        data.report?.failLines ? 'danger' : 'ok',
        data.report ? Math.max(8, Math.min(100, toNum(data.report.avgLe))) : 8
      ),
    ].join('');
  }

  async function collectData() {
    const me = await api('/api/me');
    const user = me.user || {};
    const role = String(user.role || window.role || '').toLowerCase();

    const [
      taskR,
      linesR,
      planR,
      criticalR,
      reportR,
      rcfaR,
      followR,
      improveR,
      pmR,
      shiftR,
      kpiScoreR
    ] = await Promise.allSettled([
      api('/api/tasks/notifications'),
      api('/api/line-machine/lines'),
      api(`/api/plan/tree?year=${new Date().getFullYear()}`),
      loadCritical(),
      loadReportToday(role),
      loadRcfa(role),
      loadFollowStats(role),
      loadImprovements(role),
      loadPmReport(role),
      loadWeeklyShifts(role),
      loadWeeklyKpiScore(),
    ]);

    const allLines = linesR.status === 'fulfilled'
      ? (linesR.value.lines || [])
      : [];

    const allowed = role === 'admin'
      ? null
      : splitLines(user.lines || user.line || '');

    const visibleLines = allowed === null
      ? allLines
      : allLines.filter(l => allowed.includes(String(l.id)) || allowed.includes(String(l.name)));

    const emsWork = await loadLineWork(visibleLines).catch(err => ({
      error: err.message,
      total: 0,
      done: 0,
      pending: 0,
      cancel: 0,
      byLine: []
    }));

    const plan = planR.status === 'fulfilled'
      ? computePlan(planR.value.items || [])
      : computePlan([]);

    return {
      user,
      role,
      tasks: taskR.status === 'fulfilled' ? taskR.value : { summary: {} },
      lines: {
        allLines,
        visibleLines
      },
      emsWork,
      critical: criticalR.status === 'fulfilled'
        ? criticalR.value
        : {
          total: 0,
          over: 0,
          soon: 0,
          ok: 0,
          byLine: []
        },
      plan,
      report: reportR.status === 'fulfilled' ? reportR.value : null,
      rcfa: rcfaR.status === 'fulfilled' ? rcfaR.value : null,
      follow: followR.status === 'fulfilled' ? followR.value : null,
      improve: improveR.status === 'fulfilled' ? improveR.value : null,
      pm: pmR.status === 'fulfilled' ? pmR.value : null,
      shift: shiftR.status === 'fulfilled' ? shiftR.value : null,
      kpiScore: kpiScoreR.status === 'fulfilled' ? kpiScoreR.value : null,
    };
  }

  async function loadDashboard() {
    if (isLoading) return;

    isLoading = true;

    const btn = $('homeRefreshBtn');
    if (btn) btn.disabled = true;

    const grid = $('homeKpiGrid');
    if (grid) {
      grid.innerHTML = '<div class="home-skeleton">Đang tải dashboard...</div>';
    }

    try {
      await ensureChartJs();

      const data = await collectData();

      renderKpis(data);
      renderQuickActions(data.role);
      renderCharts(data);
      bindNavigate();

      const t = $('homeLastUpdated');
      if (t) t.textContent = `Cập nhật: ${fmtDateTime()}`;
    } catch (err) {
      console.error('[HOME_DASHBOARD] load error:', err);

      if (grid) {
        grid.innerHTML = `<div class="home-skeleton">Không tải được dashboard: ${esc(err.message || String(err))}</div>`;
      }
    } finally {
      if (btn) btn.disabled = false;
      isLoading = false;
    }
  }

  window.initHomeDashboard = function initHomeDashboard() {
    const root = $('homeDashboardRoot');
    if (!root) return;

    const btn = $('homeRefreshBtn');

    if (btn && !btn.__homeBound) {
      btn.__homeBound = true;
      btn.addEventListener('click', loadDashboard);
    }

    bindNavigate();
    loadDashboard();
  };
})();