// routes/supervisor.js

const router = require("express").Router();
const path = require("path");
const multer = require("multer");
const { requireAuth } = require("../middleware/auth");

const uploadSchedule = multer({
  dest: path.join(__dirname, "..", "data", "improvements"),
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
});

const fs = require("fs");

// =======================
// HELPERS (safe filename)
// =======================
const _safe = (v, maxLen = 60) => {
  const s0 = String(v ?? "").trim();
  if (!s0) return "";

  // Loại ký tự không hợp lệ trong tên file (đặc biệt trên Windows)
  // < > : " / \ | ? * và ký tự điều khiển.
  let s = s0.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
  s = s.replace(/\s+/g, "_");
  s = s.replace(/_+/g, "_");
  s = s.replace(/^_+|_+$/g, "");
  if (s.length > maxLen) s = s.slice(0, maxLen);
  return s;
};

const _pad2 = (n) => String(n).padStart(2, "0");
const _pad3 = (n) => String(n).padStart(3, "0");
const _ts = () => {
  const d = new Date();
  return (
    d.getFullYear() +
    _pad2(d.getMonth() + 1) +
    _pad2(d.getDate()) +
    "_" +
    _pad2(d.getHours()) +
    _pad2(d.getMinutes()) +
    _pad2(d.getSeconds()) +
    "_" +
    _pad3(d.getMilliseconds())
  );
};
// =======================
// IMPROVEMENTS UPLOAD DIR
// =======================
const improveUploadDir = path.join(__dirname, "..", "data", "improvements_files", "improve_uploads");
try {
  fs.mkdirSync(improveUploadDir, { recursive: true });
} catch (e) {
  console.error("[improveUploadDir] mkdir failed:", e?.message || e);
}

const improveStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, improveUploadDir),
  filename: (req, file, cb) => {
    const code = _safe(req.body?.code || req.body?.maDeXuat || req.body?.improveCode);
    const line = _safe(req.body?.line);
    const mi = _safe(req.body?.mi);

    let type = "other";
    if (file.fieldname === "problemPhoto") type = "problem";
    else if (file.fieldname === "ideaPhoto") type = "idea";
    else if (file.fieldname === "resultPhotos") type = "result";

    // index riêng cho từng nhóm ảnh
    req.__imp_problem_i = req.__imp_problem_i || 0;
    req.__imp_idea_i = req.__imp_idea_i || 0;
    req.__imp_result_i = req.__imp_result_i || 0;

    let idx = "";
    if (type === "problem") {
      req.__imp_problem_i += 1;
      idx = `_${String(req.__imp_problem_i).padStart(2, "0")}`;
    } else if (type === "idea") {
      req.__imp_idea_i += 1;
      idx = `_${String(req.__imp_idea_i).padStart(2, "0")}`;
    } else if (type === "result") {
      req.__imp_result_i += 1;
      idx = `_${String(req.__imp_result_i).padStart(2, "0")}`;
    }

    const ext = (require("path").extname(file.originalname || "") || "").toLowerCase();
    const ts = _ts();
    const base = `IMP_${code || "NO_CODE"}_${line || "NO_LINE"}_${mi || "NO_MI"}_${type}${idx}_${ts}`;
    cb(null, base + (ext && ext.length <= 10 ? ext : ""));
  },
});

const uploadImprove = multer({
  storage: improveStorage,
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
});
// =====================
// PM REPORT upload images
// =====================
// ✅ Không lưu ảnh ra ngoài nữa: dùng memoryStorage để nhận buffer rồi nhúng vào Excel (lưu dạng dataURL trong cell)
const uploadPmReportImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/^image\//.test(file.mimetype || "")) return cb(new Error("Only image"));
    cb(null, true);
  },
});

const {
  linesHistory,
  exportHandoverHistory,
  adjustShiftTime,
  adjustmentsHistory,

  scheduleMeta,
  getShiftEmployees,
  getSchedule,
  addSchedule,
  deleteSchedule,
  exportSchedule,
  updateSchedule,
  importScheduleFromTimesheet,
  importScheduleFromRemoteApi,

  supervisorHandoverDetail,
  supervisorHandoverTasks,

  weeklyCheckinHandoverStats,

  // ✅ IMPROVEMENTS
  improvementsList,
  improvementsDownloadFile,
  improvementsDelete,
  improvementsApprove,
  improvementsTemplateModel,
  improvementsModel,
  improvementsEditData,
  improvementsCreate,
  improvementsUpdate,
  // ✅ PM REPORT (Báo cáo sau bảo dưỡng)
  pmReportMeta,
  pmReportList,
  pmReportAdd,
  pmReportUpdate,
  pmReportDelete,
  pmReportUploadImage,
  pmReportGetImage,
  pmReportEmployees,

} = require("../controllers/supervisorController");

// ✅ Cho phép Supervisor + Admin vào cùng route (để admin duyệt cải tiến)
router.use(requireAuth, (req, res, next) => {
  const role = String(req.session?.user?.role || "").toLowerCase();
  if (["supervisor", "admin", "superadmin"].includes(role)) return next();
  return res.status(403).json({ ok: false, error: "Forbidden" });
});

// =====================================================
// Lịch sử giao ca + chỉnh giờ ca
// =====================================================
router.get("/lines/history", linesHistory);
router.get("/lines/history/export", exportHandoverHistory);

router.get("/lines/handover/detail", supervisorHandoverDetail);
router.get("/lines/handover/tasks", supervisorHandoverTasks);

router.post("/lines/adjust", adjustShiftTime);
router.get("/lines/adjustments", adjustmentsHistory);

// ✅ thống kê theo tuần cho biểu đồ (line chart + donut)
router.get("/lines/weekly-stats", weeklyCheckinHandoverStats);

// =====================================================
// Lịch làm việc
// =====================================================
router.get("/schedule/meta", scheduleMeta);
router.get("/schedule/employees", getShiftEmployees); // optional
router.get("/schedule", getSchedule);
router.post("/schedule", addSchedule);
router.delete("/schedule/:id", deleteSchedule);
router.get("/schedule/export", exportSchedule);
router.put("/schedule/update", updateSchedule);

router.post("/schedule/import-timesheet", uploadSchedule.single("file"), importScheduleFromTimesheet);
router.post("/schedule/import-timesheet-remote", importScheduleFromRemoteApi);

// =====================================================
// ✅ IMPROVEMENTS (Đề xuất cải tiến)
// =====================================================
router.get("/improvements", improvementsList);

router.get("/improvements/template-model", improvementsTemplateModel);
router.get("/improvements/model/:id", improvementsModel);
router.get("/improvements/edit-data/:id", improvementsEditData);

router.post(
  "/improvements/create",
  uploadImprove.fields([
    { name: "problemPhoto", maxCount: 3 },
    { name: "ideaPhoto", maxCount: 3 },
    { name: "resultPhotos", maxCount: 6 },
  ]),
  improvementsCreate
);

router.post(
  "/improvements/update/:id",
  uploadImprove.fields([
    { name: "problemPhoto", maxCount: 3 },
    { name: "ideaPhoto", maxCount: 3 },
    { name: "resultPhotos", maxCount: 6 },
  ]),
  improvementsUpdate
);
// ✅ NEW: PM REPORT (Báo cáo sau bảo dưỡng)
router.get("/pm-report/meta", pmReportMeta);
router.get("/pm-report", pmReportList);
router.post("/pm-report/add", pmReportAdd);
router.post("/pm-report/update/:tt", pmReportUpdate);
router.delete("/pm-report/delete/:tt", pmReportDelete);
router.post("/pm-report/upload-image", uploadPmReportImage.single("image"), pmReportUploadImage);
router.get("/pm-report/employees", pmReportEmployees);

router.get("/pm-report/image/:name", pmReportGetImage);

// File download / delete / approve
router.get("/improvements/file/:id", improvementsDownloadFile);
router.delete("/improvements/:id", improvementsDelete);
router.post("/improvements/approve", improvementsApprove);

module.exports = router;
