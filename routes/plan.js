const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth');

const {
  getPlanTree,
  addQuarterTarget,
  addMonthTarget,
  addWeekTarget,
  addDayTarget,
  updateTarget,
  deleteTarget,
  toggleDayDone, // ✅ ADD
} = require('../controllers/planController');

router.get('/tree', requireAuth, getPlanTree);

router.post('/quarter', requireAuth, requireRole('supervisor'), addQuarterTarget);
router.post('/month', requireAuth, requireRole('supervisor'), addMonthTarget);
router.post('/week', requireAuth, requireRole('supervisor'), addWeekTarget);
router.post('/day', requireAuth, requireRole('supervisor'), addDayTarget);

router.patch('/:id', requireAuth, requireRole('supervisor'), updateTarget);
router.delete('/:id', requireAuth, requireRole('supervisor'), deleteTarget);

// ✅ NEW: xác nhận hoàn thành target ngày
router.patch('/:id/done', requireAuth, toggleDayDone);

module.exports = router;
