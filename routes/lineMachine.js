const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/LineMachineController");

const path = require("path");
const fs = require("fs");
const multer = require("multer");

const TMP_DIR = path.join(__dirname, "..", "data", "_uploads_tmp");
fs.mkdirSync(TMP_DIR, { recursive: true });

// Upload temp vào thư mục tạm (controller sẽ move vào đúng folder Details/<id>/)
const upload = multer({
  dest: TMP_DIR,
  limits: {
    fileSize: 200 * 1024 * 1024, // 200MB (tuỳ bạn chỉnh)
  },
});

// ============================
// ✅ READ APIs (đang có)
// ============================

// List lines
router.get("/lines", ctrl.getLines);

// List machines in a line
router.get("/lines/:lineId/machines", ctrl.getMachines);

// Tổng TODO + Checklist của cả line
router.get("/lines/:lineId/work-summary", ctrl.getLineWorkSummary);

// List details in a machine (thường là 11 mục Thông tin)
router.get("/lines/:lineId/machines/:machineId/details", ctrl.getDetails);

// List files in a detail
router.get(
  "/lines/:lineId/machines/:machineId/details/:detailId/files",
  ctrl.getFiles
);

// Download file (query param: path=relative/path/from/Line_Machine)
router.get("/download", ctrl.download);
router.get("/preview", ctrl.preview);

// QR lookup: /qr?code=...
router.get("/qr", ctrl.lookupQr);

// ============================
// ✅ XLSX inline edit (MainScreen)
// ============================
// body: { path: string, sheet?: string, changes: [{r:number,c:number,value:any}] }
router.post(
  "/excel/update",
  express.json({ limit: "10mb" }),
  ctrl.updateExcelCells
);

// ============================
// ✅ WRITE APIs (mới thêm)
// ============================

/**
 * Thêm "Chi tiết máy" (Component) mới cho 1 machine
 * body: { name: string, componentId?: string }
 */   
router.post(
  "/lines/:lineId/machines/:machineId/components",
  express.json(),
  ctrl.addComponent
);

/**
 * Upload file vào 1 mục Thông tin (Details/01..11)
 * form-data: file=<binary>
 * (optional) form-data: rename=<newName.ext>  // nếu muốn rename
 */
router.post(
  "/lines/:lineId/machines/:machineId/details/:detailId/upload",
  upload.single("file"),
  ctrl.uploadDetailFile
);
// ============================
// ✅ TODO APIs (per machine)
// ============================

// Get todo list + summary
router.get(
  "/lines/:lineId/machines/:machineId/todo",
  ctrl.getTodo
);

// Add new task
router.post(
  "/lines/:lineId/machines/:machineId/todo/add",
  express.json(),
  ctrl.todoAdd
);

// Toggle done
router.post(
  "/lines/:lineId/machines/:machineId/todo/toggle",
  express.json(),
  ctrl.todoToggle
);

// Import file (xlsx/csv/json) to append/merge
router.post(
  "/lines/:lineId/machines/:machineId/todo/import",
  upload.single("file"),
  ctrl.todoImport
);

// Delete task (supervisor/admin only)
router.post(
  "/lines/:lineId/machines/:machineId/todo/delete",
  express.json(),
  ctrl.todoDelete
);

module.exports = router;
