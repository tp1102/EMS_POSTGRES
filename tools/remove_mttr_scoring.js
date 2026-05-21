const path = require("path");
const fs = require("fs");
const XLSX = require("xlsx");

const EMS_DATA_XLSX = path.join(__dirname, "..", "data", "EMS_DATA.xlsx");

const SHEETS_TO_CLEAN = ["BẢNG ĐIỂM"];
const META_SHEET = "SCORING_AUTO_META";

function stripVN(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function norm(s) {
  return stripVN(s).trim().toLowerCase();
}

function shouldDropHeader(h) {
  const n = norm(h);
  return n === "mttr" || n === "mtttr" || n === "diem_1";
}

function toNumber(v) {
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(String(v).replace(",", ".").trim());
  return Number.isFinite(n) ? n : 0;
}

function findHeader(header, name) {
  const target = norm(name);
  return header.findIndex((h) => norm(h) === target);
}

function cleanSheet(wb, sheetName) {
  const ws = wb.Sheets[sheetName];
  if (!ws) {
    console.log(`[SKIP] Không có sheet ${sheetName}`);
    return;
  }

  const aoa = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: "",
    raw: false,
  });

  if (!aoa.length) {
    console.log(`[SKIP] Sheet ${sheetName} rỗng`);
    return;
  }

  const oldHeader = aoa[0].map((h) => String(h ?? "").trim());
  const keepIndexes = oldHeader
    .map((h, i) => ({ h, i }))
    .filter((x) => !shouldDropHeader(x.h))
    .map((x) => x.i);

  const removed = oldHeader.filter((h) => shouldDropHeader(h));

  const newAoa = aoa.map((row) => keepIndexes.map((i) => row[i] ?? ""));
  const newHeader = newAoa[0].map((h) => String(h ?? "").trim());

  const totalIdx = findHeader(newHeader, "Total");
  const scoreCols = ["Điểm", "Điểm_2", "Điểm_3", "Điểm_4", "Điểm_5", "Điểm_6"];
  const scoreIndexes = scoreCols
    .map((c) => findHeader(newHeader, c))
    .filter((i) => i >= 0);

  if (totalIdx >= 0) {
    for (let r = 1; r < newAoa.length; r++) {
      const sum = scoreIndexes.reduce((acc, idx) => acc + toNumber(newAoa[r][idx]), 0);
      newAoa[r][totalIdx] = Math.ceil(sum);
    }
  }

  wb.Sheets[sheetName] = XLSX.utils.aoa_to_sheet(newAoa);

  console.log(`[OK] ${sheetName}: removed columns = ${removed.length ? removed.join(", ") : "không có"}`);
}

function cleanMetaSheet(wb) {
  const ws = wb.Sheets[META_SHEET];
  if (!ws) return;

  const rows = XLSX.utils.sheet_to_json(ws, { defval: "" });
  const before = rows.length;

  const kept = rows.filter((r) => {
    const col = norm(r.column || r.Column || r.COLUMN || "");
    return col !== "mttr" && col !== "mtttr";
  });

  wb.Sheets[META_SHEET] = XLSX.utils.json_to_sheet(kept, {
    header: ["ID", "NAME", "week", "year", "column", "value", "source", "status", "note", "updatedAt"],
    skipHeader: false,
  });

  console.log(`[OK] ${META_SHEET}: removed meta rows = ${before - kept.length}`);
}

function main() {
  if (!fs.existsSync(EMS_DATA_XLSX)) {
    throw new Error(`Không tìm thấy file: ${EMS_DATA_XLSX}`);
  }

  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);

  const backup = EMS_DATA_XLSX.replace(/\.xlsx$/i, `.backup-remove-mttr-${stamp}.xlsx`);
  fs.copyFileSync(EMS_DATA_XLSX, backup);

  console.log(`[BACKUP] ${backup}`);

  const wb = XLSX.readFile(EMS_DATA_XLSX, { cellDates: true });

  SHEETS_TO_CLEAN.forEach((sheetName) => cleanSheet(wb, sheetName));
  cleanMetaSheet(wb);

  XLSX.writeFile(wb, EMS_DATA_XLSX, {
    bookType: "xlsx",
    cellDates: true,
  });

  console.log("[DONE] Đã xoá MTTR/MTTTR/Điểm_1 khỏi EMS_DATA.xlsx");
}

main();