
(function () {
  const DATA_URL = "/data/EMS_DATA.xlsx";
  const SHEET = "HISTORY";

const elMode = () => document.getElementById("vdMode");
const elTitle = () => document.getElementById("vdTitle");

const elYear = () => document.getElementById("vdYear");
const elWeek = () => document.getElementById("vdWeek");
const elMonth = () => document.getElementById("vdMonth");
const elQuarter = () => document.getElementById("vdQuarter");

const elCtlWeek = () => document.getElementById("vdCtlWeek");
const elCtlMonth = () => document.getElementById("vdCtlMonth");
const elCtlQuarter = () => document.getElementById("vdCtlQuarter");

const elTopHigh = () => document.getElementById("vdTopHigh");
const elTopSup = () => document.getElementById("vdTopSup");
const elTopLow = () => document.getElementById("vdTopLow");
const elExport = () => document.getElementById("vdExportPoster");

  function slugifyVN(str) {
    if (!str) return "";
    return String(str)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/[^a-zA-Z0-9]+/g, "")
      .toLowerCase();
  }

  function isSupervisor(rec) {
    const pos = (rec && (rec["Chức vụ"] || rec["Chuc vu"] || rec["Position"] || rec["Role"])) || "";
    const s = String(pos).toLowerCase();
    return s.includes("giám sát") || s.includes("giam sat") || s.includes("supervisor") || s === "gs";
  }

  function safeNum(x) {
    const n = parseFloat(String(x).replace(",", "."));
    return Number.isFinite(n) ? n : 0;
  }

  function uniqSorted(arr, num = true) {
    const u = Array.from(new Set(arr.filter(v => v !== null && v !== undefined && v !== "")));
    if (num) return u.map(v => parseInt(v)).filter(Number.isFinite).sort((a, b) => a - b);
    return u.sort();
  }

  function fillSelect(selectEl, items, fallbackLabel) {
    if (!selectEl) return;
    selectEl.innerHTML = "";
    if (!items.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = fallbackLabel || "N/A";
      selectEl.appendChild(opt);
      return;
    }
    items.forEach(v => {
      const opt = document.createElement("option");
      opt.value = String(v);
      opt.textContent = String(v);
      selectEl.appendChild(opt);
    });
  }

  function pickLatest(years, weeks, raw) {
    // Prefer max year, and within that year max week
    const y = years.length ? years[years.length - 1] : null;
    if (!y) return { year: years[0] || "", week: weeks[0] || "" };
    const weeksInYear = uniqSorted(raw.filter(r => parseInt(r["Năm"]) === y).map(r => r["Tuần"]));
    const w = weeksInYear.length ? weeksInYear[weeksInYear.length - 1] : (weeks.length ? weeks[weeks.length - 1] : null);
    return { year: y, week: w };
  }

  function avatarCandidates(name) {
    const base = "/public/avatars/";
    const slug = slugifyVN(name) || "default";
    const exts = ["png", "jpg", "jpeg", "webp"];
    const list = exts.map(ext => `${base}${slug}.${ext}`);
    // fallbacks
    list.push(`${base}default.jpg`);
    list.push(`${base}default.png`);
    return list;
  }

  // For backward compatibility: first candidate (usually .png)
  function getAvatarUrl(name) {
    return avatarCandidates(name)[0];
  }

  // Global fallback handler for <img> in the web UI
  window.__vdFallbackAvatar = function (imgEl) {
    try {
      const fb = (imgEl && imgEl.dataset && imgEl.dataset.fallback) ? imgEl.dataset.fallback : "";
      const list = fb.split("|").filter(Boolean);
      const tried = parseInt((imgEl.dataset && imgEl.dataset.tried) || "0", 10) || 0;
      if (tried < list.length) {
        imgEl.dataset.tried = String(tried + 1);
        imgEl.src = list[tried];
        return;
      }
    } catch (e) { }
    if (imgEl) {
      imgEl.onerror = null;
      imgEl.src = "/public/avatars/default.jpg";
    }
  }

  function cardHTML(rec) {
    if (!rec) {
      return `<div class="vd-card">
        <div class="vd-avatarFrame">
          <img class="vd-avatar" src="/public/avatars/default.jpg" alt="avatar"/>
        </div>
        <div class="vd-meta">
          <div class="vd-name">Không có dữ liệu</div>
          <div class="vd-role">—</div>
          <div class="vd-totalPill">
            <span class="vd-totalLabel">Total</span>
            <span class="vd-totalValue">0</span>
          </div>
        </div>
      </div>`;
    }

    const name = rec["Name"] || rec["Họ tên"] || rec["Ho ten"] || rec["Ten"] || "N/A";
    const pos = rec["Chức vụ"] || rec["Chuc vu"] || rec["Position"] || rec["Role"] || "";
    const total = safeNum(rec["Total"]);

    const candidates = avatarCandidates(name);
    const src = candidates[0];
    const fallback = candidates.slice(1).join("|");
    const img = `<img class="vd-avatar" src="${src}" alt="avatar" data-fallback="${fallback}" data-tried="0" onerror="window.__vdFallbackAvatar && window.__vdFallbackAvatar(this)"/>`;

    return `<div class="vd-card">
      <div class="vd-avatarFrame">
        ${img}
      </div>
      <div class="vd-meta">
        <div class="vd-name">${escapeHTML(name)}</div>
        <div class="vd-role">${escapeHTML(pos)}</div>
        <div class="vd-totalPill">
          <span class="vd-totalLabel">Total</span>
          <span class="vd-totalValue">${formatScore(total)}</span>
        </div>
      </div>
    </div>`;
  }

  function escapeHTML(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  function formatScore(n) {
    // Keep 1 decimal if needed
    const v = Number(n);
    if (!Number.isFinite(v)) return "0";
    const isInt = Math.abs(v - Math.round(v)) < 1e-9;
    return isInt ? String(Math.round(v)) : v.toFixed(1);
  }

  function renderSection(el, recs) {
    if (!el) return;
    el.innerHTML = "";
    if (!recs || !recs.length) {
      el.innerHTML = cardHTML(null);
      return;
    }
    recs.forEach((rec) => {
      el.insertAdjacentHTML("beforeend", cardHTML(rec));
    });
  }

  function getScore(rec, key) {
    // Case-insensitive lookup cho điểm thành phần (đỡ lệ thuộc viết hoa/thường)
    // Hỗ trợ alias: key có thể là string hoặc mảng string (["FPFS","Điểm_5",...])
    if (!rec) return 0;

    const keys = Array.isArray(key) ? key : [key];

    for (const kk of keys) {
      if (kk === undefined || kk === null || kk === "") continue;

      if (rec[kk] !== undefined && rec[kk] !== null && rec[kk] !== "") {
        return safeNum(rec[kk]);
      }

      const target = String(kk || "").trim().toUpperCase();
      for (const k in rec) {
        if (!Object.prototype.hasOwnProperty.call(rec, k)) continue;
        if (String(k || "").trim().toUpperCase() === target) return safeNum(rec[k]);
      }
    }
    return 0;
  }

  function _stableNameCompare(a, b) {
    const nameA = String((a && (a["Name"] || a["Họ tên"] || a["Ho ten"] || a["Ten"])) || "");
    const nameB = String((b && (b["Name"] || b["Họ tên"] || b["Ho ten"] || b["Ten"])) || "");
    return nameA.localeCompare(nameB, "vi", { sensitivity: "base" });
  }

  function compareDescByKeys(a, b, keys) {
    // Sort giảm dần theo keys; nếu vẫn bằng nhau thì sort theo tên để ổn định kết quả
    const eps = 1e-9;
    for (const k of (Array.isArray(keys) ? keys : [])) {
      const diff = getScore(b, k) - getScore(a, k);
      if (Math.abs(diff) > eps) return diff;
    }
    return _stableNameCompare(a, b);
  }

  function compareAscByKeys(a, b, keys) {
    // Sort tăng dần theo keys; nếu vẫn bằng nhau thì sort theo tên để ổn định kết quả
    const eps = 1e-9;
    for (const k of (Array.isArray(keys) ? keys : [])) {
      const diff = getScore(a, k) - getScore(b, k);
      if (Math.abs(diff) > eps) return diff;
    }
    return _stableNameCompare(a, b);
  }

// ----- Ranking helpers (tie-break + period aggregation) -----
// Priority when scores are equal: Total -> FPFS -> KAIZEN -> TAG -> RCFA
const SCORE_ALIASES = {
  total: ["Total"],
  fpfs: ["FPFS", "Điểm_5", "Diem_5", "Điểm 5", "Diem 5"],
  kaizen: ["KAIZEN", "Điểm_3", "Diem_3", "Điểm 3", "Diem 3"],
  tag: ["TAG", "Điểm_2", "Diem_2", "Điểm 2", "Diem 2"],
  rcfa: ["RCFA", "Điểm_4", "Diem_4", "Điểm 4", "Diem 4"]
};

function getScore(rec, keyOrKeys) {
  // Case-insensitive lookup + alias list
  if (!rec) return 0;
  const keys = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
  for (const kk of keys) {
    if (kk === undefined || kk === null || kk === "") continue;

    if (rec[kk] !== undefined && rec[kk] !== null && rec[kk] !== "") {
      return safeNum(rec[kk]);
    }

    const target = String(kk || "").trim().toUpperCase();
    for (const k in rec) {
      if (!Object.prototype.hasOwnProperty.call(rec, k)) continue;
      if (String(k || "").trim().toUpperCase() === target) return safeNum(rec[k]);
    }
  }
  return 0;
}

function _stableNameCompare(a, b) {
  const nameA = String((a && (a["Name"] || a["Họ tên"] || a["Ho ten"] || a["Ten"])) || "");
  const nameB = String((b && (b["Name"] || b["Họ tên"] || b["Ho ten"] || b["Ten"])) || "");
  return nameA.localeCompare(nameB, "vi", { sensitivity: "base" });
}

function compareDescByKeys(a, b, keys) {
  // Descending by keys; stable fallback by name
  const eps = 1e-9;
  for (const k of (Array.isArray(keys) ? keys : [])) {
    const diff = getScore(b, k) - getScore(a, k);
    if (Math.abs(diff) > eps) return diff;
  }
  return _stableNameCompare(a, b);
}

function compareAscByKeys(a, b, keys) {
  // Ascending by keys; stable fallback by name
  const eps = 1e-9;
  for (const k of (Array.isArray(keys) ? keys : [])) {
    const diff = getScore(a, k) - getScore(b, k);
    if (Math.abs(diff) > eps) return diff;
  }
  return _stableNameCompare(a, b);
}

const TIE_KEYS = [
  SCORE_ALIASES.total,
  SCORE_ALIASES.fpfs,
  SCORE_ALIASES.kaizen,
  SCORE_ALIASES.tag,
  SCORE_ALIASES.rcfa
];

function isoWeekStartUTC(year, week) {
  // ISO week -> Monday (UTC)
  const y = parseInt(year, 10);
  const w = parseInt(week, 10);
  if (!Number.isFinite(y) || !Number.isFinite(w)) return null;

  const simple = new Date(Date.UTC(y, 0, 1 + (w - 1) * 7));
  const dow = simple.getUTCDay(); // 0=Sun..6=Sat
  const isoDow = dow === 0 ? 7 : dow; // 1..7
  simple.setUTCDate(simple.getUTCDate() - isoDow + 1); // Monday
  return simple;
}

function weekToMonth(year, week) {
  const d = isoWeekStartUTC(year, week);
  if (!d) return null;
  return d.getUTCMonth() + 1; // 1..12
}

function weekToQuarter(year, week) {
  const m = weekToMonth(year, week);
  if (!m) return null;
  return Math.floor((m - 1) / 3) + 1; // 1..4
}

function getPersonKey(rec) {
  // Prefer employee id if present, else fallback to name
  const id = (rec && (rec["Mã NV"] || rec["Ma NV"] || rec["MSNV"] || rec["ID"] || rec["EmpID"] || rec["EmployeeID"])) || "";
  const name = (rec && (rec["Name"] || rec["Họ tên"] || rec["Ho ten"] || rec["Ten"])) || "";
  return String(id || name || "").trim();
}

function avgFromRecords(recs, keyOrKeys) {
  let sum = 0;
  let cnt = 0;
  for (const r of recs || []) {
    const v = getScore(r, keyOrKeys);
    if (Number.isFinite(v)) { sum += v; cnt += 1; }
  }
  return cnt ? (sum / cnt) : 0;
}

function computeWinnersByWeek(raw, year, week) {
  const y = parseInt(year);
  const w = parseInt(week);
  const data = raw.filter(r => parseInt(r["Năm"]) === y && parseInt(r["Tuần"]) === w);

  const employees = data.filter(r => !isSupervisor(r));
  const sups = data.filter(r => isSupervisor(r));

  const baseEmp = (employees.length ? employees : data);

  const topHigh = baseEmp.slice().sort((a, b) => compareDescByKeys(a, b, TIE_KEYS)).slice(0, 2);
  const topLow  = baseEmp.slice().sort((a, b) => compareAscByKeys(a, b, TIE_KEYS)).slice(0, 2);
  const topSup  = sups.slice().sort((a, b) => compareDescByKeys(a, b, TIE_KEYS)).slice(0, 1);

  return { topHigh, topSup, topLow };
}

function computeWinnersByPeriod(raw, year, mode, periodValue) {
  const y = parseInt(year, 10);
  if (!Number.isFinite(y)) return { topHigh: [], topSup: [], topLow: [] };

  const weeksAll = uniqSorted(raw.filter(r => parseInt(r["Năm"]) === y).map(r => r["Tuần"]));
  const weeks = weeksAll.filter(w => {
    if (mode === "month") return weekToMonth(y, w) === parseInt(periodValue, 10);
    if (mode === "quarter") return weekToQuarter(y, w) === parseInt(periodValue, 10);
    if (mode === "year") return true;
    return false;
  });

  const weeksSet = new Set(weeks.map(w => String(parseInt(w, 10))));
  const periodData = raw.filter(r => parseInt(r["Năm"]) === y && weeksSet.has(String(parseInt(r["Tuần"], 10))));

  // Group all records in the period by person
  const group = new Map(); // key -> { baseRec, records, isSup, counts:{high,low,sup} }
  for (const r of periodData) {
    const k = getPersonKey(r);
    if (!k) continue;
    if (!group.has(k)) {
      group.set(k, { baseRec: r, records: [], isSup: isSupervisor(r), counts: { high: 0, low: 0, sup: 0 } });
    }
    const g = group.get(k);
    g.records.push(r);
    // If later rows have role filled, keep them
    if (!g.baseRec) g.baseRec = r;
  }

  // Count weekly honors (lower level = weekly)
  for (const w of weeks) {
    const weekly = computeWinnersByWeek(raw, y, w);

    for (const rec of weekly.topHigh) {
      const k = getPersonKey(rec);
      if (group.has(k)) group.get(k).counts.high += 1;
    }
    for (const rec of weekly.topLow) {
      const k = getPersonKey(rec);
      if (group.has(k)) group.get(k).counts.low += 1;
    }
    for (const rec of weekly.topSup) {
      const k = getPersonKey(rec);
      if (group.has(k)) group.get(k).counts.sup += 1;
    }
  }

  function makeAggRec(g, countField) {
    const base = Object.assign({}, g.baseRec || {});
    // store averages into columns so existing card + tie-break can reuse
    const avgTotal = avgFromRecords(g.records, SCORE_ALIASES.total);
    const avgFpfs = avgFromRecords(g.records, SCORE_ALIASES.fpfs);
    const avgKaizen = avgFromRecords(g.records, SCORE_ALIASES.kaizen);
    const avgTag = avgFromRecords(g.records, SCORE_ALIASES.tag);
    const avgRcfa = avgFromRecords(g.records, SCORE_ALIASES.rcfa);

    base["Total"] = avgTotal;
    base["FPFS"] = avgFpfs;
    base["KAIZEN"] = avgKaizen;
    base["TAG"] = avgTag;
    base["RCFA"] = avgRcfa;

    // also mirror to the common "Điểm_x" names if they exist in source
    base["Điểm_5"] = avgFpfs;
    base["Điểm_3"] = avgKaizen;
    base["Điểm_2"] = avgTag;
    base["Điểm_4"] = avgRcfa;

    base.__count = g.counts[countField] || 0;
    return base;
  }

  const empAggHigh = [];
  const empAggLow = [];
  const supAgg = [];

  for (const g of group.values()) {
    if (g.isSup) {
      if (g.counts.sup > 0) supAgg.push(makeAggRec(g, "sup"));
    } else {
      if (g.counts.high > 0) empAggHigh.push(makeAggRec(g, "high"));
      if (g.counts.low > 0) empAggLow.push(makeAggRec(g, "low"));
    }
  }

  const cmpCountDescThenScoresDesc = (a, b) => {
    const dc = (b.__count || 0) - (a.__count || 0);
    if (dc !== 0) return dc;
    return compareDescByKeys(a, b, TIE_KEYS);
  };

  const cmpCountDescThenScoresAsc = (a, b) => {
    const dc = (b.__count || 0) - (a.__count || 0);
    if (dc !== 0) return dc;
    return compareAscByKeys(a, b, TIE_KEYS);
  };

  const topHigh = empAggHigh.slice().sort(cmpCountDescThenScoresDesc).slice(0, 2);
  const topLow = empAggLow.slice().sort(cmpCountDescThenScoresAsc).slice(0, 2);
  const topSup = supAgg.slice().sort(cmpCountDescThenScoresDesc).slice(0, 1);

  return { topHigh, topSup, topLow };
}

function computeWinners(raw, year, week, mode, month, quarter) {
  const m = (mode || "week");
  if (m === "month") return computeWinnersByPeriod(raw, year, "month", month);
  if (m === "quarter") return computeWinnersByPeriod(raw, year, "quarter", quarter);
  if (m === "year") return computeWinnersByPeriod(raw, year, "year", null);
  return computeWinnersByWeek(raw, year, week);
}



  // ---------------- Poster export (match UI look) ----------------

  function posterMeta(mode, year, week, month, quarter) {
    const m = String(mode || "week");
    const y = year || "NA";
    const w = week || "NA";
    const mo = month || "NA";
    const q = quarter || "NA";

    const title =
      (m === "month") ? "VINH DANH THÁNG" :
      (m === "quarter") ? "VINH DANH QUÝ" :
      (m === "year") ? "VINH DANH NĂM" :
      "VINH DANH TUẦN";

    const tagText =
      (m === "month") ? `NĂM ${y} • THÁNG ${mo}` :
      (m === "quarter") ? `NĂM ${y} • QUÝ ${q}` :
      (m === "year") ? `NĂM ${y}` :
      `NĂM ${y} • TUẦN ${w}`;

    const hintText =
      (m === "week")
        ? "Tính theo Total"
        : "Tính theo số lần vinh danh (tie-break: điểm TB)";

    const filename =
      (m === "month") ? `Poster_VinhDanhThang_${y}_Thang${mo}.png` :
      (m === "quarter") ? `Poster_VinhDanhQuy_${y}_Quy${q}.png` :
      (m === "year") ? `Poster_VinhDanhNam_${y}.png` :
      `Poster_VinhDanhTuan_${y}_Tuan${w}.png`;

    return { title, tagText, hintText, filename };
  }


  function getName(rec) {
    return (rec && (rec["Name"] || rec["Họ tên"] || rec["Ho ten"] || rec["Ten"])) || "N/A";
  }
  function getPos(rec) {
    return (rec && (rec["Chức vụ"] || rec["Chuc vu"] || rec["Position"] || rec["Role"])) || "";
  }
  function getTotal(rec) {
    return formatScore(safeNum(rec && rec["Total"]));
  }

  // avatarCandidates() is defined above and reused for poster export

  function loadImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  async function loadFirstImage(urls) {
    for (const u of urls) {
      const img = await loadImage(u);
      if (img) return img;
    }
    return null;
  }

  function clipRoundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
    ctx.clip();
  }

  function clipCircle(ctx, cx, cy, r) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
  }

  // Helper: rounded rectangle path + optional fill/stroke
  function roundRect(ctx, x, y, w, h, r, fillColor, fillAlpha, strokeColor, strokeAlpha, lineWidth) {
    const rr = Math.min(r || 0, w / 2, h / 2);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();

    if (fillColor !== undefined && fillColor !== null) {
      ctx.globalAlpha = (fillAlpha === undefined || fillAlpha === null) ? 1 : fillAlpha;
      ctx.fillStyle = fillColor;
      ctx.fill();
    }
    if (strokeColor) {
      const a = (strokeAlpha === undefined || strokeAlpha === null) ? 1 : strokeAlpha;
      if (a > 0) {
        ctx.globalAlpha = a;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = (lineWidth === undefined || lineWidth === null) ? 2 : lineWidth;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function fitText(ctx, text, maxW) {
    let s = String(text ?? "");
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 0 && ctx.measureText(s + "…").width > maxW) {
      s = s.slice(0, -1);
    }
    return s.length ? (s + "…") : "";
  }

  function drawBgLikeUI(ctx, W, H) {
    // Approximation of .vd-bg background in vinhdanh.css (radials + linear + grid) fileciteturn5file4L9-L12 fileciteturn5file9L28-L38
    const base = ctx.createLinearGradient(0, 0, W, H);
    base.addColorStop(0, "#ffd36a");
    base.addColorStop(1, "#fff2c7");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    function radial(x, y, r, colorA) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, colorA);
      g.addColorStop(1, "rgba(0,0,0,0)");
      return g;
    }

    ctx.save();
    ctx.fillStyle = radial(W * 0.12, H * 0.08, Math.max(W, H) * 0.55, "rgba(58,163,255,.38)");
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = radial(W * 0.88, H * 0.12, Math.max(W, H) * 0.55, "rgba(255,90,165,.34)");
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = radial(W * 0.70, H * 0.82, Math.max(W, H) * 0.60, "rgba(43,212,124,.30)");
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = radial(W * 0.25, H * 0.78, Math.max(W, H) * 0.60, "rgba(255,224,138,.38)");
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // light grid overlay
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = "rgba(255,255,255,.28)";
    ctx.lineWidth = 1;
    const step = 44;
    for (let x = 0; x <= W + step; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H + step; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.restore();

    // tiny sparkles
    ctx.save();
    ctx.globalAlpha = 0.22;
    for (const [px, py] of [[.18, .22], [.42, .16], [.74, .28], [.86, .62], [.28, .78], [.62, .86]]) {
      ctx.beginPath();
      ctx.arc(W * px, H * py, 1.2, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,.9)";
      ctx.fill();
    }
    ctx.restore();
  }

  function drawMedalRing(ctx, cx, cy, rOuter, rInner) {
    // Gold ring (similar to .vd-avatarFrame background) fileciteturn5file9L8-L19
    ctx.save();
    const gx = cx - rOuter * 0.28;
    const gy = cy - rOuter * 0.30;
    const grad = ctx.createRadialGradient(gx, gy, rOuter * 0.18, cx, cy, rOuter);
    grad.addColorStop(0.00, "rgba(255,255,255,.98)");
    grad.addColorStop(0.18, "rgba(255,255,255,.98)");
    grad.addColorStop(0.48, "rgba(255,245,214,.92)");
    grad.addColorStop(0.70, "rgba(246,194,74,.88)");
    grad.addColorStop(1.00, "rgba(185,122,0,.92)");

    // shadow + ring
    ctx.shadowColor = "rgba(0,0,0,.16)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 14;

    ctx.beginPath();
    ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // inner cut (simulate padding hole)
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";

    // inner rim highlight
    ctx.beginPath();
    ctx.arc(cx, cy, rInner + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,.65)";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.restore();
  }

  function drawImageCover(ctx, img, cx, cy, r) {
    // object-fit: cover in a circle
    const d = r * 2;
    const ar = img.width / img.height;
    const br = 1; // square
    let dw, dh, dx, dy;
    if (ar > br) {
      dh = d;
      dw = d * ar;
      dx = cx - dw / 2;
      dy = cy - dh / 2;
    } else {
      dw = d;
      dh = d / ar;
      dx = cx - dw / 2;
      dy = cy - dh / 2;
    }
    ctx.drawImage(img, dx, dy, dw, dh);
  }

  async function drawPoster({ mode, year, week, month, quarter, topHigh, topSup, topLow }) {
    const meta = posterMeta(mode, year, week, month, quarter);

    // A4-ish portrait at 150dpi
    const W = 1240, H = 1754;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    drawBgLikeUI(ctx, W, H);

    // Preload assets used by UI header / wreath fileciteturn5file4L14-L22 fileciteturn5file9L28-L37
    const logo = await loadImage("/public/assets/th_true_milk_logo.png");
    const wreath = await loadFirstImage([
      "/public/assets/vd_wreath.webp",
      "/public/assets/vd_wreath.png"
    ]);

    // Header (match .vd-header look)
    const pad = 60;
    const headerH = 210;

    // shadowed header card
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.12)";
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 16;
    roundRect(ctx, pad, 46, W - pad * 2, headerH, 30, "rgba(255,255,255,.82)", 1, "rgba(18,18,18,.10)", 1, 1);
    ctx.restore();

    // Logo box
    const logoBox = { x: pad + 24, y: 70, w: 72, h: 72, r: 20 };
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.10)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 10;
    roundRect(ctx, logoBox.x, logoBox.y, logoBox.w, logoBox.h, logoBox.r, "rgba(255,255,255,.92)", 1, "rgba(18,18,18,.10)", 1, 1);
    ctx.restore();

    if (logo) {
      ctx.save();
      clipRoundRect(ctx, logoBox.x, logoBox.y, logoBox.w, logoBox.h, logoBox.r);
      // contain
      const ar = logo.width / logo.height;
      const br = logoBox.w / logoBox.h;
      let dw, dh, dx, dy;
      if (ar > br) { dw = logoBox.w; dh = dw / ar; dx = logoBox.x; dy = logoBox.y + (logoBox.h - dh) / 2; }
      else { dh = logoBox.h; dw = dh * ar; dx = logoBox.x + (logoBox.w - dw) / 2; dy = logoBox.y; }
      ctx.drawImage(logo, dx, dy, dw, dh);
      ctx.restore();
    } else {
      ctx.fillStyle = "rgba(0,0,0,.80)";
      ctx.font = '950 28px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("TH", logoBox.x + logoBox.w / 2, logoBox.y + logoBox.h / 2);
    }

    // Title + subtitle (from HTML) fileciteturn5file4L19-L22
    ctx.fillStyle = "rgba(18,18,18,.92)";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = '950 54px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    ctx.fillText(meta.title, pad + 120, 72);

    ctx.fillStyle = "rgba(18,18,18,.62)";
    ctx.font = '800 18px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    ctx.fillText("MAINTENANCE DEPARTMENT • TH true MILK", pad + 122, 138);

    // Year/week pill (similar to button tag)
    const tagText = meta.tagText;
    ctx.font = '900 24px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    const tagPadX = 18;
    const tagW = Math.min(420, ctx.measureText(tagText).width + tagPadX * 2);
    const tagH = 54;
    const tagX = W - pad - tagW - 24;
    const tagY = 104;

    // gradient fill
    const tg = ctx.createLinearGradient(tagX, tagY, tagX + tagW, tagY + tagH);
    tg.addColorStop(0, "#ffe08a");
    tg.addColorStop(0.55, "#f6b100");
    tg.addColorStop(1, "#ff5aa5");

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.14)";
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 14;
    roundRect(ctx, tagX, tagY, tagW, tagH, 16, tg, 1, "rgba(18,18,18,.12)", 1, 1);
    ctx.restore();

    ctx.fillStyle = "rgba(16,16,16,.92)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tagText, tagX + tagW / 2, tagY + tagH / 2);

    // Sections (same structure as HTML) fileciteturn5file4L41-L66
    const sectionGap = 18;
    let y = 46 + headerH + 22;

    y = await drawSection(ctx, {
      x: pad, y,
      w: W - pad * 2,
      title: "NHÂN VIÊN ĐIỂM CAO NHẤT",
      hint: meta.hintText,
      rows: 1, cols: 2,
      entries: topHigh || [],
      showWreath: true,
      wreathImg: wreath
    });

    y += sectionGap;

    y = await drawSection(ctx, {
      x: pad, y,
      w: W - pad * 2,
      title: "GIÁM SÁT ĐIỂM CAO NHẤT",
      hint: meta.hintText,
      rows: 1, cols: 1,
      entries: topSup || [],
      showWreath: true,
      wreathImg: wreath
    });

    y += sectionGap;

    // Low section: match current UI rule that hides wreath inside #vdTopLow fileciteturn5file11L69-L71
    y = await drawSection(ctx, {
      x: pad, y,
      w: W - pad * 2,
      title: "NHÂN VIÊN ĐIỂM THẤP NHẤT",
      hint: meta.hintText,
      rows: 1, cols: 2,
      entries: topLow || [],
      showWreath: false,
      wreathImg: wreath
    });

    // Footer note
    ctx.fillStyle = "rgba(18,18,18,.65)";
    ctx.font = '14px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(`Poster tự động lấy dữ liệu theo ${meta.title.toLowerCase().replace("vinh danh ", "")}. Ảnh sẽ để trống nếu không có file avatar.`, pad, H - 26);

    return canvas;
  }

  async function drawSection(ctx, opt) {
    const { x, y, w, title, hint, rows, cols, entries, showWreath, wreathImg } = opt;
    const headerH = 58;
    const blockPad = 18;
    const cardGap = 14;
    const cardH = cols === 1 ? 318 : 318;

    const outerH = headerH + blockPad * 2 + rows * cardH + (rows - 1) * cardGap;

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.12)";
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 16;
    roundRect(ctx, x, y, w, outerH, 26, "rgba(255,255,255,.80)", 1, "rgba(18,18,18,.10)", 1, 1);
    ctx.restore();

    // title + hint
    ctx.save();
    ctx.fillStyle = "rgba(18,18,18,.92)";
    ctx.font = '950 22px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(title, x + 18, y + 30);

    ctx.fillStyle = "rgba(18,18,18,.55)";
    ctx.font = '900 12px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    ctx.textAlign = "right";
    ctx.fillText(hint || "", x + w - 18, y + 30);
    ctx.restore();

    const innerX = x + blockPad;
    const innerY = y + headerH;
    const innerW = w - blockPad * 2;
    const cardW = (innerW - cardGap * (cols - 1)) / cols;

    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = innerX + c * (cardW + cardGap);
        const cy = innerY + r * (cardH + cardGap);
        const rec = entries && entries[idx] ? entries[idx] : null;
        await drawCard(ctx, cx, cy, cardW, cardH, rec, { showWreath, wreathImg });
        idx++;
      }
    }

    return y + outerH;
  }

  async function drawCard(ctx, x, y, w, h, rec, deco) {
    const { showWreath, wreathImg } = deco || {};
    const inset = 18;
    const cx = x + w / 2;

    // Card base (similar to .vd-card + ::before) fileciteturn5file8L19-L45
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.10)";
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 16;
    roundRect(ctx, x, y, w, h, 24, "rgba(255,255,255,.92)", 1, "rgba(18,18,18,.10)", 1, 1);
    ctx.restore();

    // soft corner gradients (like .vd-card::before)
    ctx.save();
    clipRoundRect(ctx, x, y, w, h, 24);
    const g1 = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.9);
    g1.addColorStop(0, "rgba(255,209,92,.38)");
    g1.addColorStop(0.6, "rgba(0,0,0,0)");
    ctx.fillStyle = g1; ctx.fillRect(x, y, w, h);

    const g2 = ctx.createRadialGradient(x + w, y + h, 0, x + w, y + h, Math.max(w, h) * 0.9);
    g2.addColorStop(0, "rgba(58,163,255,.14)");
    g2.addColorStop(0.6, "rgba(0,0,0,0)");
    ctx.fillStyle = g2; ctx.fillRect(x, y, w, h);
    ctx.restore();

    // Medal position
    const medalSize = Math.min(184, w - inset * 2);
    const medalX = cx - medalSize / 2;
    const medalY = y + 28; // matches UI top spacing
    const rOuter = medalSize / 2;
    const padding = 10; // like --vd-medal-padding
    const rInner = rOuter - padding;

    // Draw ring (with inner hole)
    drawMedalRing(ctx, cx, medalY + rOuter, rOuter, rInner);

    // Avatar image (cover) + border (like .vd-avatar) fileciteturn5file9L42-L54
    let avatar = null;
    const name = getName(rec);
    if (rec && name && name !== "N/A") {
      avatar = await loadFirstImage(avatarCandidates(name));
    }

    ctx.save();
    clipCircle(ctx, cx, medalY + rOuter, rInner);
    ctx.fillStyle = "rgba(255,255,255,.98)";
    ctx.beginPath(); ctx.arc(cx, medalY + rOuter, rInner, 0, Math.PI * 2); ctx.fill();
    if (avatar) drawImageCover(ctx, avatar, cx, medalY + rOuter, rInner);
    else {
      ctx.fillStyle = "rgba(0,0,0,.35)";
      ctx.font = '800 16px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("DÁN ẢNH", cx, medalY + rOuter);
    }
    ctx.restore();

    // white border stroke
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, medalY + rOuter, rInner - 0.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,.85)";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();

    // Wreath overlay (like .vd-avatarFrame::before) fileciteturn5file9L21-L38
    if (showWreath && wreathImg) {
      const left = -67, right = -61, top = -40, bottom = -55;
      const boxX = medalX + left;
      const boxY = medalY + top;
      const boxW = medalSize - left - right;
      const boxH = medalSize - top - bottom;

      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,.22)";
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 14;

      // contain in box
      const ar = wreathImg.width / wreathImg.height;
      const br = boxW / boxH;
      let dw, dh, dx, dy;
      if (ar > br) {
        dw = boxW;
        dh = boxW / ar;
        dx = boxX;
        dy = boxY + (boxH - dh) / 2;
      } else {
        dh = boxH;
        dw = boxH * ar;
        dx = boxX + (boxW - dw) / 2;
        dy = boxY;
      }
      ctx.drawImage(wreathImg, dx, dy, dw, dh);
      ctx.restore();
    }

    // Meta: name + role + total pill (like UI) fileciteturn5file9L56-L103
    const pos = getPos(rec);

    // Name
    ctx.save();
    ctx.fillStyle = "rgba(18,18,18,.92)";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    const fam = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, "Noto Sans", "Helvetica Neue", sans-serif';

    // Fit name to 2 lines, no ellipsis on web, but poster must still fit
    function wrapLines(text, maxW) {
      const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
      if (!words.length) return [""];
      const lines = [];
      let line = words[0];
      for (let i = 1; i < words.length; i++) {
        const test = line + " " + words[i];
        if (ctx.measureText(test).width <= maxW) line = test;
        else { lines.push(line); line = words[i]; }
      }
      lines.push(line);
      return lines;
    }

    function drawNameFit(text, x0, y0, maxW, maxLines) {
      const startPx = 26, minPx = 14, lh = 1.14;
      for (let px = startPx; px >= minPx; px--) {
        ctx.font = `950 ${px}px ${fam}`;
        const lines = wrapLines(text, maxW);
        const use = lines.slice(0, maxLines);
        const ok = use.every(l => ctx.measureText(l).width <= maxW + 0.5);
        if (!ok) continue;
        const lineH = px * lh;
        for (let i = 0; i < use.length; i++) ctx.fillText(use[i], x0, y0 + i * lineH);
        return { usedLines: use, px };
      }
      ctx.font = `950 ${minPx}px ${fam}`;
      const use = wrapLines(text, maxW).slice(0, maxLines);
      const lineH = minPx * lh;
      for (let i = 0; i < use.length; i++) ctx.fillText(use[i], x0, y0 + i * lineH);
      return { usedLines: use, px: minPx };
    }

    const nameY = medalY + medalSize + 12;
    const nameFit = drawNameFit(name, cx, nameY, w - inset * 2, 2);

    // Role
    const roleY = nameY + nameFit.usedLines.length * (nameFit.px * 1.14) + 6;
    ctx.fillStyle = "rgba(18,18,18,.62)";
    ctx.font = `850 13px ${fam}`;
    ctx.fillText(fitText(ctx, pos, w - inset * 2), cx, roleY);
    ctx.restore();

    // Total pill
    const total = getTotal(rec);
    const pillY = y + h - 58;
    ctx.save();
    ctx.font = `950 18px ${fam}`;
    const valueW = ctx.measureText(String(total)).width;
    const pillW = Math.min(w - inset * 2, Math.max(160, valueW + 86));
    const pillH = 44;
    const pillX = cx - pillW / 2;

    roundRect(ctx, pillX, pillY, pillW, pillH, 999, "rgba(255,255,255,.88)", 1, "rgba(18,18,18,.12)", 1, 1);

    ctx.fillStyle = "rgba(18,18,18,.58)";
    ctx.font = `950 12px ${fam}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("TOTAL", pillX + 16, pillY + pillH / 2);

    ctx.fillStyle = "rgba(18,18,18,.92)";
    ctx.font = `950 20px ${fam}`;
    ctx.textAlign = "right";
    ctx.fillText(String(total), pillX + pillW - 16, pillY + pillH / 2);
    ctx.restore();
  }

  function downloadCanvas(canvas, filename) {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 8000);
    }, "image/png");
  }

  async function init() {
    // Safety: wait for XLSX
    if (typeof XLSX === "undefined") {
      await new Promise(resolve => {
        const t = setInterval(() => {
          if (typeof XLSX !== "undefined") { clearInterval(t); resolve(); }
        }, 100);
      });
    }

    let raw = [];
    try {
      const res = await fetch(DATA_URL);
      if (!res.ok) throw new Error("Không thể tải file " + DATA_URL);
      const buf = await res.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sh = wb.Sheets[SHEET];
      if (!sh) throw new Error("Không tìm thấy sheet '" + SHEET + "'.");
      raw = XLSX.utils.sheet_to_json(sh, { defval: "" });
    } catch (e) {
      console.error(e);
      if (elTopHigh()) elTopHigh().innerHTML = `<div style="color:red;"><b>Lỗi:</b> ${e.message || e}</div>`;
      return;
    }

const years = uniqSorted(raw.map(r => r["Năm"]));

// Fixed ranges requested by UI
const months = Array.from({ length: 12 }, (_, i) => i + 1); // 1..12
const quarters = [1, 2, 3, 4];

fillSelect(elYear(), years, "N/A");
fillSelect(elMonth(), months, "N/A");
fillSelect(elQuarter(), quarters, "N/A");

function weeksForYear(y) {
  const yy = parseInt(y, 10);
  return uniqSorted(raw.filter(r => parseInt(r["Năm"]) === yy).map(r => r["Tuần"]));
}

function updateWeekOptions() {
  const y = elYear() ? elYear().value : "";
  const weeksInYear = weeksForYear(y);
  fillSelect(elWeek(), weeksInYear, "N/A");

  // If currently selected week is not in list, move to latest
  if (elWeek() && weeksInYear.length) {
    const cur = elWeek().value;
    if (!weeksInYear.map(String).includes(String(cur))) elWeek().value = String(weeksInYear[weeksInYear.length - 1]);
  }
  return weeksInYear;
}

// Default selection: latest year + latest week inside that year
const allWeeks = uniqSorted(raw.map(r => r["Tuần"]));
const { year, week } = pickLatest(years, allWeeks, raw);

if (elMode()) elMode().value = "week";
if (elYear() && year != null) elYear().value = String(year);

const weeksInYear = updateWeekOptions();
if (elWeek() && week != null) elWeek().value = String(week);

// Preselect month/quarter based on the latest week
const mLatest = weekToMonth(year, week) || 1;
const qLatest = weekToQuarter(year, week) || 1;
if (elMonth()) elMonth().value = String(mLatest);
if (elQuarter()) elQuarter().value = String(qLatest);

function updateVisibility() {
  const mode = elMode() ? elMode().value : "week";

  if (elCtlWeek()) elCtlWeek().style.display = (mode === "week") ? "" : "none";
  if (elCtlMonth()) elCtlMonth().style.display = (mode === "month") ? "" : "none";
  if (elCtlQuarter()) elCtlQuarter().style.display = (mode === "quarter") ? "" : "none";

  const btn = elExport();
  if (btn) {
    // Export poster: hỗ trợ mọi cấp (tuần/tháng/quý/năm)
    btn.disabled = false;
    btn.title = "";
    btn.style.opacity = "";
    btn.style.cursor = "";
  }

  const titleEl = elTitle();
  if (titleEl) {
    const t = (mode === "month") ? "VINH DANH THÁNG"
          : (mode === "quarter") ? "VINH DANH QUÝ"
          : (mode === "year") ? "VINH DANH NĂM"
          : "VINH DANH TUẦN";
    titleEl.textContent = t;
  }
}

function refresh() {
  const mode = elMode() ? elMode().value : "week";
  const y = elYear() ? elYear().value : "";
  const w = elWeek() ? elWeek().value : "";
  const m = elMonth() ? elMonth().value : "";
  const q = elQuarter() ? elQuarter().value : "";

  const { topHigh, topSup, topLow } = computeWinners(raw, y, w, mode, m, q);

  renderSection(elTopHigh(), topHigh);
  renderSection(elTopSup(), topSup);
  renderSection(elTopLow(), topLow);
}

if (elMode()) {
  elMode().addEventListener("change", () => {
    updateVisibility();
    refresh();
  });
}
if (elYear()) elYear().addEventListener("change", () => { updateWeekOptions(); refresh(); });
if (elWeek()) elWeek().addEventListener("change", refresh);
if (elMonth()) elMonth().addEventListener("change", refresh);
if (elQuarter()) elQuarter().addEventListener("change", refresh);

if (elExport()) {
  elExport().addEventListener("click", async () => {
    const mode = elMode() ? elMode().value : "week";

    const y = elYear() ? elYear().value : "";
    const w = elWeek() ? elWeek().value : "";
    const m = elMonth() ? elMonth().value : "";
    const q = elQuarter() ? elQuarter().value : "";

    const { topHigh, topSup, topLow } = computeWinners(raw, y, w, mode, m, q);

    const { filename } = posterMeta(mode, y, w, m, q);

    const canvas = await drawPoster({
      mode,
      year: y || "----",
      week: w || "--",
      month: m || "--",
      quarter: q || "--",
      topHigh,
      topSup,
      topLow
    });

    downloadCanvas(canvas, filename);
  });
}

updateVisibility();
refresh();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
