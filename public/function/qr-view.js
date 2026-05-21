(function () {
    const $ = (id) => document.getElementById(id);

    const API = '/api/public/line-machine';

    function checklistImageUrl(raw) {
        const s = String(raw || '').trim();
        if (!s) return '';

        // đã là data/blob/http(s)
        if (/^(data:|blob:|https?:)/i.test(s)) return s;

        // backend trả kiểu "preview?path=..."
        if (s.startsWith('preview?')) return `${API}/${s}`;

        // backend trả kiểu "/preview?path=..."
        if (s.startsWith('/preview?')) return `${API}${s}`;

        // backend trả kiểu rel path trong Line_Machine
        if (
            s.includes('/Machines/') ||
            s.includes('\\Machines\\') ||
            /^Line_/i.test(s)
        ) {
            return `${API}/preview?path=${encodeURIComponent(s.replace(/\\/g, '/'))}`;
        }

        // backend cũ trả /uploads/... thì giữ nguyên
        if (s.startsWith('/')) return s;

        return s;
    }

    // ============================
    // ✅ TODO (Public QR View)
    // ============================
    function _drawDonut(canvas, done, pending) {
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const w = canvas.width, h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        const total = Math.max(0, (done | 0) + (pending | 0));
        const cx = w / 2, cy = h / 2;
        const r = Math.min(w, h) * 0.42;
        const t = Math.max(6, Math.min(12, Math.round(r * 0.35)));
        const start = -Math.PI / 2;

        // base ring
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.lineWidth = t;
        ctx.strokeStyle = '#e5e7eb';
        ctx.stroke();

        if (total > 0) {
            const angDone = (done / total) * Math.PI * 2;
            // done
            ctx.beginPath();
            ctx.arc(cx, cy, r, start, start + angDone);
            ctx.lineWidth = t;
            ctx.strokeStyle = '#16a34a';
            ctx.stroke();

            // pending
            ctx.beginPath();
            ctx.arc(cx, cy, r, start + angDone, start + Math.PI * 2);
            ctx.lineWidth = t;
            ctx.strokeStyle = '#f59e0b';
            ctx.stroke();
        }

        // center text
        ctx.fillStyle = '#111827';
        ctx.font = `bold ${Math.max(11, Math.round(r * 0.6))}px system-ui, -apple-system, Segoe UI, Roboto`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const pct = total ? Math.round((done / total) * 100) : 0;
        ctx.fillText(pct + '%', cx, cy);
    }

    async function renderTodoCard(parent) {

        const card = document.createElement('div');
        card.className = 'card detail';
        card.id = 'todoCard';
        card.innerHTML = `
          <div class="row" style="align-items:flex-start; justify-content:space-between; gap:12px">
            <div style="min-width:220px">
              <h3 style="margin:0 0 6px 0">📋 TODO LIST</h3>
              <div class="muted" id="todoSource">(Chưa tải)</div>
            </div>

            <div style="display:flex; align-items:center; gap:12px">
              <canvas id="todoChart" width="92" height="92" style="display:block"></canvas>
              <div class="muted" id="todoKpis"></div>
            </div>
          </div>

          <div id="todoEditor" style="margin-top:10px; display:none">
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center">
              <input id="todoNewText" type="text" placeholder="Nhập công việc mới..." style="flex:1; min-width:220px; padding:8px 10px; border:1px solid #ddd; border-radius:8px">
              <button class="primary" id="todoAddBtn">+ Add</button>

              <input id="todoImportFile" type="file" accept=".xlsx,.csv,.json" style="max-width:260px">
              <button class="primary" id="todoImportBtn">⬆ Import</button>
            </div>
            <div class="muted" style="margin-top:6px">Tip: tick checkbox Done để cập nhật trạng thái.</div>
          </div>

          <div style="margin-top:10px; overflow:auto">
            <table style="width:100%; border-collapse:collapse">
              <thead>
                <tr>
                  <th style="text-align:left; padding:8px; border-bottom:1px solid #eee; width:90px">Hoàn Thành</th>
                  <th style="text-align:left; padding:8px; border-bottom:1px solid #eee">Công việc</th>
                  <th style="text-align:left; padding:8px; border-bottom:1px solid #eee; width:70px">Xoá</th>
                </tr>
              </thead>
              <tbody id="todoTbody">
                <tr><td colspan="3" class="muted" style="padding:10px">Chưa tải</td></tr>
              </tbody>
            </table>
          </div>
        `;
        parent.appendChild(card);

        // Show editor only when edit enabled
        const editor = card.querySelector('#todoEditor');
        if (editor) editor.style.display = canManageTodo() ? '' : 'none';

        // Hook events
        const addBtn = card.querySelector('#todoAddBtn');
        addBtn?.addEventListener('click', async () => {
            if (!isEditEnabled()) return alert('Chưa bật chế độ chỉnh sửa');
            const inp = card.querySelector('#todoNewText');
            const text = (inp?.value || '').trim();
            if (!text) return alert('Nhập công việc trước');
            try {
                await apiPost(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/todo/add`, { text });
                inp.value = '';
                await refreshTodoCard();
            } catch (e) { alert(e.message || String(e)); }
        });

        const impBtn = card.querySelector('#todoImportBtn');
        impBtn?.addEventListener('click', async () => {
            if (!isEditEnabled()) return alert('Chưa bật chế độ chỉnh sửa');
            const f = card.querySelector('#todoImportFile')?.files?.[0];
            if (!f) return alert('Chọn file trước');
            try {
                const fd = new FormData();
                fd.append('file', f);
                await apiPost(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/todo/import`, fd, true);
                card.querySelector('#todoImportFile').value = '';
                await refreshTodoCard();
            } catch (e) { alert(e.message || String(e)); }
        });

        await refreshTodoCard();
    }

    async function refreshTodoCard() {
        const card = document.getElementById('todoCard');
        if (!card || !state.lineId || !state.machineId) return;

        const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/todo`);
        const tasks = Array.isArray(data.tasks) ? data.tasks : [];
        const done = (data.done | 0) || tasks.filter(t => t.done).length;
        const pending = (data.pending | 0) || (tasks.length - done);

        const srcEl = card.querySelector('#todoSource');
        if (srcEl) {
            if (data.source?.type === 'none') {
                srcEl.textContent = 'Chưa có TODO. Hãy thêm task hoặc Import file.';
            } else if (data.source?.type === 'postgres') {
                srcEl.textContent = 'Nguồn: PostgreSQL';
            } else if (data.source?.type === 'json') {
                srcEl.textContent = `Nguồn: ${data.source.relPath}`;
            } else if (data.source?.type === 'imported') {
                srcEl.textContent = `Nguồn: ${data.source.relPath || data.source.name || '(imported)'}`;
            } else {
                srcEl.textContent = '(Không rõ nguồn)';
            }
        }

        const kpiEl = card.querySelector('#todoKpis');
        if (kpiEl) kpiEl.innerHTML = `Hoàn thành: <b>${done}</b><br>Đang chờ: <b>${pending}</b><br>Tổng: <b>${tasks.length}</b>`;

        _drawDonut(card.querySelector('#todoChart'), done, pending);
        if (state.activeSideDashboard === 'todo') {
            refreshLineWorkSummary('todo').catch(() => { });
        }

        const tb = card.querySelector('#todoTbody');
        if (!tb) return;
        tb.innerHTML = '';
        if (!tasks.length) {
            tb.innerHTML = `<tr><td colspan="3" class="muted" style="padding:10px">Chưa có công việc nào</td></tr>`;
            return;
        }

        for (const t of tasks) {
            const tr = document.createElement('tr');
            const tdDone = document.createElement('td');
            tdDone.style.padding = '8px';
            tdDone.style.borderBottom = '1px solid #f3f4f6';

            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = !!t.done;
            cb.disabled = !canManageTodo();
            cb.addEventListener('change', async () => {
                if (!isEditEnabled()) return;
                try {
                    await apiPost(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/todo/toggle`, { id: t.id, done: cb.checked });
                    await refreshTodoCard();
                } catch (e) { alert(e.message || String(e)); }
            });
            tdDone.appendChild(cb);

            const tdText = document.createElement('td');
            tdText.style.padding = '8px';
            tdText.style.borderBottom = '1px solid #f3f4f6';
            tdText.textContent = t.text || '';

            tr.appendChild(tdDone);
            tr.appendChild(tdText);

            const tdDel = document.createElement('td');
            tdDel.style.padding = '8px';
            tdDel.style.borderBottom = '1px solid #f3f4f6';

            if (isEditEnabled() && canDeleteTodo()) {
                const btn = document.createElement('button');
                btn.textContent = '🗑️';
                btn.title = 'Xoá';
                btn.style.border = '1px solid #e5e7eb';
                btn.style.background = '#fff';
                btn.style.borderRadius = '10px';
                btn.style.padding = '6px 10px';
                btn.style.cursor = 'pointer';
                btn.addEventListener('click', async () => {
                    if (!confirm('Xoá công việc này?')) return;
                    try {
                        await apiPost(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/todo/delete`, { id: t.id }, false);
                        await refreshTodoCard();
                    } catch (e) { alert(e.message || String(e)); }
                });
                tdDel.appendChild(btn);
            } else {
                tdDel.innerHTML = '<span class="muted">-</span>';
            }

            tr.appendChild(tdDel);
            tb.appendChild(tr);
        }

        // Update editor visibility if token toggled after load
        const editor = card.querySelector('#todoEditor');
        if (editor) editor.style.display = isEditEnabled() ? '' : 'none';
    }


    // ============================
    // XLSX Editor (inline) - reuse preview HTML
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

        modal.querySelectorAll('[data-act="close"]').forEach(el => {
            el.addEventListener('click', () => { modal.style.display = 'none'; });
        });
        return modal;
    }

    function _parsePreviewTableToGrid(htmlText) {
        const doc = new DOMParser().parseFromString(htmlText, 'text/html');

        // backend preview của bạn có tabs .tab (nếu có), fallback = 1 sheet
        const tabs = Array.from(doc.querySelectorAll('.tab'));
        const sheets = tabs.length
            ? tabs.map(b => ({
                i: Number(b.getAttribute('data-i') || 0),
                name: (b.textContent || '').trim() || `Sheet ${Number(b.getAttribute('data-i') || 0) + 1}`,
            }))
            : [{ i: 0, name: 'Sheet 1' }];

        // mỗi sheet thường là section .sheet[data-i="..."] hoặc table đầu tiên
        const sections = Array.from(doc.querySelectorAll('.sheet'));
        function getSheetTable(sheetIndex) {
            if (sections.length) {
                const sec = sections.find(s => Number(s.getAttribute('data-i') || 0) === sheetIndex) || sections[0];
                return sec.querySelector('table') || doc.querySelector('table');
            }
            return doc.querySelector('table');
        }

        return { sheets, getSheetTable };
    }

    function _renderExcelTable(tableEl, wrap) {
        if (!tableEl) {
            wrap.innerHTML = `<div class="lm-muted">Không tìm thấy table preview của Excel.</div>`;
            return;
        }

        const clone = tableEl.cloneNode(true);
        clone.classList.add('lm-excel-table');

        // make cells editable
        clone.querySelectorAll('td').forEach(td => {
            td.setAttribute('contenteditable', 'true');
            td.classList.add('lm-excel-cell');

            // map r/c: backend preview thường in ra theo table row/col.
            // Nếu backend đã gắn data-r/data-c thì giữ lại.
            // Nếu chưa có, ta tự gắn theo index 1-based.
        });

        // gắn data-r/data-c nếu chưa có
        const rows = Array.from(clone.querySelectorAll('tr'));
        rows.forEach((tr, rIdx) => {
            const tds = Array.from(tr.querySelectorAll('td'));
            tds.forEach((td, cIdx) => {
                if (!td.dataset.r) td.dataset.r = String(rIdx + 1);
                if (!td.dataset.c) td.dataset.c = String(cIdx + 1);
                if (td.dataset.orig == null) td.dataset.orig = td.textContent ?? '';
            });
        });

        wrap.innerHTML = '';
        wrap.appendChild(clone);
    }

    async function openExcelEditor(relPath) {
        if (!isEditEnabled()) {
            alert('Cần bật chỉnh sửa (nhập mã nhân viên) để sửa Excel.');
            return;
        }

        const modal = ensureExcelModal();
        const title = modal.querySelector('#lmExcelTitle');
        const sub = modal.querySelector('#lmExcelSub');
        const sheetSel = modal.querySelector('#lmExcelSheet');
        const wrap = modal.querySelector('#lmExcelWrap');
        const btnSave = modal.querySelector('#lmExcelSave');

        title.textContent = 'Excel Editor';
        sub.textContent = relPath;

        wrap.innerHTML = `<div class="lm-muted">Đang tải preview...</div>`;
        modal.style.display = 'block';

        // dùng public preview
        const htmlText = await fetch(`${API}/preview?path=${encodeURIComponent(relPath)}`, { credentials: 'same-origin' })
            .then(r => r.text());

        const parsed = _parsePreviewTableToGrid(htmlText);
        sheetSel.innerHTML = parsed.sheets
            .map(s => `<option value="${s.i}">${s.name}</option>`)
            .join('');

        let currentSheetIndex = Number(sheetSel.value || 0);
        let currentSheetName = parsed.sheets.find(s => s.i === currentSheetIndex)?.name || '';

        const rerender = () => {
            currentSheetIndex = Number(sheetSel.value || 0);
            currentSheetName = parsed.sheets.find(s => s.i === currentSheetIndex)?.name || '';
            const tableEl = parsed.getSheetTable(currentSheetIndex);
            _renderExcelTable(tableEl, wrap);
        };

        sheetSel.onchange = rerender;
        rerender();

        btnSave.onclick = async () => {
            const cells = wrap.querySelectorAll('td[data-r][data-c]');
            const changes = [];

            cells.forEach(td => {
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
                // ✅ public excel update (require token)
                await apiPost(`${API}/excel/update`, { path: relPath, sheet: currentSheetName, changes }, false);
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

    let state = {
        lineId: '',
        machineId: '',
        token: '',
        activeSideDashboard: 'todo', // todo | checklist | formatChange
        checklistTasks: [],
        checklistAssignees: [],
        checklistTasks: [],
        checklistAssignees: [],
        checklistAnalytics: {
            loaded: false,
            lineId: '',
            tasks: [],
            employees: [],
            machines: [],
        },
        checklistChart: {
            tab: 'employee',      // employee | line
            preset: 'month',      // week | month | quarter | year | custom
            periodValue: '',
            fromDate: '',
            toDate: '',
            activeStatus: '',
            employeeId: '',
            machineId: '',
        },
        checklistTableFilter: {
            mode: 'month',        // custom | week | month | quarter | year
            periodValue: '',
            fromDate: '',
            toDate: '',
        },
    };

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        }[c]));
    }
    function prettyTitle(id, name) {
        const s = String(name || '').trim();

        // Nếu name có dạng "abc - XYZ" thì lấy vế sau
        const idx = s.indexOf(' - ');
        if (idx >= 0) return s.slice(idx + 3).trim();

        // Nếu name có dạng "abc-XYZ" (không có spaces) thì cũng hỗ trợ
        const idx2 = s.indexOf('-');
        if (idx2 >= 0) return s.slice(idx2 + 1).trim();

        // fallback: nếu name trống thì dùng id
        return s || String(id || '').trim();
    }

    async function apiGet(url) {
        const r = await fetch(url, { credentials: 'same-origin' });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false) throw new Error(j.error || 'API error');
        return j;
    }

    async function apiPost(url, body, isForm) {
        const headers = {};
        if (state.token) headers['x-qr-edit-token'] = state.token;
        if (!isForm) headers['Content-Type'] = 'application/json';

        const r = await fetch(url, {
            method: 'POST',
            body: isForm ? body : JSON.stringify(body || {}),
            headers,
            credentials: 'same-origin'
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.ok === false) throw new Error(j.error || 'API error');
        return j;
    }

    function hideLineWorkSummary() {
        const aside = $('lineSummaryAside');
        if (aside) aside.style.display = 'none';
    }

    function drawLineSummaryDonut(canvas, segments) {
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const w = canvas.width || 132;
        const h = canvas.height || 132;
        ctx.clearRect(0, 0, w, h);

        const total = Math.max(0, (segments || []).reduce((sum, x) => sum + Number(x.value || 0), 0));
        const cx = w / 2;
        const cy = h / 2;
        const r = Math.min(w, h) * 0.36;
        const lineWidth = Math.max(12, Math.round(r * 0.32));

        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = 'rgba(148, 163, 184, .22)';
        ctx.stroke();

        if (total > 0) {
            let start = -Math.PI / 2;
            for (const seg of segments || []) {
                const value = Math.max(0, Number(seg.value || 0));
                if (!value) continue;

                const angle = (value / total) * Math.PI * 2;
                ctx.beginPath();
                ctx.arc(cx, cy, r, start, start + angle);
                ctx.lineWidth = lineWidth;
                ctx.lineCap = 'round';
                ctx.strokeStyle = seg.color;
                ctx.stroke();
                start += angle;
            }
        }

        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 22px system-ui, -apple-system, Segoe UI, Roboto';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(total), cx, cy - 4);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 11px system-ui, -apple-system, Segoe UI, Roboto';
        ctx.fillText('TỔNG', cx, cy + 17);
    }

    function _pct(done, total) {
        total = Number(total || 0);
        done = Number(done || 0);
        return total ? Math.round((done / total) * 100) : 0;
    }

    function _summaryFromKind(machine, kind) {
        const x = kind === 'todo' ? machine?.todo : machine?.checklist;
        return x || { total: 0, done: 0, pending: 0, cancel: 0 };
    }

    function _machineSummaryRows(machines, kind, limit = 6) {
        const arr = Array.isArray(machines) ? machines : [];
        return arr
            .map((m) => {
                const sum = _summaryFromKind(m, kind);
                return {
                    id: m.id || m.machineId || '',
                    name: m.name || m.machineName || m.id || m.machineId || '-',
                    total: Number(sum.total || 0),
                    done: Number(sum.done || 0),
                    pending: Number(sum.pending || 0),
                    cancel: Number(sum.cancel || 0),
                    rate: _pct(sum.done, sum.total),
                };
            })
            .sort((a, b) => {
                if (b.pending !== a.pending) return b.pending - a.pending;
                if (b.total !== a.total) return b.total - a.total;
                return String(a.name).localeCompare(String(b.name), 'vi');
            })
            .slice(0, limit);
    }

    function _miniMachineListHtml(rows, kind) {
        const label = kind === 'todo' ? 'TODO theo máy' : 'Checklist theo máy';
        if (!rows.length) {
            return `<div class="line-summary-mini"><div class="line-summary-mini-title">${esc(label)}</div><div class="muted">Chưa có dữ liệu theo máy.</div></div>`;
        }

        return `
            <div class="line-summary-mini">
                <div class="line-summary-mini-title">${esc(label)}</div>
                ${rows.map((r) => `
                    <div class="line-summary-mini-row">
                        <div class="line-summary-mini-name" title="${esc(r.name)}">${esc(r.name)}</div>
                        <div class="line-summary-mini-stat">
                            <span class="pending">${Number(r.pending || 0)}</span>
                            <span>/</span>
                            <span>${Number(r.total || 0)}</span>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    function renderLineSummaryCard(title, summary, options = {}) {
        const total = Number(summary?.total || 0);
        const done = Number(summary?.done || 0);
        const pending = Number(summary?.pending || 0);
        const cancel = Number(summary?.cancel || 0);
        const canvasId = options.canvasId || `lineChart_${Math.random().toString(36).slice(2)}`;
        const kind = options.kind || 'todo';
        const machineRows = Array.isArray(options.machineRows) ? options.machineRows : [];
        const showCancel = kind === 'checklist' || cancel > 0;

        const legendRows = [
            { label: 'Hoàn thành', value: done, color: '#22c55e' },
            { label: 'Đang chờ', value: pending, color: '#f59e0b' },
        ];
        if (showCancel) legendRows.push({ label: 'Huỷ', value: cancel, color: '#ef4444' });

        const pct = _pct(done, total);

        return {
            canvasId,
            segments: legendRows,
            html: `
                <div class="line-summary-card">
                    <div class="line-summary-card-head">
                        <h3>${esc(title)}</h3>
                        <span>${pct}%</span>
                    </div>
                    <div class="line-summary-chart-row">
                        <canvas id="${esc(canvasId)}" width="132" height="132"></canvas>
                        <div class="line-summary-kpi">
                            <div><span>Tổng</span><b>${total}</b></div>
                            <div><span>Hoàn thành</span><b>${done}</b></div>
                            <div><span>Đang chờ</span><b>${pending}</b></div>
                            ${showCancel ? `<div><span>Huỷ</span><b>${cancel}</b></div>` : ''}
                        </div>
                    </div>
                    <div class="line-summary-legend">
                        ${legendRows.map(x => `
                            <div class="line-summary-legend-item">
                                <span><span class="line-summary-dot" style="background:${x.color}"></span>${esc(x.label)}</span>
                                <b>${Number(x.value || 0)}</b>
                            </div>
                        `).join('')}
                    </div>
                    ${_miniMachineListHtml(machineRows, kind)}
                </div>
            `,
        };
    }

    async function refreshLineWorkSummary(kind) {
        const aside = $('lineSummaryAside');
        const cards = $('lineSummaryCards');
        const meta = $('lineSummaryMeta');

        if (!aside || !cards) return;

        const activeKind = String(kind || state.activeSideDashboard || 'todo').trim();

        // Tab đổi format hiện tại chưa có side-dashboard riêng => ẩn sidebar
        if (activeKind === 'formatChange') {
            hideLineWorkSummary();
            return;
        }

        if (!state.lineId) {
            hideLineWorkSummary();
            return;
        }

        state.activeSideDashboard = activeKind;

        aside.style.display = '';
        cards.innerHTML = `<div class="line-summary-card muted">Đang tải dashboard...</div>`;

        if (meta) {
            meta.innerHTML = `Line: <b>${esc(state.lineId)}</b>`;
        }

        try {
            const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/work-summary`);
            const machines = Array.isArray(data.machines) ? data.machines : [];

            const isChecklist = activeKind === 'checklist';

            const summary = isChecklist
                ? (data.checklist || {})
                : (data.todo || {});

            const machineRows = _machineSummaryRows(
                machines,
                isChecklist ? 'checklist' : 'todo',
                8
            );

            const card = renderLineSummaryCard(
                isChecklist ? 'DANH SÁCH CÔNG VIỆC SX' : 'TODO LIST',
                summary,
                {
                    canvasId: isChecklist ? 'lineChecklistSummaryChart' : 'lineTodoSummaryChart',
                    kind: isChecklist ? 'checklist' : 'todo',
                    machineRows,
                }
            );

            if (meta) {
                meta.innerHTML = `
                <div>Line: <b>${esc(data.lineId || state.lineId)}</b></div>
                <div>Số máy: <b>${Number(data.machineCount || 0)}</b></div>
                <div>Dashboard: <b>${isChecklist ? 'Checklist' : 'TODO'}</b></div>
                <div>Việc đang chờ: <b>${Number(summary.pending || 0)}</b></div>
            `;
            }

            // CHỈ render 1 card theo tab đang chọn
            cards.innerHTML = card.html;
            drawLineSummaryDonut(document.getElementById(card.canvasId), card.segments);

        } catch (e) {
            cards.innerHTML = `
            <div class="line-summary-card" style="color:#fca5a5">
                Không tải được side-dashboard: ${esc(e.message || String(e))}
            </div>
        `;
        }
    }

    function dashboardLegendHtml(rows) {
        return `
            <div class="tab-dashboard-legend">
                ${rows.map(x => `
                    <div class="tab-dashboard-legend-item">
                        <span><span class="tab-dashboard-dot" style="background:${x.color}"></span>${esc(x.label)}</span>
                        <b>${Number(x.value || 0)}</b>
                    </div>
                `).join('')}
            </div>
        `;
    }

    function dashboardMachineRowsHtml(rows, kind) {
        if (!rows.length) return `<div class="muted">Chưa có dữ liệu theo máy.</div>`;
        const showCancel = kind === 'checklist';
        return `
            <div class="tab-machine-table-wrap">
                <table class="tab-machine-table">
                    <thead>
                        <tr>
                            <th style="width:60px">STT</th>
                            <th>Máy</th>
                            <th style="width:90px">Tổng</th>
                            <th style="width:115px">Hoàn thành</th>
                            <th style="width:110px">Đang chờ</th>
                            ${showCancel ? `<th style="width:90px">Huỷ</th>` : ''}
                            <th style="width:105px">Tỷ lệ</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map((m, idx) => `
                            <tr>
                                <td>${idx + 1}</td>
                                <td><b>${esc(m.name || m.id || '-')}</b></td>
                                <td><span class="tab-machine-badge">${Number(m.total || 0)}</span></td>
                                <td><span class="tab-machine-badge done">${Number(m.done || 0)}</span></td>
                                <td><span class="tab-machine-badge pending">${Number(m.pending || 0)}</span></td>
                                ${showCancel ? `<td><span class="tab-machine-badge cancel">${Number(m.cancel || 0)}</span></td>` : ''}
                                <td><b>${Number(m.rate || 0)}%</b></td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    async function refreshTodoDashboard() {
        const host = document.getElementById('todoDashboard');
        if (!host || !state.lineId) return;

        host.innerHTML = `<div class="tab-dashboard-card muted">Đang tải dashboard TODO...</div>`;
        try {
            const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/work-summary`);
            const summary = data.todo || { total: 0, done: 0, pending: 0, cancel: 0 };
            const pct = _pct(summary.done, summary.total);
            const rows = _machineSummaryRows(data.machines || [], 'todo', 999);
            const segs = [
                { label: 'Hoàn thành', value: Number(summary.done || 0), color: '#22c55e' },
                { label: 'Đang chờ', value: Number(summary.pending || 0), color: '#f59e0b' },
            ];

            host.innerHTML = `
                <div class="tab-dashboard-grid">
                    <div class="tab-dashboard-card tab-dashboard-card-main">
                        <div class="tab-dashboard-title">DASHBOARD TODO LIST</div>
                        <div class="tab-dashboard-sub">Line: <b>${esc(data.lineId || state.lineId)}</b> · Số máy: <b>${Number(data.machineCount || 0)}</b></div>
                        <div class="tab-dashboard-main">
                            <canvas id="todoDashboardChart" width="150" height="150"></canvas>
                            <div class="tab-dashboard-kpis">
                                <div class="tab-dashboard-kpi-row"><span>Tổng công việc</span><b>${Number(summary.total || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Hoàn thành</span><b>${Number(summary.done || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Đang chờ</span><b>${Number(summary.pending || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Tỷ lệ hoàn thành</span><b>${pct}%</b></div>
                            </div>
                        </div>
                        ${dashboardLegendHtml(segs)}
                    </div>
                    <div class="tab-dashboard-card">
                        <div class="tab-dashboard-title">CHI TIẾT TODO THEO MÁY</div>
                        <div class="tab-dashboard-sub">Máy nào còn bao nhiêu TODO đang chờ trong line hiện tại.</div>
                        ${dashboardMachineRowsHtml(rows, 'todo')}
                    </div>
                </div>
            `;
            drawLineSummaryDonut(document.getElementById('todoDashboardChart'), segs);
        } catch (e) {
            host.innerHTML = `<div class="tab-dashboard-card" style="color:#fca5a5">Không tải được dashboard TODO: ${esc(e.message || String(e))}</div>`;
        }
    }

    async function refreshChecklistDashboard() {
        const host = document.getElementById('checklistDashboard');
        if (!host || !state.lineId) return;

        host.innerHTML = `<div class="tab-dashboard-card muted">Đang tải dashboard Checklist...</div>`;
        try {
            const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/work-summary`);
            const summary = data.checklist || { total: 0, done: 0, pending: 0, cancel: 0 };
            const pct = _pct(summary.done, summary.total);
            const rows = _machineSummaryRows(data.machines || [], 'checklist', 999);
            const segs = [
                { label: 'Hoàn thành', value: Number(summary.done || 0), color: '#22c55e' },
                { label: 'Đang chờ', value: Number(summary.pending || 0), color: '#f59e0b' },
                { label: 'Huỷ', value: Number(summary.cancel || 0), color: '#ef4444' },
            ];

            host.innerHTML = `
                <div class="tab-dashboard-grid">
                    <div class="tab-dashboard-card tab-dashboard-card-main">
                        <div class="tab-dashboard-title">DASHBOARD DANH SÁCH CÔNG VIỆC SX</div>
                        <div class="tab-dashboard-sub">Line: <b>${esc(data.lineId || state.lineId)}</b> · Số máy: <b>${Number(data.machineCount || 0)}</b></div>
                        <div class="tab-dashboard-main">
                            <canvas id="checklistDashboardChart" width="150" height="150"></canvas>
                            <div class="tab-dashboard-kpis">
                                <div class="tab-dashboard-kpi-row"><span>Tổng checklist</span><b>${Number(summary.total || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Hoàn thành</span><b>${Number(summary.done || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Đang chờ</span><b>${Number(summary.pending || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Huỷ</span><b>${Number(summary.cancel || 0)}</b></div>
                                <div class="tab-dashboard-kpi-row"><span>Tỷ lệ hoàn thành</span><b>${pct}%</b></div>
                            </div>
                        </div>
                        ${dashboardLegendHtml(segs)}
                    </div>
                    <div class="tab-dashboard-card">
                        <div class="tab-dashboard-title">CHI TIẾT CHECKLIST THEO MÁY</div>
                        <div class="tab-dashboard-sub">Máy nào có bao nhiêu công việc checklist, done/pending/huỷ ra sao.</div>
                        ${dashboardMachineRowsHtml(rows, 'checklist')}
                    </div>
                </div>
            `;
            drawLineSummaryDonut(document.getElementById('checklistDashboardChart'), segs);
        } catch (e) {
            host.innerHTML = `<div class="tab-dashboard-card" style="color:#fca5a5">Không tải được dashboard Checklist: ${esc(e.message || String(e))}</div>`;
        }
    }

    async function loadChecklistAssignees(area = '') {
        if (!isEditEnabled() || !state.lineId) {
            state.checklistAssignees = [];
            return state.checklistAssignees;
        }

        const areaNorm = String(area || '').trim();
        const params = new URLSearchParams();
        if (state.token) params.set('token', state.token);
        if (areaNorm) params.set('area', areaNorm);

        const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/checklist-assignees?${params.toString()}`);
        state.checklistAssignees = Array.isArray(data.users) ? data.users : [];
        return state.checklistAssignees;
    }

    function renderChecklistAssigneeOptions(selectEl, users, area = '') {
        if (!selectEl) return;

        const areaNorm = normalizeArea(area);
        let placeholder = 'Chọn nhân viên';
        if (areaNorm === 'DE') placeholder = 'Chọn nhân viên DE';
        if (areaNorm === 'Rot') placeholder = 'Chọn nhân viên KTV';

        selectEl.innerHTML = `<option value="">${placeholder}</option>`;

        const arr = Array.isArray(users) ? users : [];
        for (const u of arr) {
            const value = String(u.id || '').trim();
            if (!value) continue;

            const label = String(
                u.label ||
                `${u.id || ''} - ${u.fullName || ''} (${u.role || ''})`
            ).trim();

            selectEl.insertAdjacentHTML(
                'beforeend',
                `<option value="${esc(value)}">${esc(label)}</option>`
            );
        }
    }

    function normalizeArea(v) {
        const s = String(v || '').trim().toLowerCase();
        if (!s) return '';
        if (s.includes('fill')) return 'Filling';
        if (s === 'de' || s.includes(' de')) return 'DE';
        if (s.includes('rot')) return 'Rot';
        return String(v || '').trim();
    }

    function normalizeLineKey(v) {
        let s = String(v || '').trim().toLowerCase();
        if (!s) return '';
        s = s.replace(/^line_/i, '');
        s = s.replace(/^line/i, '');
        s = s.replace(/^l/i, '');
        s = s.replace(/^0+/, '');
        return s || '0';
    }

    function parseUserLineKeys(editor) {
        const set = new Set();

        const add = (x) => {
            const k = normalizeLineKey(x);
            if (k) set.add(k);
        };

        const rawLines = editor?.lines;

        if (typeof rawLines === 'number') {
            if (Number.isInteger(rawLines)) {
                add(String(rawLines));
            } else {
                // Excel có thể đọc "15,16" thành số 15.16
                const s = String(rawLines); // ví dụ "15.16"
                const parts = s.split('.');
                add(parts[0]); // 15

                const dec = String(parts[1] || '').replace(/0+$/g, '');
                if (dec) add(dec); // 16
            }
        } else {
            let s = String(rawLines || '').trim();

            // nhập kiểu "15.16" như list line => coi là "15,16"
            if (/^\s*\d+\.\d+\s*$/.test(s)) s = s.replace('.', ',');

            s.split(/[,\s;|/]+/g).filter(Boolean).forEach(add);
        }

        const role = String(editor?.role || '').toLowerCase();
        const m = role.match(/(?:^|_)(?:line|l)?0*([0-9]+)(?:$|_)/i);
        if (m && m[1]) add(m[1]);

        return set;
    }

    function userAreas(editor) {
        const set = new Set();
        const role = String(editor?.role || '').toLowerCase();
        const area = String(editor?.area || '').toLowerCase();

        const add = (txt) => {
            const a = normalizeArea(txt);
            if (a) set.add(a);
        };

        add(area);
        if (role.includes('de')) set.add('DE');
        if (role.includes('fill')) set.add('Filling');
        if (role.includes('rot')) set.add('Rot');

        return set;
    }

    function roleLower() {
        return String(state.editor?.role || '').toLowerCase();
    }

    function isSupervisorOrAdmin() {
        const role = roleLower();
        return role === 'supervisor' || role === 'admin';
    }

    function isShiftLeader() {
        const role = roleLower();
        return role === 'shift_leader' || role === 'truong_ca' || role === 'shiftleader';
    }

    function hasLineAccess(lineId) {
        if (isSupervisorOrAdmin()) return true;
        const keys = parseUserLineKeys(state.editor);
        if (!keys.size) return true;
        return keys.has(normalizeLineKey(lineId));
    }

    function canEditDocuments() {
        return isEditEnabled() && isSupervisorOrAdmin();
    }

    function canDeleteTodo() {
        return canEditDocuments();
    }

    function canManageTodo() {
        return canEditDocuments();
    }

    function canManageChecklist() {
        return isEditEnabled() && (isSupervisorOrAdmin() || isShiftLeader()) && hasLineAccess(state.lineId);
    }

    function canDoChecklistTask(task) {
        if (!isEditEnabled()) return false;
        if (isSupervisorOrAdmin()) return true;
        if (!hasLineAccess(task?.line || state.lineId)) return false;
        if (isShiftLeader()) return true;

        const areas = userAreas(state.editor);
        return areas.has(normalizeArea(task?.area || ''));
    }

    function canEvaluateFormatChange() {
        if (!isEditEnabled()) return false;
        if (isSupervisorOrAdmin()) return false;
        return hasLineAccess(state.lineId);
    }

    function canConfirmFormatChange() {
        if (!isEditEnabled()) return false;
        if (!isSupervisorOrAdmin()) return false;
        return hasLineAccess(state.lineId);
    }

    function formatChangeStatusMeta(status) {
        const s = String(status || '').trim().toLowerCase();
        if (s === 'pass') return { label: 'Đạt', cls: 'is-pass' };
        if (s === 'fail') return { label: 'Không đạt', cls: 'is-fail' };
        return { label: 'Chưa đánh giá', cls: 'is-pending' };
    }

    function todayYmd() {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    function isEditEnabled() {
        return !!state.token;
    }

    function ensureImagePreviewModal() {
        let modal = document.getElementById('imgPreviewModal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'imgPreviewModal';
        modal.className = 'img-preview-modal';
        modal.style.display = 'none';
        modal.innerHTML = `
      <div class="img-preview-backdrop" data-act="close-img-preview"></div>
      <div class="img-preview-dialog">
        <button type="button" class="img-preview-close" data-act="close-img-preview">✕</button>
        <img id="imgPreviewModalImage" class="img-preview-image" alt="Preview" />
      </div>
    `;

        modal.addEventListener('click', (ev) => {
            const act = ev.target?.getAttribute?.('data-act');
            if (act === 'close-img-preview') {
                closeImagePreview();
            }
        });

        document.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape') closeImagePreview();
        });

        document.body.appendChild(modal);
        return modal;
    }

    function openImagePreview(url) {
        const modal = ensureImagePreviewModal();
        const img = document.getElementById('imgPreviewModalImage');
        if (!img) return;

        img.src = String(url || '').trim();
        modal.style.display = 'flex';
        document.body.classList.add('img-preview-open');
    }

    function closeImagePreview() {
        const modal = document.getElementById('imgPreviewModal');
        const img = document.getElementById('imgPreviewModalImage');
        if (img) img.src = '';
        if (modal) modal.style.display = 'none';
        document.body.classList.remove('img-preview-open');
    }

    function renderThumbLinks(arr, opts = {}) {
        const list = Array.isArray(arr) ? arr : [];
        const clean = list.map(x => String(x || '').trim()).filter(Boolean);
        const large = !!opts.large;

        if (!clean.length) return '<span class="muted">(Không có ảnh)</span>';

        return `
      <div class="chk-thumb-list${large ? ' is-large' : ''}">
        ${clean.map((raw, i) => {
            const url = checklistImageUrl(raw);
            return `
              <button
                type="button"
                class="chk-thumb-btn${large ? ' is-large' : ''}"
                data-img-preview="${esc(url)}"
                title="Mở ảnh ${i + 1}"
              >
                <img
                  src="${esc(url)}"
                  alt="Ảnh ${i + 1}"
                  class="chk-thumb-img"
                  loading="lazy"
                  onerror="this.style.display='none'; this.parentNode.classList.add('is-broken'); this.parentNode.innerHTML='<span class=&quot;chk-thumb-fallback&quot;>Ảnh lỗi</span>';"
                />
              </button>
            `;
        }).join('')}
      </div>
    `;
    }

    function renderEditBadge() {
        const b = $('editBadge');
        if (!b) return;
        b.style.display = isEditEnabled() ? 'inline-flex' : 'none';
    }

    async function enableEdit() {
        const code = prompt('Nhập mã nhân viên (ID hoặc Username):');
        if (!code) return;

        const activeTab =
            document.querySelector('[data-tab-btn].primary')?.getAttribute('data-tab-btn') || 'todo';

        const r = await apiPost(`${API}/auth`, { employeeCode: code }, false);
        state.token = r.token;
        state.editor = r.user || null;
        renderEditBadge();

        if (state.lineId && state.machineId) {
            await renderMachine();
            document.querySelector(`[data-tab-btn="${activeTab}"]`)?.click();
        }

        alert('✅ Đã bật chế độ chỉnh sửa (hết hạn sau ~30 phút).');
    }

    async function disableEdit() {
        const activeTab =
            document.querySelector('[data-tab-btn].primary')?.getAttribute('data-tab-btn') || 'todo';

        state.token = '';
        state.editor = null;
        renderEditBadge();

        if (state.lineId && state.machineId) {
            await renderMachine();
            document.querySelector(`[data-tab-btn="${activeTab}"]`)?.click();
        }

        alert('Đã tắt chế độ chỉnh sửa.');
    }

    async function loadByCode(code) {
        const hit = await apiGet(`${API}/qr?code=${encodeURIComponent(code)}`);
        state.lineId = hit.lineId;
        state.machineId = hit.machineId;
        $('meta').innerHTML = `Line: <b>${esc(state.lineId)}</b> · Machine: <b>${esc(state.machineId)}</b>`;
        await renderMachine();
    }

    async function loadByLineMachine(lineId, machineId) {
        state.lineId = String(lineId || '').trim();
        state.machineId = String(machineId || '').trim();

        if (!state.lineId || !state.machineId) {
            throw new Error('Thiếu line hoặc machine trong URL');
        }

        $('meta').innerHTML = `Line: <b>${esc(state.lineId)}</b> · Machine: <b>${esc(state.machineId)}</b>`;
        await renderMachine();
    }

    function checklistDateOnly(v) {
        return String(v || '').trim().slice(0, 10);
    }

    function checklistTimeValue(v) {
        const s = checklistDateOnly(v);
        if (!s) return NaN;
        const t = Date.parse(`${s}T00:00:00`);
        return Number.isFinite(t) ? t : NaN;
    }

    function normalizeChecklistStatus(v) {
        const s = String(v || '').trim().toLowerCase();
        if (s === 'done') return 'done';
        if (s === 'cancel') return 'cancel';
        return 'pending';
    }

    function summarizeChecklistStatuses(tasks) {
        const list = Array.isArray(tasks) ? tasks : [];
        const out = { total: list.length, done: 0, pending: 0, cancel: 0 };

        for (const t of list) {
            const st = normalizeChecklistStatus(t?.status);
            if (st === 'done') out.done++;
            else if (st === 'cancel') out.cancel++;
            else out.pending++;
        }
        return out;
    }

    function checklistStatusMeta(statusKey) {
        const k = normalizeChecklistStatus(statusKey);
        if (k === 'done') return { key: 'done', label: 'Hoàn thành', color: '#22c55e' };
        if (k === 'cancel') return { key: 'cancel', label: 'Huỷ', color: '#ef4444' };
        return { key: 'pending', label: 'Đang chờ', color: '#f59e0b' };
    }

    function startOfWeek(d) {
        const x = new Date(d);
        const day = x.getDay();
        const diff = day === 0 ? -6 : 1 - day;
        x.setDate(x.getDate() + diff);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function startOfMonth(d) {
        const x = new Date(d);
        x.setDate(1);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function startOfQuarter(d) {
        const x = new Date(d);
        const m = x.getMonth();
        const qStart = Math.floor(m / 3) * 3;
        x.setMonth(qStart, 1);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function startOfYear(d) {
        const x = new Date(d);
        x.setMonth(0, 1);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function ymd(d) {
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    function buildDateRangeFromPreset(preset) {
        const now = new Date();
        const end = new Date(now);
        end.setHours(0, 0, 0, 0);

        let start = new Date(end);
        const p = String(preset || 'month').trim();

        if (p === 'week') start = startOfWeek(end);
        else if (p === 'month') start = startOfMonth(end);
        else if (p === 'quarter') start = startOfQuarter(end);
        else if (p === 'year') start = startOfYear(end);

        return {
            fromDate: ymd(start),
            toDate: ymd(end),
        };
    }

    function parseYmdToDate(s) {
        const v = String(s || '').trim();
        if (!v) return null;
        const d = new Date(`${v}T00:00:00`);
        return Number.isFinite(d.getTime()) ? d : null;
    }

    function endOfWeek(d) {
        const x = startOfWeek(d);
        x.setDate(x.getDate() + 6);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function endOfMonth(d) {
        const x = startOfMonth(d);
        x.setMonth(x.getMonth() + 1, 0);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function endOfQuarter(d) {
        const x = startOfQuarter(d);
        x.setMonth(x.getMonth() + 3, 0);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function endOfYear(d) {
        const x = startOfYear(d);
        x.setMonth(11, 31);
        x.setHours(0, 0, 0, 0);
        return x;
    }

    function weekNumberMonday(d) {
        const x = new Date(d);
        x.setHours(0, 0, 0, 0);
        x.setDate(x.getDate() + 4 - (x.getDay() || 7));
        const yearStart = new Date(x.getFullYear(), 0, 1);
        return Math.ceil((((x - yearStart) / 86400000) + 1) / 7);
    }

    function periodMetaFromDate(dateInput, preset) {
        const d = new Date(dateInput);
        d.setHours(0, 0, 0, 0);

        if (preset === 'week') {
            const from = startOfWeek(d);
            const to = endOfWeek(d);
            const weekNo = weekNumberMonday(d);
            const year = from.getFullYear();
            return {
                value: `${year}-W${String(weekNo).padStart(2, '0')}`,
                label: `Tuần ${weekNo}/${year} (${ymd(from)} → ${ymd(to)})`,
                fromDate: ymd(from),
                toDate: ymd(to),
                sortKey: `${year}${String(weekNo).padStart(2, '0')}`,
            };
        }

        if (preset === 'month') {
            const from = startOfMonth(d);
            const to = endOfMonth(d);
            const month = from.getMonth() + 1;
            const year = from.getFullYear();
            return {
                value: `${year}-${String(month).padStart(2, '0')}`,
                label: `Tháng ${String(month).padStart(2, '0')}/${year}`,
                fromDate: ymd(from),
                toDate: ymd(to),
                sortKey: `${year}${String(month).padStart(2, '0')}`,
            };
        }

        if (preset === 'quarter') {
            const from = startOfQuarter(d);
            const to = endOfQuarter(d);
            const quarter = Math.floor(from.getMonth() / 3) + 1;
            const year = from.getFullYear();
            return {
                value: `${year}-Q${quarter}`,
                label: `Quý ${quarter}/${year}`,
                fromDate: ymd(from),
                toDate: ymd(to),
                sortKey: `${year}${quarter}`,
            };
        }

        const from = startOfYear(d);
        const to = endOfYear(d);
        const year = from.getFullYear();
        return {
            value: `${year}`,
            label: `Năm ${year}`,
            fromDate: ymd(from),
            toDate: ymd(to),
            sortKey: `${year}`,
        };
    }

    function collectChecklistPeriodOptions(tasks, preset) {
        const map = new Map();
        const list = Array.isArray(tasks) ? tasks : [];

        for (const t of list) {
            const d = parseYmdToDate(t?.date);
            if (!d) continue;
            const meta = periodMetaFromDate(d, preset);
            if (!map.has(meta.value)) map.set(meta.value, meta);
        }

        // luôn thêm kỳ hiện tại để không bị rỗng dropdown
        const nowMeta = periodMetaFromDate(new Date(), preset);
        if (!map.has(nowMeta.value)) map.set(nowMeta.value, nowMeta);

        return Array.from(map.values()).sort((a, b) => String(b.sortKey).localeCompare(String(a.sortKey)));
    }

    function renderChecklistPeriodSelect(modal, analytics) {
        const preset = String(state.checklistChart.preset || 'month').trim();
        const wrap = modal.querySelector('#checkChartPeriodWrap');
        const labelEl = modal.querySelector('#checkChartPeriodLabel');
        const selectEl = modal.querySelector('#checkChartPeriodValue');

        if (!wrap || !labelEl || !selectEl) return;

        const isCustom = preset === 'custom';
        wrap.style.display = isCustom ? 'none' : '';

        if (isCustom) return;

        const labelMap = {
            week: 'Tuần',
            month: 'Tháng',
            quarter: 'Quý',
            year: 'Năm',
        };
        labelEl.textContent = labelMap[preset] || 'Kỳ';

        const options = collectChecklistPeriodOptions(analytics?.tasks || [], preset);
        selectEl.innerHTML = options.map((x) => `
        <option value="${esc(x.value)}">${esc(x.label)}</option>
    `).join('');

        let wanted = String(state.checklistChart.periodValue || '').trim();
        if (!wanted || !options.some(x => x.value === wanted)) {
            wanted = options[0]?.value || '';
        }

        state.checklistChart.periodValue = wanted;
        if (wanted) selectEl.value = wanted;

        const picked = options.find(x => x.value === wanted);
        if (picked) {
            state.checklistChart.fromDate = picked.fromDate;
            state.checklistChart.toDate = picked.toDate;
        }
    }

    function getIsoWeekStart(year, week) {
        const simple = new Date(year, 0, 4);
        const dow = simple.getDay() || 7;
        const monday = new Date(simple);
        monday.setDate(simple.getDate() - dow + 1 + (week - 1) * 7);
        monday.setHours(0, 0, 0, 0);
        return monday;
    }

    function addDays(dateObj, days) {
        const d = new Date(dateObj);
        d.setDate(d.getDate() + days);
        d.setHours(0, 0, 0, 0);
        return d;
    }

    function addMonths(dateObj, months) {
        const d = new Date(dateObj);
        d.setMonth(d.getMonth() + months, 1);
        d.setHours(0, 0, 0, 0);
        return d;
    }

    function getChecklistTableCurrentMeta(filter) {
        const mode = String(filter?.mode || 'month').trim();

        if (mode === 'custom') {
            const from = parseYmdToDate(filter?.fromDate);
            const to = parseYmdToDate(filter?.toDate);
            if (from && to) {
                return {
                    mode: 'custom',
                    fromDate: ymd(from),
                    toDate: ymd(to),
                    label: `${ymd(from)} → ${ymd(to)}`,
                };
            }
            const today = new Date();
            return {
                mode: 'custom',
                fromDate: ymd(today),
                toDate: ymd(today),
                label: ymd(today),
            };
        }

        const value = String(filter?.periodValue || '').trim();

        if (mode === 'week' && /^(\d{4})-W(\d{2})$/.test(value)) {
            const m = value.match(/^(\d{4})-W(\d{2})$/);
            const year = Number(m[1]);
            const week = Number(m[2]);
            const from = getIsoWeekStart(year, week);
            const to = addDays(from, 6);
            return {
                mode,
                value,
                fromDate: ymd(from),
                toDate: ymd(to),
                label: `Tuần ${week}/${year}`,
            };
        }

        if (mode === 'month' && /^(\d{4})-(\d{2})$/.test(value)) {
            const m = value.match(/^(\d{4})-(\d{2})$/);
            const year = Number(m[1]);
            const month = Number(m[2]);
            const from = new Date(year, month - 1, 1);
            const to = new Date(year, month, 0);
            from.setHours(0, 0, 0, 0);
            to.setHours(0, 0, 0, 0);
            return {
                mode,
                value,
                fromDate: ymd(from),
                toDate: ymd(to),
                label: `Tháng ${String(month).padStart(2, '0')}/${year}`,
            };
        }

        if (mode === 'quarter' && /^(\d{4})-Q([1-4])$/.test(value)) {
            const m = value.match(/^(\d{4})-Q([1-4])$/);
            const year = Number(m[1]);
            const quarter = Number(m[2]);
            const startMonth = (quarter - 1) * 3;
            const from = new Date(year, startMonth, 1);
            const to = new Date(year, startMonth + 3, 0);
            from.setHours(0, 0, 0, 0);
            to.setHours(0, 0, 0, 0);
            return {
                mode,
                value,
                fromDate: ymd(from),
                toDate: ymd(to),
                label: `Quý ${quarter}/${year}`,
            };
        }

        if (mode === 'year' && /^\d{4}$/.test(value)) {
            const year = Number(value);
            const from = new Date(year, 0, 1);
            const to = new Date(year, 11, 31);
            from.setHours(0, 0, 0, 0);
            to.setHours(0, 0, 0, 0);
            return {
                mode,
                value,
                fromDate: ymd(from),
                toDate: ymd(to),
                label: `Năm ${year}`,
            };
        }

        const now = new Date();
        const meta = periodMetaFromDate(now, mode === 'custom' ? 'month' : mode);
        return {
            mode,
            value: meta.value,
            fromDate: meta.fromDate,
            toDate: meta.toDate,
            label: meta.label,
        };
    }

    function parseChecklistTableRange(filter) {
        const mode = String(filter?.mode || 'month').trim();
        const value = String(filter?.periodValue || '').trim();

        if (mode === 'custom') {
            const fromDate = String(filter?.fromDate || '').trim();
            const toDate = String(filter?.toDate || '').trim();
            return {
                mode,
                label: fromDate && toDate ? `${fromDate} → ${toDate}` : 'Khoảng ngày tùy chọn',
                fromDate,
                toDate,
            };
        }

        if (mode === 'week') {
            let year = new Date().getFullYear();
            let week = weekNumberMonday(new Date());

            const m = value.match(/^(\d{4})-W(\d{2})$/);
            if (m) {
                year = Number(m[1]);
                week = Number(m[2]);
            }

            const from = getIsoWeekStart(year, week);
            const to = addDays(from, 6);

            return {
                mode,
                value: `${year}-W${String(week).padStart(2, '0')}`,
                label: `Tuần ${week}/${year}`,
                fromDate: ymd(from),
                toDate: ymd(to),
            };
        }

        if (mode === 'month') {
            let year = new Date().getFullYear();
            let month = new Date().getMonth() + 1;

            const m = value.match(/^(\d{4})-(\d{2})$/);
            if (m) {
                year = Number(m[1]);
                month = Number(m[2]);
            }

            const from = new Date(year, month - 1, 1);
            from.setHours(0, 0, 0, 0);
            const to = new Date(year, month, 0);
            to.setHours(0, 0, 0, 0);

            return {
                mode,
                value: `${year}-${String(month).padStart(2, '0')}`,
                label: `Tháng ${String(month).padStart(2, '0')}/${year}`,
                fromDate: ymd(from),
                toDate: ymd(to),
            };
        }

        if (mode === 'quarter') {
            let year = new Date().getFullYear();
            let quarter = Math.floor(new Date().getMonth() / 3) + 1;

            const m = value.match(/^(\d{4})-Q([1-4])$/);
            if (m) {
                year = Number(m[1]);
                quarter = Number(m[2]);
            }

            const startMonth = (quarter - 1) * 3;
            const from = new Date(year, startMonth, 1);
            from.setHours(0, 0, 0, 0);
            const to = new Date(year, startMonth + 3, 0);
            to.setHours(0, 0, 0, 0);

            return {
                mode,
                value: `${year}-Q${quarter}`,
                label: `Quý ${quarter}/${year}`,
                fromDate: ymd(from),
                toDate: ymd(to),
            };
        }

        let year = new Date().getFullYear();
        if (/^\d{4}$/.test(value)) year = Number(value);

        const from = new Date(year, 0, 1);
        from.setHours(0, 0, 0, 0);
        const to = new Date(year, 11, 31);
        to.setHours(0, 0, 0, 0);

        return {
            mode: 'year',
            value: `${year}`,
            label: `Năm ${year}`,
            fromDate: ymd(from),
            toDate: ymd(to),
        };
    }

    function shiftChecklistTableFilter(dir) {
        const f = state.checklistTableFilter || {};
        const mode = String(f.mode || 'month').trim();
        const step = Number(dir || 0);

        if (!step) return;

        if (mode === 'custom') {
            const from = parseYmdToDate(f.fromDate);
            const to = parseYmdToDate(f.toDate);

            if (!from || !to) return;

            // Mode "Ngày": lùi/tiến theo 1 ngày, không phải theo cả span
            state.checklistTableFilter.fromDate = ymd(addDays(from, step));
            state.checklistTableFilter.toDate = ymd(addDays(to, step));
            return;
        }

        const current = getChecklistTableCurrentMeta(f);

        if (mode === 'week') {
            const from = parseYmdToDate(current.fromDate);
            const shifted = addDays(from, 7 * step);
            const meta = periodMetaFromDate(shifted, 'week');
            state.checklistTableFilter.periodValue = meta.value;
            state.checklistTableFilter.fromDate = meta.fromDate;
            state.checklistTableFilter.toDate = meta.toDate;
            return;
        }

        if (mode === 'month') {
            const from = parseYmdToDate(current.fromDate);
            const shifted = addMonths(from, step);
            const meta = periodMetaFromDate(shifted, 'month');
            state.checklistTableFilter.periodValue = meta.value;
            state.checklistTableFilter.fromDate = meta.fromDate;
            state.checklistTableFilter.toDate = meta.toDate;
            return;
        }

        if (mode === 'quarter') {
            const from = parseYmdToDate(current.fromDate);
            const shifted = addMonths(from, 3 * step);
            const meta = periodMetaFromDate(shifted, 'quarter');
            state.checklistTableFilter.periodValue = meta.value;
            state.checklistTableFilter.fromDate = meta.fromDate;
            state.checklistTableFilter.toDate = meta.toDate;
            return;
        }

        if (mode === 'year') {
            const from = parseYmdToDate(current.fromDate);
            const shifted = new Date(from);
            shifted.setFullYear(shifted.getFullYear() + step);
            const meta = periodMetaFromDate(shifted, 'year');
            state.checklistTableFilter.periodValue = meta.value;
            state.checklistTableFilter.fromDate = meta.fromDate;
            state.checklistTableFilter.toDate = meta.toDate;
        }
    }

    function ensureChecklistTableFilterDefaults(tasks) {
        const filter = state.checklistTableFilter || (state.checklistTableFilter = {
            mode: 'month',
            periodValue: '',
            fromDate: '',
            toDate: '',
        });

        if (filter.mode === 'custom') {
            if (!filter.fromDate || !filter.toDate) {
                const list = Array.isArray(tasks) ? tasks : [];
                const dates = list.map(t => checklistDateOnly(t?.date)).filter(Boolean).sort();
                const today = ymd(new Date());
                filter.fromDate = dates[0] || today;
                filter.toDate = dates[dates.length - 1] || today;
            }
            return;
        }

        // Không ép reset periodValue chỉ vì kỳ đó chưa có task
        if (!filter.periodValue) {
            const meta = getChecklistTableCurrentMeta(filter);
            filter.periodValue = meta.value || '';
            filter.fromDate = meta.fromDate || '';
            filter.toDate = meta.toDate || '';
            return;
        }

        const current = getChecklistTableCurrentMeta(filter);
        filter.fromDate = current.fromDate || '';
        filter.toDate = current.toDate || '';
    }

    function filterChecklistTasksForMachineTable(tasks) {
        ensureChecklistTableFilterDefaults(tasks);

        const filter = state.checklistTableFilter;
        const range = parseChecklistTableRange(filter);

        return filterChecklistTasksByDate(
            Array.isArray(tasks) ? tasks : [],
            range.fromDate,
            range.toDate
        );
    }

    function renderChecklistTableFilterOptions(card, tasks) {
        if (!card) return;

        const toolbar = card.querySelector('.check-table-toolbar');
        const modeSelect = card.querySelector('#checklistTableMode');
        const periodWrap = card.querySelector('#checklistTablePeriodWrap');
        const periodLabel = card.querySelector('#checklistTablePeriodLabel');
        const periodSelect = card.querySelector('#checklistTablePeriodValue');
        const fromInput = card.querySelector('#checklistTableFrom');
        const toInput = card.querySelector('#checklistTableTo');

        if (!toolbar || !modeSelect || !periodWrap || !periodLabel || !periodSelect || !fromInput || !toInput) return;

        const filter = state.checklistTableFilter;
        const mode = String(filter.mode || 'month').trim();
        modeSelect.value = mode;

        if (mode === 'custom') {
            toolbar.classList.add('is-custom');
            periodWrap.style.display = 'none';

            fromInput.disabled = false;
            toInput.disabled = false;
            fromInput.value = filter.fromDate || '';
            toInput.value = filter.toDate || '';
            return;
        }

        toolbar.classList.remove('is-custom');
        periodWrap.style.display = '';

        fromInput.disabled = true;
        toInput.disabled = true;

        const labelMap = {
            week: 'Tuần',
            month: 'Tháng',
            quarter: 'Quý',
            year: 'Năm',
        };
        periodLabel.textContent = labelMap[mode] || 'Kỳ';

        const currentMeta = getChecklistTableCurrentMeta(filter);
        const options = collectChecklistPeriodOptions(tasks || [], mode);

        // luôn giữ kỳ đang chọn, kể cả kỳ đó chưa có task
        if (currentMeta?.value && !options.some(x => x.value === currentMeta.value)) {
            options.unshift({
                value: currentMeta.value,
                label: currentMeta.label,
                fromDate: currentMeta.fromDate,
                toDate: currentMeta.toDate,
                sortKey: `KEEP_${currentMeta.value}`,
            });
        }

        periodSelect.innerHTML = options.map(x => `
        <option value="${esc(x.value)}">${esc(x.label)}</option>
    `).join('');

        if (!filter.periodValue) {
            filter.periodValue = currentMeta.value || options[0]?.value || '';
        }

        if (filter.periodValue) periodSelect.value = filter.periodValue;

        const range = getChecklistTableCurrentMeta(filter);
        filter.fromDate = range.fromDate;
        filter.toDate = range.toDate;
        fromInput.value = range.fromDate || '';
        toInput.value = range.toDate || '';
    }

    function renderChecklistTableFilterSummary(card, allTasks, visibleTasks) {
        const kpi = card.querySelector('#checklistKpis');
        if (!kpi) return;

        const srcText = `${state.lineId}/Machines/${state.machineId}/checklists.xlsx`;
        const visibleDone = visibleTasks.filter(x => x.status === 'done').length;
        const visiblePending = visibleTasks.filter(x => x.status !== 'done').length;
        const range = parseChecklistTableRange(state.checklistTableFilter);

        kpi.innerHTML = `
        <span class="check-kpi-chip">Hiển thị: <b>${visibleTasks.length}</b>/<b>${allTasks.length}</b></span>
        <span class="check-kpi-chip">Hoàn thành: <b>${visibleDone}</b></span>
        <span class="check-kpi-chip">Đang chờ: <b>${visiblePending}</b></span>
        <span class="check-kpi-chip">Kỳ: <b>${esc(range.label || '-')}</b></span>
        <span class="check-kpi-src">Nguồn: ${esc(srcText)}</span>
    `;
    }

    function syncChecklistRangeInputsFromState(modal) {
        const fromInput = modal.querySelector('#checkChartFrom');
        const toInput = modal.querySelector('#checkChartTo');
        if (fromInput) fromInput.value = state.checklistChart.fromDate || '';
        if (toInput) toInput.value = state.checklistChart.toDate || '';
    }

    function filterChecklistTasksByDate(tasks, fromDate, toDate) {
        const list = Array.isArray(tasks) ? tasks : [];
        const fromTs = fromDate ? checklistTimeValue(fromDate) : NaN;
        const toTs = toDate ? checklistTimeValue(toDate) : NaN;

        return list.filter((t) => {
            const ts = checklistTimeValue(t?.date);
            if (!Number.isFinite(ts)) return false;
            if (Number.isFinite(fromTs) && ts < fromTs) return false;
            if (Number.isFinite(toTs) && ts > toTs) return false;
            return true;
        });
    }

    function aggregateByKey(tasks, keyGetter) {
        const map = new Map();
        for (const t of tasks || []) {
            const key = String(keyGetter(t) || '').trim() || '(Không xác định)';
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(t);
        }
        return Array.from(map.entries()).map(([key, items]) => ({
            key,
            items,
            ...summarizeChecklistStatuses(items),
            rate: items.length ? Math.round((items.filter(x => normalizeChecklistStatus(x.status) === 'done').length / items.length) * 100) : 0,
        }));
    }

    function drawChecklistDonut(canvas, summary, activeStatus) {
        if (!canvas) return [];
        const ctx = canvas.getContext('2d');
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const cssW = Math.max(240, Math.round(rect.width || 300));
        const cssH = Math.max(240, Math.round(rect.height || 300));

        canvas.width = cssW * dpr;
        canvas.height = cssH * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const items = [
            { ...checklistStatusMeta('done'), value: Number(summary?.done || 0) },
            { ...checklistStatusMeta('pending'), value: Number(summary?.pending || 0) },
            { ...checklistStatusMeta('cancel'), value: Number(summary?.cancel || 0) },
        ].filter(x => x.value > 0);

        const total = Math.max(1, Number(summary?.total || 0));
        const cx = cssW / 2;
        const cy = cssH / 2;
        const r = Math.min(cssW, cssH) * 0.28;
        const thickness = Math.max(18, Math.round(r * 0.38));

        let start = -Math.PI / 2;
        const hitZones = [];

        if (!items.length) {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.lineWidth = thickness;
            ctx.strokeStyle = '#e5e7eb';
            ctx.stroke();
        } else {
            for (const item of items) {
                const angle = (item.value / total) * Math.PI * 2;
                ctx.beginPath();
                ctx.arc(cx, cy, r, start, start + angle);
                ctx.lineWidth = thickness;
                ctx.strokeStyle = item.color;
                ctx.stroke();

                hitZones.push({
                    key: item.key,
                    start,
                    end: start + angle,
                });

                start += angle;
            }
        }

        ctx.fillStyle = '#0f172a';
        ctx.font = '700 26px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${summary?.total || 0}`, cx, cy - 8);

        ctx.fillStyle = '#64748b';
        ctx.font = '500 13px system-ui';
        ctx.fillText('Checklist', cx, cy + 20);

        const legendX = 18;
        let legendY = cssH - 72;
        for (const item of [
            { ...checklistStatusMeta('done'), value: Number(summary?.done || 0) },
            { ...checklistStatusMeta('pending'), value: Number(summary?.pending || 0) },
            { ...checklistStatusMeta('cancel'), value: Number(summary?.cancel || 0) },
        ]) {
            ctx.fillStyle = item.color;
            ctx.fillRect(legendX, legendY, 14, 14);
            ctx.fillStyle = '#0f172a';
            ctx.font = '600 12px system-ui';
            ctx.textAlign = 'left';
            ctx.fillText(`${item.label}: ${item.value}`, legendX + 22, legendY + 11);
            legendY += 22;
        }

        return hitZones;
    }

    function drawChecklistBars(canvas, rows, titleMode) {
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const cssW = Math.max(420, Math.round(rect.width || 640));
        const cssH = Math.max(260, Math.round(rect.height || 320));

        canvas.width = cssW * dpr;
        canvas.height = cssH * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const list = (rows || []).slice(0, 8);
        const left = 54;
        const right = cssW - 16;
        const top = 24;
        const bottom = cssH - 42;
        const width = right - left;
        const height = bottom - top;

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, top);
        ctx.lineTo(left, bottom);
        ctx.lineTo(right, bottom);
        ctx.stroke();

        for (let i = 0; i <= 5; i++) {
            const y = bottom - (height * i / 5);
            const val = Math.round(100 * i / 5);
            ctx.strokeStyle = '#e2e8f0';
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
            ctx.stroke();

            ctx.fillStyle = '#64748b';
            ctx.font = '11px system-ui';
            ctx.textAlign = 'right';
            ctx.fillText(`${val}%`, left - 6, y + 4);
        }

        if (!list.length) {
            ctx.fillStyle = '#94a3b8';
            ctx.font = '14px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText('Không có dữ liệu', cssW / 2, cssH / 2);
            return;
        }

        const gap = 14;
        const barW = Math.max(28, (width - gap * (list.length + 1)) / list.length);

        list.forEach((row, idx) => {
            const x = left + gap + idx * (barW + gap);
            const h = Math.round(height * (Number(row.rate || 0) / 100));
            const y = bottom - h;

            ctx.fillStyle = '#3b82f6';
            ctx.fillRect(x, y, barW, h);

            ctx.fillStyle = '#0f172a';
            ctx.font = '600 11px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText(`${Number(row.rate || 0)}%`, x + barW / 2, y - 6);

            const label = String(row.key || '').trim();
            const short = label.length > 12 ? `${label.slice(0, 12)}…` : label;
            ctx.fillStyle = '#334155';
            ctx.font = '11px system-ui';
            ctx.save();
            ctx.translate(x + barW / 2, bottom + 14);
            ctx.rotate(-0.35);
            ctx.fillText(short, 0, 0);
            ctx.restore();
        });
    }

    function drawChecklistTrend(canvas, tasks, preset) {
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const cssW = Math.max(520, Math.round(rect.width || 720));
        const cssH = Math.max(260, Math.round(rect.height || 320));

        canvas.width = cssW * dpr;
        canvas.height = cssH * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const buckets = new Map();

        const makeKey = (t) => {
            const d = checklistDateOnly(t?.date);
            if (!d) return '';
            if (preset === 'year') return d.slice(0, 7);
            if (preset === 'quarter') return d.slice(0, 7);
            return d;
        };

        for (const t of tasks || []) {
            const key = makeKey(t);
            if (!key) continue;
            if (!buckets.has(key)) buckets.set(key, { key, total: 0, done: 0 });
            const x = buckets.get(key);
            x.total++;
            if (normalizeChecklistStatus(t.status) === 'done') x.done++;
        }

        const rows = Array.from(buckets.values())
            .sort((a, b) => String(a.key).localeCompare(String(b.key)))
            .map(x => ({
                key: x.key,
                rate: x.total ? Math.round((x.done / x.total) * 100) : 0,
            }));

        const left = 50;
        const right = cssW - 16;
        const top = 24;
        const bottom = cssH - 38;
        const width = right - left;
        const height = bottom - top;

        ctx.strokeStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(left, top);
        ctx.lineTo(left, bottom);
        ctx.lineTo(right, bottom);
        ctx.stroke();

        if (!rows.length) {
            ctx.fillStyle = '#94a3b8';
            ctx.font = '14px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText('Không có dữ liệu xu hướng', cssW / 2, cssH / 2);
            return;
        }

        const stepX = rows.length === 1 ? 0 : width / (rows.length - 1);

        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.beginPath();

        rows.forEach((row, i) => {
            const x = left + stepX * i;
            const y = bottom - (height * row.rate / 100);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();

        rows.forEach((row, i) => {
            const x = left + stepX * i;
            const y = bottom - (height * row.rate / 100);

            ctx.fillStyle = '#2563eb';
            ctx.beginPath();
            ctx.arc(x, y, 4, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#0f172a';
            ctx.font = '600 11px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText(`${row.rate}%`, x, y - 10);

            ctx.fillStyle = '#475569';
            ctx.font = '11px system-ui';
            ctx.fillText(row.key, x, bottom + 16);
        });
    }

    async function loadChecklistAnalytics(forceReload = false) {
        if (!isEditEnabled()) throw new Error('Cần bật quyền chỉnh sửa để xem đồ thị checklist');
        if (!state.lineId) throw new Error('Thiếu line hiện tại');

        if (!forceReload &&
            state.checklistAnalytics.loaded &&
            state.checklistAnalytics.lineId === state.lineId) {
            return state.checklistAnalytics;
        }

        const params = new URLSearchParams();
        if (state.token) params.set('token', state.token);

        const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/checklist-analytics?${params.toString()}`);

        state.checklistAnalytics = {
            loaded: true,
            lineId: String(data.lineId || state.lineId).trim(),
            tasks: Array.isArray(data.tasks) ? data.tasks : [],
            employees: Array.isArray(data.employees) ? data.employees : [],
            machines: Array.isArray(data.machines) ? data.machines : [],
        };

        return state.checklistAnalytics;
    }

    function ensureChecklistChartModal() {
        let modal = document.getElementById('checklistChartModal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'checklistChartModal';
        modal.className = 'img-preview-modal';
        modal.style.display = 'none';
        modal.innerHTML = `
      <div class="img-preview-backdrop" data-act="close-check-chart"></div>

      <div class="check-chart-dialog">
        <div class="check-chart-header">
          <div>
            <div class="check-chart-header-title">Phân tích Danh sách kiểm tra</div>
            <div class="check-chart-header-sub">Line hiện tại: <b id="checkChartLineText"></b></div>
          </div>
          <button type="button" class="check-chart-close" data-act="close-check-chart">✕</button>
        </div>

        <div class="check-chart-content">
          <div class="check-chart-tabs">
            <button type="button" data-chart-tab="employee" class="primary">Nhân viên</button>
            <button type="button" data-chart-tab="line">Line</button>
          </div>

          <div class="check-chart-filter-grid">
            <div class="check-chart-filter-item">
              <label>Chu kỳ</label>
              <select id="checkChartPreset">
                <option value="week">Tuần</option>
                <option value="month" selected>Tháng</option>
                <option value="quarter">Quý</option>
                <option value="year">Năm</option>
                <option value="custom">Tùy chọn</option>
              </select>
            </div>

            <div class="check-chart-filter-item" id="checkChartPeriodWrap">
              <label id="checkChartPeriodLabel">Tháng</label>
              <select id="checkChartPeriodValue"></select>
            </div>

            <div class="check-chart-filter-item" id="checkChartEmployeeWrap">
              <label>Nhân viên</label>
              <select id="checkChartEmployee"></select>
            </div>

            <div class="check-chart-filter-item" id="checkChartMachineWrap" style="display:none">
              <label>Máy trong line</label>
              <select id="checkChartMachine"></select>
            </div>

            <div class="check-chart-filter-item">
              <label>Trạng thái</label>
              <select id="checkChartStatus">
                <option value="">Tất cả</option>
                <option value="done">Hoàn thành</option>
                <option value="pending">Đang chờ</option>
                <option value="cancel">Huỷ</option>
              </select>
            </div>

            <div class="check-chart-filter-item check-chart-filter-item-actions">
              <button type="button" class="primary" id="checkChartApply">Áp dụng</button>
              <button type="button" id="checkChartReset">Reset</button>
            </div>
          </div>

          <div class="check-chart-range-grid">
            <div class="check-chart-filter-item">
              <label>Từ ngày</label>
              <input type="date" id="checkChartFrom" />
            </div>

            <div class="check-chart-filter-item">
              <label>Đến ngày</label>
              <input type="date" id="checkChartTo" />
            </div>
          </div>

          <div id="checkChartKpis"></div>

          <div class="check-chart-grid">
            <div class="check-chart-card">
              <div class="check-chart-card-title">Trạng thái</div>
              <canvas id="checkChartDonut" style="width:100%;height:320px"></canvas>
            </div>

            <div class="check-chart-card">
              <div id="checkChartBarTitle" class="check-chart-card-title">So sánh</div>
              <canvas id="checkChartBar" style="width:100%;height:320px"></canvas>
            </div>
          </div>

          <div class="check-chart-card check-chart-card-block">
            <div id="checkChartTrendTitle" class="check-chart-card-title">Xu hướng theo thời gian</div>
            <canvas id="checkChartTrend" style="width:100%;height:320px"></canvas>
          </div>

          <div class="check-chart-card check-chart-card-block">
            <div id="checkChartTableTitle" class="check-chart-card-title">Backlog cần theo dõi</div>
            <div id="checkChartTableWrap"></div>
          </div>
        </div>
      </div>
    `;

        modal.addEventListener('click', (ev) => {
            const act = ev.target?.getAttribute?.('data-act');
            if (act === 'close-check-chart') {
                modal.style.display = 'none';
                document.body.classList.remove('img-preview-open');
            }
        });

        document.body.appendChild(modal);
        return modal;
    }

    function checklistChartTaskPassesStatus(task) {
        const active = String(state.checklistChart.activeStatus || '').trim();
        if (!active) return true;
        return normalizeChecklistStatus(task?.status) === active;
    }

    function buildChecklistChartTable(tasks, mode) {
        const rows = (tasks || []).filter(t => normalizeChecklistStatus(t.status) !== 'done');
        if (!rows.length) {
            return `<div class="muted">Không có backlog trong khoảng thời gian đã chọn.</div>`;
        }

        const header = mode === 'employee'
            ? `<tr><th>Ngày</th><th>Máy</th><th>Khu vực</th><th>Nội dung</th><th>Trạng thái</th></tr>`
            : `<tr><th>Ngày</th><th>Nhân viên</th><th>Khu vực</th><th>Nội dung</th><th>Trạng thái</th></tr>`;

        const body = rows.slice(0, 50).map(t => `
        <tr>
          <td>${esc(t.date || '')}</td>
          <td>${esc(mode === 'employee' ? (t.machineName || t.machineId || '-') : (t.assigneeName || t.assigneeId || '-'))}</td>
          <td>${esc(t.area || '-')}</td>
          <td>${esc(t.content || '')}</td>
          <td>${esc(checklistStatusMeta(t.status).label)}</td>
        </tr>
    `).join('');

        return `
      <div style="overflow:auto">
        <table class="check-table">
          <thead>${header}</thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    `;
    }

    function renderChecklistChartSelectors(modal, analytics) {
        const employeeSelect = modal.querySelector('#checkChartEmployee');
        const machineSelect = modal.querySelector('#checkChartMachine');

        if (employeeSelect) {
            employeeSelect.innerHTML = `<option value="">Chọn nhân viên</option>` + (analytics.employees || []).map(e => `
          <option value="${esc(e.id || '')}">${esc(e.fullName || e.id || '')}${e.role ? ` (${esc(e.role)})` : ''}</option>
        `).join('');

            if (state.checklistChart.employeeId) {
                employeeSelect.value = state.checklistChart.employeeId;
            }
        }

        if (machineSelect) {
            machineSelect.innerHTML = `<option value="">Tất cả máy trong line</option>` + (analytics.machines || []).map(m => `
          <option value="${esc(m.id || '')}">${esc(m.name || m.id || '')}</option>
        `).join('');

            if (state.checklistChart.machineId) {
                machineSelect.value = state.checklistChart.machineId;
            }
        }
    }

    function renderChecklistChartKpis(box, summary, extra = {}) {
        if (!box) return;
        const rate = summary.total ? Math.round((summary.done / summary.total) * 100) : 0;

        const chips = [
            ['Tổng checklist', summary.total],
            ['Hoàn thành', summary.done],
            ['Đang chờ', summary.pending],
            ['Huỷ', summary.cancel],
            ['Tỷ lệ hoàn thành', `${rate}%`],
        ];

        if (extra.machineCount != null) chips.push(['Số máy', extra.machineCount]);
        if (extra.employeeCount != null) chips.push(['Số nhân viên', extra.employeeCount]);

        box.className = 'check-chart-kpis-grid';
        box.innerHTML = chips.map(([label, value]) => `
  <div class="check-chart-kpi-card">
    <div class="label">${esc(label)}</div>
    <div class="value">${esc(value)}</div>
  </div>
`).join('');
    }

    function checklistFilteredTasksForCurrentChart(analytics) {
        const base = Array.isArray(analytics?.tasks) ? analytics.tasks : [];
        const tasksByDate = filterChecklistTasksByDate(
            base,
            state.checklistChart.fromDate,
            state.checklistChart.toDate
        ).filter(checklistChartTaskPassesStatus);

        if (state.checklistChart.tab === 'employee') {
            const empId = String(state.checklistChart.employeeId || '').trim();
            return empId
                ? tasksByDate.filter(t => String(t.assigneeId || '').trim() === empId)
                : [];
        }

        const machineId = String(state.checklistChart.machineId || '').trim();
        return machineId
            ? tasksByDate.filter(t => String(t.machineId || '').trim() === machineId)
            : tasksByDate;
    }

    function renderChecklistChartModal(modal, analytics) {
        const tab = String(state.checklistChart.tab || 'employee').trim();
        const tasks = checklistFilteredTasksForCurrentChart(analytics);
        const summary = summarizeChecklistStatuses(tasks);

        const employeeWrap = modal.querySelector('#checkChartEmployeeWrap');
        const machineWrap = modal.querySelector('#checkChartMachineWrap');

        if (employeeWrap) employeeWrap.style.display = tab === 'employee' ? '' : 'none';
        if (machineWrap) machineWrap.style.display = tab === 'line' ? '' : 'none';

        modal.querySelectorAll('[data-chart-tab]').forEach(btn => {
            const on = btn.getAttribute('data-chart-tab') === tab;
            btn.classList.toggle('primary', on);
        });

        const titleLine = modal.querySelector('#checkChartLineText');
        if (titleLine) titleLine.textContent = state.lineId || '';

        const summaryExtra = tab === 'employee'
            ? { machineCount: new Set(tasks.map(t => String(t.machineId || '').trim()).filter(Boolean)).size }
            : { employeeCount: new Set(tasks.map(t => String(t.assigneeId || '').trim()).filter(Boolean)).size };

        renderChecklistChartKpis(modal.querySelector('#checkChartKpis'), summary, summaryExtra);

        drawChecklistDonut(modal.querySelector('#checkChartDonut'), summary, state.checklistChart.activeStatus);

        if (tab === 'employee') {
            const groupedByMachine = aggregateByKey(tasks, t => t.machineName || t.machineId || '(Không rõ máy)');
            modal.querySelector('#checkChartBarTitle').textContent = 'Tỷ lệ hoàn thành theo máy của nhân viên';
            drawChecklistBars(modal.querySelector('#checkChartBar'), groupedByMachine, 'machine');
            modal.querySelector('#checkChartTrendTitle').textContent = 'Xu hướng hoàn thành của nhân viên theo thời gian';
            modal.querySelector('#checkChartTableTitle').textContent = 'Checklist tồn của nhân viên';
            modal.querySelector('#checkChartTableWrap').innerHTML = buildChecklistChartTable(tasks, 'employee');
        } else {
            const allLineTasks = filterChecklistTasksByDate(
                analytics.tasks || [],
                state.checklistChart.fromDate,
                state.checklistChart.toDate
            ).filter(checklistChartTaskPassesStatus);

            const groupedByMachine = aggregateByKey(
                allLineTasks,
                t => t.machineName || t.machineId || '(Không rõ máy)'
            );

            modal.querySelector('#checkChartBarTitle').textContent = 'So sánh tỷ lệ hoàn thành giữa các máy trong line';
            drawChecklistBars(modal.querySelector('#checkChartBar'), groupedByMachine, 'line');

            modal.querySelector('#checkChartTrendTitle').textContent = state.checklistChart.machineId
                ? 'Xu hướng của máy đang chọn'
                : 'Xu hướng của toàn line';

            modal.querySelector('#checkChartTableTitle').textContent = state.checklistChart.machineId
                ? 'Checklist tồn của máy đang chọn'
                : 'Checklist tồn của toàn line';

            modal.querySelector('#checkChartTableWrap').innerHTML = buildChecklistChartTable(tasks, 'line');
        }

        drawChecklistTrend(
            modal.querySelector('#checkChartTrend'),
            tasks,
            state.checklistChart.preset
        );
    }

    async function openChecklistChartModal() {
        try {
            const modal = ensureChecklistChartModal();
            const analytics = await loadChecklistAnalytics(false);

            if (!state.checklistChart.fromDate || !state.checklistChart.toDate) {
                const range = buildDateRangeFromPreset(state.checklistChart.preset || 'month');
                state.checklistChart.fromDate = range.fromDate;
                state.checklistChart.toDate = range.toDate;
            }

            renderChecklistChartSelectors(modal, analytics);

            const presetSelect = modal.querySelector('#checkChartPreset');
            const periodSelect = modal.querySelector('#checkChartPeriodValue');
            const fromInput = modal.querySelector('#checkChartFrom');
            const toInput = modal.querySelector('#checkChartTo');
            const statusSelect = modal.querySelector('#checkChartStatus');
            const employeeSelect = modal.querySelector('#checkChartEmployee');
            const machineSelect = modal.querySelector('#checkChartMachine');
            const applyBtn = modal.querySelector('#checkChartApply');
            const resetBtn = modal.querySelector('#checkChartReset');

            if (presetSelect) presetSelect.value = state.checklistChart.preset || 'month';
            if (statusSelect) statusSelect.value = state.checklistChart.activeStatus || '';
            if (employeeSelect) employeeSelect.value = state.checklistChart.employeeId || '';
            if (machineSelect) machineSelect.value = state.checklistChart.machineId || '';

            const syncPresetUi = () => {
                const preset = String(presetSelect?.value || 'month').trim();
                const isCustom = preset === 'custom';

                state.checklistChart.preset = preset;

                renderChecklistPeriodSelect(modal, analytics);
                syncChecklistRangeInputsFromState(modal);

                if (fromInput) fromInput.disabled = !isCustom;
                if (toInput) toInput.disabled = !isCustom;
            };

            const applyStateFromInputs = () => {
                state.checklistChart.preset = String(presetSelect?.value || 'month').trim();
                state.checklistChart.activeStatus = String(statusSelect?.value || '').trim();
                state.checklistChart.employeeId = String(employeeSelect?.value || '').trim();
                state.checklistChart.machineId = String(machineSelect?.value || '').trim();

                if (state.checklistChart.preset === 'custom') {
                    state.checklistChart.periodValue = '';
                    state.checklistChart.fromDate = String(fromInput?.value || '').trim();
                    state.checklistChart.toDate = String(toInput?.value || '').trim();
                } else {
                    const pickedValue = String(periodSelect?.value || '').trim();
                    state.checklistChart.periodValue = pickedValue;

                    const options = collectChecklistPeriodOptions(analytics?.tasks || [], state.checklistChart.preset);
                    const picked = options.find(x => x.value === pickedValue) || options[0];

                    if (picked) {
                        state.checklistChart.fromDate = picked.fromDate;
                        state.checklistChart.toDate = picked.toDate;
                    } else {
                        const range = buildDateRangeFromPreset(state.checklistChart.preset);
                        state.checklistChart.fromDate = range.fromDate;
                        state.checklistChart.toDate = range.toDate;
                    }

                    syncChecklistRangeInputsFromState(modal);
                }
            };

            modal.querySelectorAll('[data-chart-tab]').forEach(btn => {
                btn.onclick = () => {
                    state.checklistChart.tab = btn.getAttribute('data-chart-tab') || 'employee';
                    renderChecklistChartSelectors(modal, analytics);
                    if (employeeSelect) employeeSelect.value = state.checklistChart.employeeId || '';
                    if (machineSelect) machineSelect.value = state.checklistChart.machineId || '';
                    renderChecklistChartModal(modal, analytics);
                };
            });

            if (presetSelect) {
                presetSelect.onchange = () => {
                    state.checklistChart.preset = String(presetSelect.value || 'month').trim();
                    if (state.checklistChart.preset !== 'custom') {
                        state.checklistChart.periodValue = '';
                    }
                    syncPresetUi();
                    applyStateFromInputs();
                    renderChecklistChartModal(modal, analytics);
                };
            }

            if (periodSelect) {
                periodSelect.onchange = () => {
                    applyStateFromInputs();
                    renderChecklistChartModal(modal, analytics);
                };
            }

            if (statusSelect) {
                statusSelect.onchange = () => {
                    applyStateFromInputs();
                    renderChecklistChartModal(modal, analytics);
                };
            }

            if (employeeSelect) {
                employeeSelect.onchange = () => {
                    applyStateFromInputs();
                    renderChecklistChartModal(modal, analytics);
                };
            }

            if (machineSelect) {
                machineSelect.onchange = () => {
                    applyStateFromInputs();
                    renderChecklistChartModal(modal, analytics);
                };
            }

            const applyHandler = () => {
                applyStateFromInputs();
                renderChecklistChartModal(modal, analytics);
            };

            const resetHandler = () => {
                state.checklistChart = {
                    tab: state.checklistChart.tab || 'employee',
                    preset: 'month',
                    periodValue: '',
                    fromDate: '',
                    toDate: '',
                    activeStatus: '',
                    employeeId: '',
                    machineId: '',
                };

                renderChecklistChartSelectors(modal, analytics);

                if (presetSelect) presetSelect.value = 'month';
                if (statusSelect) statusSelect.value = '';
                if (employeeSelect) employeeSelect.value = '';
                if (machineSelect) machineSelect.value = '';

                syncPresetUi();
                applyStateFromInputs();
                renderChecklistChartModal(modal, analytics);
            };

            if (applyBtn) applyBtn.onclick = applyHandler;
            if (resetBtn) resetBtn.onclick = resetHandler;

            syncPresetUi();
            applyStateFromInputs();
            renderChecklistChartModal(modal, analytics);

            modal.style.display = 'flex';
            document.body.classList.add('img-preview-open');
        } catch (e) {
            console.error('[checklist chart]', e);
            alert(e?.message || String(e) || 'Không mở được đồ thị checklist');
        }
    }

    async function renderChecklistCard(parent) {
        if (!parent) return;

        const card = document.createElement('div');
        card.className = 'card checklist-shell';
        card.id = 'checklistCard';
        card.innerHTML = `
        <div class="check-head">
            <div>
                <div class="check-title">CHECKLIST</div>
                <div class="muted check-sub" id="checklistKpis">(Chưa tải)</div>
            </div>

            <div class="check-head-actions">
                <button id="checklistChartBtn">Phân Tích Checklist</button>
            </div>
        </div>

        <div class="check-table-toolbar">
            <div class="check-table-filter-item check-table-filter-item-mode">
                <label>Hiển thị theo</label>
                <div class="check-table-control-wrap">
                    <select id="checklistTableMode" class="check-table-control">
                        <option value="custom">Ngày</option>
                        <option value="week">Tuần</option>
                        <option value="month" selected>Tháng</option>
                        <option value="quarter">Quý</option>
                        <option value="year">Năm</option>
                    </select>
                </div>
            </div>

            <div class="check-table-filter-item check-table-filter-item-period" id="checklistTablePeriodWrap">
                <label id="checklistTablePeriodLabel">Tháng</label>
                <div class="check-table-control-wrap">
                    <select id="checklistTablePeriodValue" class="check-table-control"></select>
                </div>
            </div>

            <div class="check-table-filter-item check-table-filter-item-nav">
                <label>&nbsp;</label>
                <button
                    type="button"
                    id="checklistPrevBtn"
                    class="check-nav-icon-btn"
                    aria-label="Lùi kỳ trước"
                    title="Lùi kỳ trước"
                >
                    <span aria-hidden="true">◀</span>
                </button>
            </div>

            <div class="check-table-filter-item check-table-filter-item-date">
                <label>Từ ngày</label>
                <div class="check-table-control-wrap">
                    <input id="checklistTableFrom" class="check-table-control" type="date" />
                </div>
            </div>

            <div class="check-table-filter-item check-table-filter-item-date">
                <label>Đến ngày</label>
                <div class="check-table-control-wrap">
                    <input id="checklistTableTo" class="check-table-control" type="date" />
                </div>
            </div>

            <div class="check-table-filter-item check-table-filter-item-nav">
                <label>&nbsp;</label>
                <button
                    type="button"
                    id="checklistNextBtn"
                    class="check-nav-icon-btn"
                    aria-label="Tiến kỳ sau"
                    title="Tiến kỳ sau"
                >
                    <span aria-hidden="true">▶</span>
                </button>
            </div>
        </div>

        <div id="checklistEditor" class="check-editor" style="display:none">
            <div class="check-form-grid">
                <div class="check-field">
                    <label>Ngày</label>
                    <input id="chkDate" type="date" />  
                </div>

                <div class="check-field">
                    <label>Khu vực</label>
                    <select id="chkArea">
                        <option value="">Chọn khu vực</option>
                        <option value="DE">DE</option>
                        <option value="Rot">Rot</option>
                    </select>
                </div>

                <div class="check-field">
                    <label>Giao cho mã NV</label>
                    <select id="chkAssignee">
                        <option value="">Chọn mã nhân viên DE / KTV</option>
                    </select>
                </div>

                <div class="check-field check-field-machine">
                    <label>Máy</label>
                    <input id="chkMachineName" type="text" placeholder="Thông tin máy" readonly />
                </div>
            </div>

            <div class="check-form-grid check-form-grid-2" style="margin-top:10px">
                <div class="check-field">
                    <label>Nội dung checklist</label>
                    <input id="chkContent" type="text" placeholder="Nhập nội dung checklist..." />
                </div>

                <div class="check-field">
                    <label>Ảnh đính kèm</label>
                    <input id="chkTaskImages" type="file" multiple accept="image/*" />
                </div>
            </div>

            <div class="check-actions">
                <button class="primary" id="chkAddBtn">+ Add checklist</button>
            </div>
        </div>

        <div class="check-table-wrap">
            <table class="check-table">
                <thead>
                    <tr>
                        <th>Ngày</th>
                        <th>Người giao</th>
                        <th>Người nhận</th>
                        <th>Máy</th>
                        <th>Khu vực</th>
                        <th>Nội dung</th>
                        <th>Ảnh</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                    </tr>
                </thead>
                <tbody id="checklistTbody">
                    <tr><td colspan="9" class="muted" style="padding:12px">Đang tải...</td></tr>
                </tbody>
            </table>
        </div>
    `;

        parent.appendChild(card);

        const editor = card.querySelector('#checklistEditor');
        editor.style.display = canManageChecklist() ? '' : 'none';

        const areaSelect = card.querySelector('#chkArea');
        const assigneeSelect = card.querySelector('#chkAssignee');

        if (editor.style.display !== 'none' && areaSelect && assigneeSelect) {
            const syncAssigneesByArea = async () => {
                const areaValue = String(areaSelect.value || '').trim();

                if (!areaValue) {
                    state.checklistAssignees = [];
                    renderChecklistAssigneeOptions(assigneeSelect, [], '');
                    return;
                }

                try {
                    const users = await loadChecklistAssignees(areaValue);
                    renderChecklistAssigneeOptions(assigneeSelect, users, areaValue);
                } catch (e) {
                    assigneeSelect.innerHTML = `<option value="">Không tải được danh sách mã NV</option>`;
                }
            };

            areaSelect.addEventListener('change', async () => {
                assigneeSelect.value = '';
                await syncAssigneesByArea();
            });

            renderChecklistAssigneeOptions(assigneeSelect, [], '');
        }

        const inpDate = card.querySelector('#chkDate');
        if (inpDate && !inpDate.value) {
            const d = new Date();
            const p = (n) => String(n).padStart(2, '0');
            inpDate.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
        }

        const machineNameInput = card.querySelector('#chkMachineName');
        if (machineNameInput) {
            machineNameInput.value = state.machineId || '';
            machineNameInput.title = 'Checklist đang lưu riêng cho máy này';
        }

        card.querySelector('#checklistChartBtn')?.addEventListener('click', async () => {
            try {
                await openChecklistChartModal();
            } catch (e) {
                console.error('[checklist chart]', e);
                alert(e?.message || String(e) || 'Không mở được đồ thị checklist');
            }
        });

        card.querySelector('#checklistTableMode')?.addEventListener('change', async (ev) => {
            state.checklistTableFilter.mode = String(ev.target?.value || 'month').trim();
            state.checklistTableFilter.periodValue = '';
            await refreshChecklistCard();
        });

        card.querySelector('#checklistTablePeriodValue')?.addEventListener('change', async (ev) => {
            state.checklistTableFilter.periodValue = String(ev.target?.value || '').trim();
            await refreshChecklistCard();
        });

        card.querySelector('#checklistTableFrom')?.addEventListener('change', async (ev) => {
            state.checklistTableFilter.fromDate = String(ev.target?.value || '').trim();
            if (state.checklistTableFilter.mode === 'custom') {
                await refreshChecklistCard();
            }
        });

        card.querySelector('#checklistTableTo')?.addEventListener('change', async (ev) => {
            state.checklistTableFilter.toDate = String(ev.target?.value || '').trim();
            if (state.checklistTableFilter.mode === 'custom') {
                await refreshChecklistCard();
            }
        });

        card.querySelector('#checklistPrevBtn')?.addEventListener('click', async () => {
            shiftChecklistTableFilter(-1);
            await refreshChecklistCard();
        });

        card.querySelector('#checklistNextBtn')?.addEventListener('click', async () => {
            shiftChecklistTableFilter(1);
            await refreshChecklistCard();
        });

        card.querySelector('#chkAddBtn')?.addEventListener('click', async () => {
            try {
                const areaValue = String(card.querySelector('#chkArea')?.value || '').trim();
                const assigneeId = String(card.querySelector('#chkAssignee')?.value || '').trim();

                if (!areaValue) return alert('Hãy chọn khu vực trước');

                const fd = new FormData();
                fd.append('date', String(card.querySelector('#chkDate')?.value || '').trim());
                fd.append('area', areaValue);

                if (assigneeId) {
                    fd.append('assigneeId', assigneeId);
                }

                fd.append('content', String(card.querySelector('#chkContent')?.value || '').trim());
                fd.append('machineName', String(card.querySelector('#chkMachineName')?.value || '').trim());

                const files = card.querySelector('#chkTaskImages')?.files || [];
                for (const f of files) fd.append('taskImages', f);

                await apiPost(
                    `${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/checklist/add`,
                    fd,
                    true
                );

                card.querySelector('#chkContent').value = '';
                card.querySelector('#chkTaskImages').value = '';
                if (card.querySelector('#chkArea')) card.querySelector('#chkArea').value = '';
                if (card.querySelector('#chkAssignee')) {
                    card.querySelector('#chkAssignee').value = '';
                    renderChecklistAssigneeOptions(card.querySelector('#chkAssignee'), [], '');
                }
                await refreshChecklistCard();
            } catch (e) {
                alert(e.message || String(e));
            }
        });

        await refreshChecklistCard();
    }

    async function refreshChecklistCard() {
        const card = document.getElementById('checklistCard');
        if (!card || !state.lineId || !state.machineId) return;

        const data = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/checklist`);

        const tasks = Array.isArray(data.tasks) ? data.tasks : [];
        state.checklistTasks = tasks;
        if (state.activeSideDashboard === 'checklist') {
            refreshLineWorkSummary('checklist').catch(() => { });
        }

        ensureChecklistTableFilterDefaults(tasks);
        renderChecklistTableFilterOptions(card, tasks);

        const visibleTasks = filterChecklistTasksForMachineTable(tasks);
        renderChecklistTableFilterSummary(card, tasks, visibleTasks);

        const tb = card.querySelector('#checklistTbody');
        tb.innerHTML = '';

        if (!visibleTasks.length) {
            tb.innerHTML = `<tr><td colspan="9" class="muted" style="padding:10px">Không có checklist trong khoảng thời gian đã chọn</td></tr>`;
            return;
        }

        for (const t of visibleTasks) {
            const tr = document.createElement('tr');
            tr.style.borderTop = '1px solid rgba(148,163,184,.15)';

            const statusHtml = t.status === 'done'
                ? `<span class="pill" style="border-color:#16a34a;color:#86efac">Hoàn Thành</span>`
                : `<span class="pill" style="border-color:#f59e0b;color:#fde68a">Đang Chờ</span>`;

            let actionHtml = `<span class="muted">-</span>`;

            if (t.status !== 'done' && canDoChecklistTask(t)) {
                actionHtml = `
              <div class="row" style="gap:6px">
                <input type="file" data-done-files="${esc(t.id)}" multiple accept="image/*" style="max-width:180px">
                <button class="primary" data-done-id="${esc(t.id)}">Hoàn thành</button>
              </div>
            `;
            } else if (t.status === 'done') {
                actionHtml = `
                <div class="check-done-box">
                    <div class="muted"><b>Hoàn thành bởi:</b> ${esc(t.doneByName || t.doneById || '')}</div>
                    <div class="muted">${esc(t.doneAt || '')}</div>
                    <div class="check-proof-box">${renderThumbLinks(t.doneEvidence)}</div>
                </div>
            `;
            }

            if (canManageChecklist()) {
                actionHtml += ` <button data-del-id="${esc(t.id)}" style="margin-left:6px">Xóa</button>`;
            }

            const assigneeText = String(t.assigneeName || t.assigneeId || '').trim();

            tr.innerHTML = `
            <td class="check-td check-date">${esc(t.date || '')}</td>
            <td class="check-td">${esc(t.assignerName || t.assignerId || '')}</td>
            <td class="check-td">${esc(assigneeText || '-')}</td>
            <td class="check-td">${esc(t.machineName || t.machineId || '')}</td>
            <td class="check-td"><span class="pill">${esc(t.area || '')}</span></td>
            <td class="check-td check-content">${esc(t.content || '')}</td>
            <td class="check-td">
                <div class="check-thumb-cell">${renderThumbLinks(t.taskImages)}</div>
            </td>
            <td class="check-td">${statusHtml}</td>
            <td class="check-td">
                <div class="check-action-stack">${actionHtml}</div>
            </td>
        `;

            tb.appendChild(tr);
        }

        tb.querySelectorAll('[data-done-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                try {
                    const id = String(btn.getAttribute('data-done-id') || '').trim();
                    const fileInput = tb.querySelector(`[data-done-files="${CSS.escape(id)}"]`);
                    const files = fileInput?.files || [];
                    if (!files.length) return alert('Khi hoàn thành checklist phải chọn ít nhất 1 ảnh bằng chứng');

                    const fd = new FormData();
                    fd.append('id', id);
                    for (const f of files) fd.append('doneEvidence', f);

                    await apiPost(
                        `${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/checklist/done`,
                        fd,
                        true
                    );
                    await refreshChecklistCard();
                } catch (e) {
                    alert(e.message || String(e));
                }
            });
        });

        tb.querySelectorAll('[data-del-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = String(btn.getAttribute('data-del-id') || '').trim();
                if (!id) return;
                if (!confirm('Xóa checklist này?')) return;

                try {
                    await apiPost(
                        `${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/checklist/delete`,
                        { id },
                        false
                    );
                    await refreshChecklistCard();
                } catch (e) {
                    alert(e.message || String(e));
                }
            });
        });

        tb.querySelectorAll('[data-img-preview]').forEach((el) => {
            el.addEventListener('click', (ev) => {
                ev.preventDefault();
                const url = String(el.getAttribute('data-img-preview') || '').trim();
                if (url) openImagePreview(url);
            });
        });
    }

    async function exportFormatChangeExcel() {
        const card = document.getElementById('formatChangeCard');
        if (!card || !state.lineId || !state.machineId) return;

        if (!isEditEnabled()) {
            alert('Hãy bật quyền chỉnh sửa bằng mã nhân viên để xuất file Excel.');
            return;
        }

        const date = String(card.querySelector('#formatDate')?.value || '').trim() || todayYmd();
        const url = `${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/format-change/export`;

        const headers = {
            'Content-Type': 'application/json'
        };
        if (state.token) headers['x-qr-edit-token'] = state.token;

        const r = await fetch(url, {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify({ date })
        });

        if (!r.ok) {
            let msg = 'Xuất Excel thất bại';
            try {
                const j = await r.json();
                msg = j.error || msg;
            } catch (_) { }
            throw new Error(msg);
        }

        const blob = await r.blob();

        let filename = `Doi_Format_${state.lineId}_${date}.xlsx`;
        const cd = r.headers.get('content-disposition') || '';

        const mStar = cd.match(/filename\*=UTF-8''([^;]+)/i);
        const mPlain = cd.match(/filename="?([^";]+)"?/i);

        if (mStar?.[1]) {
            try { filename = decodeURIComponent(mStar[1]); } catch (_) { }
        } else if (mPlain?.[1]) {
            filename = mPlain[1];
        }

        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();

        setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
    }

    async function renderFormatChangeCard(parent) {
        if (!parent) return;

        const card = document.createElement('div');
        card.className = 'card checklist-shell format-shell';
        card.id = 'formatChangeCard';
        card.innerHTML = `
      <div class="format-header">
        <div class="format-title-wrap">
          <div class="check-title">DANH MỤC CÔNG VIỆC THAY ĐỔI FORMAT</div>
          <div id="formatChangeKpis" class="format-kpis">(Chưa tải)</div>
        </div>

        <div class="format-head-actions">
            <div class="check-field" style="min-width:160px">
                <label>Ngày</label>
                <input id="formatDate" type="date" />
            </div>
            <button class="primary" id="formatLoadBtn">Mở / Tạo theo ngày</button>
            <button id="formatExportBtn">Xuất Excel</button>
        </div>
      </div>

      <div id="formatChangeList" class="format-list">
        <div class="format-empty">Đang tải dữ liệu...</div>
      </div>
    `;

        parent.appendChild(card);

        const dateInput = card.querySelector('#formatDate');
        if (dateInput && !dateInput.value) dateInput.value = todayYmd();

        card.querySelector('#formatLoadBtn')?.addEventListener('click', async () => {
            try {
                await refreshFormatChangeCard(true);
            } catch (e) {
                alert(e.message || String(e));
            }
        });

        card.querySelector('#formatExportBtn')?.addEventListener('click', async () => {
            try {
                await exportFormatChangeExcel();
            } catch (e) {
                alert(e.message || String(e));
            }
        });

        await refreshFormatChangeCard(false);
    }

    async function refreshFormatChangeCard(autoEnsureIfMissing) {
        const card = document.getElementById('formatChangeCard');
        if (!card || !state.lineId || !state.machineId) return;

        const date = String(card.querySelector('#formatDate')?.value || '').trim() || todayYmd();
        const baseUrl = `${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/format-change`;

        let data = await apiGet(`${baseUrl}?date=${encodeURIComponent(date)}`);

        if (!data.exists && autoEnsureIfMissing && isEditEnabled()) {
            data = await apiPost(`${baseUrl}/ensure`, { date }, false);
        }

        const kpi = card.querySelector('#formatChangeKpis');
        const list = card.querySelector('#formatChangeList');
        if (!kpi || !list) {
            console.error('Format Change UI chưa render đúng cấu trúc.');
            return;
        }
        if (!data.exists) {
            if (kpi) {
                kpi.innerHTML = `
                <span class="check-kpi-chip">Ngày: <b>${esc(date)}</b></span>
                <span class="check-kpi-chip">Trạng thái: <b>Chưa có bản ghi</b></span>
                <span class="format-source">${esc(`Line ${state.lineId} chưa tạo danh mục đổi format cho ngày này`)}</span>
            `;
            }

            list.innerHTML = `
            <div class="format-empty">
                <div class="format-empty-title">Chưa có bản cho ngày ${esc(date)}</div>
                <div class="muted">
                    ${isEditEnabled()
                    ? 'Bấm "Mở / Tạo theo ngày" để tạo mới từ template của line.'
                    : 'Hãy bật quyền chỉnh sửa bằng mã nhân viên để tạo mới từ template của line.'}
                </div>
            </div>
        `;
            return;
        }

        const items = Array.isArray(data.items) ? data.items : [];

        if (kpi) {
            kpi.innerHTML = `
            <span class="check-kpi-chip">Tổng: <b>${data.total || 0}</b></span>
            <span class="check-kpi-chip">Đã đánh giá: <b>${data.evaluated || 0}</b></span>
            <span class="check-kpi-chip">Đã xác nhận: <b>${data.confirmed || 0}</b></span>
            <span class="check-kpi-chip">Đạt: <b>${data.pass || 0}</b></span>
            <span class="check-kpi-chip">Không đạt: <b>${data.fail || 0}</b></span>
            <span class="format-source">${esc(data.templateSource || '')}</span>
        `;
        }

        list.innerHTML = '';
        if (!items.length) {
            list.innerHTML = `<div class="format-empty">Template không có dòng dữ liệu</div>`;
            return;
        }

        for (const item of items) {
            const itemEl = document.createElement('article');
            itemEl.className = 'format-item';

            const meta = formatChangeStatusMeta(item.evaluationStatus);
            const draft = canEvaluateFormatChange() ? getFormatDraft(item) : null;
            const currentSavedImages = draft ? draft.keptSavedImages : (Array.isArray(item.evaluationImages) ? item.evaluationImages : []);
            const evalImagesHtml = renderThumbLinks(currentSavedImages, { large: true });
            const templateImagesHtml = renderThumbLinks(item.templateImages, { large: true });

            let noteHtml = `
            <div class="format-note-stack">
                <div>
                    <div class="format-section-label">Ghi chú mẫu</div>
                    <div class="format-template-note-box">
                        ${item.templateNote ? esc(item.templateNote) : '<span class="muted">-</span>'}
                    </div>
                </div>

                <div>
                    <div class="format-section-label">Ghi chú người làm</div>
                    <div class="format-note">
                        ${item.workerNote ? esc(item.workerNote) : '<span class="muted">(Chưa có ghi chú)</span>'}
                    </div>
                </div>
            </div>
        `;

            if (canEvaluateFormatChange()) {
                noteHtml = `
                <div class="format-note-stack">
                    <div>
                        <div class="format-section-label">Ghi chú mẫu</div>
                        <div class="format-template-note-box">
                            ${item.templateNote ? esc(item.templateNote) : '<span class="muted">-</span>'}
                        </div>
                    </div>

                    <div>
                        <div class="format-section-label">Ghi chú người làm</div>
                        <textarea data-format-worker-note="${esc(item.id)}" placeholder="Nhập ghi chú cho mục này...">${esc(item.workerNote || '')}</textarea>
                    </div>
                </div>
            `;
            }

            let evalHtml = `
            <div class="format-eval-view">
                <div class="format-status-row">
                    <span class="pill ${meta.cls}">${esc(meta.label)}</span>
                    ${item.confirmed
                    ? `<span class="pill is-pass">Đã xác nhận</span>`
                    : `<span class="pill is-pending">Chưa xác nhận</span>`}
                </div>

                <div>
                    <div class="format-section-label">Nhận xét đánh giá</div>
                    <div class="format-note">
                        ${item.evaluationNote ? esc(item.evaluationNote) : '<span class="muted">(Chưa có nhận xét đánh giá)</span>'}
                    </div>
                </div>

                <div>
                <div class="format-section-label">Ảnh đánh giá</div>
                <input type="file" data-format-files="${esc(item.id)}" multiple accept="image/*" />
                <div class="muted" style="font-size:12px; margin-top:6px">Có thể chọn nhiều ảnh</div>

                <div class="check-thumb-cell" style="margin-top:10px">
                    <div class="format-preview-block">
                        <div class="format-section-label" style="margin-bottom:6px">Ảnh đã lưu</div>
                        <div data-format-saved-preview="${esc(item.id)}">
                            ${evalImagesHtml || '<span class="muted">(Không có ảnh)</span>'}
                        </div>
                    </div>

                    <div class="format-preview-block" style="margin-top:12px">
                        <div class="format-section-label" style="margin-bottom:6px">Ảnh mới vừa chọn</div>
                        <div data-format-local-preview="${esc(item.id)}">
                            <span class="muted">(Chưa chọn ảnh mới)</span>
                        </div>
                    </div>
                </div>
            </div>

                ${item.evaluatedByName || item.evaluatedAt
                    ? `<div class="format-meta-line">Đánh giá bởi <b>${esc(item.evaluatedByName || item.evaluatedById || '')}</b>${item.evaluatedAt ? ` · ${esc(item.evaluatedAt)}` : ''}</div>`
                    : ''
                }
            </div>
        `;

            if (canEvaluateFormatChange()) {
                evalHtml = `
                <div class="format-eval-editor">
                    <div class="format-status-row">
                        <select data-format-status="${esc(item.id)}">
                            <option value="">Chọn đánh giá</option>
                            <option value="pass" ${item.evaluationStatus === 'pass' ? 'selected' : ''}>Đạt</option>
                            <option value="fail" ${item.evaluationStatus === 'fail' ? 'selected' : ''}>Không đạt</option>
                        </select>
                    </div>

                    <div>
                        <div class="format-section-label">Nhận xét đánh giá</div>
                        <textarea data-format-note="${esc(item.id)}" placeholder="Nhập nhận xét đánh giá...">${esc(item.evaluationNote || '')}</textarea>
                    </div>

                    <div>
                        <div class="format-section-label">Ảnh đánh giá</div>
                        <input type="file" data-format-files="${esc(item.id)}" multiple accept="image/*" />
                        <div class="muted" style="font-size:12px; margin-top:6px">Có thể chọn nhiều ảnh</div>

                        <div class="check-thumb-cell" style="margin-top:10px">
                            <div class="format-preview-block">
                                <div class="format-section-label" style="margin-bottom:6px">Ảnh đã lưu</div>
                                <div data-format-saved-preview="${esc(item.id)}">
                                    ${draft ? renderFormatSavedThumbs(draft.keptSavedImages, item.id) : (evalImagesHtml || '<span class="muted">(Không có ảnh)</span>')}
                                </div>
                            </div>

                            <div class="format-preview-block" style="margin-top:12px">
                                <div class="format-section-label" style="margin-bottom:6px">Ảnh mới vừa chọn</div>
                                <div data-format-local-preview="${esc(item.id)}">
                                    ${draft ? renderFormatLocalThumbs(draft.newFiles, item.id) : '<span class="muted">(Chưa chọn ảnh mới)</span>'}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="format-action-row">
                        <button class="primary" data-format-save="${esc(item.id)}">Lưu đánh giá</button>
                    </div>

                    ${item.evaluatedByName || item.evaluatedAt
                        ? `<div class="format-meta-line">Lần gần nhất: <b>${esc(item.evaluatedByName || item.evaluatedById || '')}</b>${item.evaluatedAt ? ` · ${esc(item.evaluatedAt)}` : ''}</div>`
                        : ''
                    }
                </div>
            `;
            }

            let confirmHtml = `
            <div class="format-confirm-box">
                ${item.confirmed
                    ? `
                    <span class="pill is-pass">Đã xác nhận hoàn thiện</span>
                    <div class="format-meta-line"><b>${esc(item.confirmedByName || item.confirmedById || '')}</b>${item.confirmedAt ? ` · ${esc(item.confirmedAt)}` : ''}</div>
                    `
                    : `<span class="muted">Chưa có xác nhận hoàn thiện</span>`
                }
            </div>
        `;

            if (!item.confirmed && canConfirmFormatChange() && item.evaluationStatus) {
                confirmHtml = `
                <div class="format-confirm-box">
                    <div class="format-meta-line">Đã có đánh giá: <b>${esc(meta.label)}</b></div>
                    <button class="primary" data-format-confirm="${esc(item.id)}">Xác nhận hoàn thiện</button>
                </div>
            `;
            }

            itemEl.innerHTML = `
            <div class="format-item-head">
                <div class="format-item-title-wrap">
                    <div class="format-item-no">${esc(item.stt || '')}</div>
                    <div class="format-item-title-box">
                        <div class="format-item-title">${esc(item.changePoint || '')}</div>
                        <div class="format-item-sub">Mục thay đổi format</div>
                    </div>
                </div>

                <div class="format-item-badges">
                    <span class="pill ${meta.cls}">${esc(meta.label)}</span>
                    ${item.confirmed
                    ? `<span class="pill is-pass">Đã xác nhận</span>`
                    : `<span class="pill is-pending">Chưa xác nhận</span>`}
                </div>
            </div>

            <div class="format-item-grid">
                <section class="format-panel">
                    <div class="format-section-label">Hình ảnh mẫu</div>
                    <div class="check-thumb-cell format-visual-box">
                        ${templateImagesHtml || '<span class="muted">(Không có ảnh mẫu)</span>'}
                    </div>

                    <div style="margin-top:12px">
                        <div class="format-section-label">Tiêu chuẩn đánh giá</div>
                        <div class="format-standard-box">${item.standard ? esc(item.standard) : '<span class="muted">-</span>'}</div>
                    </div>
                </section>

                <section class="format-panel">
                    ${noteHtml}
                </section>

                <section class="format-panel">
                    ${evalHtml}
                    <div class="format-confirm-wrap">
                        ${confirmHtml}
                    </div>
                </section>
            </div>
        `;

            itemEl.querySelectorAll('[data-img-preview]').forEach((node) => {
                node.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    const url = node.getAttribute('data-img-preview') || '';
                    if (url) openImagePreview(url);
                });
            });

            const formatFileInput = itemEl.querySelector(`[data-format-files="${CSS.escape(String(item.id))}"]`);
            const formatSavedPreview = itemEl.querySelector(`[data-format-saved-preview="${CSS.escape(String(item.id))}"]`);
            const formatLocalPreview = itemEl.querySelector(`[data-format-local-preview="${CSS.escape(String(item.id))}"]`);

            function bindFormatImagePreviewClicks(root) {
                root?.querySelectorAll('[data-img-preview]').forEach((node) => {
                    node.addEventListener('click', (ev) => {
                        ev.preventDefault();
                        const url = node.getAttribute('data-img-preview') || '';
                        if (url) openImagePreview(url);
                    });
                });

                root?.querySelectorAll('[data-local-preview]').forEach((node) => {
                    node.addEventListener('click', (ev) => {
                        ev.preventDefault();
                        const img = node.querySelector('img');
                        const url = img?.getAttribute('src') || node.getAttribute('data-local-preview') || '';
                        if (url) openImagePreview(url);
                    });
                });
            }

            function rerenderFormatDraftImages() {
                if (!draft) return;

                if (formatSavedPreview) {
                    formatSavedPreview.innerHTML = renderFormatSavedThumbs(draft.keptSavedImages, item.id);
                }

                if (formatLocalPreview) {
                    formatLocalPreview.innerHTML = renderFormatLocalThumbs(draft.newFiles, item.id);
                }

                bindFormatImagePreviewClicks(formatSavedPreview);
                bindFormatImagePreviewClicks(formatLocalPreview);

                itemEl.querySelectorAll(`[data-format-remove-saved="${CSS.escape(String(item.id))}"]`).forEach((btn) => {
                    btn.onclick = (ev) => {
                        ev.preventDefault();
                        const idx = Number(btn.getAttribute('data-format-index') || -1);
                        if (idx < 0) return;
                        draft.keptSavedImages.splice(idx, 1);
                        rerenderFormatDraftImages();
                    };
                });

                itemEl.querySelectorAll(`[data-format-remove-local="${CSS.escape(String(item.id))}"]`).forEach((btn) => {
                    btn.onclick = (ev) => {
                        ev.preventDefault();
                        const idx = Number(btn.getAttribute('data-format-index') || -1);
                        if (idx < 0) return;
                        draft.newFiles.splice(idx, 1);
                        syncFormatInputFiles(formatFileInput, draft.newFiles);
                        rerenderFormatDraftImages();
                    };
                });
            }

            if (draft && formatFileInput) {
                syncFormatInputFiles(formatFileInput, draft.newFiles);
                rerenderFormatDraftImages();
            }

            formatFileInput?.addEventListener('change', () => {
                if (!draft) return;
                draft.newFiles = Array.from(formatFileInput.files || []).filter(f => String(f.type || '').startsWith('image/'));
                syncFormatInputFiles(formatFileInput, draft.newFiles);
                rerenderFormatDraftImages();
            });

            itemEl.querySelector(`[data-format-save="${CSS.escape(String(item.id))}"]`)?.addEventListener('click', async () => {
                try {
                    const statusEl = itemEl.querySelector(`[data-format-status="${CSS.escape(String(item.id))}"]`);
                    const workerNoteEl = itemEl.querySelector(`[data-format-worker-note="${CSS.escape(String(item.id))}"]`);
                    const noteEl = itemEl.querySelector(`[data-format-note="${CSS.escape(String(item.id))}"]`);
                    const fileEl = itemEl.querySelector(`[data-format-files="${CSS.escape(String(item.id))}"]`);

                    const status = String(statusEl?.value || '').trim();
                    const workerNote = String(workerNoteEl?.value || '').trim();
                    const note = String(noteEl?.value || '').trim();

                    if (!status) return alert('Hãy chọn đánh giá Đạt hoặc Không đạt');

                    const fd = new FormData();
                    fd.append('date', date);
                    fd.append('id', item.id);
                    fd.append('workerNote', workerNote);
                    fd.append('evaluationStatus', status);
                    fd.append('evaluationNote', note);

                    const files = draft ? draft.newFiles : Array.from(fileEl?.files || []);
                    const keepSavedImages = draft ? draft.keptSavedImages : (Array.isArray(item.evaluationImages) ? item.evaluationImages : []);

                    fd.append('keepEvaluationImages', JSON.stringify(keepSavedImages));

                    for (const f of files) fd.append('evaluationImages', f);

                    await apiPost(`${baseUrl}/evaluate`, fd, true);
                    clearFormatDraft(item.id);
                    await refreshFormatChangeCard(false);
                } catch (e) {
                    alert(e.message || String(e));
                }
            });

            itemEl.querySelector(`[data-format-confirm="${CSS.escape(String(item.id))}"]`)?.addEventListener('click', async () => {
                try {
                    await apiPost(`${baseUrl}/confirm`, { date, id: item.id }, false);
                    await refreshFormatChangeCard(false);
                } catch (e) {
                    alert(e.message || String(e));
                }
            });

            list.appendChild(itemEl);
        }
    }

    async function renderMachine() {
        const box = $('content');
        if (!box) return;
        box.innerHTML = '';

        if (!state.lineId || !state.machineId) {
            hideLineWorkSummary();
            return;
        }

        state.activeSideDashboard = 'todo';
        await refreshLineWorkSummary('todo');

        const tabsCard = document.createElement('div');
        tabsCard.className = 'card';
        tabsCard.innerHTML = `
        <div class="row" style="gap:8px; margin-bottom:12px">
            <button class="primary" data-tab-btn="todo">TODO LIST</button>
            <button data-tab-btn="checklist">DANH SÁCH KIỂM TRA</button>
            <button data-tab-btn="formatChange">ĐỔI FORMAT</button>
        </div>
        <div id="tabTodoPane"></div>
        <div id="tabChecklistPane" style="display:none"></div>
        <div id="tabFormatChangePane" style="display:none"></div>
        `;
        box.appendChild(tabsCard);
        const detailsWrap = document.createElement('div');
        detailsWrap.id = 'qrDetailCardsWrap';
        box.appendChild(detailsWrap);
        const todoPane = tabsCard.querySelector('#tabTodoPane');
        const checklistPane = tabsCard.querySelector('#tabChecklistPane');
        const formatChangePane = tabsCard.querySelector('#tabFormatChangePane');

        const setTab = (name) => {
            const btnTodo = tabsCard.querySelector('[data-tab-btn="todo"]');
            const btnChecklist = tabsCard.querySelector('[data-tab-btn="checklist"]');
            const btnFormatChange = tabsCard.querySelector('[data-tab-btn="formatChange"]');

            todoPane.style.display = name === 'todo' ? '' : 'none';
            checklistPane.style.display = name === 'checklist' ? '' : 'none';
            formatChangePane.style.display = name === 'formatChange' ? '' : 'none';

            // Ẩn phần thông tin máy khi ở checklist, giữ logic cũ của bạn
            detailsWrap.style.display = name === 'checklist' ? 'none' : '';

            btnTodo.classList.toggle('primary', name === 'todo');
            btnChecklist.classList.toggle('primary', name === 'checklist');
            btnFormatChange.classList.toggle('primary', name === 'formatChange');

            // Side-dashboard theo từng tab
            if (name === 'todo') {
                state.activeSideDashboard = 'todo';
                refreshLineWorkSummary('todo').catch(() => { });
            } else if (name === 'checklist') {
                state.activeSideDashboard = 'checklist';
                refreshLineWorkSummary('checklist').catch(() => { });
            } else {
                state.activeSideDashboard = 'formatChange';
                hideLineWorkSummary();
            }
        };

        tabsCard.querySelector('[data-tab-btn="todo"]')?.addEventListener('click', () => setTab('todo'));
        tabsCard.querySelector('[data-tab-btn="checklist"]')?.addEventListener('click', () => setTab('checklist'));
        tabsCard.querySelector('[data-tab-btn="formatChange"]')?.addEventListener('click', () => setTab('formatChange'));

        await renderTodoCard(todoPane);
        await renderChecklistCard(checklistPane);
        await renderFormatChangeCard(formatChangePane);

        const details = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/details`);
        const list = details.details || [];

        for (const d of list) {
            const card = document.createElement('div');
            card.className = 'card detail';

            card.innerHTML = `
            <div class="row lm-acc-head" data-act="toggle-detail" style="align-items:flex-start; cursor:pointer">
                <div class="lm-acc-left" style="min-width:220px; display:flex; gap:10px; align-items:flex-start">
                <span class="lm-caret" data-caret="1">▶</span>
                <div>
                    <h3 style="margin:0 0 6px 0">${esc(prettyTitle(d.id, d.name))}</h3>
                    ${d.description ? `<div class="muted">${esc(d.description)}</div>` : ''}
                </div>
                </div>
                <div class="right"></div>
            </div>

            <div class="lm-acc-body" style="display:none">
                <div class="entries" id="entries_${esc(d.id)}"><div class="muted">Chưa tải</div></div>
            </div>
            `;

            const right = card.querySelector('.right');
            if (right) {
                if (canEditDocuments()) {
                    const inp = document.createElement('input');
                    inp.type = 'file';
                    inp.style.maxWidth = '260px';

                    const btn = document.createElement('button');
                    btn.className = 'primary';
                    btn.textContent = 'Upload';

                    btn.addEventListener('click', async (ev) => {
                        ev.stopPropagation();
                        if (!inp.files || !inp.files[0]) return alert('Chọn file trước');
                        try {
                            const fd = new FormData();
                            fd.append('file', inp.files[0]);
                            await apiPost(
                                `${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/details/${encodeURIComponent(d.id)}/upload`,
                                fd,
                                true
                            );
                            inp.value = '';
                            await renderDetailEntries(d.id);
                            alert('✅ Upload xong');
                        } catch (e) {
                            alert(e.message || String(e));
                        }
                    });

                    right.appendChild(inp);
                    right.appendChild(btn);
                } else {
                    right.innerHTML = '<span class="muted">(Chỉ xem tài liệu)</span>';
                }
            }

            const head = card.querySelector('[data-act="toggle-detail"]');
            const body = card.querySelector('.lm-acc-body');
            const caret = card.querySelector('.lm-caret');

            let loaded = false;
            head?.addEventListener('click', async () => {
                const isOpen = body.style.display !== 'none';
                body.style.display = isOpen ? 'none' : 'block';
                if (caret) caret.textContent = isOpen ? '▶' : '▼';

                if (!isOpen && !loaded) {
                    loaded = true;
                    await renderDetailEntries(d.id);
                }
            });

            detailsWrap.appendChild(card);
        }
    }

    async function renderDetailEntries(detailId) {
        const box = document.getElementById(`entries_${detailId}`);
        if (!box) return;
        box.innerHTML = '<div class="muted">Đang tải...</div>';

        try {
            const r = await apiGet(`${API}/lines/${encodeURIComponent(state.lineId)}/machines/${encodeURIComponent(state.machineId)}/details/${encodeURIComponent(detailId)}/files`);
            const entries = r.entries || [];
            if (!entries.length) {
                box.innerHTML = '<div class="muted">(Trống)</div>';
                return;
            }

            box.innerHTML = '';
            for (const e of entries) {
                const row = document.createElement('div');
                row.className = 'entry';
                if (e.type === 'dir') {
                    row.innerHTML = `
                        <div>📁 <b>${esc(e.name)}</b> <span class="pill">folder</span></div>
                        <div class="muted">Folder con hiện chưa hiển thị trên trang QR</div>
                    `;
                } else {
                    const p = e.relPath;
                    const urlPreview = `${API}/preview?path=${encodeURIComponent(p)}`;
                    const urlDown = `${API}/download?path=${encodeURIComponent(p)}`;
                    const isXlsx = (e.ext || '').toLowerCase() === '.xlsx' || (e.name || '').toLowerCase().endsWith('.xlsx');

                    row.innerHTML = `
                    <div>📄 <b>${esc(e.name)}</b> <span class="pill">${esc(e.ext || '')}</span></div>
                    <div class="row">
                        <a href="${urlPreview}" target="_blank" rel="noopener">Xem</a>

                        <span class="muted">·</span>

                        ${canEditDocuments()
                            ? `<a href="${urlDown}" target="_blank" rel="noopener">Tải</a>`
                            : `<span class="muted" title="Chỉ supervisor/admin được tải file">Tải (khóa)</span>`
                        }

                        ${isXlsx && canEditDocuments() ? `
                        <span class="muted">·</span>
                        <button class="lm-btn" data-act="edit-xlsx">Sửa</button>
                        ` : ``}
                    </div>
                    `;

                    const btn = row.querySelector('[data-act="edit-xlsx"]');
                    if (btn) {
                        btn.addEventListener('click', () => openExcelEditor(p));
                    }
                }

                box.appendChild(row);
            }
        } catch (err) {
            box.innerHTML = `<div class="muted" style="color:#fca5a5">Lỗi: ${esc(err.message || String(err))}</div>`;
        }
    }

    function getQueryParam(name) {
        const u = new URL(location.href);
        return u.searchParams.get(name) || '';
    }

    async function onLoad() {
        ensureImagePreviewModal();
        renderEditBadge();

        const code = getQueryParam('code');
        const line = getQueryParam('line') || getQueryParam('lineId');
        const machine = getQueryParam('machine') || getQueryParam('machineId');

        if (code) {
            $('codeInput').value = code;
        }

        try {
            if (line && machine) {
                await loadByLineMachine(line, machine);
                return;
            }

            if (code) {
                await loadByCode(code);
            }
        } catch (e) {
            $('meta').innerHTML = `<span style="color:#fca5a5">${esc(e.message || String(e))}</span>`;
        }
    }

    $('btnLoad')?.addEventListener('click', async () => {
        const code = String($('codeInput')?.value || '').trim();
        if (!code) return alert('Nhập QR / Machine ID');
        try {
            await loadByCode(code);
        } catch (e) {
            alert(e.message || String(e));
        }
    });

    $('btnEnableEdit')?.addEventListener('click', async () => {
        try {
            await enableEdit();
            await renderMachine();
        } catch (e) {
            alert(e.message || String(e));
        }
    });

    $('btnDisableEdit')?.addEventListener('click', () => {
        disableEdit();
        renderMachine();
    });

    onLoad();
})();
