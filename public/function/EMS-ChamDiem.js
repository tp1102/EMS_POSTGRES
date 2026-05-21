(() => {
  // =========================================================
  // EMS-ChamDiem.js (FIXED)
  // =========================================================

  // If scoring screen is not present, do nothing (prevents errors on other screens)
  const scoringRoot = document.querySelector(".ems-scoring");
  if (!scoringRoot) return;

  // Wait for XLSX to load if it is injected later
  async function waitForXLSX() {
    if (typeof XLSX !== "undefined") return;
    await new Promise((resolve) => {
      const t = setInterval(() => {
        if (typeof XLSX !== "undefined") {
          clearInterval(t);
          resolve();
        }
      }, 100);
    });
  }

  // ----------------- State -----------------
  let workbook = null;

  let scoreData = [];
  let historyData = [];
  let currentData = [];
  let allColumns = [];

  // ----------------- Week helpers -----------------
  function getISOWeekYear(date) {
    // ISO week starts Monday
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7; // Sun=7
    d.setUTCDate(d.getUTCDate() + 4 - dayNum); // shift to Thursday
    const isoYear = d.getUTCFullYear();

    const yearStart = new Date(Date.UTC(isoYear, 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return { week: weekNo, year: isoYear };
  }

  function startOfISOWeek(date) {
    const d = new Date(date);
    const day = d.getDay() || 7; // Sun=7
    if (day !== 1) d.setDate(d.getDate() - (day - 1)); // back to Monday
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function formatDateVN(date) {
    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const yyyy = date.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  // ----------------- Week state -----------------
  const today = new Date();
  const currentISO = getISOWeekYear(today); // system week

  // scoring week = system week - 1
  const scoreWeekDate = new Date(today);
  scoreWeekDate.setDate(scoreWeekDate.getDate() - 7);
  const scoreISO = getISOWeekYear(scoreWeekDate);

  // Default to scoring week view
  const selectedDate = new Date(scoreWeekDate);

  function setWeekLabel(week, year) {
    const el = document.getElementById("weekLabel");
    if (el) el.textContent = `Tuần ${week} • ${year}`;

    const rangeEl = document.getElementById("weekRange");
    if (rangeEl) {
      const start = startOfISOWeek(selectedDate);
      const end = new Date(start);
      end.setDate(end.getDate() + 6);
      rangeEl.textContent = `${formatDateVN(start)} – ${formatDateVN(end)}`;
    }

    const pillViewing = document.getElementById("pillViewing");
    if (pillViewing) pillViewing.textContent = `Đang xem: Tuần ${week} • ${year}`;

    const pillCurrent = document.getElementById("pillCurrent");
    if (pillCurrent) {
      pillCurrent.textContent =
        `Tuần hệ thống / BẢNG ĐIỂM: Tuần ${scoreISO.week} • ${scoreISO.year} ` +
        `(Hệ thống: Tuần ${currentISO.week} • ${currentISO.year})`;
    }
  }

  // ----------------- Table render -----------------
  function renderTable(data, columns) {
    const headerEl = document.getElementById("excelHeader");
    const bodyEl = document.getElementById("excelBody");
    if (!headerEl || !bodyEl) return;

    headerEl.innerHTML = `
      <tr>
        ${columns.map((c) => `<th class="resizable">${c}<div class="resizer"></div></th>`).join("")}
      </tr>
    `;

    bodyEl.innerHTML = data
      .map(
        (row) => `
        <tr>
          ${columns.map((col) => `<td>${row?.[col] ?? ""}</td>`).join("")}
        </tr>
      `
      )
      .join("");
  }

  function autoFitColumns(columns) {
    const table = document.getElementById("excelTable");
    if (!table) return;

    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    ctx.font = "13px Arial";

    columns.forEach((col, idx) => {
      let maxWidth = ctx.measureText(col).width + 40;

      document.querySelectorAll(`#excelBody tr`).forEach((tr) => {
        const cell = tr.children[idx];
        if (!cell) return;
        const w = ctx.measureText(cell.textContent || "").width + 30;
        if (w > maxWidth) maxWidth = w;
      });

      table
        .querySelectorAll(`th:nth-child(${idx + 1}), td:nth-child(${idx + 1})`)
        .forEach((el) => (el.style.width = maxWidth + "px"));
    });
  }

  function enableColumnResize() {
    const thElems = document.querySelectorAll("th.resizable");
    thElems.forEach((th) => {
      const resizer = th.querySelector(".resizer");
      if (!resizer) return;

      let startX = 0;
      let startWidth = 0;

      const onMouseMove = (e) => {
        const newWidth = startWidth + (e.pageX - startX);
        th.style.width = newWidth + "px";
      };

      const onMouseUp = () => {
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
      };

      resizer.addEventListener("mousedown", (e) => {
        startX = e.pageX;
        startWidth = th.offsetWidth;
        document.addEventListener("mousemove", onMouseMove);
        document.addEventListener("mouseup", onMouseUp);
      });
    });
  }

  // ----------------- Edit mode helpers -----------------
  function setEditMode(enabled) {
    const btnEdit = document.getElementById("btnEdit");
    const btnSave = document.getElementById("btnSave");
    const uploadGroup = document.getElementById("excelUploadGroup");

    if (!btnEdit || !btnSave || !uploadGroup) return;

    if (!enabled) {
      btnEdit.disabled = true;
      btnSave.disabled = true;
      btnSave.style.display = "none";
      btnEdit.style.display = "inline-block";
      uploadGroup.style.display = "none";

      const table = document.getElementById("excelTable");
      table?.querySelectorAll("td").forEach((td) => {
        td.contentEditable = "false";
        td.style.backgroundColor = "";
      });
      return;
    }

    btnEdit.disabled = false;
    btnSave.disabled = false;

    // default view mode
    btnSave.style.display = "none";
    btnEdit.style.display = "inline-block";
    uploadGroup.style.display = "none";
  }

  // ----------------- Data loading -----------------
  async function loadExcelData() {
    const res = await fetch(`/data/EMS_DATA.xlsx?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error("Không thể tải file /data/EMS_DATA.xlsx");

    const buffer = await res.arrayBuffer();
    workbook = XLSX.read(buffer, { type: "array" });

    // Helpful debug
    try {
      console.log("[EMS] SheetNames:", workbook.SheetNames);
    } catch (_) { }

    const scoreSheet = workbook.Sheets["BẢNG ĐIỂM"];
    const historySheet = workbook.Sheets["HISTORY"];
    if (!scoreSheet) throw new Error("Không tìm thấy sheet 'BẢNG ĐIỂM'.");
    if (!historySheet) throw new Error("Không tìm thấy sheet 'HISTORY'.");

    scoreData = XLSX.utils.sheet_to_json(scoreSheet, { defval: "" });
    historyData = XLSX.utils.sheet_to_json(historySheet, { defval: "" });
  }

  // ----------------- Week view loader -----------------
  function loadWeekData() {
    const { week, year } = getISOWeekYear(selectedDate);
    setWeekLabel(week, year);

    const isScoreWeek = week === scoreISO.week && year === scoreISO.year;

    // UI classes
    scoringRoot.classList.toggle("ems--history", !isScoreWeek);

    const pillViewing = document.getElementById("pillViewing");
    if (pillViewing) {
      pillViewing.classList.toggle("ems-pill--current", isScoreWeek);
      pillViewing.classList.toggle("ems-pill--history", !isScoreWeek);
    }

    // Disable "next" if it would exceed scoring week
    const btnNext = document.getElementById("btnNextWeek");
    const nextDate = new Date(selectedDate);
    nextDate.setDate(nextDate.getDate() + 7);
    const nextISO = getISOWeekYear(nextDate);

    const isBeyondScoreWeek =
      nextISO.year > scoreISO.year ||
      (nextISO.year === scoreISO.year && nextISO.week > scoreISO.week);

    if (btnNext) {
      btnNext.disabled = isBeyondScoreWeek;
      btnNext.title = isBeyondScoreWeek ? "Không thể xem tuần tương lai" : "Tuần sau";
    }

    // Pick data source
    if (isScoreWeek) {
      currentData = Array.isArray(scoreData) ? scoreData : [];
    } else {
      // Filter from HISTORY by Tuần/Năm
      currentData = (Array.isArray(historyData) ? historyData : []).filter((r) => {
        const w = Number(r?.["Tuần"]);
        const y = Number(r?.["Năm"]);
        return w === Number(week) && y === Number(year);
      });
    }

    const headerEl = document.getElementById("excelHeader");
    const bodyEl = document.getElementById("excelBody");

    if (!currentData.length) {
      if (headerEl) headerEl.innerHTML = "";
      if (bodyEl) {
        bodyEl.innerHTML =
          `<tr><td colspan="100%" style="padding:14px; text-align:center;">` +
          `❌ Không có dữ liệu cho Tuần ${week} / ${year}</td></tr>`;
      }
      setEditMode(false);
      return;
    }

    allColumns = Object.keys(currentData[0] || {});
    renderTable(currentData, allColumns);
    autoFitColumns(allColumns);
    enableColumnResize();

    // Allow edit (you can restrict to isScoreWeek if you want)
    setEditMode(true);

    // Auto-score only for scoring week (optional)
    autoScoreWired = false; // table vừa render lại -> cần gắn lại input listeners
    if (isScoreWeek) enableAutoScore();

    // Tô vàng các ô được cập nhật tự động từ API/import
    applyAutoHighlightMeta(week, year);
  }

  // ----------------- Wire week buttons -----------------
  function wireWeekButtons() {
    const btnPrev = document.getElementById("btnPrevWeek");
    const btnNext = document.getElementById("btnNextWeek");

    btnPrev?.addEventListener("click", () => {
      selectedDate.setDate(selectedDate.getDate() - 7);
      loadWeekData();
    });

    btnNext?.addEventListener("click", () => {
      if (btnNext.disabled) return;
      selectedDate.setDate(selectedDate.getDate() + 7);
      loadWeekData();
    });
  }

  // ----------------- Edit/Save -----------------
  function wireEditSave() {
    const btnEdit = document.getElementById("btnEdit");
    const btnSave = document.getElementById("btnSave");
    const uploadGroup = document.getElementById("excelUploadGroup");
    const fileInput = document.getElementById("excelUpload");
    const applyBtn = document.getElementById("btnApplyExcel");

    if (!btnEdit || !btnSave) return;

    const editableCols = ["MTBF", "TAG", "Ngày/Tuần", "KAIZEN", "RCFA", "FPFS", "TUÂN THỦ"];

    btnEdit.addEventListener("click", () => {
      const table = document.getElementById("excelTable");
      if (!table || !allColumns?.length) return;

      table.querySelectorAll("tbody tr").forEach((tr) => {
        Array.from(tr.children).forEach((td, idx) => {
          const colName = allColumns[idx];
          if (editableCols.includes(colName)) {
            td.contentEditable = "true";
            td.style.backgroundColor = "#fff6e0";
          }
        });
      });

      btnEdit.style.display = "none";
      btnSave.style.display = "inline-block";
      if (uploadGroup) uploadGroup.style.display = "flex";
    });

    btnSave.addEventListener("click", async () => {
      const rows = document.querySelectorAll("#excelBody tr");
      const newData = [];

      rows.forEach((row) => {
        const rowData = {};
        row.querySelectorAll("td").forEach((td, index) => {
          rowData[allColumns[index]] = (td.innerText || "").trim();
        });
        newData.push(rowData);
      });

      // week/year currently viewing
      const { week, year } = getISOWeekYear(selectedDate);
      const isScoreWeek = week === scoreISO.week && year === scoreISO.year;

      try {
        const res = await fetch("/api/ems/update-score", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ week, year, data: newData }),
        });

        let result = null;
        try {
          result = await res.json();
        } catch (_) {
          // If server didn't return JSON
          result = { success: false, error: `HTTP ${res.status}` };
        }

        if (result?.success) {
          alert(
            isScoreWeek
              ? "💾 Đã lưu vào BẢNG ĐIỂM (tuần chấm điểm)!"
              : `💾 Đã lưu vào HISTORY (Tuần ${week}/${year})!`
          );

          // Reload data
          await loadExcelData();
          loadWeekData();
        } else {
          alert("❌ Lỗi khi lưu: " + (result?.error || "Không rõ nguyên nhân"));
        }
      } catch (err) {
        alert("❌ Không thể kết nối server: " + err.message);
      } finally {
        // Exit edit mode
        document.querySelectorAll("#excelBody td").forEach((td) => {
          td.contentEditable = "false";
          td.style.backgroundColor = "";
        });

        btnSave.style.display = "none";
        btnEdit.style.display = "inline-block";
        if (uploadGroup) uploadGroup.style.display = "none";
        if (fileInput) fileInput.value = "";
        if (applyBtn) applyBtn.disabled = true;
      }
    });
  }

  // =========================================================
  // Upload-to-screen mapping & AutoScore (kept from your file)
  // =========================================================
  const SCORE_COLUMNS = ["MTBF", "TAG", "Ngày/Tuần", "KAIZEN", "RCFA", "FPFS", "TUÂN THỦ"];
  const NAME_HEADER_CANDIDATES = [
    "HỌ TÊN",
    "Họ tên",
    "HỌ_VÀ_TÊN",
    "Họ và tên",
    "NAME",
    "Name",
    "Tên",
    "NHÂN VIÊN",
    "Nhân viên",
  ];

  function normalizeName(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function getCurrentTableHeaders() {
    const ths = document.querySelectorAll("#excelHeader th");
    return Array.from(ths).map((th) => th.textContent.trim());
  }

  function findNameColIndex(headers) {
    for (let i = 0; i < headers.length; i++) {
      const h = String(headers[i] || "").trim();
      if (NAME_HEADER_CANDIDATES.includes(h)) return i;
      const nh = normalizeName(h);
      if (nh === "ho ten" || nh === "ten" || nh === "name") return i;
    }
    return -1;
  }

  function indexMap(headers) {
    const map = {};
    headers.forEach((h, i) => (map[String(h || "").trim()] = i));
    return map;
  }

  function applyScoresToScreen(sourceRows, srcHeaders) {
    const screenHeaders = getCurrentTableHeaders();
    const screenH2I = indexMap(screenHeaders);
    const srcH2I = indexMap(srcHeaders);

    const srcNameIdx = findNameColIndex(srcHeaders);
    const screenNameIdx = findNameColIndex(screenHeaders);

    if (srcNameIdx === -1 || screenNameIdx === -1) {
      alert("Không tìm thấy cột TÊN ở file nguồn hoặc trên màn hình để khớp.");
      return;
    }

    const sourceByName = new Map();
    for (const row of sourceRows) {
      const name = row?.[srcNameIdx];
      if (!name) continue;
      const key = normalizeName(name);

      const obj = {};
      for (const col of SCORE_COLUMNS) {
        if (srcH2I[col] != null) obj[col] = row?.[srcH2I[col]];
      }
      sourceByName.set(key, obj);
    }

    const bodyRows = document.querySelectorAll("#excelBody tr");
    let matched = 0;
    const notFound = [];

    bodyRows.forEach((tr) => {
      const tds = tr.querySelectorAll("td");
      const nameScreen = tds?.[screenNameIdx]?.textContent || "";
      const key = normalizeName(nameScreen);

      const payload = sourceByName.get(key);
      if (!payload) {
        notFound.push(nameScreen);
        return;
      }

      matched++;
      for (const col of SCORE_COLUMNS) {
        const idx = screenH2I[col];
        if (idx != null && idx >= 0 && tds[idx]) {
          tds[idx].textContent = payload[col] ?? "";
          tds[idx].style.backgroundColor = "#e8f5e9";
          setTimeout(() => (tds[idx].style.backgroundColor = ""), 800);
        }
      }
    });

    console.log(`[EMS] Khớp: ${matched} dòng; Không tìm thấy:`, notFound);
    if (notFound.length) {
      alert(`Đã cập nhật. ${matched} dòng khớp. ${notFound.length} tên không tìm thấy (xem Console).`);
    } else {
      alert(`Đã cập nhật. ${matched} dòng khớp.`);
    }
  }

  function handleUploadedWorkbook(wb) {
    const TARGET_SHEET = "TỔNG HỢP ĐIỂM";
    const targetNorm = normalizeName(TARGET_SHEET);

    // 1) Ưu tiên match đúng tên sheet
    let sheetName = wb.Sheets[TARGET_SHEET] ? TARGET_SHEET : null;

    // 2) Nếu không match đúng, thử match "bỏ dấu + không phân biệt hoa thường"
    if (!sheetName) {
      sheetName = (wb.SheetNames || []).find((sn) => normalizeName(sn) === targetNorm) || null;
    }

    // 3) Nếu vẫn không có -> báo lỗi rõ ràng (KHÔNG fallback sang sheet đầu tiên nữa)
    if (!sheetName) {
      alert(
        `❌ Không tìm thấy sheet '${TARGET_SHEET}' trong file upload.\n` +
        `Các sheet đang có: ${(wb.SheetNames || []).join(", ")}`
      );
      return;
    }

    const ws = wb.Sheets[sheetName];

    // Giữ nguyên logic đọc dữ liệu như cũ
    const data2D = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", range: 2 });

    if (!data2D.length) {
      alert(`Sheet '${sheetName}' đang rỗng.`);
      return;
    }

    const headers = data2D[0].map((h) => String(h || "").trim());
    const rows = data2D.slice(1);
    applyScoresToScreen(rows, headers);
  }

  function wireUploadUI() {
    const fileInput = document.getElementById("excelUpload");
    const applyBtn = document.getElementById("btnApplyExcel");
    if (!fileInput || !applyBtn) return;

    fileInput.addEventListener("change", () => {
      applyBtn.disabled = !fileInput.files?.length;
    });

    let applyInProgress = false;
    let recalcTimer = null;

    applyBtn.addEventListener("click", async () => {
      if (applyInProgress) return;

      const f = fileInput.files?.[0];
      if (!f) return;

      applyInProgress = true;
      applyBtn.disabled = true;

      try {
        const buf = await f.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        handleUploadedWorkbook(wb);

        if (recalcTimer) clearTimeout(recalcTimer);
        recalcTimer = setTimeout(() => {
          try {
            const table = document.getElementById("excelTable");
            if (!table) return;

            const headers = Array.from(table.querySelectorAll("#excelHeader th")).map((th) =>
              th.textContent.trim()
            );
            const col = Object.fromEntries(headers.map((h, i) => [h, i]));

            table.querySelectorAll("#excelBody tr").forEach((tr) => updateRowScores(tr, col));

            // re-highlight editable inputs
            const editableCols = ["MTBF", "TAG", "Ngày/Tuần", "KAIZEN", "RCFA", "FPFS", "TUÂN THỦ"];
            table.querySelectorAll("#excelBody tr").forEach((tr) => {
              editableCols.forEach((c) => {
                const idx = col[c];
                if (idx != null && tr.children[idx]) tr.children[idx].style.backgroundColor = "#fff6e0";
              });
            });
          } catch (err) {
            console.error(err);
            alert("❌ Lỗi khi tính lại điểm: " + err.message);
          }
        }, 300);
      } catch (err) {
        console.error(err);
        alert("❌ Không thể đọc/áp dụng file: " + err.message);
      } finally {
        fileInput.value = ""; // allow re-select same file
        applyInProgress = false;
      }
    });
  }


  // ----------------- Auto import from old system + yellow highlight -----------------
  async function applyAutoHighlightMeta(week, year) {
    try {
      const res = await fetch(`/api/scoring-auto/meta?week=${encodeURIComponent(week)}&year=${encodeURIComponent(year)}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) return;

      const items = Array.isArray(json.items) ? json.items : [];
      if (!items.length) return;

      const headers = getCurrentTableHeaders();
      const col = indexMap(headers);
      const idIdx = col.ID;
      if (idIdx == null) return;

      const metaByCell = new Map(
        items.map((x) => [`${String(x.id || "").trim()}|${String(x.column || "").trim()}`, x])
      );

      document.querySelectorAll("#excelBody td").forEach((td) => {
        td.classList.remove("ems-cell-auto", "ems-cell-auto-zero");
        if (td.title && td.title.includes("SCORING tự động")) td.title = "";
      });

      document.querySelectorAll("#excelBody tr").forEach((tr) => {
        const id = String(tr.children[idIdx]?.textContent || "").trim();
        if (!id) return;

        headers.forEach((h, idx) => {
          const td = tr.children[idx];
          if (!td) return;
          const key = `${id}|${String(h || "").trim()}`;
          const meta = metaByCell.get(key);
          if (!meta) return;

          if (meta.status === "no_data") {
            td.classList.add("ems-cell-auto-zero");
            td.title = "SCORING tự động: không có bản ghi phù hợp, hệ thống điền 0";
          } else {
            td.classList.add("ems-cell-auto");
            td.title = "SCORING tự động: đã lấy được dữ liệu từ nguồn";
          }
        });
      });
    } catch (err) {
      console.warn("[SCORING_AUTO] meta highlight failed:", err);
    }
  }

  function wireAutoImport() {
    const btn = document.getElementById("btnAutoImportScore");
    if (!btn) return;

    btn.addEventListener("click", async () => {
      const { week, year } = getISOWeekYear(selectedDate);
      const ok = confirm(
        `Tự động nhập dữ liệu SCORING cho Tuần ${week}/${year}?\n\n` +
        `Nguồn cập nhật: MTBF, TAGGING, FPFS, Ngày/Tuần, KAIZEN, RCFA.`
      );
      if (!ok) return;

      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Đang nhập...";

      try {
        const res = await fetch("/api/scoring-auto/import-week", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ week, year }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }

        const saved = json.saved || {};
        alert(
          `✅ Đã tự động nhập SCORING Tuần ${week}/${year}\n` +
          `- Dòng cập nhật: ${saved.updatedRows || 0}\n` +
          `- Ô cập nhật: ${saved.updatedCells || 0}\n\n` +
          `Vàng = lấy được dữ liệu. Xám = không có bản ghi, hệ thống tự điền 0.`
        );

        await loadExcelData();
        loadWeekData();
      } catch (err) {
        console.error(err);
        alert("❌ Lỗi tự động nhập SCORING: " + (err?.message || err));
      } finally {
        btn.disabled = false;
        btn.textContent = oldText;
      }
    });
  }

  // ----------------- Auto score -----------------
  let autoScoreWired = false;

  function enableAutoScore() {
    if (autoScoreWired) return;
    autoScoreWired = true;

    const table = document.getElementById("excelTable");
    if (!table) return;

    const headers = Array.from(table.querySelectorAll("#excelHeader th")).map((th) => th.textContent.trim());
    const col = Object.fromEntries(headers.map((h, i) => [h, i]));

    const bodyRows = table.querySelectorAll("#excelBody tr");
    bodyRows.forEach((row) => {
      SCORE_COLUMNS.forEach((colName) => {
        const idx = col[colName];
        if (idx == null) return;
        const td = row.children[idx];
        if (!td) return;
        td.addEventListener("input", () => updateRowScores(row, col));
      });
    });
  }

  function updateRowScores(row, col) {
    const getVal = (name) => {
      const idx = col[name];
      if (idx == null) return NaN;
      const cell = row.children[idx];
      if (!cell) return NaN;

      const txt = (cell.textContent || "").trim();
      if (txt === "") return NaN;

      const val = parseFloat(txt.replace(",", "."));
      return Number.isFinite(val) ? val : NaN;
    };

    const hasNum = (x) => Number.isFinite(x);

    const MTBF = getVal("MTBF");
    const TAG = getVal("TAG");
    const NgayTuan = getVal("Ngày/Tuần");
    const KAIZEN = getVal("KAIZEN");
    const RCFA = getVal("RCFA");
    const FPFS = getVal("FPFS");
    const TUANTHU = getVal("TUÂN THỦ");

    let Diem = 0;
    if (MTBF >= 500) Diem = 10 * 1.15;
    else if (MTBF >= 450) Diem = 5 * 1.15;

    let Diem_2 = 0;
    if (hasNum(TAG) && hasNum(NgayTuan)) {
      const target = 2 * NgayTuan;
      if (TAG >= target) Diem_2 = 10 * 1.2;
      else if (TAG >= target * (2 / 3)) Diem_2 = 5 * 1.2;
    }

    let Diem_3 = 0;
    if (KAIZEN >= 1) Diem_3 = 10 * 1.1;

    let Diem_4 = 0;
    if (RCFA <= 1) Diem_4 = 10 * 1.1;
    else if (RCFA === 2) Diem_4 = 5 * 1.1;

    let Diem_5 = 0;
    if (FPFS >= 4) Diem_5 = 10 * 1.15;
    else if (FPFS === 3) Diem_5 = 5 * 1.15;

    let Diem_6 = 0;
    if (TUANTHU === 100) Diem_6 = 12;
    else if (TUANTHU >= 90 && TUANTHU < 100) Diem_6 = 12 * 0.75;
    else if (TUANTHU < 90) Diem_6 = 0;

    const Total = Diem + Diem_2 + Diem_3 + Diem_4 + Diem_5 + Diem_6;

    const setCell = (name, val) => {
      const idx = col[name];
      if (idx == null) return;
      const cell = row.children[idx];
      if (!cell) return;

      const rounded = Number.isFinite(val) ? Math.ceil(val) : 0;
      cell.textContent = String(rounded);
      cell.style.backgroundColor = "#e0f7fa";
      setTimeout(() => (cell.style.backgroundColor = ""), 800);
    };

    setCell("Điểm", Diem);
    setCell("Điểm_2", Diem_2);
    setCell("Điểm_3", Diem_3);
    setCell("Điểm_4", Diem_4);
    setCell("Điểm_5", Diem_5);
    setCell("Điểm_6", Diem_6);
    setCell("Total", Total);
  }

  // ----------------- Init -----------------
  (async function init() {
    try {
      await waitForXLSX();
      await loadExcelData();
      wireWeekButtons();
      wireEditSave();
      wireUploadUI();
      wireAutoImport();
      loadWeekData();
    } catch (err) {
      console.error("❌ Lỗi EMS-ChamDiem:", err);
      scoringRoot.innerHTML = `<p style="color:red;">${err?.message || String(err)}</p>`;
    }
  })();
})();
