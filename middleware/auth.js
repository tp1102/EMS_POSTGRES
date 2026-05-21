function requireAuth(req, res, next){
  if(!req.session.user){
    return res.status(401).json({error: 'Chưa đăng nhập'});
  }
  next();
}
function requireRole(role) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.status(401).json({ error: 'Chưa đăng nhập' });
    }

    const userRole = req.session.user.role;

    // 1️⃣ Route chỉ cho employee -> admin KHÔNG được vào
    if (role === 'employee') {
      if (userRole !== 'employee') {
        return res.status(403).json({ error: 'Không đủ quyền' });
      }
      return next();
    }

    // 2️⃣ Route cho supervisor -> admin được quyền như supervisor
    if (role === 'supervisor') {
      if (userRole !== 'supervisor' && userRole !== 'admin') {
        return res.status(403).json({ error: 'Không đủ quyền' });
      }
      return next();
    }

    // 3️⃣ Nếu sau này có route chỉ dành riêng cho admin
    if (role === 'admin') {
      if (userRole !== 'admin') {
        return res.status(403).json({ error: 'Không đủ quyền' });
      }
      return next();
    }

    // 4️⃣ Mặc định: so sánh đúng bằng
    if (userRole !== role) {
      return res.status(403).json({ error: 'Không đủ quyền' });
    }

    next();
  };
}

module.exports = { requireAuth, requireRole };