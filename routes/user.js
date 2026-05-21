const router = require('express').Router();
const { requireAuth } = require('../middleware/auth');
const { changePassword } = require('../controllers/userController');

router.post('/change-password', requireAuth, changePassword);

module.exports = router;

