const express = require("express");
const fs = require("fs");
const path = require("path");

const router = express.Router();

// TODO: thay middleware auth của bạn vào đây nếu có
const requireLogin = (req, res, next) => {
  if (!req.session || !req.session.user) return res.redirect("/login");
  next();
};

// thư mục view của bạn (điều chỉnh nếu dự án khác)
const VIEWS_DIR = path.join(__dirname, "..", "public");

// chỉ map các file view “màn hình”
const ALLOW_EXT = new Set([".ejs", ".pug", ".hbs", ".html"]);

function getScreenName(fileName) {
  return path.basename(fileName, path.extname(fileName));
}

fs.readdirSync(VIEWS_DIR).forEach((f) => {
  const ext = path.extname(f);
  if (!ALLOW_EXT.has(ext)) return;

  const screen = getScreenName(f);

  // bỏ qua các layout/partials nếu bạn dùng
  if (screen.startsWith("_") || screen.toLowerCase().includes("layout")) return;

  // /Mainscreen -> render views/Mainscreen.ejs
  router.get(`/${screen}`, requireLogin, (req, res) => {
    // nếu bạn dùng res.render:
    if (ext !== ".html") return res.render(screen, { user: req.session.user });

    // nếu là html tĩnh:
    return res.sendFile(path.join(VIEWS_DIR, f));
  });
});

module.exports = router;
