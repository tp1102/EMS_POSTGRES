// controllers/authController.js
const { findUserByUsername, normalizeLinesStr } = require('../repositories/userRepo');

function normalizeImage(rawImage) {
  const raw = String(rawImage || '').trim();

  if (!raw) return '/public/avatars/default.jpg';

  return (
    '/' +
    raw
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
  );
}

/**
 * Đăng nhập người dùng
 */
async function login(req, res) {
  try {
    const { username, password } = req.body;

    const user = await findUserByUsername(username);

    if (!user) {
      return res.status(401).json({ error: 'Sai tài khoản hoặc mật khẩu' });
    }

    const userPass = String(user.password || '').trim();
    const inputPass = String(password || '').trim();

    if (userPass !== inputPass) {
      return res.status(401).json({ error: 'Sai tài khoản hoặc mật khẩu' });
    }

    const rawImage = String(user['Personal Image'] || user.image || '').trim();
    const normalizedImage = normalizeImage(rawImage);

    const normalizedLines = normalizeLinesStr(user.lines);

    const loginAt = new Date().toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false,
    });

    const sessionUser = {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      image: normalizedImage,
      lines: normalizedLines,
      loginAt,
    };

    req.session.user = sessionUser;

    console.log('✅ Đăng nhập thành công:', {
      ...sessionUser,
      loginAt,
    });

    return res.json({ ok: true, user: sessionUser });
  } catch (err) {
    console.error('❌ Lỗi trong login:', err);
    return res.status(500).json({ error: 'Lỗi máy chủ khi đăng nhập' });
  }
}

/**
 * Lấy thông tin người dùng hiện tại
 */
async function me(req, res) {
  try {
    if (!req.session.user) {
      return res.json({ user: null });
    }

    const user = { ...req.session.user };

    if (user.image) {
      user.image = '/' + String(user.image).replace(/\\/g, '/').replace(/^\/+/, '');
    } else {
      user.image = '/public/avatars/default.jpg';
    }

    return res.json({ user });
  } catch (err) {
    console.error('❌ Lỗi trong me():', err);
    return res.status(500).json({ error: 'Không thể lấy thông tin người dùng' });
  }
}

/**
 * Đăng xuất
 */
async function logout(req, res) {
  try {
    req.session.destroy(() => res.json({ ok: true }));
  } catch (err) {
    console.error('❌ Lỗi trong logout():', err);
    return res.status(500).json({ error: 'Không thể đăng xuất' });
  }
}

module.exports = { login, me, logout };