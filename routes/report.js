const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth');

const reportController = require('../controllers/reportController');

// ===== Supervisor =====
router.get('/supervisor/report/daily', requireAuth, requireRole('supervisor'), reportController.getMyDailyReport);
router.post('/supervisor/report/daily', requireAuth, requireRole('supervisor'), reportController.saveMyDailyReport);

// ===== Admin =====
router.get('/admin/report/supervisors', requireAuth, requireRole('admin'), reportController.getReportSupervisors);
router.get('/admin/report/daily', requireAuth, requireRole('admin'), reportController.getDailyReportAdmin);

// Admin: tổng hợp tất cả line (mọi giám sát)
router.get('/admin/report/daily-all', requireAuth, requireRole('admin'), reportController.getDailyReportAdminAll);

// Admin: chỉ lưu phần "Giải trình LE không đạt" theo 1 giám sát
router.post('/admin/report/daily-explain', requireAuth, requireRole('admin'), reportController.saveDailyReportAdminExplain);

// Admin: lưu phần "Giải trình LE không đạt" cho TẤT CẢ line
router.post('/admin/report/daily-explain-all', requireAuth, requireRole('admin'), reportController.saveDailyReportAdminExplainAll);

// ===== RCFA Tracking APIs (đọc/duyệt trong popup RCFA Report) =====
router.get('/report/rcfa-tracking', requireAuth, reportController.getRcfaTracking);
router.post('/report/rcfa-tracking/status', requireAuth, reportController.updateRcfaTrackingStatus);

// ✅ NEW: Admin xoá RCFA (xoá file + tracking + related data)
router.delete('/report/rcfa-tracking', requireAuth, requireRole('admin'), reportController.deleteRcfaTracking);

// ===== RCFA review (hiển thị bản review khi click 1 RCFA trong RCFA report) =====
router.get('/report/rcfa-review', requireAuth, reportController.getRcfaReview);

// ===== RCFA create (download) =====
router.post('/report/rcfa', requireAuth, reportController.createRcfa);

// ===== RCFA Export (xlsx) =====
router.post('/report/rcfa-export', requireAuth, reportController.exportRcfaReportXlsx);

// ===== PUSH subscribe (supervisor nhận thông báo) =====
router.get('/report/push/public-key', requireAuth, reportController.getVapidPublicKey);
router.post('/report/push/subscribe', requireAuth, reportController.savePushSubscription);

// ===== Notification Center (RCFA / Improvements / system events) =====
router.get('/report/notifications', requireAuth, reportController.getMyNotifications);
router.post('/report/notifications/read', requireAuth, reportController.markNotificationsRead);

// ===== Follow Job (Daily Job / Key Job) =====
router.get('/report/follow-job', requireAuth, reportController.getFollowJob);
router.post('/report/follow-job', requireAuth, reportController.saveFollowJob);
router.get('/report/follow-job/export', requireAuth, reportController.exportFollowJobXlsx);
router.get('/report/follow-job/stats', requireAuth, reportController.getFollowJobStats);

// ===== RCFA edit (save overwrite) =====
router.post('/report/rcfa-edit', requireAuth, reportController.editRcfa);

router.get('/report/rcfa-draft', requireAuth, reportController.getRcfaDraft);
router.post('/report/rcfa-draft', requireAuth, reportController.saveRcfaDraft);
router.delete('/report/rcfa-draft', requireAuth, reportController.deleteRcfaDraft);

// ĐÚNG (nếu router đang mount ở /api)
router.get('/report/rcfa-download', requireAuth, reportController.downloadRcfaFile);

module.exports = router;
