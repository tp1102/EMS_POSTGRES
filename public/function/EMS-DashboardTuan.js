(async function () {
  let raw = [];

  // === 1. Đọc file Excel ===
  try {
    const response = await fetch("/data/EMS_DATA.xlsx");
    const arrayBuffer = await response.arrayBuffer(); // đọc file nhị phân
    const workbook = XLSX.read(arrayBuffer, { type: "array" });

    // Lấy sheet HISTORY
    const sheet = workbook.Sheets["HISTORY"];
    if (!sheet) throw new Error("Không tìm thấy sheet HISTORY trong file.");

    // Chuyển sheet thành JSON
    raw = XLSX.utils.sheet_to_json(sheet);
  } catch (error) {
    console.error("Lỗi khi đọc file Excel:", error);
    document.getElementById("detailBody").innerHTML =
      "<b>Lỗi:</b> Không thể tải file EMS_DATA.xlsx hoặc sheet HISTORY không tồn tại.";
    return;
  }

  // === 2. Chuẩn bị phần tử DOM ===
  const metricSel = document.getElementById("metricSelect");
  const yearSel = document.getElementById("yearSelect");
  const weekSel = document.getElementById("weekSelect");
  const searchInp = document.getElementById("searchInput");
  const chartTitle = document.getElementById("chartTitle");
  const detailBody = document.getElementById("detailBody");
  const ctx = document.getElementById("barChart").getContext("2d");

  // === 3. Lấy danh sách cột, tuần, năm ===
  const allKeys = raw.length ? Object.keys(raw[0]) : [];
  const METRIC_CANDIDATES = [
    "Total",
    "MTBF",
    "TAG",
    "KAIZEN",
    "RCFA",
    "FPFS",
    "TUÂN THỦ",
  ];
  const METRICS = METRIC_CANDIDATES.filter((k) => allKeys.includes(k));

  const WEEKS = [...new Set(raw.map((r) => r["Tuần"]).filter(Boolean))].sort(
    (a, b) => a - b
  );
  const YEARS = [...new Set(raw.map((r) => r["Năm"]).filter(Boolean))].sort(
    (a, b) => a - b
  );

  // === 4. Hàm tiện ích ===
  function fillSelect(el, items, labelFn = (x) => x, valueFn = (x) => x) {
    el.innerHTML = "";
    items.forEach((item) => {
      const opt = document.createElement("option");
      opt.value = valueFn(item);
      opt.textContent = labelFn(item);
      el.appendChild(opt);
    });
  }

  // === 5. Tự động tạo dropdown ===
  fillSelect(metricSel, METRICS, (x) => x);
  fillSelect(yearSel, YEARS, (x) => `Năm ${x}`);
  fillSelect(weekSel, WEEKS, (x) => `Tuần ${x}`);

  // Mặc định “Total” nếu có
  if (METRICS.includes("Total")) metricSel.value = "Total";
  if (YEARS.length) yearSel.value = YEARS[YEARS.length - 1];
  if (WEEKS.length) weekSel.value = WEEKS[0];

  // === 6. Hàm lọc dữ liệu ===
  const by = (o, k) => (o ? o[k] : undefined);
  function filterData() {
    const metric = metricSel.value;
    const year = yearSel.value ? parseInt(yearSel.value) : null;
    const week = weekSel.value ? parseInt(weekSel.value) : null;
    const term = (searchInp.value || "").toLowerCase();

    return raw.filter((r) => {
      const okYear = year ? parseInt(by(r, "Năm")) === year : true;
      const okWeek = week ? parseInt(by(r, "Tuần")) === week : true;
      const okTerm = term
        ? (String(by(r, "Name")) || "").toLowerCase().includes(term)
        : true;
      return okYear && okWeek && okTerm;
    });
  }

  // === 7. Vẽ biểu đồ Chart.js ===
  let chart;
  function makeBar() {
    const metric = metricSel.value;
    const data = filterData();
    const labels = data.map((d) => d["Name"]);
    const values = data.map((d) => Number(d[metric]) || 0);

    chartTitle.textContent = `Hiệu suất nhân sự — ${metric} — ${weekSel.options[weekSel.selectedIndex]?.text || ""
      } / ${yearSel.options[yearSel.selectedIndex]?.text || ""}`;

    const dataset = {
      label: metric,
      data: values,
      backgroundColor: "#4a90e2",
      borderWidth: 1,
    };

    if (chart) chart.destroy();
    chart = new Chart(ctx, {
      type: "bar",
      data: { labels, datasets: [dataset] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.parsed.y}`,
            },
          },
        },
        scales: {
          x: {
            ticks: { autoSkip: false, maxRotation: 45, minRotation: 0 },
          },
          y: { beginAtZero: true },
        },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          const idx = elements[0].index;
          const rec = data[idx];
          showDetail(rec, metric);
        },
      },
    });
    renderTable(data);
  }

  // === 8. Hiển thị chi tiết nhân viên ===
  function showDetail(rec, metric) {
    if (!rec) {
      detailBody.innerHTML = "Không có dữ liệu.";
      return;
    }
    const fields = [
      ["Name", "Họ tên"],
      ["Chức vụ", "Chức vụ"],
      ["ID", "Mã nhân viên"],
      ["MTBF", "MTBF"],
      ["TAG", "TAG"],
      ["KAIZEN", "KAIZEN"],
      ["FPFS", "FPFS"],
      ["RCFA", "RCFA"],
      ["TUÂN THỦ", "Tuân thủ"],
      ["Total", "Tổng điểm"],
    ].filter(([k, _]) => rec.hasOwnProperty(k));

    const rows = fields
      .map(([k, label]) => {
        let v = rec[k];
        if (k === "TUÂN THỦ" && v != null) v = `${v}%`;
        return `<div class="row"><div>${label}</div><div><b>${v ?? "-"
          }</b></div></div>`;
      })
      .join("");

    detailBody.innerHTML = `
      <div class="row"><div><b>Chỉ số chọn</b></div><div><span class="badge">${metric}</span></div></div>
      ${rows}
    `;
  }

  // === 9. Gắn sự kiện ===
  [metricSel, yearSel, weekSel].forEach((el) =>
    el.addEventListener("change", makeBar)
  );
  searchInp.addEventListener("input", makeBar);

  // === 10. Render mặc định ===
  makeBar();
  function renderTable(data) {
    const tableDiv = document.getElementById("dataTable");
    if (!data || !data.length) {
      tableDiv.innerHTML = "<i>Không có dữ liệu để hiển thị.</i>";
      return;
    }

    // Lấy các cột chính cần hiển thị
    const columns = [
      "Name", "Chức vụ", "ID", "MTBF", "TAG", "KAIZEN", "FPFS", "RCFA", "TUÂN THỦ", "Total"
    ].filter(c => c in data[0]);

    // Tạo header
    let html = "<div class='table-wrapper'><table><thead><tr>";
    columns.forEach(col => html += `<th>${col}</th>`);
    html += "</tr></thead><tbody>";

    // Tạo rows
    data.forEach(row => {
      html += "<tr>";
      columns.forEach(col => {
        let v = row[col] ?? "";
        if (col === "TUÂN THỦ" && v != null) v = v + "%";
        html += `<td>${v}</td>`;
      });
      html += "</tr>";
    });

    html += "</tbody></table></div>";
    tableDiv.innerHTML = html;
  }

})();
