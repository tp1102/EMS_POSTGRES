(async () => {
    // 🕒 Chờ thư viện XLSX sẵn sàng
    if (typeof XLSX === "undefined") {
        await new Promise(resolve => {
            const check = setInterval(() => {
                if (typeof XLSX !== "undefined") {
                    clearInterval(check);
                    resolve();
                }
            }, 100);
        });
    }

    try {
        const headerEl = document.getElementById("excelHeader");
        const bodyEl = document.getElementById("excelBody");
        if (!headerEl || !bodyEl) {
            return;
        }

        // 📥 Đọc file Excel
        const res = await fetch("/data/EMS_DATA.xlsx");
        if (!res.ok) throw new Error("Không thể tải file /data/EMS_DATA.xlsx");

        const buffer = await res.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: "array" });
        const sheet = workbook.Sheets["MAINTENANCE_LOG"];
        if (!sheet) throw new Error("Không tìm thấy sheet 'MAINTENANCE_LOG'.");

        const rawData = XLSX.utils.sheet_to_json(sheet, { defval: "" });

        if (!rawData.length) {
            bodyEl.innerHTML = `<tr><td colspan='100%'>❌ Không có dữ liệu trong sheet 'MAINTENANCE_LOG'</td></tr>`;
            return;
        }

        // 🔍 Lọc cột có dữ liệu
        const data = rawData.map(r => ({ ...r }));
        const allColumns = Object.keys(data[0] || {});
        const usedColumns = allColumns.filter(col =>
            data.some(row => String(row[col] || "").trim() !== "")
        );

        // Nếu cần cột bổ sung, thêm vào đây; hiện tại dùng các cột có dữ liệu
        const processed = data; // giữ cấu trúc giống EMS-MainScreen nếu cần popup/filter

        // --- Bỏ cột "Log_ID" và chuyển cột Status lên đầu ---
        // Tìm tên cột status trong header (không phân biệt hoa/thường / tiếng Việt)
        const detectedStatus = allColumns.find(k => /status|tình\s*trạng/i.test(k));
        const statusKey = detectedStatus || null;

        const remainingCols = usedColumns.filter(c => c !== "Log_ID" && c !== statusKey);
        const allColsFinal = statusKey ? [statusKey, ...remainingCols] : [...remainingCols];

        // Render header
        headerEl.innerHTML = `<tr>${allColsFinal
            .map(c => `<th class="resizable">${c}<div class="resizer"></div></th>`)
            .join("")}</tr>`;

        // Render body
        const fragment = document.createDocumentFragment();
        processed.forEach(row => {
            const tr = document.createElement("tr");
            allColsFinal.forEach(col => {
                const td = document.createElement("td");
                td.textContent = row[col] ?? "";
                tr.appendChild(td);
            });
            fragment.appendChild(tr);
        });
        bodyEl.innerHTML = "";
        bodyEl.appendChild(fragment);

        // --- Auto-fit toàn bộ cột ngay khi load ---
        autoFitColumns(allColsFinal);
        initFilters(processed, allColsFinal);
        enableColumnResize(); // kích hoạt resize cột

    } catch (err) {
        console.error("❌ Lỗi EMS-MainScreen:", err);
        const container = document.querySelector(".ems-maintenanceHis");
        if (container)
            container.innerHTML = `<p style='color:red;'>Lỗi: ${err.message}</p>`;
    }

    // ===============================
    // 🔧 Auto-fit toàn bộ cột (tính theo nội dung dài nhất)
    // ===============================
    function autoFitColumns(columns) {
        const table = document.getElementById("excelTable");
        const ths = table.querySelectorAll("th.resizable");

        columns.forEach((col, i) => {
            const th = ths[i];
            if (!th) return;

            const colIndex = i + 1;
            const cells = table.querySelectorAll(`td:nth-child(${colIndex})`);
            const headerText = th.textContent.trim();

            let maxWidth = headerText.length * 10;
            cells.forEach(td => {
                maxWidth = Math.max(maxWidth, td.textContent.length * 8);
            });

            th.style.width = Math.max(80, maxWidth) + "px";
        });
    }

    // ===============================
    // ✋ Cho phép resize + double-click auto-fit
    // ===============================
    function enableColumnResize() {
        const table = document.getElementById("excelTable");
        const ths = table.querySelectorAll("th.resizable");

        ths.forEach(th => {
            const resizer = th.querySelector(".resizer");
            let startX, startWidth;

            // --- Kéo để thay đổi độ rộng ---
            resizer.addEventListener("mousedown", e => {
                startX = e.pageX;
                startWidth = th.offsetWidth;
                document.body.style.cursor = "col-resize";

                function onMouseMove(e) {
                    const newWidth = startWidth + (e.pageX - startX);
                    th.style.width = newWidth + "px";
                }

                function onMouseUp() {
                    document.body.style.cursor = "default";
                    document.removeEventListener("mousemove", onMouseMove);
                    document.removeEventListener("mouseup", onMouseUp);
                }

                document.addEventListener("mousemove", onMouseMove);
                document.addEventListener("mouseup", onMouseUp);
            });

            // --- Double-click để auto-fit cột ---
            resizer.addEventListener("dblclick", () => {
                const colIndex = Array.from(th.parentNode.children).indexOf(th) + 1;
                const cells = table.querySelectorAll(`td:nth-child(${colIndex})`);
                const headerText = th.textContent.trim();
                let maxWidth = headerText.length * 10;

                cells.forEach(td => {
                    maxWidth = Math.max(maxWidth, td.textContent.length * 8);
                });

                th.style.width = Math.max(80, maxWidth) + "px";
            });
        });
    }
    function initFilters(fullData, cols) {
        const filterLine = document.getElementById("filterLine");
        const filterMachine = document.getElementById("filterbywho");
        const filterStatus = document.getElementById("filterStatus");
        const clearBtn = document.getElementById("clearFilters");
        if (!fullData || !fullData.length) return;

        const keys = Object.keys(fullData[0] || {});
        // Tìm khóa trạng thái & khóa người thực hiện (không phân biệt hoa/thường, tiếng Việt)
        const statusKey = keys.find(k => /status|tình\s*trạng/i.test(k)) || "Status";
        const machineKey = keys.find(k => /người|nguoi|person|operator|who/i.test(k)) || "Người_thực_hiện";

        const norm = v => (v ?? "").toString().trim().toLowerCase();

        // Lấy danh sách giá trị duy nhất và không rỗng
        const uniqueLines = [...new Set(fullData.map(r => r["LINE"]).filter(v => v))];
        const uniqueMachines = [...new Set(fullData.map(r => r[machineKey]).filter(v => v))];
        const uniqueStatuses = [...new Set(fullData.map(r => r[statusKey]).map(s => (s ?? "").toString().trim()).filter(s => s))];

        // Reset options
        filterLine.innerHTML = `<option value="">-- All --</option>`;
        filterMachine.innerHTML = `<option value="">-- All --</option>`;
        filterStatus.innerHTML = `<option value="">-- All --</option>`;

        uniqueLines.forEach(line => {
            const opt = document.createElement("option");
            opt.value = line;
            opt.textContent = line;
            filterLine.appendChild(opt);
        });
        uniqueMachines.forEach(m => {
            const opt = document.createElement("option");
            opt.value = m;
            opt.textContent = m;
            filterMachine.appendChild(opt);
        });
        uniqueStatuses.forEach(s => {
            const opt = document.createElement("option");
            opt.value = s;
            opt.textContent = s;
            filterStatus.appendChild(opt);
        });

        const renderFiltered = () => {
            const selLine = filterLine.value;
            const selMachine = filterMachine.value;
            const selStatus = filterStatus.value;

            const filtered = fullData.filter(row => {
                return (
                    (selLine === "" || (row["LINE"] ?? "") === selLine) &&
                    (selMachine === "" || (row[machineKey] ?? "") === selMachine) &&
                    (selStatus === "" || norm(row[statusKey]) === norm(selStatus))
                );
            });

            const tbody = document.getElementById("excelBody");
            tbody.innerHTML = "";

            filtered.forEach(row => {
                const tr = document.createElement("tr");
                cols.forEach(col => {
                    const td = document.createElement("td");
                    td.textContent = row[col] ?? "";

                    // Tô màu cột trạng thái (dựa trên statusKey)
                    if (col === statusKey || /status|tình/i.test(col)) {
                        const v = norm(row[statusKey] ?? row[col]);

                        // Chỉ xử lý 3 trạng thái duy nhất
                        if (v === "unconfirmed") {
                            td.style.color = "#dc2626"; // đỏ
                        } else if (v === "pending") {
                            td.style.color = "#ca8a04"; // vàng
                        } else if (v === "confirmed") {
                            td.style.color = "#16a34a"; // xanh
                        }
                        td.style.fontWeight = "600";
                    }

                    tr.appendChild(td);
                });
                tbody.appendChild(tr);
            });
        };

        [filterLine, filterMachine, filterStatus].forEach(el => el.addEventListener("change", renderFiltered));
        clearBtn.addEventListener("click", () => {
            filterLine.value = "";
            filterMachine.value = "";
            filterStatus.value = "";
            renderFiltered();
        });

        // Hiển thị lần đầu
        renderFiltered();
    }
})();