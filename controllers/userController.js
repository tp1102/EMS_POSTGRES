// controllers/userController.js
const { changePassword: changePasswordRepo } = require('../repositories/userRepo');

async function changePassword(req, res) {
  try {
    const { oldPassword, newPassword } = req.body || {};
    const user = req.session.user;

    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });

    const result = await changePasswordRepo(user.id, oldPassword, newPassword);

    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error || 'Không đổi được mật khẩu' });
    }

    return res.json({ ok: true, message: 'Đổi mật khẩu thành công' });
  } catch (err) {
    console.error('[changePassword] ERROR:', err);
    return res.status(500).json({ error: 'Không đổi được mật khẩu' });
  }
}

module.exports = { changePassword };