// Weekly Tasks Widget (employee + supervisor)
(function () {
  const $ = (q) => document.querySelector(q);

  function mondayOfWeek(d) {
    const x = new Date(d);
    const day = x.getDay(); // 0 Sun..6 Sat
    const diff = (day === 0 ? -6 : 1 - day);
    x.setDate(x.getDate() + diff);
    x.setHours(0, 0, 0, 0);
    return x;
  }
  function fmtISODate(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fmtDateTimeVN(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value); // fallback nếu API trả format lạ

    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtLines(line) {
    if (!line) return "";
    // API có thể trả string "15,16,..." hoặc array [15,16,...]
    if (Array.isArray(line)) return line.join(", ");
    return String(line);
  }

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normStatus(value) {
    return String(value || 'OPEN').toUpperCase();
  }

  function isCompletedStatus(value) {
    const s = normStatus(value);
    return s === 'DONE' || s === 'DONE_LATE';
  }

  function isDoneLateStatus(value) {
    return normStatus(value) === 'DONE_LATE';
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

  async function loadMyTasks(weekStart) {
    return api(`/api/tasks/weekly/my?weekStart=${encodeURIComponent(weekStart)}`);
  }

  async function updateStatus(id, status) {
    return api(`/api/tasks/weekly/update`, {
      method: "POST",
      body: JSON.stringify({ id, status }),
    });
  }

  window.initWeeklyTasksWidget = async function initWeeklyTasksWidget(cfg) {
    const mountId = cfg?.mountId || "weeklyTasksWidget";
    const mount = document.getElementById(mountId);
    if (!mount) return;

    mount.innerHTML = `
      <div class="weeklyTasksCard">
        <div class="weeklyTasksHeader">
          <div class="weeklyTasksLeft">
            <div class="weeklyTasksTitle">WEEKLY TASKS</div>
            <div class="weeklyTasksWeekNav">
              <button id="${mountId}Prev" class="weeklyTasksBtn" type="button" title="Tuần trước">‹</button>
              <span id="${mountId}WeekLabel" class="weeklyTasksWeekLabel"></span>
              <button id="${mountId}Next" class="weeklyTasksBtn" type="button" title="Tuần sau">›</button>
            </div>
          </div>
          <div class="weeklyTasksRight">
            <span id="${mountId}Badge" class="weeklyTasksBadge">0</span>
            <button id="${mountId}Toggle" class="weeklyTasksBtn" type="button">Xem</button>
            <button id="${mountId}Refresh" class="weeklyTasksBtn" type="button">↻</button>
          </div>
        </div>
        <div id="${mountId}Body" class="weeklyTasksBody" style="display:none"></div>
      </div>
    `;

    const badge = document.getElementById(`${mountId}Badge`);
    const body = document.getElementById(`${mountId}Body`);
    const btnToggle = document.getElementById(`${mountId}Toggle`);
    const btnRefresh = document.getElementById(`${mountId}Refresh`);

    let weekStart = cfg?.weekStart || fmtISODate(mondayOfWeek(new Date()));

    const weekLabel = document.getElementById(`${mountId}WeekLabel`);
    const btnPrev = document.getElementById(`${mountId}Prev`);
    const btnNext = document.getElementById(`${mountId}Next`);

    const shiftWeek = (deltaDays) => {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + deltaDays);
      weekStart = fmtISODate(mondayOfWeek(d));
    };

    let open = false;
    btnToggle.addEventListener("click", () => {
      open = !open;
      body.style.display = open ? "" : "none";
      btnToggle.textContent = open ? "Ẩn" : "Xem";
    });

    async function render() {
      if (weekLabel) weekLabel.textContent = weekStart;
      body.innerHTML = `<div class="weeklyTasksHint">Đang tải…</div>`;

      try {
        const data = await loadMyTasks(weekStart);
        const tasks = data.tasks || [];
        const openCount = tasks.filter((t) => !isCompletedStatus(t.status)).length;
        badge.textContent = openCount;

        if (tasks.length === 0) {
          body.innerHTML = `<div class="weeklyTasksHint">Không có nhiệm vụ tuần.</div>`;
          return;
        }

        body.innerHTML = `
      <ul class="weeklyTasksList">
        ${tasks
            .map((t) => {
              const done = isCompletedStatus(t.status);
              const doneLate = isDoneLateStatus(t.status);
              const due = t.due ? esc(fmtDateTimeVN(t.due)) : "";
              const line = t.line ? esc(fmtLines(t.line)) : "";
              const shift = t.shift ? esc(t.shift) : "";
              const pr = esc(t.priority || "Normal");

              return `
              <li class="weeklyTasksItem">
                <label class="weeklyTasksItemLeft">
                  <input type="checkbox" data-id="${esc(t.id)}" ${done ? "checked" : ""}/>
                  <div>
                    <div class="weeklyTasksItemTitle ${done ? "done" : ""}">${esc(t.title)}</div>
                    <div class="weeklyTasksItemSub">
                      ${line}${shift ? " / " + shift : ""}${due ? " · Hạn: " + due : ""} · ${pr}${doneLate ? " · Done trễ hạn" : ""}
                    </div>
                  </div>
                </label>
              </li>`;
            })
            .join("")}
      </ul>
    `;

        body.querySelectorAll('input[type="checkbox"][data-id]').forEach((cb) => {
          cb.addEventListener("change", async () => {
            const id = cb.getAttribute("data-id");
            const status = cb.checked ? "DONE" : "OPEN";

            try {
              const ok = cb.checked
                ? confirm('Xác nhận đã HOÀN THÀNH nhiệm vụ này?')
                : confirm('Mở lại nhiệm vụ này (chưa hoàn thành)?');

              if (!ok) {
                cb.checked = !cb.checked;
                return;
              }

              await updateStatus(id, status);
              await render();
            } catch (e) {
              alert(e.message || "Lỗi cập nhật");
              cb.checked = !cb.checked;
            }
          });
        });
      } catch (e) {
        body.innerHTML = `<div class="weeklyTasksHint" style="color:#ff6b6b;">${esc(e.message || "Lỗi tải nhiệm vụ")}</div>`;
      }
    }

    btnRefresh.addEventListener("click", render);

    // week nav
    btnPrev?.addEventListener('click', async () => {
      shiftWeek(-7);
      await render();
    });
    btnNext?.addEventListener('click', async () => {
      shiftWeek(7);
      await render();
    });

    await render();
  };
})();
