// routes/scoringAuto.js
const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const scoringAutoController = require('../controllers/scoringAutoController');

router.get('/preview', requireAuth, requireRole('supervisor'), scoringAutoController.previewAutoScoring);
router.post('/import-week', requireAuth, requireRole('supervisor'), scoringAutoController.importAutoScoring);
router.get('/meta', requireAuth, scoringAutoController.getAutoMeta);

module.exports = router;
