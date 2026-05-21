// utils/excel.js
const XLSX = require("xlsx");
const path = require("path");
const fs = require("fs");

const dataDir = path.join(__dirname, "..", "data");

/**
 * Ensure directory exists for a file path.
 */
function ensureDirForFile(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * Write workbook atomically to avoid corrupt/0-byte files when concurrent writes happen.
 * Windows rename may fail if dest exists, so we unlink first.
 */
function writeWorkbookAtomic(wb, filePath) {
  ensureDirForFile(filePath);

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const bakLast = `${filePath}.bak-last`;

  fs.writeFileSync(tmp, buf);

  // dọn bak-last cũ (nếu có)
  try { if (fs.existsSync(bakLast)) fs.unlinkSync(bakLast); } catch { }

  // đưa file hiện tại sang bak-last (nếu tồn tại)
  if (fs.existsSync(filePath)) {
    try {
      fs.renameSync(filePath, bakLast);
    } catch (e) {
      // Nếu file đang bị lock/permission, đừng xóa file gốc.
      // Dừng tại đây để tránh mất dữ liệu.
      try { fs.unlinkSync(tmp); } catch { }
      throw e;
    }
  }

  // đưa tmp lên chính thức
  try {
    fs.renameSync(tmp, filePath);
    try { if (fs.existsSync(bakLast)) fs.unlinkSync(bakLast); } catch { }
  } catch (e) {
    // nếu fail, restore lại file cũ
    try {
      if (!fs.existsSync(filePath) && fs.existsSync(bakLast)) {
        fs.renameSync(bakLast, filePath);
      }
    } catch { }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { }
    throw e;
  }
}

/**
 * Create a minimal workbook (must contain at least 1 sheet).
 */
function createMinimalWorkbook(sheetDefaults = {}) {
  const wb = XLSX.utils.book_new();
  const entries = Object.entries(sheetDefaults || {});

  if (entries.length === 0) {
    const ws = XLSX.utils.aoa_to_sheet([[""]]);
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    return wb;
  }

  for (const [sheetName, rows] of entries) {
    const ws =
      Array.isArray(rows) && rows.length > 0
        ? XLSX.utils.json_to_sheet(rows)
        : XLSX.utils.aoa_to_sheet([[""]]); // keep !ref
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }
  return wb;
}

/**
 * Read workbook safely.
 * - If file missing/empty => create
 * - If corrupted => backup and recreate
 */
function readWorkbookSafe(filePath, sheetDefaults = {}) {
  ensureDirForFile(filePath);

  if (!fs.existsSync(filePath)) {
    const wb = createMinimalWorkbook(sheetDefaults);
    writeWorkbookAtomic(wb, filePath);
    return wb;
  }

  const st = fs.statSync(filePath);
  if (!st || st.size === 0) {
    const wb = createMinimalWorkbook(sheetDefaults);
    writeWorkbookAtomic(wb, filePath);
    return wb;
  }

  try {
    return XLSX.readFile(filePath, { cellDates: true });
  } catch (err) {
    // backup corrupted file for inspection
    try {
      const bak = `${filePath}.bak-${Date.now()}`;
      fs.copyFileSync(filePath, bak);
    } catch (_) {
      // ignore
    }
    const wb = createMinimalWorkbook(sheetDefaults);
    writeWorkbookAtomic(wb, filePath);
    return wb;
  }
}

/**
 * Ensure workbook exists and not empty.
 */
function ensureWorkbook(filePath, sheetDefaults = {}) {
  // Just calling readWorkbookSafe will ensure file exists and is readable.
  readWorkbookSafe(filePath, sheetDefaults);
}

/**
 * Read sheet as array of objects.
 */
function readSheet(filePath, sheetName) {
  const wb = readWorkbookSafe(filePath, {});
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json(ws, { defval: "" });
}

/**
 * Write sheet (replace if exists).
 */
function writeSheet(filePath, sheetName, data) {
  const wb = readWorkbookSafe(filePath, {});
  const ws = Array.isArray(data)
    ? XLSX.utils.json_to_sheet(data)
    : XLSX.utils.aoa_to_sheet([[""]]);

  // replace old sheet if exists
  if (wb.SheetNames.includes(sheetName)) {
    const idx = wb.SheetNames.indexOf(sheetName);
    if (idx >= 0) wb.SheetNames.splice(idx, 1);
    delete wb.Sheets[sheetName];
  }

  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  writeWorkbookAtomic(wb, filePath);
}

/**
 * Upsert a row by keyField (default: "id").
 * - If found => merge and overwrite
 * - If not found => append
 */
function upsertRow(filePath, sheetName, newRow, keyField = "id") {
  const rows = readSheet(filePath, sheetName);

  const key = String(newRow?.[keyField] ?? "").trim();
  if (!key) throw new Error(`upsertRow: missing keyField "${keyField}"`);

  let found = false;
  const out = rows.map((r) => {
    const rKey = String(r?.[keyField] ?? "").trim();
    if (rKey === key) {
      found = true;
      return { ...r, ...newRow };
    }
    return r;
  });

  if (!found) out.push(newRow);

  writeSheet(filePath, sheetName, out);
  return out;
}

module.exports = {
  dataDir,
  ensureWorkbook,
  readSheet,
  writeSheet,
  upsertRow,
};
