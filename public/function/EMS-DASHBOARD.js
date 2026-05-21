// ──────────────────────────────────────────────────────────────
// EMS DASHBOARD - LOCAL, NO DATALABELS (safe like DashboardTuan)
// ──────────────────────────────────────────────────────────────

if (window.EMS_DASHBOARD_LOADED) {
  if (typeof window.initEMSDashboard === "function") window.initEMSDashboard();
} else {
  window.EMS_DASHBOARD_LOADED = true;

  (function () {
    const DATA_URL = "/data/EMS_DATA.xlsx";
    const SHEET_NAME = "All_Lines";
    const COL_ID = "ID";
    const COL_CHECK_DATE = "NGÀY KIỂM TRA";
    const COL_CYCLE_MONTHS = "CHU KÌ BẢO DƯỠNG (THÁNG)";

    // ========== helpers ==========
    async function waitForElement(selector, timeout = 5000) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const el = document.querySelector(selector);
        if (el) return el;
        await new Promise((r) => setTimeout(r, 80));
      }
      return null;
    }

    async function loadScript(url) {
      return new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = url;
        s.async = true;
        s.onload = resolve;
        s.onerror = (e) => reject(new Error("Load fail: " + url));
        document.head.appendChild(s);
      });
    }

    async function ensureDeps() {
      // dùng thư viện cục bộ như bạn đang làm
      if (typeof XLSX === "undefined") await loadScript("/public/lib/xlsx.full.min.js");
      if (typeof Chart === "undefined") await loadScript("/public/lib/chart.min.js");
      if (typeof Swal === "undefined") await loadScript("/public/lib/sweetalert2.all.min.js");
    }

    function excelDateToJSDate(serial) {
      if (typeof serial !== "number") return null;
      const utc_days = Math.floor(serial - 25569);
      const utc_value = utc_days * 86400;
      const date_info = new Date(utc_value * 1000);
      const fractional_day = serial - Math.floor(serial) + 1e-7;
      const totalSeconds = Math.floor(86400 * fractional_day);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor(totalSeconds / 60) % 60;
      return new Date(
        date_info.getFullYear(),
        date_info.getMonth(),
        date_info.getDate(),
        hours,
        minutes
      );
    }
    function addMonths(date, months) {
      const d = new Date(date);
      d.setMonth(d.getMonth() + months);
      return d;
    }
    function calcStatus(checkDate, cycleMonths, today) {
      if (!(checkDate instanceof Date) || isNaN(checkDate)) return "Không xác định";
      const nextDue = addMonths(checkDate, Number(cycleMonths || 0));
      const days = Math.floor((nextDue - today) / 86400000);
      if (days > 30) return "Còn lại";
      if (days >= 0) return "Sắp tới hạn";
      return "Đã quá hạn";
    }
    function extractLine(id) {
      return typeof id === "string" && id.length >= 3 ? id.substring(1, 3) : "";
    }
    function fmtDate(d) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    }

    // ========== main ==========
    window.initEMSDashboard = async function initEMSDashboard() {
      await ensureDeps();
      const ready = await waitForElement("#theadRow");
      if (!ready) {
        console.error("[EMS] DOM chưa sẵn sàng");
        return;
      }

      const todayInput = document.getElementById("todayInput");
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (todayInput) todayInput.value = fmtDate(today);

      // đọc excel
      let raw = [];
      try {
        const res = await fetch(DATA_URL);
        if (!res.ok) throw new Error("Không thể tải file Excel: " + DATA_URL);
        const buf = await res.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        const sheet = wb.Sheets[SHEET_NAME];
        if (!sheet) throw new Error(`Không tìm thấy sheet "${SHEET_NAME}"`);
        raw = XLSX.utils.sheet_to_json(sheet, { raw: true });
      } catch (err) {
        Swal.fire("Lỗi tải dữ liệu", err.message, "error");
        return;
      }

      const theadRow = document.getElementById("theadRow");
      const tbodyRows = document.getElementById("tbodyRows");
      const resetBtn = document.getElementById("resetBtn");
      const summaryChips = document.getElementById("summaryChips");
      const statusCtx = document.getElementById("statusChart")?.getContext("2d");
      const lineCtx = document.getElementById("lineChart")?.getContext("2d");

      // enrich
      function toDateMaybe(v) {
        if (v instanceof Date) return v;
        if (typeof v === "number") return excelDateToJSDate(v);
        if (typeof v === "string") {
          const p = new Date(v);
          if (!isNaN(p)) return p;
        }
        return null;
      }
      function enrichData(currentToday) {
        return raw.map((row) => {
          const id = row[COL_ID];
          const line = extractLine(String(id || ""));
          const dCheck = toDateMaybe(row[COL_CHECK_DATE]);
          const status = calcStatus(dCheck, row[COL_CYCLE_MONTHS], currentToday);
          return { ...row, __LINE__: line, __STATUS__: status, __CHECKDATE__: dCheck };
        });
      }

      let data = enrichData(today);

      // table heads
      const baseCols = Object.keys(raw[0] || {});
      const columns = [...baseCols, "LINE", "STATUS"];
      theadRow.innerHTML = columns.map((c) => `<th>${c}</th>`).join("");

      // filters
      const uniqueLines = Array.from(new Set(data.map((r) => r.__LINE__).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b, "vi", { numeric: true }));
      let selectedLines = [];
      let selectedStatuses = [];

      function initDropdown(id, options, onChange) {
        const dropdown = document.getElementById(id + "Dropdown");
        const content = document.getElementById(id + "Options");
        const btn = dropdown.querySelector(".dropdown-btn");
        if (options?.length) {
          content.innerHTML = options
            .map((opt) => {
              const labelText = id === "line" ? `Line ${opt}` : opt;
              return `<label><input type="checkbox" value="${opt}"> ${labelText}</label>`;
            })
            .join("");
        }
        btn.addEventListener("click", () => dropdown.classList.toggle("open"));
        content.addEventListener("change", () => {
          const selected = Array.from(content.querySelectorAll("input:checked")).map((i) => i.value);
          btn.textContent = selected.length
            ? selected.join(", ")
            : "Chọn " + (id === "line" ? "Line" : "Trạng thái");
          onChange(selected);
        });
        document.addEventListener("click", (e) => {
          if (!dropdown.contains(e.target)) dropdown.classList.remove("open");
        });
      }
      initDropdown("line", uniqueLines, (vals) => {
        selectedLines = vals;
        refresh();
      });
      initDropdown("status", ["Còn lại", "Sắp tới hạn", "Đã quá hạn"], (vals) => {
        selectedStatuses = vals;
        refresh();
      });

      const statusColors = {
        "Còn lại": "#22c55e",
        "Sắp tới hạn": "#eab308",
        "Đã quá hạn": "#ef4444",
        "Không xác định": "#60a5fa",
      };

      function aggregateStatus(rows) {
        const counts = {};
        rows.forEach((r) => {
          const key = r.__STATUS__ || "Không xác định";
          counts[key] = (counts[key] || 0) + 1;
        });
        const labels = Object.keys(counts);
        return { labels, values: labels.map((k) => counts[k]), colors: labels.map((l) => statusColors[l] || "#60a5fa") };
      }
      function aggregateLine(rows) {
        const counts = {};
        rows.forEach((r) => {
          const key = r.__LINE__ || "";
          counts[key] = (counts[key] || 0) + 1;
        });
        const labels = Object.keys(counts).sort((a, b) => a.localeCompare(b, "vi", { numeric: true }));
        return { labels, values: labels.map((k) => counts[k]) };
      }

      function renderSummary(rows) {
        const total = rows.length;
        const agg = aggregateStatus(rows);
        const chips = agg.labels
          .map((lab, i) => {
            const val = agg.values[i];
            const color = agg.colors[i];
            return `<span class="chip"><span class="swatch" style="background:${color}"></span><b>${lab}:</b> ${val}</span>`;
          })
          .join("");
        summaryChips.innerHTML = `<span class="chip"><b>Tổng:</b> ${total}</span>` + chips;
        const ci = document.getElementById("countInfo");
        if (ci) ci.textContent = `Tổng số thiết bị: ${total}`;
      }

      function toPlainRow(r) {
        const out = {};
        baseCols.forEach((c) => {
          let v = r[c];
          if (v instanceof Date && !isNaN(v)) v = fmtDate(v);
          out[c] = v ?? "";
        });
        out["LINE"] = r.__LINE__ || "";
        out["STATUS"] = r.__STATUS__ || "";
        return out;
      }

      function renderTable(rows) {
        if (!rows.length) {
          tbodyRows.innerHTML = `<tr><td colspan="${columns.length}" style="text-align:center;color:#9ca3af;padding:16px">Không có dữ liệu</td></tr>`;
          return;
        }
        tbodyRows.innerHTML = rows
          .map((r) => {
            const p = toPlainRow(r);
            return `<tr>${columns.map((c) => `<td>${p[c]}</td>`).join("")}</tr>`;
          })
          .join("");
      }

      function getFilteredData() {
        const picked = new Date(todayInput.value || fmtDate(today));
        picked.setHours(0, 0, 0, 0);
        const fresh = enrichData(picked);
        return fresh.filter((r) => {
          const byLine = selectedLines.length ? selectedLines.includes(r.__LINE__) : true;
          const byStatus = selectedStatuses.length ? selectedStatuses.includes(r.__STATUS__) : true;
          return byLine && byStatus;
        });
      }

      function popupDetails(title, rows) {
        const head = columns.map((c) => `<th>${c}</th>`).join("");
        const body = rows
          .slice(0, 500)
          .map((r) => {
            const p = toPlainRow(r);
            return `<tr>${columns.map((c) => `<td>${p[c]}</td>`).join("")}</tr>`;
          })
          .join("");
        Swal.fire({
          title,
          html: `
            <div style="
              max-height:70vh;
              max-width:95vw;
              overflow-x:auto;
              overflow-y:auto;
              -webkit-overflow-scrolling: touch;
              touch-action: pan-x pan-y;
              padding:0px;
              border:1px solid #d0d7de;
              border-radius:8px;
              background:#fff;
                ">
              <table style="border-collapse:collapse;width:max-content;min-width:100%">
                <thead>
                  <tr>${head}</tr>
                </thead>
                <tbody>${body}</tbody>
              </table>
            </div>
          `,
          width: "100%",
          confirmButtonText: "Đóng"
        });
      }

      // charts (NO datalabels)
      let statusChart = null;
      let lineChart = null;
      function safeDestroy(chart) {
        if (chart && chart.destroy) {
          try {
            chart.destroy();
          } catch { }
        }
        return null;
      }

      function buildStatusChart(rows) {
        statusChart = safeDestroy(statusChart);
        if (!statusCtx) return;
        const agg = aggregateStatus(rows);
        // guard rỗng như DashboardTuan
        if (!agg.labels.length) {
          const c = statusCtx.canvas;
          const g = c.getContext("2d");
          g.clearRect(0, 0, c.width, c.height);
          return;
        }
        statusChart = new Chart(statusCtx, {
          type: "pie",
          data: {
            labels: agg.labels,
            datasets: [{ data: agg.values, backgroundColor: agg.colors, borderColor: "#0f172a", borderWidth: 2 }],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: "bottom" },
              tooltip: {
                callbacks: { label: (ctx) => `${ctx.label}: ${ctx.parsed}` },
              },
            },
            onClick: (_e, items) => {
              if (!items.length) return;
              const status = agg.labels[items[0].index];
              const subset = getFilteredData().filter((r) => r.__STATUS__ === status);
              popupDetails(`Chi tiết - ${status} (${subset.length})`, subset);
            },
          },
        });
      }

      function buildLineChart(rows) {
        lineChart = safeDestroy(lineChart);
        if (!lineCtx) return;
        const agg = aggregateLine(rows);
        if (!agg.labels.length) {
          const c = lineCtx.canvas;
          const g = c.getContext("2d");
          g.clearRect(0, 0, c.width, c.height);
          return;
        }
        lineChart = new Chart(lineCtx, {
          type: "bar",
          data: {
            labels: agg.labels,
            datasets: [{ label: "Số thiết bị", data: agg.values, backgroundColor: "#60a5fa", borderWidth: 1 }],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: true, position: "bottom" },
              tooltip: { callbacks: { label: (ctx) => `Số thiết bị: ${ctx.parsed.y}` } },
            },
            scales: {
              x: { ticks: { color: "#111827", font: { size: 11 } }, grid: { color: "transparent" } },
              y: { beginAtZero: true, ticks: { color: "#111827", precision: 0, font: { size: 11 } } },
            },
            onClick: (_e, items) => {
              if (!items.length) return;
              const line = agg.labels[items[0].index];
              const subset = getFilteredData().filter((r) => r.__LINE__ === line);
              popupDetails(`Chi tiết - Line ${line} (${subset.length})`, subset);
            },
          },
        });
      }

      function refresh() {
        const rows = getFilteredData();
        renderSummary(rows);
        renderTable(rows);
        buildStatusChart(rows);
        buildLineChart(rows);
      }

      // initial render
      renderSummary(data);
      renderTable(data);
      buildStatusChart(data);
      buildLineChart(data);

      resetBtn.addEventListener("click", () => {
        document.querySelectorAll("#lineOptions input, #statusOptions input").forEach((i) => (i.checked = false));
        selectedLines = [];
        selectedStatuses = [];
        todayInput.value = fmtDate(new Date());
        refresh();
      });
      todayInput.addEventListener("change", refresh);
    };

    // auto-run
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", window.initEMSDashboard);
    } else {
      window.initEMSDashboard();
    }
  })();
}
