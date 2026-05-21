const express = require("express");
const router = express.Router();
const criticalController = require("../controllers/criticalController");

// GET: danh sách file line
router.get("/critical-lines", criticalController.getCriticalLines);

// GET: dashboard tasks theo line
router.get("/critical-dashboard", criticalController.getCriticalDashboard);

router.get("/critical-role", criticalController.getCriticalRole);
// GET: load dữ liệu theo line
router.get("/critical-tasks", criticalController.getCriticalTasks);

// POST: lưu dữ liệu theo line
router.post("/critical-tasks", criticalController.saveCriticalTasks);

router.get("/critical-tasks/export", criticalController.exportCriticalFile);

// GET: audit history theo line
router.get("/critical-audit", criticalController.getCriticalAudit);

module.exports = router;
