// controllers/LineMachineController.js
// ✅ Fix mojibake Vietnamese filenames on upload + UTF-8 download header
// ✅ Preview: PDF giữ nguyên; XLSX render HTML (multi-sheet + images); DOCX render HTML (docx-preview on browser)
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const ExcelJS = require("exceljs");

const LINE_MACHINE_ROOT = path.join(__dirname, "..", "data", "Line_Machine");
const XLSX = require("xlsx");
const { v4: uuidv4 } = require("uuid");
const { ensureWorkbook, readSheet, writeSheet } = require("../utils/excel");

const USERS_XLSX = path.join(__dirname, "..", "data", "users.xlsx");

const {
  readChecklistRows,
  writeChecklistRows,
  readTodoTasks,
  writeTodoTasks,
} = require("../repositories/lineMachineTaskRepo");
const {
  readUsers,
} = require("../repositories/userRepo");

// cache for QR lookup (soft cache to avoid scanning filesystem too often)
let _qrCache = { ts: 0, map: new Map() };

async function listDirs(dirAbs) {
  const entries = await fsp.readdir(dirAbs, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}
async function listFiles(dirAbs) {
  const entries = await fsp.readdir(dirAbs, { withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => e.name);
}
async function ensureDir(dirAbs) {
  await fsp.mkdir(dirAbs, { recursive: true });
}
async function readJsonIfExists(p) {
  try {
    const s = await fsp.readFile(p, "utf-8");
    return JSON.parse(s);
  } catch (e) {
    return null;
  }
}
async function writeJsonPretty(p, obj) {
  const s = JSON.stringify(obj, null, 2);
  await fsp.writeFile(p, s, "utf-8");
}

// prevent traversal
function safeJoin(root, rel) {
  const safeRel = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!safeRel) return root;
  if (safeRel.includes("..")) throw new Error("Invalid path");
  const abs = path.join(root, safeRel);
  const normalizedRoot = path.resolve(root) + path.sep;
  const normalizedAbs = path.resolve(abs);
  if (!normalizedAbs.startsWith(normalizedRoot)) throw new Error("Invalid path");
  return normalizedAbs;
}

// components normalization
function normalizeComponents(meta) {
  const raw = meta?.components ?? meta?.details ?? [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x, i) => {
      if (typeof x === "string") return { id: `C${String(i + 1).padStart(2, "0")}`, name: x };
      if (x && typeof x === "object") {
        const id = String(x.id || x.code || `C${String(i + 1).padStart(2, "0")}`).trim();
        const name = String(x.name || x.title || id).trim();
        return { id, name };
      }
      return null;
    })
    .filter(Boolean);
}

function sortByOrderThenName(a, b) {
  const oa = Number.isFinite(a.order) ? a.order : 999999;
  const ob = Number.isFinite(b.order) ? b.order : 999999;
  if (oa !== ob) return oa - ob;
  return String(a.name || a.id || "").localeCompare(String(b.name || b.id || ""), "vi");
}

function nextComponentId(existing) {
  const set = new Set((existing || []).map((x) => String(x.id || "").toUpperCase()));
  for (let i = 1; i < 1000; i++) {
    const id = `C${String(i).padStart(2, "0")}`;
    if (!set.has(id)) return id;
  }
  return `C${Date.now()}`;
}

// ================================
// ✅ Vietnamese filename repair (mojibake)
// ================================
function scoreBadness(s) {
  // lower is better
  const rep = (s.match(/�/g) || []).length * 6;
  const moj =
    (s.match(/[ÃÂÄÐ]/g) || []).length * 2 +
    (s.match(/á»|Ä‘|Ä|Ã|Â|Ä/g) || []).length * 2; // common mojibake fragments
  const ctl = (s.match(/[\x00-\x1F]/g) || []).length * 10;
  return rep + moj + ctl;
}

// Try to pick the best among: original, latin1->utf8
function repairFilename(input) {
  let original = String(input || "file");
  let candidates = [original];

  try {
    candidates.push(Buffer.from(original, "latin1").toString("utf8"));
  } catch (_) { }

  // choose best score
  let best = candidates[0];
  let bestScore = scoreBadness(best);

  for (const c of candidates.slice(1)) {
    const sc = scoreBadness(c);
    if (sc < bestScore) {
      best = c;
      bestScore = sc;
    }
  }

  try {
    best = best.normalize("NFC");
  } catch (_) { }
  return best;
}

function safeFilename(input) {
  let n = repairFilename(input);

  // remove control chars
  n = n.replace(/[\x00-\x1F]/g, "");

  // block separators + reserved chars, keep Vietnamese letters
  n = n.replace(/[\\/<>:"|?*]+/g, "_");

  // collapse spaces
  n = n.replace(/\s+/g, " ").trim();

  // trim dots (avoid hidden/invalid)
  n = n.replace(/^\.+/, "").replace(/\.+$/, "").trim();

  if (!n || n === "." || n === "..") n = "file";

  // limit length but keep extension
  if (n.length > 180) {
    const ext = path.extname(n);
    const base = ext ? n.slice(0, -ext.length) : n;
    n = base.slice(0, 180 - ext.length) + ext;
  }
  return n;
}

async function uniqueFilename(dirAbs, desiredName) {
  const existing = new Set(await listFiles(dirAbs).catch(() => []));
  let name = desiredName;
  if (!existing.has(name)) return name;

  const ext = path.extname(desiredName);
  const base = ext ? desiredName.slice(0, -ext.length) : desiredName;

  let i = 1;
  while (existing.has(`${base} (${i})${ext}`)) i++;
  return `${base} (${i})${ext}`;
}

async function moveFileSafe(src, dest) {
  try {
    await fsp.rename(src, dest);
  } catch (e) {
    // cross-device fallback
    await fsp.copyFile(src, dest);
    await fsp.unlink(src).catch(() => { });
  }
}

// ================================
// QR index
// ================================
async function buildQrIndex() {
  const now = Date.now();
  if (_qrCache.map.size && now - _qrCache.ts < 5 * 60 * 1000) return _qrCache.map;

  const map = new Map();
  try {
    const lines = await listDirs(LINE_MACHINE_ROOT);
    for (const lineId of lines) {
      const machinesAbs = path.join(LINE_MACHINE_ROOT, lineId, "Machines");
      if (!fs.existsSync(machinesAbs)) continue;

      const machines = await listDirs(machinesAbs);
      for (const machineId of machines) {
        const mAbs = path.join(machinesAbs, machineId);
        const meta = await readJsonIfExists(path.join(mAbs, "machine.json"));

        const machineKey = `${String(lineId).trim()}__${String(machineId).trim()}`;
        const qr = String(meta?.qr || "").trim();
        const costCenter = String(meta?.costCenter || "").trim();

        map.set(machineKey, { lineId, machineId });

        if (qr) {
          map.set(qr, { lineId, machineId });
        }

        const rawCode = qr || machineKey;

        if (costCenter) {
          map.set(`${costCenter}__${rawCode}`, { lineId, machineId });
          map.set(`${costCenter}__${machineKey}`, { lineId, machineId });
        }
      }
    }
  } catch (_) { }

  _qrCache = { ts: now, map };
  return map;
}

// ================================
// Preview helpers (HTML)
// ================================
function escHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function argbToHex(argb) {
  if (!argb) return null;
  const a = String(argb).trim();
  if (a.length === 8) return `#${a.slice(2)}`;
  if (a.length === 6) return `#${a}`;
  return null;
}

function colWidthToPx(w) {
  const width = Number.isFinite(w) ? w : 8.43;
  return Math.max(24, Math.round(width * 7 + 5));
}

function rowHeightToPx(h) {
  const height = Number.isFinite(h) ? h : 15;
  return Math.max(18, Math.round(height * 1.33));
}

function toCellText(cell) {
  try {
    if (!cell) return "";
    const t = cell.text;
    if (t != null && String(t).length) return String(t);
    const v = cell.value;
    if (v == null) return "";
    if (typeof v === "object" && v.richText) return v.richText.map((x) => x.text).join("");
    if (typeof v === "object" && v.result != null) return String(v.result);
    if (typeof v === "object" && v.text != null) return String(v.text);
    return String(v);
  } catch {
    return "";
  }
}

function cellStyleToCss(cell) {
  const st = cell?.style || {};
  const css = [];

  const al = st.alignment || {};
  if (al.horizontal) css.push(`text-align:${al.horizontal}`);
  if (al.vertical) css.push(`vertical-align:${al.vertical}`);
  if (al.wrapText) css.push(`white-space:pre-wrap`);

  const f = st.font || {};
  if (f.bold) css.push("font-weight:700");
  if (f.italic) css.push("font-style:italic");
  if (f.size) css.push(`font-size:${f.size}px`);
  if (f.name) css.push(`font-family:${escHtml(f.name)}`);
  const fcol = argbToHex(f.color?.argb);
  if (fcol) css.push(`color:${fcol}`);
  if (f.underline) css.push("text-decoration:underline");

  const fill = st.fill;
  const bg = argbToHex(fill?.fgColor?.argb);
  if (bg) css.push(`background:${bg}`);

  const b = st.border || {};
  const hasBorder = b.top || b.bottom || b.left || b.right;
  if (hasBorder) css.push("border:1px solid rgba(0,0,0,0.25)");

  return css.join(";");
}

function buildMergeMaps(ws) {
  const spanByAddr = new Map();
  const hidden = new Set();

  // ExcelJS merge storage differs by version
  const mergesArr = [];
  if (Array.isArray(ws?.model?.merges)) mergesArr.push(...ws.model.merges);
  if (ws?._merges && typeof ws._merges === "object") mergesArr.push(...Object.keys(ws._merges));

  const decode = (addr) => {
    const m = String(addr).match(/^([A-Z]+)(\d+)$/i);
    if (!m) return null;
    const letters = m[1].toUpperCase();
    const row = Number(m[2]);
    let col = 0;
    for (let i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
    return { col, row };
  };

  for (const r of mergesArr) {
    const [a, b] = String(r).split(":");
    const tl = decode(a);
    const br = decode(b);
    if (!tl || !br) continue;

    const rowspan = br.row - tl.row + 1;
    const colspan = br.col - tl.col + 1;

    const key = `${tl.row}:${tl.col}`;
    spanByAddr.set(key, { rowspan, colspan });

    for (let rr = tl.row; rr <= br.row; rr++) {
      for (let cc = tl.col; cc <= br.col; cc++) {
        if (rr === tl.row && cc === tl.col) continue;
        hidden.add(`${rr}:${cc}`);
      }
    }
  }

  return { spanByAddr, hidden };
}
function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

// Excel EMU -> px @96dpi
function emuToPx(emu) {
  const v = Number(emu || 0);
  return Math.round(v / 9525);
}

// ExcelJS image anchor -> pixel coord (relative to table origin)
function anchorToPx(anchor, colLeft, colPx, rowTop, rowPx, maxCol, maxRow) {
  if (!anchor) return { x: 0, y: 0 };

  // Prefer native (0-based int) + EMU offsets
  if (anchor.nativeCol != null && anchor.nativeRow != null) {
    const c1 = clamp(Number(anchor.nativeCol) + 1, 1, maxCol);
    const r1 = clamp(Number(anchor.nativeRow) + 1, 1, maxRow);
    const x = (colLeft[c1] || 0) + emuToPx(anchor.nativeColOff || 0);
    const y = (rowTop[r1] || 0) + emuToPx(anchor.nativeRowOff || 0);
    return { x, y };
  }

  // Fallback: float col/row (0-based)
  const col = Number(anchor.col ?? 0);
  const row = Number(anchor.row ?? 0);

  const colBase = Math.floor(col);
  const rowBase = Math.floor(row);

  const c1 = clamp(colBase + 1, 1, maxCol);
  const r1 = clamp(rowBase + 1, 1, maxRow);

  const colFrac = col - colBase;
  const rowFrac = row - rowBase;

  const x = (colLeft[c1] || 0) + colFrac * (colPx[c1] || 0);
  const y = (rowTop[r1] || 0) + rowFrac * (rowPx[r1] || 0);
  return { x, y };
}

async function renderXlsxToHtml(srcAbs) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(srcAbs);

  const sheets = wb.worksheets.map((ws, idx) => {
    const name = ws.name || `Sheet${idx + 1}`;

    // get images once
    let items = [];
    try { items = ws.getImages?.() || []; } catch { items = []; }

    // detect "image-only" sheet (không có cell value đáng kể)
    let hasValue = false;
    try {
      ws.eachRow({ includeEmpty: false }, (row) => {
        if (hasValue) return;
        row.eachCell({ includeEmpty: false }, (cell) => {
          if (hasValue) return;
          const v = cell?.value;
          if (v == null) return;
          const s =
            typeof v === "object" ? (v.text ?? v.result ?? "") : String(v);
          if (String(s).trim() !== "") hasValue = true;
        });
      });
    } catch (_) { }
    const isImageOnly = !hasValue && items.length > 0;

    // base max row/col
    let maxRow = Math.max(ws.rowCount || 1, 1);
    let maxCol = Math.max(ws.columnCount || 1, 1);

    // ✅ expand maxRow/maxCol from image anchors => avoid all images clamping into 1 cell
    let needRow = 0, needCol = 0;
    for (const it of items) {
      for (const a of [it?.range?.tl, it?.range?.br]) {
        if (!a) continue;

        if (a.nativeRow != null) needRow = Math.max(needRow, Number(a.nativeRow) + 2);
        else if (a.row != null) needRow = Math.max(needRow, Math.ceil(Number(a.row)) + 1);

        if (a.nativeCol != null) needCol = Math.max(needCol, Number(a.nativeCol) + 2);
        else if (a.col != null) needCol = Math.max(needCol, Math.ceil(Number(a.col)) + 1);
      }
    }
    maxRow = Math.max(maxRow, needRow, 1);
    maxCol = Math.max(maxCol, needCol, 1);

    // sizes
    const colPx = Array.from({ length: maxCol + 1 }, (_, c) =>
      c === 0 ? 0 : colWidthToPx(ws.getColumn(c)?.width)
    );
    const rowPx = Array.from({ length: maxRow + 1 }, (_, r) =>
      r === 0 ? 0 : rowHeightToPx(ws.getRow(r)?.height)
    );

    const colLeft = Array.from({ length: maxCol + 1 }, () => 0);
    const rowTop = Array.from({ length: maxRow + 1 }, () => 0);
    for (let c = 1; c <= maxCol; c++) colLeft[c] = colLeft[c - 1] + colPx[c - 1];
    for (let r = 1; r <= maxRow; r++) rowTop[r] = rowTop[r - 1] + rowPx[r - 1];

    const { spanByAddr, hidden } = buildMergeMaps(ws);

    // images
    const imgs = [];
    try {
      for (const it of items) {
        const img = wb.getImage(it.imageId);
        if (!img?.buffer) continue;

        const ext = String(img.extension || "").toLowerCase();
        const mime =
          ext === "png" ? "image/png" :
            (ext === "jpeg" || ext === "jpg") ? "image/jpeg" :
              ext === "gif" ? "image/gif" :
                "application/octet-stream";

        const buf = Buffer.isBuffer(img.buffer) ? img.buffer : Buffer.from(img.buffer);
        const b64 = buf.toString("base64");
        const src = `data:${mime};base64,${b64}`;

        const tlA = it.range?.tl || null;
        const brA = it.range?.br || null;

        if (!tlA) {
          imgs.push({ kind: "list", src });
          continue;
        }

        const tlP = anchorToPx(tlA, colLeft, colPx, rowTop, rowPx, maxCol, maxRow);

        let width = 0, height = 0;
        const extW = it.range?.ext?.width;
        const extH = it.range?.ext?.height;

        if (Number.isFinite(extW) && Number.isFinite(extH)) {
          width = Number(extW);
          height = Number(extH);
          // ext đôi khi là EMU
          if (width > 5000 || height > 5000) {
            width = emuToPx(width);
            height = emuToPx(height);
          }
        } else if (brA) {
          const brP = anchorToPx(brA, colLeft, colPx, rowTop, rowPx, maxCol, maxRow);
          width = brP.x - tlP.x;
          height = brP.y - tlP.y;
        }

        width = Math.max(240, Math.round(Math.abs(width || 0)));
        height = Math.max(180, Math.round(Math.abs(height || 0)));

        imgs.push({
          kind: "overlay",
          left: Math.round(tlP.x),
          top: Math.round(tlP.y),
          width,
          height,
          src,
        });
      }
    } catch (_) { }

    // ✅ crop/shift for image-only sheet so you don't need to scroll down to see first image
    const overlays = imgs.filter((x) => x.kind === "overlay");
    let stageMinW = 0, stageMinH = 0;

    if (overlays.length) {
      let minX = Infinity, minY = Infinity, maxX = 0, maxY = 0;
      for (const im of overlays) {
        minX = Math.min(minX, im.left);
        minY = Math.min(minY, im.top);
        maxX = Math.max(maxX, im.left + im.width);
        maxY = Math.max(maxY, im.top + im.height);
      }
      if (!Number.isFinite(minX)) { minX = 0; minY = 0; }

      if (isImageOnly) {
        for (const im of overlays) {
          im.left -= minX;
          im.top -= minY;
        }
        stageMinW = Math.max(1, Math.round(maxX - minX));
        stageMinH = Math.max(1, Math.round(maxY - minY));
      } else {
        stageMinW = Math.max(1, Math.round(maxX));
        stageMinH = Math.max(1, Math.round(maxY));
      }
    }

    // build HTML
    let html = `<div class="sheetWrap"><div class="sheetStage" style="${stageMinW ? `min-width:${stageMinW}px;min-height:${stageMinH}px;` : ""
      }">`;

    // ✅ nếu image-only: đừng render table (tránh grid rỗng + nặng + tạo khoảng trống)
    if (!isImageOnly) {
      html += `<table class="xl"><colgroup>`;
      for (let c = 1; c <= maxCol; c++) html += `<col style="width:${colPx[c]}px">`;
      html += `</colgroup><tbody>`;

      for (let r = 1; r <= maxRow; r++) {
        html += `<tr style="height:${rowPx[r]}px">`;
        for (let c = 1; c <= maxCol; c++) {
          const key = `${r}:${c}`;
          if (hidden.has(key)) continue;

          const cell = ws.getCell(r, c);
          const span = spanByAddr.get(key);
          const rs = span?.rowspan ? ` rowspan="${span.rowspan}"` : "";
          const cs = span?.colspan ? ` colspan="${span.colspan}"` : "";

          const css = cellStyleToCss(cell);
          const text = escHtml(toCellText(cell));
          html += `<td${rs}${cs} style="${css}">${text || ""}</td>`;
        }
        html += `</tr>`;
      }
      html += `</tbody></table>`;
    }

    if (overlays.length) {
      html += `<div class="imgs">`;
      for (const im of overlays) {
        html += `<img class="im" src="${im.src}"
          style="left:${im.left}px;top:${im.top}px;width:${im.width}px;height:${im.height}px" />`;
      }
      html += `</div>`;
    }

    const listImgs = imgs.filter((x) => x.kind === "list");
    if (listImgs.length) {
      html += `<div class="imgList"><div class="imgHead">Images</div>`;
      for (const im of listImgs) html += `<img class="imList" src="${im.src}" />`;
      html += `</div>`;
    }

    html += `</div></div>`;
    return { name, html };
  });

  const tabs = sheets
    .map(
      (s, i) =>
        `<button class="tab ${i === 0 ? "on" : ""}" data-i="${i}">${escHtml(s.name)}</button>`
    )
    .join("");

  const bodies = sheets
    .map(
      (s, i) => `<section class="sheet ${i === 0 ? "on" : ""}" data-i="${i}"><div class="page">${s.html}</div></section>`
    )
    .join("");

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Excel Preview</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial}
  .bar{position:sticky;top:0;background:#0b1220;color:#fff;padding:10px;display:flex;gap:8px;flex-wrap:wrap;z-index:10}
  .tab{border:0;padding:8px 10px;border-radius:10px;background:#1f2a44;color:#cbd5e1;cursor:pointer}
  .tab.on{background:#2563eb;color:#fff}
  .sheet{display:none;padding:10px;background:#f1f5f9}
  .sheet.on{display:block}
  .sheetWrap{background:#fff;border-radius:12px;box-shadow:0 1px 6px rgba(0,0,0,.12);overflow:auto}
  .sheetStage{position:relative;display:inline-block;padding:10px}

  /* table nằm TRÊN để text không bị che */
  table.xl{border-collapse:collapse;table-layout:fixed;position:relative;z-index:2}
  table.xl td{
    min-width:24px;
    padding:2px 4px;
    border:1px solid rgba(0,0,0,0.08);
    overflow:hidden;
    text-overflow:ellipsis;

    /* IMPORTANT: để ảnh bên dưới nhìn thấy được */
    background: transparent;
  }

  /* ảnh nằm DƯỚI table + offset đúng padding 10px */
  .imgs{position:absolute;left:10px;top:10px;pointer-events:none;z-index:1}
  .im{position:absolute;object-fit:contain}
  .imgList{margin:12px 0 0 0}
  .imgHead{font-weight:700;margin-bottom:8px}
  .imList{max-width:100%;display:block;margin:8px 0;border:1px solid rgba(0,0,0,.1);border-radius:8px}
  .page{
  width: 794px;          /* A4 @96dpi */
  min-height: 1123px;    /* A4 @96dpi */
  margin: 0 auto;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 8px 30px rgba(0,0,0,.18);
  padding: 12px;
}
.sheet{background:#e5e7eb}

</style>
</head>
<body>
  <div class="bar">${tabs}</div>
  ${bodies}
<script>
  const tabs=[...document.querySelectorAll(".tab")];
  const sheets=[...document.querySelectorAll(".sheet")];
  tabs.forEach(t=>t.addEventListener("click",()=>{
    const i=t.getAttribute("data-i");
    tabs.forEach(x=>x.classList.toggle("on", x===t));
    sheets.forEach(s=>s.classList.toggle("on", s.getAttribute("data-i")===i));
  }));
</script>
</body>
</html>`;
}

function renderDocxShell(downloadUrl, title) {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(title || "DOCX Preview")}</title>
<style>
  body{margin:0;background:#e5e7eb;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial}
  .bar{position:sticky;top:0;z-index:10;background:#0b1220;color:#fff;padding:10px;display:flex;gap:8px;align-items:center}
  .btn{border:0;background:#1f2a44;color:#cbd5e1;border-radius:10px;padding:6px 10px;cursor:pointer}
  .btn:hover{filter:brightness(1.1)}
  .wrap{padding:14px;display:flex;justify-content:center}
  .paper{
    width: 794px;          /* A4 @96dpi */
    min-height: 1123px;    /* A4 @96dpi */
    background:#fff;
    border-radius:12px;
    box-shadow:0 8px 30px rgba(0,0,0,.18);
    padding:16px;
    transform-origin: top center;
  }
  .err{max-width:794px;margin:12px auto;color:#ef4444;background:#111827;border-radius:10px;padding:10px;white-space:pre-wrap;display:none}
  /* docx-preview output */
  .docx-wrapper{background:#fff}
</style>
</head>
<body>
  <div class="bar">
    <button class="btn" id="zOut">-</button>
    <button class="btn" id="zIn">+</button>
    <span id="zTxt" style="color:#cbd5e1">100%</span>
  </div>

  <div class="wrap">
    <div class="paper" id="paper">Loading...</div>
  </div>
  <div class="err" id="err"></div>

  <script src="/public/lib/jszip.min.js"></script>
  <script src="/public/lib/docx-preview.min.js"></script>
  <script>
    (function(){
      const errBox = document.getElementById("err");
      const paper = document.getElementById("paper");
      let zoom = 1;

      function setZoom(z){
        zoom = Math.max(0.5, Math.min(2.0, z));
        paper.style.transform = "scale(" + zoom + ")";
        document.getElementById("zTxt").textContent = Math.round(zoom*100) + "%";
      }
      document.getElementById("zIn").onclick = () => setZoom(zoom + 0.1);
      document.getElementById("zOut").onclick = () => setZoom(zoom - 0.1);

      function showErr(e){
        errBox.style.display = "block";
        errBox.textContent = String(e && e.message ? e.message : e);
      }

      (async function(){
        try{
          if (!window.docx || !window.docx.renderAsync) throw new Error("docx-preview not loaded");

          const r = await fetch(${JSON.stringify(downloadUrl)});
          if(!r.ok) throw new Error("Download failed: " + r.status);
          const buf = await r.arrayBuffer();

          paper.innerHTML = "";
          await window.docx.renderAsync(buf, paper, null, {
            inWrapper: true,
            breakPages: true
          });

          setZoom(1);
        }catch(e){
          showErr(e);
        }
      })();
    })();
  </script>
</body>
</html>`;
}

// ================================
// API handlers
// ================================
exports.getLines = async (req, res) => {
  try {
    const lines = await listDirs(LINE_MACHINE_ROOT);
    const payload = [];
    for (const lineId of lines) {
      const lineAbs = safeJoin(LINE_MACHINE_ROOT, lineId);
      const meta = await readJsonIfExists(path.join(lineAbs, "line.json"));

      const machinesAbs = path.join(lineAbs, "Machines");
      const machineCount = fs.existsSync(machinesAbs) ? (await listDirs(machinesAbs)).length : 0;

      payload.push({
        id: lineId,
        name: meta?.name || lineId,
        order: meta?.order ?? 999999,
        description: meta?.description || "",
        machineCount,
      });
    }
    payload.sort(sortByOrderThenName);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, lines: payload });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

exports.getMachines = async (req, res) => {
  try {
    const { lineId } = req.params;
    const lineAbs = safeJoin(LINE_MACHINE_ROOT, lineId);
    const machinesAbs = path.join(lineAbs, "Machines");
    if (!fs.existsSync(machinesAbs)) return res.json({ ok: true, machines: [] });

    const machines = await listDirs(machinesAbs);
    const payload = [];
    for (const machineId of machines) {
      const mAbs = safeJoin(machinesAbs, machineId);
      const meta = await readJsonIfExists(path.join(mAbs, "machine.json"));

      const detailsAbs = path.join(mAbs, "Details");
      const detailCount = fs.existsSync(detailsAbs) ? (await listDirs(detailsAbs)).length : 0;

      payload.push({
        id: machineId,
        name: meta?.name || machineId,
        order: Number.isFinite(Number(meta?.order)) ? Number(meta.order) : 999999,
        type: meta?.type || "",
        location: meta?.location || "",
        qr: meta?.qr || "",
        description: meta?.description || "",
        detailCount,
        components: normalizeComponents(meta),
      });
    }
    payload.sort(sortByOrderThenName);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, machines: payload });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

exports.getDetails = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const detailsAbs = safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines/${machineId}/Details`);
    if (!fs.existsSync(detailsAbs)) return res.json({ ok: true, details: [] });

    const details = await listDirs(detailsAbs);
    const payload = [];
    for (const detailId of details) {
      const dAbs = safeJoin(detailsAbs, detailId);
      const meta = await readJsonIfExists(path.join(dAbs, "detail.json"));
      const files = (await listFiles(dAbs)).filter((f) => !f.toLowerCase().endsWith(".json"));

      payload.push({
        id: detailId,
        name: meta?.name || detailId,
        order: meta?.order ?? 999999,
        description: meta?.description || "",
        fileCount: files.length,
      });
    }
    payload.sort(sortByOrderThenName);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, details: payload });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

// List files + folders in a detail (supports nested folders via ?dir=relative/subdir)
exports.getFiles = async (req, res) => {
  try {
    const { lineId, machineId, detailId } = req.params;

    const dirQ = String(req.query.dir || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (dirQ.includes("..")) return res.status(400).json({ ok: false, error: "Invalid dir" });

    const baseAbs = safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines/${machineId}/Details/${detailId}`);
    const targetAbs = dirQ ? safeJoin(baseAbs, dirQ) : baseAbs;

    if (!fs.existsSync(targetAbs)) return res.json({ ok: true, entries: [] });

    const entries = await fsp.readdir(targetAbs, { withFileTypes: true });

    const payload = entries
      .filter((e) => e.name !== "detail.json")
      .map((e) => {
        const isDir = e.isDirectory();
        const name = e.name;

        // relPath luôn tính từ Line_Machine (dùng cho download/preview)
        const relPath = `${lineId}/Machines/${machineId}/Details/${detailId}/${dirQ ? dirQ + "/" : ""}${name}`.replace(
          /\\/g,
          "/"
        );

        return {
          type: isDir ? "dir" : "file",
          name,
          ext: isDir ? "" : path.extname(name).toLowerCase(),
          relPath, // dùng cho download/preview
          dir: isDir
            ? `${dirQ ? dirQ + "/" : ""}${name}`.replace(/\\/g, "/")
            : dirQ, // dùng để mở folder
        };
      });

    // sort: folders first then files
    payload.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, "vi");
    });

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, entries: payload, dir: dirQ });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

// POST /lines/:lineId/machines/:machineId/components  body: {id?, name}
exports.addComponent = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ ok: false, error: "Missing component name" });

    const machineAbs = safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines/${machineId}`);
    await ensureDir(machineAbs);

    const metaPath = path.join(machineAbs, "machine.json");
    const meta = (await readJsonIfExists(metaPath)) || {};
    const comps = normalizeComponents(meta);

    const reqIdRaw = String(req.body?.id || "").trim();
    let id = reqIdRaw ? reqIdRaw : nextComponentId(comps);
    id = id.replace(/[^a-zA-Z0-9_-]/g, "_");

    if (comps.some((c) => String(c.id).toUpperCase() === id.toUpperCase())) {
      return res.status(409).json({ ok: false, error: "Component ID already exists" });
    }

    const newComp = { id, name };

    const stored = Array.isArray(meta.components) ? meta.components.slice() : comps.slice();
    stored.push(newComp);
    meta.components = stored;

    await writeJsonPretty(metaPath, meta);

    const compDir = path.join(machineAbs, "Components", id);
    await ensureDir(compDir);
    const compMetaPath = path.join(compDir, "component.json");
    if (!fs.existsSync(compMetaPath)) {
      await writeJsonPretty(compMetaPath, { id, name, createdAt: new Date().toISOString() });
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, component: newComp });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

// POST /lines/:lineId/machines/:machineId/details/:detailId/upload  (multer single "file")
exports.uploadDetailFile = async (req, res) => {
  try {
    const { lineId, machineId, detailId } = req.params;
    if (!req.file) return res.status(400).json({ ok: false, error: "Missing file" });

    const targetDir = safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines/${machineId}/Details/${detailId}`);
    await ensureDir(targetDir);

    // Prefer rename from form-data, otherwise originalname
    const rawName = req.body?.rename || req.file.originalname || "file";
    const desired = safeFilename(rawName);
    const filename = await uniqueFilename(targetDir, desired);

    const dest = path.join(targetDir, filename);
    await moveFileSafe(req.file.path, dest);

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({
      ok: true,
      name: filename,
      relPath: `${lineId}/Machines/${machineId}/Details/${detailId}/${filename}`.replace(/\\/g, "/"),
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

// POST /lines/:lineId/machines/:machineId/details/:detailId/delete-file
// body: { relPath: "Line_01/Machines/CFA/Details/01/file.xlsx" }
exports.deleteDetailFile = async (req, res) => {
  try {
    const { lineId, machineId, detailId } = req.params;

    const relPath = String(req.body?.relPath || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");

    if (!relPath) {
      return res.status(400).json({ ok: false, error: "Missing relPath" });
    }
    if (relPath.includes("..")) {
      return res.status(400).json({ ok: false, error: "Invalid path" });
    }

    const expectedPrefix =
      `${lineId}/Machines/${machineId}/Details/${detailId}/`.replace(/\\/g, "/");

    if (!relPath.startsWith(expectedPrefix)) {
      return res.status(400).json({ ok: false, error: "File không thuộc detail hiện tại" });
    }

    const abs = safeJoin(LINE_MACHINE_ROOT, relPath);

    let st = null;
    try {
      st = await fsp.stat(abs);
    } catch (_) {
      st = null;
    }

    if (!st) {
      return res.status(404).json({ ok: false, error: "File không tồn tại" });
    }
    if (!st.isFile()) {
      return res.status(400).json({ ok: false, error: "Chỉ hỗ trợ xoá file" });
    }

    const base = path.basename(abs).toLowerCase();
    if (base === "detail.json") {
      return res.status(400).json({ ok: false, error: "Không được xoá detail.json" });
    }

    await fsp.unlink(abs);

    return res.json({ ok: true, relPath });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

// ============================
// ✅ CHECKLIST (Excel) - per machine file:
// data/Line_Machine/<lineId>/Machines/<machineId>/checklists.xlsx
// ============================

const CHECKLIST_FILE_NAME = "checklists.xlsx";
const CHECKLIST_SHEET = "Checklist";
const CHECKLIST_IMAGE_DIR_NAME = "Checklist_Images";

function checklistMachineRoot(lineId, machineId) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/Machines/${machineId}`
  );
}

function checklistUploadDir(lineId, machineId) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/Machines/${machineId}/${CHECKLIST_IMAGE_DIR_NAME}`
  );
}

const _checklistWriteQueues = new Map();

function checklistXlsxPath(lineId, machineId) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/Machines/${machineId}/${CHECKLIST_FILE_NAME}`
  );
}

function _ensureChecklistWorkbook(lineId, machineId) {
  const xlsxPath = checklistXlsxPath(lineId, machineId);
  ensureWorkbook(xlsxPath, {
    [CHECKLIST_SHEET]: [],
  });
  return xlsxPath;
}

async function _readChecklistRows(lineId, machineId) {
  const rows = await readChecklistRows(lineId, machineId);
  return (rows || []).map(_normalizeChecklistRow);
}

async function _writeChecklistRows(lineId, machineId, rows) {
  return writeChecklistRows(lineId, machineId, rows || []);
}

const CHECKLIST_HEADERS = [
  "id",
  "date",
  "assignerId",
  "assignerName",
  "assigneeId",
  "assigneeName",
  "assigneeRole",
  "machineId",
  "machineName",
  "line",
  "area",
  "content",
  "taskImages",
  "status",
  "doneById",
  "doneByName",
  "doneAt",
  "doneEvidence",
  "createdAt",
  "updatedAt",
];

function _checklistNowStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function _checklistTodayStr() {
  return _checklistNowStr().slice(0, 10);
}

function _normalizeArea(v) {
  const s = String(v || "").trim().toLowerCase();
  if (!s) return "";
  if (s.includes("fill")) return "Filling";
  if (s === "de" || s.includes(" de")) return "DE";
  if (s.includes("rot")) return "Rot";
  return String(v || "").trim();
}

function _lineKey(v) {
  let s = String(v || "").trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^line_/i, "");
  s = s.replace(/^line/i, "");
  s = s.replace(/^l/i, "");
  s = s.replace(/^0+/, "");
  return s || "0";
}

function _userLineKeys(rawLines, roleRaw) {
  const set = new Set();

  const add = (x) => {
    const k = _lineKey(x);
    if (k) set.add(k);
  };

  if (typeof rawLines === "number") {
    if (Number.isInteger(rawLines)) {
      add(String(rawLines));
    } else {
      // Excel có thể đọc "15,16" thành số 15.16
      const s = String(rawLines); // ví dụ "15.16"
      const parts = s.split('.');
      add(parts[0]); // 15

      const dec = String(parts[1] || '').replace(/0+$/g, '');
      if (dec) add(dec); // 16
    }
  } else {
    let s = String(rawLines || "").trim();
    if (/^\s*\d+\.\d+\s*$/.test(s)) s = s.replace(".", ",");
    s.split(/[,\s;|/]+/g).filter(Boolean).forEach(add);
  }

  const role = String(roleRaw || "").toLowerCase();
  const m = role.match(/(?:^|_)(?:line|l)?0*([0-9]+)(?:$|_)/i);
  if (m && m[1]) add(m[1]);

  return set;
}

function _userAreas(user) {
  const set = new Set();
  const role = String(user?.role || "").toLowerCase();
  const area = String(user?.area || "").toLowerCase();

  const addByText = (txt) => {
    const a = _normalizeArea(txt);
    if (a) set.add(a);
  };

  addByText(area);
  if (role.includes("de")) set.add("DE");
  if (role.includes("fill")) set.add("Filling");
  if (role.includes("rot")) set.add("Rot");

  return set;
}

function _isAdminOrSupervisor(user) {
  const role = String(user?.role || "").toLowerCase();
  return role === "admin" || role === "supervisor";
}

function _isShiftLeader(user) {
  const role = String(user?.role || "").toLowerCase();
  return role === "shift_leader" || role === "truong_ca" || role === "shiftleader";
}

function _isChecklistAssignableRole(roleRaw) {
  const role = String(roleRaw || "").trim().toLowerCase();
  return role === "de" || role === "ktv";
}

function _checklistGroupFromArea(area) {
  const s = String(area || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "de" || s.includes(" de")) return "de";
  if (s.includes("rot")) return "ktv";
  return "";
}

function _checklistGroupFromRole(role) {
  const s = String(role || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "de" || s.startsWith("de_") || s.includes("_de") || s.includes(" de")) return "de";
  if (s === "ktv" || s.startsWith("ktv_") || s.includes("_ktv") || s.includes(" ktv")) return "ktv";
  return "";
}

async function _listChecklistAssignableUsers(lineId, area = "") {
  const wantLineKey = _lineKey(lineId);
  const wantGroup = _checklistGroupFromArea(area);
  const users = await readUsers();
  const seen = new Set();

  return (Array.isArray(users) ? users : [])
    .map((u) => {
      const id = String(u?.id || "").trim();
      const username = String(u?.username || "").trim();
      const fullName = String(u?.fullName || u?.name || username || id).trim();
      const role = String(u?.role || "").trim();
      const lineKeys = _userLineKeys(u?.lines, role);

      return { id, username, fullName, role, lineKeys };
    })
    .filter((u) => {
      if (!u.id) return false;
      if (!_isChecklistAssignableRole(u.role)) return false;
      if (!wantLineKey) return true;
      return u.lineKeys.has(wantLineKey);
    })
    .filter((u) => {
      if (!wantGroup) return true;
      return _checklistGroupFromRole(u.role) === wantGroup;
    })
    .filter((u) => {
      const key = String(u.id || "").toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const ra = String(a.role || "").localeCompare(String(b.role || ""), "vi");
      if (ra !== 0) return ra;
      return String(a.fullName || "").localeCompare(String(b.fullName || ""), "vi");
    })
    .map((u) => ({
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      role: u.role,
    }));
}

async function _findChecklistAssignee(lineId, code, area = "") {
  const wanted = String(code || "").trim().toLowerCase();
  if (!wanted) return null;

  const users = await _listChecklistAssignableUsers(lineId, area);

  return (users || []).find((u) => {
    const id = String(u.id || "").trim().toLowerCase();
    const username = String(u.username || "").trim().toLowerCase();

    return wanted === id || (username && wanted === username);
  }) || null;
}

function _userCanManageChecklist(user, lineId) {
  if (!user) return false;
  if (_isAdminOrSupervisor(user)) return true;
  if (!_isShiftLeader(user)) return false;

  const keys = _userLineKeys(user.lines, user.role);
  if (!keys.size) return true; // same policy as route file
  return keys.has(_lineKey(lineId));
}

function _userCanDoneChecklist(user, row) {
  if (!user) return false;
  if (_isAdminOrSupervisor(user)) return true;

  const keys = _userLineKeys(user.lines, user.role);
  if (keys.size && !keys.has(_lineKey(row.line))) return false;

  const assigneeId = String(row?.assigneeId || "").trim().toLowerCase();
  if (assigneeId) {
    const myIds = [
      String(user?.id || "").trim().toLowerCase(),
      String(user?.username || "").trim().toLowerCase(),
    ].filter(Boolean);

    return myIds.includes(assigneeId);
  }

  if (_isShiftLeader(user)) return true;

  const areas = _userAreas(user);
  return areas.has(_normalizeArea(row.area));
}

function _safeParseJsonArray(v) {
  if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
  const s = String(v || "").trim();
  if (!s) return [];
  try {
    const arr = JSON.parse(s);
    return Array.isArray(arr) ? arr.map((x) => String(x || "").trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function _jsonArrayString(v) {
  return JSON.stringify(_safeParseJsonArray(v));
}

function _normalizeChecklistRow(r) {
  const row = {};
  for (const k of CHECKLIST_HEADERS) row[k] = r?.[k] ?? "";

  row.id = String(row.id || "").trim();
  row.date = String(row.date || "").trim() || _checklistTodayStr();
  row.assignerId = String(row.assignerId || "").trim();
  row.assignerName = String(row.assignerName || "").trim();
  row.assigneeId = String(row.assigneeId || "").trim();
  row.assigneeName = String(row.assigneeName || "").trim();
  row.assigneeRole = String(row.assigneeRole || "").trim();
  row.machineId = String(row.machineId || "").trim();
  row.machineName = String(row.machineName || "").trim();
  row.line = String(row.line || "").trim();
  row.area = _normalizeArea(row.area);
  row.content = String(row.content || "").trim();
  row.taskImages = _safeParseJsonArray(row.taskImages);
  row.status = String(row.status || "pending").trim().toLowerCase() === "done" ? "done" : "pending";
  row.doneById = String(row.doneById || "").trim();
  row.doneByName = String(row.doneByName || "").trim();
  row.doneAt = String(row.doneAt || "").trim();
  row.doneEvidence = _safeParseJsonArray(row.doneEvidence);
  row.createdAt = String(row.createdAt || "").trim();
  row.updatedAt = String(row.updatedAt || "").trim();

  return row;
}

function _checklistRelPathToPreviewUrl(relPath) {
  const s = String(relPath || "").trim();
  if (!s) return "";
  return `preview?path=${encodeURIComponent(s)}`;
}

function _projectChecklistRowForClient(r) {
  const row = _normalizeChecklistRow(r);
  return {
    ...row,
    taskImages: (row.taskImages || []).map(_checklistRelPathToPreviewUrl).filter(Boolean),
    doneEvidence: (row.doneEvidence || []).map(_checklistRelPathToPreviewUrl).filter(Boolean),
  };
}

function _projectChecklistRowForExcel(r) {
  const row = _normalizeChecklistRow(r);
  return {
    id: row.id,
    date: row.date,
    assignerId: row.assignerId,
    assignerName: row.assignerName,
    assigneeId: row.assigneeId,
    assigneeName: row.assigneeName,
    assigneeRole: row.assigneeRole,
    machineId: row.machineId,
    machineName: row.machineName,
    line: row.line,
    area: row.area,
    content: row.content,
    taskImages: JSON.stringify(row.taskImages || []),
    status: row.status,
    doneById: row.doneById,
    doneByName: row.doneByName,
    doneAt: row.doneAt,
    doneEvidence: JSON.stringify(row.doneEvidence || []),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}


async function _saveChecklistUploadedFiles(lineId, machineId, files, prefix) {
  const uploadDir = checklistUploadDir(lineId, machineId);
  await ensureDir(uploadDir);

  const out = [];
  const safeLine = String(lineId || "").replace(/[^\w.-]+/g, "_");
  const safeMachine = String(machineId || "").replace(/[^\w.-]+/g, "_");

  for (const f of files || []) {
    const ext =
      path.extname(String(f.originalname || "")) ||
      path.extname(String(f.filename || "")) ||
      ".jpg";

    const safeName = `${prefix}_${safeLine}_${safeMachine}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}${ext}`.replace(/[^\w.-]+/g, "_");

    const dest = path.join(uploadDir, safeName);

    await moveFileSafe(f.path, dest);

    const relPath = `${lineId}/Machines/${machineId}/${CHECKLIST_IMAGE_DIR_NAME}/${safeName}`.replace(/\\/g, "/");

    // lưu path tương đối từ LINE_MACHINE_ROOT để dùng với /preview?path=...
    out.push(relPath);
  }

  return out;
}

function _checklistRelPathToAbsPath(relPath) {
  const s = String(relPath || "").trim();
  if (!s) return "";

  // chỉ cho phép file nằm trong đúng cây Line_Machine
  if (s.includes("..")) return "";

  try {
    return safeJoin(LINE_MACHINE_ROOT, s);
  } catch {
    return "";
  }
}

async function _deleteChecklistImageFiles(relPaths) {
  const arr = Array.isArray(relPaths) ? relPaths : [];
  for (const rel of arr) {
    const abs = _checklistRelPathToAbsPath(rel);
    if (!abs) continue;

    try {
      await fsp.unlink(abs);
    } catch (e) {
      if (e && e.code !== "ENOENT") {
        console.warn("[checklistDelete] remove image failed:", abs, e.message);
      }
    }
  }
}

async function _listMachinesInLine(lineId) {
  const machinesAbs = safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines`);
  if (!fs.existsSync(machinesAbs)) return [];

  const ids = await listDirs(machinesAbs);
  const out = [];

  for (const machineId of ids) {
    const meta = await readJsonIfExists(path.join(machinesAbs, machineId, "machine.json"));
    out.push({
      id: String(machineId || "").trim(),
      name: String(meta?.name || machineId || "").trim(),
      order: Number.isFinite(meta?.order) ? meta.order : 999999,
    });
  }

  out.sort(sortByOrderThenName);
  return out;
}

async function _readAllChecklistRowsInLine(lineId) {
  const machines = await _listMachinesInLine(lineId);
  const rows = [];

  for (const m of machines) {
    const machineRows = await _readChecklistRows(lineId, m.id) || [];
    for (const row of machineRows) {
      rows.push(_normalizeChecklistRow({
        ...row,
        line: lineId,
        machineId: row.machineId || m.id,
        machineName: row.machineName || m.name || m.id,
      }));
    }
  }

  return { machines, rows };
}

function _projectChecklistAnalyticsRow(r) {
  const row = _normalizeChecklistRow(r);
  return {
    id: row.id,
    date: row.date,
    assignerId: row.assignerId,
    assignerName: row.assignerName,
    assigneeId: row.assigneeId,
    assigneeName: row.assigneeName,
    assigneeRole: row.assigneeRole,
    machineId: row.machineId,
    machineName: row.machineName,
    line: row.line,
    area: row.area,
    content: row.content,
    status: row.status,
    doneById: row.doneById,
    doneByName: row.doneByName,
    doneAt: row.doneAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

exports.getChecklist = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;

    const rows = (await _readChecklistRows(lineId, machineId))
      .sort((a, b) => {
        const da = `${a.date || ""} ${a.createdAt || ""}`;
        const db = `${b.date || ""} ${b.createdAt || ""}`;
        return db.localeCompare(da);
      });

    const clientRows = rows.map(_projectChecklistRowForClient);

    return res.json({
      ok: true,
      tasks: clientRows,
      total: rows.length,
      done: rows.filter((x) => x.status === "done").length,
      pending: rows.filter((x) => x.status !== "done").length,
      source: `${lineId}/Machines/${machineId}/checklists.xlsx`.replace(/\\/g, "/"),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.getLineWorkSummary = async (req, res) => {
  try {
    const { lineId } = req.params;
    const machines = await _listMachinesInLine(lineId);

    const todoByMachine = [];
    let todoTotal = 0;
    let todoDone = 0;
    let todoPending = 0;

    for (const m of machines) {
      const r = await readTodoTasks(lineId, m.id, { createIfMissing: false });
      const tasks = (r.tasks || []).map((x) => normalizeTodoTask(x));
      const sum = summarizeTodo(tasks);

      todoTotal += sum.total;
      todoDone += sum.done;
      todoPending += sum.pending;

      todoByMachine.push({
        machineId: m.id,
        machineName: m.name || m.id,
        total: sum.total,
        done: sum.done,
        pending: sum.pending,
      });
    }

    const checklistByMachineMap = new Map(
      machines.map((m) => [String(m.id), {
        machineId: m.id,
        machineName: m.name || m.id,
        total: 0,
        done: 0,
        pending: 0,
        cancel: 0,
      }])
    );

    const checklistRows = [];
    for (const m of machines) {
      const rows = await _readChecklistRows(lineId, m.id);
      for (const row of rows || []) {
        const normalized = _normalizeChecklistRow({
          ...row,
          line: lineId,
          machineId: row.machineId || m.id,
          machineName: row.machineName || m.name || m.id,
        });
        checklistRows.push(normalized);

        const key = String(normalized.machineId || m.id);
        const bucket = checklistByMachineMap.get(key) || {
          machineId: key,
          machineName: normalized.machineName || key,
          total: 0,
          done: 0,
          pending: 0,
          cancel: 0,
        };

        bucket.total += 1;
        if (normalized.status === "done") bucket.done += 1;
        else if (normalized.status === "cancel") bucket.cancel += 1;
        else bucket.pending += 1;

        checklistByMachineMap.set(key, bucket);
      }
    }

    const checklistDone = checklistRows.filter((x) => x.status === "done").length;
    const checklistCancel = checklistRows.filter((x) => x.status === "cancel").length;
    const checklistPending = checklistRows.length - checklistDone - checklistCancel;

    return res.json({
      ok: true,
      lineId: String(lineId || "").trim(),
      machineCount: machines.length,
      todo: {
        total: todoTotal,
        done: todoDone,
        pending: todoPending,
        byMachine: todoByMachine,
      },
      checklist: {
        total: checklistRows.length,
        done: checklistDone,
        pending: checklistPending,
        cancel: checklistCancel,
        byMachine: Array.from(checklistByMachineMap.values()),
      },
      updatedAt: new Date().toISOString(),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.getChecklistAnalytics = async (req, res) => {
  try {
    const { lineId } = req.params;

    const { machines, rows } = await _readAllChecklistRowsInLine(lineId);

    const tasks = rows
      .sort((a, b) => {
        const da = `${a.date || ""} ${a.createdAt || ""}`;
        const db = `${b.date || ""} ${b.createdAt || ""}`;
        return db.localeCompare(da);
      })
      .map(_projectChecklistAnalyticsRow);

    const employeesMap = new Map();

    // Lấy từ users.xlsx trước
    const assignees = await _listChecklistAssignableUsers(lineId) || [];
    for (const u of assignees) {
      const id = String(u.id || "").trim();
      if (!id) continue;
      employeesMap.set(id, {
        id,
        fullName: String(u.fullName || u.username || id).trim(),
        role: String(u.role || "").trim(),
      });
    }

    // Bổ sung thêm nhân viên đã từng xuất hiện trong checklist của line
    for (const t of tasks) {
      const id = String(t.assigneeId || "").trim();
      if (!id) continue;
      if (!employeesMap.has(id)) {
        employeesMap.set(id, {
          id,
          fullName: String(t.assigneeName || id).trim(),
          role: String(t.assigneeRole || "").trim(),
        });
      }
    }

    const employees = Array.from(employeesMap.values()).sort((a, b) =>
      String(a.fullName || "").localeCompare(String(b.fullName || ""), "vi")
    );

    return res.json({
      ok: true,
      lineId: String(lineId || "").trim(),
      machines: machines.map((m) => ({
        id: m.id,
        name: m.name,
      })),
      employees,
      tasks,
      total: tasks.length,
      done: tasks.filter((x) => x.status === "done").length,
      pending: tasks.filter((x) => x.status !== "done" && x.status !== "cancel").length,
      cancel: tasks.filter((x) => x.status === "cancel").length,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.getChecklistAssignees = async (req, res) => {
  try {
    const { lineId } = req.params;
    const area = String(req.query?.area || "").trim();

    const users = (await _listChecklistAssignableUsers(lineId, area)).map((u) => ({
      id: String(u.id || "").trim(),
      username: String(u.username || "").trim(),
      fullName: String(u.fullName || "").trim(),
      role: String(u.role || "").trim(),
      label: `${String(u.id || "").trim()} - ${String(u.fullName || "").trim()} (${String(u.role || "").trim()})`,
    }));

    return res.json({ ok: true, users });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.checklistAdd = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const user = req.qrEditor || null;

    if (!_userCanManageChecklist(user, lineId)) {
      return res.status(403).json({ ok: false, error: "Bạn không có quyền thêm checklist" });
    }

    const content = String(req.body?.content || "").trim();
    const area = _normalizeArea(req.body?.area || "");
    const date = String(req.body?.date || "").trim() || _checklistTodayStr();
    const machineName = String(req.body?.machineName || machineId).trim();

    const assigneeCode = String(req.body?.assigneeId || req.body?.employeeCode || "").trim();
    const assignee = assigneeCode
      ? await _findChecklistAssignee(lineId, assigneeCode, area)
      : null;

    if (!content) {
      return res.status(400).json({ ok: false, error: "Thiếu nội dung checklist" });
    }

    if (!area) {
      return res.status(400).json({ ok: false, error: "Thiếu khu vực (DE/Filling/Rot)" });
    }

    // Chỉ validate khi người dùng có chọn nhân viên
    if (assigneeCode && !assignee) {
      return res.status(400).json({
        ok: false,
        error: area === "DE"
          ? "Khu vực DE chỉ được chọn nhân viên DE của đúng line"
          : "Khu vực Rot chỉ được chọn nhân viên KTV của đúng line",
      });
    }

    const taskImages = await _saveChecklistUploadedFiles(
      lineId,
      machineId,
      req.files?.taskImages || [],
      "task"
    );

    const now = _checklistNowStr();
    const row = _normalizeChecklistRow({
      id: `CHK_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      date,
      assignerId: user?.id || "",
      assignerName: user?.fullName || user?.username || "",
      assigneeId: assignee?.id || "",
      assigneeName: assignee?.fullName || assignee?.username || "",
      assigneeRole: assignee?.role || "",
      machineId,
      machineName,
      line: lineId,
      area,
      content,
      taskImages,
      status: "pending",
      doneById: "",
      doneByName: "",
      doneAt: "",
      doneEvidence: [],
      createdAt: now,
      updatedAt: now,
    });

    const rows = await _readChecklistRows(lineId, machineId);
    rows.push(row);
    await _writeChecklistRows(lineId, machineId, rows);

    return res.json({ ok: true, task: row });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.checklistDone = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const user = req.qrEditor || null;
    const id = String(req.body?.id || "").trim();

    if (!id) return res.status(400).json({ ok: false, error: "Thiếu id checklist" });

    const rows = await _readChecklistRows(lineId, machineId);
    const idx = rows.findIndex(
      (r) =>
        String(r.id) === id &&
        String(r.line) === String(lineId) &&
        String(r.machineId) === String(machineId)
    );

    if (idx < 0) return res.status(404).json({ ok: false, error: "Không tìm thấy checklist" });

    const row = rows[idx];
    if (!_userCanDoneChecklist(user, row)) {
      return res.status(403).json({ ok: false, error: "Bạn không có quyền Done checklist này" });
    }

    const proofs = await _saveChecklistUploadedFiles(
      lineId,
      machineId,
      req.files?.doneEvidence || [],
      "done"
    );
    if (!proofs.length) {
      return res.status(400).json({ ok: false, error: "Khi Done checklist phải upload ít nhất 1 ảnh bằng chứng" });
    }

    const now = _checklistNowStr();
    rows[idx] = _normalizeChecklistRow({
      ...row,
      status: "done",
      doneById: user?.id || "",
      doneByName: user?.fullName || user?.username || "",
      doneAt: now,
      doneEvidence: proofs,
      updatedAt: now,
    });

    await _writeChecklistRows(lineId, machineId, rows);
    return res.json({ ok: true, task: rows[idx] });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.checklistDelete = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const user = req.qrEditor || null;
    const id = String(req.body?.id || "").trim();

    if (!_userCanManageChecklist(user, lineId)) {
      return res.status(403).json({ ok: false, error: "Bạn không có quyền xóa checklist" });
    }

    const rows = await _readChecklistRows(lineId, machineId);
    const idx = rows.findIndex(
      (r) =>
        String(r.id) === id &&
        String(r.line) === String(lineId) &&
        String(r.machineId) === String(machineId)
    );

    if (idx < 0) {
      return res.status(404).json({ ok: false, error: "Không tìm thấy checklist để xóa" });
    }

    const row = rows[idx];

    // ✅ xóa toàn bộ ảnh của checklist trước khi ghi lại Excel
    await _deleteChecklistImageFiles(row.taskImages || []);
    await _deleteChecklistImageFiles(row.doneEvidence || []);

    rows.splice(idx, 1);
    await _writeChecklistRows(lineId, machineId, rows);

    return res.json({
      ok: true,
      deletedId: id,
      deletedTaskImages: Array.isArray(row.taskImages) ? row.taskImages.length : 0,
      deletedDoneEvidence: Array.isArray(row.doneEvidence) ? row.doneEvidence.length : 0,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

// ============================
// ✅ FORMAT CHANGE (per line + per day)
// - Template file per line:
//   data/Line_Machine/<lineId>/Format_Change/template.xlsx
// - Daily record:
//   data/Line_Machine/<lineId>/Format_Change/Records/YYYY-MM-DD.json
// - Template images extracted once to:
//   data/Line_Machine/<lineId>/Format_Change/_Template_Images
// ============================

const FORMAT_CHANGE_DIR_NAME = "Format_Change";
const FORMAT_CHANGE_RECORD_DIR_NAME = "Records";
const FORMAT_CHANGE_TEMPLATE_IMAGE_DIR_NAME = "_Template_Images";
const FORMAT_CHANGE_EVIDENCE_DIR_NAME = "Evidence";

function _todayYmd() {
  return _checklistNowStr().slice(0, 10);
}

function _normalizeYmd(v) {
  const s = String(v || "").trim();
  if (!s) return _todayYmd();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const m1 = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m1) {
    const dd = String(m1[1]).padStart(2, "0");
    const mm = String(m1[2]).padStart(2, "0");
    const yy = String(m1[3]).padStart(4, "0");
    return `${yy}-${mm}-${dd}`;
  }

  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatChangeRoot(lineId) {
  return safeJoin(LINE_MACHINE_ROOT, `${lineId}/${FORMAT_CHANGE_DIR_NAME}`);
}

function formatChangeRecordDir(lineId) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/${FORMAT_CHANGE_DIR_NAME}/${FORMAT_CHANGE_RECORD_DIR_NAME}`
  );
}

function formatChangeTemplateImageDir(lineId) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/${FORMAT_CHANGE_DIR_NAME}/${FORMAT_CHANGE_TEMPLATE_IMAGE_DIR_NAME}`
  );
}

function formatChangeEvidenceDir(lineId, date) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/${FORMAT_CHANGE_DIR_NAME}/${FORMAT_CHANGE_EVIDENCE_DIR_NAME}/${date}`
  );
}

function formatChangeRecordPath(lineId, date) {
  return safeJoin(
    LINE_MACHINE_ROOT,
    `${lineId}/${FORMAT_CHANGE_DIR_NAME}/${FORMAT_CHANGE_RECORD_DIR_NAME}/${date}.json`
  );
}

function _absLineMachineToRel(absPath) {
  return path.relative(LINE_MACHINE_ROOT, absPath).replace(/\\/g, "/");
}

function _formatChangeTemplateCandidates(lineId) {
  return [
    safeJoin(LINE_MACHINE_ROOT, `${lineId}/${FORMAT_CHANGE_DIR_NAME}/template.xlsx`),
    safeJoin(LINE_MACHINE_ROOT, `${lineId}/${FORMAT_CHANGE_DIR_NAME}/Template.xlsx`),
    safeJoin(LINE_MACHINE_ROOT, `${lineId}/${FORMAT_CHANGE_DIR_NAME}/TEMPLATE.xlsx`),
  ];
}

function _resolveFormatChangeTemplate(lineId) {
  const hit = _formatChangeTemplateCandidates(lineId).find((p) => fs.existsSync(p));
  if (!hit) {
    throw new Error(
      `Thiếu template đổi format cho ${lineId}. Hãy đặt file tại data/Line_Machine/${lineId}/Format_Change/template.xlsx`
    );
  }
  return hit;
}

function _cellText(cell) {
  try {
    if (!cell) return "";
    const v = cell.value;
    if (v == null) return "";
    if (typeof v === "object") {
      if (typeof cell.text === "string" && cell.text.trim()) return cell.text.trim();
      if (Array.isArray(v.richText)) {
        return v.richText.map((x) => String(x?.text || "")).join("").trim();
      }
      if (typeof v.text === "string") return v.text.trim();
      if (v.result != null) return String(v.result).trim();
    }
    return String(v).trim();
  } catch {
    return "";
  }
}

function _findFormatChangeHeaderRow(ws) {
  const maxScan = Math.min(Math.max(ws?.rowCount || 0, 1), 20);
  for (let r = 1; r <= maxScan; r++) {
    const a = _cellText(ws.getCell(r, 1)).toUpperCase();
    const b = _cellText(ws.getCell(r, 2)).toUpperCase();
    if (a.includes("STT") && (b.includes("ĐIỂM") || b.includes("THAY ĐỔI"))) {
      return r;
    }
  }
  return 3;
}

async function _extractFormatChangeTemplateImages(lineId, ws, wb) {
  const out = new Map();
  const dirAbs = formatChangeTemplateImageDir(lineId);
  await ensureDir(dirAbs);

  let seq = 0;
  let images = [];
  try {
    images = ws.getImages?.() || [];
  } catch {
    images = [];
  }

  for (const it of images) {
    const tl = it?.range?.tl || null;
    if (!tl) continue;

    let row = 0;
    let col = 0;

    if (tl.nativeRow != null) row = Number(tl.nativeRow) + 1;
    else if (tl.row != null) row = Math.floor(Number(tl.row)) + 1;

    if (tl.nativeCol != null) col = Number(tl.nativeCol) + 1;
    else if (tl.col != null) col = Math.floor(Number(tl.col)) + 1;

    if (!row || !col) continue;

    const img = wb.getImage(it.imageId);
    if (!img?.buffer) continue;

    const extRaw = String(img.extension || "png").toLowerCase();
    const ext = extRaw === "jpeg" ? "jpg" : extRaw.replace(/[^\w]/g, "") || "png";

    seq += 1;
    const filename = `r${String(row).padStart(3, "0")}_c${String(col).padStart(2, "0")}_${String(seq).padStart(3, "0")}.${ext}`;
    const abs = path.join(dirAbs, filename);

    if (!fs.existsSync(abs)) {
      const buf = Buffer.isBuffer(img.buffer) ? img.buffer : Buffer.from(img.buffer);
      await fsp.writeFile(abs, buf);
    }

    const rel = `${lineId}/${FORMAT_CHANGE_DIR_NAME}/${FORMAT_CHANGE_TEMPLATE_IMAGE_DIR_NAME}/${filename}`.replace(/\\/g, "/");
    if (!out.has(row)) out.set(row, []);
    out.get(row).push(rel);
  }

  return out;
}

async function _loadFormatChangeTemplateModel(lineId) {
  const tplAbs = _resolveFormatChangeTemplate(lineId);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(tplAbs);

  const ws = wb.worksheets?.[0];
  if (!ws) throw new Error("Template đổi format không có sheet dữ liệu");

  const headerRow = _findFormatChangeHeaderRow(ws);
  const imageMap = await _extractFormatChangeTemplateImages(lineId, ws, wb);

  const items = [];
  let blankRun = 0;

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const stt = _cellText(ws.getCell(r, 1));
    const changePoint = _cellText(ws.getCell(r, 2));
    const standard = _cellText(ws.getCell(r, 4));
    const templateNote = _cellText(ws.getCell(r, 6));
    const templateImages = imageMap.get(r) || [];

    const isBlank =
      !stt &&
      !changePoint &&
      !standard &&
      !templateNote &&
      (!templateImages || !templateImages.length);

    if (isBlank) {
      blankRun += 1;
      if (blankRun >= 3 && items.length) break;
      continue;
    }
    blankRun = 0;

    items.push({
      id: `FMT_${String(r).padStart(3, "0")}`,
      templateRow: r,
      stt: String(stt || items.length + 1).trim(),
      changePoint,
      standard,
      templateNote,
      templateImages,
    });
  }

  return {
    templateSource: _absLineMachineToRel(tplAbs),
    templateSheetName: ws.name || "Sheet1",
    items,
  };
}

function _normalizeFormatChangeItem(x) {
  const row = x && typeof x === "object" ? { ...x } : {};

  return {
    id: String(row.id || "").trim(),
    templateRow: Number(row.templateRow || 0) || 0,
    stt: String(row.stt || "").trim(),
    changePoint: String(row.changePoint || "").trim(),
    standard: String(row.standard || "").trim(),
    templateNote: String(row.templateNote || "").trim(),
    workerNote: String(row.workerNote || "").trim(),
    templateImages: _safeParseJsonArray(row.templateImages),
    evaluationStatus: ["pass", "fail"].includes(String(row.evaluationStatus || "").trim().toLowerCase())
      ? String(row.evaluationStatus || "").trim().toLowerCase()
      : "",
    evaluationNote: String(row.evaluationNote || "").trim(),
    evaluationImages: _safeParseJsonArray(row.evaluationImages),
    evaluatedById: String(row.evaluatedById || "").trim(),
    evaluatedByName: String(row.evaluatedByName || "").trim(),
    evaluatedAt: String(row.evaluatedAt || "").trim(),
    confirmed: !!row.confirmed,
    confirmedById: String(row.confirmedById || "").trim(),
    confirmedByName: String(row.confirmedByName || "").trim(),
    confirmedAt: String(row.confirmedAt || "").trim(),
  };
}

function _normalizeFormatChangeRecord(doc, lineId, date) {
  const src = doc && typeof doc === "object" ? { ...doc } : {};
  const items = Array.isArray(src.items) ? src.items.map(_normalizeFormatChangeItem) : [];

  return {
    lineId: String(src.lineId || lineId || "").trim(),
    date: _normalizeYmd(src.date || date || "") || _todayYmd(),
    templateSource: String(src.templateSource || "").trim(),
    templateSheetName: String(src.templateSheetName || "").trim(),
    createdAt: String(src.createdAt || "").trim(),
    updatedAt: String(src.updatedAt || "").trim(),
    items,
  };
}

async function _readFormatChangeRecord(lineId, date) {
  const ymd = _normalizeYmd(date);
  if (!ymd) return null;
  const p = formatChangeRecordPath(lineId, ymd);
  const doc = await readJsonIfExists(p);
  if (!doc) return null;
  return _normalizeFormatChangeRecord(doc, lineId, ymd);
}

async function _writeFormatChangeRecord(lineId, date, record) {
  const ymd = _normalizeYmd(date);
  if (!ymd) throw new Error("Ngày không hợp lệ");

  const dirAbs = formatChangeRecordDir(lineId);
  await ensureDir(dirAbs);

  const p = formatChangeRecordPath(lineId, ymd);
  const doc = _normalizeFormatChangeRecord(record, lineId, ymd);
  await writeJsonPretty(p, doc);
  return doc;
}

function _buildFormatChangeRecordFromTemplate(lineId, date, template, user) {
  const ymd = _normalizeYmd(date) || _todayYmd();
  const now = _checklistNowStr();

  return {
    lineId: String(lineId || "").trim(),
    date: ymd,
    templateSource: String(template?.templateSource || "").trim(),
    templateSheetName: String(template?.templateSheetName || "").trim(),
    createdAt: now,
    updatedAt: now,
    items: (template?.items || []).map((it) => ({
      id: it.id,
      templateRow: it.templateRow,
      stt: it.stt,
      changePoint: it.changePoint,
      standard: it.standard,
      templateNote: it.templateNote,
      workerNote: "",
      templateImages: it.templateImages || [],
      evaluationStatus: "",
      evaluationNote: "",
      evaluationImages: [],
      evaluatedById: "",
      evaluatedByName: "",
      evaluatedAt: "",
      confirmed: false,
      confirmedById: "",
      confirmedByName: "",
      confirmedAt: "",
      createdById: user?.id || "",
      createdByName: user?.fullName || user?.username || "",
    })),
  };
}

function _projectFormatChangeRecordForClient(record) {
  const doc = _normalizeFormatChangeRecord(record, record?.lineId, record?.date);
  const items = doc.items.map((it) => ({
    ...it,
    templateImages: (it.templateImages || []).map(_checklistRelPathToPreviewUrl).filter(Boolean),
    evaluationImages: (it.evaluationImages || []).map(_checklistRelPathToPreviewUrl).filter(Boolean),
  }));

  const total = items.length;
  const evaluated = items.filter((x) => !!x.evaluationStatus).length;
  const confirmed = items.filter((x) => !!x.confirmed).length;
  const pass = items.filter((x) => x.evaluationStatus === "pass").length;
  const fail = items.filter((x) => x.evaluationStatus === "fail").length;
  const pending = total - evaluated;

  return {
    ok: true,
    exists: true,
    lineId: doc.lineId,
    date: doc.date,
    templateSource: doc.templateSource,
    templateSheetName: doc.templateSheetName,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    total,
    evaluated,
    confirmed,
    pass,
    fail,
    pending,
    items,
  };
}

function _userHasLineAccess(user, lineId) {
  if (!user) return false;
  if (_isAdminOrSupervisor(user)) return true;

  const keys = _userLineKeys(user.lines, user.role);
  if (!keys.size) return true;
  return keys.has(_lineKey(lineId));
}

function _userCanEvaluateFormatChange(user, lineId) {
  if (!user) return false;
  if (!_userHasLineAccess(user, lineId)) return false;
  if (_isAdminOrSupervisor(user)) return false;
  return true;
}

function _userCanConfirmFormatChange(user, lineId) {
  if (!user) return false;
  if (!_userHasLineAccess(user, lineId)) return false;
  return _isAdminOrSupervisor(user);
}

async function _saveFormatChangeEvidenceFiles(lineId, date, itemId, files) {
  const uploadDir = formatChangeEvidenceDir(lineId, date);
  await ensureDir(uploadDir);

  const out = [];
  const safeLine = String(lineId || "").replace(/[^\w.-]+/g, "_");
  const safeDate = String(date || "").replace(/[^\d-]+/g, "_");
  const safeItem = String(itemId || "item").replace(/[^\w.-]+/g, "_");

  for (const f of files || []) {
    const ext =
      path.extname(String(f.originalname || "")) ||
      path.extname(String(f.filename || "")) ||
      ".jpg";

    const safeName = `eval_${safeLine}_${safeDate}_${safeItem}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}${ext}`.replace(/[^\w.-]+/g, "_");

    const dest = path.join(uploadDir, safeName);
    await moveFileSafe(f.path, dest);

    const relPath = `${lineId}/${FORMAT_CHANGE_DIR_NAME}/${FORMAT_CHANGE_EVIDENCE_DIR_NAME}/${date}/${safeName}`.replace(/\\/g, "/");
    out.push(relPath);
  }

  return out;
}

function _formatChangeStatusLabel(status) {
  const s = String(status || "").trim().toLowerCase();
  if (s === "pass") return "Đ";
  if (s === "fail") return "KĐ";
  return "";
}

function _formatChangeExportStatusText(item) {
  const lines = [];

  const status = _formatChangeStatusLabel(item?.evaluationStatus);
  if (status) lines.push(status);

  const evaluationNote = String(item?.evaluationNote || "").trim();
  if (evaluationNote) lines.push(`Đánh giá: ${evaluationNote}`);

  return lines.join("\n");
}

function _formatChangeExportNoteText(item, existingTemplateNote = "") {
  const lines = [];

  const baseNote = String(existingTemplateNote || "").trim();
  if (baseNote) lines.push(baseNote);

  const workerNote = String(item?.workerNote || "").trim();
  if (workerNote) lines.push(workerNote);

  return lines.join("\n");
}

function _formatChangeImageExtension(absPath) {
  const ext = String(path.extname(absPath || "") || "").toLowerCase();
  if (ext === ".png") return "png";
  if (ext === ".jpg" || ext === ".jpeg") return "jpeg";
  return "";
}

// function _embedFormatChangeImagesInStatusCell(wb, ws, row, relPaths) {
//   const list = Array.isArray(relPaths)
//     ? relPaths.map((x) => String(x || "").trim()).filter(Boolean)
//     : [];

//   if (!list.length) return;

//   const statusCol = ws.getColumn(5);
//   statusCol.width = Math.max(Number(statusCol.width || 0), 18);

//   const thumbW = 88;
//   const thumbH = 88;
//   const gapPx = 8;
//   const topPadPx = 52;     // chừa chỗ cho text Đ/KĐ + đánh giá
//   const bottomPadPx = 12;

//   const rowObj = ws.getRow(row);
//   const neededPx =
//     topPadPx +
//     list.length * thumbH +
//     Math.max(0, list.length - 1) * gapPx +
//     bottomPadPx;

//   const neededPt = Math.ceil(neededPx / 1.333);
//   rowObj.height = Math.max(Number(rowObj.height || 15), neededPt);

//   const rowPx = Number(rowObj.height || 15) * 1.333;
//   const startFrac = topPadPx / rowPx;
//   const stepFrac = (thumbH + gapPx) / rowPx;

//   list.forEach((rel, idx) => {
//     const abs = _checklistRelPathToAbsPath(rel);
//     if (!abs || !fs.existsSync(abs)) return;

//     const extension = _formatChangeImageExtension(abs);
//     if (!extension) return;

//     const imageId = wb.addImage({
//       filename: abs,
//       extension,
//     });

//     ws.addImage(imageId, {
//       tl: {
//         col: 4.08, // cột E (0-based)
//         row: (row - 1) + startFrac + idx * stepFrac,
//       },
//       ext: {
//         width: thumbW,
//         height: thumbH,
//       },
//       editAs: "oneCell",
//     });
//   });
// }

function _formatChangeExportFilename(lineId, date) {
  const safeLine = String(lineId || "").replace(/[^\w.-]+/g, "_");
  const safeDate = String(date || "").replace(/[^\d-]+/g, "_");
  return safeFilename(`Doi_Format_${safeLine}_${safeDate}.xlsx`);
}

function _formatChangeStatusLabel(status) {
  const s = String(status || "").trim().toLowerCase();
  if (s === "pass") return "Đ";
  if (s === "fail") return "KĐ";
  return "";
}

function _formatChangeExportStatusText(item) {
  const lines = [];

  const status = _formatChangeStatusLabel(item?.evaluationStatus);
  if (status) lines.push(status);

  const evaluationNote = String(item?.evaluationNote || "").trim();
  if (evaluationNote) lines.push(`Đánh giá: ${evaluationNote}`);

  return lines.join("\n");
}

function _formatChangeExportNoteText(item, existingTemplateNote = "") {
  const lines = [];

  const baseNote = String(existingTemplateNote || "").trim();
  if (baseNote) lines.push(baseNote);

  const workerNote = String(item?.workerNote || "").trim();
  if (workerNote) lines.push(workerNote);

  return lines.join("\n");
}

function _formatChangeImageExtension(absPath) {
  const ext = String(path.extname(absPath || "") || "").toLowerCase();
  if (ext === ".png") return "png";
  if (ext === ".jpg" || ext === ".jpeg") return "jpeg";
  return "";
}

function _prepareFormatChangeExportImageArea(ws) {
  const startCol = Math.max(Number(ws.actualColumnCount || ws.columnCount || 6), 6) + 1;
  const endCol = startCol + 1;
  const headerRow = _findFormatChangeHeaderRow(ws);

  ws.getColumn(startCol).width = 18;
  ws.getColumn(endCol).width = 18;

  try {
    ws.unMergeCells(headerRow, startCol, headerRow, endCol);
  } catch (_) { }

  ws.mergeCells(headerRow, startCol, headerRow, endCol);

  const headCell = ws.getCell(headerRow, startCol);
  headCell.value = "ẢNH ĐÁNH GIÁ";
  headCell.alignment = {
    ...(headCell.alignment || {}),
    horizontal: "center",
    vertical: "middle",
    wrapText: true,
  };

  return { startCol, endCol, headerRow };
}

function _embedFormatChangeImagesInExportArea(wb, ws, row, relPaths, startCol) {
  const list = Array.isArray(relPaths)
    ? relPaths.map((x) => String(x || "").trim()).filter(Boolean)
    : [];

  if (!list.length) return;

  const perRow = 2;       // 2 ảnh / hàng
  const thumbW = 110;
  const thumbH = 82;
  const gapPx = 8;
  const topPadPx = 8;
  const bottomPadPx = 8;

  const rowGroups = Math.ceil(list.length / perRow);
  const neededPx =
    topPadPx +
    rowGroups * thumbH +
    Math.max(0, rowGroups - 1) * gapPx +
    bottomPadPx;

  const rowObj = ws.getRow(row);
  const neededPt = Math.ceil(neededPx / 1.333);
  rowObj.height = Math.max(Number(rowObj.height || 15), neededPt);

  const rowPx = Number(rowObj.height || 15) * 1.333;
  const topFrac = topPadPx / rowPx;
  const stepFrac = (thumbH + gapPx) / rowPx;

  list.forEach((rel, idx) => {
    const abs = _checklistRelPathToAbsPath(rel);
    if (!abs || !fs.existsSync(abs)) return;

    const extension = _formatChangeImageExtension(abs);
    if (!extension) return;

    const imageId = wb.addImage({
      filename: abs,
      extension,
    });

    const rowGroup = Math.floor(idx / perRow);
    const slot = idx % perRow;

    ws.addImage(imageId, {
      tl: {
        col: (startCol - 1) + (slot === 0 ? 0.08 : 1.05),
        row: (row - 1) + topFrac + rowGroup * stepFrac,
      },
      ext: {
        width: thumbW,
        height: thumbH,
      },
      editAs: "oneCell",
    });
  });
}

function _formatChangeExportFilename(lineId, date) {
  const safeLine = String(lineId || "").replace(/[^\w.-]+/g, "_");
  const safeDate = String(date || "").replace(/[^\d-]+/g, "_");
  return safeFilename(`Doi_Format_${safeLine}_${safeDate}.xlsx`);
}

exports.exportFormatChangeExcel = async (req, res) => {
  try {
    const { lineId } = req.params;
    const user = req.qrEditor || null;
    const date = _normalizeYmd(req.body?.date || req.query?.date || "") || _todayYmd();

    if (!_userHasLineAccess(user, lineId)) {
      return res.status(403).json({
        ok: false,
        error: "Bạn không có quyền xuất file đổi format của line này",
      });
    }

    let record = await _readFormatChangeRecord(lineId, date);

    // nếu chưa có record ngày đó thì tạo mới từ template để xuất bản trắng
    if (!record) {
      const template = await _loadFormatChangeTemplateModel(lineId);
      record = _buildFormatChangeRecordFromTemplate(lineId, date, template, user);
      await _writeFormatChangeRecord(lineId, date, record);
    }

    const tplAbs = _resolveFormatChangeTemplate(lineId);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(tplAbs);

    const ws = wb.worksheets?.[0];
    if (!ws) {
      return res.status(400).json({ ok: false, error: "Template đổi format không có sheet dữ liệu" });
    }

    // Ghi metadata nhẹ ở vùng trống, không phá template
    ws.getCell("G2").value = `LINE: ${lineId}`;
    ws.getCell("H2").value = `NGÀY: ${date}`;

    const imageArea = _prepareFormatChangeExportImageArea(ws);

    for (const rawItem of record.items || []) {
      const item = _normalizeFormatChangeItem(rawItem);
      const row = Number(item.templateRow || 0);
      if (!row || row < 1) continue;

      // E = TRẠNG THÁI
      const statusCell = ws.getCell(row, 5);

      // F = GHI CHÚ
      const noteCell = ws.getCell(row, 6);

      const existingTemplateNote = _cellText(noteCell);

      // Cột E: trạng thái + đánh giá
      statusCell.value = _formatChangeExportStatusText(item);
      statusCell.alignment = {
        ...(statusCell.alignment || {}),
        wrapText: true,
        vertical: "top",
        horizontal: "center",
      };

      // Cột F: ghi chú mẫu + ghi chú người làm
      noteCell.value = _formatChangeExportNoteText(item, existingTemplateNote);
      noteCell.alignment = {
        ...(noteCell.alignment || {}),
        wrapText: true,
        vertical: "top",
      };

      // Ảnh đánh giá: đưa sang vùng ảnh riêng ở cuối file
      _embedFormatChangeImagesInExportArea(
        wb,
        ws,
        row,
        item.evaluationImages || [],
        imageArea.startCol
      );
    }

    const buf = await wb.xlsx.writeBuffer();
    const filename = _formatChangeExportFilename(lineId, date);
    const encoded = encodeURIComponent(filename);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename.replace(/"/g, "")}"; filename*=UTF-8''${encoded}`
    );

    return res.send(Buffer.from(buf));
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.getFormatChange = async (req, res) => {
  try {
    const { lineId } = req.params;
    const date = _normalizeYmd(req.query?.date || "") || _todayYmd();

    const record = await _readFormatChangeRecord(lineId, date);
    if (!record) {
      return res.json({
        ok: true,
        exists: false,
        lineId,
        date,
      });
    }

    return res.json(_projectFormatChangeRecordForClient(record));
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.ensureFormatChange = async (req, res) => {
  try {
    const { lineId } = req.params;
    const user = req.qrEditor || null;
    const date = _normalizeYmd(req.body?.date || "") || _todayYmd();

    if (!_userHasLineAccess(user, lineId)) {
      return res.status(403).json({ ok: false, error: "Bạn không có quyền tạo danh mục đổi format cho line này" });
    }

    const existing = await _readFormatChangeRecord(lineId, date);
    if (existing) {
      return res.json(_projectFormatChangeRecordForClient(existing));
    }

    const template = await _loadFormatChangeTemplateModel(lineId);
    const created = _buildFormatChangeRecordFromTemplate(lineId, date, template, user);
    await _writeFormatChangeRecord(lineId, date, created);

    return res.json(_projectFormatChangeRecordForClient(created));
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

function _parseFormatChangeImageListField(v) {
  if (Array.isArray(v)) {
    return v.map((x) => String(x || "").trim()).filter(Boolean);
  }

  const s = String(v ?? "").trim();
  if (!s) return [];

  try {
    const parsed = JSON.parse(s);
    if (Array.isArray(parsed)) {
      return parsed.map((x) => String(x || "").trim()).filter(Boolean);
    }
  } catch (_) { }

  return [s].map((x) => String(x || "").trim()).filter(Boolean);
}

exports.evaluateFormatChangeItem = async (req, res) => {
  try {
    const { lineId } = req.params;
    const user = req.qrEditor || null;
    const date = _normalizeYmd(req.body?.date || "") || _todayYmd();
    const id = String(req.body?.id || "").trim();
    const evaluationStatus = String(req.body?.evaluationStatus || "").trim().toLowerCase();
    const evaluationNote = String(req.body?.evaluationNote || "").trim();
    const workerNote = String(req.body?.workerNote || "").trim();

    const hasKeepField = Object.prototype.hasOwnProperty.call(req.body || {}, "keepEvaluationImages");
    const keepEvaluationImages = hasKeepField
      ? _parseFormatChangeImageListField(req.body?.keepEvaluationImages)
      : null;

    if (!_userCanEvaluateFormatChange(user, lineId)) {
      return res.status(403).json({
        ok: false,
        error: "Bạn không có quyền đánh giá danh mục đổi format của line này"
      });
    }

    if (!id) return res.status(400).json({ ok: false, error: "Thiếu id danh mục" });

    if (!["pass", "fail"].includes(evaluationStatus)) {
      return res.status(400).json({ ok: false, error: "Trạng thái đánh giá phải là pass hoặc fail" });
    }

    const record = await _readFormatChangeRecord(lineId, date);
    if (!record) {
      return res.status(404).json({ ok: false, error: "Chưa có danh mục đổi format cho ngày này" });
    }

    const idx = record.items.findIndex((x) => String(x.id) === id);
    if (idx < 0) {
      return res.status(404).json({ ok: false, error: "Không tìm thấy danh mục cần đánh giá" });
    }

    const oldItem = _normalizeFormatChangeItem(record.items[idx]);

    const oldProjected = (oldItem.evaluationImages || []).map((rel) => ({
      rel,
      url: _checklistRelPathToPreviewUrl(rel),
    }));

    let keptOldRelPaths = oldProjected.map((x) => x.rel);

    if (hasKeepField) {
      const allow = new Set((keepEvaluationImages || []).map((x) => String(x || "").trim()).filter(Boolean));
      keptOldRelPaths = oldProjected
        .filter((x) => allow.has(x.url) || allow.has(x.rel))
        .map((x) => x.rel);
    }

    const removedOldRelPaths = (oldItem.evaluationImages || []).filter((rel) => !keptOldRelPaths.includes(rel));
    if (removedOldRelPaths.length) {
      await _deleteChecklistImageFiles(removedOldRelPaths);
    }

    const uploaded = await _saveFormatChangeEvidenceFiles(
      lineId,
      date,
      oldItem.id || id,
      req.files?.evaluationImages || []
    );

    const nextEvaluationImages = [...keptOldRelPaths, ...uploaded];

    const now = _checklistNowStr();
    record.items[idx] = _normalizeFormatChangeItem({
      ...oldItem,
      workerNote,
      evaluationStatus,
      evaluationNote,
      evaluationImages: nextEvaluationImages,
      evaluatedById: user?.id || "",
      evaluatedByName: user?.fullName || user?.username || "",
      evaluatedAt: now,

      // khi nhân viên sửa đánh giá -> reset xác nhận
      confirmed: false,
      confirmedById: "",
      confirmedByName: "",
      confirmedAt: "",
    });
    record.updatedAt = now;

    await _writeFormatChangeRecord(lineId, date, record);
    return res.json(_projectFormatChangeRecordForClient(record));
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.confirmFormatChangeItem = async (req, res) => {
  try {
    const { lineId } = req.params;
    const user = req.qrEditor || null;
    const date = _normalizeYmd(req.body?.date || "") || _todayYmd();
    const id = String(req.body?.id || "").trim();

    if (!_userCanConfirmFormatChange(user, lineId)) {
      return res.status(403).json({ ok: false, error: "Chỉ giám sát hoặc admin mới được xác nhận hoàn thiện" });
    }
    if (!id) return res.status(400).json({ ok: false, error: "Thiếu id danh mục" });

    const record = await _readFormatChangeRecord(lineId, date);
    if (!record) {
      return res.status(404).json({ ok: false, error: "Chưa có danh mục đổi format cho ngày này" });
    }

    const idx = record.items.findIndex((x) => String(x.id) === id);
    if (idx < 0) {
      return res.status(404).json({ ok: false, error: "Không tìm thấy danh mục cần xác nhận" });
    }

    const oldItem = _normalizeFormatChangeItem(record.items[idx]);
    if (!oldItem.evaluationStatus) {
      return res.status(400).json({ ok: false, error: "Danh mục này chưa được nhân viên đánh giá" });
    }

    const now = _checklistNowStr();
    record.items[idx] = _normalizeFormatChangeItem({
      ...oldItem,
      confirmed: true,
      confirmedById: user?.id || "",
      confirmedByName: user?.fullName || user?.username || "",
      confirmedAt: now,
    });
    record.updatedAt = now;

    await _writeFormatChangeRecord(lineId, date, record);
    return res.json(_projectFormatChangeRecordForClient(record));
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

// ============================
// ✅ TODO (per machine) - persisted in machine root: Machines/<machineId>/todo.json
// ============================

function todoJsonPath(lineId, machineId) {
  return safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines/${machineId}/todo.json`);
}

function normalizeTodoTask(x) {
  const text = String(x?.text ?? x?.task ?? x?.name ?? "").trim();
  const done = !!x?.done;
  return {
    id: String(x?.id || uuidv4()),
    text: text || "(No title)",
    done,
    createdAt: x?.createdAt || new Date().toISOString(),
  };
}


function isSupervisorOrAdminFromReq(req) {
  const role = String(req?.qrEditor?.role || req?.session?.user?.role || "").toLowerCase();
  return role === "supervisor" || role === "admin";
}


function summarizeTodo(tasks) {
  const done = tasks.filter((t) => t.done).length;
  const total = tasks.length;
  return { total, done, pending: total - done };
}

async function readTodoFromDetailsFallback(lineId, machineId) {
  // fallback for legacy: scan Details for a file whose name matches TODO regex
  const TODO_FILE_NAME_RE = /(todo|to-do|check\s*list|checklist|pending|todolist|task)/i;
  const detailsAbs = safeJoin(LINE_MACHINE_ROOT, `${lineId}/Machines/${machineId}/Details`);
  if (!fs.existsSync(detailsAbs)) return null;
  const detailIds = await listDirs(detailsAbs);

  const exts = new Set([".xlsx", ".csv", ".json"]);
  let firstAny = null;

  for (const detailId of detailIds) {
    const dAbs = safeJoin(detailsAbs, detailId);
    const files = (await listFiles(dAbs)).filter((f) => f !== "detail.json");
    for (const f of files) {
      const ext = path.extname(f).toLowerCase();
      if (!exts.has(ext)) continue;
      const abs = safeJoin(dAbs, f);
      const relPath = `${lineId}/Machines/${machineId}/Details/${detailId}/${f}`.replace(/\\/g, "/");
      if (!firstAny) firstAny = { abs, relPath, name: f, ext, detailId };
      if (TODO_FILE_NAME_RE.test(f)) {
        return { abs, relPath, name: f, ext, detailId };
      }
    }
  }
  return firstAny;
}

function parseTodoRowsToTasks(rows) {
  // rows: array of objects
  const tasks = [];
  for (const r of rows || []) {
    const keys = Object.keys(r || {});
    const taskKey =
      keys.find((k) => /(task|công\s*việc|noi\s*dung|nội\s*dung|item|hạng\s*mục)/i.test(k)) ||
      keys[0];
    const statusKey =
      keys.find((k) => /(status|done|complete|hoàn\s*thành|tình\s*trạng|kết\s*quả)/i.test(k)) ||
      keys[1];

    const text = String((r && r[taskKey]) ?? "").trim();
    const rawStatus = String((r && r[statusKey]) ?? "").trim();
    const s = rawStatus.toLowerCase();
    const done =
      [
        "done",
        "x",
        "ok",
        "yes",
        "y",
        "1",
        "true",
        "hoàn thành",
        "đã hoàn thành",
        "đã xong",
        "xong",
        "complete",
        "completed",
      ].includes(s) || /(done|complete|completed|hoàn\s*thành|đã\s*xong|xong)/i.test(rawStatus);

    if (!text) continue;
    tasks.push(normalizeTodoTask({ text, done }));
  }
  return tasks;
}

async function parseTodoFileToTasks(absPath, ext) {
  const e = String(ext || path.extname(absPath)).toLowerCase();
  if (e === ".json") {
    const j = await readJsonIfExists(absPath);
    const arr = Array.isArray(j) ? j : Array.isArray(j?.tasks) ? j.tasks : [];
    return (arr || []).map((x) => normalizeTodoTask(x));
  }
  if (e === ".csv") {
    const txt = await fsp.readFile(absPath, "utf8");
    const lines = String(txt || "")
      .replace(/\r/g, "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return [];
    const rows = [];
    const headerLike = /(task|status|công\s*việc|tình\s*trạng)/i;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const cols = [];
      let cur = "",
        inQ = false;
      for (let k = 0; k < line.length; k++) {
        const ch = line[k];
        if (ch === '"') {
          inQ = !inQ;
          continue;
        }
        if (ch === "," && !inQ) {
          cols.push(cur.trim());
          cur = "";
          continue;
        }
        cur += ch;
      }
      cols.push(cur.trim());
      // skip header
      if (i === 0 && cols.some((c) => headerLike.test(c))) continue;
      rows.push({ Task: cols[0], Status: cols[1] });
    }
    return parseTodoRowsToTasks(rows);
  }

  // xlsx
  const buf = await fsp.readFile(absPath);
  const wb = XLSX.read(buf, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  return parseTodoRowsToTasks(json);
}

async function readTodoJsonOrInit(lineId, machineId) {
  const r = await readTodoTasks(lineId, machineId, { createIfMissing: true });
  return {
    path: r.path || "repo",
    tasks: (r.tasks || []).map((x) => normalizeTodoTask(x)),
    exists: true,
    source: r.source || { type: "repo" },
  };
}

async function readTodoJsonOnly(lineId, machineId) {
  const r = await readTodoTasks(lineId, machineId, { createIfMissing: false });
  return {
    path: r.path || "repo",
    tasks: (r.tasks || []).map((x) => normalizeTodoTask(x)),
    exists: !!r.exists,
    source: r.source || { type: "repo" },
  };
}

exports.getTodo = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;

    const r = await readTodoJsonOnly(lineId, machineId);
    const tasks = (r.tasks || []).map((x) => normalizeTodoTask(x));
    const sum = summarizeTodo(tasks);

    return res.json({
      ok: true,
      source: r.source || { type: r.exists ? "repo" : "none" },
      tasks,
      ...sum,
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};

exports.todoAdd = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const text = String(req.body?.text || "").trim();
    if (!text) return res.status(400).json({ ok: false, error: "Missing text" });

    const r = await readTodoJsonOrInit(lineId, machineId);
    const tasks = r.tasks.slice();
    const task = normalizeTodoTask({ text, done: false });
    tasks.push(task);
    await writeTodoTasks(lineId, machineId, tasks);
    res.json({ ok: true, task, ...summarizeTodo(tasks) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

exports.todoToggle = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    const id = String(req.body?.id || "").trim();
    const done = !!req.body?.done;
    if (!id) return res.status(400).json({ ok: false, error: "Missing id" });

    const r = await readTodoJsonOrInit(lineId, machineId);
    const tasks = r.tasks.map((t) => (t.id === id ? { ...t, done } : t));
    await writeTodoTasks(lineId, machineId, tasks);
    res.json({ ok: true, ...summarizeTodo(tasks) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

exports.todoImport = async (req, res) => {
  try {
    const { lineId, machineId } = req.params;
    if (!req.file) return res.status(400).json({ ok: false, error: "Missing file" });

    const ext = path.extname(req.file.originalname || "").toLowerCase();
    const supported = new Set([".xlsx", ".csv", ".json"]);
    if (!supported.has(ext)) {
      try {
        await fsp.unlink(req.file.path);
      } catch (_) { }
      return res.status(400).json({ ok: false, error: "Unsupported file. Use .xlsx/.csv/.json" });
    }

    const imported = await parseTodoFileToTasks(req.file.path, ext);
    try {
      await fsp.unlink(req.file.path);
    } catch (_) { }

    const r = await readTodoJsonOrInit(lineId, machineId);
    const tasks = r.tasks.slice();

    // merge by exact text (case-insensitive)
    const existing = new Set(tasks.map((t) => t.text.trim().toLowerCase()));
    let added = 0;
    for (const t of imported) {
      const key = t.text.trim().toLowerCase();
      if (!key) continue;
      if (existing.has(key)) continue;
      existing.add(key);
      tasks.push(t);
      added++;
    }

    await writeTodoTasks(lineId, machineId, tasks);
    res.json({ ok: true, added, ...summarizeTodo(tasks) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};


// POST /lines/:lineId/machines/:machineId/todo/delete
// body: { id: string }
exports.todoDelete = async (req, res) => {
  try {
    if (!isSupervisorOrAdminFromReq(req)) {
      return res.status(403).json({ ok: false, error: "Không đủ quyền (chỉ giám sát/admin)" });
    }

    const { lineId, machineId } = req.params;
    const id = String(req.body?.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, error: "Thiếu id công việc" });

    const r = await readTodoJsonOrInit(lineId, machineId);
    const before = r.tasks.length;
    const tasks = r.tasks.filter((t) => String(t.id) !== id);

    if (tasks.length === before) {
      return res.status(404).json({ ok: false, error: "Không tìm thấy công việc" });
    }

    await writeTodoTasks(lineId, machineId, tasks);
    return res.json({ ok: true, ...summarizeTodo(tasks), tasks });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};


// GET /download?path=relative/from/Line_Machine
exports.download = async (req, res) => {
  try {
    const rel = String(req.query.path || "");
    const abs = safeJoin(LINE_MACHINE_ROOT, rel);
    if (!fs.existsSync(abs)) return res.status(404).json({ ok: false, error: "File not found" });

    const filename = path.basename(abs);
    const encoded = encodeURIComponent(filename);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename.replace(/"/g, "")}"; filename*=UTF-8''${encoded}`
    );
    res.sendFile(abs);
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
};

// GET /qr?code=...
exports.lookupQr = async (req, res) => {
  try {
    const code = String(req.query.code || "").trim();
    if (!code) return res.status(400).json({ ok: false, error: "Missing code" });

    const map = await buildQrIndex();
    const hit = map.get(code);
    if (!hit) return res.status(404).json({ ok: false, error: "Not found" });

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, ...hit });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

// GET /preview?path=relative/from/Line_Machine
exports.preview = async (req, res) => {
  try {
    const rel = String(req.query.path || "");
    const abs = safeJoin(LINE_MACHINE_ROOT, rel);
    if (!fs.existsSync(abs)) return res.status(404).json({ ok: false, error: "File not found" });

    const ext = path.extname(abs).toLowerCase();

    // Direct for images
    if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
      return res.sendFile(abs);
    }

    // ✅ Direct for pdf (inline) - KEEP
    if (ext === ".pdf") {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "inline");
      return res.sendFile(abs);
    }

    // ✅ XLSX -> HTML (multi-sheet + images)
    if (ext === ".xlsx") {
      const html = await renderXlsxToHtml(abs);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Disposition", "inline");
      return res.send(html);
    }

    // ✅ DOCX -> HTML (render in browser via docx-preview)
    if (ext === ".docx") {
      // relative URL so it works no matter router mount path
      const downloadUrl = `download?path=${encodeURIComponent(rel)}`;
      const html = renderDocxShell(downloadUrl, path.basename(abs));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Disposition", "inline");
      return res.send(html);
    }

    // Legacy Office formats cannot be reliably rendered without external converter
    if (ext === ".xls" || ext === ".doc" || ext === ".ppt" || ext === ".pptx") {
      return res.status(415).json({
        ok: false,
        error: "Không hỗ trợ preview định dạng này khi không dùng LibreOffice. Hãy đổi sang .xlsx/.docx.",
      });
    }

    return res.status(415).json({ ok: false, error: "Preview not supported for this file type" });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
};

// ================================
// ✅ XLSX inline edit (MainScreen)
// ================================
exports.updateExcelCells = async (req, res) => {
  try {
    const rel = String(req.body?.path || "");
    const abs = safeJoin(LINE_MACHINE_ROOT, rel);

    if (!rel) return res.status(400).json({ ok: false, error: "Missing path" });
    if (path.extname(abs).toLowerCase() !== ".xlsx") {
      return res.status(415).json({ ok: false, error: "Chỉ hỗ trợ chỉnh sửa file .xlsx" });
    }
    if (!fs.existsSync(abs)) return res.status(404).json({ ok: false, error: "File not found" });

    const sheetNameReq = String(req.body?.sheet || "").trim();
    const changes = Array.isArray(req.body?.changes) ? req.body.changes : [];
    if (!changes.length) return res.json({ ok: true, saved: 0 });
    if (changes.length > 5000) return res.status(400).json({ ok: false, error: "Too many changes" });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(abs);

    const ws = sheetNameReq
      ? wb.getWorksheet(sheetNameReq) || wb.worksheets[0]
      : wb.worksheets[0];
    if (!ws) return res.status(400).json({ ok: false, error: "Worksheet not found" });

    let applied = 0;
    for (const ch of changes) {
      const r = Number(ch?.r);
      const c = Number(ch?.c);
      if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
      if (r < 1 || c < 1 || r > 5000 || c > 200) continue; // safety bounds

      let v = ch?.value;
      // Normalize empty -> null (clear cell)
      if (v === "" || v === undefined) v = null;

      // Keep as string unless it's a clean number
      if (typeof v === "string") {
        const s = v.trim();
        if (s === "") v = null;
        else if (/^-?\d+(\.\d+)?$/.test(s) && !/^0\d+/.test(s)) v = Number(s);
        else v = v; // keep string
      }

      ws.getCell(r, c).value = v;
      applied++;
    }

    // write temp then replace (reduce corruption risk)
    const tmp = abs + ".__tmp__";
    await wb.xlsx.writeFile(tmp);
    await moveFileSafe(tmp, abs);

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ok: true, saved: applied });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
};
