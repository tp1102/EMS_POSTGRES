// ========================================
// 📌 IMPORT MODULES
// ========================================
const express = require("express");
const session = require("express-session");
const path = require("path");
const cors = require("cors");
const XLSX = require("xlsx");
const fs = require("fs");
const cron = require("node-cron");
require("dotenv").config();

const { autoImportScheduleCycle } = require("./controllers/supervisorController");
const { autoImportLegacyLeDaily } = require("./controllers/reportController");
const { autoImportScoringPreviousWeek } = require("./controllers/scoringAutoController");

const {
  SCORING_SHEETS,
  readScoringSheet,
  writeScoringSheet,
} = require("./repositories/scoringRepo");

const { requireAuth, requireRole } = require("./middleware/auth");

const dayjs = require("dayjs");

// (Giữ lại nếu nơi khác đang dùng weekOfYear; không ảnh hưởng)
const weekOfYear = require("dayjs/plugin/weekOfYear");
dayjs.extend(weekOfYear);

// ✅ ISO week (khớp logic UI theo ISO week)
const isoWeek = require("dayjs/plugin/isoWeek");
dayjs.extend(isoWeek);

// ROUTES
const authRoutes = require("./routes/auth");
const employeeRoutes = require("./routes/employee");
const supervisorRoutes = require("./routes/supervisor");
const emsRoutes = require("./routes/ems");
const userRoutes = require("./routes/user");
const tasksRoutes = require("./routes/tasks");
const planRoutes = require("./routes/plan");

// Line → Machine (filesystem browse)
const publicLineMachineRoutes = require("./routes/publicLineMachine");
const lineMachineRoutes = require("./routes/lineMachine");

const adminRoutes = require("./routes/admin");
const criticalRoutes = require("./routes/critical");
const reportRoutes = require("./routes/report");
const scoringAutoRoutes = require("./routes/scoringAuto");

const app = express();

// ========================================
// 📌 SERVE SERVICE WORKER + MANIFEST
// ========================================
app.get("/sw.js", (req, res) => {
  res.sendFile(path.join(__dirname, "sw.js"));
});

app.get("/manifest.json", (req, res) => {
  res.setHeader("Content-Type", "application/manifest+json");
  res.sendFile(path.join(__dirname, "manifest.json"));
});

// ========================================
// 📌 CONFIG WEB PUSH
// ========================================
const webpush = require("web-push");
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "mailto:admin@example.com",
  process.env.VAPID_PUBLIC,
  process.env.VAPID_PRIVATE
);

// ========================================
// 📌 MIDDLEWARE
// ========================================
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// ========================================
// 📌 SESSION CONFIG
// ========================================
app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev-secret-key",
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 1000 * 60 * 60 * 8,
      httpOnly: true,
      secure: false,
      sameSite: "lax",
    },
  })
);

// ========================================
// 📌 CACHE CONTROL
// ========================================
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "-1");
  next();
});

// ========================================
// 📌 SERVE STATIC FILES
// ========================================
app.get("/public/admin.html", requireAuth, requireRole("admin"), (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// ✅ Protect Admin Employee Management screen
app.get("/public/admin_employees.html", requireAuth, requireRole("admin"), (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin_employees.html"));
});

app.get("/public/REPORT/report.html", requireAuth, (req, res) => {
  const role = req.session?.user?.role;
  if (role !== "supervisor" && role !== "admin") return res.status(403).send("Forbidden");
  res.sendFile(path.join(__dirname, "public", "REPORT", "report.html"));
});

// ✅ Protect Plan screen HTML (JS/CSS are served via /public)
app.get("/public/PLAN/plan.html", requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "PLAN", "plan.html"));
});

app.use("/public", express.static(path.join(__dirname, "public")));
app.use("/data", express.static(path.join(__dirname, "data")));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));
app.use(
  "/uploads/improve_uploads",
  express.static(path.join(__dirname, "data", "improvements_files", "improve_uploads"))
);
// ========================================
// 📌 VIEW ROUTES
// ========================================
app.get("/", (req, res) => {
  if (req.session?.user) return res.redirect("/menu"); // hoặc "/app"
  res.sendFile(path.join(__dirname, "public", "login.html"), {
    headers: { "Service-Worker-Allowed": "/" },
  });
});

function serveMenu(req, res) {
  if (!req.session?.user) return res.redirect("/");
  return res.sendFile(path.join(__dirname, "public", "Menu.html"));
}

// Menu root + deep-links
app.get("/menu", serveMenu);
app.get("/menu/*", serveMenu);

// Optional aliases (nice URLs)
app.get("/handover", (req, res) => res.redirect("/menu/handover"));
app.get("/handover/*", (req, res) =>
  res.redirect("/menu/handover" + req.path.replace(/^\/handover/, ""))
);

app.get("/ems", (req, res) => res.redirect("/menu/devices"));
app.get("/ems/*", (req, res) =>
  res.redirect("/menu/devices" + req.path.replace(/^\/ems/, ""))
);

app.get("/critical", (req, res) => res.redirect("/menu/critical"));
app.get("/critical/*", (req, res) =>
  res.redirect("/menu/critical" + req.path.replace(/^\/critical/, ""))
);

app.get("/plan", (req, res) => res.redirect("/menu/plan"));
app.get("/plan/*", (req, res) =>
  res.redirect("/menu/plan" + req.path.replace(/^\/plan/, ""))
);

app.get("/admin-tasks", (req, res) => res.redirect("/menu/admin"));
app.get("/admin-tasks/*", (req, res) =>
  res.redirect("/menu/admin" + req.path.replace(/^\/admin-tasks/, ""))
);

app.get("/report", (req, res) => res.redirect("/menu/report"));
app.get("/report/*", (req, res) =>
  res.redirect("/menu/report" + req.path.replace(/^\/report/, ""))
);

app.get("/app", (req, res) => {
  if (!req.session.user) return res.redirect("/");

  const role = req.session.user.role;

  if (role === "employee") {
    return res.sendFile(path.join(__dirname, "public", "employee.html"));
  }

  if (role === "supervisor" || role === "admin") {
    return res.sendFile(path.join(__dirname, "public", "supervisor.html"));
  }

  return res.redirect("/");
});

// ========================================
// 📌 API ROUTES
// ========================================
app.use("/api", authRoutes);
app.use("/api/employee", employeeRoutes);
app.use("/api/supervisor", supervisorRoutes);
app.use("/api/ems", emsRoutes);
app.use("/api/user", userRoutes);
app.use("/api/tasks", tasksRoutes);
app.use("/api/plan", planRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api", reportRoutes);
app.use("/api", criticalRoutes);
app.use("/api/scoring-auto", scoringAutoRoutes);

// ✅ Public Line_Machine APIs (QR view - no login, read-only by default)
app.use("/api/public/line-machine", publicLineMachineRoutes);
// ✅ Protected Line_Machine APIs (MainScreen / internal use - requires login)
app.use("/api/line-machine", requireAuth, lineMachineRoutes);

// ========================================
// ✅ API PHỤ TRỢ
// ========================================
app.get("/api/me", (req, res) => {
  res.json({ user: req.session.user || null });
});

// ========================================
// ✅ ISO week-year helper (không cần isoWeekYear plugin)
// ========================================
function getISOWeekYear(d) {
  // isoWeekday(): Monday=1 ... Sunday=7 (có trong isoWeek plugin)
  const isoDow = d.isoWeekday();
  const thursday = d.add(4 - isoDow, "day");
  return thursday.year();
}

// =======================
// ✅ CRON LỊCH LƯU DỮ LIỆU
// =======================
const SAVE_CRON = "0 1 * * *"; // 01:00 AM mỗi ngày
cron.schedule(
  SAVE_CRON,
  async () => {
  console.log("Cron: chạy lưu dữ liệu...", new Date().toLocaleString("vi-VN"));
  try {
    await saveWeeklyData();
  } catch (err) {
    console.error("[SAVE_WEEKLY] Lỗi:", err);
  }
},
  { timezone: "Asia/Bangkok" }
);

const IMPORT_SCHEDULE_WEEKLY_CRON = "0 6 * * *"; // 06:00 sáng mỗi ngày

cron.schedule(
  IMPORT_SCHEDULE_WEEKLY_CRON,
  async () => {
    console.log("[cron] Bắt đầu tự động import lịch theo chu kỳ 26→25...", new Date().toLocaleString("vi-VN"));
    try {
      await autoImportScheduleCycle();
      console.log("[cron] Import lịch theo chu kỳ thành công");
    } catch (err) {
      console.error("[cron] Import lịch theo chu kỳ thất bại:", err);
    }
  },
  { timezone: "Asia/Ho_Chi_Minh" }
);

if (process.env.RUN_IMPORT_SCHEDULE_NOW === "1") {
  autoImportScheduleCycle()
    .then(() => console.log("[manual-test] import lịch theo chu kỳ OK"))
    .catch((err) => console.error("[manual-test] import lịch theo chu kỳ FAIL:", err));
}

const IMPORT_LE_DAILY_CRON = "30 6 * * *"; // 06:30 sáng mỗi ngày

cron.schedule(
  IMPORT_LE_DAILY_CRON,
  async () => {
    const targetDate = dayjs().subtract(1, "day").format("YYYY-MM-DD");
    console.log("[cron] Bắt đầu tự động import LE/EPL...", {
      targetDate,
      at: new Date().toLocaleString("vi-VN"),
    });

    try {
      const result = await autoImportLegacyLeDaily(targetDate);
      console.log("[cron] Import LE/EPL thành công", result);
    } catch (err) {
      console.error("[cron] Import LE/EPL thất bại:", err);
    }
  },
  { timezone: "Asia/Bangkok" }
);

if (process.env.RUN_IMPORT_LE_NOW === "1") {
  const targetDate = dayjs().subtract(1, "day").format("YYYY-MM-DD");

  autoImportLegacyLeDaily(targetDate)
    .then((result) => {
      console.log("[manual-test] import LE/EPL OK", result);
    })
    .catch((err) => {
      console.error("[manual-test] import LE/EPL FAIL:", err);
    });
}

const IMPORT_SCORING_WEEKLY_CRON = "0 7 * * 1"; // 07:00 sáng thứ 2 hàng tuần

cron.schedule(
  IMPORT_SCORING_WEEKLY_CRON,
  async () => {
    console.log("[cron] Bắt đầu tự động import SCORING tuần trước...", {
      at: new Date().toLocaleString("vi-VN"),
    });

    try {
      const result = await autoImportScoringPreviousWeek();

      console.log("[cron] Import SCORING thành công", {
        week: result.week,
        year: result.year,
        from: result.from,
        to: result.to,
        updatedRows: result.saved?.updatedRows || 0,
        updatedCells: result.saved?.updatedCells || 0,
        summary: result.summary,
      });
    } catch (err) {
      console.error("[cron] Import SCORING thất bại:", err);
    }
  },
  { timezone: "Asia/Bangkok" }
);

if (process.env.RUN_IMPORT_SCORING_NOW === "1") {
  autoImportScoringPreviousWeek()
    .then((result) => {
      console.log("[manual-test] import SCORING OK", {
        week: result.week,
        year: result.year,
        from: result.from,
        to: result.to,
        updatedRows: result.saved?.updatedRows || 0,
        updatedCells: result.saved?.updatedCells || 0,
      });
    })
    .catch((err) => {
      console.error("[manual-test] import SCORING FAIL:", err);
    });
}

// ========================================
// ✅ SAVE WEEKLY DATA (HISTORY)
// ========================================
async function saveWeeklyData() {
  const sourceData = await readScoringSheet(SCORING_SHEETS.score);
  let historyData = await readScoringSheet(SCORING_SHEETS.history);

  if (!Array.isArray(sourceData) || sourceData.length === 0) return;
  if (!Array.isArray(historyData)) historyData = [];

  const headers = Object.keys(sourceData[0] || {});
  const excludeCols = ["Personal Image", "MTTR", "MTTTR", "Điểm_1"];
  const roleHeader = "Chức vụ";
  const extraCols = ["Tuần", "Năm", "Tuần hiển thị", "Ngày lưu"];

  const now = dayjs();
  const currentWeek = now.isoWeek();
  const currentISOYear = getISOWeekYear(now);

  let prevWeek = currentWeek - 1;
  let prevYear = currentISOYear;

  if (prevWeek < 1) {
    prevYear = currentISOYear - 1;
    prevWeek = dayjs(`${prevYear}-12-28`).isoWeek();
  }

  const weekLabel = `Tuần ${prevWeek} - ${prevYear}`;
  const timeStr = new Date().toLocaleString("vi-VN");

  const keepHeaders = headers.filter((h) => !excludeCols.includes(h) && h !== roleHeader);

  const existingMap = new Map();
  for (let i = 0; i < historyData.length; i++) {
    const r = historyData[i];
    if (r && r.ID && r["Tuần hiển thị"] === weekLabel) {
      existingMap.set(String(r.ID), i);
    }
  }

  let nextSTT = 0;
  for (const r of historyData) {
    const n = Number(r?.STT);
    if (Number.isFinite(n) && n > nextSTT) nextSTT = n;
  }

  let updatedCount = 0;
  let insertedCount = 0;
  let skippedCount = 0;

  for (const row of sourceData) {
    if (!row || row.ID === undefined || row.ID === null || String(row.ID).trim() === "") {
      skippedCount += 1;
      continue;
    }

    const idKey = String(row.ID);

    const base = {};
    for (const h of keepHeaders) base[h] = row[h] ?? "";

    const newRow = {
      STT: null,
      ...base,
      Tuần: prevWeek,
      Năm: prevYear,
      "Tuần hiển thị": weekLabel,
      "Ngày lưu": timeStr,
      [roleHeader]: row[roleHeader] ?? "",
    };

    if (existingMap.has(idKey)) {
      const idx = existingMap.get(idKey);
      const oldSTT = historyData[idx]?.STT;
      newRow.STT = oldSTT ?? "";
      historyData[idx] = newRow;
      updatedCount += 1;
    } else {
      nextSTT += 1;
      newRow.STT = nextSTT;
      historyData.push(newRow);
      insertedCount += 1;
    }
  }

  await writeScoringSheet(SCORING_SHEETS.history, historyData);

  console.log(
    `[SAVE_WEEKLY] ${timeStr} | ${weekLabel} | inserted=${insertedCount}, updated=${updatedCount}, skipped=${skippedCount}, totalHistory=${historyData.length}`
  );
}

// ========================================
// 📌 FALLBACK REDIRECT (PHẢI ĐỂ CUỐI CÙNG)
// ========================================
app.use((req, res) => {
  res.redirect("/");
});

// ========================================
// 🚀 START SERVER (HTTP)
// ========================================
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ EMS server running at http://localhost:${PORT}`);
});
