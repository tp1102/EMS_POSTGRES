/******************************************************
 *  CRITICAL CONTROLLER – MULTI FILE SUPPORT
 *****************************************************/

const path = require("path");
const fs = require("fs");
const XLSX = require("xlsx");

const webpush = require("web-push");
const { readSheet } = require("../utils/excel");

const USERS_XLSX = path.join(__dirname, "..", "data", "users.xlsx");
const REMIND_SOON_THRESHOLD = 125; // ngưỡng "sắp tới hạn"

const SHEET_NAME = "Main";
const START_ROW = 7;

const HISTORY_FILE_NAME = "cr-control-history.xlsx";
const AUDIT_FILE_NAME = "cr-control-audit.xlsx";

const { sendPushToUser: sendPushToUserCommon } = require("../utils/pushService");
const {
    ensureCriticalFile,
    listCriticalLines,
    readCriticalTasks,
    writeCriticalTasks,
    readCriticalAudit,
    appendCriticalHistoryEntries,
    appendCriticalAuditEntries,
} = require("../repositories/criticalControlRepo");

// ===== Helper: lines allowed for current user =====
function getAllowedLinesForUser(req) {
    try {
        const user = req.session?.user;
        if (!user) return [];

        const role = String(user.role || "").trim().toLowerCase();

        // Admin: thấy tất cả line
        if (role === "admin") return null; // null = all

        // Supervisor & employee: dùng lines đã chuẩn hóa trong session
        if (role === "supervisor" || role === "employee") {
            const arr = parseLines(user.lines);  // ⚠ sử dụng sessionUser.lines
            return arr; // ví dụ ["15","16"]
        }

        // Role khác: không có quyền
        return [];
    } catch (e) {
        console.error("getAllowedLinesForUser error:", e);
        return [];
    }
}

// Chuẩn hóa & tách cột "lines" thành mảng line: ["15","16",...]
function parseLines(value) {
    if (value == null) return [];

    // đổi sang string, xóa khoảng trắng
    const s = String(value).trim().replace(/\s+/g, '');
    if (!s) return [];

    // Nếu có "," hoặc ";" thì coi là separator
    if (s.includes(',') || s.includes(';')) {
        return s
            .split(/[;,]/)
            .map(x => x.trim())
            .filter(Boolean);
    }

    // Nếu không có "," nhưng có "." → có thể Excel đổi "15,16" thành "15.16"
    if (s.includes('.')) {
        return s
            .split('.')
            .map(x => x.trim())
            .filter(Boolean);
    }

    // Còn lại: 1 giá trị duy nhất, ví dụ "15"
    return [s];
}

/**
 * Append history when tasks change result -> "Done"
 * @param {string} line
 * @param {Array<{ index: number, task: any }>} changes
 */
function appendHistory(line, changes) {
    if (!changes.length) return;

    const folder = path.join(__dirname, "..", "data", "Critical_Control");
    const HISTORY_FILE = path.join(folder, HISTORY_FILE_NAME);

    let wb;
    if (fs.existsSync(HISTORY_FILE)) {
        wb = XLSX.readFile(HISTORY_FILE);
    } else {
        wb = XLSX.utils.book_new();
    }

    const sheetName = `his_CCL${line}`;
    let ws = wb.Sheets[sheetName];

    // Nếu sheet chưa tồn tại -> tạo mới với header
    if (!ws) {
        const headers = [
            "Time",
            "Line",
            "RowIndex",
            "Machine",
            "Group",
            "Detail",
            "Works",
            "Reason",
            "PartNumber",
            "Qty",
            "Estimated",
            "NextTime",
            "Do",
            "Remind",
            "MakeDate",
            "Result",
            "DoneBy"
        ];
        ws = XLSX.utils.aoa_to_sheet([headers]);
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
    }

    const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
    let startRow = 1; // 0-based (row 0 = header)
    if (range) {
        startRow = range.e.r + 1;
    }

    const now = new Date();
    const timeStr = now.toISOString().replace("T", " ").substring(0, 19);

    const rowsToAdd = changes.map(({ index, task }) => ([
        timeStr,
        line,
        index + 1,
        task.machine || "",
        task.group || "",
        task.detail || "",
        task.works || "",
        task.reason || "",
        task.partNumber || "",
        task.qty || "",
        task.estimated || "",
        task.nextTime || "",
        task.doValue || "",
        task.remind || "",
        task.makeDate || "",
        task.result || "",
        task.doneBy || ""
    ]));

    XLSX.utils.sheet_add_aoa(ws, rowsToAdd, { origin: { r: startRow, c: 0 } });
    XLSX.writeFile(wb, HISTORY_FILE);
}
function _auditStr(v) {
    if (v == null) return "";
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
    try { return JSON.stringify(v); } catch { return String(v); }
}

/**
 * Append audit entries for any change (add/update/delete/setting currentHours)
 * @param {string} line
 * @param {{id?:string, fullName?:string, name?:string, role?:string}} actor
 * @param {Array<{ action: string, rowIndex: number, field: string, oldValue: any, newValue: any }>} entries
 */
function appendAudit(line, actor, entries) {
    try {
        if (!entries || !entries.length) return;

        const folder = path.join(__dirname, "..", "data", "Critical_Control");
        const AUDIT_FILE = path.join(folder, AUDIT_FILE_NAME);

        let wb;
        if (fs.existsSync(AUDIT_FILE)) wb = XLSX.readFile(AUDIT_FILE);
        else wb = XLSX.utils.book_new();

        const sheetName = `audit_CCL${line}`;
        let ws = wb.Sheets[sheetName];

        if (!ws) {
            const headers = [
                "Time",
                "Line",
                "Action",
                "RowIndex",
                "Field",
                "OldValue",
                "NewValue",
                "ActorId",
                "ActorName",
                "ActorRole"
            ];
            ws = XLSX.utils.aoa_to_sheet([headers]);
            XLSX.utils.book_append_sheet(wb, ws, sheetName);
        }

        const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
        let startRow = 1;
        if (range) startRow = range.e.r + 1;

        const now = new Date();
        const timeStr = now.toISOString().replace("T", " ").substring(0, 19);

        const actorId = actor?.id != null ? String(actor.id) : "";
        const actorName = actor?.fullName || actor?.name || "";
        const actorRole = actor?.role || "";

        const rowsToAdd = entries.map(e => ([
            timeStr,
            String(line),
            e.action || "",
            (e.rowIndex != null ? Number(e.rowIndex) : ""),
            e.field || "",
            _auditStr(e.oldValue),
            _auditStr(e.newValue),
            actorId,
            String(actorName),
            String(actorRole)
        ]));

        XLSX.utils.sheet_add_aoa(ws, rowsToAdd, { origin: { r: startRow, c: 0 } });
        XLSX.writeFile(wb, AUDIT_FILE);
    } catch (e) {
        console.error("appendAudit error:", e);
    }
}
// Gửi push tới 1 userId
function pushToUser(userId, title, body) {
    sendPushToUserCommon(userId, {
        title,
        body,
        icon: "/public/icons/ems-logo.png",
        badge: "/public/icons/ems-logo.png",
    }).catch((err) => {
        console.error("[criticalController] pushToUser error:", err);
    });
}

// Lấy danh sách giám sát phụ trách 1 line
function getSupervisorsForLine(line) {
    try {
        const users = readSheet(USERS_XLSX, "users");
        const target = String(line);

        const supIds = users
            .filter(u => String(u.role).trim() === "supervisor")
            .filter(u => u.lines != null)
            .filter(u => {
                const arr = parseLines(u.lines);
                return arr.includes(target);
            })
            .map(u => String(u.id));

        return supIds;
    } catch (e) {
        console.error("getSupervisorsForLine error:", e);
        return [];
    }
}

// Gửi thông báo khi có task Critical "sắp tới hạn"
function notifyNearDue(line, list) {
    if (!list || !list.length) return;

    const supIds = getSupervisorsForLine(line);
    if (!supIds.length) return;

    const count = list.length;

    const sample = list
        .slice(0, 3)
        .map(({ task }) => {
            const m = task.machine || "";
            const d = task.detail || "";
            const r = task.remind;
            return `- ${m} ${d} (Remind: ${r})`.trim();
        })
        .filter(Boolean);

    const body =
        `Line ${line} có ${count} task Critical Control sắp tới hạn (Remind ≤ ${REMIND_SOON_THRESHOLD}).` +
        (sample.length ? `\n${sample.join("\n")}` : "");

    supIds.forEach(id => {
        pushToUser(
            id,
            "⚠️ Critical Control sắp tới hạn",
            body
        );
    });
}

/* ---------------------------------------------------
   GET LIST OF ALL LINES (FILES)
--------------------------------------------------- */
exports.getCriticalLines = async (req, res) => {
    try {
        let lines = await listCriticalLines();

        const allowed = getAllowedLinesForUser(req);

        if (Array.isArray(allowed)) {
            if (!allowed.length) {
                lines = [];
            } else {
                lines = lines.filter(line => allowed.includes(String(line)));
            }
        }

        const files = lines.map(line => ({
            file: `cr-control ${line}.xlsx`,
            line: String(line),
        }));

        return res.json({ files });
    } catch (err) {
        console.error("GET lines error:", err);
        return res.status(500).json({ error: "Không thể đọc danh sách file" });
    }
};

/* ---------------------------------------------------
   DASHBOARD: TASK CHO 1 LINE
--------------------------------------------------- */
exports.getCriticalDashboard = async (req, res) => {
    try {
        const line = String(req.query.line || "").trim();
        if (!line) {
            return res.json({ ok: true, items: [] });
        }

        const { currentHours, tasks } = await readCriticalTasks(line);

        let total = 0;
        let over = 0;
        let soon = 0;
        let ok = 0;

        (tasks || []).forEach(task => {
            const estimated = Number(task.estimated || 0);
            const doValue = Number(task.doValue || 0);
            const nextTime = doValue + estimated;
            const remind = nextTime - (Number(currentHours) || 0);

            total++;

            if (remind < 0) over++;
            else if (remind <= REMIND_SOON_THRESHOLD) soon++;
            else ok++;
        });

        return res.json({
            ok: true,
            items: [{ line, total, over, soon, ok }],
        });
    } catch (err) {
        console.error("GET dashboard error:", err);
        return res.status(500).json({ ok: false, error: "Không thể đọc dashboard" });
    }
};

/* ---------------------------------------------------
   GET TASKS FOR SELECTED LINE
--------------------------------------------------- */
exports.getCriticalTasks = async (req, res) => {
    try {
        const line = String(req.query.line || "").trim();
        if (!line) return res.status(400).json({ error: "Thiếu line" });

        const allowed = getAllowedLinesForUser(req);
        if (Array.isArray(allowed) && !allowed.includes(String(line))) {
            return res.status(403).json({ error: "Không có quyền xem line này" });
        }

        const { currentHours, tasks } = await readCriticalTasks(line);

        return res.json({ currentHours, tasks });
    } catch (err) {
        console.error("GET tasks error:", err);
        return res.status(500).json({ error: "Lỗi đọc Critical Control" });
    }
};


/* ---------------------------------------------------
   SAVE TASKS FOR SELECTED LINE
--------------------------------------------------- */
exports.saveCriticalTasks = async (req, res) => {
    try {
        const { tasks, currentHours, line } = req.body || {};
        const l = String(line || "").trim();

        if (!l) return res.status(400).json({ error: "Thiếu line" });

        const allowed = getAllowedLinesForUser(req);
        if (Array.isArray(allowed) && !allowed.includes(String(l))) {
            return res.status(403).json({ error: "Không có quyền sửa line này" });
        }

        const newTasksInput = Array.isArray(tasks) ? tasks : [];

        const oldPayload = await readCriticalTasks(l);
        const oldCurrentHours = Number(oldPayload.currentHours || 0);
        const oldTasks = Array.isArray(oldPayload.tasks) ? oldPayload.tasks : [];

        const newCurrentHoursNum = Number(currentHours) || 0;

        const actor = {
            id: req.session?.user?.id,
            fullName: req.session?.user?.fullName,
            role: req.session?.user?.role,
        };

        function _num(v) {
            const n = Number(v);
            return Number.isFinite(n) ? n : 0;
        }

        function _isEmptyTask(t) {
            if (!t) return true;

            const textKeys = [
                "machine",
                "group",
                "detail",
                "works",
                "reason",
                "partNumber",
                "makeDate",
                "result",
                "doneBy"
            ];

            const hasText = textKeys.some(k => String(t?.[k] ?? "").trim() !== "");
            if (hasText) return false;

            const qty = _num(t?.qty);
            const estimated = _num(t?.estimated);
            const doValue = _num(t?.doValue);

            return qty === 0 && estimated === 0 && doValue === 0;
        }

        function _hasMeaning(key, v) {
            if (v == null) return false;
            if (typeof v === "string") return v.trim() !== "";

            if (key === "qty" || key === "estimated" || key === "doValue") {
                return _num(v) !== 0;
            }

            return true;
        }

        function _changed(key, ov, nv) {
            if (key === "qty" || key === "estimated" || key === "doValue") {
                return _num(ov) !== _num(nv);
            }

            return String(ov ?? "").trim() !== String(nv ?? "").trim();
        }

        const normalizedNewTasks = newTasksInput.map(t => {
            const est = Number(t?.estimated || 0);
            let doValue = Number(t?.doValue || 0);

            if (!doValue && t?.nextTime) {
                doValue = Number(t.nextTime || 0) - est;
            }

            const nextTime = doValue + est;
            const remind = nextTime - newCurrentHoursNum;

            return {
                ...t,
                estimated: est,
                doValue,
                nextTime,
                remind,
            };
        });

        const changes = [];
        const nearDueList = [];
        const auditEntries = [];

        if (oldCurrentHours !== newCurrentHoursNum) {
            auditEntries.push({
                action: "UPDATE_CURRENT_HOURS",
                rowIndex: 0,
                field: "currentHours",
                oldValue: oldCurrentHours,
                newValue: newCurrentHoursNum,
            });
        }

        const maxLen = Math.max(oldTasks.length, normalizedNewTasks.length);

        for (let i = 0; i < maxLen; i++) {
            const old = oldTasks[i] || null;
            const newTask = normalizedNewTasks[i] || null;

            const oldRes = old?.result || "";
            const newRes = newTask?.result || "";

            const oldRem = Number(old?.remind ?? 999999);
            const newRem = Number(newTask?.remind ?? 999999);

            if (newTask && newRes === "Done" && oldRes !== "Done") {
                changes.push({ index: i, task: newTask });
            }

            const wasSoon =
                oldRes !== "Done" &&
                oldRem >= 0 &&
                oldRem <= REMIND_SOON_THRESHOLD;

            const isSoon =
                newTask &&
                newRes !== "Done" &&
                newRem >= 0 &&
                newRem <= REMIND_SOON_THRESHOLD;

            if (isSoon && !wasSoon) {
                nearDueList.push({ index: i, task: newTask });
            }

            const fields = [
                ["machine", "Machine"],
                ["group", "Group"],
                ["detail", "Detail"],
                ["works", "Works"],
                ["reason", "Reason"],
                ["partNumber", "PartNumber"],
                ["qty", "Qty"],
                ["estimated", "Estimated"],
                ["doValue", "Do"],
                ["makeDate", "MakeDate"],
                ["result", "Result"],
                ["doneBy", "DoneBy"],
            ];

            const oldEmpty = _isEmptyTask(old);
            const newEmpty = _isEmptyTask(newTask);

            if (oldEmpty && !newEmpty) {
                const hasAny = fields.some(([k]) => _hasMeaning(k, newTask?.[k]));

                if (hasAny) {
                    auditEntries.push({
                        action: "ADD_ROW",
                        rowIndex: i + 1,
                        field: "*",
                        oldValue: "",
                        newValue: "added",
                    });

                    fields.forEach(([k, label]) => {
                        const v = newTask?.[k];

                        if (_hasMeaning(k, v)) {
                            auditEntries.push({
                                action: "SET",
                                rowIndex: i + 1,
                                field: label,
                                oldValue: "",
                                newValue: v,
                            });
                        }
                    });
                }
            } else if (!oldEmpty && newEmpty) {
                const hadAny = fields.some(([k]) => _hasMeaning(k, old?.[k]));

                if (hadAny) {
                    auditEntries.push({
                        action: "DELETE_ROW",
                        rowIndex: i + 1,
                        field: "*",
                        oldValue: "deleted",
                        newValue: "",
                    });

                    fields.forEach(([k, label]) => {
                        const v = old?.[k];

                        if (_hasMeaning(k, v)) {
                            auditEntries.push({
                                action: "UNSET",
                                rowIndex: i + 1,
                                field: label,
                                oldValue: v,
                                newValue: "",
                            });
                        }
                    });
                }
            } else if (!oldEmpty && !newEmpty) {
                fields.forEach(([k, label]) => {
                    const ov = old?.[k];
                    const nv = newTask?.[k];

                    if (_changed(k, ov, nv)) {
                        const oldValOut =
                            k === "qty" || k === "estimated" || k === "doValue"
                                ? _num(ov)
                                : ov;

                        const newValOut =
                            k === "qty" || k === "estimated" || k === "doValue"
                                ? _num(nv)
                                : nv;

                        auditEntries.push({
                            action: "UPDATE",
                            rowIndex: i + 1,
                            field: label,
                            oldValue: oldValOut,
                            newValue: newValOut,
                        });
                    }
                });
            }
        }

        await appendCriticalAuditEntries(l, actor, auditEntries);
        await appendCriticalHistoryEntries(l, changes);

        notifyNearDue(l, nearDueList);

        await writeCriticalTasks(l, {
            currentHours: newCurrentHoursNum,
            tasks: normalizedNewTasks,
        });

        return res.json({ ok: true });
    } catch (err) {
        console.error("SAVE error:", err);
        return res.status(500).json({ error: "Lỗi ghi Critical Control" });
    }
};

exports.exportCriticalFile = (req, res) => {
    try {
        const line = req.query.line;
        if (!line) return res.status(400).json({ error: "Thiếu line" });

        const fileName = `cr-control ${line}.xlsx`;
        const FILE = ensureCriticalFile(line);

        if (!fs.existsSync(FILE)) {
            return res.status(404).json({ error: "File không tồn tại" });
        }

        // Gửi file cho browser tải về
        res.download(FILE, fileName);
    } catch (err) {
        console.error("EXPORT critical file error:", err);
        res.status(500).json({ error: "Lỗi export file" });
    }
};

// chỉ trả role hiện tại để frontend biết có cho chỉnh sửa không
exports.getCriticalRole = (req, res) => {
    const role = req.session?.user?.role || "";
    res.json({ role });
};
/* ---------------------------------------------------
   GET AUDIT HISTORY FOR SELECTED LINE
--------------------------------------------------- */
exports.getCriticalAudit = async (req, res) => {
    try {
        const line = String(req.query.line || "").trim();
        if (!line) return res.status(400).json({ error: "Thiếu line" });

        const allowed = getAllowedLinesForUser(req);
        if (Array.isArray(allowed) && !allowed.includes(String(line))) {
            return res.status(403).json({ error: "Không có quyền xem line này" });
        }

        const limit = Math.min(Number(req.query.limit || 200) || 200, 1000);
        const items = await readCriticalAudit(line, limit);

        return res.json({ ok: true, items });
    } catch (err) {
        console.error("GET critical audit error:", err);
        return res.status(500).json({ ok: false, error: "Không thể đọc lịch sử thay đổi" });
    }
};