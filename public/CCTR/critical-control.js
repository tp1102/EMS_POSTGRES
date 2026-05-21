/******************************************************
 *  CRITICAL CONTROL
 *****************************************************/

// ✅ Namespace để tránh redeclare khi router / loader load lại script
window.__CRITICAL_CC__ = window.__CRITICAL_CC__ || {};

// ✅ Readonly flag (employee)
var isCriticalReadOnly = false; // true nếu role = employee

/* ---------------------------------------------------
   MACHINE → GROUP → DETAIL STRUCTURE
--------------------------------------------------- */
// ✅ Global singleton: tránh redeclare nếu file JS bị load/executed lại
window.MACHINE_MAP = window.MACHINE_MAP || {
    "CFA 124 - 36": {
        "DRIVE": ["DRIVE", "SHAFT", "GEAR BOX", "TENSIONING ROLLER"],
        "MAGAZINE": ["MAGAZINE", "SLEEVE FEED", "LIMIT SWITCH"],
        "OPENING STATION": ["GEARBOX UNIT"],
        "PUSHING FEEDER": ["PUSHING FEEDER"],
        "MANDREL WHEEL": ["MANDREL WHEEL"],
        "BOTTOM HEATER": ["BOTTOM HEATER (6.1)", "BOTTOM HEATER (6.2)"],
        "LAT BOTTOM FOLDER": ["LAT BOTTOM FOLDING (7.1)", "LAT BOTTOM FOLDING (7.2)"],
        "LONGITUD BOT FOLDER": ["LONGITUD BOT FOLDER (8.1)", "LONGITUD BOT FOLDER (8.2)"],
        "BOTTOM PRESS": ["BOTTOM PRESS (9.1)", "BOTTOM PRESS (9.2)"],
        "TRANSFER STATION (10)": ["CROSS BEAM", "CARTON GUIDE", "TRANSFER STATION"],
        "POCKET CHAIN": ["POCKET CHAIN", "POCKETS"],
        "BOTTOM GUIDE": ["BOTTOM GUIDE"],
        "TOP PREFOLD STATION": ["TOP PREFOLD STATION"],
        "FILLING STATION": ["FILLING STATION"],
        "VALVE ASSEMBLY": ["VALVE ASSEMBLY"],
        "TOP FORMING STATION": ["TOP FORMING STATION"],
        "PUSHER": ["PUSHER"],
        "TRANSFER STATION (18)": ["TRANSFER STATION (18)"],
        "SHEATHING": ["SHEATHING"],
        "POCKET CLEANING": ["POCKET CLEANING"],
        "LUBRICATION": ["LUBRICATION"],
        "COOLING": ["COOLING"],
        "PNEUMATIC": ["PNEUMATIC"],
        "TOP SEALING": ["TOP SEALING"],
        "STEAM INJECTION": ["STEAM INJECTION"],
        "H2O2 SYSTEM": ["H2O2 SYSTEM"],
        "STERI HOODS FIL STAT": ["STERI HOODS FIL STAT"],
        "STERILE AIR GENERATION": ["STERILE AIR GENERATION"],
        "EXHAUST SYSTEM": ["EXHAUST SYSTEM"],
        "ELEC PARTS GENERAL": ["ELEC PARTS GENERAL"],
        "ELEC CONTROL SYSTEM": ["ELEC CONTROL SYSTEM"],
        "All": []
    },

    Buffer: {
        "Belt Spider": ["Belt Spider"],
        "Chain and Extrusion": ["Chain and Extrusion"],
        "Infeed Outfeed Assembly": ["Infeed Outfeed Assembly"],
        "Take-up Assembly": ["Take-up Assembly"],
        "Interface Asssembly": ["Interface Asssembly"],
        "Drive Assembly": ["Drive Assembly"],
        "Lube Assembly": ["Lube Assembly"],
        "Sprockets Assembly": ["Sprockets Assembly"],
        "All": []
    },

    SA: {
        "Drum box unit": ["Drum box unit"],
        "Straw cutting unit": ["Straw cutting unit"],
        "Straw ejecting unit": ["Straw ejecting unit"],
        "Belt conveyor unit": ["Belt conveyor unit"],
        "Main conveyor unit": ["Main conveyor unit"],
        "Separation unit": ["Separation unit"],
        "Heating unit & Sensor unit": ["Heating unit & Sensor unit"],
        "Hotmelt gun unit": ["Hotmelt gun unit"],
        "Aligning station": ["Aligning station"],
        "All": []
    },

    SK: {
        "Separation and divider": ["Separation and divider"],
        "Grouping": ["Grouping"],
        "Film unwinding device": ["Film unwinding device"],
        "Film draw forth": ["Film draw forth"],
        "Folding and lengthways sealing": ["Folding and lengthways sealing"],
        "Crossways sealing and discharge": ["Crossways sealing and discharge"],
        "Shrinking": ["Shrinking"],
        "Aligning station": ["Aligning station"],
        "All": []
    },

    TP: {
        "Separation and divider": ["Separation and divider"],
        "Grouping": ["Grouping"],
        "Turning cassette and cross pusher": ["Turning cassette and cross pusher"],
        "Main infeed": ["Main infeed"],
        "Flap guides": ["Flap guides"],
        "Magazine": ["Magazine"],
        "Blank withdraw": ["Blank withdraw"],
        "Tray transport": ["Tray transport"],
        "Outfeed conveyor": ["Outfeed conveyor"],
        "Indexing unit": ["Indexing unit"],
        "Motor unit": ["Motor unit"],
        "All": []
    },

    A3S: {
        "SupperTructure": [
            "Aseptic Chamber", "UV Lamp", "Forming Section", "Drying Chamber", "Sterile Air Systems",
            "Filling Systems", "Cleaning Systems", "Hydrogen Peroxide", "Frame Section, Upper", "Pneumatic Systems"
        ],
        "Main Body": [
            "Rear Module", "Central Module", "Front Module", "Pipe Work Water", "Doors and Covers",
            "Waste Conveyor", "TPOP"
        ],
        "Drive Unit": ["Plate", "Photocell Unit", "Magnetic Design Reader"],
        "Jaw Systems": [
            "Sealing Jaw", "Pressure Jaw", "Drive Unit", "Volume Adjuster", "Design Correction",
            "Electrical Connection", "Waste Box", "Grease Lunricarion System"
        ],
        "Final Folder": ["Conveyor", "Final Folder", "Discharge Device"],
        "Service Unit": [
            "Cooling Water Systems", "Foaming Unit", "Water Panel", "Supply Systems", "Water Systems"
        ],
        "Automative Splicing Unit": [
            "Machine Body", "Covering Panel", "Strip Applicator", "Strip Magazine", "Splicing Device",
            "Material Holder", "Side Feeder", "Pneumatic Panel", "Magazine, Upper Part", "Magazine, Lower Part"
        ],
        "Electrical Systems": [
            "PLC", "Cooling Systems", "Distributed I/O", "Servo Systems", "Safety Systems",
            "Power Supply", "HMI and PLMS", "Control Devices and Sensors", "TMCC2 Controller", "TPIH"
        ],
        "All": []
    },

    CBP30: {
        "Infeed Unit": ["Divider", "Accumulation Unit", "Infeed Conveyor"],
        "Magazine Unit": ["Magazine", "Pneumatic Component"],
        "Grouping Unit": ["Flight Bar", "Stop Unit"],
        "Feed Unit": [
            "Rear Flap Folder", "Front Flap Folder", "Conveyor Body", "Drive Shaft (For Inner Chains)",
            "Drive Unit", "Gun Holder", "Side Adjuster", "Drive Shaft", "Chain Tensioner"
        ],
        "Base Unit": ["Installation", "TPOP", "Outfeeder", "Frame", "Pre-Folder"],
        "Wrap Around Unit": [
            "Wrap Around Unit", "Side Adjuster", "Folding Unit", "Spindle Guide", "Gun Holder", "Motor Unit"
        ],
        "All": []
    },

    Hilex: {
        "External Infeed": ["Guide", "Drive and End Unit"],

        "Accumulator": [
            "Frame", "Infeed", "Outfeed", "Spider", "Fallen Pack Sensor", "Water Systems",
            "Fallen pack sensor", "Water systems"
        ],

        "Extelnal Outfeed": ["Guide", "Outfeed Sensor"],

        "Electrical Equipment": ["Electrical Cabinet", "Control Panel", "Electrical cabinet", "Control panel"],
        "All": []
    },

    MS30: {
        "Infeed Unit": ["Divider", "Infeed"],
        "Flight Bar": ["Flight Bar Infeed", "Flight Bar Main", "Support Roller"],
        "Film Magazine": ["Splicing Device", "Suppor Roller"],
        "Machine Body": ["Film Tensioner", "Conveyor", "Pneumatic Unit"],
        "Cutting Unit": [
            "Frame Left", "Frame Right", "Roller", "Motor", "Knife Shaft", "Feeder (Upper Roller)",
            "Feeder (Lower Roller)", "Motor", "Anti-Static Equipment"
        ],
        "Wrapping": [
            "Wrapping", "Wrapping Around Unit", "Transfer Unit", "Top Unit",
            "Support Roller (Rear)", "Support Roller (Front)"
        ],
        "Shrink Tunnel": [
            "Shrink Tunnel", "Heating Chamber", "Conveyor Belt", "Out-feed Belt", "Panel"
        ],
        "All": []
    },

    SA30: {
        "Conveyor Section": ["Conveyor", "Belt Brake", "Adjustment Plate", "Top Support", "Height Adjustment"],
        "Applicator": [
            "Feed Wheel Unit", "Cutting Unit", "Squeezer", "Frame", "Ladder Band Guide",
            "Spring Holder", "Crankshaft", "Guide Arm"
        ],
        "Hotmelt Equipment": ["Hotmelt Equipment Miscellaneous", "Hotmelt Equipment Nordson"],
        "Machine Body": [
            "Cable Duct", "Connector", "Connection Box", "Machine Body", "Warning Lamp",
            "Light Fixture", "Vibration Damper", "Guide Arm", "Bracket", "Adjustment Plate", "Cable"
        ],
        "Machine Covering": [
            "Glass Door", "Covering Panel", "Covering Panel", "Covering Panel", "Covering Panel",
            "Tunnel", "Covering Panel", "Tunnel"
        ],
        "Air Equipment": ["Air Supply", "Main Pipe"],
        "Electrical Cabinet": [
            "Cooling Air Outlet", "Electrical Cabinet", "Mounting Plate",
            "El-Cabinet Door", "El-Cabinet Door", "Cover", "Electric Materials"
        ],
        "All": []
    },

    A3F: {
        "Suppertructure": [
            "Aseptic Chamber", "Forming Section", "Drying Chamber", "Sterile Air Systems",
            "Filling Systems", "Cleaning Systems", "Hydrogen Peroxide", "Frame Section, Upper", "Pneumatic Systems"
        ],
        "Main Body": ["Rear Module", "Central Module", "Front Module", "Pipe Work Water", "Doors and Covers", "Waste Conveyor", "TPOP"],
        "Drive Unit": ["Plate", "Photocell Unit", "Magnetic Design Reader"],
        "Jaw Systems": [
            "Sealing Jaw", "Pressure Jaw", "Drive Unit", "Volume Adjuster", "Design Correction",
            "Electrical Connection", "Waste Box", "Grease Lunricarion System"
        ],
        "Final Folder": ["Conveyor", "Final Folder", "Discharge Device"],
        "Service Unit": ["Cooling Water Systems", "Foaming Unit", "Water Panel", "Supply Systems", "Water Systems"],
        "Automatice Splicing Unit": [
            "Machine body", "Covering panel", "Strip applicator", "Strip magazine", "Splicing device",
            "Material holder", "Side feeder", "Pneumatic panel", "Magazine, upper part", "Magazine, lower part",
            "Covering Panel", "Bobbin Brake"
        ],
        "Electrical Systems": [
            "PLC", "Cooling Systems", "Distributed I/O", "Servo Systems", "Safety Systems",
            "Power Supply", "HMI and PLMS", "Control Devices and Sensors", "TMCC2 Controller", "TPIH", "Cooling System"
        ],
        "All": []
    },

    DIMC: {
        "Paper Web": [
            "General", "Infeed Drive Motor", "Infeed Loop", "Infeed Servo With PLH", "Tension Arm",
            "Bending Roller", "Outfeed Servo With PLH", "Outfeed Loop", "Web Guide",
            "Cap Detector for Underfilled Cap", "Bar Code Reader/Magnetic Design Reader", "Outfeed Brake",
            "Web Edge Rupture Detector", "Pull Ring Detector"
        ],
        "Punch Arrangement": ["Punch arrangement", "Punch head", "Punch arrangement: Place detector", "Punch arrangement: Collection box"],
        "Moulding Arrangement": ["Moulding arrangement", "Moulding arrangement: Mould trolley", "Moulding arrangement: Heater", "Moulding arrangement: Collection box"],
        "Granulate Unit": ["Granulate unit", "Dosage feeder"],
        "Pneumatic Units": ["Pneumatic unit"],
        "Cooling System": ["Cooling system"],
        "Electrical System": ["Electrical system: Electrical cabinet", "Electrical system: Control panel"],
        "All": []
    },

    CBP32: {
        "Infeed Unit": ["Divider", "Accumulation unit", "Infeed conveyor"],
        "Pattern Forming": [
            "Pattern forming: Control system",
            "Pattern forming: Tray elevator and tray magazine",
            "Pattern forming: Compactor",
            "Pattern forming: Empty tray discharge",
            "Pattern forming: Tray conveyor and tray stop",
            "Pattern forming: Tray pusher"
        ],
        "Tray Forming": ["Tray forming: Unit", "Tray forming: Magazine", "Tray forming: Control system"],
        "Magazine Unit": ["Magazine", "Pneumatic component"],
        "Wrap Around Unit": ["Wrap around unit", "Side adjuster", "Folding unit", "Spindle guide", "Gun holder", "Motor unit"],
        "Electrical Equipment": ["Electrical cabinet", "Control panel"],
        "All": []
    },

    CP25: {
        "Capping unit": ["Side Belts", "Tightening Unit", "Column"],
        "Cap Sorting Unit": [
            "Cap Sorting Knee Settings",
            "Cap Sorting Unit; Cap Sorting Belt",
            "Cap Sorting Unit; Gearbox"
        ],
        "Electrical Equipment": ["Electrical Cabinet", "Control Panel - TPOP"],
        "All": []
    },

    A1: {
        "Automatic Splicing Unit": ["Bobbin", "Magazine", "Splicing Device", "Strip Applicator", "Frame", "Door and cover", "Strip Magazine", "Connection Box", "Vale Panel", "Supply Unit Peroxide", "Paper Reel Troll", "Trolley Guide"],
        "Supperstructure": ["Tube Forming and Sterile Unit", "Filling Unit", "Sterile Air Systems", "Supply Unit"],
        "Platform": ["Platform", "Railling", "Warning Beacon", "Ladder", "Step", "Ink Jet Print", "Multi Installation"],
        "Main Body": ["Door and cover", "Connection", "Connection Box", "Frame", "Cable Duct", "Level Probe", "TPOP", "Package Outfeed", "Cleaning Systems", "Pressure Side", "Heating Side", "Splash Protection", "External Cleaning"],
        "All": []
    },

    CBP12: {
        "INFEED UNIT": ["Main body", "Carrier", "Crossbar", "Side Steering", "Top Rail", "Air Valve", "Conveyor Support", "Transfer Unit", "Package Guide"],
        "GROUPING UNIT": [, "Grouping Unit", "indexing Unit", "Turning Device"],
        "MERGE UNIT": [, "Linear Unit", "Vaccum Systems", "Picker", "Holder"],
        "MAGAZINE UNIT": [, "Drive", "Frame", "Feed Device", "Support", "Top Support", "Blanks Pusher", "Electrical Box"],
        "BLANK PICKER": [, "Blank picker drive", "Picker", "Suction cup arm", "Homing beam"],
        "BOX FOLDING UNIT": [, "Foldin unit", "Stamp"],
        "BOX TRANSPORT": [],
        "OUTFEED": [],
        "FRAME": [, "Frame", "Light fixture", "Cable duct", "Connection box", "Warning lamp"],
        "DOOR AND COVER": [, "Safeguard", "Door", "Cover", "Top cover", "TPOP HMI", "Touch Guard", "Tunnel"],
        "SUPPLY UNIT": [, "Air supply", "Glur Unit", "Water Connection"],
        "All": []
    },

    Robot: {
        "MÁY CẤP THÙNG": [, "Bộ tạo thùng", "Máy dán thùng", "Bộ cấp lót"],
        "ROBOT": [, "Bộ cấp thùng", "Robot 1", "Robot 2", "Robot 3"],
        "MÁY DÁN THÙNG": [],
        "All": []
    },
    SW40: {
        "infeed divider": [],
        "Infeed Section": [],
        "Wrapping": [],
        "Film Magazine": [],
        "Discharge unit": [],
        "Shrink Unit": [],
        "Unit Conveyor Module": [],
        "All": []
    }
};

// Alias để code phía dưới dùng như cũ
var MACHINE_MAP = window.MACHINE_MAP;

/* ---------------------------------------------------
   FILL SELECT OPTIONS
--------------------------------------------------- */
function fillSelect(select, list, placeholder = "Chọn...") {
    select.innerHTML = "";
    const opt0 = document.createElement("option");
    opt0.value = "";
    opt0.textContent = placeholder;
    select.appendChild(opt0);

    list.forEach(v => {
        const op = document.createElement("option");
        op.value = v;
        op.textContent = v;
        select.appendChild(op);
    });
}

/* ---------------------------------------------------
   INIT DROPDOWNS FOR ROW
--------------------------------------------------- */
function initRowDropdowns(row, preset = {}) {
    const machineSel = row.querySelector(".machine-select");
    const groupSel = row.querySelector(".group-select");
    const detailSel = row.querySelector(".detail-select");

    /* MACHINE */
    fillSelect(machineSel, Object.keys(MACHINE_MAP), "Chọn Machine");

    if (preset.machine) machineSel.value = preset.machine;

    function updateGroups() {
        const m = machineSel.value;
        const groups = m ? Object.keys(MACHINE_MAP[m]) : [];
        fillSelect(groupSel, groups, "Chọn Group");
        fillSelect(detailSel, [], "Chọn Detail");

        if (preset.group && groups.includes(preset.group)) {
            groupSel.value = preset.group;
            updateDetails();
        }
    }

    function updateDetails() {
        const m = machineSel.value;
        const g = groupSel.value;

        const details = m && g ? MACHINE_MAP[m][g] : [];
        fillSelect(detailSel, details, "Chọn Detail");

        if (preset.detail && details.includes(preset.detail)) {
            detailSel.value = preset.detail;
        }
    }

    machineSel.addEventListener("change", () => {
        preset.group = null;
        preset.detail = null;
        updateGroups();
    });

    groupSel.addEventListener("change", () => {
        preset.detail = null;
        updateDetails();
    });

    updateGroups();
}

/* ---------------------------------------------------
   LOAD LIST OF LINES
--------------------------------------------------- */
async function loadLineList() {
    const res = await fetch("/api/critical-lines");
    const data = await res.json();

    const sel = document.getElementById("lineSelector");
    sel.innerHTML = "";

    data.files.forEach(f => {
        const op = document.createElement("option");
        op.value = f.line;
        op.textContent = "Line " + f.line;
        sel.appendChild(op);
    });
    const targetLine = sessionStorage.getItem("criticalTargetLine");
    if (targetLine) {
        const found = [...sel.options].find(op => String(op.value) === String(targetLine));

        if (found) {
            sel.value = targetLine;
        }

        sessionStorage.removeItem("criticalTargetLine");
    }
}

/* ---------------------------------------------------
   LOAD DASHBOARD CHO LINE ĐANG CHỌN
--------------------------------------------------- */
async function loadDashboard() {
    try {
        const lineSel = document.getElementById("lineSelector");
        const box = document.getElementById("dashboardLines");
        if (!box) return;

        const line = lineSel && lineSel.value;
        if (!line) {
            box.innerHTML = "<div>Chưa chọn line</div>";
            return;
        }

        const res = await fetch(`/api/critical-dashboard?line=${encodeURIComponent(line)}`);
        const data = await res.json();

        if (!data.ok) {
            box.innerHTML = "<div>Không load được dashboard</div>";
            return;
        }

        const items = data.items || [];
        if (!items.length) {
            box.innerHTML = "<div>Line này chưa có dữ liệu task</div>";
            return;
        }

        const { over, soon, ok, total } = items[0];
        const sum = over + soon + ok;

        if (sum === 0) {
            box.innerHTML = "<div>Không có task để vẽ biểu đồ</div>";
            return;
        }

        const pOver = (over / sum) * 100;
        const pSoon = (soon / sum) * 100;
        const pOk = (ok / sum) * 100;

        const dashOver = `${pOver} ${100 - pOver}`;
        const dashSoon = `${pSoon} ${100 - pSoon}`;
        const dashOk = `${pOk} ${100 - pOk}`;

        const offsetOver = 25;                  // xoay cho đẹp
        const offsetSoon = 25 - pOver;
        const offsetOk = 25 - pOver - pSoon;

        box.innerHTML = `
      <div style="display:flex; align-items:center; gap:24px; padding:8px 16px;">
        <!-- Biểu đồ tròn -->
        <div style="width:160px; height:160px; position:relative;">
          <svg viewBox="0 0 40 40" style="transform:rotate(-90deg); width:100%; height:100%;">
            <!-- vòng nền -->
            <circle
              r="16"
              cx="20"
              cy="20"
              fill="transparent"
              stroke="#eee"
              stroke-width="8"
            ></circle>

            <!-- Quá hạn -->
            <circle
              r="16"
              cx="20"
              cy="20"
              fill="transparent"
              stroke="#d32f2f"
              stroke-width="8"
              stroke-dasharray="${dashOver}"
              stroke-dashoffset="${offsetOver}"
            ></circle>

            <!-- Sắp đến hạn -->
            <circle
              r="16"
              cx="20"
              cy="20"
              fill="transparent"
              stroke="#f57c00"
              stroke-width="8"
              stroke-dasharray="${dashSoon}"
              stroke-dashoffset="${offsetSoon}"
            ></circle>

            <!-- Bình thường -->
            <circle
              r="16"
              cx="20"
              cy="20"
              fill="transparent"
              stroke="#388e3c"
              stroke-width="8"
              stroke-dasharray="${dashOk}"
              stroke-dashoffset="${offsetOk}"
            ></circle>
          </svg>

          <!-- tổng ở giữa -->
          <div style="
            position:absolute;
            inset:0;
            display:flex;
            align-items:center;
            justify-content:center;
            flex-direction:column;
            transform:rotate(0deg);
          ">
            <div style="font-size:12px;">Tổng</div>
            <div style="font-weight:bold; font-size:18px;">${sum}</div>
          </div>
        </div>

        <!-- Chú thích -->
        <div style="font-size:13px;">
          <div style="margin-bottom:4px;"><b>Line ${line}</b></div>
          <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;">
            <span style="width:12px; height:12px; background:#d32f2f; border-radius:2px;"></span>
            <span>Quá hạn: <b>${over}</b> (${pOver.toFixed(1)}%)</span>
          </div>
          <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;">
            <span style="width:12px; height:12px; background:#f57c00; border-radius:2px;"></span>
            <span>Sắp đến hạn: <b>${soon}</b> (${pSoon.toFixed(1)}%)</span>
          </div>
          <div style="display:flex; align-items:center; gap:6px; margin-bottom:4px;">
            <span style="width:12px; height:12px; background:#388e3c; border-radius:2px;"></span>
            <span>Bình thường: <b>${ok}</b> (${pOk.toFixed(1)}%)</span>
          </div>
          <div style="margin-top:4px;">Tổng task có hạn nhắc: <b>${sum}</b></div>
        </div>
      </div>
    `;
    } catch (e) {
        console.error("Dashboard error:", e);
        const box = document.getElementById("dashboardLines");
        if (box) box.innerHTML = "<div>Lỗi khi load dashboard</div>";
    }
}

/* ---------------------------------------------------
   LOAD AUDIT HISTORY FOR CURRENT LINE
--------------------------------------------------- */
async function loadAuditHistory() {
    try {
        const line = document.getElementById("lineSelector")?.value;
        const tbody = document.querySelector("#auditTable tbody");
        if (!tbody) return;

        if (!line) {
            tbody.innerHTML = `<tr><td colspan="7" style="padding:12px; color:#666;">Chưa chọn line</td></tr>`;
            return;
        }

        const limit = Number(document.getElementById("auditLimit")?.value || 200) || 200;

        tbody.innerHTML = `<tr><td colspan="7" style="padding:12px; color:#666;">Đang tải...</td></tr>`;

        const res = await fetch(`/api/critical-audit?line=${encodeURIComponent(line)}&limit=${encodeURIComponent(limit)}`);
        const data = await res.json();

        if (!data.ok) {
            tbody.innerHTML = `<tr><td colspan="7" style="padding:12px; color:red;">${(data && data.error) ? data.error : 'Không tải được lịch sử'}</td></tr>`;
            return;
        }

        const items = data.items || [];
        if (!items.length) {
            tbody.innerHTML = `<tr><td colspan="7" style="padding:12px; color:#666;">Chưa có lịch sử thay đổi</td></tr>`;
            return;
        }

        const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

        tbody.innerHTML = items.map(it => {
            const user = `${it.actorName || it.actorId || ''}${it.actorRole ? ' (' + it.actorRole + ')' : ''}`.trim();
            return `
              <tr>
                <td style="white-space:nowrap;">${esc(it.time)}</td>
                <td>${esc(user)}</td>
                <td>${esc(it.action)}</td>
                <td style="text-align:center;">${esc(it.rowIndex)}</td>
                <td>${esc(it.field)}</td>
                <td>${esc(it.oldValue)}</td>
                <td>${esc(it.newValue)}</td>
              </tr>`;
        }).join("");

    } catch (e) {
        console.error("loadAuditHistory error:", e);
        const tbody = document.querySelector("#auditTable tbody");
        if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="padding:12px; color:red;">Không tải được lịch sử</td></tr>`;
    }
}

/******************************************************
 *  LOAD DATA FROM BACKEND
 *****************************************************/
async function loadFromExcel() {
    try {
        const line = document.getElementById("lineSelector").value;
        const res = await fetch(`/api/critical-tasks?line=${line}`);
        const data = await res.json();

        document.getElementById("currentHours").value = data.currentHours || 0;

        const tbody = document.querySelector("#tasksTable tbody");
        tbody.innerHTML = "";

        (data.tasks || []).forEach(t => {
            const row = document.createElement("tr");

            row.innerHTML = `
            <td class="col-select"><input type="checkbox" class="row-select"></td>
            <td><select class="machine-select"></select></td>
            <td><select class="group-select"></select></td>
            <td><select class="detail-select"></select></td>

            <td><input class="works-input" type="text"></td>
            <td><input class="part-input" type="text"></td>
            <td><input class="qty-input" type="number"></td>

            <td class="col-est"><input class="estimated-input" type="number" ></td>
            <td class="col-do"><input class="do-input" type="number" ></td>
            <td class="col-next"><input class="nexttime-input" type="number" readonly></td>

            <td class="col-remind"><input class="remind-input" type="number" readonly></td>

            <td class="col-make"><input class="make-input" type="date"></td>

            <td>
            <select class="result-select">
                <option>Not Done</option>
                <option>Done</option>
            </select>
            </td>

            <td><input class="reason-input" type="text"></td>
            <td><input class="doneby-input" type="text"></td>
            `;

            tbody.appendChild(row);

            /* SET DROPDOWNS */
            initRowDropdowns(row, {
                machine: t.machine,
                group: t.group,
                detail: t.detail
            });

            /* FILL OTHER DATA */
            row.querySelector(".works-input").value = t.works || "";
            row.querySelector(".reason-input").value = t.reason || "";
            row.querySelector(".part-input").value = t.partNumber || "";
            row.querySelector(".qty-input").value = t.qty || "";
            row.querySelector(".estimated-input").value = t.estimated || "";
            row.querySelector(".nexttime-input").value = t.nextTime || "";
            row.querySelector(".do-input").value = t.doValue || "";
            row.querySelector(".remind-input").value = t.remind || "";
            row.querySelector(".make-input").value = t.makeDate || "";
            const rs = row.querySelector(".result-select");
            rs.value = (t.result === "Not Done" || t.result === "Done") ? t.result : "Not Done";

            row.querySelector(".doneby-input").value = t.doneBy || "";


        });

        recalcAll();
        applyFilter();
        applyReadOnlyMode();
    } catch (err) {
        console.error("Load Excel error:", err);
        alert("Không thể load dữ liệu từ Excel!");
    }
}

/******************************************************
 *  SAVE DATA TO BACKEND
 *****************************************************/
async function saveToExcel() {
    try {
        const line = document.getElementById("lineSelector").value;  // 👈 lấy line
        const currentHours = Number(document.getElementById("currentHours").value || 0);

        const rows = [...document.querySelectorAll("#tasksTable tbody tr")];
        const tasks = rows.map(row => ({
            machine: row.querySelector(".machine-select")?.value || "",
            group: row.querySelector(".group-select")?.value || "",
            detail: row.querySelector(".detail-select")?.value || "",
            works: row.querySelector(".works-input")?.value || "",
            reason: row.querySelector(".reason-input")?.value || "",
            partNumber: row.querySelector(".part-input")?.value || "",
            qty: row.querySelector(".qty-input")?.value || "",
            estimated: row.querySelector(".estimated-input")?.value || "",
            nextTime: row.querySelector(".nexttime-input")?.value || "",
            doValue: row.querySelector(".do-input")?.value || "",
            remind: row.querySelector(".remind-input")?.value || "",
            makeDate: row.querySelector(".make-input")?.value || "",
            result: row.querySelector(".result-select")?.value || "",
            doneBy: row.querySelector(".doneby-input")?.value || ""
        }));

        const res = await fetch("/api/critical-tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tasks, currentHours, line })   // 👈 thêm line
        });

        const data = await res.json();
        if (data.ok) {
            alert("Đã lưu dữ liệu!");
            loadDashboard();  // cập nhật lại dashboard sau khi lưu
            loadAuditHistory();
        } else {
            alert("Lỗi khi lưu dữ liệu!");
        }
    } catch (err) {
        console.error("Save Excel error:", err);
        alert("Không thể lưu dữ liệu!");
    }
}

// /* ---------------------------------------------------
//    ROW COLOR BY RESULT
// --------------------------------------------------- */
// function normalizeResultValue(v) {
//     return String(v || "")
//         .trim()
//         .toLowerCase()
//         .replace(/\s+/g, " ");
// }

// function applyResultRowColor(row) {
//     if (!row) return;
//     row.classList.remove("result-done", "result-notdone", "result-unknown");

//     const sel = row.querySelector(".result-select");
//     const v = normalizeResultValue(sel ? sel.value : "");
//     if (!v) return;

//     // ưu tiên Not Done trước (vì có chữ "done")
//     if (v.includes("not") && v.includes("done")) {
//         row.classList.add("result-notdone");
//         return;
//     }

//     // Done
//     if (v === "done" || v.includes("done")) {
//         row.classList.add("result-done");
//         return;
//     }

//     row.classList.add("result-unknown");
// }

/* ---------------------------------------------------
   ROW COLOR BY REMIND
--------------------------------------------------- */
// ✅ cũng phải là singleton (tránh redeclare nếu script load lại)
window.REMIND_OK_MIN = (typeof window.REMIND_OK_MIN === "number") ? window.REMIND_OK_MIN : 120;
var REMIND_OK_MIN = window.REMIND_OK_MIN;

function applyRemindRowColor(row) {
    if (!row) return;

    row.classList.remove("remind-row-ok", "remind-row-soon", "remind-row-over");

    const rem = Number(row.querySelector(".remind-input")?.value);
    if (!Number.isFinite(rem)) return;

    if (rem < 0) row.classList.add("remind-row-over");
    else if (rem < REMIND_OK_MIN) row.classList.add("remind-row-soon");
    else row.classList.add("remind-row-ok"); // ✅ >=120
}

/******************************************************
 *  RECALC / FILTER
 *****************************************************/
function recalcAll() {
    const current = Number(document.getElementById("currentHours").value || 0);

    const rows = [...document.querySelectorAll("#tasksTable tbody tr")];
    rows.forEach(row => {
        const estimated = Number(row.querySelector(".estimated-input")?.value || 0);
        const doValue = Number(row.querySelector(".do-input")?.value || 0);

        const nexttime = doValue + estimated;
        row.querySelector(".nexttime-input").value = nexttime;

        const remind = nexttime - current;
        const remInp = row.querySelector(".remind-input");
        remInp.value = remind;

        // (Optional) tô màu chữ remind theo CSS sẵn có
        remInp.classList.remove("remind-ok", "remind-soon", "remind-over");
        if (remind < 0) remInp.classList.add("remind-over");
        else if (remind < 120) remInp.classList.add("remind-soon");
        else remInp.classList.add("remind-ok");

        // nếu bạn vẫn muốn giữ class trạng thái ở ô Remind
        const td = remInp.parentElement;
        td.classList.remove("over", "soon", "ok");
        if (remind < 0) td.classList.add("over");
        else if (remind < 120) td.classList.add("soon");
        else td.classList.add("ok");

        // ✅ tô màu cả dòng theo Remind
        applyRemindRowColor(row);
    });

    summary();
}

function applyFilter() {
    const fMachine = document.getElementById("filterCluster").value;
    const fStatus = document.getElementById("filterStatus") ? document.getElementById("filterStatus").value : "";

    const rows = [...document.querySelectorAll("#tasksTable tbody tr")];

    rows.forEach(row => {
        const m = row.querySelector(".machine-select").value;
        const rem = Number(row.querySelector(".remind-input").value);

        let status = "";
        if (rem < 0) status = "over";
        else if (rem < 120) status = "soon";
        else status = "ok";

        let hide = false;

        if (fMachine && m !== fMachine) hide = true;
        if (fStatus && status !== fStatus) hide = true;

        row.style.display = hide ? "none" : "";
    });

    summary();
}

function summary() {
    const rows = [...document.querySelectorAll("#tasksTable tbody tr")].filter(r => r.style.display !== "none");

    let over = 0, soon = 0, ok = 0;

    rows.forEach(row => {
        const rem = Number(row.querySelector(".remind-input").value);

        if (rem < 0) over++;
        else if (rem < 120) soon++;
        else ok++;
    });

    document.getElementById("sumTotal").textContent = rows.length;
    document.getElementById("sumOver").textContent = over;
    document.getElementById("sumSoon").textContent = soon;
    document.getElementById("sumOk").textContent = ok;
}

function addNewRow() {
    const tbody = document.querySelector("#tasksTable tbody");
    const row = document.createElement("tr");

    row.innerHTML = `
        <td class="col-select"><input type="checkbox" class="row-select"></td>
        <td class="col-machine"><select class="machine-select"></select></td>
        <td class="col-group"><select class="group-select"></select></td>
        <td class="col-detail"><select class="detail-select"></select></td>

        <td class="col-works"><input class="works-input" type="text"></td>
        <td class="col-part"><input class="part-input" type="text"></td>
        <td class="col-qty"><input class="qty-input" type="number"></td>

        <td class="col-est"><input class="estimated-input" type="number" ></td>
        <td class="col-do"><input class="do-input" type="number" ></td>
        <td class="col-next"><input class="nexttime-input" type="number" readonly></td>

        <td class="col-remind"><input class="remind-input" type="number" readonly></td>

        <td class="col-make"><input class="make-input" type="date"></td>

        <td class="col-result">
          <select class="result-select">
            <option>Not Done</option>
            <option>Done</option>
          </select>
        </td>
        <td class="col-reason"><input class="reason-input" type="text"></td>
        <td class="col-note"><input class="doneby-input" type="text"></td>
    `;
    tbody.insertBefore(row, tbody.firstChild);
    initRowDropdowns(row);
    recalcAll();
}

function deleteSelectedRows() {
    const rows = document.querySelectorAll("#tasksTable tbody tr");

    rows.forEach(row => {
        const checked = row.querySelector(".row-select")?.checked;
        if (checked) row.remove();
    });

    recalcAll();
}

async function exportFile() {
    try {
        const lineSelector = document.getElementById("lineSelector");
        if (!lineSelector || !lineSelector.value) {
            alert("Vui lòng chọn Line trước khi export file.");
            return;
        }

        const line = lineSelector.value;

        // Gọi API download – để trình duyệt tự tải file
        const url = `/api/critical-tasks/export?line=${encodeURIComponent(line)}`;
        window.location.href = url;
    } catch (err) {
        console.error("Export file error:", err);
        alert("Không thể export file dữ liệu!");
    }
}

async function loadUserRole() {
    try {
        const res = await fetch("/api/critical-role");
        const data = await res.json();
        const role = String(data.role || "").toLowerCase();
        if (role === "employee") {
            isCriticalReadOnly = true;
        } else {
            isCriticalReadOnly = false;
        }
    } catch (e) {
        console.error("loadUserRole error:", e);
    }
}

function applyReadOnlyMode() {
    if (!isCriticalReadOnly) return;

    // currentHours
    const ch = document.getElementById("currentHours");
    if (ch) ch.readOnly = true;

    // mọi input trong bảng
    document
        .querySelectorAll("#tasksTable input")
        .forEach(el => {
            // checkbox vẫn cho tick hàng để xem, nên không readonly
            if (el.type === "checkbox") return;
            el.readOnly = true;
        });

    // textarea trong bảng (nếu còn)
    document
        .querySelectorAll("#tasksTable textarea")
        .forEach(el => {
            el.readOnly = true;
        });

    // select không có readonly, dùng disabled
    document
        .querySelectorAll("#tasksTable select")
        .forEach(el => {
            el.disabled = true;
        });
}

function updatePageTitle() {
    const h1 = document.getElementById("pageTitle") || document.querySelector(".header h1");
    if (!h1) return;

    const line = document.getElementById("lineSelector")?.value;
    h1.textContent = line ? `CRITICAL CONTROL - LINE ${line}` : "CRITICAL CONTROL";
}

/******************************************************
 *  INIT SCREEN
 *****************************************************/
function initCritical() {
    // ✅ Dùng dataset trên root để tránh bind event trùng
    const root = document.getElementById("criticalRoot");
    if (!root) {
        console.warn("[Critical] criticalRoot not found");
        return;
    }

    // Nếu DOM đã bind rồi, không bind lại event listener (tránh click chạy 2 lần)
    if (root.dataset.criticalBound === "1") {
        return;
    }
    root.dataset.criticalBound = "1";

    function fillFilterMachine() {
        const fm = document.getElementById("filterCluster");
        if (!fm) return;
        fm.innerHTML = '<option value="">Tất cả</option>';
        Object.keys(MACHINE_MAP).forEach(m => {
            const op = document.createElement("option");
            op.value = m;
            op.textContent = m;
            fm.appendChild(op);
        });
    }

    const btnLoadExcel = document.getElementById("btnLoadExcel");
    if (btnLoadExcel) {
        btnLoadExcel.addEventListener("click", () => {
            updatePageTitle();
            loadFromExcel();
            loadDashboard(); // reload dashboard theo dữ liệu hiện tại
        });
    }

    const btnRecalc = document.getElementById("btnRecalc");
    if (btnRecalc) btnRecalc.addEventListener("click", recalcAll);

    const btnSaveExcel = document.getElementById("btnSaveExcel");
    if (btnSaveExcel) btnSaveExcel.addEventListener("click", saveToExcel);

    const btnAddRow = document.getElementById("btnAddRow");
    if (btnAddRow) btnAddRow.addEventListener("click", addNewRow);

    const btnDeleteRow = document.getElementById("btnDeleteRow");
    if (btnDeleteRow) btnDeleteRow.addEventListener("click", deleteSelectedRows);

    const btnExport = document.getElementById("btnExport");
    if (btnExport) btnExport.addEventListener("click", exportFile);

    const btnReloadAudit = document.getElementById("btnReloadAudit");
    if (btnReloadAudit) btnReloadAudit.addEventListener("click", loadAuditHistory);

    const auditLimit = document.getElementById("auditLimit");
    if (auditLimit) auditLimit.addEventListener("change", loadAuditHistory);
    // auto recalc khi thay đổi giờ máy chạy / estimated / do
    const ch = document.getElementById("currentHours");
    if (ch) {
        ch.addEventListener("input", () => {
            recalcAll();
            applyFilter();
        });
    }

    const tbody = document.querySelector("#tasksTable tbody");
    if (tbody) {
        tbody.addEventListener("input", (e) => {
            const t = e.target;
            if (!t) return;
            if (t.classList && (t.classList.contains("estimated-input") || t.classList.contains("do-input"))) {
                recalcAll();
                applyFilter();
            }
        });
    }

    const filterCluster = document.getElementById("filterCluster");
    if (filterCluster) filterCluster.addEventListener("change", applyFilter);
    const filterStatus = document.getElementById("filterStatus");
    if (filterStatus) filterStatus.addEventListener("change", applyFilter);

    const lineSelector = document.getElementById("lineSelector");
    if (lineSelector) {
        lineSelector.addEventListener("change", () => {
            updatePageTitle();
            loadFromExcel();
            loadDashboard();
            loadAuditHistory();
        });
    }

    fillFilterMachine();

    loadUserRole().then(() => {
        loadLineList().then(() => {
            updatePageTitle(); // ✅ cập nhật tiêu đề theo line mặc định/đang chọn

            if (document.getElementById("lineSelector").value) {
                loadFromExcel();
            }
            loadDashboard();
        });
    });
}

window.initCritical = initCritical;
