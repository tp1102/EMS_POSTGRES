const router = require("express").Router();
const path = require("path");
const fs = require("fs");
const { requireAuth, requireRole } = require("../middleware/auth");
const {
  saveSubscription,
  removeSubscription,
} = require("../repositories/pushSubscriptionRepo");
const { getMyWeeklyTasks, updateMyWeeklyTask } = require('../controllers/weeklyTasksController');

const {
  addTasks,
  getCurrentTasks,
  getTasksForHandover,
  updateTaskStates,
  addHandoverTasks,
  finalizeEmployeeHandoverTasks,
  getSupervisorTaskHistory,
  startShiftReminderJob,
  cancelSupervisorTasks,
  getTaskNotifications
} = require("../controllers/tasksController");

// Khởi động job nhắc ca khi server load module routes/tasks
startShiftReminderJob();

// Supervisor thêm nhiệm vụ
router.post("/supervisor/add", requireAuth, requireRole("supervisor"), addTasks);

// Nhân viên lấy nhiệm vụ nhận ca
router.get("/employee/current", requireAuth, requireRole("employee"), getCurrentTasks);

// Nhân viên lấy nhiệm vụ giao ca (checkbox)
router.get("/employee/handover", requireAuth, requireRole("employee"), getTasksForHandover);

// Nhân viên cập nhật trạng thái checkbox
router.post("/employee/update", requireAuth, requireRole("employee"), updateTaskStates);

// Giám sát xem lịch sử nhiệm vụ
router.get("/supervisor/history", requireAuth, requireRole("supervisor"), getSupervisorTaskHistory);

// Chuông thông báo nhiệm vụ
router.get("/notifications", requireAuth, getTaskNotifications);

router.post("/employee/handover/finalize", requireAuth, requireRole("employee"), finalizeEmployeeHandoverTasks);

// Giám sát huỷ nhiệm vụ
router.post("/supervisor/cancel", requireAuth, requireRole("supervisor"), cancelSupervisorTasks);

router.post("/push/save", requireAuth, async (req, res) => {
  try {
    const user = req.session.user;
    const newSub = req.body;

    if (!user?.id) {
      return res.status(401).json({ ok: false, error: "Chưa đăng nhập" });
    }

    if (!newSub?.endpoint || !newSub?.keys?.p256dh || !newSub?.keys?.auth) {
      return res.status(400).json({ ok: false, error: "Subscription không hợp lệ" });
    }

    await saveSubscription(user.id, newSub);

    return res.json({ ok: true });
  } catch (err) {
    console.error("[tasks push/save] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Không lưu được push subscription" });
  }
});

router.post("/push/unsubscribe", requireAuth, async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    const user = req.session.user;

    if (!user?.id) {
      return res.status(401).json({ ok: false, error: "Chưa đăng nhập" });
    }

    if (!endpoint) {
      return res.json({ ok: true });
    }

    await removeSubscription(user.id, endpoint);

    return res.json({ ok: true });
  } catch (err) {
    console.error("[tasks push/unsubscribe] ERROR:", err);
    return res.status(500).json({ ok: false, error: "Không xoá được push subscription" });
  }
});

router.post(
  "/handover/add",
  requireAuth,
  requireRole("employee"),
  addHandoverTasks
);


// =============================
// Weekly tasks (employee + supervisor)
// =============================
router.get('/weekly/my', requireAuth, getMyWeeklyTasks);
router.post('/weekly/update', requireAuth, updateMyWeeklyTask);


module.exports = router;
