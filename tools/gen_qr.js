/**
 * tools/gen_qr.js
 *
 * Auto-generate QR PNGs for all machines in:
 *   data/Line_Machine/<Line>/Machines/<Machine>/machine.json
 *
 * QR content:
 *   <BASE_URL>?code=<CODE>
 *
 * CODE:
 *   <costCenter>__<rawCode>   neu co costCenter
 *   rawCode                   neu khong co costCenter
 *
 * rawCode:
 *   machine.json.qr           neu co
 *   <LineId>__<MachineId>     neu khong co
 *
 * Outputs:
 *   public/QR/codes/<costCenter>__<Line>__<Machine>.png
 *   public/QR/print.html
 *   public/QR/qr_list.csv
 *   public/QR/qr_labels_A4_5x5.pdf
 *
 * Usage:
 *   node tools/gen_qr.js --base "https://YOUR_DOMAIN/public/QR/qr.html" --out "public/QR/codes"
 */

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const QRCode = require("qrcode");
const PDFDocument = require("pdfkit");

/** -----------------------------
 *  Jimp compatibility wrapper
 * ----------------------------- */
const JimpPkg = require("jimp");
const JimpClass = JimpPkg?.Jimp || JimpPkg?.default || JimpPkg;

const jimpRead =
  (typeof JimpClass?.read === "function" && JimpClass.read.bind(JimpClass)) ||
  (typeof JimpPkg?.read === "function" && JimpPkg.read.bind(JimpPkg)) ||
  null;

const jimpLoadFont =
  (typeof JimpClass?.loadFont === "function" && JimpClass.loadFont.bind(JimpClass)) ||
  (typeof JimpPkg?.loadFont === "function" && JimpPkg.loadFont.bind(JimpPkg)) ||
  null;

const FONT_SANS_32_BLACK =
  JimpClass?.FONT_SANS_32_BLACK || JimpPkg?.FONT_SANS_32_BLACK || null;

const H_ALIGN_CENTER =
  JimpClass?.HORIZONTAL_ALIGN_CENTER || JimpPkg?.HORIZONTAL_ALIGN_CENTER || 2;

const V_ALIGN_TOP =
  JimpClass?.VERTICAL_ALIGN_TOP || JimpPkg?.VERTICAL_ALIGN_TOP || 0;

function assertRuntimeReady() {
  if (!JimpClass) {
    console.error("FATAL: Cannot import jimp.");
    console.error("=> Hay chay: npm.cmd install jimp");
    process.exit(1);
  }
  if (!jimpRead) {
    console.error("FATAL: Jimp read() not found (API mismatch).");
    console.error("=> Thu 1 trong 2 cach:");
    console.error("   1) npm.cmd install jimp@0.22.12");
    console.error("   2) npm.cmd install jimp@1");
    process.exit(1);
  }
  if (!jimpLoadFont || !FONT_SANS_32_BLACK) {
    console.error("FATAL: Jimp loadFont()/FONT_SANS_32_BLACK not found.");
    console.error("=> Thu: npm.cmd install jimp@0.22.12");
    process.exit(1);
  }
  if (!PDFDocument) {
    console.error("FATAL: Cannot import pdfkit.");
    console.error("=> Hay chay: npm.cmd install pdfkit");
    process.exit(1);
  }
}

/** Project paths */
const ROOT = path.join(__dirname, "..");
const LINE_MACHINE_ROOT = path.join(ROOT, "data", "Line_Machine");

function arg(name) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return "";
}

function must(v, msg) {
  if (!v) {
    console.error("ERROR:", msg);
    process.exit(1);
  }
  return v;
}

async function ensureDir(dirAbs) {
  await fsp.mkdir(dirAbs, { recursive: true });
}

async function readJsonIfExists(p) {
  try {
    const s = await fsp.readFile(p, "utf-8");
    return JSON.parse(s);
  } catch (_) {
    return null;
  }
}

async function listDirs(dirAbs) {
  const ents = await fsp.readdir(dirAbs, { withFileTypes: true });
  return ents.filter((e) => e.isDirectory()).map((e) => e.name);
}

function safeName(s) {
  return String(s || "").replace(/[^\w\-]+/g, "_");
}

function escHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function csvEsc(s) {
  const v = String(s ?? "");
  if (/[",\n]/.test(v)) return `"${v.replaceAll('"', '""')}"`;
  return v;
}

/**
 * Generate QR PNG and add a label under it.
 */
async function writeQrPngWithLabel({
  url,
  outPathAbs,
  label,
  width = 768,
  margin = 1,
  errorCorrectionLevel = "M",
}) {
  const qrBuf = await QRCode.toBuffer(url, {
    type: "png",
    margin,
    width,
    errorCorrectionLevel,
  });

  const qrImg = await jimpRead(qrBuf);

  const labelHeight = 120;
  const paddingTop = 0;
  const paddingBottom = 10;
  const bg = 0xffffffff;

  const outW = qrImg.bitmap.width;
  const outH = qrImg.bitmap.height + labelHeight + paddingBottom + paddingTop;

  const canvas = new JimpClass(outW, outH, bg);
  canvas.composite(qrImg, 0, paddingTop);
  const FONT_SANS_64_BLACK =
    JimpClass?.FONT_SANS_64_BLACK || JimpPkg?.FONT_SANS_64_BLACK || null;
  const font = await jimpLoadFont(FONT_SANS_64_BLACK || FONT_SANS_32_BLACK);
  const text = String(label || "").trim();
  const textY = paddingTop + qrImg.bitmap.height + 12;

  canvas.print(
    font,
    0,
    textY,
    {
      text,
      alignmentX: H_ALIGN_CENTER,
      alignmentY: V_ALIGN_TOP,
    },
    outW,
    labelHeight
  );

  await ensureDir(path.dirname(outPathAbs));
  await canvas.writeAsync(outPathAbs);
}

/**
 * PDF A4 landscape, margin = 0
 * Layout: 5 x 5 / page
 * Moi o tu dong fit full trang de anh to nhat co the.
 */
async function writeQrPdfA4(items, pdfAbs) {
  const PAGE_W = 595.28; // A4 portrait width in pt
  const PAGE_H = 841.89; // A4 portrait height in pt  

  const COLS = 5;
  const ROWS = 6;
  const PER_PAGE = COLS * ROWS;

  const OUTER_MARGIN = 0; // user yeu cau khong can le
  const GRID_W = PAGE_W - OUTER_MARGIN * 2;
  const GRID_H = PAGE_H - OUTER_MARGIN * 2;

  const CARD_W = GRID_W / COLS;
  const CARD_H = GRID_H / ROWS;

  // padding nho ben trong o de anh khong cham sat khung
  const INNER_PAD_X = 1;
  const INNER_PAD_Y = 1;

  await ensureDir(path.dirname(pdfAbs));

  const doc = new PDFDocument({
    size: "A4",
    layout: "portrait",
    margin: 0,
    autoFirstPage: true,
    bufferPages: false,
    compress: false,
  });

  const stream = fs.createWriteStream(pdfAbs);
  doc.pipe(stream);

  function drawCard(item, x, y) {
    doc
      .save()
      .lineWidth(0.8)
      .rect(x, y, CARD_W, CARD_H)
      .stroke("#000000")
      .restore();

    if (item.pngAbs && fs.existsSync(item.pngAbs)) {
      doc.image(item.pngAbs, x + INNER_PAD_X, y + INNER_PAD_Y, {
        fit: [CARD_W - INNER_PAD_X * 2, CARD_H - INNER_PAD_Y * 2],
        align: "center",
        valign: "center",
      });
    } else {
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor("black")
        .text(`${item.lineId} - ${item.machineId}`, x + 4, y + 4, {
          width: CARD_W - 8,
          height: CARD_H - 8,
          align: "center",
          valign: "center",
        });
    }
  }

  items.forEach((item, idx) => {
    if (idx > 0 && idx % PER_PAGE === 0) {
      doc.addPage({
        size: "A4",
        layout: "portrait",
        margin: 0,
      });
    }

    const indexInPage = idx % PER_PAGE;
    const col = indexInPage % COLS;
    const row = Math.floor(indexInPage / COLS);

    const x = OUTER_MARGIN + col * CARD_W;
    const y = OUTER_MARGIN + row * CARD_H;

    drawCard(item, x, y);
  });

  doc.end();

  await new Promise((resolve, reject) => {
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
}

async function main() {
  assertRuntimeReady();

  const base = must(
    arg("--base"),
    'Missing --base. Example: --base "https://emsth.qzz.io/public/QR/qr.html"'
  );
  const outDir = arg("--out") || "public/QR/codes";

  const outAbs = path.join(ROOT, outDir);
  const qrPublicDirAbs = path.join(ROOT, "public", "QR");
  const printHtmlAbs = path.join(qrPublicDirAbs, "print.html");
  const csvAbs = path.join(qrPublicDirAbs, "qr_list.csv");
  const pdfAbs = path.join(qrPublicDirAbs, "qr_labels_A4_5x5.pdf");

  if (!fs.existsSync(LINE_MACHINE_ROOT)) {
    console.error("ERROR: Not found:", LINE_MACHINE_ROOT);
    console.error("=> Can co du lieu: data/Line_Machine/<Line>/Machines/<Machine>/...");
    process.exit(1);
  }

  await ensureDir(outAbs);
  await ensureDir(qrPublicDirAbs);

  const items = [];

  const lines = await listDirs(LINE_MACHINE_ROOT);
  for (const lineId of lines) {
    const machinesAbs = path.join(LINE_MACHINE_ROOT, lineId, "Machines");
    if (!fs.existsSync(machinesAbs)) continue;

    const machines = await listDirs(machinesAbs);
    for (const machineId of machines) {
      const machineAbs = path.join(machinesAbs, machineId);
      const meta = await readJsonIfExists(path.join(machineAbs, "machine.json"));

      const rawCode =
        String(meta?.qr || "").trim() ||
        `${String(lineId).trim()}__${String(machineId).trim()}`;

      const costCenter = String(meta?.costCenter || "").trim();

      if (!costCenter) {
        console.warn("WARN:", lineId, machineId, "chua co costCenter trong machine.json");
      }

      const code = costCenter
        ? `${costCenter}__${rawCode}`
        : rawCode;

      const url = `${base}?code=${encodeURIComponent(code)}`;

      const fileName = `${safeName(costCenter || "NOCC")}__${safeName(lineId)}__${safeName(machineId)}.png`;
      const pngAbs = path.join(outAbs, fileName);

      const label = costCenter
        ? `${costCenter} | ${lineId} - ${machineId}`
        : `${lineId} - ${machineId}`;

      await writeQrPngWithLabel({
        url,
        outPathAbs: pngAbs,
        label,
        width: 1200,
        margin: 1,
        errorCorrectionLevel: "M",
      });

      items.push({
        lineId,
        machineId,
        costCenter,
        code,
        url,
        pngAbs,
        pngRel: path.posix.join("/", outDir.replace(/\\/g, "/"), fileName),
      });

      console.log(
        "OK:",
        lineId,
        machineId,
        "| costCenter =",
        costCenter || "(none)",
        "| code =",
        code,
        "=>",
        fileName
      );
    }
  }

  const csv =
    "lineId,machineId,costCenter,code,url,pngRel\n" +
    items
      .map((x) =>
        [
          csvEsc(x.lineId),
          csvEsc(x.machineId),
          csvEsc(x.costCenter),
          csvEsc(x.code),
          csvEsc(x.url),
          csvEsc(x.pngRel),
        ].join(",")
      )
      .join("\n");
  await fsp.writeFile(csvAbs, csv, "utf-8");

  const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Print QR</title>
<style>
  @page { size: A4; margin: 10mm; }
  body { font-family: Arial, sans-serif; margin: 0; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10mm; }
  .card { border: 1px solid #ddd; border-radius: 8px; padding: 6mm; text-align: center; }
  .qr { width: 45mm; height: 45mm; object-fit: contain; }
  .t1 { font-size: 12pt; font-weight: 700; margin-top: 4mm; }
  .t2 { font-size: 10pt; margin-top: 2mm; color: #333; }
  .t3 { font-size: 8.5pt; margin-top: 2mm; color: #666; word-break: break-all; }
</style>
</head>
<body>
  <div class="grid">
    ${items
      .map(
        (x) => `
      <div class="card">
        <img class="qr" src="${escHtml(x.pngRel)}" alt="QR"/>
        <div class="t1">${escHtml(x.lineId)} - ${escHtml(x.machineId)}</div>
        <div class="t2">Cost center: ${escHtml(x.costCenter || "")}</div>
        <div class="t2">CODE: ${escHtml(x.code)}</div>
        <div class="t3">${escHtml(x.url)}</div>
      </div>`
      )
      .join("\n")}
  </div>
</body>
</html>`;
  await fsp.writeFile(printHtmlAbs, html, "utf-8");

  await writeQrPdfA4(items, pdfAbs);

  console.log("\nDONE ✅");
  console.log("- PNG folder:", outAbs);
  console.log("- Print HTML :", printHtmlAbs);
  console.log("- CSV       :", csvAbs);
  console.log("- PDF       :", pdfAbs);
  console.log("- PDF layout:", "A4 portrait, 4 cot x 4 hang / trang, margin = 0, anh auto fit to nhat");
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});