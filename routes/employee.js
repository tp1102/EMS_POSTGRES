// routes/employee.js

const router = require("express").Router();
const path = require("path");
const fs = require("fs");
const multer = require("multer");

const { requireAuth, requireRole } = require("../middleware/auth");
const {
  currentShift,
  handoverShift,
  submitHandover,
  myHistory,
  checkinShift,
  weeklySchedule,
  getHandoverDetail,
  getHandoverTasks,
  myLines,
  pmReportMeta,
  pmReportList,
  pmReportAdd,
  pmReportUpdate,
  pmReportDelete,
  // ✅ NEW: improvements
  listMyImprovements,
  getMyImprovementEditData,
  createImprovement,
  updateMyImprovement,
  downloadMyImprovementFile,
  improveTemplateModel,
  myImprovementModel,
  pmReportUploadImage,
  pmReportGetImage,
} = require("../controllers/employeeController");

// =======================
// MAIN MIDDLEWARE
// =======================
router.use(requireAuth, requireRole("employee"));

// =======================
// HELPERS / UPLOAD CONFIG (multer)
// =======================
const uploadDir = path.join(__dirname, "..", "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "");
    cb(null, Date.now() + "-" + file.fieldname + ext);
  },
});

const uploadHandover = multer({
  storage, // lưu ở /uploads
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
});
// =====================
// PM REPORT upload images
// =====================
const uploadPmReportImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/^image\//.test(file.mimetype || "")) return cb(new Error("Only image"));
    cb(null, true);
  },
});

// =======================
// HELPERS (safe filename)
// =======================
const _safe = (v, maxLen = 60) => {
  const s0 = String(v ?? "").trim();
  if (!s0) return "";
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

// =======================
// MAIN ROUTER
// =======================

// Shift
router.get("/current-shift", currentShift);
router.get("/handover-shift", handoverShift);

// Nhận ca – có ảnh
router.post("/checkin", uploadHandover.single("photo"), checkinShift);

router.post(
  "/handovers",
  uploadHandover.fields([
    { name: "photo", maxCount: 1 },
    { name: "photos", maxCount: 10 },
  ]),
  submitHandover
);

// Lịch sử
router.get("/history", myHistory);

// Lịch làm việc tuần
router.get("/schedule", weeklySchedule);

// Detail / tasks
router.get("/handover/detail", getHandoverDetail);
router.get("/handover/tasks", getHandoverTasks);

// Lines
router.get("/my-lines", myLines);

// ✅ NEW: PM REPORT (Báo cáo sau bảo dưỡng)
router.get("/pm-report/meta", pmReportMeta);
router.get("/pm-report", pmReportList);
router.post("/pm-report/add", pmReportAdd);
router.post("/pm-report/update/:tt", pmReportUpdate);
router.delete("/pm-report/delete/:tt", pmReportDelete);
router.post("/pm-report/upload-image", uploadPmReportImage.single("image"), pmReportUploadImage);
router.get("/pm-report/image/:name", pmReportGetImage);
// =====================================================
// ✅ IMPROVEMENTS (Đề xuất cải tiến)
// =====================================================
router.get("/improvements", listMyImprovements);

// Template model (ExcelJS -> JSON model) để render y hệt Excel
router.get("/improvements/template-model", improveTemplateModel);

// Model của file đã tạo (employee chỉ xem file của mình)
router.get("/improvements/model/:id", myImprovementModel);

router.post(
  "/improvements/create",
  uploadImprove.fields([
    { name: "problemPhoto", maxCount: 3 },
    { name: "ideaPhoto", maxCount: 3 },
    { name: "resultPhotos", maxCount: 6 },
  ]),
  createImprovement
);

router.get("/improvements/file/:id", downloadMyImprovementFile);

router.get("/improvements/edit-data/:id", getMyImprovementEditData);

router.post(
  "/improvements/update/:id",
  uploadImprove.fields([
    { name: "problemPhoto", maxCount: 3 },
    { name: "ideaPhoto", maxCount: 3 },
    { name: "resultPhotos", maxCount: 6 },
  ]),
  updateMyImprovement
);

module.exports = router;
