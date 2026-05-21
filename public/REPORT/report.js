
(function () {
  const $ = (id) => document.getElementById(id);

  const elDate = $('repDate');
  const elSupervisorField = $('repSupervisorField');
  const elSupervisor = $('repSupervisor');
  const elSave = $('repSave');
  const elReload = $('repReload');
  const elMeta = $('repMeta');
  const elLeEplBody = $('repLeEplBody');
  const elExplainBody = $('repExplainBody');
  const elChart = $('repLeEplChart');
  const elChartNote = $('repChartNote');
  const toast = $('repToast');

  const elDailyNew = $('repDailyNew');
  const elDailyAdd = $('repDailyAdd');
  const elDailyList = $('repDailyList');
  const elDailyMeta = $('repDailyMeta');
  const elDailyDonut = $('repDailyDonut');

  const elKeyNew = $('repKeyNew');
  const elKeyAdd = $('repKeyAdd');
  const elKeyList = $('repKeyList');
  const elKeyMeta = $('repKeyMeta');
  const elKeyDonut = $('repKeyDonut');

  const elExport = $('repExport');
  const elRcfaReportDay = $('repRcfaReportDay');
  const elRcfaReportWeek = $('repRcfaReportWeek');
  const elExportModal = $('repExportModal');
  const elExportBackdrop = $('repExportBackdrop');
  const elExportClose = $('repExportClose');
  const elExportCancel = $('repExportCancel');
  const elExportDo = $('repExportDo');
  const elExportImgs = $('repExportImgs');

  const elExplainAutoState = $('repExplainAutoState');

  let _explainAutoTimer = 0;
  let _explainAutoSaving = false;
  let _explainAutoPending = false;
  let _explainLastSavedJson = '';

  function setExplainAutoState(text, type = '') {
    if (!elExplainAutoState) return;
    elExplainAutoState.textContent = text;
    elExplainAutoState.className = `rep-badge ${type}`.trim();
  }

  function buildExplainSavePayload() {
    return {
      date: String(elDate?.value || '').trim(),
      supervisorId: String(elSupervisor?.value || '').trim(),
      items: (Array.isArray(items) ? items : []).map(it => ({
        line: String(it?.line || '').trim(),
        explainRows: Array.isArray(it?.explainRows) ? it.explainRows.map(r => ({
          id: String(r?.id || '').trim(),
          machine: String(r?.machine || '').trim(),
          reason: String(r?.reason || '').trim(),
          stopMinutes: String(r?.stopMinutes ?? '').trim(),
          frequency: String(r?.frequency ?? '').trim(),
          action: String(r?.action || '').trim(),
          preventiveSolution: String(r?.preventiveSolution || '').trim(),
        })) : []
      }))
    };
  }

  async function saveExplainAutosaveNow() {
    const payload = buildExplainSavePayload();
    const json = JSON.stringify(payload);

    if (!payload.date) return;
    if (json === _explainLastSavedJson) {
      setExplainAutoState('Đã lưu');
      return;
    }

    if (_explainAutoSaving) {
      _explainAutoPending = true;
      return;
    }

    _explainAutoSaving = true;
    setExplainAutoState('Đang lưu...');

    try {
      if (role === 'admin') {
        const sid = String(payload.supervisorId || '').trim();

        if (!sid || sid === '__all__') {
          await api('/api/admin/report/daily-explain-all', {
            method: 'POST',
            body: JSON.stringify({
              date: payload.date,
              items: payload.items
            })
          });
        } else {
          await api('/api/admin/report/daily-explain', {
            method: 'POST',
            body: JSON.stringify({
              date: payload.date,
              supervisorId: sid,
              items: payload.items
            })
          });
        }
      } else {
        // Chỉ autosave phần LE/EPL + explainRows, không gửi Daily/Key jobs
        await api('/api/supervisor/report/daily', {
          method: 'POST',
          body: JSON.stringify({
            date: payload.date,
            items: (Array.isArray(items) ? items : []).map(it => ({
              line: String(it?.line || '').trim(),
              le: String(it?.le ?? '').trim(),
              epl: String(it?.epl ?? '').trim(),
              explainRows: Array.isArray(it?.explainRows) ? it.explainRows.map(r => ({
                id: String(r?.id || '').trim(),
                machine: String(r?.machine || '').trim(),
                reason: String(r?.reason || '').trim(),
                stopMinutes: String(r?.stopMinutes ?? '').trim(),
                frequency: String(r?.frequency ?? '').trim(),
                action: String(r?.action || '').trim(),
                preventiveSolution: String(r?.preventiveSolution || '').trim(),
              })) : []
            }))
          })
        });
      }

      _explainLastSavedJson = json;
      setExplainAutoState('Đã lưu');
    } catch (e) {
      console.error('[Explain autosave] error:', e);
      setExplainAutoState('Lỗi lưu');
    } finally {
      _explainAutoSaving = false;

      if (_explainAutoPending) {
        _explainAutoPending = false;
        saveExplainAutosaveNow();
      }
    }
  }

  function scheduleExplainAutoSave() {
    clearTimeout(_explainAutoTimer);
    setExplainAutoState('Đang nhập...');

    _explainAutoTimer = setTimeout(() => {
      saveExplainAutosaveNow();
    }, 900);
  }

  function resetExplainAutosaveSnapshot() {
    _explainLastSavedJson = JSON.stringify(buildExplainSavePayload());
    setExplainAutoState('Đã lưu');
  }

  // preview elements (may be injected if missing)
  let elPreviewWrap = $('repPreviewWrap');
  let elPreviewFrame = $('repPreviewFrame');
  let elExportPrint = $('repExportPrint');

  let me = null;
  let role = null;
  let supervisors = [];

  // state
  let lines = [];
  let items = [];
  let dailyJobs = [];
  let keyJobs = [];    // {id, title, done}
  let readOnly = false;
  let canEditExplain = false;
  let canSave = false;

  // export (only used at export time, not saved)
  let exportFilesByLine = {};
  let lastPreviewHTML = '';

  const LE_OK_THRESHOLD = 96.75;
  const MACHINE_OPTIONS = ['A3S', 'CBP30', 'Hilex', 'MS30', 'SA30', 'Meurer', 'SW40', 'A1', 'CBP12', 'CFA124-36', 'BUFFER', 'SA', 'SK', 'TP', 'A3F', 'CP25', 'CBP32', 'Robot'];

  function todayISO(offsetDays = 0) {
    const d = new Date();
    if (offsetDays) d.setDate(d.getDate() + Number(offsetDays));
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function parseLines(s) {
    return String(s || '')
      .replace(/[.;]/g, ',')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
  }

  function lineToNum(x) {
    const n = parseInt(String(x ?? '').trim(), 10);
    return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
  }

  function sortLinesAsc(arr) {
    return (Array.isArray(arr) ? arr : [])
      .map(x => String(x).trim())
      .filter(Boolean)
      // unique
      .filter((v, i, a) => a.indexOf(v) === i)
      // numeric sort
      .sort((a, b) => lineToNum(a) - lineToNum(b));
  }

  function toastMsg(msg, type = 'ok') {
    if (!toast) return;
    toast.textContent = msg;
    toast.className = `rep-toast ${type}`;
    toast.style.opacity = '1';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => {
      toast.style.opacity = '0';
    }, 2400);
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

  function normalizeExplainRows(v) {
    // v có thể là mảng explainRows hoặc string explain cũ
    if (Array.isArray(v)) {
      return v.map(x => ({
        id: String(x?.id || '').trim() || uid(),
        machine: String(x?.machine || '').trim(),
        reason: String(x?.reason || '').trim(),
        stopMinutes: String(x?.stopMinutes ?? '').trim(),
        frequency: String(x?.frequency ?? '').trim(),

        // NEW: tách 2 cột (fallback dữ liệu cũ dùng solution)
        action: String((x?.action ?? x?.solution) || '').trim(),
        preventiveSolution: String((x?.preventiveSolution ?? x?.prevention ?? x?.prevent) || '').trim(),
      }));
    }

    const s = String(v || '').trim();
    if (!s) return [];
    return [{
      id: uid(),
      machine: '',
      reason: s,
      stopMinutes: '',
      frequency: '',
      action: '',
      preventiveSolution: ''
    }];
  }

  function combineExplainSolution(er) {
    const legacy = String(er?.solution || '').trim(); // dữ liệu cũ
    if (legacy) return legacy;

    const action = String(er?.action || '').trim();
    const prev = String(er?.preventiveSolution || '').trim();
    if (action && prev) return `Hành động: ${action}\nGiải pháp phòng ngừa: ${prev}`;
    return action || prev || '';
  }

  function ensureItemsForLines(lineList) {
    const map = new Map(items.map(i => [String(i.line), i]));
    items = lineList.map(line => {
      const old = map.get(String(line));
      return {
        line: String(line),
        le: old?.le ?? '',
        epl: old?.epl ?? '',
        leFailStreak: Number(old?.leFailStreak || 0),
        explainRows: normalizeExplainRows(old?.explainRows ?? old?.explain)
      };
    });
  }

  function fmtRole(r) {
    if (r === 'admin') return 'Admin';
    if (r === 'supervisor') return 'Giám sát';
    return r || '';
  }

  function renderMeta() {
    const d = elDate?.value || '—';
    const who = (role === 'admin')
      ? (elSupervisor?.selectedOptions?.[0]?.textContent || '—')
      : (me?.fullName || me?.username || '—');
    elMeta.textContent = `${d} · ${who} (${fmtRole(role)})`;
  }

  function inputCell({ value, placeholder, onInput, type = 'number', min = '0', max = '9999', step = '0.01', disabled }) {
    const inp = document.createElement('input');
    inp.className = 'rep-input';
    inp.type = type;

    if (type === 'number') {
      inp.min = min;
      inp.max = max;
      inp.step = String(step);
      inp.inputMode = 'decimal';
    }

    inp.placeholder = placeholder || '';
    inp.value = value ?? '';
    inp.disabled = (disabled ?? readOnly);
    inp.addEventListener('input', onInput);
    return inp;
  }

  function textareaCell({ value, placeholder, onInput, disabled }) {
    const ta = document.createElement('textarea');
    ta.className = 'rep-textarea';
    ta.placeholder = placeholder || '';
    ta.value = value ?? '';
    ta.disabled = (disabled ?? readOnly);
    ta.addEventListener('input', onInput);
    return ta;
  }

  function machineSelectCell({ value, onChange, disabled }) {
    const sel = document.createElement('select');
    sel.className = 'rep-input';
    sel.disabled = (disabled ?? readOnly);

    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = '-- Chọn máy --';
    sel.appendChild(opt0);

    MACHINE_OPTIONS.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      sel.appendChild(opt);
    });

    sel.value = value ?? '';
    sel.addEventListener('change', onChange);
    return sel;
  }

  function updateStatusPill(pill, it) {
    const le = numOrNull(it?.le);
    const epl = numOrNull(it?.epl);

    // Chưa nhập đủ LE & EPL => Không sản xuất
    if (le == null || epl == null) {
      pill.className = 'rep-pill neutral';
      pill.textContent = 'Không sản xuất';
      return;
    }

    if (le >= LE_OK_THRESHOLD) {
      pill.className = 'rep-pill good';
      pill.textContent = 'Đạt';
    } else {
      pill.className = 'rep-pill bad';
      pill.textContent = 'Không đạt';
    }
  }

  function updateRowStatusClass(tr, it) {
    const le = numOrNull(it?.le);
    const epl = numOrNull(it?.epl);

    tr.classList.remove('is-good', 'is-bad', 'is-neu');

    if (le == null || epl == null) {
      tr.classList.add('is-neu'); // Không sản xuất
      return;
    }

    if (le >= LE_OK_THRESHOLD) tr.classList.add('is-good');
    else tr.classList.add('is-bad');
  }

  function statusPillForItem(it) {
    const pill = document.createElement('span');
    updateStatusPill(pill, it);
    return pill;
  }

  function renderLeEplTable() {
    elLeEplBody.innerHTML = '';
    items.forEach((it, idx) => {
      const tr = document.createElement('tr');
      updateRowStatusClass(tr, it);

      const tdLine = document.createElement('td');
      tdLine.innerHTML = `<div class="rep-line">L${it.line}</div>`;

      const tdLe = document.createElement('td');
      const pill = statusPillForItem(it);

      tdLe.appendChild(inputCell({
        value: it.le, placeholder: 'VD: 98.5',
        onInput: (e) => {
          items[idx].le = e.target.value;

          updateStatusPill(pill, items[idx]);
          updateRowStatusClass(tr, items[idx]);

          syncExplainHint(idx);
          renderExplainTable();
          renderChart();
        }
      }));

      const tdEpl = document.createElement('td');
      tdEpl.appendChild(inputCell({
        value: it.epl, placeholder: 'VD: 1.2',
        onInput: (e) => {
          items[idx].epl = e.target.value;

          updateStatusPill(pill, items[idx]);
          updateRowStatusClass(tr, items[idx]);

          syncExplainHint(idx);
          renderChart();
        }
      }));

      const tdSt = document.createElement('td');
      tdSt.appendChild(pill);

      tr.appendChild(tdLine);
      tr.appendChild(tdLe);
      tr.appendChild(tdEpl);
      tr.appendChild(tdSt);

      elLeEplBody.appendChild(tr);

      syncExplainHint(idx);
    });
  }

  function renderExplainTable() {
    elExplainBody.innerHTML = '';

    let any = false;

    items.forEach((it, idx) => {
      // ✅ Ẩn line LE đạt hoặc không sản xuất
      if (!shouldShowExplainForItem(it)) return;
      any = true;

      // ===== Group row (Line + Bar) =====
      const group = document.createElement('tr');
      group.className = 'rep-explaingroup';
      group.style.background = '#f8fafc';

      const tdLine = document.createElement('td');
      tdLine.innerHTML = `<div class="rep-line">${it.line}</div>`;

      const tdGroup = document.createElement('td');
      tdGroup.colSpan = 7;

      const bar = document.createElement('div');
      bar.className = 'rep-explaingroupbar';
      bar.style.display = 'flex';
      bar.style.justifyContent = 'space-between';
      bar.style.alignItems = 'center';
      bar.style.gap = '12px';

      const hint = document.createElement('div');
      hint.className = 'rep-hint';
      hint.id = `repHint_${idx}`;

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'rep-btn';
      addBtn.textContent = '+ Thêm dòng';
      addBtn.disabled = !canEditExplain;
      addBtn.addEventListener('click', () => {
        if (!canEditExplain) return;
        if (!Array.isArray(items[idx].explainRows)) items[idx].explainRows = [];
        items[idx].explainRows.push({
          id: uid(),
          machine: '',
          reason: '',
          stopMinutes: '',
          frequency: '',
          action: '',
          preventiveSolution: ''
        });
        renderExplainTable();
        scheduleExplainAutoSave();
      });

      bar.appendChild(hint);
      bar.appendChild(addBtn);
      tdGroup.appendChild(bar);

      group.appendChild(tdLine);
      group.appendChild(tdGroup);
      elExplainBody.appendChild(group);

      // ===== Detail rows =====
      const rows = Array.isArray(it.explainRows) ? it.explainRows : [];
      rows.forEach((r, jdx) => {
        const tr = document.createElement('tr');

        const tdLineBlank = document.createElement('td');
        tdLineBlank.innerHTML = '';

        const tdMachine = document.createElement('td');
        tdMachine.appendChild(machineSelectCell({
          value: r.machine,
          onChange: (e) => {
            items[idx].explainRows[jdx].machine = e.target.value;
            scheduleExplainAutoSave();
          },
          disabled: !canEditExplain
        }));

        const tdReason = document.createElement('td');
        tdReason.appendChild(textareaCell({
          value: r.reason,
          placeholder: 'Nhập lý do giải trình…',
          onInput: (e) => {
            items[idx].explainRows[jdx].reason = e.target.value;
            scheduleExplainAutoSave();
          },
          disabled: !canEditExplain
        }));

        const tdStop = document.createElement('td');
        tdStop.appendChild(inputCell({
          value: r.stopMinutes,
          placeholder: 'VD: 30',
          type: 'number',
          min: '0',
          max: '99999',
          step: '1',
          onInput: (e) => {
            items[idx].explainRows[jdx].stopMinutes = e.target.value;

            const stop = toNum(e.target.value);
            const freq = toNum(items[idx].explainRows[jdx]?.frequency);

            const btn = document.getElementById(`rcfa_${idx}_${jdx}`);
            if (btn) {
              btn.disabled = !(canEditExplain && canEnableRcfa(stop, freq));
              btn.title = rcfaTooltip(stop, freq);
            }

            scheduleExplainAutoSave();
          },
          disabled: !canEditExplain
        }));

        const tdFreq = document.createElement('td');
        tdFreq.appendChild(inputCell({
          value: r.frequency,
          placeholder: 'VD: 1',
          type: 'number',
          min: '0',
          max: '99999',
          step: '1',
          onInput: (e) => {
            items[idx].explainRows[jdx].frequency = e.target.value;

            const stop = toNum(items[idx].explainRows[jdx]?.stopMinutes);
            const freq = toNum(e.target.value);

            const btn = document.getElementById(`rcfa_${idx}_${jdx}`);
            if (btn) {
              btn.disabled = !(canEditExplain && canEnableRcfa(stop, freq));
              btn.title = rcfaTooltip(stop, freq);
            }

            scheduleExplainAutoSave();
          },
          disabled: !canEditExplain
        }));

        const tdAction = document.createElement('td');
        tdAction.appendChild(textareaCell({
          value: r.action,
          placeholder: 'Nhập hành động…',
          onInput: (e) => {
            items[idx].explainRows[jdx].action = e.target.value;
            scheduleExplainAutoSave();
          },
          disabled: !canEditExplain
        }));

        const tdPrevent = document.createElement('td');
        tdPrevent.appendChild(textareaCell({
          value: r.preventiveSolution,
          placeholder: 'Nhập giải pháp phòng ngừa…',
          onInput: (e) => {
            items[idx].explainRows[jdx].preventiveSolution = e.target.value;
            scheduleExplainAutoSave();
          },
          disabled: !canEditExplain
        }));

        const tdAct = document.createElement('td');
        const act = document.createElement('div');
        act.className = 'rep-act';

        const rcfaBtn = document.createElement('button');
        rcfaBtn.type = 'button';
        rcfaBtn.className = 'rep-btn primary';
        rcfaBtn.textContent = 'RCFA';
        rcfaBtn.id = `rcfa_${idx}_${jdx}`;

        const initStop = toNum(r?.stopMinutes);
        const initFreq = toNum(r?.frequency);
        rcfaBtn.disabled = !(canEditExplain && canEnableRcfa(initStop, initFreq));
        rcfaBtn.title = rcfaTooltip(initStop, initFreq);

        rcfaBtn.addEventListener('click', () => {
          if (rcfaBtn.disabled) return;

          openRcfaModal({
            line: String(items[idx].line),
            date: String(elDate.value || '').trim(),
            stopMinutes: Number(String(items[idx].explainRows[jdx]?.stopMinutes ?? 0)) || 0,
            frequencyTotal: Number(String(items[idx].explainRows[jdx]?.frequency ?? 0)) || 0,
            machine: String(items[idx].explainRows[jdx]?.machine || ''),
            reason: String(items[idx].explainRows[jdx]?.reason || ''),
            solution: combineExplainSolution(items[idx].explainRows[jdx] || {}),
            explainRowId: String(items[idx].explainRows[jdx]?.id || '').trim(),
            trackContext: {
              date: String(elDate.value || '').trim(),
              line: String(items[idx].line || '').trim(),
              machine: String(items[idx].explainRows[jdx]?.machine || ''),
              reason: String(items[idx].explainRows[jdx]?.reason || ''),
            }
          });
        });

        const del = document.createElement('button');
        del.className = 'rep-iconbtn';
        del.type = 'button';
        del.title = 'Xóa dòng';
        del.textContent = '✕';
        del.disabled = !canEditExplain;
        del.addEventListener('click', () => {
          if (!canEditExplain) return;
          items[idx].explainRows.splice(jdx, 1);
          renderExplainTable();
          scheduleExplainAutoSave();
        });

        act.appendChild(rcfaBtn);
        act.appendChild(del);
        tdAct.appendChild(act);

        tr.appendChild(tdLineBlank);
        tr.appendChild(tdMachine);
        tr.appendChild(tdReason);
        tr.appendChild(tdStop);
        tr.appendChild(tdFreq);
        tr.appendChild(tdAction);
        tr.appendChild(tdPrevent);
        tr.appendChild(tdAct);
        elExplainBody.appendChild(tr);
      });

      syncExplainHint(idx);
    });

    if (!any) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="8" class="muted">Tất cả line đạt hoặc không sản xuất — không có giải trình.</td>`;
      elExplainBody.appendChild(tr);
    }
  }

  function renderTables() {
    renderLeEplTable();
    renderExplainTable();
  }

  function syncExplainHint(idx) {
    const it = items[idx];
    const hint = document.getElementById(`repHint_${idx}`);
    if (!hint) return;

    // Không sản xuất => không cần giải trình
    if (!isProducingItem(it)) {
      hint.textContent = '';
      hint.className = 'rep-hint';
      return;
    }

    const le = numOrNull(it.le);
    if (le <= LE_OK_THRESHOLD) {
      hint.textContent = `Cần giải trình (LE ≤ ${LE_OK_THRESHOLD})`;
      hint.className = 'rep-hint warn';
    } else {
      hint.textContent = 'LE đạt';
      hint.className = 'rep-hint ok';
    }
  }

  function safeNum(x) {
    const v = Number(x);
    return isFinite(v) ? v : null;
  }

  function shouldShowExplainForItem(it) {
    if (!isProducingItem(it)) return false;       // không sản xuất => ẩn
    const le = numOrNull(it?.le);
    if (le == null) return false;
    return le <= LE_OK_THRESHOLD;                 // LE đạt (> threshold) => ẩn
  }

  function numOrNull(x) {
    const s = String(x ?? '').trim();
    if (!s) return null;          // '' => null (chưa nhập)
    const v = Number(s);
    return isFinite(v) ? v : null;
  }

  function isProducingItem(it) {
    const le = numOrNull(it?.le);
    const epl = numOrNull(it?.epl);
    return le != null && epl != null;
  }

  function sumStopMinutesForLine(item) {
    const rows = Array.isArray(item?.explainRows) ? item.explainRows : [];
    return rows.reduce((acc, r) => {
      const v = Number(String(r?.stopMinutes ?? '').trim());
      return acc + (isFinite(v) ? v : 0);
    }, 0);
  }

  function sumFrequencyForLine(item) {
    const rows = Array.isArray(item?.explainRows) ? item.explainRows : [];
    return rows.reduce((acc, r) => {
      const v = Number(String(r?.frequency ?? '').trim());
      return acc + (isFinite(v) ? v : 0);
    }, 0);
  }

  function toNum(x) {
    const v = Number(String(x ?? '').trim());
    return isFinite(v) ? v : 0;
  }

  // ✅ RCFA enable khi: downtime >= 30 HOẶC tần suất >= 3
  function canEnableRcfa(stopMinutes, frequency) {
    return toNum(stopMinutes) >= 31 || toNum(frequency) >= 3;
  }

  function rcfaTooltip(stopMinutes, frequency) {
    if (canEnableRcfa(stopMinutes, frequency)) return 'Tạo RCFA';
    return 'Chỉ enable khi downtime ≥ 31 hoặc tần suất ≥ 3';
  }

  // ===== RCFA tracking (Tên RCFA / Trạng thái / Thời gian tạo) =====
  // Lưu ở localStorage theo máy người dùng (không cần backend).
  // Nếu muốn đồng bộ nhiều user/máy, cần làm API backend để lưu tập trung.
  const RCFA_TRACKING_LS_KEY = 'rep_rcfa_tracking_v1';

  function b64encodeUnicode(str) {
    // btoa chỉ hỗ trợ latin1 -> encodeURIComponent để an toàn unicode
    try { return btoa(unescape(encodeURIComponent(String(str ?? '')))); } catch { return ''; }
  }

  function makeRcfaTrackKey({ date, line, machine, reason }) {
    // Key ổn định theo "sự kiện" (ngày/line/máy/lý do)
    const payload = JSON.stringify({
      date: String(date || '').trim(),
      line: String(line || '').trim(),
      machine: String(machine || '').trim(),
      reason: String(reason || '').trim(),
    });
    return b64encodeUnicode(payload);
  }

  function loadRcfaTrackingMap() {
    try {
      const raw = localStorage.getItem(RCFA_TRACKING_LS_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object') ? obj : {};
    } catch {
      return {};
    }
  }

  function saveRcfaTrackingMap(map) {
    try { localStorage.setItem(RCFA_TRACKING_LS_KEY, JSON.stringify(map || {})); } catch { }
  }

  function upsertRcfaTracking(ctx, patch) {
    const key = makeRcfaTrackKey(ctx || {});
    const map = loadRcfaTrackingMap();
    const cur = (map && map[key]) ? map[key] : {};
    map[key] = { ...cur, ...(patch || {}), _key: key };
    saveRcfaTrackingMap(map);
    return map[key];
  }

  function deriveRcfaStatus(approvedBy, result) {
    const apv = String(approvedBy || '').trim();
    const res = String(result || '').trim();
    if (apv && res === 'Đạt') return 'Đã phê duyệt';
    if (apv && res === 'Không đạt') return 'Không được duyệt';
    return 'Đang theo dõi';
  }

  function fmtDateTime(iso) {
    const s = String(iso || '').trim();
    if (!s) return '';
    const d = new Date(s);
    if (isNaN(d.getTime())) return s;
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
  }

  // ===== RCFA Draft (server sync) =====
  const RCFA_DRAFT_AUTOSAVE_MS = 800;

  let _rcfaDraftKey = '';
  let _rcfaDraftCtx = null;
  let _rcfaDraftTimer = 0;
  let _rcfaDraftLastJson = '';
  let _rcfaDraftApplying = false;

  async function fetchRcfaDraft(key) {
    if (!key) return { ok: true, draft: null };
    return api(`/api/report/rcfa-draft?key=${encodeURIComponent(key)}`);
  }

  async function saveRcfaDraft(key, ctx, values) {
    if (!key) return { ok: true };
    return api('/api/report/rcfa-draft', {
      method: 'POST',
      body: JSON.stringify({ key, ctx, values }),
    });
  }

  async function clearRcfaDraft(key) {
    if (!key) return;
    try {
      await api(`/api/report/rcfa-draft?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
    } catch { /* ignore */ }
  }

  function collectRcfaDraftValues(els) {
    // NOTE: modal hiện dùng 3 dòng action: actReason/actAction/actTime/actDone/actCheck
    const actions = [1, 2, 3].map(i => ({
      reason: String(els[`actReason${i}`]?.value || '').trim(),
      action: String(els[`actAction${i}`]?.value || '').trim(),
      time: String(els[`actTime${i}`]?.value || '').trim(),
      done: String(els[`actDone${i}`]?.value || '').trim(),
      check: String(els[`actCheck${i}`]?.value || '').trim(),
    })).filter(a => a.reason || a.action || a.time || a.done || a.check);

    return {
      typeProduct: String(els.typeProduct?.value || '').trim(),
      // backward compatible: có thể draft cũ dùng repeatIssue
      repeat: String((els.repeat?.value ?? els.repeatIssue?.value) || '').trim(),
      analysisBy: String(els.analysisBy?.value || '').trim(),

      what: String(els.what?.value || '').trim(),
      where: String(els.where?.value || '').trim(),
      when: String(els.when?.value || '').trim(),
      who: String(els.who?.value || '').trim(),
      how: String(els.how?.value || '').trim(),

      man: String(els.man?.value || '').trim(),
      material: String(els.material?.value || '').trim(),
      method: String(els.method?.value || '').trim(),

      machineCause: String(els.machineCause?.value || '').trim(),
      env: String(els.env?.value || '').trim(),
      info: String(els.info?.value || '').trim(),

      why1: String(els.why1?.value || '').trim(),
      why2: String(els.why2?.value || '').trim(),
      why3: String(els.why3?.value || '').trim(),
      why4: String(els.why4?.value || '').trim(),
      why5: String(els.why5?.value || '').trim(),

      actions,

      approvedBy: String(els.approvedBy?.value || '').trim(),
      finishTime: String(els.finishTime?.value || '').trim(),
      result: String(els.result?.value || '').trim(),

      // nếu user có thể đổi machine trong form thì lưu luôn
      machine: String(els.machine?.value || '').trim(),
    };
  }

  function applyRcfaDraftValues(els, v) {
    if (!els || !v) return;

    const read = (key, fallback = '') => {
      const val = v[key];
      return (val == null) ? fallback : String(val);
    };

    const setVal = (node, key, fallback = '') => {
      if (!node) return;
      node.value = String(read(key, fallback) || '').trim();
    };

    setVal(els.typeProduct, 'typeProduct');

    // repeat: draft mới dùng repeat, draft cũ có thể dùng repeatIssue
    if (els.repeat) {
      els.repeat.value = String((v.repeat ?? v.repeatIssue ?? '') || '').trim();
    } else {
      setVal(els.repeatIssue, 'repeatIssue');
    }

    setVal(els.analysisBy, 'analysisBy');

    setVal(els.what, 'what');
    setVal(els.where, 'where');
    setVal(els.when, 'when');
    setVal(els.who, 'who');
    setVal(els.how, 'how');
    setVal(els.man, 'man');
    setVal(els.material, 'material');
    setVal(els.method, 'method');

    setVal(els.machineCause, 'machineCause');
    setVal(els.env, 'env');
    setVal(els.info, 'info');

    setVal(els.why1, 'why1');
    setVal(els.why2, 'why2');
    setVal(els.why3, 'why3');
    setVal(els.why4, 'why4');
    setVal(els.why5, 'why5');

    setVal(els.approvedBy, 'approvedBy');
    setVal(els.finishTime, 'finishTime');
    setVal(els.result, 'result');

    // Actions: ưu tiên v.actions (mới). Nếu draft cũ chỉ có actionBy/actionWhat/actionWhen thì map tạm.
    let acts = Array.isArray(v.actions) ? v.actions : [];
    if (!acts.length) {
      const ab = Array.isArray(v.actionBy) ? v.actionBy : [];
      const aw = Array.isArray(v.actionWhat) ? v.actionWhat : [];
      const an = Array.isArray(v.actionWhen) ? v.actionWhen : [];
      acts = ab.map((by, i) => ({ action: String(aw[i] || ''), time: String(an[i] || ''), done: String(by || '') }));
    }

    [1, 2, 3].forEach(i => {
      const a = acts[i - 1] || {};
      if (els[`actReason${i}`]) els[`actReason${i}`].value = String(a.reason || '').trim();
      if (els[`actAction${i}`]) els[`actAction${i}`].value = String(a.action || '').trim();
      if (els[`actTime${i}`]) els[`actTime${i}`].value = String(a.time || '').trim();
      if (els[`actDone${i}`]) els[`actDone${i}`].value = String(a.doneBy || a.done || '').trim();
      if (els[`actCheck${i}`]) els[`actCheck${i}`].value = String(a.checking || a.check || '').trim();
    });

    // nếu có machine trong draft thì set (để user đổi máy + autosave được)
    if (els.machine && (v.machine != null)) els.machine.value = String(v.machine || '').trim();
  }

  async function flushSaveRcfaDraft(els) {
    if (!els?.modal) return;
    if (!_rcfaDraftKey || _rcfaDraftApplying) return;

    try {
      const values = collectRcfaDraftValues(els);
      const json = JSON.stringify(values);
      if (json === _rcfaDraftLastJson) return;
      _rcfaDraftLastJson = json;

      await saveRcfaDraft(_rcfaDraftKey, _rcfaDraftCtx, values);
    } catch {
      // ignore
    }
  }

  function scheduleSaveRcfaDraft(els) {
    if (!_rcfaDraftKey || _rcfaDraftApplying) return;
    if (els.modal.style.display === 'none') return;

    clearTimeout(_rcfaDraftTimer);
    _rcfaDraftTimer = setTimeout(async () => {
      try {
        const values = collectRcfaDraftValues(els);
        const json = JSON.stringify(values);
        if (json === _rcfaDraftLastJson) return;
        _rcfaDraftLastJson = json;

        await saveRcfaDraft(_rcfaDraftKey, _rcfaDraftCtx, values);
        // optional: toast nhẹ (nếu muốn)
        // toastMsg('Đã lưu nháp', 'ok');
      } catch {
        // ignore autosave errors
      }
    }, RCFA_DRAFT_AUTOSAVE_MS);
  }

  function refreshRcfaButtonsForLine(lineIdx) {
    const it = items[lineIdx];
    if (!it) return;

    const rows = Array.isArray(it.explainRows) ? it.explainRows : [];
    rows.forEach((r, jdx) => {
      const btn = document.getElementById(`rcfa_${lineIdx}_${jdx}`);
      if (!btn) return;

      const stop = toNum(r?.stopMinutes);
      const freq = toNum(r?.frequency);

      btn.disabled = !(canEditExplain && canEnableRcfa(stop, freq));
      btn.title = rcfaTooltip(stop, freq);
    });
  }

  // ===== Responsive chart sizing (fits mobile) =====
  const REP_CHART_ASPECT = 280 / 520; // keep the same visual ratio as desktop design
  let _repChartFit = { w: 0, h: 0, dpr: 1 };

  function fitChartCanvas() {
    if (!elChart) return;

    const parent = elChart.parentElement; // .rep-chart-scroll
    const containerW = Math.floor((parent && parent.clientWidth) ? parent.clientWidth : (elChart.clientWidth || 520));

    const isAll = (role === 'admin' && selectedSupervisorId && selectedSupervisorId() === '__all__');
    const n = Math.max(1, (Array.isArray(items) ? items.length : 0));

    // Desktop: fit theo container (không scroll)
    // Mobile: có thể nở rộng + scroll để giữ min-width mỗi cột
    const isMobile = window.matchMedia && window.matchMedia('(max-width: 980px)').matches;

    let cssW = containerW;
    if (isMobile) {
      const minGroupW = isAll ? 95 : 85;                 // min-width mỗi line (mobile)
      const desiredW = Math.floor(140 + n * minGroupW);  // chừa thêm cho padding/trục
      cssW = Math.max(containerW, Math.min(desiredW, 8000));
    }

    let cssH = Math.floor(containerW * REP_CHART_ASPECT);
    cssH = Math.max(200, Math.min(cssH, 420));

    const dpr = Math.max(1, window.devicePixelRatio || 1);

    if (_repChartFit.w === cssW && _repChartFit.h === cssH && _repChartFit.dpr === dpr) return;
    _repChartFit = { w: cssW, h: cssH, dpr };

    if (parent) {
      parent.style.overflowX = (isMobile && cssW > containerW + 1) ? 'auto' : 'hidden';
      parent.style.overflowY = 'hidden';
      parent.style.webkitOverflowScrolling = 'touch';
    }

    elChart.style.width = cssW + 'px';
    elChart.style.maxWidth = 'none';
    elChart.style.margin = '0';
    elChart.style.height = cssH + 'px';
    elChart.style.display = 'block';

    elChart.width = Math.floor(cssW * dpr);
    elChart.height = Math.floor(cssH * dpr);
  }

  function roundRect(ctx, x, y, w, h, r) {
    // handle tiny bars
    if (h <= 0 || w <= 0) return;
    r = Math.max(0, Math.min(r, w / 2, h / 2));

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }

  function drawValueInsideBar(ctx, label, x, y, w, h) {
    if (!label) return;

    // Luôn nằm trong cột: đặt ở gần đỉnh cột nhưng vẫn "lọt" vào trong
    const padIn = 4;
    const minHForText = 14; // nếu cột quá thấp thì thôi/hoặc vẫn vẽ nhưng sẽ khó đọc

    if (h < minHForText) return;

    const tx = x + w / 2;
    const ty = y + padIn; // bên trong, sát đỉnh cột

    ctx.save();
    // clip đúng vùng cột để text không bao giờ "lòi" ra ngoài
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = '11px system-ui, -apple-system, Segoe UI, Roboto, Arial';

    // chữ trắng + shadow nhẹ để đọc rõ trong cột
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1;

    ctx.fillText(label, tx, ty);
    ctx.restore();
  }

  function fmtBarValue(v, digits = 2) {
    if (v == null || !isFinite(v)) return '';
    const s = Number(v).toFixed(digits);
    return s.replace(/\.00$/, '');
  }

  function renderChart() {
    if (!elChart) return;
    fitChartCanvas();
    const ctx = elChart.getContext('2d');
    if (!ctx) return;

    const COL = {
      text: '#0f172a',
      sub: '#64748b',
      grid: '#e2e8f0',
      tick: '#cbd5e1',
      leOk: '#22c55e',
      leBad: '#ef4444',
      epl: '#2563eb',
      thr: 'rgba(239, 68, 68, 0.75)'
    };

    // Draw in CSS pixels; bitmap is scaled by DPR.
    const W = _repChartFit.w || Math.floor(elChart.clientWidth || 520);
    const H = _repChartFit.h || Math.floor(W * REP_CHART_ASPECT);
    const dpr = _repChartFit.dpr || 1;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // padding
    const padL = 30;
    const padR = 30;
    const padT = 10;
    const padB = 50;

    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const n = items.length;
    if (n === 0) {
      if (elChartNote) elChartNote.textContent = 'Không có line.';
      return;
    }

    // Average LE (giống logic phần preview "Tổng hợp + LE/EPL": tính trên line đang sản xuất)
    const producingItems = items.filter(isProducingItem);
    const leValsForAvg = producingItems.map(i => safeNum(i.le)).filter(v => v != null);
    const avgLe = leValsForAvg.length
      ? (leValsForAvg.reduce((a, b) => a + b, 0) / leValsForAvg.length)
      : null;

    const eplVals = items.map(i => safeNum(i.epl)).filter(v => v != null);
    const leMax = 100;

    let eplMax = Math.max(...(eplVals.length ? eplVals : [0]));
    if (!isFinite(eplMax) || eplMax < 0) eplMax = 0;
    if (eplMax > 0) {
      const eplPow = Math.pow(10, Math.floor(Math.log10(eplMax)));
      eplMax = Math.ceil(eplMax / eplPow) * eplPow;
    }
    eplMax = Math.max(40, eplMax);

    // grid + labels
    ctx.strokeStyle = COL.grid;
    ctx.lineWidth = 1;
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, Arial';
    ctx.fillStyle = COL.sub;

    const ticks = 5;
    for (let i = 0; i <= ticks; i++) {
      const y = padT + (plotH * i / ticks);

      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      // left axis: LE
      const leVal = Math.round(leMax * (1 - i / ticks));
      ctx.textAlign = 'start';
      ctx.fillText(String(leVal), 8, y + 4);

      // right axis: EPL
      const eplVal = (eplMax * (1 - i / ticks));
      const txt = (eplVal % 1 === 0) ? String(Math.round(eplVal)) : eplVal.toFixed(2);
      ctx.textAlign = 'left';
      ctx.fillText(txt, padL + plotW + 8, y + 4);
      ctx.textAlign = 'start';
    }

    // Threshold line for LE_OK_THRESHOLD
    const yThr = padT + plotH - (plotH * (LE_OK_THRESHOLD / leMax));
    ctx.save();

    // ✅ nét liền + đậm hơn
    ctx.setLineDash([6, 4]);                 // bỏ nét đứt
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.95)'; // đậm hơn COL.thr
    ctx.lineWidth = 1;

    ctx.beginPath();
    ctx.moveTo(padL, yThr);
    ctx.lineTo(padL + plotW, yThr);
    ctx.stroke();

    ctx.fillStyle = COL.leBad;
    ctx.fillText(`Ngưỡng: ${LE_OK_THRESHOLD}`, padL + 6, yThr - 6);
    ctx.restore();

    // Average line for LE (LE TB) — dùng cùng tập line đang sản xuất như preview export
    if (avgLe != null) {
      const yAvg = padT + plotH - (plotH * (avgLe / leMax));
      ctx.save();

      // ✅ nét liền + đậm hơn
      ctx.setLineDash([6, 4]);                    // bỏ nét đứt
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.90)'; // đậm hơn
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(padL, yAvg);
      ctx.lineTo(padL + plotW, yAvg);
      ctx.stroke();

      ctx.fillStyle = '#2563eb';
      ctx.textAlign = 'end';
      ctx.fillText(`LE TB: ${avgLe.toFixed(2)}`, padL + plotW - 2, yAvg - 6);
      ctx.textAlign = 'start';
      ctx.restore();
    }

    const groupW = plotW / n;

    // bar width tự co giãn để không bị chồng khi nhiều cột
    const maxBarByGroup = Math.max(4, (groupW - 6) / 2);
    const barW = Math.max(4, Math.min(26, groupW * 0.28, maxBarByGroup));

    // legend
    const lx = padL + 6;
    const ly = padT + plotH + 42;

    ctx.fillStyle = COL.leOk; ctx.fillRect(lx, ly - 10, 10, 10);
    ctx.fillStyle = COL.text; ctx.fillText('LE đạt', lx + 14, ly);

    ctx.fillStyle = COL.leBad; ctx.fillRect(lx + 76, ly - 10, 10, 10);
    ctx.fillStyle = COL.text; ctx.fillText('LE không đạt', lx + 90, ly);

    ctx.fillStyle = COL.epl; ctx.fillRect(lx + 196, ly - 10, 10, 10);
    ctx.fillStyle = COL.text; ctx.fillText('EPL', lx + 210, ly);

    // x labels step to avoid overlap
    const labelStep = (groupW < 14) ? 4 : (groupW < 20) ? 3 : (groupW < 28) ? 2 : 1;

    for (let i = 0; i < n; i++) {
      const xCenter = padL + groupW * (i + 0.5);
      const le = safeNum(items[i].le);
      const epl = safeNum(items[i].epl);

      // x labels
      if (i % labelStep === 0) {
        ctx.fillStyle = COL.text;
        ctx.save();
        ctx.translate(xCenter, padT + plotH + 18);
        ctx.rotate(-Math.PI / 6);
        ctx.textAlign = 'center';
        ctx.fillText(`L${String(items[i].line)}`, 0, 0);
        ctx.restore();
        ctx.textAlign = 'start';
      } else {
        ctx.strokeStyle = COL.tick;
        ctx.beginPath();
        ctx.moveTo(xCenter, padT + plotH);
        ctx.lineTo(xCenter, padT + plotH + 4);
        ctx.stroke();
      }

      // LE bar (left)
      if (le != null) {
        const h = Math.max(0, Math.min(plotH, plotH * (le / leMax)));
        const ok = le >= LE_OK_THRESHOLD;
        ctx.fillStyle = ok ? COL.leOk : COL.leBad;

        const x = xCenter - barW - 2;
        const y = padT + plotH - h;
        roundRect(ctx, x, y, barW, h, 2);

        // Highlight streak NG (LE không đạt liên tiếp):
        // 2 ngày = viền vàng nét đứt, >=3 ngày = viền đỏ
        const streak = Number(items[i]?.leFailStreak || 0);
        if (!ok && streak >= 2) {
          // Tính vùng bao quanh: (Tên line) + (cột LE) + (cột EPL)
          // - Ngang: mở rộng hơn 1 chút để ôm được label xoay
          const groupLeft = (xCenter - barW - 2) - 12;       // trái LE bar - padding
          const groupRight = (xCenter + 2 + barW) + 12;      // phải EPL bar - padding
          const groupW = groupRight - groupLeft;

          // - Dọc: lấy top là min(top của LE, top của EPL), bottom xuống dưới vùng label
          //   label được vẽ tại padT + plotH + 18 (xoay -PI/6), nên cho bottom ~ +30 là đủ ôm chữ
          const leTop = y; // y hiện tại của LE bar
          let eplTop = padT + plotH; // mặc định nếu EPL null
          if (epl != null) {
            const hEpl = Math.max(0, Math.min(plotH, plotH * (epl / eplMax)));
            eplTop = padT + plotH - hEpl;
          }

          const top = Math.min(leTop, eplTop) - 3;
          const bottom = (padT + plotH + 25); // ôm cả "Lxx" label
          const height = (bottom - top) + 3;

          ctx.save();

          // ✅ nét liền + đậm hơn
          ctx.setLineDash([]); // bỏ nét đứt
          ctx.strokeStyle = (streak >= 3) ? '#ef4444' : '#f59e0b'; // vàng đậm hơn (thay #f9fd26)
          ctx.lineWidth = 3;

          // vẽ viền bao quanh cả cụm
          ctx.strokeRect(groupLeft, top, groupW, height);

          ctx.restore();

        }

        // value inside bar
        drawValueInsideBar(ctx, fmtBarValue(le, 2), x, y, barW, h);
      }

      // EPL bar (right)
      if (epl != null) {
        const h = Math.max(0, Math.min(plotH, plotH * (epl / eplMax)));
        ctx.fillStyle = COL.epl;

        const x = xCenter + 2;
        const y = padT + plotH - h;
        roundRect(ctx, x, y, barW, h, 2);

        // value inside bar
        drawValueInsideBar(ctx, fmtBarValue(epl, 2), x, y, barW, h);
      }

    }

    // Chart note (right side)
    if (elChartNote) {
      const avgTxt = (avgLe == null || !isFinite(avgLe)) ? '—' : avgLe.toFixed(2);
      elChartNote.innerHTML = `
        <div class="rep-note-scale">LE scale: 0–${leMax} | EPL scale: 0–${eplMax}</div>

        <div class="rep-avgbox">
          <div class="rep-avgbox__title">LE TB (line đang sản xuất)</div>
          <div class="rep-avgbox__val">${avgTxt}</div>
        </div>

        <div class="rep-chartnote-streak">
          <span class="rep-legend-streak rep-legend-streak--2"></span>
          <span>2 ngày không đạt LE</span>

          <span class="rep-legend-streak rep-legend-streak--3"></span>
          <span>NG ≥3 ngày không đạt LE</span>
        </div>
      `;

    }
  }

  function normalizeJobTitle(t) {
    return String(t || '').trim().replace(/\s+/g, ' ');
  }

  function uid() {
    return Math.random().toString(16).slice(2) + Date.now().toString(16);
  }

  function normalizeJobKey(t) {
    return normalizeJobTitle(t).toLowerCase();
  }

  function dedupeJobs(list) {
    const out = [];
    const seen = new Map();

    (Array.isArray(list) ? list : []).forEach((j) => {
      const title = normalizeJobTitle(j?.title);
      if (!title) return;

      const key = normalizeJobKey(title);
      if (!seen.has(key)) {
        const row = {
          id: String(j?.id || uid()),
          title,
          done: !!j?.done,
        };
        seen.set(key, row);
        out.push(row);
        return;
      }

      // Nếu đã có rồi thì giữ id cũ, ưu tiên trạng thái done=true nếu 1 trong 2 dòng đã done
      const old = seen.get(key);
      old.done = !!old.done || !!j?.done;
    });

    return out;
  }

  function upsertJob(list, rawTitle) {
    const title = normalizeJobTitle(rawTitle);
    if (!title) return { changed: false, duplicate: false };

    const key = normalizeJobKey(title);
    const idx = (Array.isArray(list) ? list : []).findIndex(x => normalizeJobKey(x?.title) === key);

    if (idx >= 0) {
      // đã có -> cập nhật lại title chuẩn hóa, KHÔNG tạo dòng mới
      list[idx].title = title;
      return { changed: true, duplicate: true, index: idx, item: list[idx] };
    }

    const row = { id: uid(), title, done: false };
    list.unshift(row); // hiện ở đầu bảng
    return { changed: true, duplicate: false, index: 0, item: row };
  }

  function updateJobTitle(list, idx, rawTitle) {
    if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;

    const title = normalizeJobTitle(rawTitle);

    // nếu xóa hết text thì xóa luôn dòng
    if (!title) {
      list.splice(idx, 1);
      return;
    }

    const currentId = String(list[idx]?.id || '').trim();
    const dupIdx = list.findIndex((x, i) =>
      i !== idx &&
      normalizeJobKey(x?.title) === normalizeJobKey(title)
    );

    // nếu sửa thành title đã tồn tại ở dòng khác -> gộp vào dòng cũ, không tạo bản sao
    if (dupIdx >= 0) {
      list[dupIdx].done = !!list[dupIdx].done || !!list[idx].done;
      list.splice(idx, 1);
      return;
    }

    list[idx].title = title;
    if (!currentId) list[idx].id = uid();
  }

  function renderJobList(which) {
    const isDaily = which === 'daily';
    const list = isDaily ? dailyJobs : keyJobs;
    const el = isDaily ? elDailyList : elKeyList;
    const meta = isDaily ? elDailyMeta : elKeyMeta;
    const donut = isDaily ? elDailyDonut : elKeyDonut;

    // luôn tự dọn trùng trước khi render
    const cleaned = dedupeJobs(list);
    if (isDaily) dailyJobs = cleaned;
    else keyJobs = cleaned;

    const rows = isDaily ? dailyJobs : keyJobs;

    el.innerHTML = '';

    rows.forEach((j, idx) => {
      const row = document.createElement('div');
      row.className = 'rep-job';

      const left = document.createElement('label');
      left.className = 'rep-jobleft';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!j.done;
      cb.disabled = readOnly;
      cb.addEventListener('change', () => {
        rows[idx].done = cb.checked;
        renderJobList(which);
      });

      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'rep-input rep-jobtitle-input';
      titleInput.value = String(j.title || '');
      titleInput.disabled = readOnly;
      titleInput.placeholder = isDaily ? 'Nhập Daily Job...' : 'Nhập Key Job...';
      titleInput.classList.toggle('done', !!j.done);

      let blurTimer = 0;
      const commit = () => {
        clearTimeout(blurTimer);
        updateJobTitle(rows, idx, titleInput.value);
        renderJobList(which);
      };

      titleInput.addEventListener('input', () => {
        rows[idx].title = titleInput.value;
      });

      titleInput.addEventListener('blur', commit);

      titleInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          titleInput.blur();
        }
      });

      left.appendChild(cb);
      left.appendChild(titleInput);

      const del = document.createElement('button');
      del.className = 'rep-iconbtn';
      del.type = 'button';
      del.title = 'Xóa';
      del.textContent = '✕';
      del.disabled = readOnly;
      del.addEventListener('click', () => {
        rows.splice(idx, 1);
        renderJobList(which);
      });

      row.appendChild(left);
      row.appendChild(del);
      el.appendChild(row);
    });

    const total = rows.length;
    const done = rows.filter(x => !!x.done).length;
    const open = total - done;

    meta.textContent = total ? `Done: ${done} · Open: ${open}` : 'Chưa có công việc';

    const ratio = total ? (done / total) : 0;
    const deg = Math.round(ratio * 360);
    donut.style.background = `conic-gradient(#2563eb ${deg}deg, #e2e8f0 0deg)`;
    donut.textContent = total ? `${Math.round(ratio * 100)}%` : '0%';
  }

  function attachJobAdd() {
    elDailyAdd.addEventListener('click', () => {
      if (!canSave) return;

      const r = upsertJob(dailyJobs, elDailyNew.value);
      if (!r.changed) return;

      elDailyNew.value = '';
      renderJobList('daily');

      if (r.duplicate) {
        toastMsg('Công việc đã tồn tại, đã cập nhật dòng cũ', 'warn');
      }
    });

    elKeyAdd.addEventListener('click', () => {
      if (!canSave) return;

      const r = upsertJob(keyJobs, elKeyNew.value);
      if (!r.changed) return;

      elKeyNew.value = '';
      renderJobList('key');

      if (r.duplicate) {
        toastMsg('Công việc đã tồn tại, đã cập nhật dòng cũ', 'warn');
      }
    });

    // Enter to add
    elDailyNew.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        elDailyAdd.click();
      }
    });

    elKeyNew.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        elKeyAdd.click();
      }
    });
  }

  function setReadonlyUI() {
    elSave.disabled = !canSave;
    elDailyNew.disabled = readOnly;
    elKeyNew.disabled = readOnly;
    elDailyAdd.disabled = readOnly;
    elKeyAdd.disabled = readOnly;
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  async function initPushSubscription() {
    // chỉ giám sát mới cần nhận push
    if (role !== 'supervisor') return;

    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;

    // 1) xin quyền
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return;

    // 2) đăng ký SW
    const reg = await navigator.serviceWorker.register('/sw.js');

    // 3) lấy VAPID public key từ backend
    const keyResp = await api('/api/report/push/public-key');
    const publicKey = keyResp?.publicKey;
    if (!publicKey) return;

    // 4) subscribe (hoặc lấy lại sub có sẵn)
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    // 5) gửi sub về backend để lưu vào push_subs.json theo userId
    await api('/api/report/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    });
  }

  async function loadMe() {
    const data = await api('/api/me');
    me = data.user;
    role = me?.role;
    if (!role) throw new Error('Chưa đăng nhập');

    await initPushSubscription(); // ✅ THÊM DÒNG NÀY
  }

  async function loadSupervisorsIfAdmin() {
    if (role !== 'admin') return;

    const data = await api('/api/admin/report/supervisors');
    supervisors = Array.isArray(data.supervisors) ? data.supervisors : [];

    elSupervisorField.style.display = '';
    elSupervisor.innerHTML = '';

    // ✅ Option: Tất cả line
    const optAll = document.createElement('option');
    optAll.value = '__all__';
    optAll.textContent = 'Tất cả line';
    elSupervisor.appendChild(optAll);

    supervisors.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `${s.fullName || s.username || s.id} (${s.lines || ''})`;
      elSupervisor.appendChild(opt);
    });

    if (supervisors.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Không có giám sát';
      elSupervisor.appendChild(opt);
    }
  }

  function selectedSupervisorId() {
    if (role === 'admin') return String(elSupervisor.value || '').trim();
    return String(me?.id || '').trim();
  }

  function selectedSupervisorLines() {
    if (role === 'admin') {
      const id = selectedSupervisorId();

      // ✅ All lines across all supervisors
      if (id === '__all__') {
        const set = new Set();
        supervisors.forEach(s => {
          parseLines(s?.lines || '').forEach(l => set.add(String(l)));
        });
        return sortLinesAsc(Array.from(set));
      }

      const sup = supervisors.find(x => String(x.id) === id);
      return sortLinesAsc(parseLines(sup?.lines || ''));
    }

    return sortLinesAsc(parseLines(me?.lines || me?.line || ''));
  }

  async function loadReport() {
    const date = String(elDate.value || '').trim();
    if (!date) return;

    renderMeta();

    const sid = selectedSupervisorId();
    const isAll = (role === 'admin' && sid === '__all__');

    // Quyền sửa:
    // - Supervisor: sửa & lưu tất cả
    // - Admin: chỉ sửa phần "Giải trình LE không đạt" nhưng được phép ở cả chế độ "Tất cả line" và từng giám sát
    readOnly = (role !== 'supervisor');
    canEditExplain = (role === 'supervisor') || (role === 'admin');
    canSave = (role === 'supervisor') || (role === 'admin');

    setReadonlyUI();

    lines = selectedSupervisorLines();
    ensureItemsForLines(lines);

    try {
      if (role === 'admin') {
        const sid = selectedSupervisorId();
        if (!sid) throw new Error('Chưa chọn giám sát');

        // ✅ Nếu chọn "Tất cả line" thì gọi API tổng hợp
        if (sid === '__all__') {
          const data = await api(`/api/admin/report/daily-all?date=${encodeURIComponent(date)}`);
          hydrateFromReport(data.report);
        } else {
          const data = await api(`/api/admin/report/daily?date=${encodeURIComponent(date)}&supervisorId=${encodeURIComponent(sid)}`);
          hydrateFromReport(data.report);
        }
      } else {
        const data = await api(`/api/supervisor/report/daily?date=${encodeURIComponent(date)}`);
        hydrateFromReport(data.report);
      }

      renderTables();
      renderChart();
      renderJobList('daily');
      renderJobList('key');
      resetExplainAutosaveSnapshot();

      toastMsg('Đã tải dữ liệu', 'ok');
    } catch (e) {
      dailyJobs = [];
      keyJobs = [];
      items = [];
      ensureItemsForLines(lines);
      renderTables();
      renderChart();
      renderJobList('daily');
      renderJobList('key');
      resetExplainAutosaveSnapshot();
      toastMsg(`Chưa có dữ liệu (${e.message})`, 'warn');
    }
  }

  function hydrateFromReport(report) {
    if (!report) {
      dailyJobs = [];
      keyJobs = [];
      items = [];
      ensureItemsForLines(lines);
      return;
    }

    const repItems = Array.isArray(report.items) ? report.items : [];
    items = repItems.map(x => ({
      line: String(x.line || ''),
      le: x.le ?? '',
      epl: x.epl ?? '',
      leFailStreak: Number(x.leFailStreak || 0),
      explainRows: normalizeExplainRows(x.explainRows ?? x.explain ?? '')
    }));

    ensureItemsForLines(lines);

    dailyJobs = Array.isArray(report.dailyJobs) ? report.dailyJobs.map(j => ({
      id: String(j.id || uid()),
      title: String(j.title || ''),
      done: !!j.done
    })) : [];

    keyJobs = Array.isArray(report.keyJobs) ? report.keyJobs.map(j => ({
      id: String(j.id || uid()),
      title: String(j.title || ''),
      done: !!j.done
    })) : [];
  }

  function payloadToSave() {
    const date = String(elDate.value || '').trim();

    const cleanExplainRows = (rows) => (Array.isArray(rows) ? rows : [])
      .map(r => ({
        machine: String(r?.machine || '').trim(),
        reason: String(r?.reason || '').trim(),
        stopMinutes: String(r?.stopMinutes ?? '').trim(),
        frequency: String(r?.frequency ?? '').trim(),

        // NEW: tách 2 cột (fallback dữ liệu cũ dùng solution)
        action: String((r?.action ?? r?.solution) || '').trim(),
        preventiveSolution: String((r?.preventiveSolution ?? r?.prevention ?? r?.prevent) || '').trim(),
      }))
      .filter(r => r.machine || r.reason || r.action || r.preventiveSolution || r.stopMinutes || r.frequency);

    const cleanedItems = items.map(it => ({
      line: String(it.line),
      le: String(it.le ?? '').trim(),
      epl: String(it.epl ?? '').trim(),
      explainRows: cleanExplainRows(it.explainRows)
    }));

    const cleanJobs = (arr) => dedupeJobs(
      (Array.isArray(arr) ? arr : [])
        .map(j => ({
          id: String(j?.id || uid()),
          title: normalizeJobTitle(j?.title),
          done: !!j?.done
        }))
        .filter(j => j.title)
    );

    return {
      date,
      items: cleanedItems,
      dailyJobs: cleanJobs(dailyJobs),
      keyJobs: cleanJobs(keyJobs)
    };
  }
  // Admin chỉ lưu phần giải trình (LE/EPL + công việc giữ nguyên như dữ liệu hiện có)
  function payloadToSaveExplain(supervisorId) {
    const date = String(elDate.value || '').trim();

    const cleanExplainRows = (rows) => (Array.isArray(rows) ? rows : [])
      .map(r => ({
        machine: String(r?.machine || '').trim(),
        reason: String(r?.reason || '').trim(),
        stopMinutes: String(r?.stopMinutes ?? '').trim(),
        frequency: String(r?.frequency ?? '').trim(),

        // NEW: tách 2 cột (fallback dữ liệu cũ dùng solution)
        action: String((r?.action ?? r?.solution) || '').trim(),
        preventiveSolution: String((r?.preventiveSolution ?? r?.prevention ?? r?.prevent) || '').trim(),
      }))
      .filter(r => r.machine || r.reason || r.action || r.preventiveSolution || r.stopMinutes || r.frequency);

    return {
      date,
      supervisorId: String(supervisorId || '').trim(),
      items: items.map(it => ({
        line: String(it.line),
        explainRows: cleanExplainRows(it.explainRows)
      }))
    };
  }


  function setSaveBtnState(state, text) {
    if (!elSave) return;

    // state: 'idle' | 'loading' | 'success'
    elSave.classList.remove('is-loading', 'is-success');

    if (state === 'loading') {
      elSave.classList.add('is-loading');
      elSave.disabled = true;
      elSave.textContent = text || 'Đang lưu...';
      elSave.dataset.busy = '1';
      return;
    }

    if (state === 'success') {
      elSave.classList.add('is-success');
      elSave.disabled = true;
      elSave.textContent = text || 'Đã lưu';
      elSave.dataset.busy = '1';
      return;
    }

    // idle
    elSave.disabled = !canSave;
    elSave.textContent = text || 'Lưu';
    elSave.dataset.busy = '0';
  }

  async function saveReport() {
    if (!canSave) return;
    if (elSave?.dataset?.busy === '1') return; // chống bấm liên tục

    const body = payloadToSave();
    if (!body.date) return toastMsg('Thiếu ngày', 'bad');

    try {
      setSaveBtnState('loading', 'Đang lưu...');

      let resp = null; // ✅ khai báo ở scope của cả try

      const sid2 = selectedSupervisorId();
      if (role === 'admin') {
        if (!sid2) throw new Error('Chưa chọn giám sát');

        if (sid2 === '__all__') {
          const explainAllBody = {
            date: String(elDate.value || '').trim(),
            items: payloadToSaveExplain(sid2).items
          };

          // ✅ gán resp
          resp = await api('/api/admin/report/daily-explain-all', {
            method: 'POST',
            body: JSON.stringify(explainAllBody)
          });

        } else {
          const explainBody = payloadToSaveExplain(sid2);

          // endpoint này không auto RCFA, vẫn gán resp cho chắc
          resp = await api('/api/admin/report/daily-explain', {
            method: 'POST',
            body: JSON.stringify(explainBody)
          });
        }

      } else {
        // supervisor save có auto RCFA
        resp = await api('/api/supervisor/report/daily', {
          method: 'POST',
          body: JSON.stringify(body)
        });
      }

      // ✅ hiện lỗi RCFA tracking nếu backend báo fail
      if (resp?.rcfa && resp.rcfa.ok === false) {
        const msg =
          resp.rcfa.error ||
          (Array.isArray(resp.rcfa.errors) ? resp.rcfa.errors.join(' | ') : '') ||
          'unknown';
        toastMsg(`Đã lưu báo cáo nhưng RCFA Tracking lỗi: ${msg}`, 'warn');
      }

      toastMsg('Đã lưu báo cáo', 'ok');
      setSaveBtnState('success', 'Đã lưu');
      await loadReport();
      setTimeout(() => setSaveBtnState('idle', 'Lưu'), 1200);

    } catch (e) {
      toastMsg(`Lưu thất bại: ${e.message}`, 'bad');
      setSaveBtnState('idle', 'Lưu');
    }
  }

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('Không đọc được ảnh'));
      fr.readAsDataURL(file);
    });
  }

  function getPaperSize() {
    const r = document.querySelector('input[name="repPaper"]:checked');
    return (r && r.value) ? String(r.value) : 'A4';
  }

  // ========= EXPORT PREVIEW (IN MODAL) =========
  function scrollToPreview() {
    if (!elExportModal) return;

    const body = elExportModal.querySelector('.rep-modal__body');
    const wrap = document.getElementById('repPreviewWrap');
    if (!body || !wrap) return;

    body.scrollTo({
      top: wrap.offsetTop - 11,
      behavior: 'smooth'
    });
  }

  function ensureExportPreviewUI() {
    if (!elExportModal) return;

    // locate modal body & footer
    const body = elExportModal.querySelector('.rep-modal__body');
    const foot = elExportModal.querySelector('.rep-modal__foot');

    // inject preview section if missing
    elPreviewWrap = $('repPreviewWrap');
    elPreviewFrame = $('repPreviewFrame');

    if (!elPreviewWrap || !elPreviewFrame) {
      if (body) {
        const row = document.createElement('div');
        row.className = 'rep-exportRow';
        row.innerHTML = `
          <div class="rep-exportLabel">Xem trước</div>
          <div>
            <div id="repPreviewWrap"
                style="width:100%; background:#f8fafc; border:1px solid #e2e8f0; border-radius:14px; overflow:hidden;">
              <iframe id="repPreviewFrame"
                title="Xem trước báo cáo"
                style="width:100%; height:100%; border:0; display:block; background:#fff;"></iframe>
            </div>
          </div>
        `;
        body.appendChild(row);
      }
      elPreviewWrap = $('repPreviewWrap');
      elPreviewFrame = $('repPreviewFrame');
    }

    // inject print button if missing
    elExportPrint = $('repExportPrint');
    if (!elExportPrint && foot) {
      const btn = document.createElement('button');
      btn.className = 'rep-btn';
      btn.id = 'repExportPrint';
      btn.type = 'button';
      btn.textContent = 'In / Lưu PDF';
      foot.insertBefore(btn, foot.firstChild);
      elExportPrint = $('repExportPrint');
    }

    // make repExportDo label clearer (optional)
    if (elExportDo) elExportDo.textContent = 'Xem trước';

    // ensure preview keeps A-series ratio (landscape)
    if (elPreviewWrap) {
      elPreviewWrap.style.aspectRatio = '297 / 210';
      elPreviewWrap.style.maxHeight = '62vh';
    }
  }

  function setPreviewPaperRatio(paper) {
    if (!elPreviewWrap) return;
    // same ratio but keep hook for future
    elPreviewWrap.dataset.paper = paper;
    elPreviewWrap.style.aspectRatio = '297 / 210';
  }

  async function buildExportHTML({ paper, who, date, chartImg, imagesByLine }) {
    // (A) chỉ lấy line KHÔNG ĐẠT & ĐANG SẢN XUẤT để xuất giải trình/ảnh
    const itemsFail = items.filter(i => {
      if (!isProducingItem(i)) return false;
      const le = Number(i.le);
      return isFinite(le) && le <= LE_OK_THRESHOLD;
    });

    // (B) KPI: chỉ tính trên line ĐANG SẢN XUẤT (có đủ LE & EPL)
    const producingItems = items.filter(isProducingItem);

    const leNums = producingItems.map(i => Number(i.le));
    const eplNums = producingItems.map(i => Number(i.epl));

    const avgLe = leNums.length ? (leNums.reduce((a, b) => a + b, 0) / leNums.length) : null;
    const avgEpl = eplNums.length ? (eplNums.reduce((a, b) => a + b, 0) / eplNums.length) : null;

    const failCount = itemsFail.length;
    const passCount = producingItems.length - failCount;

    // (C) BẢNG LE/EPL: hiển thị ĐẦY ĐỦ tất cả line
    // + gắn class ok/bad/neu cho <tr> để vẽ "viền màu" ở cột Line
    const rowsLe = items.map(i => {
      const producing = isProducingItem(i);

      let st = 'Không sản xuất';
      let stCls = 'neu';
      let rowCls = 'neu';

      if (producing) {
        const leV = Number(i.le);
        const ok = isFinite(leV) && leV >= LE_OK_THRESHOLD;
        const bad = isFinite(leV) && leV < LE_OK_THRESHOLD;

        st = ok ? 'Đạt' : 'Không đạt';
        stCls = ok ? 'good' : 'bad';
        rowCls = ok ? 'ok' : 'bad';
      }

      return `
      <tr class="${rowCls}">
        <td class="c-line">L${escHtml(i.line)}</td>
        <td class="c-num">${escHtml(i.le)}</td>
        <td class="c-num">${escHtml(i.epl)}</td>
        <td><span class="pill ${stCls}">${st}</span></td>
      </tr>`;
    }).join('');

    // (D) GIẢI TRÌNH + ẢNH: CHỈ line KHÔNG ĐẠT
    const explainBlocks = itemsFail.length
      ? itemsFail.map(i => {
        const rows = Array.isArray(i.explainRows) ? i.explainRows : [];
        const explainRowsHtml = rows.length
          ? rows.map(r => `
            <tr>
              <td>${escHtml(r.machine || '')}</td>
              <td>${escHtml(r.reason || '')}</td>
              <td>${escHtml(String((r.action ?? r.solution) || ''))}</td>
              <td>${escHtml(r.preventiveSolution || '')}</td>
            </tr>
          `).join('')
          : `<tr><td colspan="4" class="muted">Chưa có giải trình</td></tr>`;

        const imgs = imagesByLine[String(i.line)] || [];
        const imgsHtml = imgs.length
          ? imgs.map(u => `<img class="img" src="${u}" alt="Ảnh line ${escHtml(i.line)}">`).join('')
          : `<div class="muted">Không có hình ảnh</div>`;

        return `
          <section class="block">
            <div class="block-head">
              <div class="block-title">Line ${escHtml(i.line)}</div>
              <div class="block-meta">
                LE: ${escHtml(i.le)} · EPL: ${escHtml(i.epl)} · <b>KHÔNG ĐẠT</b>
              </div>
            </div>

            <table class="t">
              <thead>
                <tr>
                  <th style="width:120px;">Máy</th>
                  <th>Lý do</th>
                  <th>Hành động</th>
                  <th>Giải pháp phòng ngừa</th>
                </tr>
              </thead>
              <tbody>${explainRowsHtml}</tbody>
            </table>

            <div class="imgs">${imgsHtml}</div>
          </section>
        `;
      }).join('')
      : `<div class="muted">Tất cả line đạt – không có giải trình.</div>`;

    // (E) CSS: thêm "viền màu" cho cột Line bằng ::before (không bị border-collapse nuốt)
    const style = `
    <style>
      @page { size: ${paper} landscape; margin: 10mm; }
      html,body{ padding:0; margin:0; font-family: system-ui,-apple-system,Segoe UI,Roboto,Arial; color:#0f172a; }
      .wrap{ padding: 0; }
      .head{ display:flex; justify-content:space-between; align-items:flex-start; gap:12px; border-bottom:2px solid #2563eb; padding-bottom:10px; margin-bottom:12px;}
      .h1{ font-size:20px; font-weight:900; margin:0; }
      .sub{ color:#475569; font-size:12px; margin-top:4px; }
      .meta{ color:#334155; font-size:12px; text-align:right; }

      .dash{ display:grid; grid-template-columns: 1.2fr .8fr; gap:12px; align-items:start; margin-bottom:12px; }

      .card{ border:1px solid #e2e8f0; border-radius:12px; padding:10px; background:#fff; }

      .kpi{ display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; }
      .k{ border:1px solid #e2e8f0; border-radius:12px; padding:10px; }
      .k .t{ font-size:12px; color:#64748b; }
      .k .v{ font-size:18px; font-weight:900; margin-top:2px; color:#2563eb; }

      .muted{ color:#64748b; font-size:12px; padding:6px 0; }
      .section-title{ font-size:14px; font-weight:900; margin:12px 0 8px; color:#0f172a; }

      .tbl{ width:100%; border-collapse:collapse; font-size:12px; }
      .tbl th, .tbl td{ border:1px solid #e2e8f0; padding:7px 8px; vertical-align:top; }
      .tbl th{ background:#f8fafc; text-align:left; }
      .c-line{ font-weight:900; }
      .c-num{ text-align:right; font-variant-numeric: tabular-nums; }

      .pill{ display:inline-block; padding:2px 8px; border-radius:999px; font-weight:800; font-size:12px; }
      .pill.good{ background:#dcfce7; color:#166534; border:1px solid #86efac; }
      .pill.bad{ background:#fee2e2; color:#991b1b; border:1px solid #fecaca; }
      .pill.neu{ background:#e2e8f0; color:#334155; border:1px solid #cbd5e1; }

      /* ---- VIỀN MÀU TRẠNG THÁI Ở CỘT LINE (ổn định 100%) ---- */
      .tbl td:first-child{ position:relative; padding-left:14px; }
      .tbl tr.ok  td:first-child::before,
      .tbl tr.bad td:first-child::before,
      .tbl tr.neu td:first-child::before{
        content:"";
        position:absolute;
        left:0;
        top:-1px;
        bottom:-1px;
        width:6px;
        border-radius:4px;
      }
      .tbl tr.ok  td:first-child::before{ background:#22c55e; } /* xanh */
      .tbl tr.bad td:first-child::before{ background:#ef4444; } /* đỏ */
      .tbl tr.neu td:first-child::before{ background:#94a3b8; } /* xám */

      .block{ page-break-inside:avoid; margin-top:10px; border:1px solid #e2e8f0; border-radius:12px; padding:10px; }
      .block-head{ display:flex; justify-content:space-between; gap:10px; align-items:flex-start; margin-bottom:8px; }
      .block-title{ font-weight:900; }
      .block-meta{ font-size:12px; color:#334155; text-align:right; }
      .t{ width:100%; border-collapse:collapse; font-size:12px; margin-top:6px; table-layout:fixed; }
      .t th:nth-child(1), .t td:nth-child(1){ width:150px; }
      .t th:nth-child(2), .t td:nth-child(2){ width:30%; }
      .t th:nth-child(3), .t td:nth-child(3){ width:35%; }
      .t th:nth-child(4), .t td:nth-child(4){ width:35%; }
      .t th,.t td{ border:1px solid #e2e8f0; padding:7px 8px; vertical-align:top; word-break:break-word; }

      .t th{ background:#f8fafc; }

      .t td{ overflow-wrap:anywhere; word-break:break-word; }


      .imgs{ display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
      .img{ max-width: 31%; border:1px solid #e2e8f0; border-radius:10px; object-fit:cover; }
    </style>
  `;

    return `
    <!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Report ${escHtml(date)}</title>
    ${style}
    </head><body>
      <div class="wrap">
        <div class="head">
          <div>
            <h1 class="h1">BÁO CÁO NGÀY</h1>
            <div class="sub">Bảng LE/EPL đầy đủ · Giải trình chỉ line không đạt</div>
          </div>
          <div class="meta">
            <div><b>Ngày:</b> ${escHtml(date)}</div>
            <div><b>Nguồn:</b> ${escHtml(who)}</div>
          </div>
        </div>

        <div class="dash">
          <!-- LEFT: Chart + KPI -->
          <div class="card">
            <div style="font-weight:900; margin-bottom:6px;">Dashboard</div>
            ${chartImg ? `<img src="${chartImg}" style="width:100%; border:1px solid #e2e8f0; border-radius:12px;">` : '<div class="muted">Không có đồ thị</div>'}

            <div style="font-weight:900; margin:10px 0 6px;">Tổng hợp + LE/EPL</div>
            <div class="kpi">
              <div class="k"><div class="t">LE TB</div><div class="v">${avgLe == null ? '—' : avgLe.toFixed(2)}</div></div>
              <div class="k"><div class="t">EPL TB</div><div class="v">${avgEpl == null ? '—' : avgEpl.toFixed(2)}</div></div>
              <div class="k"><div class="t">Đạt / Không đạt</div><div class="v">${passCount}/${failCount}</div></div>
            </div>

            <div class="muted" style="margin-top:8px;">Ngưỡng đạt: LE &gt; ${LE_OK_THRESHOLD}</div>
          </div>

          <!-- RIGHT: Table only -->
          <div class="card">
            <div class="section-title" style="margin-top:0;">Bảng LE &amp; EPL</div>
            <table class="tbl">
              <thead>
                <tr>
                  <th style="width:80px;">Line</th>
                  <th style="width:120px;">LE (%)</th>
                  <th style="width:120px;">EPL</th>
                  <th style="width:120px;">Trạng thái</th>
                </tr>
              </thead>
              <tbody>${rowsLe}</tbody>
            </table>
          </div>
        </div>

        <div class="section-title">Giải trình + Hình ảnh (chỉ line không đạt)</div>
        ${explainBlocks}
      </div>
    </body></html>
  `;
  }

  async function previewExport() {
    const date = String(elDate?.value || '').trim();
    if (!date) return toastMsg('Thiếu ngày', 'bad');

    ensureExportPreviewUI();

    const paper = getPaperSize(); // A4 / A3
    setPreviewPaperRatio(paper);

    const who = (role === 'admin')
      ? (elSupervisor?.selectedOptions?.[0]?.textContent || '')
      : (me?.fullName || me?.username || '');

    const chartImg = (elChart && elChart.toDataURL) ? elChart.toDataURL('image/png') : '';

    // read images (selected in modal)
    const imagesByLine = {};
    const lineKeys = Object.keys(exportFilesByLine || {});
    for (const line of lineKeys) {
      const files = exportFilesByLine[line] || [];
      if (!files.length) continue;
      const urls = await Promise.all(files.map(fileToDataURL));
      imagesByLine[String(line)] = urls.filter(Boolean);
    }

    const html = await buildExportHTML({ paper, who, date, chartImg, imagesByLine });
    lastPreviewHTML = html;

    if (elPreviewFrame) {
      elPreviewFrame.srcdoc = html;
      toastMsg('Đã tạo xem trước', 'ok');
    } else {
      toastMsg('Không tạo được khung xem trước', 'bad');
    }
  }

  function printFromPreview() {
    if (!elPreviewFrame || !elPreviewFrame.contentWindow) return toastMsg('Chưa có xem trước', 'warn');
    try {
      elPreviewFrame.contentWindow.focus();
      elPreviewFrame.contentWindow.print();
    } catch (e) {
      toastMsg('Không thể in từ xem trước', 'bad');
    }
  }

  function openExportModal() {
    if (!elExportModal) return;
    exportFilesByLine = {};

    ensureExportPreviewUI();
    renderExportInputs();

    elExportModal.classList.add('is-open');
    elExportModal.setAttribute('aria-hidden', 'false');

    // auto preview immediately (optional, helps user see layout right away)
    previewExport().catch(err => toastMsg(`Xem trước lỗi: ${err.message}`, 'bad'));
  }

  function closeExportModal() {
    if (!elExportModal) return;
    elExportModal.classList.remove('is-open');
    elExportModal.setAttribute('aria-hidden', 'true');
  }

  function renderExportInputs() {
    if (!elExportImgs) return;
    elExportImgs.innerHTML = '';

    const curLines = items.map(x => String(x.line)).filter(Boolean);
    if (curLines.length === 0) {
      const div = document.createElement('div');
      div.className = 'rep-exportImgHint';
      div.textContent = 'Không có line để xuất.';
      elExportImgs.appendChild(div);
      return;
    }

    curLines.forEach(line => {
      const row = document.createElement('div');
      row.className = 'rep-exportImgLine';

      const left = document.createElement('div');
      left.className = 'line';
      left.textContent = `Line ${line}`;

      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      // admin vẫn export được => không disable
      input.disabled = false;

      const hint = document.createElement('div');
      hint.className = 'rep-exportImgHint';
      hint.textContent = 'Chưa chọn ảnh';

      input.addEventListener('change', () => {
        const files = Array.from(input.files || []);
        exportFilesByLine[String(line)] = files;
        hint.textContent = files.length ? `${files.length} ảnh đã chọn` : 'Chưa chọn ảnh';

        // refresh preview after selecting images
        previewExport().catch(err => toastMsg(`Xem trước lỗi: ${err.message}`, 'bad'));
      });

      const wrap = document.createElement('div');
      wrap.style.flex = '1';
      wrap.appendChild(input);
      wrap.appendChild(hint);

      row.appendChild(left);
      row.appendChild(wrap);
      elExportImgs.appendChild(row);
    });

    // also refresh preview when paper size changes (radio)
    const radios = document.querySelectorAll('input[name="repPaper"]');
    radios.forEach(r => {
      r.addEventListener('change', () => {
        previewExport().catch(err => toastMsg(`Xem trước lỗi: ${err.message}`, 'bad'));
      });
    });
  }

  // ========= EVENTS =========

  function wireEvents() {
    elReload.addEventListener('click', () => loadReport());
    elSave.addEventListener('click', () => saveReport());

    if (elExport) elExport.addEventListener('click', openExportModal);

    // RCFA report (popup)
    if (elRcfaReportDay) elRcfaReportDay.addEventListener('click', () => openRcfaReportModal());
    // if (elRcfaReportWeek) elRcfaReportWeek.addEventListener('click', () => openRcfaReportModal({ defaultPeriod: 'week' }));
    if (elExportBackdrop) elExportBackdrop.addEventListener('click', closeExportModal);
    if (elExportClose) elExportClose.addEventListener('click', closeExportModal);
    if (elExportCancel) elExportCancel.addEventListener('click', closeExportModal);

    // repExportDo becomes "Xem trước" action
    if (elExportDo) elExportDo.addEventListener('click', async () => {
      try {
        await previewExport();   // tạo + render preview
        scrollToPreview();       // 👈 CHỈ bấm nút này mới scroll
      } catch (err) {
        toastMsg(`Xem trước lỗi: ${err.message}`, 'bad');
      }
    });

    // print button injected or existing
    document.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'repExportPrint') printFromPreview();
    });

    elDate.addEventListener('change', () => loadReport());

    if (elSupervisor) {
      elSupervisor.addEventListener('change', () => loadReport());
    }

    attachJobAdd();

    // Resize chart on mobile rotation / window resize
    let _repChartResizeRaf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(_repChartResizeRaf);
      _repChartResizeRaf = requestAnimationFrame(() => {
        fitChartCanvas();
        renderChart();
      });
    }, { passive: true });

  }

  // ===== RCFA MODAL =====
  let _rcfaEls = null;
  let _rcfaPictureTouched = false;
  let _rcfaPictureDataUrl = null; // string (dataURL) | null
  function fmtDDMMYYYYClient(iso) {
    const s = String(iso || '').trim();
    // iso: YYYY-MM-DD
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return s;
    return `${m[3]}.${m[2]}.${m[1]}`;
  }

  function ensureRcfaModal() {
    if (_rcfaEls) return _rcfaEls;

    const wrap = document.createElement('div');
    wrap.className = 'rep-modal';
    wrap.id = 'repRcfaModal';
    wrap.innerHTML = `
    <div class="rep-modal__backdrop" id="repRcfaBackdrop"></div>
    <div class="rep-modal__panel" role="dialog" aria-modal="true" aria-label="RCFA">
      <div class="rep-modal__head">
        <div>
          <div class="rep-modal__title" id="repRcfaTitle">RCFA (Rootcause Analysis)</div>
          <div class="rep-modal__sub" id="repRcfaSub">Điền theo các mục, sau đó bấm “Tạo RCFA” để tạo file Excel.</div>
        </div>
        <button class="rep-iconbtn" id="repRcfaClose" type="button" title="Đóng">✕</button>
      </div>

      <div class="rep-modal__body">

        <!-- SECTION 1 -->
        <div style="font-weight:900; margin-bottom:8px;">1) Thông tin chung</div>
        <div class="rep-rcfa-grid">
          <div class="rep-field">
            <label>Line</label>
            <input id="repRcfaLine" type="text" disabled />
          </div>
          <div class="rep-field">
            <label>Ngày</label>
            <input id="repRcfaDate" type="date" disabled />
          </div>

          <div class="rep-field">
            <label>Máy</label>
            <select id="repRcfaMachine"></select>
          </div>

          <div class="rep-field">
            <label>Downtime (phút)</label>
            <input id="repRcfaDowntime" type="number" disabled />
          </div>

          <div class="rep-field">
            <label>Tần suất</label>
            <input id="repRcfaFreq" type="number" disabled />
          </div>

          <div class="rep-field">
            <label>Type Product</label>
            <input id="repRcfaTypeProduct" type="text" placeholder="VD: STTTID" />
          </div>

          <div class="rep-field">
            <label>Repeat Issue</label>
            <select id="repRcfaRepeat">
              <option value="">-- Chọn --</option>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </select>
          </div>

          <div class="rep-field">
            <label>Analysis by</label>
            <input id="repRcfaAnalysisBy" type="text" placeholder="Tên người phân tích" />
          </div>
        </div>

        <hr style="border:none; border-top:1px solid #e2e8f0; margin:12px 0;">

        <!-- SECTION 2 -->
        <div style="font-weight:900; margin-bottom:8px;">2) Find Problems / 5W1H</div>

        <div class="rep-field">
          <label>What</label>
          <textarea id="repRcfaWhat" class="rep-textarea" placeholder="Mô tả sự cố (auto lấy từ Lý do giải trình nếu có)…"></textarea>
        </div>
        <div class="rep-field rep-rcfa-image">
          <label>Picture / Hình ảnh</label>
          <div class="rep-rcfa-imageRow">
            <input id="repRcfaPicFile" class="rep-input" type="file" accept="image/*" />
            <button class="rep-btn rep-btn--xs" id="repRcfaPicClear" type="button">Xóa ảnh</button>
          </div>

          <div class="rep-rcfa-imagePreview" id="repRcfaPicPreviewWrap" style="display:none;">
            <img id="repRcfaPicPreview" alt="RCFA picture preview" />
          </div>

          <div class="rep-help">
            Ảnh sẽ được chèn vào ô Picture trong file Excel (mục 2). Ảnh sẽ được resize + nén JPEG để tránh file quá lớn.
          </div>
        </div>

        <div class="rep-rcfa-grid" style="margin-top:10px;">
          <div class="rep-field">
            <label>Where</label>
            <textarea id="repRcfaWhere" class="rep-textarea" placeholder="Vị trí xảy ra…"></textarea>
          </div>
          <div class="rep-field">
            <label>When</label>
            <textarea id="repRcfaWhen" class="rep-textarea" placeholder="Thời điểm xảy ra…"></textarea>
          </div>
        </div>

        <div class="rep-rcfa-grid" style="margin-top:10px;">
          <div class="rep-field">
            <label>Who (Nhân viên bảo trì)</label>
            <input id="repRcfaWho" type="text" placeholder="Tên nhân viên…" />
          </div>
          <div class="rep-field">
            <label>How</label>
            <textarea id="repRcfaHow" class="rep-textarea" placeholder="Mô tả cách phát hiện / diễn biến (auto lấy từ Giải pháp nếu có)…"></textarea>
          </div>
        </div>

        <hr style="border:none; border-top:1px solid #e2e8f0; margin:12px 0;">

        <!-- SECTION 3 -->
        <div style="font-weight:900; margin-bottom:8px;">3) Possible Cause</div>
        <div class="rep-rcfa-grid">
          <div class="rep-field">
            <label>Man</label>
            <textarea id="repRcfaMan" class="rep-textarea" placeholder="Gõ nhiều dòng nếu cần…"></textarea>
          </div>
          <div class="rep-field">
            <label>Material</label>
            <textarea id="repRcfaMaterial" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Method</label>
            <textarea id="repRcfaMethod" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Machine</label>
            <textarea id="repRcfaMachineCause" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Environment</label>
            <textarea id="repRcfaEnv" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Information</label>
            <textarea id="repRcfaInfo" class="rep-textarea"></textarea>
          </div>
        </div>

        <hr style="border:none; border-top:1px solid #e2e8f0; margin:12px 0;">

        <!-- SECTION 4 -->
        <div style="font-weight:900; margin-bottom:8px;">4) Cause Analysis (5 Why)</div>
        <div class="rep-rcfa-grid">
          <div class="rep-field">
            <label>Why 1</label>
            <textarea id="repRcfaWhy1" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Why 2</label>
            <textarea id="repRcfaWhy2" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Why 3</label>
            <textarea id="repRcfaWhy3" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Why 4</label>
            <textarea id="repRcfaWhy4" class="rep-textarea"></textarea>
          </div>
          <div class="rep-field">
            <label>Why 5</label>
            <textarea id="repRcfaWhy5" class="rep-textarea"></textarea>
          </div>
        </div>

        <hr style="border:none; border-top:1px solid #e2e8f0; margin:12px 0;">

        <!-- SECTION 5 -->
        <div style="font-weight:900; margin-bottom:8px;">5) Prevention Action (tối đa 3 dòng)</div>

        <div style="overflow:auto;">
          <table class="rep-table" style="min-width:840px;">
            <thead>
              <tr>
                <th style="width:220px;">Reason</th>
                <th style="width:280px;">Action</th>
                <th style="width:120px;">Time</th>
                <th style="width:140px;">Done by</th>
                <th style="width:220px;">Checking</th>
              </tr>
            </thead>
            <tbody>
              ${[1, 2, 3].map(i => `
                <tr>
                  <td><input class="rep-input" id="repRcfaActReason${i}" placeholder="Reason ${i}" /></td>
                  <td><input class="rep-input" id="repRcfaActAction${i}" placeholder="Action ${i}" /></td>
                  <td><input class="rep-input" id="repRcfaActTime${i}" placeholder="VD: TPMS" /></td>
                  <td><input class="rep-input" id="repRcfaActDone${i}" placeholder="Tên" /></td>
                  <td><input class="rep-input" id="repRcfaActCheck${i}" placeholder="Người kiểm tra" /></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <hr style="border:none; border-top:1px solid #e2e8f0; margin:12px 0;">

        <!-- SECTION 7 -->
        <div style="font-weight:900; margin-bottom:8px;">7) Confirmation</div>
        <div class="rep-rcfa-grid">
          <div class="rep-field">
            <label>Approved by</label>
            <input id="repRcfaApprovedBy" type="text" />
          </div>
          <div class="rep-field">
            <label>Finish time</label>
            <input id="repRcfaFinishTime" type="text" placeholder="VD: 06.06.2025" />
          </div>
          <div class="rep-field">
            <label>Result</label>
            <select id="repRcfaResult">
              <option value="">-- Chọn --</option>
              <option value="Đạt">Đạt</option>
              <option value="Không đạt">Không đạt</option>
            </select>
          </div>
        </div>

      </div>

      <div class="rep-modal__foot">
        <input id="repRcfaImportFile" type="file" accept=".xlsx,.xls" style="display:none" />
        <button class="rep-btn" id="repRcfaImportExcel" type="button">Import Excel</button>

        <button class="rep-btn" id="repRcfaCancel" type="button">Hủy</button>
        <button class="rep-btn primary" id="repRcfaSave" type="button">Tạo RCFA</button>
      </div>

    </div>
  `;

    document.body.appendChild(wrap);

    const $m = (id) => document.getElementById(id);
    const els = {
      modal: $m('repRcfaModal'),
      backdrop: $m('repRcfaBackdrop'),
      close: $m('repRcfaClose'),
      cancel: $m('repRcfaCancel'),
      save: $m('repRcfaSave'),

      title: $m('repRcfaTitle'),
      sub: $m('repRcfaSub'),

      line: $m('repRcfaLine'),
      date: $m('repRcfaDate'),
      machine: $m('repRcfaMachine'),
      downtime: $m('repRcfaDowntime'),
      freq: $m('repRcfaFreq'),
      typeProduct: $m('repRcfaTypeProduct'),
      repeat: $m('repRcfaRepeat'),
      analysisBy: $m('repRcfaAnalysisBy'),

      what: $m('repRcfaWhat'),
      where: $m('repRcfaWhere'),
      when: $m('repRcfaWhen'),
      who: $m('repRcfaWho'),
      how: $m('repRcfaHow'),

      man: $m('repRcfaMan'),
      material: $m('repRcfaMaterial'),
      method: $m('repRcfaMethod'),
      machineCause: $m('repRcfaMachineCause'),
      env: $m('repRcfaEnv'),
      info: $m('repRcfaInfo'),

      why1: $m('repRcfaWhy1'),
      why2: $m('repRcfaWhy2'),
      why3: $m('repRcfaWhy3'),
      why4: $m('repRcfaWhy4'),
      why5: $m('repRcfaWhy5'),

      actReason1: $m('repRcfaActReason1'),
      actAction1: $m('repRcfaActAction1'),
      actTime1: $m('repRcfaActTime1'),
      actDone1: $m('repRcfaActDone1'),
      actCheck1: $m('repRcfaActCheck1'),

      actReason2: $m('repRcfaActReason2'),
      actAction2: $m('repRcfaActAction2'),
      actTime2: $m('repRcfaActTime2'),
      actDone2: $m('repRcfaActDone2'),
      actCheck2: $m('repRcfaActCheck2'),

      actReason3: $m('repRcfaActReason3'),
      actAction3: $m('repRcfaActAction3'),
      actTime3: $m('repRcfaActTime3'),
      actDone3: $m('repRcfaActDone3'),
      actCheck3: $m('repRcfaActCheck3'),

      approvedBy: $m('repRcfaApprovedBy'),
      finishTime: $m('repRcfaFinishTime'),
      result: $m('repRcfaResult'),
      importBtn: $m('repRcfaImportExcel'),
      importFile: $m('repRcfaImportFile'),
      picFile: $m('repRcfaPicFile'),
      picClear: $m('repRcfaPicClear'),
      picPreviewWrap: $m('repRcfaPicPreviewWrap'),
      picPreview: $m('repRcfaPicPreview'),

    };
    // picture handlers
    if (els.picFile) {
      els.picFile.addEventListener('change', async () => {
        const f = els.picFile.files && els.picFile.files[0];
        if (!f) return;

        if (!/^image\//i.test(f.type || '')) {
          toastMsg('File không phải hình ảnh', 'warn');
          els.picFile.value = '';
          return;
        }

        // Hard limit to avoid 413 / too-large JSON payload
        if (f.size > 2 * 1024 * 1024) {
          toastMsg('Ảnh quá lớn (>2MB). Vui lòng chọn ảnh nhỏ hơn.', 'warn');
          els.picFile.value = '';
          return;
        }

        try {
          const dataUrl = await fileToJpegDataUrl(f, { maxW: 1200, maxH: 800, quality: 0.82 });
          _rcfaPictureTouched = true;
          _rcfaPictureDataUrl = dataUrl;

          setRcfaPicturePreview(els, dataUrl);
        } catch (e) {
          toastMsg(`Không đọc được ảnh: ${e?.message || e}`, 'warn');
          els.picFile.value = '';
        }
      });
    }

    if (els.picClear) {
      els.picClear.addEventListener('click', () => {
        // user explicitly clears -> must send null to backend
        _rcfaPictureTouched = true;
        _rcfaPictureDataUrl = null;

        if (els.picFile) els.picFile.value = '';
        setRcfaPicturePreview(els, null);
      });
    }

    // picture handlers
    if (els.picFile) {
      els.picFile.addEventListener('change', async () => {
        const f = els.picFile.files && els.picFile.files[0];
        if (!f) return;

        if (!/^image\//i.test(f.type || '')) {
          toastMsg('File không phải hình ảnh', 'warn');
          els.picFile.value = '';
          return;
        }

        // Hard limit to avoid 413 / too-large JSON payload
        if (f.size > 2 * 1024 * 1024) {
          toastMsg('Ảnh quá lớn (>2MB). Vui lòng chọn ảnh nhỏ hơn.', 'warn');
          els.picFile.value = '';
          return;
        }

        try {
          const dataUrl = await fileToJpegDataUrl(f, { maxW: 1200, maxH: 800, quality: 0.82 });
          _rcfaPictureTouched = true;
          _rcfaPictureDataUrl = dataUrl;

          setRcfaPicturePreview(els, dataUrl);
        } catch (e) {
          toastMsg(`Không đọc được ảnh: ${e?.message || e}`, 'warn');
          els.picFile.value = '';
        }
      });
    }

    if (els.picClear) {
      els.picClear.addEventListener('click', () => {
        // user explicitly clears -> must send null to backend
        _rcfaPictureTouched = true;
        _rcfaPictureDataUrl = null;

        if (els.picFile) els.picFile.value = '';
        setRcfaPicturePreview(els, null);
      });
    }

    // fill machine options
    els.machine.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = '-- Chọn máy --';
    els.machine.appendChild(opt0);

    MACHINE_OPTIONS.forEach(m => {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = m;
      els.machine.appendChild(o);
    });
    // ===================== RCFA IMPORT EXCEL (FE-only) =====================
    function _xlsxCellText(sheet, addr) {
      const c = sheet && sheet[addr];
      if (!c) return '';
      const w = (c.w != null) ? String(c.w) : '';
      const v = (c.v != null) ? c.v : '';
      const out = (w || (v == null ? '' : String(v))).trim();
      return out;
    }

    function _normalizeYesNo(v) {
      const s = String(v || '').trim();
      const sl = s.toLowerCase();
      if (!sl) return '';
      if (['y', 'yes', 'true', '1', 'co', 'có'].includes(sl) || sl.startsWith('y')) return 'Yes';
      if (['n', 'no', 'false', '0', 'khong', 'không'].includes(sl) || sl.startsWith('n')) return 'No';
      // template đôi khi có "Yes ... No" chung 1 ô => coi như rỗng
      if (sl.includes('yes') && sl.includes('no')) return '';
      return s;
    }

    function _normalizeResult(v) {
      const s = String(v || '').trim();
      const sl = s.toLowerCase();
      if (!sl) return '';
      if (sl === 'dat' || sl === 'đạt' || sl === 'pass' || sl === 'ok') return 'Đạt';
      if (sl === 'khong dat' || sl === 'không đạt' || sl === 'fail' || sl === 'ng') return 'Không đạt';
      // template đôi khi có "Đạt ... Không đạt" chung 1 ô => coi như rỗng
      if (sl.includes('đạt') && sl.includes('không')) return '';
      return s;
    }

    function _ensureSelectValue(selectEl, value) {
      if (!selectEl) return;
      const val = String(value || '').trim();
      if (!val) return;

      const has = Array.from(selectEl.options || []).some(o => String(o.value) === val);
      if (!has) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = `${val} (import)`;
        selectEl.appendChild(o);
      }
      selectEl.value = val;
    }

    function _parseRcfaFromSheet(sheet) {
      // Mapping theo template mà server đang fill (fillRcfaWorksheet):
      // C5 machine, C8 typeProduct, C10 repeatIssue, B15/B16/B18/B20/B24..., B30.., A72/C72/D72/E72/G72, C78, A83.., E92/E93/E94
      const out = {};

      out.machine = _xlsxCellText(sheet, 'C5');
      out.typeProduct = _xlsxCellText(sheet, 'C8');
      out.repeat = _normalizeYesNo(_xlsxCellText(sheet, 'C10'));
      out.analysisBy = _xlsxCellText(sheet, 'C78');

      out.what = _xlsxCellText(sheet, 'B15');
      out.where = _xlsxCellText(sheet, 'B16');
      out.when = _xlsxCellText(sheet, 'B18');

      // B20 thường có prefix "- Nhân viên bảo trì: ..."
      let who = _xlsxCellText(sheet, 'B20');
      who = who.replace(/^\s*-\s*/g, '');
      who = who.replace(/^\s*Nhân\s*viên\s*bảo\s*trì\s*:\s*/i, '');
      who = who.replace(/^\s*-\s*Nhân\s*viên\s*bảo\s*trì\s*:\s*/i, '');
      out.who = who.trim();

      out.how = _xlsxCellText(sheet, 'B24');

      // Causes
      const m1 = _xlsxCellText(sheet, 'B30');
      const m2 = _xlsxCellText(sheet, 'B31');
      const m3 = _xlsxCellText(sheet, 'B32');
      out.man = [m1, m2, m3].filter(Boolean).join('\n');

      out.material = _xlsxCellText(sheet, 'B36');
      out.method = _xlsxCellText(sheet, 'B40');
      out.machineCause = _xlsxCellText(sheet, 'B47');
      out.env = _xlsxCellText(sheet, 'B58');
      out.info = _xlsxCellText(sheet, 'B63');

      // 5 Why
      out.why1 = _xlsxCellText(sheet, 'A72');
      out.why2 = _xlsxCellText(sheet, 'C72');
      out.why3 = _xlsxCellText(sheet, 'D72');
      out.why4 = _xlsxCellText(sheet, 'E72');
      out.why5 = _xlsxCellText(sheet, 'G72');

      // Action table (A/C/E/F/G) từ row 83, lấy 3 dòng đầu có dữ liệu
      const acts = [];
      for (let i = 0; i < 15; i++) {
        const r = 83 + i;
        const reason = _xlsxCellText(sheet, `A${r}`);
        const action = _xlsxCellText(sheet, `C${r}`);
        const time = _xlsxCellText(sheet, `E${r}`);
        const done = _xlsxCellText(sheet, `F${r}`);
        const check = _xlsxCellText(sheet, `G${r}`);
        if (reason || action || time || done || check) acts.push({ reason, action, time, done, check });
        if (acts.length >= 3) break;
      }
      out.actions = acts;

      // Confirmation
      out.approvedBy = _xlsxCellText(sheet, 'E92');
      out.finishTime = _xlsxCellText(sheet, 'E93');
      out.result = _normalizeResult(_xlsxCellText(sheet, 'E94'));

      return out;
    }

    async function _importRcfaExcelFile(file) {
      if (!window.XLSX) throw new Error('Thiếu thư viện XLSX. Bạn đã thêm <script xlsx.full.min.js> trong report.html chưa?');

      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array' });
      const first = wb.SheetNames && wb.SheetNames[0];
      if (!first) throw new Error('File Excel không có sheet.');
      const sheet = wb.Sheets[first];
      const data = _parseRcfaFromSheet(sheet);

      // Apply vào form (chỉ các field user được nhập)
      if (data.machine) _ensureSelectValue(els.machine, data.machine);

      if (data.typeProduct) els.typeProduct.value = data.typeProduct;
      if (data.repeat) els.repeat.value = data.repeat;
      if (data.analysisBy) els.analysisBy.value = data.analysisBy;

      if (data.what) els.what.value = data.what;
      if (data.where) els.where.value = data.where;
      if (data.when) els.when.value = data.when;
      if (data.who) els.who.value = data.who;
      if (data.how) els.how.value = data.how;

      if (data.man) els.man.value = data.man;
      if (data.material) els.material.value = data.material;
      if (data.method) els.method.value = data.method;
      if (data.machineCause) els.machineCause.value = data.machineCause;
      if (data.env) els.env.value = data.env;
      if (data.info) els.info.value = data.info;

      if (data.why1) els.why1.value = data.why1;
      if (data.why2) els.why2.value = data.why2;
      if (data.why3) els.why3.value = data.why3;
      if (data.why4) els.why4.value = data.why4;
      if (data.why5) els.why5.value = data.why5;

      const a = Array.isArray(data.actions) ? data.actions : [];
      [1, 2, 3].forEach(i => {
        const row = a[i - 1] || {};
        els[`actReason${i}`].value = row.reason || '';
        els[`actAction${i}`].value = row.action || '';
        els[`actTime${i}`].value = row.time || '';
        els[`actDone${i}`].value = row.done || '';
        els[`actCheck${i}`].value = row.check || '';
      });

      if (data.approvedBy) els.approvedBy.value = data.approvedBy;
      if (data.finishTime) els.finishTime.value = data.finishTime;
      if (data.result) els.result.value = data.result;

      // sau khi set programmatically thì trigger autosave draft
      try { scheduleSaveRcfaDraft(els); } catch { }
      toastMsg('Đã import Excel vào form RCFA', 'ok');
    }

    // bind UI
    if (els.importBtn && els.importFile) {
      els.importBtn.addEventListener('click', () => {
        const mode = String(els.modal?.dataset?.mode || '');
        if (mode === 'review') return; // an toàn
        els.importFile.click();
      });

      els.importFile.addEventListener('change', async () => {
        const f = els.importFile.files && els.importFile.files[0];
        if (!f) return;
        try {
          await _importRcfaExcelFile(f);
        } catch (e) {
          toastMsg(`Import lỗi: ${e.message || e}`, 'bad');
        } finally {
          els.importFile.value = ''; // cho phép chọn lại cùng file
        }
      });
    }

    function close() {
      // flush draft ngay khi user đóng modal để không mất dữ liệu (đặc biệt SECTION 5/7)
      try { flushSaveRcfaDraft(els); } catch { }
      clearTimeout(_rcfaDraftTimer);
      _rcfaDraftTimer = 0;
      els.modal.classList.remove('is-open');
      els.modal.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('rcfa-dual-open');
      els.save.disabled = false;
      closeRcfaChartModal();
    }

    els.backdrop.addEventListener('click', close);
    els.close.addEventListener('click', close);
    els.cancel.addEventListener('click', close);

    function hidePreventionPanel() {
      if (!els.preventPanel) return;
      els.preventPanel.style.display = 'none';
    }
    els.preventClose?.addEventListener('click', hidePreventionPanel);

    // ===== bind autosave draft once =====
    function _rcfaDraftOnAnyInput(ev) {
      if (!_rcfaDraftKey || _rcfaDraftApplying) return;
      const t = ev.target;
      if (!t || !t.id || !String(t.id).startsWith('repRcfa')) return;

      // ignore các field chỉ hiển thị thông tin, không phải input user nhập
      if (t.id === 'repRcfaLine' || t.id === 'repRcfaDate' || t.id === 'repRcfaDowntime' || t.id === 'repRcfaFreq') return;

      scheduleSaveRcfaDraft(els);
    }

    els.modal.addEventListener('input', _rcfaDraftOnAnyInput, true);
    els.modal.addEventListener('change', _rcfaDraftOnAnyInput, true);

    _rcfaEls = els;
    return els;
  }


  function ddmmyyyyToISOClient(ddmmyyyy) {
    const s = String(ddmmyyyy || '').trim();
    const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!m) return '';
    return `${m[3]}-${m[2]}-${m[1]}`;
  }

  function setRcfaModalMode(els, mode) {
    const isReview = (mode === 'review');
    const isEdit = (mode === 'edit');

    if (els.title) els.title.textContent =
      isReview ? 'RCFA Review' :
        isEdit ? 'RCFA (Chỉnh sửa)' :
          'RCFA (Rootcause Analysis)';

    if (els.sub) els.sub.textContent =
      isReview ? 'Xem nội dung RCFA đã được tạo trong hệ thống.'
        : isEdit ? 'Sửa nội dung rồi bấm “Lưu” để ghi đè file RCFA trên hệ thống.'
          : 'Điền theo các mục, sau đó bấm “Tạo RCFA” để tạo file Excel.';
    if (els.importBtn) els.importBtn.style.display = isReview ? 'none' : '';

    els.save.style.display = isReview ? 'none' : '';
    els.save.textContent = isEdit ? 'Lưu' : 'Tạo RCFA';
    els.cancel.textContent = isReview ? 'Đóng' : 'Hủy';

    const body = els.modal.querySelector('.rep-modal__body');
    body.querySelectorAll('input, textarea, select').forEach((el) => {
      const id = el.id || '';
      const alwaysDisabled = ['repRcfaLine', 'repRcfaDate', 'repRcfaDowntime', 'repRcfaFreq'].includes(id);
      if (isReview) el.disabled = true;
      else el.disabled = alwaysDisabled; // edit/create đều khóa 4 field này
    });

    els.modal.dataset.mode = mode;
  }

  // ====================== RCFA REVIEW (Excel-like UI) ======================
  let _rcfaReviewEls = null;
  let _rcfaReviewCssInjected = false;

  function ensureRcfaReviewCss() {
    if (_rcfaReviewCssInjected) return;
    _rcfaReviewCssInjected = true;

    const css = document.createElement('style');
    css.textContent = `
/* ✅ đảm bảo modal review luôn nổi trên các modal/backdrop khác */
#repRcfaReviewModal{
  position: fixed;
  inset: 0;
  display: none;
  z-index: 99999; /* quan trọng: cao hơn modal khác */
}
#repRcfaReviewModal.is-open{ display:block; }

#repRcfaReviewModal .rep-modal__backdrop{
  position:absolute;
  inset:0;
  background: rgba(0,0,0,.45);
}

#repRcfaReviewModal .rep-modal__panel{
  position: relative;
  width: min(1100px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  margin: 16px auto;
  background:#fff;
  border-radius: 10px;
  overflow: hidden;
  display:flex;
  flex-direction: column;
  box-shadow: 0 12px 40px rgba(0,0,0,.35);
}

#repRcfaReviewModal .rep-modal__head{
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:12px;
  padding:12px 14px;
  border-bottom: 1px solid #e5e7eb;
}
#repRcfaReviewModal .rep-modal__title{ font-weight:800; font-size:18px; }
#repRcfaReviewModal .rep-modal__sub{ font-size:12px; color:#6b7280; margin-top:2px; }
#repRcfaReviewModal .rep-modal__close{
  border:0; background:transparent;
  font-size:18px; cursor:pointer;
  padding:6px 8px; line-height:1;
}

#repRcfaReviewModal .rep-modal__body{
  flex:1;
  overflow:auto;              /* ✅ scroll nằm ở đây */
  -webkit-overflow-scrolling: touch;
  padding:12px;
  background:#f9fafb;
}

#repRcfaReviewModal .rep-modal__foot{
  padding:10px 14px;
  border-top: 1px solid #e5e7eb;
  display:flex;
  justify-content:flex-end;
}

/* Excel-like */
#repRcfaReviewModal .rep-excelwrap{
  overflow:auto;
  background:#fff;
  padding:12px;
}

.rep-excel{
  border-collapse:collapse;
  width:100%;
  table-layout:fixed;
  font-size:13px;
}
.rep-excel td, .rep-excel th{
  border:1px solid #222;
  padding:6px 8px;
  vertical-align:top;
  word-wrap:break-word;
  white-space:pre-wrap;
}
.rep-excel .t-center{text-align:center}
.rep-excel .t-right{text-align:right}
.rep-excel .t-bold{font-weight:700}
.rep-excel .t-title{font-size:18px; font-weight:800; letter-spacing:.4px; padding:10px 8px}
.rep-excel .sec{background:#f3f4f6; font-weight:800}
.rep-excel .muted{color:#6b7280}
.rep-excel .cell-small{width:8%}
.rep-excel .cell-med{width:16%}
.rep-excel .cell-wide{width:28%}
.rep-excel .note{font-style:italic}
  `;
    document.head.appendChild(css);
  }

  function ensureRcfaReviewExcelModal() {
    if (_rcfaReviewEls) return _rcfaReviewEls;
    ensureRcfaReviewCss();

    const wrap = document.createElement('div');
    wrap.innerHTML = `
<div class="rep-modal" id="repRcfaReviewModal" aria-hidden="true">
  <div class="rep-modal__backdrop" data-close="1"></div>

  <div class="rep-modal__panel" role="dialog" aria-modal="true" aria-label="RCFA Review">
    <div class="rep-modal__head">
      <div>
        <div class="rep-modal__title" id="repRcfaReviewTitle">RCFA Review</div>
        <div class="rep-modal__sub" id="repRcfaReviewSub">Xem nội dung RCFA theo bố cục file Excel.</div>
      </div>
      <button class="rep-modal__close" type="button" aria-label="Close" data-close="1">✕</button>
    </div>

    <div class="rep-modal__body">
      <div class="rep-excelwrap" id="repRcfaReviewContent"></div>
    </div>

    <div class="rep-modal__foot">
      <button class="rep-btn danger" id="repRcfaReviewNoFile" type="button">Empty file</button>
      <button class="rep-btn" type="button" data-close="1">Đóng</button>
    </div>

  </div>
</div>
  `;
    document.body.appendChild(wrap);

    const modal = document.getElementById('repRcfaReviewModal');
    const content = document.getElementById('repRcfaReviewContent');
    const title = document.getElementById('repRcfaReviewTitle');
    const sub = document.getElementById('repRcfaReviewSub');
    const btnNoFile = document.getElementById('repRcfaReviewNoFile');

    function close() {
      modal.classList.remove('is-open');
      modal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      _rcfaReviewRow = null;
    }

    modal.querySelectorAll('[data-close="1"]').forEach(btn => btn.addEventListener('click', close));
    btnNoFile?.addEventListener('click', async () => {
      if (!_rcfaReviewRow) return toastMsg('Thiếu RCFA context', 'bad');
      if (!confirm('Chuyển trạng thái RCFA thành "Empty file"?')) return;

      try {
        btnNoFile.disabled = true;

        await updateRcfaTrackingStatus(_rcfaReviewRow, 'Empty file'); // gọi API /api/report/rcfa-tracking/status
        _rcfaReviewRow.status = 'Empty file';
        // refresh table + chart (an toàn cho cả admin/supervisor)
        if (typeof applyRcfaSupervisorFilter === 'function') applyRcfaSupervisorFilter();
        else if (typeof renderRcfaReportTable === 'function') renderRcfaReportTable(_rcfaReportRows);

        toastMsg('Đã chuyển trạng thái: Empty file', 'ok');
        close(); // nếu bạn muốn đóng popup luôn
      } catch (e) {
        toastMsg(`Cập nhật thất bại: ${e.message}`, 'bad');
      } finally {
        btnNoFile.disabled = false;
      }
    });

    _rcfaReviewEls = { modal, content, title, sub, close };
    return _rcfaReviewEls;
  }

  function escHtmlBr(v) {
    const s = escHtml(String(v ?? ''));
    return s.replace(/\n/g, '<br>');
  }

  function renderRcfaReviewExcel(d) {
    const acts = Array.isArray(d?.actions) ? d.actions : [];

    // template hiện đang có 7 dòng action (83 -> 89). Nếu backend trả nhiều hơn, vẫn chỉ lấy 7 dòng đầu.
    const MAX_ACTION_ROWS = 7;

    const actRows = Array.from({ length: MAX_ACTION_ROWS }).map((_, i) => {
      const a = acts[i] || {};
      return `
      <tr>
        <td class="t-center">${i + 1}</td>
        <td>${escHtmlBr(a.reason || '')}</td>
        <td>${escHtmlBr(a.action || '')}</td>
        <td>${escHtmlBr(a.time || '')}</td>
        <td>${escHtmlBr(a.doneBy || '')}</td>
        <td>${escHtmlBr(a.checking || '')}</td>
      </tr>
    `;
    }).join('');

    return `
  <table class="rep-excel">
    <colgroup>
      <col class="cell-small">
      <col class="cell-wide">
      <col class="cell-wide">
      <col class="cell-med">
      <col class="cell-med">
      <col class="cell-med">
    </colgroup>

    <tr>
      <th colspan="6" class="t-center t-title">ROOT CAUSE FAILURE ANALYSIS (RCFA)</th>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">THÔNG TIN CHUNG</td>
    </tr>
    <tr>
      <td class="t-bold">Line</td>
      <td>${escHtml(d?.line || '')}</td>
      <td class="t-bold">Machine</td>
      <td colspan="3">${escHtml(d?.machine || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Ngày</td>
      <td>${escHtml(d?.ddmmyyyy || '')}</td>
      <td class="t-bold">Downtime (phút)</td>
      <td>${escHtml(d?.downtimeMinutes || '')}</td>
      <td class="t-bold">Loại SP</td>
      <td>${escHtml(d?.typeProduct || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Repeat issue</td>
      <td colspan="5">${escHtml(d?.repeatIssue || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Analysis by</td>
      <td colspan="5">${escHtml(d?.analysisBy || '')}</td>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">5W1H</td>
    </tr>
    <tr>
      <td class="t-bold">What</td>
      <td colspan="5">${escHtmlBr(d?.what || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Where</td>
      <td colspan="5">${escHtmlBr(d?.where || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">When</td>
      <td colspan="5">${escHtmlBr(d?.when || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Who</td>
      <td colspan="5">${escHtmlBr(d?.who || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">How</td>
      <td colspan="5">${escHtmlBr(d?.how || '')}</td>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">PHÂN TÍCH NGUYÊN NHÂN (6M)</td>
    </tr>
    <tr>
      <td class="t-bold">Man</td>
      <td colspan="5">${escHtmlBr(d?.causeMan || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Material</td>
      <td colspan="5">${escHtmlBr(d?.causeMaterial || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Method</td>
      <td colspan="5">${escHtmlBr(d?.causeMethod || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Machine</td>
      <td colspan="5">${escHtmlBr(d?.causeMachine || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Environment</td>
      <td colspan="5">${escHtmlBr(d?.causeEnv || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Information</td>
      <td colspan="5">${escHtmlBr(d?.causeInfo || '')}</td>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">4/ CAUSE ANALYSIS (5 WHY)</td>
    </tr>
    <tr>
      <td class="t-bold t-center">Why 1</td>
      <td class="t-bold t-center">Why 2</td>
      <td class="t-bold t-center">Why 3</td>
      <td class="t-bold t-center">Why 4</td>
      <td class="t-bold t-center" colspan="2">Why 5</td>
    </tr>
    <tr>
      <td>${escHtmlBr(d?.why1 || '')}</td>
      <td>${escHtmlBr(d?.why2 || '')}</td>
      <td>${escHtmlBr(d?.why3 || '')}</td>
      <td>${escHtmlBr(d?.why4 || '')}</td>
      <td colspan="2">${escHtmlBr(d?.why5 || '')}</td>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">5/ HÀNH ĐỘNG PHÒNG NGỪA (PREVENTION ACTION)</td>
    </tr>
    <tr>
      <td class="t-bold t-center">#</td>
      <td class="t-bold t-center">Lý do / Reason</td>
      <td class="t-bold t-center">Hành động / Action</td>
      <td class="t-bold t-center">Thời gian / Time</td>
      <td class="t-bold t-center">Thực hiện / Done</td>
      <td class="t-bold t-center">Kiểm tra / Checking</td>
    </tr>
    ${actRows}

    <tr>
      <td class="sec t-center" colspan="6">6/ TIÊU CHUẨN HÓA VÀ ĐÀO TẠO</td>
    </tr>
    <tr>
      <td class="t-bold">Nội dung</td>
      <td colspan="5">${escHtmlBr(d?.standardization || '')}</td>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">7/ XÁC NHẬN CÔNG VIỆC</td>
    </tr>
    <tr>
      <td class="t-bold">Ghi chú</td>
      <td colspan="5">${escHtmlBr(d?.confirmationHeader || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Approved by</td>
      <td colspan="5">${escHtml(d?.approvedBy || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Finish time</td>
      <td colspan="5">${escHtml(d?.finishTime || '')}</td>
    </tr>
    <tr>
      <td class="t-bold">Result</td>
      <td colspan="5">${escHtml(d?.result || '')}</td>
    </tr>

    <tr>
      <td class="sec t-center" colspan="6">NOTE / CHÚ Ý</td>
    </tr>
    <tr>
      <td colspan="6" class="note">${escHtmlBr(d?.note || '')}</td>
    </tr>

    <tr>
      <td colspan="6" class="muted note">File: ${escHtml(d?.rcfaName || '')}</td>
    </tr>
  </table>
  `;
  }

  function openRcfaReviewModal(reviewData) {
    const els = ensureRcfaReviewExcelModal();
    const d = reviewData || {};

    const line = String(d.line || '').trim();
    const machine = String(d.machine || '').trim();
    const ddmmyyyy = String(d.ddmmyyyy || '').trim();

    els.title.textContent = `RCFA Review${line ? ` - Line ${line}` : ''}${machine ? ` - ${machine}` : ''}`;
    els.sub.textContent = ddmmyyyy ? `Ngày: ${ddmmyyyy}` : 'Xem nội dung RCFA theo bố cục file Excel.';
    els.content.innerHTML = renderRcfaReviewExcel(d);

    els.modal.classList.add('is-open');
    els.modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function resetRcfaModalInputs(els) {
    if (!els) return;

    // clear all user-editable fields to avoid leaking values across different RCFA rows
    const keys = [
      'machine', 'typeProduct', 'repeat', 'analysisBy',
      'what', 'where', 'when', 'who', 'how',
      'man', 'material', 'method', 'machineCause', 'env', 'info',
      'why1', 'why2', 'why3', 'why4', 'why5',
      'approvedBy', 'finishTime', 'result',
    ];

    keys.forEach((k) => {
      if (els[k] && 'value' in els[k]) els[k].value = '';
    });

    [1, 2, 3].forEach((i) => {
      const ks = ['actReason', 'actAction', 'actTime', 'actDone', 'actCheck'];
      ks.forEach((base) => {
        const n = els[`${base}${i}`];
        if (n && 'value' in n) n.value = '';
      });
    });
    resetRcfaPicture(els);
  }
  function resetRcfaPicture(els) {
    // Do NOT store picture into draft (base64 is heavy)
    _rcfaPictureTouched = false;
    _rcfaPictureDataUrl = null;

    if (!els) return;

    if (els.picFile) els.picFile.value = '';
    if (els.picPreview) els.picPreview.src = '';
    if (els.picPreviewWrap) els.picPreviewWrap.style.display = 'none';
  }

  async function fileToJpegDataUrl(file, { maxW = 1200, maxH = 800, quality = 0.82 } = {}) {
    // Resize + convert to JPEG to avoid request too large
    const blobUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.loading = 'eager';

      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = blobUrl;
      });

      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;

      const scale = Math.min(1, maxW / w, maxH / h);
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, cw, ch);

      return canvas.toDataURL('image/jpeg', quality);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  function setRcfaPicturePreview(els, dataUrl) {
    if (!els) return;
    if (!dataUrl) {
      if (els.picPreview) els.picPreview.src = '';
      if (els.picPreviewWrap) els.picPreviewWrap.style.display = 'none';
      return;
    }
    if (els.picPreview) els.picPreview.src = dataUrl;
    if (els.picPreviewWrap) els.picPreviewWrap.style.display = '';
  }

  function resetRcfaPicture(els) {
    // Do NOT store picture into draft (base64 is heavy)
    _rcfaPictureTouched = false;
    _rcfaPictureDataUrl = null;

    if (!els) return;

    if (els.picFile) els.picFile.value = '';
    if (els.picPreview) els.picPreview.src = '';
    if (els.picPreviewWrap) els.picPreviewWrap.style.display = 'none';
  }

  async function fileToJpegDataUrl(file, { maxW = 1200, maxH = 800, quality = 0.82 } = {}) {
    // Resize + convert to JPEG to avoid request too large
    const blobUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.loading = 'eager';

      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = blobUrl;
      });

      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;

      const scale = Math.min(1, maxW / w, maxH / h);
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, cw, ch);

      return canvas.toDataURL('image/jpeg', quality);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  function setRcfaPicturePreview(els, dataUrl) {
    if (!els) return;
    if (!dataUrl) {
      if (els.picPreview) els.picPreview.src = '';
      if (els.picPreviewWrap) els.picPreviewWrap.style.display = 'none';
      return;
    }
    if (els.picPreview) els.picPreview.src = dataUrl;
    if (els.picPreviewWrap) els.picPreviewWrap.style.display = '';
  }

  function openRcfaModal({ mode = 'create', line, date, stopMinutes, frequencyTotal, machine, reason, solution, rcfaName, trackingId, explainRowId = '', prefill }) {
    const els = ensureRcfaModal();
    setRcfaModalMode(els, mode);
    els.save.disabled = false;

    els.save.dataset.mode = mode;
    els.save.dataset.originalLine = String(line || '').trim();
    els.save.dataset.originalDate = String(date || '').trim();
    els.save.dataset.originalMachine = String(machine || '').trim();
    els.save.dataset.originalReason = String(reason || '').trim();
    els.save.dataset.originalDowntimeMinutes = String(Math.round(Number(stopMinutes || 0)));
    els.save.dataset.originalFrequencyTotal = String(Math.round(Number(frequencyTotal || 0)));
    els.save.dataset.trackingId = String(trackingId || '').trim();
    els.save.dataset.explainRowId = String(explainRowId || '').trim();
    els.save.dataset.rcfaName = String(rcfaName || '').trim();

    const isoDate = String(date || '').trim();
    const ddmmyyyy = fmtDDMMYYYYClient(isoDate);

    // cancel pending autosave from previous RCFA before switching context
    clearTimeout(_rcfaDraftTimer);
    _rcfaDraftTimer = 0;
    _rcfaDraftLastJson = '';

    // reset form to prevent content leaking across RCFA rows
    _rcfaDraftApplying = true;
    resetRcfaModalInputs(els);
    _rcfaDraftApplying = false;

    // ===== Draft context/key (server sync) =====
    _rcfaDraftCtx = {
      date: isoDate,
      line: String(line || '').trim(),
      machine: String(machine || '').trim(),
      reason: String(reason || '').trim(),
    };
    _rcfaDraftKey = makeRcfaTrackKey(_rcfaDraftCtx);
    _rcfaDraftLastJson = '';

    els.line.value = String(line || '');
    els.date.value = isoDate;
    els.downtime.value = String(Math.round(Number(stopMinutes || 0)));
    els.freq.value = String(Math.round(Number(frequencyTotal || 0)));

    // base autofill
    els.machine.value = String(machine || '');
    els.what.value = String(reason || '').trim();
    els.how.value = String(solution || '').trim();
    els.where.value = `Line ${String(line || '').trim()}`;
    els.when.value = ddmmyyyy ? `Ngày ${ddmmyyyy}` : '';

    // ✅ nếu có prefill từ file excel thì ghi đè lên
    const d = prefill || {};

    // IMPORTANT: dùng !== undefined để có thể "ghi đè rỗng" và tránh giữ lại giá trị từ RCFA trước
    if (d.machine !== undefined) els.machine.value = String(d.machine || '');
    if (d.what !== undefined) els.what.value = String(d.what || '');
    if (d.where !== undefined) els.where.value = String(d.where || '');
    if (d.when !== undefined) els.when.value = String(d.when || '');
    if (d.who !== undefined) els.who.value = String(d.who || '');
    if (d.typeProduct !== undefined) els.typeProduct.value = String(d.typeProduct || '');

    // backend review trả repeatIssue, frontend form dùng repeat
    if (d.repeat !== undefined || d.repeatIssue !== undefined) {
      els.repeat.value = String(d.repeat ?? d.repeatIssue ?? '');
    }

    if (d.analysisBy !== undefined) els.analysisBy.value = String(d.analysisBy || '');
    if (d.how !== undefined) els.how.value = String(d.how || '');

    // ===== Possible Cause: hỗ trợ cả key mới từ backend review và key cũ của frontend =====
    els.man.value = String(d.causeMan ?? d.man ?? '');
    els.material.value = String(d.causeMaterial ?? d.material ?? '');
    els.method.value = String(d.causeMethod ?? d.method ?? '');
    els.machineCause.value = String(d.causeMachine ?? d.machineCause ?? '');
    els.env.value = String(d.causeEnv ?? d.env ?? '');
    els.info.value = String(d.causeInfo ?? d.info ?? '');

    els.why1.value = d.why1 || '';
    els.why2.value = d.why2 || '';
    els.why3.value = d.why3 || '';
    els.why4.value = d.why4 || '';
    els.why5.value = d.why5 || '';

    // actions prefill
    const acts = Array.isArray(d.actions) ? d.actions : [];
    [1, 2, 3].forEach(i => {
      const a = acts[i - 1] || {};
      els[`actReason${i}`].value = a.reason || '';
      els[`actAction${i}`].value = a.action || '';
      els[`actTime${i}`].value = a.time || '';
      els[`actDone${i}`].value = a.done || '';
      els[`actCheck${i}`].value = a.check || '';
    });

    els.approvedBy.value = d.approvedBy || '';
    els.finishTime.value = d.finishTime || ddmmyyyy;
    els.result.value = d.result || '';

    // ===== restore draft from server (if exists) =====
    (async () => {
      try {
        const resp = await fetchRcfaDraft(_rcfaDraftKey);
        const d = resp?.draft;
        const values = d?.values;

        if (values && typeof values === 'object' && Object.keys(values).length) {
          const updatedAt = d?.updatedAt ? fmtDateTime(d.updatedAt) : '';
          const ok = confirm(`Phát hiện có bản nháp RCFA${updatedAt ? ` (cập nhật ${updatedAt})` : ''}.\nBạn có muốn khôi phục không?`);
          if (ok) {
            _rcfaDraftApplying = true;
            applyRcfaDraftValues(els, values);
          }
        }
      } catch {
        // ignore
      } finally {
        _rcfaDraftApplying = false;
      }
    })();

    // save handler: create vs edit
    els.save.onclick = async () => {
      const m = els.save.dataset.mode;
      try {
        els.save.disabled = true;

        const actions = [1, 2, 3].map(i => ({
          reason: String(els[`actReason${i}`].value || '').trim(),
          action: String(els[`actAction${i}`].value || '').trim(),
          time: String(els[`actTime${i}`].value || '').trim(),
          done: String(els[`actDone${i}`].value || '').trim(),
          check: String(els[`actCheck${i}`].value || '').trim(),
        }));

        const body = {
          id: els.save.dataset.trackingId || '',
          explainRowId: els.save.dataset.explainRowId || '',
          line: String(els.line.value || '').trim(),
          rcfaName: els.save.dataset.rcfaName || '',
          date: String(els.date.value || '').trim(),
          originalLine: els.save.dataset.originalLine || '',
          originalDate: els.save.dataset.originalDate || '',
          originalMachine: els.save.dataset.originalMachine || '',
          originalReason: els.save.dataset.originalReason || '',
          originalDowntimeMinutes: els.save.dataset.originalDowntimeMinutes || '',
          originalFrequencyTotal: els.save.dataset.originalFrequencyTotal || '',
          downtimeMinutes: Number(els.downtime.value || 0),
          frequencyTotal: Number(els.freq.value || 0),

          machine: String(els.machine.value || '').trim(),
          what: String(els.what.value || '').trim(),
          where: String(els.where.value || '').trim(),
          when: String(els.when.value || '').trim(),
          who: String(els.who.value || '').trim(),
          typeProduct: String(els.typeProduct.value || '').trim(),
          repeat: String(els.repeat.value || '').trim(),
          analysisBy: String(els.analysisBy.value || '').trim(),
          how: String(els.how.value || '').trim(),
          man: String(els.man.value || '').trim(),
          material: String(els.material.value || '').trim(),
          method: String(els.method.value || '').trim(),
          machineCause: String(els.machineCause.value || '').trim(),
          env: String(els.env.value || '').trim(),
          info: String(els.info.value || '').trim(),
          why1: String(els.why1.value || '').trim(),
          why2: String(els.why2.value || '').trim(),
          why3: String(els.why3.value || '').trim(),
          why4: String(els.why4.value || '').trim(),
          why5: String(els.why5.value || '').trim(),
          actions,
          approvedBy: String(els.approvedBy.value || '').trim(),
          finishTime: String(els.finishTime.value || '').trim(),
          result: String(els.result.value || '').trim(),
        };

        // ✅ FIX: đảm bảo Possible Cause luôn có đủ cả key chuẩn (cause*) và key cũ
        body.causeMan = (body.causeMan ?? body.man ?? '').trim();
        body.causeMaterial = (body.causeMaterial ?? body.material ?? '').trim();
        body.causeMethod = (body.causeMethod ?? body.method ?? '').trim();
        body.causeMachine = (body.causeMachine ?? body.machineCause ?? '').trim();
        body.causeEnv = (body.causeEnv ?? body.env ?? '').trim();
        body.causeInfo = (body.causeInfo ?? body.info ?? '').trim();

        // (tuỳ chọn nhưng khuyến nghị) đẩy ngược lại key cũ để backend nào cũng ăn
        body.man = (body.man ?? body.causeMan ?? '').trim();
        body.material = (body.material ?? body.causeMaterial ?? '').trim();
        body.method = (body.method ?? body.causeMethod ?? '').trim();
        body.machineCause = (body.machineCause ?? body.causeMachine ?? '').trim();
        body.env = (body.env ?? body.causeEnv ?? '').trim();
        body.info = (body.info ?? body.causeInfo ?? '').trim();

        if (_rcfaPictureTouched) body.pictureDataUrl = _rcfaPictureDataUrl; // null means clear 
        if (m === 'edit') {
          await api('/api/report/rcfa-edit', { method: 'POST', body: JSON.stringify(body) });
          toastMsg('Đã lưu RCFA (đã ghi đè file trên hệ thống)', 'ok');

          // clear draft đúng cách (clear 1 lần)
          const keyToClear = _rcfaDraftKey;
          if (keyToClear) await clearRcfaDraft(keyToClear);
          _rcfaDraftKey = '';
          _rcfaDraftCtx = null;
          _rcfaDraftLastJson = '';

          els.modal.classList.remove('is-open');
          els.modal.setAttribute('aria-hidden', 'true');

          // refresh bảng RCFA report nếu đang mở
          try { await runRcfaReportSearch(); } catch { }

          return;
        }

        // ===== CREATE (download file) =====
        const res = await fetch('/api/report/rcfa', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          credentials: 'same-origin',
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
        }

        // lấy filename từ Content-Disposition (backend có set rồi)
        const cd = res.headers.get('Content-Disposition') || '';
        let filename = 'RCFA.xlsx';

        // ưu tiên filename*=UTF-8''...
        const mStar = cd.match(/filename\*\=UTF-8''([^;]+)/i);
        if (mStar?.[1]) {
          try { filename = decodeURIComponent(mStar[1]); } catch { }
        } else {
          const m1 = cd.match(/filename\=\"?([^\";]+)\"?/i);
          if (m1?.[1]) filename = m1[1];
        }

        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();

        window.URL.revokeObjectURL(url);

        // (tuỳ bạn) clear draft sau khi create xong
        await clearRcfaDraft(_rcfaDraftKey);
        _rcfaDraftKey = '';
        _rcfaDraftCtx = null;
        _rcfaDraftLastJson = '';

        toastMsg('Đã tạo RCFA và tải file xuống', 'ok');
        els.modal.classList.remove('is-open');
        els.modal.setAttribute('aria-hidden', 'true');

      } catch (e) {
        toastMsg(`Lưu thất bại: ${e.message}`, 'bad');
        els.save.disabled = false;
      }
    };

    els.modal.classList.add('is-open');
    els.modal.setAttribute('aria-hidden', 'false');
  }

  async function openRcfaEditFromRow(row) {
    const d = await fetchRcfaReview(row.line, row.rcfaName);
    openRcfaModal({
      mode: 'edit',
      line: row.line,
      date: row.date,
      stopMinutes: row.stopMinutes,
      frequencyTotal: row.frequency,
      machine: row.machine,
      reason: row.reason,
      solution: row.solution,
      rcfaName: row.rcfaName,
      trackingId: row.id,
      explainRowId: String(row?.explainRowId || '').trim(),
      prefill: d
    });
  }

  // ===== RCFA REPORT MODAL (đọc từ data/REPORT/RCFA/RCFA_Tracking.xlsx) =====

  let _rcfaReportEls = null;
  let _rcfaReportRows = [];
  let _rcfaReportAllRows = []; // cache để export CSV

  function isoToDate(iso) {
    const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (isNaN(d.getTime())) return null;
    return d;
  }

  function dateToISO(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function addDaysISO(iso, nDays) {
    const d = isoToDate(iso);
    if (!d) return iso;
    d.setDate(d.getDate() + Number(nDays || 0));
    return dateToISO(d);
  }

  // Monday-start week
  function startOfWeekISO(anchorISO) {
    const d = isoToDate(anchorISO);
    if (!d) return anchorISO;
    const day = d.getDay(); // 0 Sun..6 Sat
    const diff = (day + 6) % 7; // Mon=0
    d.setDate(d.getDate() - diff);
    return dateToISO(d);
  }

  function endOfWeekISO(anchorISO) {
    return addDaysISO(startOfWeekISO(anchorISO), 6);
  }

  function startOfMonthISO(anchorISO) {
    const d = isoToDate(anchorISO);
    if (!d) return anchorISO;
    d.setDate(1);
    return dateToISO(d);
  }

  function endOfMonthISO(anchorISO) {
    const d = isoToDate(anchorISO);
    if (!d) return anchorISO;
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return dateToISO(last);
  }

  function startOfYearISO(anchorISO) {
    const d = isoToDate(anchorISO);
    if (!d) return anchorISO;
    return `${d.getFullYear()}-01-01`;
  }

  function endOfYearISO(anchorISO) {
    const d = isoToDate(anchorISO);
    if (!d) return anchorISO;
    return `${d.getFullYear()}-12-31`;
  }

  function computeRange(period, anchorISO) {
    const p = String(period || 'day').toLowerCase();
    const a = String(anchorISO || '').trim();
    if (!a) return { startISO: '', endISO: '' };

    if (p === 'week') return { startISO: startOfWeekISO(a), endISO: endOfWeekISO(a) };
    if (p === 'month') return { startISO: startOfMonthISO(a), endISO: endOfMonthISO(a) };
    if (p === 'year') return { startISO: startOfYearISO(a), endISO: endOfYearISO(a) };
    return { startISO: a, endISO: a }; // day
  }

  function statusBadge(status) {
    const s = String(status || '').trim().toLowerCase();

    if (s === 'no file' || s === 'nofile' || s === 'no_file') {
      return '<span class="rep-pill neutral">No file</span>';
    }

    if (s === 'empty file' || s === 'emptyfile' || s === 'empty_file') {
      return '<span class="rep-pill neutral">Empty file</span>';
    }

    if (s === 'tracking') return '<span class="rep-pill good">Tracking</span>';
    if (s === 'rejected') return '<span class="rep-pill bad">Rejected</span>';
    if (s === 'notapproved' || s === 'not_approved' || s === 'no...roved') return '<span class="rep-pill bad">Not Approved</span>';
    if (s === 'pending') return '<span class="rep-pill neutral">Pending</span>';
    if (s === 'second time' || s === 'secondtime' || s === 'seco...') return '<span class="rep-pill secondtime">Second time</span>';
    return `<span class="rep-pill neutral">${escHtml(status || '')}</span>`;
  }

  function ensureRcfaReportModal() {
    if (_rcfaReportEls) return _rcfaReportEls;

    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div class="rep-modal" id="repRcfaReportModal" aria-hidden="true">
      <div class="rep-modal__backdrop" id="repRcfaReportBackdrop"></div>

      <div class="rep-modal__panel">
        <div class="rep-modal__head">
          <div class="rep-modal__title">RCFA Report</div>
          <button class="rep-modal__close" id="repRcfaReportClose" type="button">×</button>
        </div>

        <div class="rep-modal__body">
          <div class="rep-row" style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
            <div class="rep-field" style="min-width:180px;">
              <label class="rep-label">Từ ngày</label>
              <input class="rep-input" id="repRcfaReportFrom" type="date" />
            </div>

            <div class="rep-field" style="min-width:180px;">
              <label class="rep-label">Tới ngày</label>
              <input class="rep-input" id="repRcfaReportTo" type="date" />
            </div>

            <div class="rep-field" id="repRcfaReportSupervisorField" style="min-width:260px; display:none;">
              <label class="rep-label">Giám sát</label>
              <select class="rep-input" id="repRcfaReportSupervisor"></select>
            </div>
            
            <div class="rep-field" id="repRcfaReportLineField" style="min-width:170px;">
              <label class="rep-label">Line</label>
              <select class="rep-input" id="repRcfaReportLine"></select>
            </div>

            <div class="rep-field" style="min-width:160px;">
              <label class="rep-label">Khoảng</label>
              <div class="rep-hint" id="repRcfaReportHint">—</div>
            </div>
            
            <div class="rep-field" style="margin-top:18px;">
              <button class="rep-btn rep-btn--xs" id="repRcfaReportExport" type="button">Xuất RCFA</button>
              <button class="rep-btn rep-btn--xs" id="repRcfaReportFind" type="button">Tìm RCFA</button>
            </div>
          </div>

          <div class="rep-tablewrap" style="margin-top:12px;">
            <table class="rep-table">
              <thead>
                <tr>
                  <th>Ngày</th>
                  <th>Line</th>
                  <th>Máy</th>
                  <th>Lý do</th>
                  <th>Downtime</th>
                  <th>Tần suất</th>
                  <th>Hành động</th>
                  <th>Status</th>
                  <th>TG tạo</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="repRcfaReportBody">
                <tr><td colspan="10" class="muted">Chọn từ ngày → tới ngày.</td></tr>
              </tbody>
            </table>
          </div>

          <!-- PREVENTION ACTION POPUP (Section 5) -->
          <div class="rep-rcfa-prevent" id="repRcfaPreventPanel" style="display:none; margin-top:12px; padding-top:12px; border-top:1px dashed rgba(0,0,0,.12);">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
              <div style="font-weight:700;">5) HÀNH ĐỘNG PHÒNG NGỪA (PREVENTION ACTION)</div>
              <button class="rep-btn rep-btn--xs" id="repRcfaPreventClose" type="button">Đóng</button>
            </div>
            <div class="muted" id="repRcfaPreventMeta" style="margin:6px 0 10px;"></div>
            <div class="rep-tablewrap">
              <table class="rep-table rep-table--sm">
                <thead>
                  <tr>
                    <th style="width:22%;">Nguyên nhân</th>
                    <th>Hành động</th>
                    <th style="width:110px;">Thời gian</th>
                    <th style="width:140px;">Thực hiện</th>
                    <th style="width:18%;">Cách kiểm tra</th>
                  </tr>
                </thead>
                <tbody id="repRcfaPreventBody">
                  <tr><td colspan="5" class="muted">Click một RCFA để xem phần 5.</td></tr>
                </tbody>
              </table>
            </div>
          </div>

        </div>

        <div class="rep-modal__foot">
          <button class="rep-btn rep-btn--xs" id="repRcfaReportCancel" type="button">Đóng</button>
        </div>
      </div>
    </div>
  `;
    document.body.appendChild(wrap);

    const els = {
      modal: document.getElementById('repRcfaReportModal'),
      backdrop: document.getElementById('repRcfaReportBackdrop'),
      close: document.getElementById('repRcfaReportClose'),
      cancel: document.getElementById('repRcfaReportCancel'),
      from: $('repRcfaReportFrom'),
      to: $('repRcfaReportTo'),
      supervisorField: document.getElementById('repRcfaReportSupervisorField'),
      supervisor: document.getElementById('repRcfaReportSupervisor'),
      lineField: document.getElementById('repRcfaReportLineField'),
      line: document.getElementById('repRcfaReportLine'),
      exportBtn: document.getElementById('repRcfaReportExport'),
      find: document.getElementById('repRcfaReportFind'),
      hint: document.getElementById('repRcfaReportHint'),
      body: document.getElementById('repRcfaReportBody'),
      preventPanel: document.getElementById('repRcfaPreventPanel'),
      preventClose: document.getElementById('repRcfaPreventClose'),
      preventMeta: document.getElementById('repRcfaPreventMeta'),
      preventBody: document.getElementById('repRcfaPreventBody'),
    };
    function close() {
      els.modal.classList.remove('is-open');
      els.modal.setAttribute('aria-hidden', 'true');
      if (els.preventPanel) els.preventPanel.style.display = 'none';

      // ✅ tắt dual layout + đóng chart
      document.body.classList.remove('rcfa-dual-open');
      closeRcfaChartModal();
      closeRcfaAgingModal();
    }
    els.backdrop.addEventListener('click', close);
    els.close.addEventListener('click', close);
    els.cancel.addEventListener('click', close);

    function hidePreventionPanel() {
      if (!els.preventPanel) return;
      els.preventPanel.style.display = 'none';
    }
    els.preventClose?.addEventListener('click', hidePreventionPanel);

    // ==== AUTO SEARCH debounce ====
    let _autoTimer = 0;
    function scheduleAutoSearch() {
      if (!els.modal.classList.contains('is-open')) return;
      clearTimeout(_autoTimer);
      _autoTimer = setTimeout(() => runRcfaReportSearch(), 250);
    }

    els.from.addEventListener('change', scheduleAutoSearch);
    els.to.addEventListener('change', scheduleAutoSearch);
    els.from.addEventListener('input', scheduleAutoSearch);
    els.to.addEventListener('input', scheduleAutoSearch);

    if (els.supervisor) {
      els.supervisor.addEventListener('change', () => applyRcfaSupervisorFilter());
    }
    if (els.line) {
      els.line.innerHTML = '<option value="__all__">Tất cả line</option>';
      els.line.value = '__all__';
      els.line.addEventListener('change', () => applyRcfaSupervisorFilter());
    }

    els.find.addEventListener('click', runRcfaReportSearch);
    els.exportBtn.addEventListener('click', exportRcfaReportXlsx);

    _rcfaReportEls = els;
    return els;
  }
  function openRcfaReportModal() {
    const els = ensureRcfaReportModal();

    // bật layout 2 cột (CSS đang dùng body.rcfa-dual-open)
    document.body.classList.add('rcfa-dual-open');

    fillRcfaSupervisorOptions();

    // default: hôm nay
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;

    if (!String(els.from.value || '').trim()) els.from.value = iso;
    if (!String(els.to.value || '').trim()) els.to.value = iso;

    els.modal.classList.add('is-open');
    els.modal.setAttribute('aria-hidden', 'false');

    // mở chart bên phải
    openRcfaChartModal();
    openRcfaAgingModal();
    // auto load data
    runRcfaReportSearch();
  }

  // ================= RCFA DONUT CHART MODAL =================
  let _rcfaChartEls = null;

  function ensureRcfaChartModal() {
    if (_rcfaChartEls) return _rcfaChartEls;

    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div class="rep-modal rep-modal--rcfa-chart" id="repRcfaChartModal" aria-hidden="true">
      <div class="rep-modal__panel rep-modal__panel--chart" role="dialog" aria-modal="false">
        <div class="rep-modal__head">
          <div class="rep-modal__title">RCFA Chart</div>
          <button class="rep-x" id="repRcfaChartClose" type="button">×</button>
        </div>

        <div class="rep-modal__body">
          <div class="rep-chartbox">
            <div id="repRcfaChartDonut" class="rep-donut"></div>
            <div id="repRcfaChartLegend" class="rep-donut-legend"></div>
          </div>
          <div class="rep-rcfa-compare" id="repRcfaCompareWrap" style="display:none;">
            <div class="rep-rcfa-compare__title">So sánh trạng thái theo giám sát</div>
            <div class="rep-rcfa-compareLegend" id="repRcfaCompareLegend"></div>
            <div class="rep-rcfa-compareBody" id="repRcfaCompareBody"></div>
          </div>
          
        </div>

        <div class="rep-modal__foot">
          <button class="rep-btn rep-btn--xs" id="repRcfaChartCancel" type="button">Đóng</button>
        </div>
      </div>
    </div>
  `;
    document.body.appendChild(wrap);

    const els = {
      modal: document.getElementById('repRcfaChartModal'),
      close: document.getElementById('repRcfaChartClose'),
      cancel: document.getElementById('repRcfaChartCancel'),
      donut: document.getElementById('repRcfaChartDonut'),
      legend: document.getElementById('repRcfaChartLegend'),
      compareWrap: document.getElementById('repRcfaCompareWrap'),
      compareLegend: document.getElementById('repRcfaCompareLegend'),
      compareBody: document.getElementById('repRcfaCompareBody'),
      agingWrap: document.getElementById('repRcfaAgingWrap'),
      agingDays: document.getElementById('repRcfaAgingDays'),
      agingLegend: document.getElementById('repRcfaAgingLegend'),
      agingBody: document.getElementById('repRcfaAgingBody'),
      agingDetail: document.getElementById('repRcfaAgingDetail'),
      agingDetailTitle: document.getElementById('repRcfaAgingDetailTitle'),
      agingDetailBody: document.getElementById('repRcfaAgingDetailBody'),
      agingDetailClose: document.getElementById('repRcfaAgingDetailClose'),

    };

    function close() {
      els.modal.classList.remove('is-open');
      els.modal.setAttribute('aria-hidden', 'true');

      // ✅ tắt dual layout + đóng chart
      document.body.classList.remove('rcfa-dual-open');
      closeRcfaChartModal();
      closeRcfaAgingModal();

    }

    els.close.addEventListener('click', close);
    els.cancel.addEventListener('click', close);
    els.agingDetailClose?.addEventListener('click', () => {
      if (els.agingDetail) els.agingDetail.style.display = 'none';
    });

    els.agingDays?.addEventListener('input', () => {
      updateRcfaAgingBySupervisor(_rcfaAgingBaseRows, _rcfaAgingColors);
    });

    // delegate click trong bảng detail
    els.agingDetailBody?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('button[data-act]');
      if (!btn) return;

      const act = btn.getAttribute('data-act');
      const idx = Number(btn.getAttribute('data-idx') || -1);
      const rows = Array.isArray(_rcfaAgingDetailRows) ? _rcfaAgingDetailRows : [];
      const row = rows[idx];
      if (!row) return;

      if (act === 'review') return openRcfaReviewFromRow(row);
      if (act === 'create') return openRcfaCreateFromRow(row);
      if (act === 'download') return downloadRcfaFromRow(row);
    });

    function hidePreventionPanel() {
      if (!els.preventPanel) return;
      els.preventPanel.style.display = 'none';
    }
    els.preventClose?.addEventListener('click', hidePreventionPanel);

    // chặn click trong panel bị bubble ra ngoài (tránh ảnh hưởng modal khác)
    els.modal.querySelector('.rep-modal__panel')?.addEventListener('click', (e) => e.stopPropagation());

    _rcfaChartEls = els;
    return els;
  }

  function openRcfaChartModal() {
    const els = ensureRcfaChartModal();
    els.modal.classList.add('is-open');
    els.modal.setAttribute('aria-hidden', 'false');
    updateRcfaDonutChart(Array.isArray(_rcfaReportRows) ? _rcfaReportRows : []);
  }

  function closeRcfaChartModal() {
    if (!_rcfaChartEls) return;
    _rcfaChartEls.modal.classList.remove('is-open');
    _rcfaChartEls.modal.setAttribute('aria-hidden', 'true');
  }
  // ================= RCFA AGING MODAL (separate) =================
  let _rcfaAgingEls = null;

  function ensureRcfaAgingModal() {
    if (_rcfaAgingEls) return _rcfaAgingEls;

    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div class="rep-modal rep-modal--rcfa-aging" id="repRcfaAgingModal" aria-hidden="true">
      <div class="rep-modal__panel rep-modal__panel--aging" role="dialog" aria-modal="false">
        <div class="rep-modal__head">
          <div class="rep-modal__title">RCFA Aging</div>
          <button class="rep-x" id="repRcfaAgingClose" type="button">×</button>
        </div>

        <div class="rep-modal__body">
          <div class="rep-rcfa-aging" id="repRcfaAgingWrap">
            <div class="rep-rcfa-aging__head">
              <div class="rep-rcfa-aging__title">RCFA quá hạn (≠ Tracking)</div>

              <div class="rep-rcfa-aging__ctl">
                <span class="muted">Quá</span>
                <input id="repRcfaAgingDays" class="rep-input rep-input--xs" type="number" min="1" step="1" value="3" />
                <span class="muted">ngày</span>
              </div>
            </div>

            <div class="rep-rcfa-aging__note">
              Tính từ thời điểm tạo/cập nhật file gần nhất (No file dùng TG tạo tracking).
            </div>

            <div class="rep-rcfa-agingLegend" id="repRcfaAgingLegend"></div>
            <div class="rep-rcfa-agingBody" id="repRcfaAgingBody"></div>

            <div class="rep-rcfa-agingDetail" id="repRcfaAgingDetail" style="display:none;">
              <div class="rep-rcfa-agingDetail__bar">
                <div class="rep-rcfa-agingDetail__title" id="repRcfaAgingDetailTitle"></div>
                <button class="rep-btn rep-btn--xs" id="repRcfaAgingDetailClose" type="button">Đóng</button>
              </div>

              <div class="rep-tablewrap">
                <table class="rep-table rep-table--sm">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Line</th>
                      <th>Machine</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Last touch</th>
                      <th>Age</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody id="repRcfaAgingDetailBody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <div class="rep-modal__foot">
          <button class="rep-btn rep-btn--xs" id="repRcfaAgingCancel" type="button">Đóng</button>
        </div>
      </div>
    </div>
  `;
    document.body.appendChild(wrap);

    const els = {
      modal: document.getElementById('repRcfaAgingModal'),
      close: document.getElementById('repRcfaAgingClose'),
      cancel: document.getElementById('repRcfaAgingCancel'),

      agingWrap: document.getElementById('repRcfaAgingWrap'),
      agingDays: document.getElementById('repRcfaAgingDays'),
      agingLegend: document.getElementById('repRcfaAgingLegend'),
      agingBody: document.getElementById('repRcfaAgingBody'),
      agingDetail: document.getElementById('repRcfaAgingDetail'),
      agingDetailTitle: document.getElementById('repRcfaAgingDetailTitle'),
      agingDetailBody: document.getElementById('repRcfaAgingDetailBody'),
      agingDetailClose: document.getElementById('repRcfaAgingDetailClose'),
    };

    function close() {
      els.modal.classList.remove('is-open');
      els.modal.setAttribute('aria-hidden', 'true');
      if (els.agingDetail) els.agingDetail.style.display = 'none';
    }

    els.close?.addEventListener('click', close);
    els.cancel?.addEventListener('click', close);

    els.agingDetailClose?.addEventListener('click', () => {
      if (els.agingDetail) els.agingDetail.style.display = 'none';
    });

    els.agingDays?.addEventListener('input', () => {
      updateRcfaAgingBySupervisor(_rcfaAgingBaseRows, _rcfaAgingColors);
    });

    // delegate click trong bảng detail
    els.agingDetailBody?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('button[data-act]');
      if (!btn) return;

      const act = btn.getAttribute('data-act');
      const idx = Number(btn.getAttribute('data-idx') || -1);
      const rows = Array.isArray(_rcfaAgingDetailRows) ? _rcfaAgingDetailRows : [];
      const row = rows[idx];
      if (!row) return;

      if (act === 'review') return openRcfaReviewFromRow(row);
      if (act === 'create') return openRcfaCreateFromRow(row);
      if (act === 'download') return downloadRcfaFromRow(row);
    });

    // chặn click trong panel bị bubble ra ngoài (tránh ảnh hưởng modal khác)
    els.modal.querySelector('.rep-modal__panel')?.addEventListener('click', (e) => e.stopPropagation());

    _rcfaAgingEls = els;
    return els;
  }

  function openRcfaAgingModal() {
    const els = ensureRcfaAgingModal();
    els.modal.classList.add('is-open');
    els.modal.setAttribute('aria-hidden', 'false');

    // render ngay (baseRows/colors sẽ được set sau khi load)
    updateRcfaAgingBySupervisor(_rcfaAgingBaseRows, _rcfaAgingColors);
  }

  function closeRcfaAgingModal() {
    if (!_rcfaAgingEls) return;
    _rcfaAgingEls.modal.classList.remove('is-open');
    _rcfaAgingEls.modal.setAttribute('aria-hidden', 'true');
    if (_rcfaAgingEls.agingDetail) _rcfaAgingEls.agingDetail.style.display = 'none';
  }
  // ================= END RCFA AGING MODAL =================

  function normalizeRcfaStatusLabel(row) {
    const hasFile = !!row?.hasFile;
    if (!hasFile) return 'No file';

    const s = String(row?.status || '').trim().toLowerCase();
    if (!s) return 'Other';
    if (s === 'tracking') return 'Tracking';
    if (s === 'rejected') return 'Rejected';
    if (s === 'notapproved' || s === 'not_approved' || s === 'not approved') return 'Not Approved';
    if (s === 'empty file' || s === 'emptyfile' || s === 'empty_file') return 'Empty file';
    if (s === 'pending') return 'Pending';
    if (s === 'second time' || s === 'secondtime' || s === 'second_time') return 'Second time';
    return 'Other';
  }

  function normalizeRcfaStatusGroup(r) {
    const s = normalizeRcfaStatusLabel(r); // đang có sẵn
    if (s === 'Second time') return 'Tracking';
    if (s === 'Rejected') return 'Not Approved';
    if (s === 'No file' || s === 'Empty file' || s === 'Pending' || s === 'Tracking' || s === 'Not Approved') return s;
    return 'Pending';
  }

  function updateRcfaCompareBySupervisor(baseRows, COLORS) {
    const els = ensureRcfaChartModal();
    if (!els?.compareWrap || !els?.compareBody || !els?.compareLegend) return;

    const show = (role === 'admin')
      && (typeof selectedSupervisorId === 'function')
      && (selectedSupervisorId() === '__all__');

    if (!show) {
      els.compareWrap.style.display = 'none';
      return;
    }
    els.compareWrap.style.display = '';

    // respect line filter (nếu có), nhưng KHÔNG respect supervisor filter (vì đang __all__)
    const rep = ensureRcfaReportModal();
    const lineFilter = rep?.line ? String(rep.line.value || '__all__').trim() : '__all__';

    let rows = Array.isArray(baseRows) ? baseRows : [];
    if (lineFilter && lineFilter !== '__all__') {
      const target = normRcfaLine(lineFilter);
      rows = rows.filter(r => normRcfaLine(r?.line) === target);
    }

    const KEYS = ['No file', 'Empty file', 'Pending', 'Tracking', 'Not Approved'];

    const groups = new Map(); // key -> {name, counts, total}
    for (const r of rows) {
      const supName = String(r?.supervisorName || '').trim();
      const supId = String(r?.supervisorId || '').trim();
      const name = supName || (supId ? `ID ${supId}` : 'Unknown');
      const key = supId || name;

      let g = groups.get(key);
      if (!g) {
        g = { name, counts: { 'No file': 0, 'Empty file': 0, Pending: 0, Tracking: 0, 'Not Approved': 0 }, total: 0 };
        groups.set(key, g);
      }

      const st = normalizeRcfaStatusGroup(r);
      const k = KEYS.includes(st) ? st : 'Pending';
      g.counts[k] += 1;
      g.total += 1;
    }

    const list = Array.from(groups.values())
      .filter(g => g.total > 0)
      .sort((a, b) => (b.total - a.total) || a.name.localeCompare(b.name));

    if (list.length <= 1) {
      els.compareLegend.innerHTML = '';
      els.compareBody.innerHTML = `<div class="muted">Không đủ dữ liệu để so sánh giám sát.</div>`;
      return;
    }

    els.compareLegend.innerHTML = KEYS.map(k => `
      <div class="item">
        <span class="dot" style="background:${COLORS[k]}"></span>
        <span>${k}</span>
      </div>
    `).join('');

    els.compareBody.innerHTML = list.map(g => {
      // Tooltip: show đủ label của giám sát (dựa theo KEYS)
      const title = KEYS.map(k => `${k}: ${g.counts[k] || 0}`).join(' | ');
      const rowTitle = `${g.name} | ${title} | Total: ${g.total}`;

      const segs = KEYS.map(k => {
        const w = g.total ? (g.counts[k] / g.total) * 100 : 0;
        return `<span style="width:${w.toFixed(2)}%; background:${COLORS[k]};"></span>`;
      }).join('');

      return `
        <div class="rep-rcfa-compareRow" title="${escHtml(rowTitle)}">
          <div class="name">${escHtml(g.name)}</div>
          <div class="rep-rcfa-compareBar">${segs}</div>
          <div class="total">${g.total}</div>
        </div>
      `;
    }).join('');

  }
  // ================= RCFA AGING CHART (Non-Tracking overdue) =================
  let _rcfaAgingBaseRows = [];
  let _rcfaAgingColors = {};
  let _rcfaAgingDetailRows = [];

  function parseDateLoose(s) {
    const t = String(s || '').trim();
    if (!t) return null;

    // "YYYY-MM-DD HH:mm:ss" => "YYYY-MM-DDTHH:mm:ss"
    let x = t;
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(x)) x = x.replace(' ', 'T');

    // date-only
    if (/^\d{4}-\d{2}-\d{2}$/.test(x)) x = x + 'T00:00:00';

    const d = new Date(x);
    if (isNaN(d.getTime())) return null;
    return d;
  }

  function getRcfaLastTouchStr(r) {
    // có file => ưu tiên fileUpdatedAt (mtime)
    if (r?.hasFile && r?.fileUpdatedAt) return String(r.fileUpdatedAt);
    // không có file => fallback TG tạo tracking
    return String(r?.createdAt || r?.date || '').trim();
  }

  function getRcfaAgeDays(r, nowMs = Date.now()) {
    const d = parseDateLoose(getRcfaLastTouchStr(r));
    if (!d) return null;
    const diff = Math.floor((nowMs - d.getTime()) / 86400000);
    return Math.max(0, diff);
  }

  function updateRcfaAgingBySupervisor(baseRows, COLORS) {
    const els = ensureRcfaAgingModal();
    if (!els?.agingBody || !els?.agingLegend || !els?.agingWrap) return;

    _rcfaAgingBaseRows = Array.isArray(baseRows) ? baseRows : [];
    _rcfaAgingColors = COLORS || _rcfaAgingColors || {};

    const days = Math.max(1, Number(els.agingDays?.value || 3) || 3);
    if (els.agingDays) els.agingDays.value = String(days);

    // keys hiển thị (khác Tracking)
    const KEYS = ['No file', 'Empty file', 'Pending', 'Not Approved', 'Second time', 'Other'];

    // legend
    els.agingLegend.innerHTML = KEYS.map(k => {
      const c = _rcfaAgingColors[k] || '#868e96';
      return `<div class="item"><span class="dot" style="background:${c}"></span>${k}</div>`;
    }).join('');

    const now = Date.now();
    const groups = new Map(); // supId -> {id,name,total,counts,rowsByKey}

    for (const r of _rcfaAgingBaseRows) {
      const label0 = normalizeRcfaStatusLabel(r);
      if (label0 === 'Rejected') label0 = 'Not Approved';
      if (label0 === 'Tracking') continue;

      const age = getRcfaAgeDays(r, now);
      if (age == null || age < days) continue;

      const supId = String(r?.supervisorId || '__unknown__').trim() || '__unknown__';
      const supName = String(r?.supervisorName || 'Unknown').trim() || 'Unknown';

      let label = KEYS.includes(label0) ? label0 : 'Other';

      if (!groups.has(supId)) {
        const counts = {};
        const rowsByKey = {};
        KEYS.forEach(k => { counts[k] = 0; rowsByKey[k] = []; });
        groups.set(supId, { id: supId, name: supName, total: 0, counts, rowsByKey });
      }

      const g = groups.get(supId);
      g.total += 1;
      g.counts[label] += 1;
      g.rowsByKey[label].push(r);
    }

    const list = Array.from(groups.values()).sort((a, b) => b.total - a.total);

    if (!list.length) {
      els.agingBody.innerHTML = `<div class="muted">Không có RCFA quá <b>${days}</b> ngày (≠ Tracking).</div>`;
      if (els.agingDetail) els.agingDetail.style.display = 'none';
      return;
    }

    els.agingBody.innerHTML = list.map(g => {
      const total = g.total || 1;
      const bar = KEYS.map(k => {
        const n = g.counts[k] || 0;
        if (!n) return '';
        const w = (n / total) * 100;
        const c = _rcfaAgingColors[k] || '#868e96';
        return `<span class="seg" data-aging="1" data-sup="${escHtml(g.id)}" data-supname="${escHtml(g.name)}" data-label="${escHtml(k)}"
                style="width:${w.toFixed(2)}%; background:${c};"
                title="${escHtml(g.name)} · ${k}: ${n}"></span>`;
      }).join('');

      return `
      <div class="rep-rcfa-agingRow">
        <div class="name" title="${escHtml(g.name)}">${escHtml(g.name)}</div>
        <div class="rep-rcfa-agingBar">${bar}</div>
        <div class="total" title="Tổng">${g.total}</div>
      </div>
    `;
    }).join('');

    // click segment => show detail list
    els.agingBody.querySelectorAll('[data-aging="1"]').forEach(seg => {
      seg.addEventListener('click', () => {
        const supId = seg.getAttribute('data-sup');
        const supName = seg.getAttribute('data-supname');
        const label = seg.getAttribute('data-label');

        const g = groups.get(String(supId));
        const rows = g?.rowsByKey?.[label] || [];

        showRcfaAgingDetail({ supId, supName, label, days, rows });
      });
    });
  }

  function showRcfaAgingDetail({ supName, label, days, rows }) {
    const els = ensureRcfaAgingModal();
    if (!els?.agingDetail || !els?.agingDetailBody || !els?.agingDetailTitle) return;

    const arr = Array.isArray(rows) ? rows.slice() : [];
    _rcfaAgingDetailRows = arr;

    els.agingDetailTitle.textContent = `${supName} · ${label} · quá ${days} ngày (${arr.length})`;
    els.agingDetailBody.innerHTML = '';

    if (!arr.length) {
      els.agingDetailBody.innerHTML = `<tr><td colspan="8" class="muted">Không có RCFA.</td></tr>`;
      els.agingDetail.style.display = '';
      return;
    }

    // sort: già nhất lên đầu
    arr.sort((a, b) => (getRcfaAgeDays(b) || 0) - (getRcfaAgeDays(a) || 0));

    arr.forEach((r, idx) => {
      const hasFile = !!r.hasFile;
      const stLabel = hasFile ? (r.status || '') : 'No file';

      const lastTouch = getRcfaLastTouchStr(r);
      const age = getRcfaAgeDays(r);

      const act =
        hasFile
          ? (
            `<button class="rep-btn rep-btn--xs" data-act="review" data-idx="${idx}" type="button">Xem</button>` +
            `<button class="rep-btn rep-btn--xs" data-act="download" data-idx="${idx}" type="button">Tải</button>`
          )
          : `<button class="rep-btn rep-btn--xs primary" data-act="create" data-idx="${idx}" type="button">Tạo RCFA</button>`;

      const tr = document.createElement('tr');
      tr.innerHTML = `
      <td>${escHtml(r.date || '')}</td>
      <td><div class="rep-line">L${escHtml(r.line || '')}</div></td>
      <td>${escHtml(r.machine || '')}</td>
      <td>${escHtml(r.reason || '')}</td>
      <td>${statusBadge(stLabel)}</td>
      <td>${escHtml(lastTouch ? (fmtDateTime ? fmtDateTime(lastTouch) : lastTouch) : '')}</td>
      <td style="text-align:right; font-weight:800;">${age == null ? '' : `${age}d`}</td>
      <td style="white-space:nowrap; text-align:right;">${act}</td>
    `;
      els.agingDetailBody.appendChild(tr);
    });

    els.agingDetail.style.display = '';
  }
  // ================= END RCFA AGING CHART =================

  function updateRcfaDonutChart(rows) {
    const els = ensureRcfaChartModal();
    if (!els?.donut || !els?.legend) return;

    const ORDER = ['Empty file', 'No file', 'Pending', 'Tracking', 'Not Approved', 'Rejected', 'Second time', 'Other'];
    const COLORS = {
      'Empty file': '#339af0',
      'No file': '#9aa4b2',
      'Pending': '#f0b429',
      'Tracking': '#2f9e44',
      'Not Approved': '#e03131',
      'Rejected': '#c92a2a',
      'Second time': '#7048e8',
      'Other': '#495057',
    };

    const arr = Array.isArray(rows) ? rows : [];
    const total = arr.length || 0;

    // ✅ Compare chart: dùng allRows nếu có (để so sánh giám sát chuẩn), fallback arr
    const baseRows = (Array.isArray(_rcfaReportAllRows) && _rcfaReportAllRows.length)
      ? _rcfaReportAllRows
      : arr;

    // empty
    if (!total) {
      els.donut.style.background = `conic-gradient(#e9ecef 0% 100%)`;
      els.legend.innerHTML = `<div class="muted">Không có dữ liệu</div>`;
      // vẫn cập nhật compare (cho UI nhất quán)
      updateRcfaCompareBySupervisor([], COLORS);
      return;
    }

    // count statuses
    const counts = new Map();
    for (const r of arr) {
      const k = normalizeRcfaStatusLabel(r);
      counts.set(k, (counts.get(k) || 0) + 1);
    }

    // build segments + legend
    let acc = 0;
    const parts = [];
    const legendHtml = [];

    for (const key of ORDER) {
      const n = counts.get(key) || 0;
      if (!n) continue;

      const from = acc;
      const pct = (n / total) * 100;
      const to = acc + pct;
      acc = to;

      const color = COLORS[key] || '#868e96';
      parts.push(`${color} ${from.toFixed(2)}% ${to.toFixed(2)}%`);

      legendHtml.push(`
      <div class="rep-donut-item">
        <span class="rep-dot" style="background:${color}"></span>
        <span class="rep-donut-label">${key}</span>
        <span class="rep-donut-val">${n}</span>
      </div>
    `);
    }

    // fill remaining gap (rounding)
    if (acc < 100) parts.push(`#e9ecef ${acc.toFixed(2)}% 100%`);

    els.donut.style.background = `conic-gradient(${parts.join(',')})`;
    els.legend.innerHTML = `
    <div class="rep-donut-total">Total: <b>${total}</b></div>
    ${legendHtml.join('')}
  `;

    // ✅ cập nhật compare chart sau khi render donut
    updateRcfaCompareBySupervisor(baseRows, COLORS);
    _rcfaAgingBaseRows = baseRows;
    _rcfaAgingColors = COLORS;
    updateRcfaAgingBySupervisor(baseRows, COLORS);
  }

  // ================= END RCFA DONUT CHART MODAL =================
  function normRcfaLine(v) {
    return String(v || '').trim().replace(/^L/i, '').trim();
  }

  function fillRcfaLineOptions(rows) {
    const els = ensureRcfaReportModal();
    if (!els.line) return;

    const cur = String(els.line.value || '__all__').trim();
    const list = Array.isArray(rows) ? rows : [];

    const uniq = Array.from(new Set(
      list.map(r => normRcfaLine(r?.line)).filter(Boolean)
    ));

    uniq.sort((a, b) => {
      const na = Number(a), nb = Number(b);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return a.localeCompare(b, undefined, { numeric: true });
    });

    els.line.innerHTML = '';
    const optAll = document.createElement('option');
    optAll.value = '__all__';
    optAll.textContent = 'Tất cả line';
    els.line.appendChild(optAll);

    uniq.forEach(l => {
      const opt = document.createElement('option');
      opt.value = l;
      opt.textContent = `L${l}`;
      els.line.appendChild(opt);
    });

    // giữ selection cũ nếu còn tồn tại
    const keep = normRcfaLine(cur);
    if (cur !== '__all__' && uniq.includes(keep)) els.line.value = keep;
    else els.line.value = '__all__';
  }

  function fillRcfaSupervisorOptions() {
    const els = ensureRcfaReportModal();
    if (!els.supervisorField || !els.supervisor) return;

    if (role !== 'admin') {
      els.supervisorField.style.display = 'none';
      return;
    }

    els.supervisorField.style.display = '';
    els.supervisor.innerHTML = '';

    const optAll = document.createElement('option');
    optAll.value = '__all__';
    optAll.textContent = 'Tất cả giám sát';
    els.supervisor.appendChild(optAll);

    (Array.isArray(supervisors) ? supervisors : []).forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.id || '');
      opt.textContent = String(s.fullName || s.username || s.id || '').trim();
      els.supervisor.appendChild(opt);
    });

    els.supervisor.value = '__all__';
  }

  function applyRcfaSupervisorFilter() {
    const els = ensureRcfaReportModal();
    const allRows = Array.isArray(_rcfaReportAllRows) ? _rcfaReportAllRows : [];

    // 1) lọc theo giám sát (chỉ admin mới có)
    let viewRows = allRows;

    if (role === 'admin' && els.supervisor) {
      const sid = String(els.supervisor.value || '__all__').trim();

      if (sid && sid !== '__all__') {
        const sup = (Array.isArray(supervisors) ? supervisors : []).find(s => String(s.id) === sid);
        const linesRaw = String(sup?.lines || '').trim();

        // ưu tiên dùng parseLines() nếu có (strip "L"), fallback split
        const allowArr =
          (typeof parseLines === 'function')
            ? parseLines(linesRaw)
            : linesRaw.split(/[\s,;|]+/g).map(x => normRcfaLine(x));

        const allow = new Set((allowArr || []).map(normRcfaLine).filter(Boolean));

        if (allow.size > 0) {
          viewRows = viewRows.filter(r => allow.has(normRcfaLine(r?.line)));
        }
      }
    }

    // 2) build options line theo dataset sau khi lọc giám sát
    fillRcfaLineOptions(viewRows);

    // 3) lọc theo line
    const lineVal = els.line ? String(els.line.value || '__all__').trim() : '__all__';
    if (lineVal && lineVal !== '__all__') {
      const want = normRcfaLine(lineVal);
      viewRows = viewRows.filter(r => normRcfaLine(r?.line) === want);
    }

    renderRcfaReportTable(viewRows);
    updateRcfaDonutChart(_rcfaReportRows);
  }

  async function fetchRcfaTracking(fromISO, toISO) {
    const from = encodeURIComponent(String(fromISO || '').trim());
    const to = encodeURIComponent(String(toISO || '').trim());

    // ✅ includeMissing=1: trả về cả RCFA không có file
    const data = await api(`/api/report/rcfa-tracking?from=${from}&to=${to}&includeMissing=1`);
    return Array.isArray(data?.rows) ? data.rows : [];
  }

  async function fetchRcfaReview(line, rcfaName) {
    const l = encodeURIComponent(String(line || '').trim());
    const f = encodeURIComponent(String(rcfaName || '').trim());
    const data = await api(`/api/report/rcfa-review?line=${l}&rcfaName=${f}`);

    // ✅ ưu tiên payload mới `review`, fallback `data` để tương thích code cũ
    return data?.review || data?.data || null;
  }


  async function openRcfaReviewFromRow(row) {
    const line = String(row?.line || '').trim();
    const rcfaName = String(row?.rcfaName || '').trim();

    if (!line || !rcfaName) return toastMsg('RCFA chưa có file để review', 'warn');

    try {
      const data = await fetchRcfaReview(line, rcfaName);
      if (!data) return toastMsg('Không đọc được nội dung RCFA', 'bad');
      _rcfaReviewRow = row;
      openRcfaReviewModal(data);
    } catch (e) {
      toastMsg(`Đọc RCFA thất bại: ${e.message}`, 'bad');
    }
  }

  // ====================== RCFA PREVENTION (Section 5) MODAL ======================
  let _rcfaPreventEls = null;
  let _rcfaPreventCssInjected = false;
  let _rcfaReviewRow = null;

  function ensureRcfaPreventCss() {
    if (_rcfaPreventCssInjected) return;
    _rcfaPreventCssInjected = true;

    const css = document.createElement('style');
    css.textContent = `
#repRcfaPreventModal{
  position: fixed;
  inset: 0;
  display: none;
  z-index: 10050; /* cao hơn report/chart */
}
#repRcfaPreventModal.is-open{ display:block; }
#repRcfaPreventModal .rep-modal__panel{
  width: min(980px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  margin: 16px auto;
  display: flex;
  flex-direction: column;
}
#repRcfaPreventModal .rep-modal__body{
  flex: 1;
  overflow: auto;
  padding: 12px;
}
#repRcfaPreventModal .rep-modal__sub{
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}
    `;
    document.head.appendChild(css);
  }

  function ensureRcfaPreventModal() {
    if (_rcfaPreventEls) return _rcfaPreventEls;
    ensureRcfaPreventCss();

    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div class="rep-modal" id="repRcfaPreventModal" aria-hidden="true">
      <div class="rep-modal__backdrop" data-close="1"></div>

      <div class="rep-modal__panel" role="dialog" aria-modal="true" aria-label="Prevention Action">
        <div class="rep-modal__head">
          <div>
            <div class="rep-modal__title" id="repRcfaPreventTitle">5) HÀNH ĐỘNG PHÒNG NGỪA (PREVENTION ACTION)</div>
            <div class="rep-modal__sub" id="repRcfaPreventMeta"></div>
          </div>
          <button class="rep-modal__close" type="button" aria-label="Close" data-close="1">×</button>
        </div>

        <div class="rep-modal__body">
          <div class="rep-tablewrap">
            <table class="rep-table rep-table--sm">
              <thead>
                <tr>
                  <th style="width:52px;">#</th>
                  <th style="width:22%;">Nguyên nhân</th>
                  <th>Hành động</th>
                  <th style="width:110px;">Thời gian</th>
                  <th style="width:140px;">Thực hiện</th>
                  <th style="width:18%;">Cách kiểm tra</th>
                </tr>
              </thead>
              <tbody id="repRcfaPreventTbody">
                <tr><td colspan="6" class="muted">Click một RCFA để xem phần 5.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="rep-modal__foot">
          <button class="rep-btn rep-btn--xs" type="button" data-close="1">Đóng</button>
        </div>
      </div>
    </div>
    `;
    document.body.appendChild(wrap);

    const els = {
      modal: document.getElementById('repRcfaPreventModal'),
      title: document.getElementById('repRcfaPreventTitle'),
      meta: document.getElementById('repRcfaPreventMeta'),
      tbody: document.getElementById('repRcfaPreventTbody'),
    };

    function close() {
      els.modal.classList.remove('is-open');
      els.modal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }

    els.modal.querySelectorAll('[data-close="1"]').forEach((x) => x.addEventListener('click', close));
    // chặn click trong panel bị bubble ra ngoài
    els.modal.querySelector('.rep-modal__panel')?.addEventListener('click', (e) => e.stopPropagation());

    _rcfaPreventEls = { ...els, close };
    return _rcfaPreventEls;
  }

  function renderRcfaPreventionActionsToModal(actions) {
    const els = ensureRcfaPreventModal();
    const rows = Array.isArray(actions) ? actions : [];

    if (!rows.length) {
      els.tbody.innerHTML = `<tr><td colspan="6" class="muted">RCFA này không có dữ liệu phần 5 (Action plan).</td></tr>`;
      return;
    }

    els.tbody.innerHTML = rows.map((a, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${escHtml(a?.reason || '')}</td>
        <td>${escHtml(a?.action || '')}</td>
        <td>${escHtml(a?.time || '')}</td>
        <td>${escHtml(a?.doneBy || '')}</td>
        <td>${escHtml(a?.checking || '')}</td>
      </tr>
    `).join('');
  }

  async function openRcfaPreventionFromRow(row) {
    const els = ensureRcfaPreventModal();

    const line = String(row?.line || '').trim();
    const machine = String(row?.machine || '').trim();
    const rcfaName = String(row?.rcfaName || '').trim();
    const hasFile = !!row?.hasFile && !!line && !!rcfaName;

    const machineSeg = machine ? ` • ${machine}` : '';

    // mở modal trước để user thấy loading ngay
    els.title.textContent = '5) HÀNH ĐỘNG PHÒNG NGỪA (PREVENTION ACTION)';
    els.meta.textContent = hasFile
      ? `Line ${line}${machineSeg} • ${escHtml(row?.date || '')} • ${rcfaName}`
      : `Line ${line}${machineSeg} • ${escHtml(row?.date || '')} • (Chưa có file RCFA)`;

    els.tbody.innerHTML = `<tr><td colspan="6" class="muted">Đang tải phần 5...</td></tr>`;
    els.modal.classList.add('is-open');
    els.modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    if (!hasFile) {
      els.tbody.innerHTML = `<tr><td colspan="6" class="muted">RCFA này chưa có file nên không có phần 5.</td></tr>`;
      return;
    }

    try {
      const data = await fetchRcfaReview(line, rcfaName);
      const actions = Array.isArray(data?.actions) ? data.actions : [];
      renderRcfaPreventionActionsToModal(actions);
    } catch (e) {
      els.tbody.innerHTML = `<tr><td colspan="6" class="muted">Đọc RCFA thất bại: ${escHtml(e?.message || e || '')}</td></tr>`;
    }
  }


  async function updateRcfaTrackingStatus(row, status) {
    const body = {
      id: String(row?.id || '').trim(),
      status: String(status || '').trim(),
    };

    if (!body.id) {
      body.date = String(row?.date || '').trim();
      body.line = String(row?.line || '').trim();
      body.machine = String(row?.machine || '').trim();
      body.reason = String(row?.reason || '').trim();
    }

    // Nếu không duyệt thì bắt nhập lý do (backend yêu cầu)
    if (body.status === 'NotApproved') {
      const reasonText = (prompt('Nhập lý do không duyệt:') || '').trim();
      if (!reasonText) throw new Error('Vui lòng nhập lý do không duyệt');
      body.notApprovedReason = reasonText;
    }

    const resp = await fetch('/api/report/rcfa-tracking/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      try { msg = (await resp.json())?.error || msg; } catch { }
      throw new Error(msg);
    }
  }
  // ✅ Admin: delete RCFA (file + tracking + related data)
  async function deleteRcfaFromRow(row) {
    try {
      if (role !== 'admin') {
        toastMsg('Chỉ Admin mới được xóa RCFA', 'bad');
        return;
      }

      const id = String(row?.id || '').trim();
      const date = String(row?.date || '').trim();
      const line = String(row?.line || '').trim();
      const machine = String(row?.machine || '').trim();
      const reason = String(row?.reason || '').trim();

      // Nếu thiếu id thì backend sẽ fallback theo key(date|line|machine|reason),
      // nên tối thiểu phải có đủ 4 field này.
      if (!id && (!date || !line || !machine || !reason)) {
        toastMsg('Thiếu dữ liệu để xóa (cần id hoặc đủ date/line/machine/reason)', 'bad');
        return;
      }

      const msg = [
        '⚠️ XÓA VĨNH VIỄN RCFA này?',
        '',
        `Date: ${date || '(empty)'}`,
        `Line: ${line || '(empty)'}`,
        `Machine: ${machine || '(empty)'}`,
        `Reason: ${reason || '(empty)'}`,
        '',
        'Hành động sẽ:',
        '• Xóa file RCFA (nếu tồn tại)',
        '• Xóa dòng trong RCFA tracking',
        '• Xóa draft/notification liên quan',
        '',
        'OK = Xóa, Cancel = Hủy'
      ].join('\n');

      if (!confirm(msg)) return;

      const payload = { id, date, line, machine, reason };
      if (!payload.id) delete payload.id; // gửi gọn, để backend tự resolve theo key

      const resp = await fetch('/api/report/rcfa-tracking', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      let data = null;
      try { data = await resp.json(); } catch { data = null; }

      // Backend của bạn có thể trả { ok:false, error } hoặc http status != 200
      if (!resp.ok || (data && data.ok === false)) {
        const msgErr = (data && (data.error || data.message)) || `HTTP ${resp.status}`;
        toastMsg(`Xóa thất bại: ${msgErr}`, 'bad');
        return;
      }

      toastMsg('Đã xóa RCFA', 'ok');

      // Refresh lại list để UI khớp tracking sau khi xóa
      if (typeof runRcfaReportSearch === 'function') {
        await runRcfaReportSearch();
      } else {
        // fallback nhẹ: remove local row nếu bạn không có hàm search
        if (Array.isArray(_rcfaReportRows) && row?.id) {
          _rcfaReportRows = _rcfaReportRows.filter(r => String(r?.id || '') !== String(row.id));
          if (typeof renderRcfaReportTable === 'function') renderRcfaReportTable(_rcfaReportRows);
        }
      }
    } catch (e) {
      toastMsg(`Xóa RCFA lỗi: ${e?.message || e}`, 'bad');
    }
  }

  function csvEscape(v) {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportRcfaReportCSV() {
    const rows = Array.isArray(_rcfaReportRows) ? _rcfaReportRows : [];
    if (!rows.length) return toastMsg('Không có dữ liệu để xuất', 'warn');

    const headers = ['date', 'line', 'machine', 'reason', 'stopMinutes', 'frequency', 'solution', 'status', 'createdAt'];
    const lines = [
      headers.join(','),
      ...rows.map(r => headers.map(h => csvEscape(r?.[h] ?? '')).join(','))
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RCFA_Report_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function exportRcfaReportXlsx() {
    const els = ensureRcfaReportModal();

    const rows = Array.isArray(_rcfaReportRows) ? _rcfaReportRows : [];
    if (!rows.length) return toastMsg('Không có dữ liệu để xuất', 'warn');

    let from = String(els.from.value || '').trim();
    let to = String(els.to.value || '').trim();
    if (from && !to) to = from;
    if (!from && to) from = to;
    if (from > to) { const tmp = from; from = to; to = tmp; }

    let supervisorLabel = '';
    if (role === 'admin' && els.supervisor) {
      supervisorLabel = String(els.supervisor.selectedOptions?.[0]?.textContent || '').trim();
    }

    try {
      els.exportBtn.disabled = true;

      const resp = await fetch('/api/report/rcfa-export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows,
          meta: { from, to, supervisorLabel }
        })
      });

      if (!resp.ok) {
        let msg = `HTTP ${resp.status}`;
        try { msg = (await resp.json())?.error || msg; } catch (_) { }
        throw new Error(msg);
      }

      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = `RCFA_Report_${from}-${to}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();

      URL.revokeObjectURL(url);
      toastMsg('Đã xuất Excel', 'ok');
    } catch (e) {
      toastMsg(`Xuất Excel thất bại: ${e.message}`, 'bad');
    } finally {
      els.exportBtn.disabled = false;
    }
  }

  function renderRcfaReportTable(rows) {
    const els = ensureRcfaReportModal();
    _rcfaReportRows = Array.isArray(rows) ? rows : [];

    els.body.innerHTML = '';

    if (!_rcfaReportRows.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="10" class="muted">Không có RCFA trong khoảng đã chọn.</td>`;
      els.body.appendChild(tr);
      updateRcfaDonutChart(_rcfaReportRows);
      return;
    }

    _rcfaReportRows.forEach((r, idx) => {
      const tr = document.createElement('tr');

      const canAction = (role === 'admin');      // admin mới được duyệt
      const hasFile = !!r.hasFile;              // backend đã trả về hasFile

      const st = String(r.status || '').trim().toLowerCase();
      const isSecondTime = (st === 'second time' || st === 'secondtime' || st === 'second_time');
      const isNotApproved = (st === 'notapproved' || st === 'not approved');
      const isPending = (st === 'pending');
      const isEmptyFile = (st === 'empty file' || st === 'emptyfile' || st === 'empty_file');

      // ✅ No file => cho phép tạo RCFA
      const createBtn = !hasFile
        ? `<button class="rep-btn rep-btn--xs primary" data-act="create" data-idx="${idx}" type="button">Tạo RCFA</button>`
        : '';

      // ✅ NEW: tải file khi đã tồn tại
      const downloadBtn = hasFile
        ? `<button class="rep-btn rep-btn--xs" data-act="download" data-idx="${idx}" type="button">Tải về</button>`
        : '';

      const reviewBtn = hasFile
        ? `<button class="rep-btn rep-btn--xs" data-act="review" data-idx="${idx}" type="button">Xem</button>`
        : '';

      // ✅ Supervisor chỉ được sửa khi Not Approved + có file
      const editBtn = (role === 'supervisor' && hasFile && (isNotApproved || isPending || isEmptyFile))
        ? `<button class="rep-btn rep-btn--xs" data-act="edit" data-idx="${idx}" type="button">Sửa</button>`
        : '';

      const actionBtns = (canAction && hasFile)
        ? (
          '<div class="rep-btngrp" role="group" aria-label="Duyệt hoặc không duyệt">' +
          `<button class="rep-btn rep-btn--xs primary" data-act="approve" data-idx="${idx}" type="button">Duyệt</button>` +
          `<button class="rep-btn rep-btn--xs" data-act="reject" data-idx="${idx}" type="button">Không duyệt</button>` +
          '</div>' +
          `<button class="rep-btn rep-btn--xs" data-act="second" data-idx="${idx}" type="button">Lặp lại</button>`
        )
        : '';

      // ✅ NEW: Admin có nút XÓA (xóa tracking + xóa file nếu có/không có + xóa draft liên quan)
      const deleteBtn = (role === 'admin')
        ? `<button class="rep-btn rep-btn--xs danger" data-act="delete" data-idx="${idx}" type="button">Xóa</button>`
        : '';

      const actHtml = (createBtn || reviewBtn || downloadBtn || editBtn || actionBtns || deleteBtn)
        ? `<div class="rep-act rep-act--rcfa">${createBtn}${reviewBtn}${downloadBtn}${editBtn}${actionBtns}${deleteBtn}</div>`
        : `<span class="muted">—</span>`;

      tr.innerHTML = `
      <td>${escHtml(r.date || '')}</td>
      <td><div class="rep-line">L${escHtml(r.line || '')}</div></td>
      <td>${escHtml(r.machine || '')}</td>
      <td>${escHtml(r.reason || '')}</td>
      <td style="text-align:right;">${escHtml(r.stopMinutes || '')}</td>
      <td style="text-align:right;">${escHtml(r.frequency || '')}</td>
      <td>${escHtml(r.solution || '')}</td>
      <td>${statusBadge(hasFile ? (r.status || '') : 'No file')}</td>
      <td>${escHtml(r.createdAt || '')}</td>
      <td>${actHtml}</td>
    `;

      // click row -> mở prevention (trừ khi click vào nút)
      tr.style.cursor = 'pointer';
      tr.addEventListener('click', (e) => {
        if (e.target?.closest?.('button')) return;
        openRcfaPreventionFromRow(r);
      });

      if (isSecondTime) tr.classList.add('is-secondtime');

      els.body.appendChild(tr);
    });

    // delegate actions
    els.body.querySelectorAll('button[data-act]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-act');
        const idx = Number(btn.getAttribute('data-idx') || -1);
        const row = _rcfaReportRows[idx];
        if (!row) return;

        if (act === 'create') return openRcfaCreateFromRow(row);
        if (act === 'review') return openRcfaReviewFromRow(row);
        if (act === 'edit') return openRcfaEditFromRow(row);
        if (act === 'download') return downloadRcfaFromRow(row);
        if (act === 'delete') return deleteRcfaFromRow(row);
        try {
          btn.disabled = true;

          const status =
            (act === 'approve') ? 'Tracking'
              : (act === 'reject') ? 'NotApproved'
                : 'second time';

          await updateRcfaTrackingStatus(row, status);
          _rcfaReportRows[idx].status = status;

          renderRcfaReportTable(_rcfaReportRows);
          toastMsg('Đã cập nhật trạng thái', 'ok');
        } catch (e) {
          toastMsg(`Cập nhật thất bại: ${e.message}`, 'bad');
          btn.disabled = false;
        }
      });
    });

    updateRcfaDonutChart(_rcfaReportRows);
  }

  function downloadRcfaFromRow(row) {
    const line = String(row?.line || '').trim();
    const rcfaName = String(row?.rcfaName || '').trim();
    if (!line || !rcfaName) return toastMsg('RCFA chưa có file để tải', 'warn');

    const url = `/api/report/rcfa-download?line=${encodeURIComponent(line)}&rcfaName=${encodeURIComponent(rcfaName)}`;

    // Trigger download without leaving page
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // REWRITE: openRcfaCreateFromRow (fill thiếu machine/solution từ Daily Explain nếu cần)
  async function openRcfaCreateFromRow(row) {
    const line = String(row?.line ?? '').trim();
    const date = String(row?.date ?? '').trim();

    if (!line || !date) {
      toastMsg('Thiếu Line hoặc Ngày để tạo RCFA', 'bad');
      return;
    }

    // dữ liệu từ tracking row
    let machine = String(row?.machine ?? '').trim();
    let reason = String(row?.reason ?? '').trim();
    let solution = String(row?.solution ?? '').trim();

    // tracking row dùng field "frequency" (bảng RCFA report), còn modal dùng "frequencyTotal"
    let stopMinutes = toNum(row?.stopMinutes);
    let frequencyTotal = toNum(row?.frequencyTotal ?? row?.frequency);

    // Nếu thiếu machine/solution => cố gắng suy ra từ Explain table của daily report
    if (!machine || !solution) {
      try {
        const data = await fetchDailyReportForDate(date); // { report: { items: [...] } }
        const repItems = Array.isArray(data?.report?.items) ? data.report.items : [];

        // tìm đúng line
        const it = repItems.find(x => String(x?.line ?? '').trim() === line);

        // chuẩn hoá explainRows (đề phòng dữ liệu legacy)
        const ers = normalizeExplainRows(it?.explainRows ?? it?.explain ?? []);

        if (ers.length) {
          const wantReason = reason;
          const wantMachine = machine;
          const wantStop = toNum(stopMinutes);
          const wantFreq = toNum(frequencyTotal);

          const score = (er) => {
            let s = 0;
            const erReason = String(er?.reason || '').trim();
            const erMachine = String(er?.machine || '').trim();
            const erStop = toNum(er?.stopMinutes);
            const erFreq = toNum(er?.frequency);

            // match reason mạnh nhất
            if (wantReason && erReason === wantReason) s += 10;
            else if (!wantReason && erReason) s += 1;

            // machine match
            if (wantMachine && erMachine === wantMachine) s += 6;
            else if (!wantMachine && erMachine) s += 2;

            // stop/freq match (nếu có)
            if (wantStop && erStop === wantStop) s += 3;
            if (wantFreq && erFreq === wantFreq) s += 2;

            // có nội dung action/prevent/solution thì ưu tiên nhẹ
            const hasAnyText =
              String(er?.action || '').trim() ||
              String(er?.preventiveSolution || '').trim() ||
              String(er?.solution || '').trim();
            if (hasAnyText) s += 1;

            return s;
          };

          let best = null;
          let bestScore = -1;
          for (const er of ers) {
            const sc = score(er);
            if (sc > bestScore) {
              bestScore = sc;
              best = er;
            }
          }

          if (best) {
            // bổ sung phần thiếu
            if (!reason) reason = String(best?.reason || '').trim();
            if (!machine) machine = String(best?.machine || '').trim();
            if (!solution) solution = combineExplainSolution(best);

            // bổ sung stop/freq nếu tracking row đang rỗng
            if (!stopMinutes) stopMinutes = toNum(best?.stopMinutes);
            if (!frequencyTotal) frequencyTotal = toNum(best?.frequency);
          }
        }
      } catch (e) {
        // Không chặn flow: vẫn cho tạo RCFA, nhưng báo warn để biết autofill fail
        toastMsg(`Không lấy được dữ liệu Explain để autofill RCFA: ${e?.message || e}`, 'warn');
      }
    }

    openRcfaModal({
      mode: 'create',
      line,
      date,
      stopMinutes,
      frequencyTotal,
      machine,
      reason,
      solution,
      trackingId: String(row?.id ?? '').trim(),     // giữ logic cũ
      rcfaName: String(row?.rcfaName ?? '').trim(), // thường rỗng nếu No file
      explainRowId: String(row?.explainRowId || '').trim(),
    });
  }

  async function runRcfaReportSearch() {
    const els = ensureRcfaReportModal();

    let from = String(els.from.value || '').trim();
    let to = String(els.to.value || '').trim();

    if (!from && !to) return toastMsg('Thiếu ngày', 'bad');

    if (from && !to) to = from;
    if (!from && to) from = to;

    if (from > to) { const tmp = from; from = to; to = tmp; }

    els.hint.textContent = `${from} → ${to}`;

    els.find.disabled = true;
    els.exportBtn.disabled = true;

    try {
      const rows = await fetchRcfaTracking(from, to); // includeMissing=1 đã có
      _rcfaReportAllRows = Array.isArray(rows) ? rows : [];

      // ✅ FIX: không gọi filterRowsBySupervisor (không tồn tại)
      // ✅ dùng filter đúng đang có sẵn
      applyRcfaSupervisorFilter(); // hàm này tự render bảng theo dropdown giám sát
    } catch (e) {
      _rcfaReportAllRows = [];
      renderRcfaReportTable([]);
      toastMsg(`Lỗi tải RCFA tracking: ${e.message}`, 'bad');
    } finally {
      els.find.disabled = false;
      els.exportBtn.disabled = false;
    }
  }


  async function fetchDailyReportForDate(dateISO) {
    const date = encodeURIComponent(String(dateISO || '').trim());
    const sid = selectedSupervisorId();
    if (role === 'admin') {
      if (!sid) throw new Error('Chưa chọn giám sát');
      if (sid === '__all__') {
        return await api(`/api/admin/report/daily-all?date=${date}`);
      }
      return await api(`/api/admin/report/daily?date=${date}&supervisorId=${encodeURIComponent(sid)}`);
    }
    return await api(`/api/supervisor/report/daily?date=${date}`);
  }

  function extractActivatedRcfa(report, dateISO) {
    const repItems = Array.isArray(report?.items) ? report.items : [];
    const out = [];
    repItems.forEach((it) => {
      const line = String(it?.line || '').trim();
      const rows = normalizeExplainRows(it?.explainRows ?? it?.explain ?? '');
      rows.forEach((r) => {
        const stop = toNum(r?.stopMinutes);
        const freq = toNum(r?.frequency);
        if (!canEnableRcfa(stop, freq)) return;

        out.push({
          date: String(dateISO || '').trim(),
          line,
          machine: String(r?.machine || '').trim(),
          reason: String(r?.reason || '').trim(),
          stopMinutes: stop,
          frequency: freq,
          solution: String(r?.solution || '').trim(),
        });
      });
    });
    return out;
  }


  // (RCFA report modal legacy code removed: now reads from RCFA_Tracking.xlsx)

  async function init() {
    try {
      elDate.value = todayISO(-1);
      await loadMe();

      await loadSupervisorsIfAdmin();

      // Quyền sửa
      readOnly = (role !== 'supervisor');
      canEditExplain = (role === 'supervisor');
      canSave = (role === 'supervisor');
      if (role === 'admin') {
        // ✅ Mặc định chọn "Tất cả line" nếu có
        const allOpt = Array.from(elSupervisor.options || []).find(o => o.value === '__all__');
        if (allOpt) elSupervisor.value = '__all__';
        else if (elSupervisor.options.length) elSupervisor.value = elSupervisor.options[0].value;
      }

      setReadonlyUI();
      wireEvents();
      renderMeta();
      await loadReport();
    } catch (e) {
      toastMsg(`Không thể khởi tạo: ${e.message}`, 'bad');
      elSave.disabled = true;
      elReload.disabled = true;
    }
  }

  init();
})();


/* ===== Tab switch: Day <-> Week (keep same Report screen) ===== */
(function () {
  const $ = (id) => document.getElementById(id);

  const tabDay = $('tabDay');
  const tabWeek = $('tabWeek');

  const dayView = $('repDayView');
  const weekView = $('repWeekView');

  const dayDateField = $('repDayDateField');
  const weekControls = $('repWeekControls');

  const dayActions = $('repDayActions');
  const weekActions = $('repWeekActions');

  const elDate = $('repDate');
  const toast = $('repToast');

  function toastMsg(msg, type = 'warn') {
    if (!toast) return;
    toast.textContent = msg;
    toast.className = `rep-toast ${type}`;
    toast.style.opacity = '1';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (toast.style.opacity = '0'), 2400);
  }
  window.toastMsg = window.toastMsg || toastMsg;
  async function setTab(which) {
    const isWeek = which === 'week';

    if (dayView) dayView.style.display = isWeek ? 'none' : '';
    if (weekView) weekView.style.display = isWeek ? '' : 'none';

    if (dayDateField) dayDateField.style.display = isWeek ? 'none' : '';
    if (weekControls) weekControls.style.display = isWeek ? 'flex' : 'none';

    if (dayActions) dayActions.style.display = isWeek ? 'none' : '';
    if (weekActions) weekActions.style.display = isWeek ? 'flex' : 'none';

    tabDay?.classList.toggle('is-active', !isWeek);
    tabWeek?.classList.toggle('is-active', isWeek);

    if (!isWeek) return;

    // ✅ IMPORTANT: wait init() to finish (load /api/me, role, admin supervisor list...)
    if (!window.ReportWeekly?.init) {
      toastMsg('Thiếu script report-weekly.js (kiểm tra đường dẫn <script src="/public/REPORT/report-weekly.js">)', 'bad');
      return;
    }

    try {
      await window.ReportWeekly.init();
      const dateISO = elDate?.value;
      if (dateISO) window.ReportWeekly.setWeekFromDateISO?.(dateISO, { refresh: true });
      else window.ReportWeekly.refresh?.();
    } catch (e) {
      toastMsg(e?.message || 'Không thể mở tab Tuần', 'bad');
    }
  }

  function reportDetectBasePath() {
    const p = location.pathname || "";
    if (p.startsWith("/menu/report")) return "/menu/report";
    if (p.startsWith("/report")) return "/report";
    return "/menu/report";
  }

  function reportSlugFromPath() {
    const base = reportDetectBasePath();
    const p = (location.pathname || "").replace(/\/+$/, "");
    const rest = p.startsWith(base) ? p.slice(base.length) : "";
    const parts = rest.split("/").filter(Boolean);
    const slug = parts[0] || "day";
    return (slug === "week" || slug === "day") ? slug : "day";
  }

  async function reportSetTab(slug, { push = true } = {}) {
    const which = (slug === 'week') ? 'week' : 'day';
    await setTab(which);
    if (push) history.pushState({ screen: "report", sub: which }, "", `${reportDetectBasePath()}/${which}`);
  }

  tabDay?.addEventListener('click', () => reportSetTab('day', { push: true }));
  tabWeek?.addEventListener('click', () => reportSetTab('week', { push: true }));

  // initial (support old hash too)
  if (location.hash === '#week') reportSetTab('week', { push: false });
  else reportSetTab(reportSlugFromPath(), { push: false });

  window.addEventListener("popstate", () => reportSetTab(reportSlugFromPath(), { push: false }));

  window.__reportNavigate = (slug, opts = {}) => reportSetTab(slug || 'day', { push: !!opts.push });

})();
/*
  Follow Job UI (Excel-like)
  - Injects a tabbed table (Daily Job / Key Job) into report page
  - Loads/saves data to Follow_Job.xlsx via /report/follow-job endpoints
*/
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);

  const chartJobs = $('.rep-chartjobs');
  if (!chartJobs) return;
  // =========================================================
  // Resizable columns for .rep-table (drag on header edge)
  // Persist widths in localStorage per table
  // =========================================================
  const REP_COLWIDTHS_LS_KEY = 'rep_colwidths_v1';

  function loadColWidthsMap() {
    try {
      const raw = localStorage.getItem(REP_COLWIDTHS_LS_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object') ? obj : {};
    } catch {
      return {};
    }
  }

  function saveColWidthsMap(map) {
    try { localStorage.setItem(REP_COLWIDTHS_LS_KEY, JSON.stringify(map || {})); } catch { }
  }

  function makeTableKey(table, idx) {
    // ổn định theo page + table id (nếu có) + index
    const id = table.id ? `#${table.id}` : '';
    return `${location.pathname}${id}::t${idx}`;
  }

  function ensureColGroup(table, ths) {
    // Dùng <colgroup> để set width chắc chắn và áp cho cả th/td
    let colgroup = table.querySelector('colgroup');
    if (!colgroup) {
      colgroup = document.createElement('colgroup');
      table.insertBefore(colgroup, table.firstChild);
    }

    // đảm bảo đủ số <col>
    while (colgroup.children.length < ths.length) {
      colgroup.appendChild(document.createElement('col'));
    }
    while (colgroup.children.length > ths.length) {
      colgroup.removeChild(colgroup.lastChild);
    }

    return colgroup;
  }

  function initResizableTables(selector = '.rep-table') {
    const tables = Array.from(document.querySelectorAll(selector));
    if (!tables.length) return;

    const map = loadColWidthsMap();

    tables.forEach((table, tIndex) => {
      const thead = table.querySelector('thead');
      if (!thead) return;

      const ths = Array.from(thead.querySelectorAll('th'));
      if (ths.length < 2) return;

      table.classList.add('rep-resizable');

      const key = makeTableKey(table, tIndex);
      const saved = Array.isArray(map[key]) ? map[key] : null;

      // tạo colgroup + lấy width hiện tại làm default
      const colgroup = ensureColGroup(table, ths);
      const cols = Array.from(colgroup.querySelectorAll('col'));

      // Apply saved widths nếu có, không thì lấy width hiện tại của TH (inline style) hoặc computed
      ths.forEach((th, i) => {
        let w = null;

        if (saved && Number.isFinite(saved[i])) {
          w = saved[i];
        } else {
          // ưu tiên inline style width (vd: <th style="width:90px">)
          const inline = (th.style && th.style.width) ? th.style.width.trim() : '';
          if (inline.endsWith('px')) w = parseInt(inline, 10);

          if (!Number.isFinite(w)) {
            const rect = th.getBoundingClientRect();
            w = Math.floor(rect.width);
          }
        }

        // đặt width lên <col>, xoá inline th width để tránh “đá nhau”
        cols[i].style.width = `${Math.max(60, w || 120)}px`;
        if (th.style) th.style.width = '';
      });

      // gắn resizer (bỏ cột cuối để khỏi kéo lệch table)
      ths.forEach((th, i) => {
        if (i === ths.length - 1) return; // last col: no resizer
        if (th.querySelector('.rep-col-resizer')) return;

        const resizer = document.createElement('div');
        resizer.className = 'rep-col-resizer';
        th.appendChild(resizer);

        let startX = 0;
        let startW = 0;
        let raf = 0;

        function persistWidths() {
          const wArr = cols.map(c => {
            const v = parseInt(String(c.style.width || '').replace('px', ''), 10);
            return Number.isFinite(v) ? v : null;
          });
          map[key] = wArr;
          saveColWidthsMap(map);
        }

        function onMove(e) {
          const dx = e.clientX - startX;
          const nextW = Math.max(60, startW + dx);

          // throttle bằng rAF cho mượt
          if (raf) cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => {
            cols[i].style.width = `${nextW}px`;
          });
        }

        function onUp() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          table.classList.remove('rep-resizing');
          persistWidths();
        }

        resizer.addEventListener('mousedown', (e) => {
          e.preventDefault();
          startX = e.clientX;

          const curW = parseInt(String(cols[i].style.width || '').replace('px', ''), 10);
          startW = Number.isFinite(curW) ? curW : Math.floor(th.getBoundingClientRect().width);

          table.classList.add('rep-resizing');
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });
    });
  }

  // Detect đúng role (admin vs supervisor) — KHÔNG dựa vào DOM element tồn tại/hide
  let isAdminPage = false;

  async function _detectIsAdmin() {
    try {
      const r = await fetch('/api/me', { credentials: 'include' });
      if (!r.ok) return false;

      const data = await r.json();
      // API của bạn trả về { user: {...} }
      const role = String(data?.user?.role || data?.role || '').trim();

      return role === 'admin';
    } catch {
      return false;
    }
  }
  // Hide legacy daily/key list UI (keep DOM nodes to avoid breaking old JS)
  const legacyDaily = chartJobs.querySelector('.rep-box--daily');
  const legacyKey = chartJobs.querySelector('.rep-box--key');
  if (legacyDaily) legacyDaily.style.display = 'none';
  if (legacyKey) legacyKey.style.display = 'none';

  // Inject new UI box
  const box = document.createElement('div');
  box.className = 'rep-followjob';
  box.innerHTML = `
    <div class="rep-follow-head">
      <div>
        <div class="rep-listtitle">Follow Job</div>
        <div class="rep-listsub" id="repFollowMeta">—</div>
      </div>

      <div class="rep-follow-tabs" role="tablist" aria-label="Follow Job tabs">
        <button class="rep-ftab is-active" type="button" data-tab="weekly">Morning Report</button>
        <button class="rep-ftab" type="button" data-tab="daily">Daily Job</button>
        <button class="rep-ftab" type="button" data-tab="key">Key Job</button>
      </div>

      <div class="rep-follow-actions">
        <span class="rep-follow-autosave" id="repFollowAutoState">Đã lưu</span>
        <button class="rep-btn" type="button" id="repFollowCharts">Đồ thị</button>
        <button class="rep-btn" type="button" id="repFollowReload">Tải lại</button>
        <button class="rep-btn" type="button" id="repFollowAddRow">+ Thêm dòng</button>
        <button class="rep-btn" type="button" id="repFollowExport">Xuất Excel</button>
      </div>
    </div>

    <div class="rep-follow-filterbar">
      <div class="rep-field">
        <label for="repFollowFrom">Từ ngày</label>
        <input id="repFollowFrom" type="date" />
      </div>

      <div class="rep-field">
        <label for="repFollowTo">Đến ngày</label>
        <input id="repFollowTo" type="date" />
      </div>

      <div class="rep-field">
        <label for="repFollowLine">Line</label>
        <div id="repFollowLine"></div>
      </div>

      <div class="rep-field" id="repFollowPlanTypeField">
        <label for="repFollowPlanType">Loại kế hoạch</label>
        <div id="repFollowPlanType"></div>
      </div>

      <div class="rep-field" id="repFollowAssigneeField">
        <label for="repFollowAssignee">Người thực hiện</label>
        <div id="repFollowAssignee"></div>
      </div>

      <div class="rep-field">
        <label for="repFollowEndResult">End Result</label>
        <div id="repFollowEndResult"></div>
      </div>

      <div class="rep-field">
        <label for="repFollowMachine">Machine</label>
        <div id="repFollowMachine"></div>
      </div>

      <div class="rep-follow-clear">
        <button class="rep-btn" type="button" id="repFollowClear">Clear</button>
      </div>
    </div>

    <div class="rep-tablewrap">
      <table class="rep-table rep-follow-table">
        <thead id="repFollowThead"></thead>
        <tbody id="repFollowTbody"></tbody>
      </table>
    </div>
  `;

  chartJobs.insertBefore(box, chartJobs.firstChild);

  // minimal CSS (keep excel-like table; only layout filter bar)
  const style = document.createElement('style');
  style.textContent = `
    .rep-follow-filterbar{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:10px 0 12px}
    .rep-follow-filterbar .rep-field{min-width:160px}
    .rep-follow-filterbar select,.rep-follow-filterbar input{width:100%}
    .rep-follow-clear{display:flex;align-items:flex-end}
    /* Multi-choice dropdown for assignee (Morning Report) */
/* ===== Multi filter dropdown (used by ALL filters) ===== */
.rep-multisel{position:relative;min-width:180px}
.rep-multisel__btn{
  width:100%;
  text-align:left;
  padding:8px 10px;
  border-radius:10px;
  border:1px solid rgba(148,163,184,.35);
  background:#0b0b2080;
  color:#e5e7eb;
  cursor:pointer;
}
.rep-multisel__btn:disabled{opacity:.6;cursor:not-allowed}

.rep-multisel__pop{
  position:fixed;              /* IMPORTANT: không bị table overflow cắt */
  z-index:999999;
  display:none;

  max-height:280px;
  overflow:auto;
  background:#0b1220;
  border:1px solid rgba(148,163,184,.35);
  border-radius:12px;
  padding:8px;
  box-shadow:0 16px 30px rgba(0,0,0,.35);
}

.rep-multisel__opt{
  display:grid;
  grid-template-columns:18px 1fr; /* checkbox gọn */
  gap:10px;
  align-items:center;
  padding:8px 10px;
  border-radius:10px;
  cursor:pointer;
  user-select:none;
}
.rep-multisel__opt:hover{background:rgba(59,130,246,.14)}
.rep-multisel__opt input[type="checkbox"]{width:16px;height:16px;margin:0;justify-self:start}
.rep-multisel__opt span{
  color:#e5e7eb;font-size:14px;line-height:1.2;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}

/* ===== PlanType colors (option + cell) ===== */
.rep-plan-pill{
  display:inline-block;
  padding:4px 8px;
  border-radius:999px;
  font-weight:700;             /* in đậm */
  color:#0b1220;
  border:1px solid rgba(15,23,42,.18);
  max-width:100%;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
}
  /* ===== Sortable table headers (Follow Job) ===== */
.rep-followjob th.rep-sortable{cursor:pointer;user-select:none}
.rep-followjob th.rep-sortable:hover{background:rgba(59,130,246,.08)}
.rep-followjob .rep-thwrap{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rep-followjob .rep-sortmark{font-size:12px;opacity:.85;white-space:nowrap}
.rep-followjob .rep-sortmark.is-on{font-weight:800;opacity:1}
/* ===== Follow Job Charts Popup ===== */
.rep-followcharts-modal{
  position: fixed;
  inset: 0;
  z-index: 4000;
  display: none;
}
.rep-followcharts-modal.is-open{
  display: block;
}

.rep-followcharts-backdrop{
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(3px);
}

.rep-followcharts-panel{
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: min(1180px, calc(100vw - 32px));
  max-height: min(88vh, 920px);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  color: #0f172a;
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 20px;
  box-shadow: 0 30px 80px rgba(0,0,0,0.22);
}

.rep-followcharts-head{
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px;
  background: rgba(255,255,255,0.92);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid #e2e8f0;
}

.rep-followcharts-title{
  font-size: 18px;
  font-weight: 800;
  line-height: 1.2;
  color: #0f172a;
}
.rep-followcharts-sub{
  margin-top: 4px;
  font-size: 12px;
  color: #64748b;
}

.rep-followcharts-body{
  flex: 1 1 auto;
  overflow: auto;
  padding: 16px;
  background:
    radial-gradient(circle at top right, rgba(59,130,246,.08), transparent 28%),
    radial-gradient(circle at top left, rgba(16,185,129,.06), transparent 24%);
}

.rep-followcharts-breadcrumb{
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
}

.rep-followcharts-crumb{
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #0f172a;
  border-radius: 999px;
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  transition: .18s ease;
}
.rep-followcharts-crumb:hover{
  background: #f8fafc;
  border-color: #94a3b8;
}
.rep-followcharts-crumb.is-active{
  background: #0f172a;
  color: #fff;
  border-color: #0f172a;
}

.rep-followcharts-stage{
  border: 1px solid #e2e8f0;
  background: rgba(255,255,255,0.96);
  border-radius: 18px;
  padding: 16px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
}

.rep-followcharts-stageHead{
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
}
.rep-followcharts-stageTitle{
  font-size: 16px;
  font-weight: 800;
  color: #0f172a;
  line-height: 1.25;
}
.rep-followcharts-stageSub{
  margin-top: 4px;
  font-size: 12px;
  color: #64748b;
}

.rep-followcharts-stageHint{
  flex: 0 0 auto;
  font-size: 12px;
  color: #334155;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 8px 10px;
  max-width: 260px;
}

.rep-followcharts-bigwrap{
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  padding: 12px;
  overflow-x: auto;
  overflow-y: hidden;
}

.rep-followcharts-bigcanvas{
  display: block;
  width: 100%;
  min-width: 900px;
  height: 360px;
}

.rep-followcharts-detailGrid{
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
  margin-top: 14px;
}

.rep-followcharts-detailCard{
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  padding: 12px;
}
.rep-followcharts-detailCard .k{
  font-size: 11px;
  color: #64748b;
  line-height: 1.35;
}
.rep-followcharts-detailCard .v{
  margin-top: 4px;
  font-size: 20px;
  font-weight: 800;
  color: #0f172a;
  line-height: 1.1;
}

.rep-followcharts-empty{
  border: 1px dashed #cbd5e1;
  border-radius: 16px;
  padding: 28px 16px;
  text-align: center;
  color: #64748b;
  background: #f8fafc;
}

.rep-followcharts-emptyNote{
  margin-top: 8px;
  font-size: 12px;
  color: #64748b;
}

.rep-followcharts-toolbar{
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.rep-followcharts-backbtn{
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #0f172a;
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: .18s ease;
}
.rep-followcharts-backbtn:hover{
  background: #f8fafc;
  border-color: #94a3b8;
}

.rep-followcharts-sectionTitle{
  font-size: 13px;
  font-weight: 800;
  color: #0f172a;
  margin: 10px 0 8px;
}
.rep-followcharts-sectionTitle--small{
  font-size: 12px;
  margin-top: 10px;
}

.rep-followcharts-typeList{
  display: grid;
  gap: 12px;
  margin-top: 10px;
}
.rep-followcharts-typeCard{
  border: 1px solid #e2e8f0;
  background: #fff;
  border-radius: 14px;
  padding: 12px;
}
.rep-followcharts-typeHead{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.rep-followcharts-typeName{
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 800;
  color: #0f172a;
}
.rep-followcharts-dot{
  width: 10px;
  height: 10px;
  border-radius: 999px;
  display: inline-block;
  flex: 0 0 auto;
}
.rep-followcharts-typeCount{
  font-size: 12px;
  font-weight: 800;
  color: #334155;
  background: #e2e8f0;
  border-radius: 999px;
  padding: 4px 8px;
}
.rep-followcharts-canvaswrap--small{
  padding: 8px;
}
.rep-followcharts-statusPills{
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 8px;
  margin-top: 10px;
}

.rep-followcharts-legend{
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 10px;
}
.rep-followcharts-pill{
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 8px 10px;
  background: #fff;
}
.rep-followcharts-pill .k{
  font-size: 11px;
  color: #64748b;
}
.rep-followcharts-pill .v{
  font-size: 18px;
  font-weight: 800;
  margin-top: 2px;
}
.rep-followcharts-pill--status .v{
  font-size: 16px;
}

@media (max-width: 900px){
  .rep-followcharts-panel{
    width: calc(100vw - 16px);
    max-height: 92vh;
    border-radius: 16px;
  }

  .rep-followcharts-head{
    padding: 14px 14px;
  }

  .rep-followcharts-body{
    padding: 12px;
  }

  .rep-followcharts-stage{
    padding: 12px;
  }

  .rep-followcharts-stageHead{
    flex-direction: column;
    align-items: stretch;
  }

  .rep-followcharts-stageHint{
    max-width: none;
  }

  .rep-followcharts-bigcanvas{
    min-width: 560px;
    height: 300px;
  }

  .rep-followcharts-detailGrid{
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .rep-followcharts-legend{
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px){
  .rep-followcharts-title{
    font-size: 16px;
  }

  .rep-followcharts-bigcanvas{
    min-width: 480px;
    height: 260px;
  }

  .rep-followcharts-detailGrid{
    grid-template-columns: 1fr;
  }

  .rep-followcharts-crumb{
    padding: 6px 10px;
    font-size: 11px;
  }
}
  .rep-followcharts-jobtablewrap{
  margin-top: 10px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  overflow: auto;
  background: #fff;
}

.rep-followcharts-jobtable{
  width: 100%;
  min-width: 1100px;
  border-collapse: collapse;
  font-size: 13px;
}

.rep-followcharts-jobtable thead th{
  position: sticky;
  top: 0;
  z-index: 1;
  background: #f8fafc;
  color: #334155;
  font-weight: 800;
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid #e2e8f0;
  white-space: nowrap;
}

.rep-followcharts-jobtable tbody td{
  padding: 10px 12px;
  border-bottom: 1px solid #eef2f7;
  vertical-align: top;
}

.rep-followcharts-jobtable tbody tr:hover{
  background: #f8fafc;
}

.rep-followcharts-jobtable td.is-task{
  min-width: 280px;
  white-space: normal;
  word-break: break-word;
}
  `;
  document.head.appendChild(style);

  const metaEl = $('#repFollowMeta', box);
  const tabButtons = Array.from(box.querySelectorAll('.rep-ftab'));
  const theadEl = $('#repFollowThead', box);
  const tbodyEl = $('#repFollowTbody', box);

  const btnReload = $('#repFollowReload', box);
  const btnAdd = $('#repFollowAddRow', box);
  const btnExport = $('#repFollowExport', box);
  const btnCharts = $('#repFollowCharts', box);
  btnExport?.addEventListener('click', async () => {
    try {
      const activeBtn =
        box.querySelector('.rep-ftab.is-active') ||
        box.querySelector('.rep-ftab.active') ||
        tabButtons?.[0];

      const tab = String(
        activeBtn?.dataset?.tab ||
        activeBtn?.getAttribute?.('data-tab') ||
        'daily'
      );

      let supQ = '';
      if (isAdminPage) {
        const sid = (typeof selectedSupervisorId === 'function') ? selectedSupervisorId() : '';
        if (sid) supQ = `&supervisorId=${encodeURIComponent(sid)}`;
      }

      // ✅ weekly: export theo khoảng Từ ngày/Đến ngày
      if (tab === 'weekly') {
        const from = String(elFrom?.value || '').trim();
        const to = String(elTo?.value || '').trim();
        if (!from || !to) return toastMsg('Thiếu Từ ngày / Đến ngày', 'bad');

        const url =
          `/api/report/follow-job/export?tab=weekly` +
          `&from=${encodeURIComponent(from)}` +
          `&to=${encodeURIComponent(to)}` +
          supQ;

        window.open(url, '_blank');
        return;
      }

      // ✅ daily/key: giữ nguyên theo repDate
      const dateISO = String(document.getElementById('repDate')?.value || '').trim();
      if (!dateISO) return toastMsg('Chưa chọn ngày', 'bad');

      const url =
        `/api/report/follow-job/export?tab=${encodeURIComponent(tab)}` +
        `&date=${encodeURIComponent(dateISO)}` +
        supQ;

      window.open(url, '_blank');
    } catch (e) {
      toastMsg(e?.message || 'Export thất bại', 'bad');
    }
  });
  btnCharts?.addEventListener('click', openFollowChartsPopup);

  window.addEventListener('resize', () => {
    const modal = document.getElementById('repFollowChartsModal');
    if (!modal || !modal.classList.contains('is-open')) return;
    renderFollowChartsPopup();
  });

  function _fhEsc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function _fhColorByStatus(st) {
    const s = String(st || '').trim().toLowerCase();
    if (s === 'done') return '#22c55e';
    if (s === 'pending') return '#f59e0b';
    if (s === 'follow') return '#3b82f6';
    if (s === 'cancel') return '#ef4444';
    return '#94a3b8';
  }

  function _fhColorByIndex(i) {
    const palette = [
      '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#a855f7',
      '#06b6d4', '#f97316', '#14b8a6', '#8b5cf6', '#84cc16'
    ];
    return palette[i % palette.length];
  }

  let __repFollowChartState = {
    stats: [],
    from: '',
    to: '',
    level: 'supervisors', // supervisors | tabs | weekly-plan | weekly-plan-status | daily-status | key-status | job-list
    supervisorIndex: -1,
    activeTab: '',
    activePlanType: '',
    activeStatus: '',
    activeJobs: [],
    activeTitle: '',
  };

  function ensureFollowChartsModal() {
    let modal = document.getElementById('repFollowChartsModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'repFollowChartsModal';
    modal.className = 'rep-followcharts-modal';
    modal.innerHTML = `
    <div class="rep-followcharts-backdrop" data-act="close"></div>
    <div class="rep-followcharts-panel" role="dialog" aria-modal="true" aria-label="Đồ thị Follow Job">
      <div class="rep-followcharts-head">
        <div>
          <div class="rep-followcharts-title">Đồ thị Follow Job theo giám sát</div>
          <div class="rep-followcharts-sub" id="repFollowChartsSub">—</div>
        </div>
        <button class="rep-iconbtn" type="button" title="Đóng" data-act="close">✕</button>
      </div>
      <div class="rep-followcharts-body" id="repFollowChartsBody">
        <div class="rep-followcharts-empty">Đang tải dữ liệu...</div>
      </div>
    </div>
  `;

    modal.addEventListener('click', (e) => {
      const act = e.target?.getAttribute?.('data-act');
      if (act === 'close') closeFollowChartsModal();
    });

    document.body.appendChild(modal);
    return modal;
  }

  function closeFollowChartsModal() {
    const modal = document.getElementById('repFollowChartsModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  function openFollowChartsModal() {
    const modal = ensureFollowChartsModal();
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  async function fetchFollowJobStatsForPopup() {
    const repDate = String(document.getElementById('repDate')?.value || '').trim();
    let from = String(state?.filters?.from || elFrom?.value || '').trim();
    let to = String(state?.filters?.to || elTo?.value || '').trim();

    if (!from && repDate) from = repDate;
    if (!to && repDate) to = repDate;
    if (!from && !to) {
      const t = todayISO();
      from = t;
      to = t;
    }
    if (from && !to) to = from;
    if (!from && to) from = to;
    if (from > to) {
      const tmp = from;
      from = to;
      to = tmp;
    }

    const qs = new URLSearchParams();
    qs.set('from', from);
    qs.set('to', to);

    if (isAdminPage) {
      const sid = (typeof selectedSupervisorId === 'function') ? String(selectedSupervisorId() || '').trim() : '';
      if (sid) qs.set('supervisorId', sid);
    }

    const data = await _fetchJson(`/report/follow-job/stats?${qs.toString()}`);
    return {
      from,
      to,
      stats: Array.isArray(data?.stats) ? data.stats : [],
    };
  }

  function drawDrillBarChart(
    canvas,
    items,
    { onClick, labelKey = 'label', valueKey = 'value', colorFn } = {}
  ) {
    if (!canvas) return;

    const vals = Array.isArray(items) ? items : [];
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();

    // Tự nới rộng chart theo số lượng cột
    const itemCount = Math.max(1, vals.length);
    const minChartW = Math.max(900, itemCount * 110);
    const cssW = Math.max(minChartW, Math.round(rect.width || 760));
    const cssH = Math.max(260, Math.round(rect.height || 340));

    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const maxVal = Math.max(1, ...vals.map(x => Number(x?.[valueKey] || 0)));

    // Chừa khoảng cho trục và label xoay chéo
    const left = 48;
    const right = 20;
    const top = 20;
    const bottom = 96;
    const plotW = Math.max(100, cssW - left - right);
    const plotH = Math.max(100, cssH - top - bottom);

    // Grid ngang
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
      const y = top + (plotH * i / 4);

      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(cssW - right, y);
      ctx.stroke();

      const val = Math.round(maxVal - (maxVal * i / 4));
      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(val), left - 8, y);
    }

    // Tăng khoảng cách giữa các cột
    const count = Math.max(1, vals.length);
    const gap = Math.max(18, Math.min(32, plotW * 0.05));

    // Thu nhỏ cột lại để nhìn thoáng hơn
    const rawBarW = (plotW - gap * (count - 1)) / count;
    const barW = Math.min(42, Math.max(18, rawBarW));

    const totalBarsW = barW * count + gap * (count - 1);
    const startX = left + Math.max(0, (plotW - totalBarsW) / 2);

    const hitboxes = [];

    vals.forEach((it, idx) => {
      const x = startX + idx * (barW + gap);
      const val = Number(it?.[valueKey] || 0);
      const h = Math.max(0, (val / maxVal) * (plotH - 10));
      const y = top + plotH - h;
      const color = typeof colorFn === 'function' ? colorFn(it, idx) : _fhColorByIndex(idx);

      // Vẽ cột bo góc
      const r = Math.min(8, barW / 3, Math.max(0, h / 3));

      ctx.fillStyle = color;
      ctx.beginPath();
      if (h <= 0) {
        ctx.rect(x, top + plotH, barW, 0);
      } else {
        ctx.moveTo(x, y + h);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.lineTo(x + barW - r, y);
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + r);
        ctx.lineTo(x + barW, y + h);
        ctx.closePath();
      }
      ctx.fill();

      // Giá trị trên đầu cột
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(val), x + barW / 2, y - 6);

      // Label xoay chéo
      ctx.fillStyle = '#334155';
      ctx.font = '11px sans-serif';

      const label = String(it?.[labelKey] || '');
      const shortLabel = label.length > 18 ? `${label.slice(0, 18)}…` : label;

      ctx.save();
      ctx.translate(x + barW / 2, top + plotH + 16);
      ctx.rotate(-Math.PI / 4);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(shortLabel, 0, 0);
      ctx.restore();

      hitboxes.push({
        x,
        y,
        w: barW,
        h: Math.max(h, 12), // để cột nhỏ vẫn click được
        item: it,
        idx,
      });
    });

    // Xử lý click drill-down
    canvas.onclick = null;
    canvas.style.cursor = onClick ? 'pointer' : 'default';

    if (typeof onClick === 'function') {
      canvas.onclick = (ev) => {
        const rect = canvas.getBoundingClientRect();
        const scaleX = cssW / rect.width;
        const scaleY = cssH / rect.height;

        const px = (ev.clientX - rect.left) * scaleX;
        const py = (ev.clientY - rect.top) * scaleY;

        const hit = hitboxes.find(h =>
          px >= h.x &&
          px <= h.x + h.w &&
          py >= h.y &&
          py <= h.y + h.h
        );

        if (hit) onClick(hit.item, hit.idx);
      };
    }
  }

  function _fhSetState(patch = {}) {
    __repFollowChartState = {
      ...__repFollowChartState,
      ...patch,
    };
  }
  function makeStableRowId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `mr_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
  function _fhGetSup() {
    const s = __repFollowChartState;
    return Array.isArray(s.stats) ? s.stats[s.supervisorIndex] : null;
  }

  function _fhRenderBreadcrumb() {
    const s = __repFollowChartState;
    const sup = _fhGetSup();

    const crumbs = [];
    crumbs.push(`<button type="button" class="rep-followcharts-crumb ${s.level === 'supervisors' ? 'is-active' : ''}" data-fh-nav="supervisors">Tổng giám sát</button>`);

    if (sup) {
      crumbs.push(`<button type="button" class="rep-followcharts-crumb ${s.level === 'tabs' ? 'is-active' : ''}" data-fh-nav="tabs">${_fhEsc(sup.supervisorName)}</button>`);
    }

    if (s.activeTab === 'weekly') {
      crumbs.push(`<button type="button" class="rep-followcharts-crumb ${(s.level === 'weekly-plan' || s.level === 'weekly-plan-status') ? 'is-active' : ''}" data-fh-nav="weekly-plan">Morning Report</button>`);
    }
    if (s.activeTab === 'daily') {
      crumbs.push(`<button type="button" class="rep-followcharts-crumb ${s.level === 'daily-status' ? 'is-active' : ''}" data-fh-nav="daily-status">Daily Job</button>`);
    }
    if (s.activeTab === 'key') {
      crumbs.push(`<button type="button" class="rep-followcharts-crumb ${s.level === 'key-status' ? 'is-active' : ''}" data-fh-nav="key-status">Key Job</button>`);
    }

    if (s.activePlanType) {
      crumbs.push(`<button type="button" class="rep-followcharts-crumb ${s.level === 'weekly-plan-status' ? 'is-active' : ''}" data-fh-nav="weekly-plan-status">${_fhEsc(s.activePlanType)}</button>`);
    }
    if (s.level === 'job-list' && s.activeTitle) {
      crumbs.push(`<button type="button" class="rep-followcharts-crumb is-active" data-fh-nav="job-list">${_fhEsc(s.activeTitle)}</button>`);
    }
    return `<div class="rep-followcharts-breadcrumb">${crumbs.join('')}</div>`;
  }

  function _fhStageWrap(title, sub, hint, innerHtml) {
    return `
    <div class="rep-followcharts-stage">
      <div class="rep-followcharts-stageHead">
        <div>
          <div class="rep-followcharts-stageTitle">${_fhEsc(title || '')}</div>
          <div class="rep-followcharts-stageSub">${_fhEsc(sub || '')}</div>
        </div>
        <div class="rep-followcharts-stageHint">${_fhEsc(hint || 'Click vào cột để xem chi tiết')}</div>
      </div>
      ${innerHtml}
    </div>
  `;
  }
  function _fhRenderJobList(jobs) {
    const arr = Array.isArray(jobs) ? jobs : [];
    if (!arr.length) {
      return `<div class="rep-followcharts-empty">Không có công việc chi tiết.</div>`;
    }

    return `
    <div class="rep-followcharts-jobtablewrap">
      <table class="rep-followcharts-jobtable">
        <thead>
          <tr>
            <th style="width:110px;">Bảng</th>
            <th style="width:120px;">Ngày</th>
            <th style="width:140px;">Line</th>
            <th style="width:160px;">Kế hoạch</th>
            <th style="width:160px;">Loại CV</th>
            <th>Nội dung công việc</th>
            <th style="width:120px;">Trạng thái</th>
            <th style="width:160px;">Người phụ trách</th>
            <th style="width:180px;">Ghi chú</th>
          </tr>
        </thead>
        <tbody>
          ${arr.map(j => `
            <tr>
              <td>${_fhEsc(
      j.tab === 'weekly' ? 'Morning Report' :
        j.tab === 'daily' ? 'Daily Job' : 'Key Job'
    )}</td>
              <td>${_fhEsc(j.date || j.fromDate || '')}</td>
              <td>${_fhEsc(j.lines || j.line || '')}</td>
              <td>${_fhEsc(j.planType || '')}</td>
              <td>${_fhEsc(j.jobType || '')}</td>
              <td class="is-task">${_fhEsc(j.task || '')}</td>
              <td>${_fhEsc(j.status || '')}</td>
              <td>${_fhEsc(j.owner || '')}</td>
              <td>${_fhEsc(j.note || '')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
  }
  function renderFollowChartsPopup() {
    const modal = ensureFollowChartsModal();
    const sub = modal.querySelector('#repFollowChartsSub');
    const body = modal.querySelector('#repFollowChartsBody');
    const s = __repFollowChartState;
    const stats = Array.isArray(s.stats) ? s.stats : [];
    const sup = _fhGetSup();

    if (sub) {
      sub.textContent = `Khoảng dữ liệu: ${s.from || '—'} → ${s.to || '—'} • ${stats.length} giám sát`;
    }

    if (!stats.length) {
      body.innerHTML = `<div class="rep-followcharts-empty">Không có dữ liệu Follow Job trong khoảng đã chọn.</div>`;
      return;
    }

    let html = _fhRenderBreadcrumb();

    if (s.level === 'supervisors') {
      html += _fhStageWrap(
        'Tổng quát theo giám sát',
        'Mỗi cột là tổng số Follow Job của một giám sát',
        'Click vào cột giám sát để xem chi tiết',
        `
        <div class="rep-followcharts-bigwrap">
          <canvas class="rep-followcharts-bigcanvas" id="repFollowDrillCanvas"></canvas>
        </div>
        <div class="rep-followcharts-detailGrid">
          ${stats.map((x) => `
            <div class="rep-followcharts-detailCard">
              <div class="k">${_fhEsc(x.supervisorName)}</div>
              <div class="v">${Number(x.total || 0)}</div>
            </div>
          `).join('')}
        </div>
      `
      );
    }

    if (s.level === 'tabs' && sup) {
      html += _fhStageWrap(
        `Chi tiết của ${sup.supervisorName}`,
        'Phân bổ theo từng bảng dữ liệu',
        'Click vào Morning / Daily / Key để xem sâu hơn',
        `
        <div class="rep-followcharts-bigwrap">
          <canvas class="rep-followcharts-bigcanvas" id="repFollowDrillCanvas"></canvas>
        </div>
        <div class="rep-followcharts-detailGrid">
          <div class="rep-followcharts-detailCard"><div class="k">Morning Report</div><div class="v">${Number(sup.weekly || 0)}</div></div>
          <div class="rep-followcharts-detailCard"><div class="k">Daily Job</div><div class="v">${Number(sup.daily || 0)}</div></div>
          <div class="rep-followcharts-detailCard"><div class="k">Key Job</div><div class="v">${Number(sup.key || 0)}</div></div>
          <div class="rep-followcharts-detailCard"><div class="k">Tổng</div><div class="v">${Number(sup.total || 0)}</div></div>
        </div>
      `
      );
    }

    if (s.level === 'weekly-plan' && sup) {
      html += _fhStageWrap(
        `Morning Report của ${sup.supervisorName}`,
        'Chi tiết theo loại kế hoạch / loại công việc',
        'Click vào cột để xem trạng thái của loại đó',
        `
        <div class="rep-followcharts-bigwrap">
          <canvas class="rep-followcharts-bigcanvas" id="repFollowDrillCanvas"></canvas>
        </div>
        <div class="rep-followcharts-detailGrid">
          ${(sup.details?.weekly?.byPlanType || []).map((x) => `
            <div class="rep-followcharts-detailCard">
              <div class="k">${_fhEsc(x.name)}</div>
              <div class="v">${Number(x.count || 0)}</div>
            </div>
          `).join('') || '<div class="rep-followcharts-emptyNote">Không có dữ liệu Morning Report chi tiết.</div>'}
        </div>
      `
      );
    }

    if (s.level === 'weekly-plan-status' && sup) {
      const found = (sup.details?.weekly?.byPlanType || []).find(x => String(x.name || '') === String(s.activePlanType || ''));
      html += _fhStageWrap(
        `${s.activePlanType || 'Loại kế hoạch'} → Trạng thái`,
        `Morning Report của ${sup.supervisorName}`,
        'Đây là tầng chi tiết cuối',
        `
        <div class="rep-followcharts-bigwrap">
          <canvas class="rep-followcharts-bigcanvas" id="repFollowDrillCanvas"></canvas>
        </div>
        <div class="rep-followcharts-detailGrid">
          ${(found?.statuses || []).map((x) => `
            <div class="rep-followcharts-detailCard">
              <div class="k">${_fhEsc(x.status)}</div>
              <div class="v">${Number(x.count || 0)}</div>
            </div>
          `).join('') || '<div class="rep-followcharts-emptyNote">Không có dữ liệu trạng thái.</div>'}
        </div>
      `
      );
    }

    if (s.level === 'daily-status' && sup) {
      html += _fhStageWrap(
        `Daily Job của ${sup.supervisorName}`,
        'Chi tiết theo trạng thái',
        'Đây là tầng chi tiết của Daily Job',
        `
        <div class="rep-followcharts-bigwrap">
          <canvas class="rep-followcharts-bigcanvas" id="repFollowDrillCanvas"></canvas>
        </div>
        <div class="rep-followcharts-detailGrid">
          ${(sup.details?.daily?.byStatus || []).map((x) => `
            <div class="rep-followcharts-detailCard">
              <div class="k">${_fhEsc(x.status)}</div>
              <div class="v">${Number(x.count || 0)}</div>
            </div>
          `).join('') || '<div class="rep-followcharts-emptyNote">Không có dữ liệu trạng thái.</div>'}
        </div>
      `
      );
    }

    if (s.level === 'key-status' && sup) {
      html += _fhStageWrap(
        `Key Job của ${sup.supervisorName}`,
        'Chi tiết theo trạng thái',
        'Đây là tầng chi tiết của Key Job',
        `
        <div class="rep-followcharts-bigwrap">
          <canvas class="rep-followcharts-bigcanvas" id="repFollowDrillCanvas"></canvas>
        </div>
        <div class="rep-followcharts-detailGrid">
          ${(sup.details?.key?.byStatus || []).map((x) => `
            <div class="rep-followcharts-detailCard">
              <div class="k">${_fhEsc(x.status)}</div>
              <div class="v">${Number(x.count || 0)}</div>
            </div>
          `).join('') || '<div class="rep-followcharts-emptyNote">Không có dữ liệu trạng thái.</div>'}
        </div>
      `
      );
    }
    if (s.level === 'job-list' && sup) {
      html += _fhStageWrap(
        s.activeTitle || `Chi tiết công việc`,
        `Giám sát: ${sup.supervisorName}`,
        'Đây là danh sách công việc thực tế ở node cuối',
        _fhRenderJobList(s.activeJobs || [])
      );
    }
    body.innerHTML = html;

    body.querySelectorAll('[data-fh-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nav = String(btn.getAttribute('data-fh-nav') || '').trim();
        if (nav === 'supervisors') _fhSetState({ level: 'supervisors', supervisorIndex: -1, activeTab: '', activePlanType: '', activeStatus: '', activeJobs: [], activeTitle: '' });
        if (nav === 'tabs') _fhSetState({ level: 'tabs', activeTab: '', activePlanType: '', activeStatus: '', activeJobs: [], activeTitle: '' });
        if (nav === 'weekly-plan') _fhSetState({ level: 'weekly-plan', activeTab: 'weekly', activePlanType: '', activeStatus: '', activeJobs: [], activeTitle: '' });
        if (nav === 'daily-status') _fhSetState({ level: 'daily-status', activeTab: 'daily', activePlanType: '', activeStatus: '', activeJobs: [], activeTitle: '' });
        if (nav === 'key-status') _fhSetState({ level: 'key-status', activeTab: 'key', activePlanType: '', activeStatus: '', activeJobs: [], activeTitle: '' });
        if (nav === 'weekly-plan-status') _fhSetState({ level: 'weekly-plan-status', activeTab: 'weekly', activeJobs: [], activeTitle: '' });
        if (nav === 'job-list') _fhSetState({ level: 'job-list' });
        renderFollowChartsPopup();
      });
    });

    const canvas = body.querySelector('#repFollowDrillCanvas');
    if (!canvas) return;

    if (s.level === 'supervisors') {
      drawDrillBarChart(
        canvas,
        stats.map(x => ({
          label: x.supervisorName,
          value: Number(x.total || 0),
        })),
        {
          onClick: (_, idx) => {
            _fhSetState({
              level: 'tabs',
              supervisorIndex: idx,
              activeTab: '',
              activePlanType: '',
            });
            renderFollowChartsPopup();
          },
          colorFn: (_, idx) => _fhColorByIndex(idx),
        }
      );
      return;
    }

    if (s.level === 'tabs' && sup) {
      drawDrillBarChart(
        canvas,
        [
          { key: 'weekly', label: 'Morning', value: Number(sup.weekly || 0) },
          { key: 'daily', label: 'Daily', value: Number(sup.daily || 0) },
          { key: 'key', label: 'Key', value: Number(sup.key || 0) },
        ],
        {
          onClick: (item) => {
            if (item.key === 'weekly') _fhSetState({ level: 'weekly-plan', activeTab: 'weekly', activePlanType: '' });
            if (item.key === 'daily') _fhSetState({ level: 'daily-status', activeTab: 'daily', activePlanType: '' });
            if (item.key === 'key') _fhSetState({ level: 'key-status', activeTab: 'key', activePlanType: '' });
            renderFollowChartsPopup();
          },
          colorFn: (it) => {
            if (it.key === 'weekly') return '#3b82f6';
            if (it.key === 'daily') return '#22c55e';
            return '#f59e0b';
          },
        }
      );
      return;
    }

    if (s.level === 'weekly-plan' && sup) {
      const arr = Array.isArray(sup.details?.weekly?.byPlanType) ? sup.details.weekly.byPlanType : [];
      drawDrillBarChart(
        canvas,
        arr.map(x => ({
          label: x.name,
          value: Number(x.count || 0),
          raw: x,
        })),
        {
          onClick: (item) => {
            _fhSetState({
              level: 'weekly-plan-status',
              activeTab: 'weekly',
              activePlanType: String(item.raw?.name || ''),
            });
            renderFollowChartsPopup();
          },
          colorFn: (_, idx) => _fhColorByIndex(idx),
        }
      );
      return;
    }

    if (s.level === 'weekly-plan-status' && sup) {
      const found = (sup.details?.weekly?.byPlanType || []).find(x => String(x.name || '') === String(s.activePlanType || ''));
      drawDrillBarChart(
        canvas,
        (found?.statuses || []).map(x => ({
          label: x.status,
          value: Number(x.count || 0),
          raw: x,
        })),
        {
          onClick: (item) => {
            _fhSetState({
              level: 'job-list',
              activeStatus: String(item.raw?.status || ''),
              activeJobs: Array.isArray(item.raw?.jobs) ? item.raw.jobs : [],
              activeTitle: `Morning Report / ${s.activePlanType} / ${item.raw?.status || ''}`,
            });
            renderFollowChartsPopup();
          },
          colorFn: (it) => _fhColorByStatus(it.label),
        }
      );
      return;
    }

    if (s.level === 'daily-status' && sup) {
      drawDrillBarChart(
        canvas,
        (sup.details?.daily?.byStatus || []).map(x => ({
          label: x.status,
          value: Number(x.count || 0),
          raw: x,
        })),
        {
          onClick: (item) => {
            _fhSetState({
              level: 'job-list',
              activeStatus: String(item.raw?.status || ''),
              activeJobs: Array.isArray(item.raw?.jobs) ? item.raw.jobs : [],
              activeTitle: `Daily Job / ${item.raw?.status || ''}`,
            });
            renderFollowChartsPopup();
          },
          colorFn: (it) => _fhColorByStatus(it.label),
        }
      );
      return;
    }

    if (s.level === 'key-status' && sup) {
      drawDrillBarChart(
        canvas,
        (sup.details?.key?.byStatus || []).map(x => ({
          label: x.status,
          value: Number(x.count || 0),
          raw: x,
        })),
        {
          onClick: (item) => {
            _fhSetState({
              level: 'job-list',
              activeStatus: String(item.raw?.status || ''),
              activeJobs: Array.isArray(item.raw?.jobs) ? item.raw.jobs : [],
              activeTitle: `Key Job / ${item.raw?.status || ''}`,
            });
            renderFollowChartsPopup();
          },
          colorFn: (it) => _fhColorByStatus(it.label),
        }
      );
      return;
    }
  }

  async function openFollowChartsPopup() {
    try {
      openFollowChartsModal();

      const modal = ensureFollowChartsModal();
      const body = modal.querySelector('#repFollowChartsBody');
      if (body) {
        body.innerHTML = `<div class="rep-followcharts-empty">Đang tải dữ liệu đồ thị...</div>`;
      }

      const data = await fetchFollowJobStatsForPopup();

      _fhSetState({
        stats: data.stats || [],
        from: data.from || '',
        to: data.to || '',
        level: 'supervisors',
        supervisorIndex: -1,
        activeTab: '',
        activePlanType: '',
      });

      renderFollowChartsPopup();
    } catch (e) {
      const modal = ensureFollowChartsModal();
      const body = modal.querySelector('#repFollowChartsBody');
      if (body) {
        body.innerHTML = `<div class="rep-followcharts-empty">Lỗi tải đồ thị: ${_fhEsc(e?.message || e || 'Unknown error')}</div>`;
      }
    }
  }

  const btnSave = $('#repFollowSave', box);

  const elFrom = $('#repFollowFrom', box);
  const elTo = $('#repFollowTo', box);

  const elLine = $('#repFollowLine', box);
  const elPlanType = $('#repFollowPlanType', box);
  const elAssignee = $('#repFollowAssignee', box);
  const elEndResult = $('#repFollowEndResult', box);
  const elMachine = $('#repFollowMachine', box);

  const elPlanTypeField = $('#repFollowPlanTypeField', box);
  const elAssigneeField = $('#repFollowAssigneeField', box);

  const elClear = $('#repFollowClear', box);

  // ===== multi filters (ALL multiple choice) =====
  const fLine = createMultiFilter(elLine, { placeholder: '-- Chọn line --' });

  const fPlanType = createMultiFilter(elPlanType, {
    placeholder: '-- Chọn loại kế hoạch --',
    optionStyle: (v) => ({ fontWeight: '700', color: _planColor(v) }) // ✅ bold + color
  });

  const fAssignee = createMultiFilter(elAssignee, {
    placeholder: '-- Chọn người thực hiện --'
  });

  const fEndResult = createMultiFilter(elEndResult, {
    placeholder: '-- Chọn end result --'
  });

  const fMachine = createMultiFilter(elMachine, {
    placeholder: '-- Chọn machine --'
  });

  const state = {
    apiPrefix: null,
    tab: 'weekly',

    columnsByTab: { weekly: null, daily: null, key: null },

    // ALL rows loaded from xlsx
    allRowsByTab: { weekly: [], daily: [], key: [] },

    // displayed rows after FE filters
    rowsByTab: { weekly: [], daily: [], key: [] },

    selectedIndexByTab: { weekly: null, daily: null, key: null },
    dirtyByTab: { weekly: false, daily: false, key: false },
    changedRowIdsByTab: { weekly: new Set(), daily: new Set(), key: new Set() },
    deletedRowIdsByTab: { weekly: new Set(), daily: new Set(), key: new Set() },
    dropdownsByTab: { weekly: {}, daily: {}, key: {} },

    supervisorId: '',
    filters: { from: '', to: '', line: '', planType: '', assignee: '', endResult: '', machine: '' },
    // ===== SORT (multi-column) =====
    // Default: newest -> oldest, then End Result: done -> follow -> pending -> cancel
    sortByTab: {
      weekly: [
        { key: 'toDate', dir: 'desc' },
        { key: 'endResult', dir: 'asc' },
      ],
      daily: [
        { key: 'date', dir: 'desc' },
        { key: 'endResult', dir: 'asc' },
      ],
      key: [
        { key: 'date', dir: 'desc' },
        { key: 'endResult', dir: 'asc' },
      ],
    },
    sortUserTouchedByTab: { weekly: false, daily: false, key: false },
  };

  function _ensureFollowRowId(row) {
    if (!row || typeof row !== 'object') return '';
    const cur = String(row.id || '').trim();
    if (cur) return cur;
    row.id = makeStableRowId();
    return String(row.id || '').trim();
  }

  function _clearDirtyTrackingForTab(tab) {
    if (!tab) return;
    state.dirtyByTab[tab] = false;

    const changedBag = state.changedRowIdsByTab?.[tab];
    if (changedBag && typeof changedBag.clear === 'function') changedBag.clear();

    const deletedBag = state.deletedRowIdsByTab?.[tab];
    if (deletedBag && typeof deletedBag.clear === 'function') deletedBag.clear();
  }

  function _rowLooksPersisted(row) {
    return !!String(row?.createdAt || row?.updatedAt || '').trim();
  }

  function _markFollowRowDirty(tab, row) {
    const t = String(tab || state.tab || '').trim();
    if (!t) return;

    state.dirtyByTab[t] = true;

    if (row && typeof row === 'object') {
      const rowId = _ensureFollowRowId(row);
      if (rowId) {
        if (!(state.changedRowIdsByTab?.[t] instanceof Set)) {
          state.changedRowIdsByTab[t] = new Set();
        }
        state.changedRowIdsByTab[t].add(rowId);

        const deletedBag = state.deletedRowIdsByTab?.[t];
        if (deletedBag && typeof deletedBag.delete === 'function') {
          deletedBag.delete(rowId);
        }
      }
    }
  }

  function _markFollowRowDeleted(tab, row) {
    const t = String(tab || state.tab || '').trim();
    if (!t) return;

    state.dirtyByTab[t] = true;

    if (!row || typeof row !== 'object') return;

    const rowId = _ensureFollowRowId(row);
    if (!rowId) return;

    const changedBag = state.changedRowIdsByTab?.[t];
    if (changedBag && typeof changedBag.delete === 'function') {
      changedBag.delete(rowId);
    }

    if (_rowLooksPersisted(row)) {
      if (!(state.deletedRowIdsByTab?.[t] instanceof Set)) {
        state.deletedRowIdsByTab[t] = new Set();
      }
      state.deletedRowIdsByTab[t].add(rowId);
    }
  }

  // ===== HARD-CODED DROPDOWNS (Follow Job) =====
  const USE_HARDCODED_FOLLOW_DROPDOWNS = true;

  const HARDCODED_FOLLOW_DROPDOWNS = {
    default: { area: [], kv1: [], kv2: [], machine: [], endResult: [] },
    supervisors: {
      '200011': { area: [], kv1: [], kv2: ["L15", "L16", "L25", "L29"], machine: [], endResult: [] },
      '200026': { area: [], kv1: [], kv2: ["L3", "L7"], machine: [], endResult: [] },
      '200253': { area: [], kv1: [], kv2: ["L11", "L23", "L8", "L9"], machine: [], endResult: [] },
      '200190': { area: [], kv1: [], kv2: ["L1", "L2", "L12"], machine: [], endResult: [] },
    },
  };


  // ===== Morning Report: Plan Type -> Job Type dependent dropdowns =====
  // ✅ Bạn hardcode tại đây
  const MORNING_PLAN_TO_JOBTYPE = {
    'KẾ HOẠCH CÔNG VIỆC': ['PDM', 'CM', 'BM', 'FI', 'PJW', 'PM'],
    'CÔNG VIỆC CẢI TIẾN': ['PDM', 'CM', 'BM', 'FI', 'PJW', 'PM'],
    'CÔNG VIỆC ĐÁNH GIÁ RỦI RO': ['PDM', 'CM', 'BM', 'FI', 'PJW', 'PM'],
    'CÔNG VIỆC QUAN TRỌNG': ['PDM', 'CM', 'BM', 'FI', 'PJW', 'PM'],
    'HỆ THỐNG CMMS-HỒ SƠ': ['PDM', 'CM', 'BM', 'FI', 'PJW', 'PM'],
    'CON NGƯỜI': ['KẾT QUẢ', 'CỐT LÕI', 'TIỀM NĂNG', 'CĂN BẢN'],
    'VẬT TƯ': ['PDM', 'CM', 'BM', 'FI', 'PJW', 'PM']
  };

  const MORNING_PLAN_TYPES = ['KẾ HOẠCH CÔNG VIỆC', 'CÔNG VIỆC CẢI TIẾN', 'CÔNG VIỆC ĐÁNH GIÁ RỦI RO', 'CÔNG VIỆC QUAN TRỌNG', 'HỆ THỐNG CMMS-HỒ SƠ', 'CON NGƯỜI', 'VẬT TƯ']; // ví dụ: ['PM','BD']
  const MORNING_PLAN_COLORS = {
    'KẾ HOẠCH CÔNG VIỆC': '#22C55E',
    'CÔNG VIỆC CẢI TIẾN': '#3B82F6',
    'CÔNG VIỆC ĐÁNH GIÁ RỦI RO': '#F59E0B',
    'CÔNG VIỆC QUAN TRỌNG': '#EF4444',
    'HỆ THỐNG CMMS-HỒ SƠ': '#A855F7',
    'CON NGƯỜI': '#06B6D4',
    'VẬT TƯ': '#F97316',
  };

  function _planColor(plan) {
    const k = String(plan || '').trim();
    return MORNING_PLAN_COLORS[k] || '#94a3b8';
  }

  function _applyPlanTypeStyle(tdOrEl, plan) {
    const c = _planColor(plan);
    if (!tdOrEl) return;
    tdOrEl.style.background = `linear-gradient(0deg, rgba(255,255,255,0.00), rgba(255,255,255,0.00)), ${c}22`;
    tdOrEl.style.borderColor = 'rgba(148,163,184,.35)';
  }
  function _morningPlanTypes() {
    const hard = Array.isArray(MORNING_PLAN_TYPES) ? MORNING_PLAN_TYPES.map(x => String(x).trim()).filter(Boolean) : [];
    if (hard.length) return hard;
    return Object.keys(MORNING_PLAN_TO_JOBTYPE || {}).map(x => String(x).trim()).filter(Boolean);
  }
  function _parseMultiCSV(s) {
    return String(s || '')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
  }
  function _joinMultiCSV(arr) {
    return (Array.isArray(arr) ? arr : [])
      .map(x => String(x).trim())
      .filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(', ');
  }

  /**
   * Multi-select dropdown (portaled pop to body)
   * - rootEl is a DIV placeholder in filter bar
   */
  function createMultiFilter(rootEl, { placeholder = '-- Chọn --', getLabel, optionStyle } = {}) {
    rootEl.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'rep-multisel';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rep-multisel__btn';
    btn.textContent = placeholder;

    const pop = document.createElement('div');
    pop.className = 'rep-multisel__pop';

    // toolbar: select all / unselect all
    const toolbar = document.createElement('div');
    toolbar.className = 'rep-multisel__toolbar';

    const btnAll = document.createElement('button');
    btnAll.type = 'button';
    btnAll.className = 'rep-multisel__mini';
    btnAll.textContent = 'Select all';

    const btnNone = document.createElement('button');
    btnNone.type = 'button';
    btnNone.className = 'rep-multisel__mini';
    btnNone.textContent = 'Unselect all';

    toolbar.appendChild(btnAll);
    toolbar.appendChild(btnNone);
    pop.appendChild(toolbar);

    const selected = new Set();
    let options = [];

    const refreshBtn = () => {
      const arr = Array.from(selected);
      btn.textContent = arr.length ? arr.join(', ') : placeholder;
    };

    const positionPop = () => {
      const r = btn.getBoundingClientRect();
      pop.style.left = `${Math.max(8, r.left)}px`;
      pop.style.top = `${Math.min(window.innerHeight - 8, r.bottom + 6)}px`;
      const w = Math.max(260, r.width);
      pop.style.width = `${Math.min(420, w)}px`;
    };

    const close = (e) => {
      if (!wrap.contains(e.target) && !pop.contains(e.target)) {
        pop.style.display = 'none';
        document.removeEventListener('mousedown', close);
        window.removeEventListener('scroll', positionPop, true);
        window.removeEventListener('resize', positionPop);
      }
    };

    btn.addEventListener('click', () => {
      const willOpen = (pop.style.display === 'none' || pop.style.display === '');
      if (willOpen) {
        if (!document.body.contains(pop)) document.body.appendChild(pop);
        positionPop();
        pop.style.display = 'block';
        window.addEventListener('scroll', positionPop, true);
        window.addEventListener('resize', positionPop);
        setTimeout(() => document.addEventListener('mousedown', close), 0);
      } else {
        pop.style.display = 'none';
        document.removeEventListener('mousedown', close);
        window.removeEventListener('scroll', positionPop, true);
        window.removeEventListener('resize', positionPop);
      }
    });

    const rebuild = () => {
      // giữ toolbar ở đầu
      pop.innerHTML = '';
      pop.appendChild(toolbar);

      options.forEach((opt) => {
        const v = String(opt);

        const label = document.createElement('label');
        label.className = 'rep-multisel__opt';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selected.has(v);

        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(v);
          else selected.delete(v);
          refreshBtn();
          api.onChange && api.onChange(_joinMultiCSV(Array.from(selected)));
        });

        const sp = document.createElement('span');
        sp.textContent = (getLabel ? getLabel(v) : v);

        if (optionStyle) {
          const st = optionStyle(v) || null;
          if (st) {
            if (st.fontWeight) sp.style.fontWeight = st.fontWeight;
            if (st.color) sp.style.color = st.color;
          }
        }

        label.appendChild(cb);
        label.appendChild(sp);
        pop.appendChild(label);
      });
    };
    btnAll.addEventListener('click', (e) => {
      e.preventDefault();
      options.forEach((v) => selected.add(String(v)));
      refreshBtn();
      rebuild();
      api.onChange && api.onChange(_joinMultiCSV(Array.from(selected)));
    });

    btnNone.addEventListener('click', (e) => {
      e.preventDefault();
      selected.clear();
      refreshBtn();
      rebuild();
      api.onChange && api.onChange('');
    });
    const api = {
      onChange: null,
      setOptions(list) {
        options = (Array.isArray(list) ? list : []).map(x => String(x)).filter(Boolean);
        rebuild();
      },
      setValue(csv) {
        selected.clear();
        _parseMultiCSV(csv).forEach(v => selected.add(v));
        refreshBtn();
        // ensure checkboxes reflect current value
        rebuild();
      },
      getValue() {
        return _joinMultiCSV(Array.from(selected));
      },
      clear() {
        selected.clear();
        refreshBtn();
        rebuild();
      },
      mount() {
        wrap.appendChild(btn);
        rootEl.appendChild(wrap);
      }
    };

    api.mount();
    return api;
  }
  function _jobTypesForPlan(planType) {
    const k = String(planType || '').trim();
    const arr = (MORNING_PLAN_TO_JOBTYPE && Array.isArray(MORNING_PLAN_TO_JOBTYPE[k])) ? MORNING_PLAN_TO_JOBTYPE[k] : [];
    return (arr || []).map(x => String(x).trim()).filter(Boolean);
  }

  function todayISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + Number(offsetDays || 0));

    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  function _parseMulti(s) {
    return String(s || '')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
  }

  function _joinMulti(arr) {
    return (Array.isArray(arr) ? arr : [])
      .map(x => String(x || '').trim())
      .filter(Boolean)
      .join(', ');
  }

  function _multiSelectCell({ value, options, onChange, disabled }) {
    const wrap = document.createElement('div');
    wrap.className = 'rep-multisel';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rep-input rep-multisel__btn';
    btn.disabled = !!disabled;

    // popup is portaled to body to avoid table overflow clipping
    const pop = document.createElement('div');
    pop.className = 'rep-multisel__pop';
    pop.style.display = 'none';
    pop.style.position = 'fixed';
    pop.style.zIndex = '999999';

    const toolbar = document.createElement('div');
    toolbar.className = 'rep-multisel__toolbar';

    const btnAll = document.createElement('button');
    btnAll.type = 'button';
    btnAll.className = 'rep-multisel__mini';
    btnAll.textContent = 'Select all';
    btnAll.disabled = !!disabled;

    const btnNone = document.createElement('button');
    btnNone.type = 'button';
    btnNone.className = 'rep-multisel__mini';
    btnNone.textContent = 'Unselect all';
    btnNone.disabled = !!disabled;

    toolbar.appendChild(btnAll);
    toolbar.appendChild(btnNone);
    pop.appendChild(toolbar);

    const selected = new Set(_parseMulti(value));

    const refreshLabel = () => {
      const arr = Array.from(selected);
      btn.textContent = arr.length ? arr.join(', ') : '-- Chọn người thực hiện --';
    };
    refreshLabel();

    const positionPop = () => {
      const r = btn.getBoundingClientRect();
      // align left with the button; open downward
      pop.style.left = `${Math.max(8, r.left)}px`;
      pop.style.top = `${Math.min(window.innerHeight - 8, r.bottom + 6)}px`;

      // keep popup width reasonable: at least button width, but cap
      const w = Math.max(220, r.width);
      pop.style.width = `${Math.min(320, w)}px`;
    };

    const close = (e) => {
      // close when click outside BOTH button+wrap and popup
      if (!wrap.contains(e.target) && !pop.contains(e.target)) {
        pop.style.display = 'none';
        document.removeEventListener('mousedown', close);
        window.removeEventListener('scroll', positionPop, true);
        window.removeEventListener('resize', positionPop);
      }
    };
    btnAll.addEventListener('click', (e) => {
      e.preventDefault();
      if (disabled) return;
      (Array.isArray(options) ? options : []).forEach((v) => selected.add(String(v)));
      refreshLabel();
      // nếu bạn có hàm rebuild checkbox list thì gọi lại, còn không thì ok
      onChange && onChange(_joinMulti(Array.from(selected)));
    });

    btnNone.addEventListener('click', (e) => {
      e.preventDefault();
      if (disabled) return;
      selected.clear();
      refreshLabel();
      onChange && onChange('');
    });
    btn.addEventListener('click', () => {
      if (btn.disabled) return;

      const willOpen = (pop.style.display === 'none');
      if (willOpen) {
        if (!document.body.contains(pop)) document.body.appendChild(pop);
        positionPop();
        pop.style.display = 'block';

        // re-position on scroll/resize
        window.addEventListener('scroll', positionPop, true);
        window.addEventListener('resize', positionPop);

        // click outside to close
        setTimeout(() => document.addEventListener('mousedown', close), 0);
      } else {
        pop.style.display = 'none';
        document.removeEventListener('mousedown', close);
        window.removeEventListener('scroll', positionPop, true);
        window.removeEventListener('resize', positionPop);
      }
    });

    // build options
    pop.innerHTML = '';
    pop.appendChild(toolbar); // ✅ giữ toolbar ở đầu

    (Array.isArray(options) ? options : []).forEach((name) => {
      const v = String(name);

      const label = document.createElement('label');
      label.className = 'rep-multisel__opt';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selected.has(v);
      cb.disabled = !!disabled;

      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(v);
        else selected.delete(v);

        refreshLabel();
        onChange && onChange(_joinMulti(Array.from(selected)));
      });

      const sp = document.createElement('span');
      sp.textContent = v;

      label.appendChild(cb);
      label.appendChild(sp);
      pop.appendChild(label);
    });
    wrap.appendChild(btn);
    return wrap;
  }
  // ===== DEFAULT DATE RANGE (Follow Job): from = today-1, to = today =====
  (function initFollowJobDefaultDates() {
    const from = todayISO(-1);
    const to = todayISO(0);

    elFrom.value = from;
    elTo.value = to;

    state.filters.from = from;
    state.filters.to = to;
  })();

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
      return;
    }
    console.log(`[${type}]`, msg);
  }

  async function _fetchJson(path, opts = {}) {
    const prefixes = state.apiPrefix ? [state.apiPrefix] : ['/api', ''];
    let lastErr = null;

    for (const p of prefixes) {
      const url = `${p}${path}`;
      try {
        const res = await fetch(url, {
          headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
          credentials: 'same-origin',
          ...opts,
        });

        if (res.status === 404) {
          lastErr = new Error(`404 ${url}`);
          continue;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(data?.error || `HTTP ${res.status}`);
          err.status = res.status;
          err.data = data;
          throw err;
        }

        state.apiPrefix = p;
        return data;
      } catch (e) {
        lastErr = e;
      }
    }

    throw lastErr || new Error('Fetch failed');
  }
  const FOLLOW_LOCK_AFTER_MS = 2 * 60 * 60 * 1000; // 2 giờ

  function _isMetaField(key) {
    return ['id', 'createdAt', 'updatedAt'].includes(String(key || '').trim());
  }

  function _parseFollowRowTimeMs(v) {
    if (v instanceof Date) {
      const ms = v.getTime();
      return Number.isFinite(ms) ? ms : NaN;
    }

    const s = String(v || '').trim();
    if (!s) return NaN;

    // format chuẩn backend: YYYY-MM-DD HH:mm:ss
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(s)) {
      const t = Date.parse(s.replace(' ', 'T'));
      return Number.isNaN(t) ? NaN : t;
    }

    // fallback cho dữ liệu cũ bẩn
    const t = Date.parse(s);
    return Number.isNaN(t) ? NaN : t;
  }

  function _isFollowRowLocked(row) {
    const ms = _parseFollowRowTimeMs(row?.createdAt || row?.__createdAt);
    if (!Number.isFinite(ms)) return false;
    return (Date.now() - ms) >= FOLLOW_LOCK_AFTER_MS;
  }

  function _canEditFollowCell(tab, row, key) {
    const k = String(key || '').trim();

    if (_isMetaField(k)) return false;

    // chỉ khóa Morning Report
    if (tab !== 'weekly') return true;

    // chưa quá 2 giờ => sửa bình thường
    if (!_isFollowRowLocked(row)) return true;

    // quá 2 giờ => chỉ sửa End Result
    return ['endResult', 'progressUpdate', 'assignee', 'note'].includes(k);
  }

  function _isLongField(key) {
    return ['difficult', 'action', 'description', 'note', 'endResult', 'review', 'status', 'progress', 'progressUpdate'].includes(key);
  }

  function _isSelectField(key) {
    return ['area', 'lines', 'machine', 'endResult', 'planType', 'jobType'].includes(key);
  }

  function _isDateField(col) {
    const k = String(col?.key || '').toLowerCase();
    const h = String(col?.header || '').toLowerCase();

    return (
      k === 'deadline' || k === 'due' || k === 'duedate' || k === 'due_date' ||
      h.includes('deadline') || h.includes('due')
    );
  }

  function _toISODate(v) {
    const s = String(v ?? '').trim();
    if (!s) return '';

    // YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

    // dd/mm/yyyy hoặc dd-mm-yyyy
    if (/^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(s)) {
      const [dd, mm, yyyy] = s.includes('/') ? s.split('/') : s.split('-');
      return `${yyyy}-${mm}-${dd}`;
    }

    // fallback parse Date (nếu được)
    const t = Date.parse(s);
    if (!Number.isNaN(t)) {
      const d = new Date(t);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }

    return '';
  }

  function _emptyRow(columns) {
    const o = {};
    for (const c of columns) o[c.key] = '';

    const f = state.filters || {};

    // normalize range (đề phòng user chọn ngược)
    let from = String(f.from || '').trim();
    let to = String(f.to || '').trim();
    if (from && to && from > to) { const tmp = from; from = to; to = tmp; }

    // helper: lấy 1 item (vì machine/endResult/planType là single-value trong row)
    const pick1 = (csv) => {
      const arr = _parseMultiCSV(csv);
      return arr && arr.length ? String(arr[0] || '').trim() : '';
    };

    // ===== Date fields: set sao cho CHẮC CHẮN pass date filter đang bật =====
    // Daily/Key: dùng "to" (hoặc "from") làm ngày của row mới để nó nằm trong range filter
    if ('date' in o) {
      o.date = to || from || todayISO(0);
    }

    // Weekly: nếu chỉ chọn 1 đầu range thì set cả 2 = đầu đó (tránh rớt filter)
    if ('fromDate' in o || 'toDate' in o) {
      const a = from || to || todayISO(0);
      const b = to || from || a;
      if ('fromDate' in o) o.fromDate = a;
      if ('toDate' in o) o.toDate = b;
    }

    // ===== Prefill theo filter =====

    // Line: row.lines là CSV -> giữ nguyên CSV để pass multi-filter
    const lineCsv = String(f.line || '').trim();
    if (lineCsv) {
      if ('lines' in o) o.lines = lineCsv;
      else if ('line' in o) o.line = pick1(lineCsv) || lineCsv; // fallback nếu sheet cũ dùng 'line'
    }

    // End Result: single -> lấy item đầu
    const er = pick1(f.endResult);
    if (er) {
      if ('endResult' in o) o.endResult = er;
      else if ('end_result' in o) o.end_result = er; // fallback
    }

    // Machine: single -> lấy item đầu
    const mc = pick1(f.machine);
    if (mc) {
      if ('machine' in o) o.machine = mc;
    }

    // Weekly-only filters (nhưng set cũng không hại nếu column tồn tại)
    const pt = pick1(f.planType);
    if (pt && ('planType' in o)) o.planType = pt;

    // Assignee: row.assignee là CSV -> giữ nguyên CSV để pass multi-filter
    const asgCsv = String(f.assignee || '').trim();
    if (asgCsv && ('assignee' in o)) o.assignee = asgCsv;

    return o;
  }

  function _optionsForField(tab, key) {
    const d = state.dropdownsByTab?.[tab] || {};
    const apiList = Array.isArray(d?.[key]) ? d[key] : [];

    if (USE_HARDCODED_FOLLOW_DROPDOWNS) {
      const sid = String(state.supervisorId || '').trim();
      const supCfg = sid && HARDCODED_FOLLOW_DROPDOWNS?.supervisors?.[sid]
        ? HARDCODED_FOLLOW_DROPDOWNS.supervisors[sid]
        : null;

      const hardList = supCfg && Array.isArray(supCfg?.[key])
        ? supCfg[key]
        : (Array.isArray(HARDCODED_FOLLOW_DROPDOWNS?.default?.[key])
          ? HARDCODED_FOLLOW_DROPDOWNS.default[key]
          : []);

      if (Array.isArray(hardList) && hardList.length) return hardList;
    }

    return apiList;
  }

  function _lineNum(v) {
    const s = String(v || '').trim();
    const m = s.match(/(\d+)/);
    return m ? parseInt(m[1], 10) : Number.POSITIVE_INFINITY;
  }

  function _uniq(arr) {
    const out = [];
    const set = new Set();
    for (const x of arr) {
      const t = String(x || '').trim();
      if (!t) continue;
      if (set.has(t)) continue;
      set.add(t);
      out.push(t);
    }
    return out;
  }

  function _fillSelect(el, list, keepValue) {
    const cur = String(keepValue ?? el.value ?? '').trim();

    el.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = '';
    el.appendChild(opt0);

    const opts = _uniq(list);

    // keep current value even if not in list
    if (cur && !opts.includes(cur)) {
      const o = document.createElement('option');
      o.value = cur;
      o.textContent = `${cur} (custom)`;
      el.appendChild(o);
    }

    for (const x of opts) {
      const o = document.createElement('option');
      o.value = x;
      o.textContent = x;
      el.appendChild(o);
    }

    el.value = cur;
  }

  function _uniq(arr) {
    return (arr || [])
      .map(x => String(x || '').trim())
      .filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i);
  }

  function _updateFilterOptions() {
    const tab = state.tab;
    const all = Array.isArray(state.allRowsByTab[tab]) ? state.allRowsByTab[tab] : [];
    const dd = state.dropdownsByTab[tab] || {};

    const lineList = _uniq([
      ...(Array.isArray(dd.lines) ? dd.lines : []),
      ...(_optionsForField(tab, 'kv2') || []), // legacy mapping (nếu có)
      ...all.map(r => r?.lines),
    ]).sort((a, b) => _lineNum(a) - _lineNum(b));

    const endList = _uniq([
      ...(Array.isArray(dd.endResult) ? dd.endResult : []),
      ...all.map(r => r?.endResult),
    ]).sort();

    const machineList = _uniq([
      ...(Array.isArray(dd.machine) ? dd.machine : []),
      ...all.map(r => r?.machine),
    ]).sort();

    // apply lists
    fLine.setOptions(lineList);
    fEndResult.setOptions(endList);
    fMachine.setOptions(machineList);

    // weekly-only filters
    const isWeekly = (tab === 'weekly');
    if (elPlanTypeField) elPlanTypeField.style.display = isWeekly ? '' : 'none';
    if (elAssigneeField) elAssigneeField.style.display = isWeekly ? '' : 'none';

    if (isWeekly) {
      const planList = _uniq([
        ...(_morningPlanTypes ? _morningPlanTypes() : []),
        ...all.map(r => r?.planType),
      ]).sort();

      const assigneeList = _uniq([
        ...(Array.isArray(dd.assignee) ? dd.assignee : []),
        ...all.flatMap(r => _parseMultiCSV(r?.assignee)),
      ]).sort();

      fPlanType.setOptions(planList);
      fAssignee.setOptions(assigneeList);
    } else {
      fPlanType.clear();
      fAssignee.clear();
      state.filters.planType = '';
      state.filters.assignee = '';
    }

    // restore current values to UI
    fLine.setValue(state.filters.line);
    fPlanType.setValue(state.filters.planType);
    fAssignee.setValue(state.filters.assignee);
    fEndResult.setValue(state.filters.endResult);
    fMachine.setValue(state.filters.machine);
  }
  function _isPendingOrFollow(v) {
    const s = String(v ?? '').trim().toLowerCase();
    return s === 'pending' || s === 'follow';
  }
  // ====================== SORT helpers (Follow Job) ======================
  function _statusRank(v) {
    const s = String(v ?? '').trim().toLowerCase();
    // user yêu cầu: done -> follow -> pending -> cancel
    if (s === 'done' || s === 'hoàn thành' || s === 'hoan thanh' || s === 'xong') return 0;
    if (s === 'follow' || s === 'theo dõi' || s === 'theo doi') return 1;
    if (s === 'pending' || s === 'chờ' || s === 'cho') return 2;
    if (s === 'cancel' || s === 'canceled' || s === 'cancelled' || s === 'hủy' || s === 'huy') return 3;
    return 99;
  }

  function _isDateColumn(k, header) {
    const key = String(k || '').toLowerCase();
    const h = String(header || '').toLowerCase();
    if (key === 'deadline' || key === 'due' || key === 'duedate' || key === 'due_date') return true;
    if (key === 'date' || key === 'ngay' || key === 'repdate' || key === 'reportdate') return true;
    if (key === 'fromdate' || key === 'todate') return true;
    if (h.includes('date') || h.includes('ngày') || h.includes('ngay')) return true;
    if (h.includes('deadline') || h.includes('due')) return true;
    if (h.includes('từ') || h.includes('den') || h.includes('đến')) return true;
    return false;
  }

  function _toISODateSort(v) {
    const s = String(v ?? '').trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;                // YYYY-MM-DD
    if (/^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(s)) {                // dd/mm/yyyy or dd-mm-yyyy
      const [dd, mm, yyyy] = s.includes('/') ? s.split('/') : s.split('-');
      return `${yyyy}-${mm}-${dd}`;
    }
    const t = Date.parse(s);
    if (!Number.isNaN(t)) {
      const d = new Date(t);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
    return '';
  }

  function _guessDateKeyFromColumns(tab) {
    const cols = Array.isArray(state.columnsByTab?.[tab]) ? state.columnsByTab[tab] : [];
    const keys = cols.map(c => String(c?.key || '').trim()).filter(Boolean);
    const set = new Set(keys);

    if (tab === 'weekly') {
      const preferTo = ['toDate', 'to_date', 'endDate', 'end_date', 'to', 'dateTo'];
      for (const p of preferTo) if (set.has(p)) return p;
      const preferFrom = ['fromDate', 'from_date', 'startDate', 'start_date', 'from', 'dateFrom'];
      for (const p of preferFrom) if (set.has(p)) return p;
    }

    const prefer = ['date', 'repDate', 'reportDate', 'ngay', 'deadline', 'due', 'dueDate', 'due_date'];
    for (const p of prefer) if (set.has(p)) return p;

    const hit = cols.find(c => _isDateColumn(c?.key, c?.header));
    return hit ? String(hit.key) : 'date';
  }

  function _ensureSortForTab(tab) {
    if (!state.sortByTab) state.sortByTab = {};
    if (!state.sortUserTouchedByTab) state.sortUserTouchedByTab = {};

    const cols = Array.isArray(state.columnsByTab?.[tab]) ? state.columnsByTab[tab] : [];
    const keySet = new Set(
      cols.map(c => String(c?.key || '').trim()).filter(Boolean)
    );

    const endResultKey =
      keySet.has('endResult') ? 'endResult' :
        keySet.has('end_result') ? 'end_result' :
          keySet.has('endresult') ? 'endresult' : '';

    // Morning Report: luôn mặc định sort theo End Result khi render / reload
    if (tab === 'weekly' && endResultKey) {
      state.sortByTab[tab] = [{ key: endResultKey, dir: 'asc' }];
      return;
    }

    let spec = Array.isArray(state.sortByTab?.[tab]) ? state.sortByTab[tab].slice() : [];

    if (!spec.length && endResultKey) {
      spec = [{ key: endResultKey, dir: 'asc' }];
    }

    state.sortByTab[tab] = spec;
  }

  function _sortMarkForKey(tab, key) {
    const spec = Array.isArray(state.sortByTab?.[tab]) ? state.sortByTab[tab] : [];
    const idx = spec.findIndex(s => String(s?.key) === String(key));
    if (idx < 0) return '';
    const dir = String(spec[idx]?.dir || 'asc').toLowerCase() === 'desc' ? '↓' : '↑';
    return `${dir}${idx + 1}`; // ví dụ: ↓1 (ưu tiên 1, desc)
  }

  function _cmp(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

  function _cmpByKey(tab, aRow, bRow, key, dir, colByKey) {
    const mult = String(dir || 'asc').toLowerCase() === 'desc' ? -1 : 1;
    const k = String(key || '').trim();

    // End Result: custom rank
    if (k === 'endResult' || k === 'end_result' || k === 'endresult') {
      const av = aRow?.endResult ?? aRow?.end_result ?? aRow?.endresult ?? '';
      const bv = bRow?.endResult ?? bRow?.end_result ?? bRow?.endresult ?? '';
      const ar = _statusRank(av);
      const br = _statusRank(bv);
      if (ar !== br) return (ar - br) * mult;
      return String(av).localeCompare(String(bv), undefined, { sensitivity: 'base', numeric: true }) * mult;
    }

    const col = colByKey.get(k);
    const header = col ? col.header : '';

    // Date-like fields
    if (_isDateColumn(k, header)) {
      const aIso = _toISODateSort(aRow?.[k]);
      const bIso = _toISODateSort(bRow?.[k]);
      return _cmp(aIso, bIso) * mult;
    }

    // Line-like fields
    const lk = k.toLowerCase();
    if (lk.includes('line')) {
      const an = _lineNum(aRow?.[k]);
      const bn = _lineNum(bRow?.[k]);
      return _cmp(an, bn) * mult;
    }

    const av = aRow?.[k];
    const bv = bRow?.[k];

    if (typeof av === 'number' && typeof bv === 'number') return _cmp(av, bv) * mult;

    return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { sensitivity: 'base', numeric: true }) * mult;
  }

  function _sortRowsForTab(tab, rows) {
    const cols = Array.isArray(state.columnsByTab?.[tab]) ? state.columnsByTab[tab] : [];
    const colByKey = new Map(cols.map(c => [String(c?.key || '').trim(), c]));
    const spec = Array.isArray(state.sortByTab?.[tab]) ? state.sortByTab[tab] : [];
    if (!spec.length) return rows;

    const packed = rows.map((r, idx) => ({ r, idx })); // stable
    packed.sort((A, B) => {
      const aNew = Number(A.r?.__createdAt || 0);
      const bNew = Number(B.r?.__createdAt || 0);
      if (aNew || bNew) {
        if (aNew !== bNew) return bNew - aNew; // desc
      }
      for (const s of spec) {
        const key = String(s?.key || '').trim();
        if (!key) continue;
        const c = _cmpByKey(tab, A.r, B.r, key, s?.dir, colByKey);
        if (c) return c;
      }
      return A.idx - B.idx;
    });
    return packed.map(x => x.r);
  }
  // ======================================================================
  function _applyFiltersToTab(tab) {
    const f = state.filters || {};
    const from = String(f.from || '').trim();
    const to = String(f.to || '').trim();

    const lineSel = _parseMultiCSV(f.line);
    const planSel = _parseMultiCSV(f.planType);
    const asgSel = _parseMultiCSV(f.assignee);
    const erSel = _parseMultiCSV(f.endResult);
    const mcSel = _parseMultiCSV(f.machine);

    const all = state.allRowsByTab[tab] || [];

    const filtered = all.filter((r) => {
      const ln = String(r?.lines || '').trim();
      const er = String(r?.endResult || '').trim();
      const mc = String(r?.machine || '').trim();
      const pt = String(r?.planType || '').trim();
      const asgArr = _parseMultiCSV(r?.assignee); // row assignee is CSV too
      const lnArr = _parseMultiCSV(r?.lines);

      // sticky Pending/Follow: nếu user chưa chọn endResult filter,
      // thì Pending/Follow được "ưu tiên" (không bị lọc bởi date)
      const erl = er.toLowerCase();
      const isSticky = (!erSel || erSel.length === 0) && (erl === 'pending' || erl === 'follow');

      // ===== date filter =====
      let passDate = true;

      if (tab === 'weekly') {
        // overlap [rowFrom,rowTo] with [from,to]
        let rowFrom = String(r?.fromDate || '').trim();
        let rowTo = String(r?.toDate || '').trim();

        // fallback nếu sheet cũ có dùng date
        if (!rowFrom && !rowTo) {
          const d = String(r?.date || '').trim();
          rowFrom = d;
          rowTo = d;
        }

        if (rowFrom && rowTo && rowFrom > rowTo) {
          const tmp = rowFrom; rowFrom = rowTo; rowTo = tmp;
        }

        const okFrom = !from || (rowTo && rowTo >= from);
        const okTo = !to || (rowFrom && rowFrom <= to);
        passDate = okFrom && okTo;
      } else {
        const d = String(r?.date || '').trim(); // YYYY-MM-DD
        const passFrom = !from || (d && d >= from);
        const passTo = !to || (d && d <= to);
        passDate = passFrom && passTo;
      }

      if (!isSticky && !passDate) return false;

      // ===== MULTI filters =====
      if (lineSel && lineSel.length && !lnArr.some(x => lineSel.includes(x))) return false;

      if (erSel && erSel.length && !erSel.includes(er)) return false;

      if (mcSel && mcSel.length && !mcSel.includes(mc)) return false;

      if (tab === 'weekly') {
        if (planSel && planSel.length && !planSel.includes(pt)) return false;

        // assignee: match ANY selected assignee
        if (asgSel && asgSel.length) {
          const hit = asgArr.some((x) => asgSel.includes(x));
          if (!hit) return false;
        }
      }

      return true;
    });

    // ✅ SORT: newest -> oldest, then done -> follow -> pending -> cancel (default)
    state.rowsByTab[tab] = _sortRowsForTab(tab, filtered);
    state.selectedIndexByTab[tab] = null;
  }

  function _applyFiltersAll() {
    _applyFiltersToTab('weekly');
    _applyFiltersToTab('daily');
    _applyFiltersToTab('key');
  }

  function _updateMeta() {
    const tab = state.tab;
    const shown = (state.rowsByTab[tab] || []).length;
    const total = (state.allRowsByTab[tab] || []).length;

    const dirty = state.dirtyByTab[tab] ? ' • (chưa lưu)' : '';
    const f = state.filters;
    const ftxt = [
      f.from ? `from:${f.from}` : '',
      f.to ? `to:${f.to}` : '',
      f.line ? `line:${f.line}` : '',
      f.endResult ? `end:${f.endResult}` : '',
      f.machine ? `mc:${f.machine}` : '',
    ].filter(Boolean).join(' • ');

    const tabLabel = (tab === 'weekly') ? 'Weekly Job' : (tab === 'daily' ? 'Daily Job' : 'Key Job');
    metaEl.textContent =
      `Tab: ${tabLabel} • Hiển thị: ${shown}/${total} dòng` +
      (ftxt ? ` • Filter: ${ftxt}` : '') +
      dirty;

  }

  function _setSelected(index) {
    state.selectedIndexByTab[state.tab] = index;

    Array.from(tbodyEl.querySelectorAll('tr')).forEach((tr) => {
      const i = Number(tr.getAttribute('data-i'));
      if (i === index) tr.classList.add('is-selected');
      else tr.classList.remove('is-selected');
    });
  }
  function _ensureFollowEndResultStyle() {
    const ID = 'repFollowEndResultStyle';
    if (document.getElementById(ID)) return;

    const st = document.createElement('style');
    st.id = ID;
    st.textContent = `
    .rep-followjob .rep-er { font-weight: 700; border-radius: 10px; padding: 2px 8px; display: inline-block; }
    .rep-followjob .rep-er-select { font-weight: 700; border-radius: 10px; padding: 4px 8px; border: 1px solid rgba(0,0,0,.08); }

    .rep-followjob .er-done    { background: rgba(16,185,129,.14); color: #065f46; }
    .rep-followjob .er-pending { background: rgba(245,158,11,.18); color: #92400e; }
    .rep-followjob .er-follow  { background: rgba(59,130,246,.18); color: #1e3a8a; }
    .rep-followjob .er-cancel  { background: rgba(239,68,68,.14); color: #7f1d1d; }
  `;
    document.head.appendChild(st);
  }

  function _endResultClass(v) {
    const s = String(v ?? '').trim().toLowerCase();
    if (s === 'done') return 'er-done';
    if (s === 'pending') return 'er-pending';
    if (s === 'follow') return 'er-follow';
    if (s === 'cancel' || s === 'canceled' || s === 'cancelled') return 'er-cancel';
    return '';
  }

  function _applyEndResultStyle(el, v) {
    if (!el) return;
    el.classList.remove('er-done', 'er-pending', 'er-follow', 'er-cancel');
    const c = _endResultClass(v);
    if (c) el.classList.add(c);
  }
  function _applyEndResultClass(el, v) {
    if (!el) return;
    el.classList.remove('er-done', 'er-pending', 'er-follow', 'er-cancel');
    const s = String(v || '').trim().toLowerCase();
    if (s === 'done') el.classList.add('er-done');
    else if (s === 'pending') el.classList.add('er-pending');
    else if (s === 'follow') el.classList.add('er-follow');
    else if (s === 'cancel') el.classList.add('er-cancel');
  }

  function render() {
    const columns = state.columnsByTab[state.tab];
    if (!columns) return;

    const visibleColumns = (Array.isArray(columns) ? columns : []).filter(c => !_isMetaField(c?.key));
    const rows = state.rowsByTab[state.tab] || [];

    theadEl.innerHTML = `
  <tr>
    ${visibleColumns.map(c => {
      const k = String(c.key);
      const mark = _sortMarkForKey(state.tab, k);
      const cls = mark ? 'rep-sortmark is-on' : 'rep-sortmark';
      const tip = 'Click: sắp xếp • Shift+Click: cộng dồn • Ctrl+Click: bỏ cột khỏi sort';
      return `
        <th class="col-${k} rep-sortable" data-skey="${k}" title="${tip}">
          <div class="rep-thwrap">
            <span>${c.header}</span>
            <span class="${cls}">${mark}</span>
          </div>
        </th>
      `;
    }).join('')}
    ${isAdminPage ? `<th style="width:64px; text-align:center;">Xóa</th>` : ``}
  </tr>
`;
    tbodyEl.innerHTML = '';

    rows.forEach((row, i) => {
      const tr = document.createElement('tr');
      tr.className = 'rep-follow-tr';
      tr.setAttribute('data-i', String(i));
      tr.addEventListener('click', () => _setSelected(i));

      // ✅ TÔ MÀU CẢ HÀNG theo End Result
      const erVal = row?.endResult ?? row?.end_result ?? row?.endresult ?? '';
      _applyEndResultStyle(tr, erVal);
      for (const col of visibleColumns) {
        const td = document.createElement('td');
        td.className = 'rep-follow-cell';
        td.classList.add(`col-${col.key}`);

        const val = row?.[col.key] ?? '';
        const cellEditable = _canEditFollowCell(state.tab, row, col.key);
        const cellLocked = !cellEditable;

        if (col.key === 'endResult') {
          td.classList.add('rep-er');
          _applyEndResultStyle(td, val);
        }

        const onChange = (v) => {
          const editedTab = state.tab;
          row[col.key] = v;
          _markFollowRowDirty(editedTab, row);
          _updateMeta();
          _updateFilterOptions();
          scheduleAutoSave(editedTab);
        };

        const isDateField = (k, header) => {
          const key = String(k || '').toLowerCase();
          const h = String(header || '').toLowerCase();

          if (key === 'deadline' || key === 'due' || key === 'duedate' || key === 'due_date') return true;
          if (key === 'date' || key === 'ngay' || key === 'repdate' || key === 'reportdate') return true;

          if (h.includes('date') || h.includes('ngày') || h.includes('ngay')) return true;
          if (h.includes('deadline') || h.includes('due')) return true;

          return false;
        };

        const toISODate = (v) => {
          const s = String(v ?? '').trim();
          if (!s) return '';
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
          if (/^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(s)) {
            const [dd, mm, yyyy] = s.includes('/') ? s.split('/') : s.split('-');
            return `${yyyy}-${mm}-${dd}`;
          }
          const t = Date.parse(s);
          if (!Number.isNaN(t)) {
            const d = new Date(t);
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            return `${yyyy}-${mm}-${dd}`;
          }
          return '';
        };

        // ===== Morning Report: assignee multi-select =====
        if (state.tab === 'weekly' && String(col.key) === 'assignee') {
          const opts = _optionsForField(state.tab, 'assignee');
          td.appendChild(_multiSelectCell({
            value: val,
            options: opts,
            disabled: cellLocked,
            onChange: (v) => {
              if (!cellEditable) return;
              onChange(v);
            },
          }));

        } else if (_isSelectField(col.key)) {
          const sel = document.createElement('select');
          if (col.key === 'endResult') sel.classList.add('rep-er-select');
          let opts = _optionsForField(state.tab, col.key);

          if (state.tab === 'weekly' && col.key === 'planType') {
            opts = _morningPlanTypes();
          }
          if (state.tab === 'weekly' && col.key === 'jobType') {
            const plan = String((row && row.planType) || '').trim();
            opts = _jobTypesForPlan(plan);
          }

          const opt0 = document.createElement('option');
          opt0.value = '';
          opt0.textContent = '';
          sel.appendChild(opt0);

          const cur = String(val ?? '').trim();
          if (cur && !opts.includes(cur)) {
            const o = document.createElement('option');
            o.value = cur;
            o.textContent = `${cur} (custom)`;
            sel.appendChild(o);
          }

          opts.forEach((x) => {
            const o = document.createElement('option');
            o.value = String(x);
            o.textContent = String(x);
            sel.appendChild(o);
          });

          sel.value = cur;
          sel.disabled = cellLocked;

          if (state.tab === 'weekly' && String(col.key) === 'planType') {
            Array.from(sel.options).forEach((o) => {
              const txt = String(o.value || '').trim();
              if (!txt) return;
              o.style.fontWeight = '700';
              o.style.color = _planColor(txt);
            });

            _applyPlanTypeStyle(td, cur);
            _applyPlanTypeStyle(sel, cur);
          }

          if (String(col.key) === 'endResult') {
            _applyEndResultClass(sel, cur);
            _applyEndResultStyle(td, cur);
            _applyEndResultStyle(tr, cur);
          }

          sel.addEventListener('change', (e) => {
            if (!cellEditable) return;

            const v = e.target.value;
            onChange(v);

            if (state.tab === 'weekly' && String(col.key) === 'planType') {
              _applyPlanTypeStyle(td, v);
              _applyPlanTypeStyle(sel, v);
            }

            if (state.tab === 'weekly' && String(col.key) === 'planType') {
              const allowed = _jobTypesForPlan(v);
              const curJob = String((row && row.jobType) || '').trim();
              if (curJob && !allowed.includes(curJob)) {
                row.jobType = '';
                _markFollowRowDirty(state.tab, row);
              }
              render();
            }

            if (String(col.key) === 'endResult') {
              _applyEndResultClass(sel, v);
              _applyEndResultStyle(td, v);
              _applyEndResultStyle(tr, v);
            }
          });

          td.appendChild(sel);

        } else if (isDateField(col.key, col.header)) {
          const inp = document.createElement('input');
          inp.type = 'date';
          inp.value = toISODate(val);
          inp.disabled = cellLocked;
          inp.addEventListener('change', (e) => {
            if (!cellEditable) return;
            onChange(e.target.value);
          });
          td.appendChild(inp);

        } else if (_isLongField(col.key)) {
          const ta = document.createElement('textarea');
          ta.value = String(val);
          ta.disabled = cellLocked;
          if (cellLocked) ta.classList.add('is-locked');
          ta.addEventListener('input', (e) => {
            if (!cellEditable) return;
            onChange(e.target.value);
          });
          td.appendChild(ta);

        } else {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.value = String(val);
          inp.disabled = cellLocked;
          if (cellLocked) inp.classList.add('is-locked');
          inp.addEventListener('input', (e) => {
            if (!cellEditable) return;
            onChange(e.target.value);
          });
          td.appendChild(inp);
        }

        if (cellLocked) {
          td.classList.add('is-locked');
          td.title = 'Công việc này đã quá 2 giờ, chỉ còn được sửa End Result';
        }

        tr.appendChild(td);
      }
      // ✅ Admin-only: nút xoá dòng (giám sát không render)
      if (isAdminPage) {
        const tdDel = document.createElement('td');
        tdDel.className = 'rep-td-del';

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'rep-delbtn';
        delBtn.title = 'Xóa dòng';

        // icon X gọn hơn, nhìn “UI” hơn ký tự ✕
        delBtn.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor"
              d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59 7.11 5.7A1 1 0 0 0 5.7 7.11L10.59 12 5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4Z"/>
          </svg>
        `;

        delBtn.addEventListener('click', async () => {
          const ok = confirm('⚠️ Bạn có chắc muốn xóa dòng này không?');
          if (!ok) return;

          const tab = state.tab;
          const all = state.allRowsByTab[tab] || [];

          // Ưu tiên xóa theo id để không lệch khi row là object clone/filter
          const rowId = String(row?.id || '').trim();
          let idx = -1;

          if (rowId) {
            idx = all.findIndex(x => String(x?.id || '').trim() === rowId);
          }

          if (idx < 0) {
            idx = all.indexOf(row);
          }

          if (idx < 0) {
            toast('Không tìm thấy dòng cần xóa trong dữ liệu gốc', 'error');
            return;
          }

          const deletedRow = all[idx];
          all.splice(idx, 1);
          _markFollowRowDeleted(tab, deletedRow);

          _applyFiltersToTab(tab);
          _updateFilterOptions();
          _updateMeta();
          render();

          try {
            // ✅ quan trọng: xóa xong phải lưu ngay xuống server/file
            await saveTab(tab, { silent: true });
            await loadTab(tab);

            if (state.tab === tab) {
              _updateFilterOptions();
              _updateMeta();
              render();
            }

            toast('Đã xóa công việc', 'success');
          } catch (e) {
            console.error('[follow-job delete] save failed:', e);
            toast(e?.message || 'Xóa thất bại, không lưu được xuống file', 'error');
          }
        });

        tdDel.appendChild(delBtn);
        tr.appendChild(tdDel);
      }
      tbodyEl.appendChild(tr);
    });

    _setSelected(state.selectedIndexByTab[state.tab]);
    _updateMeta();
    initResizableTables('.rep-follow-table');
  }
  // Click headers to sort (supports multi-sort)
  theadEl.addEventListener('click', (e) => {
    // ignore when user is dragging column resizer
    if (e.target && e.target.closest && e.target.closest('.rep-col-resizer')) return;

    const th = e.target && e.target.closest ? e.target.closest('th[data-skey]') : null;
    if (!th) return;

    const tab = state.tab;
    const key = String(th.getAttribute('data-skey') || '').trim();
    if (!key) return;

    let spec = Array.isArray(state.sortByTab?.[tab]) ? state.sortByTab[tab].slice() : [];
    const idx = spec.findIndex(s => String(s?.key) === key);

    const remove = !!(e.ctrlKey || e.metaKey);
    const additive = !!e.shiftKey;

    if (remove) {
      if (idx >= 0) spec.splice(idx, 1);
    } else if (!additive) {
      // single sort mode
      if (idx === 0 && spec.length === 1) {
        // toggle direction
        const cur = String(spec[0]?.dir || 'asc').toLowerCase();
        spec[0].dir = (cur === 'desc') ? 'asc' : 'desc';
      } else if (idx >= 0) {
        const cur = String(spec[idx]?.dir || 'asc').toLowerCase();
        spec = [{ key, dir: (cur === 'desc') ? 'asc' : 'desc' }];
      } else {
        spec = [{ key, dir: 'desc' }];
      }
    } else {
      // multi-sort mode (Shift)
      if (idx >= 0) {
        const cur = String(spec[idx]?.dir || 'asc').toLowerCase();
        spec[idx].dir = (cur === 'desc') ? 'asc' : 'desc';
      } else {
        spec.push({ key, dir: 'desc' });
      }
    }

    state.sortByTab[tab] = spec;
    state.sortUserTouchedByTab[tab] = true;

    _applyFiltersToTab(tab); // includes sorting
    render();
  });
  function _onAnyFilterChange() {
    state.filters.from = String(elFrom.value || '').trim();
    state.filters.to = String(elTo.value || '').trim();

    state.filters.line = fLine.getValue();
    state.filters.planType = fPlanType.getValue();
    state.filters.assignee = fAssignee.getValue();
    state.filters.endResult = fEndResult.getValue();
    state.filters.machine = fMachine.getValue();

    _applyFiltersAll();
    _updateMeta();
    render();
  }
  elFrom.addEventListener('change', _onAnyFilterChange);
  elTo.addEventListener('change', _onAnyFilterChange);

  fLine.onChange = _onAnyFilterChange;
  // Clear filters
  elClear.addEventListener('click', () => {
    const from = todayISO(-7);
    const to = todayISO(0);

    elFrom.value = from;
    elTo.value = to;

    fLine.clear();
    fPlanType.clear();
    fAssignee.clear();
    fEndResult.clear();
    fMachine.clear();

    state.filters = { from, to, line: '', planType: '', assignee: '', endResult: '', machine: '' };

    _applyFiltersAll();
    _updateMeta();
    _updateFilterOptions();
    render();
  });
  fPlanType.onChange = _onAnyFilterChange;
  fAssignee.onChange = _onAnyFilterChange;
  fEndResult.onChange = _onAnyFilterChange;
  fMachine.onChange = _onAnyFilterChange;
  async function loadTab(tab) {
    const qs = new URLSearchParams({ tab: String(tab) });

    // ✅ admin luôn load ALL
    if (isAdminPage) qs.set('supervisorId', '__all__');

    const data = await _fetchJson(`/report/follow-job?${qs.toString()}`);

    state.supervisorId = String(data?.supervisorId || '').trim();
    state.columnsByTab[tab] = Array.isArray(data?.columns) ? data.columns : [];

    const allRows = Array.isArray(data?.rows) ? data.rows : [];
    state.allRowsByTab[tab] = allRows;

    state.dropdownsByTab[tab] =
      (data?.dropdowns && typeof data.dropdowns === 'object') ? data.dropdowns : {};

    _clearDirtyTrackingForTab(tab); // hoặc __clearDirtyTrackingForTab(tab) nếu file bạn đang dùng tên đó

    if (tab === 'weekly') {
      // mỗi lần load lại Morning Report thì reset về sort mặc định theo End Result
      state.sortUserTouchedByTab[tab] = false;
    }

    _ensureSortForTab(tab);
    _applyFiltersToTab(tab);

    if (state.tab === tab) {
      _updateFilterOptions();
      _updateMeta();
      render();
    }
  }

  async function reloadAll() {
    await loadTab('weekly');
    await loadTab('daily');
    await loadTab('key');
    toast('Đã tải Follow Job (ALL)', 'success');
  }

  async function saveTab(tab, { silent = false } = {}) {
    const columns = state.columnsByTab[tab];
    if (!columns || columns.length === 0) {
      await loadTab(tab);
    }

    const rawRowsAll = Array.isArray(state.allRowsByTab[tab]) ? state.allRowsByTab[tab] : [];

    rawRowsAll.forEach((r) => {
      if (!r || typeof r !== 'object') return;
      if (tab === 'weekly') {
        _ensureFollowRowId(r);
      } else {
        const rowId = String(r.id || '').trim();
        if (!rowId) r.id = makeStableRowId();
      }
    });

    let rowsSource = rawRowsAll;
    let deletedIds = [];

    if (tab === 'weekly') {
      const changedSet = state.changedRowIdsByTab?.[tab];
      const changedIds = Array.from(changedSet instanceof Set ? changedSet : []).filter(Boolean);
      const changedIdSet = new Set(changedIds);

      rowsSource = rawRowsAll.filter(r => changedIdSet.has(String(r?.id || '').trim()));

      const deletedSet = state.deletedRowIdsByTab?.[tab];
      deletedIds = Array.from(deletedSet instanceof Set ? deletedSet : []).filter(Boolean);

      if ((!rowsSource || rowsSource.length === 0) && deletedIds.length === 0) {
        _clearDirtyTrackingForTab(tab);
        _setAutoState('Đã lưu');
        return { ok: true, skipped: true, saved: 0 };
      }
    }

    const rows = (Array.isArray(rowsSource) ? rowsSource : []).map(r => {
      const o = { ...r };
      Object.keys(o).forEach(k => {
        if (k.startsWith('__')) delete o[k];
      });
      return o;
    });

    const dateFallback = String(
      state.filters.from || elFrom.value || todayISO()
    ).trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFallback)) {
      toast('Thiếu/ sai định dạng date (YYYY-MM-DD). Vui lòng chọn "Từ ngày".', 'error');
      throw new Error('Thiếu date (YYYY-MM-DD)');
    }

    const payload = {
      tab,
      date: dateFallback,
      rows,
    };

    if (tab === 'weekly' && deletedIds.length > 0) {
      payload.deletedIds = deletedIds;
    }

    const res = await _fetchJson('/report/follow-job', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    _clearDirtyTrackingForTab(tab);
    const tabLabel = (tab === 'weekly') ? 'Weekly Job' : (tab === 'daily' ? 'Daily Job' : 'Key Job');
    if (!silent) toast(`Đã lưu ${tabLabel}: ${res?.saved ?? 0} dòng`, 'success');
    return res;
  }

  async function saveAll() {
    try {
      await saveTab('weekly');
      await saveTab('daily');
      await saveTab('key');
      await reloadAll();
    } finally {
    }
  }
  // ====================== FOLLOW JOB AUTOSAVE ======================
  const AUTO_SAVE_MS = 900; // debounce
  let _autoTimer = 0;
  let _autoSaving = false;
  let _autoPendingTabs = new Set();
  let _autoScheduledTab = '';

  const autoStateEl = document.getElementById('repFollowAutoState');

  function _setAutoState(txt) {
    if (!autoStateEl) return;
    autoStateEl.textContent = txt;
  }

  function scheduleAutoSave(tab = state.tab) {
    if (!tab) return;
    if (!state?.dirtyByTab?.[tab]) return;

    _autoScheduledTab = tab;
    _setAutoState('Đang chờ lưu…');
    clearTimeout(_autoTimer);

    _autoTimer = setTimeout(() => {
      flushAutoSave(tab).catch(() => { });
    }, AUTO_SAVE_MS);
  }

  async function flushAutoSave(tab = state.tab) {
    if (!tab) return;

    if (!state?.dirtyByTab?.[tab]) {
      _setAutoState('Đã lưu');
      return;
    }

    if (_autoSaving) {
      _autoPendingTabs.add(tab);
      return;
    }

    _autoSaving = true;
    _setAutoState('Đang lưu…');

    try {
      await saveTab(tab, { silent: true });
      _updateMeta();
      _setAutoState('Đã lưu');
    } catch (e) {
      _setAutoState('Lưu lỗi');
      toast(`Autosave lỗi: ${e?.message || e}`, 'error');
    } finally {
      _autoSaving = false;

      if (_autoPendingTabs.size) {
        const nextTab = _autoPendingTabs.values().next().value;
        _autoPendingTabs.delete(nextTab);
        scheduleAutoSave(nextTab);
      }
    }
  }

  // khi user chuyển tab / minimize / đổi page -> cố flush để giảm rủi ro mất dữ liệu
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(_autoTimer);

      ['weekly', 'daily', 'key'].forEach((tab) => {
        if (state?.dirtyByTab?.[tab]) {
          flushAutoSave(tab).catch(() => { });
        }
      });
    }
  });
  // Expose để nút Lưu chính (trên đầu màn hình) có thể gọi
  window.ReportFollowJob = {
    isDirty: () => !!(state?.dirtyByTab?.weekly || state?.dirtyByTab?.daily || state?.dirtyByTab?.key),
    saveIfDirty: async () => {
      if (!(state?.dirtyByTab?.weekly || state?.dirtyByTab?.daily || state?.dirtyByTab?.key)) return { skipped: true };
      await saveAll();
      return { saved: true };
    }
  };

  // events: tabs
  tabButtons.forEach(btn => {
    btn.addEventListener('click', async () => {
      const nextTab = btn.getAttribute('data-tab');
      if (nextTab !== 'weekly' && nextTab !== 'daily' && nextTab !== 'key') return;

      const prevTab = state.tab;

      if (prevTab && state?.dirtyByTab?.[prevTab]) {
        clearTimeout(_autoTimer);
        await flushAutoSave(prevTab).catch(() => { });
      }

      state.tab = nextTab;
      tabButtons.forEach(b => b.classList.toggle('is-active', b === btn));

      if (!state.columnsByTab[nextTab]) await loadTab(nextTab);
      _updateFilterOptions();
      render();
    });
  });

  // events: actions
  btnReload.addEventListener('click', () => reloadAll());

  btnAdd.addEventListener('click', async () => {
    const currentTab = state.tab;

    let cols = state.columnsByTab[currentTab];
    if (!Array.isArray(cols) || cols.length === 0) {
      try {
        await loadTab(currentTab);
        cols = state.columnsByTab[currentTab];
      } catch (e) {
        console.error('[follow-job add] loadTab failed:', e);
        toast('Không tải được cấu trúc cột để thêm dòng', 'error');
        return;
      }
    }

    if (!Array.isArray(cols) || cols.length === 0) {
      toast('Không có cấu trúc cột để thêm dòng', 'error');
      return;
    }

    const newRow = _emptyRow(cols);

    // giữ identity ổn định ngay từ đầu
    newRow.id = String(newRow.id || makeStableRowId()).trim();

    // để row mới luôn nổi lên đầu bảng
    newRow.__createdAt = Date.now();

    // chỉ thêm vào state và render
    state.allRowsByTab[currentTab].unshift(newRow);
    _markFollowRowDirty(currentTab, newRow);

    _applyFiltersToTab(currentTab);
    _updateFilterOptions();
    _updateMeta();
    render();

    const idx = state.rowsByTab[currentTab].indexOf(newRow);
    if (idx >= 0) _setSelected(idx);

    scheduleAutoSave(currentTab);

    const wrap =
      box.querySelector('.rep-tablewrap') ||
      document.querySelector('.rep-followjob .rep-tablewrap');
    if (wrap) wrap.scrollTop = 0;
  });

  if (btnSave) btnSave.addEventListener('click', () => saveAll());


  // best-effort: when user clicks main Save, also save follow job
  const mainSave = document.getElementById('repSave');
  if (mainSave) {
    mainSave.addEventListener('click', () => {
      if (state.dirtyByTab.weekly || state.dirtyByTab.daily || state.dirtyByTab.key) {
        saveAll().catch(() => { });
      }
    });
  }

  _ensureFollowEndResultStyle();

  // initial load (detect role trước để supervisor không render cột Xoá + không load __all__)
  (async () => {
    isAdminPage = await _detectIsAdmin();

    try {
      await reloadAll();
    } catch (e) {
      console.error(e);
      toast('Không thể tải Follow Job. Kiểm tra API /report/follow-job', 'error');
    }
  })();
})();