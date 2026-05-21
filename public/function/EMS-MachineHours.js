(function () {
  async function fetchJson(url, options = {}) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const msg = data.error || data.message || `HTTP ${res.status}`;
      throw new Error(msg);
    }

    return data;
  }

  function getISOWeekYear(date = new Date()) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);

    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);

    return {
      week,
      year: d.getUTCFullYear()
    };
  }

  function setMessage(text, type = "") {
    const box = document.getElementById("mhMessage");
    if (!box) return;

    box.textContent = text || "";
    box.classList.remove("success", "error");

    if (type) box.classList.add(type);
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  function setupWeekSelect() {
    const weekSel = document.getElementById("mhWeek");
    if (!weekSel) return;

    weekSel.innerHTML = "";

    for (let i = 1; i <= 53; i++) {
      const op = document.createElement("option");
      op.value = String(i);
      op.textContent = `W${i}`;
      weekSel.appendChild(op);
    }
  }

  function setDefaultWeekYear() {
    const { week, year } = getISOWeekYear(new Date());

    const yearInput = document.getElementById("mhYear");
    const weekSel = document.getElementById("mhWeek");

    if (yearInput) {
      yearInput.value = year;
    }

    if (weekSel) {
      weekSel.value = String(week);
    }
  }

  function getSelectedWeekYear() {
    const year = Number(document.getElementById("mhYear")?.value || 0);
    const week = Number(document.getElementById("mhWeek")?.value || 0);

    if (!year || year < 2020 || year > 2100) {
      throw new Error("Năm không hợp lệ");
    }

    if (!week || week < 1 || week > 53) {
      throw new Error("Tuần không hợp lệ");
    }

    return { year, week };
  }

  function renderRows(items, canEdit) {
    const tbody = document.getElementById("mhTbody");
    if (!tbody) return;

    if (!items || !items.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5">Không có line nào để hiển thị.</td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = items.map(item => {
      const line = String(item.line ?? "");
      const hours = item.hours ?? "";
      const criticalHours = item.criticalHours ?? "";
      const hasCritical = !!item.hasCriticalFile;

      const statusText = hasCritical
        ? "Có file Critical Control"
        : "Chưa tìm thấy file Critical Control";

      const statusClass = hasCritical ? "ok" : "warn";

      return `
        <tr data-line="${escapeHtml(line)}">
          <td>
            <span class="mh-line-badge">Line ${escapeHtml(line)}</span>
          </td>

          <td>
            <input
              class="mh-hours-input"
              type="number"
              min="0"
              step="0.01"
              value="${escapeHtml(hours)}"
              ${canEdit ? "" : "readonly"}
            >
          </td>

          <td>
            <b>${escapeHtml(criticalHours)}</b>
            <div class="mh-small">Main!K2</div>
          </td>

          <td>
            <span class="mh-status ${statusClass}">${escapeHtml(statusText)}</span>
          </td>

          <td>
            <button class="mh-btn mh-btn-secondary mh-open-critical" type="button">
              Mở Critical
            </button>
          </td>
        </tr>
      `;
    }).join("");

    tbody.querySelectorAll(".mh-open-critical").forEach(btn => {
      btn.addEventListener("click", () => {
        const tr = btn.closest("tr");
        const line = tr?.dataset?.line || "";
        openCriticalLine(line);
      });
    });
  }

  async function loadData() {
    try {
      const { year, week } = getSelectedWeekYear();
      setMessage("Đang tải dữ liệu...");

      const data = await fetchJson(`/api/ems/machine-hours?year=${encodeURIComponent(year)}&week=${encodeURIComponent(week)}`);

      renderRows(data.items || [], !!data.canEdit);

      const saveBtn = document.getElementById("mhBtnSave");
      if (saveBtn) {
        saveBtn.disabled = !data.canEdit;
        if (!data.canEdit) saveBtn.textContent = "Chỉ được xem";
      }

      setMessage(`Đã tải dữ liệu W${week} - ${year}`, "success");
    } catch (err) {
      console.error("[EMS MachineHours] loadData error:", err);
      setMessage(err.message || "Không tải được dữ liệu", "error");

      const tbody = document.getElementById("mhTbody");
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="5" style="color:#b91c1c;">${escapeHtml(err.message || "Không tải được dữ liệu")}</td>
          </tr>
        `;
      }
    }
  }

  async function saveData() {
    try {
      const { year, week } = getSelectedWeekYear();

      const rows = [...document.querySelectorAll("#mhTbody tr[data-line]")];

      const items = rows.map(row => {
        const line = row.dataset.line;
        const input = row.querySelector(".mh-hours-input");
        const raw = input ? input.value : "";

        return {
          line,
          hours: raw === "" ? "" : Number(raw)
        };
      });

      for (const item of items) {
        if (item.hours !== "" && (!Number.isFinite(Number(item.hours)) || Number(item.hours) < 0)) {
          throw new Error(`Giờ chạy máy của Line ${item.line} không hợp lệ`);
        }
      }

      setMessage("Đang lưu dữ liệu...");

      const data = await fetchJson("/api/ems/machine-hours", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          year,
          week,
          items
        })
      });

      const synced = data.syncedCritical || [];
      const missing = data.missingCritical || [];

      let msg = `Đã lưu W${week} - ${year}. Đã cập nhật Critical: ${synced.length} line.`;
      if (missing.length) {
        msg += ` Chưa có file Critical: ${missing.map(x => `Line ${x.line}`).join(", ")}.`;
      }

      setMessage(msg, missing.length ? "error" : "success");

      await loadData();
    } catch (err) {
      console.error("[EMS MachineHours] saveData error:", err);
      setMessage(err.message || "Không lưu được dữ liệu", "error");
    }
  }

  function openCriticalLine(line) {
    if (!line) return;

    sessionStorage.setItem("criticalTargetLine", String(line));

    if (typeof navigateMenu === "function") {
      navigateMenu("critical", "", { push: true });
      return;
    }

    window.location.href = "/menu/critical";
  }

  function initEMSMachineHours() {
    const root = document.getElementById("emsMachineHoursRoot");
    if (!root) return;

    if (root.dataset.bound === "1") return;
    root.dataset.bound = "1";

    setupWeekSelect();
    setDefaultWeekYear();

    const btnLoad = document.getElementById("mhBtnLoad");
    if (btnLoad) btnLoad.addEventListener("click", loadData);

    const btnSave = document.getElementById("mhBtnSave");
    if (btnSave) btnSave.addEventListener("click", saveData);

    const yearInput = document.getElementById("mhYear");
    if (yearInput) yearInput.addEventListener("change", loadData);

    const weekSel = document.getElementById("mhWeek");
    if (weekSel) weekSel.addEventListener("change", loadData);

    loadData();
  }

  window.initEMSMachineHours = initEMSMachineHours;

  initEMSMachineHours();
})();