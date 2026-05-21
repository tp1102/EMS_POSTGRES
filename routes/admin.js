const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  getUsers,
  // Employees (users.xlsx)
  listEmployees,
  createEmployee,
  updateEmployee,
  deleteEmployee,
  getWeeklyTasks,
  createWeeklyTask,
  updateWeeklyTask,
  deleteWeeklyTask,
  listDataTree,
  getDataFile,
  saveDataFile,
} = require('../controllers/adminController');

const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { readSheet } = require('../utils/excel');

// =======================
// Upload avatar to /public/avatars
// =======================
const avatarsDir = path.join(__dirname, '..', 'public', 'avatars');
const USERS_XLSX = path.join(__dirname, '..', 'data', 'users.xlsx');

try {
  fs.mkdirSync(avatarsDir, { recursive: true });
} catch {}

function stripVietnamese(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function makeAvatarBaseName(name = '', fallback = 'user') {
  const base = stripVietnamese(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

  if (base) return base;

  const safeFallback = String(fallback || 'user')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');

  return safeFallback || 'user';
}

function getExistingFullNameById(id) {
  try {
    const rows = readSheet(USERS_XLSX, 'users');
    const found = rows.find(
      (r) => String(r?.id || '').trim() === String(id || '').trim()
    );
    return String(found?.fullName || '').trim();
  } catch {
    return '';
  }
}

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, avatarsDir),
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname || '') || '.png').toLowerCase();
    const id = String(req.body?.id || req.params?.id || '').trim() || 'user';

    const fullName =
      String(req.body?.fullName || '').trim() ||
      getExistingFullNameById(id) ||
      id;

    const baseName = makeAvatarBaseName(fullName, id);
    cb(null, `${baseName}${ext}`);
  },
});

const uploadAvatar = multer({
  storage: avatarStorage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/^image\//.test(file.mimetype || '')) {
      return cb(new Error('Only image'));
    }
    cb(null, true);
  },
});

router.get('/users', requireAuth, requireRole('admin'), getUsers);

// ✅ Employee management
// Bước 4: controller dùng userRepo.
// users.xlsx vẫn được mirror để multer lấy tên file avatar và module cũ không bị hỏng.
router.get('/employees', requireAuth, requireRole('admin'), listEmployees);
router.post(
  '/employees',
  requireAuth,
  requireRole('admin'),
  uploadAvatar.single('image'),
  createEmployee
);
router.put(
  '/employees/:id',
  requireAuth,
  requireRole('admin'),
  uploadAvatar.single('image'),
  updateEmployee
);
router.delete('/employees/:id', requireAuth, requireRole('admin'), deleteEmployee);

router.get('/weekly-tasks', requireAuth, requireRole('admin'), getWeeklyTasks);
router.post('/weekly-tasks', requireAuth, requireRole('admin'), createWeeklyTask);
router.put('/weekly-tasks/:id', requireAuth, requireRole('admin'), updateWeeklyTask);
router.delete('/weekly-tasks/:id', requireAuth, requireRole('admin'), deleteWeeklyTask);

// ✅ Data browser (scan /data, download, preview)
router.get('/data/tree', requireAuth, requireRole('admin'), listDataTree);
router.get('/data/file', requireAuth, requireRole('admin'), getDataFile);
router.post('/data/file', requireAuth, requireRole('admin'), saveDataFile);

module.exports = router;