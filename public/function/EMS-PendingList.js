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
        const processed = data.filter(row => {
            // tìm cột status dù viết hoa/thường khác nhau
            const statusKey = Object.keys(row).find(k => /status|tình\s*trạng/i.test(k)) || "Status";
            const statusValue = String(row[statusKey] || "").trim().toLowerCase();
            return statusValue === "pending";
        });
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
        let selectedDevice = null; // 🆕 thêm biến toàn cục

        processed.forEach(row => {
            const tr = document.createElement("tr");
            allColsFinal.forEach(col => {
                const td = document.createElement("td");
                td.textContent = row[col] ?? "";
                tr.appendChild(td);
            });

            // 🧠 Khi click vào hàng → mở popup xác nhận
            tr.addEventListener("click", () => {
                selectedDevice = row;
                const popup = document.getElementById("confirmPopup");
                const msg = document.getElementById("confirmMessage");
                msg.textContent = `Xác nhận thiết bị ID: ${row["ID"]} ?`;
                popup.style.display = "flex"; // hiện popup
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
        const clearBtn = document.getElementById("clearFilters");

        if (!fullData || !fullData.length) return;

        const keys = Object.keys(fullData[0] || {});
        const machineKey = keys.find(k => /người|nguoi|person|operator|who/i.test(k)) || "Người_thực_hiện";

        const uniqueLines = [...new Set(fullData.map(r => r["LINE"]).filter(v => v))];
        const uniqueMachines = [...new Set(fullData.map(r => r[machineKey]).filter(v => v))];

        // reset options
        filterLine.innerHTML = `<option value="">-- All --</option>`;
        filterMachine.innerHTML = `<option value="">-- All --</option>`;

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

        const renderFiltered = () => {
            const selLine = filterLine.value;
            const selMachine = filterMachine.value;

            const filtered = fullData.filter(row =>
                (selLine === "" || (row["LINE"] ?? "") === selLine) &&
                (selMachine === "" || (row[machineKey] ?? "") === selMachine)
            );

            const tbody = document.getElementById("excelBody");
            tbody.innerHTML = "";

            filtered.forEach(row => {
                const tr = document.createElement("tr");
                cols.forEach(col => {
                    const td = document.createElement("td");
                    td.textContent = row[col] ?? "";
                    tr.appendChild(td);
                });

                // 🧠 Thêm sự kiện click để mở popup
                tr.addEventListener("click", () => {
                    selectedDevice = row;
                    const popup = document.getElementById("confirmPopup");
                    const msg = document.getElementById("confirmMessage");
                    msg.textContent = `Xác nhận thiết bị ID: ${row["ID"]} ?`;
                    popup.style.display = "flex";
                });

                tbody.appendChild(tr);
            });
        };

        [filterLine, filterMachine].forEach(el => el.addEventListener("change", renderFiltered));
        clearBtn.addEventListener("click", () => {
            filterLine.value = "";
            filterMachine.value = "";
            renderFiltered();
        });

        // Hiển thị lần đầu
        renderFiltered();
    }

    let selectedDevice = null;

    const popup = document.getElementById("confirmPopup");
    const agreeBtn = document.getElementById("agreeBtn");
    const denyBtn = document.getElementById("denyBtn");

    // Bấm Agree
    agreeBtn.addEventListener("click", async () => {
        if (!selectedDevice) return;
        const now = new Date();
        const day = now.getDate().toString().padStart(2, "0");
        const month = (now.getMonth() + 1).toString().padStart(2, "0");
        const year = now.getFullYear();
        const hours = now.getHours().toString().padStart(2, "0");
        const minutes = now.getMinutes().toString().padStart(2, "0");
        const seconds = now.getSeconds().toString().padStart(2, "0");
        const ngayxacnhan = `${day}-${month}-${year} ${hours}:${minutes}:${seconds}`;

        const payload = {
            Log_ID: selectedDevice["Log_ID"], // 🆕 thêm
            ID: selectedDevice["ID"],
            LINE: selectedDevice["LINE"],
            Ngày_bảo_dưỡng: selectedDevice["Ngày_bảo_dưỡng"],
            Người_thực_hiện: selectedDevice["Người_thực_hiện"],
            Công_việc: selectedDevice["Công_việc"],
            Nội_dung: selectedDevice["Nội_dung"],
            Trạng_thái: "Confirmed",
            Ngày_xác_nhận: ngayxacnhan
        };



        try {
            const res = await fetch("/api/ems/update-status", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...payload, action: "agree" })
            });
            if (!res.ok) throw new Error("Không thể ghi log Confirmed");
            showToast("✅ Thiết bị đã được xác nhận!");

            // Cập nhật trạng thái trong giao diện mà không reload
            if (selectedDevice && selectedDevice["Log_ID"]) {
                const rows = document.querySelectorAll("#excelBody tr");
                rows.forEach(row => {
                    const logIdCell = row.cells[0]; // giả sử Log_ID là cột đầu tiên
                    if (logIdCell && logIdCell.textContent.trim() === selectedDevice["Log_ID"]) {
                        const statusCell = [...row.cells].find(td => /status|tình/i.test(td.textContent)) || row.lastElementChild;
                        if (statusCell) {
                            statusCell.textContent = "Confirmed";
                            statusCell.style.color = "#16a34a";
                            statusCell.style.fontWeight = "600";
                        }
                    }
                });
            }
            popup.style.display = "none";

        } catch (err) {
            showToast("❌ Thiết bị bị từ chối!");

            // Cập nhật trạng thái trực tiếp trong bảng
            if (selectedDevice && selectedDevice["Log_ID"]) {
                const rows = document.querySelectorAll("#excelBody tr");
                rows.forEach(row => {
                    const logIdCell = row.cells[0];
                    if (logIdCell && logIdCell.textContent.trim() === selectedDevice["Log_ID"]) {
                        const statusCell = [...row.cells].find(td => /status|tình/i.test(td.textContent)) || row.lastElementChild;
                        if (statusCell) {
                            statusCell.textContent = "Unconfirmed";
                            statusCell.style.color = "#dc2626";
                            statusCell.style.fontWeight = "600";
                        }
                    }
                });
            }
            popup.style.display = "none";

        }
        popup.style.display = "none";
    });

    // Bấm Deny
    denyBtn.addEventListener("click", async () => {
        if (!selectedDevice) return;
        const payload = {
            Log_ID: selectedDevice["Log_ID"], // 🆕
            ID: selectedDevice["ID"],
            LINE: selectedDevice["LINE"],
            Trạng_thái: "Unconfirmed"
        };

        try {
            const res = await fetch("/api/ems/update-status", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...payload, action: "deny" })
            });
            if (!res.ok) throw new Error("Không thể cập nhật trạng thái");
            showToast("❌ Thiết bị bị từ chối!");
            location.reload();
        } catch (err) {
            showToast("❌ Lỗi khi từ chối: " + err.message);
        }
        popup.style.display = "none";
    });

    // Ẩn popup khi click ra ngoài
    popup.addEventListener("click", e => {
        if (e.target === popup) popup.style.display = "none";
    });
    // ===============================
    // 🔔 Toast thông báo ngắn gọn
    // ===============================
    const showToast = (msg, color = "#16a1a3ff") => {
        const t = document.createElement("div");
        t.textContent = msg;
        Object.assign(t.style, {
            position: "fixed",
            bottom: "20px",
            right: "20px",
            background: color,
            color: "#fff",
            padding: "10px 20px",
            borderRadius: "8px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
            zIndex: "9999",
            transition: "opacity 0.3s"
        });
        document.body.appendChild(t);
        setTimeout(() => {
            t.style.opacity = "0";
            setTimeout(() => t.remove(), 300);
        }, 2000);
    };

})();