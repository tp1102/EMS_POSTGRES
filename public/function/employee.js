// =======================
// INITIAL / CONFIG / STATE
// =======================

// Vị trí nhà máy
const FACTORY_LAT = 19.3620473;
const FACTORY_LON = 105.4632126;

// Bán kính chấp nhận (m) – có thể chỉnh 2000 / 2500 tuỳ thực tế
const MAX_DISTANCE = 15000;

// Cấu hình GPS (giữ đơn giản, nhưng thêm bước đọc nhanh + đọc kỹ)
const GPS_MIN_ACCURACY = 100;        // mét, chấp nhận ~100m là đủ để biết có ở trong khu vực hay không
const GPS_MAX_WAIT = 5000;           // ms, thời gian tối đa cho lần đọc kỹ
const GPS_QUICK_TIMEOUT = 2000;      // ms, đọc nhanh vị trí cache nếu có
const GPS_CACHE_MS = 2 * 60 * 1000;  // ms, cache vị trí tốt trong 2 phút

// Cache vị trí “tốt”
let lastGoodLocation = null; // { lat, lon, accuracy, distance, within, timestamp }

let __handoverStream = null;

let __photos = [];

window.__USER_LINES = [];

// =======================
// HELPERS: localStorage + permission flags (best-effort)
// =======================
function __lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function __lsSet(k, v) { try { localStorage.setItem(k, v); } catch { } }

// =======================
// USER PREFS: Toggle GPS / Notifications (local)
// =======================
function isGeoEnabled() {
  const v = __lsGet('ems_geo_enabled');
  if (v === '0' || v === '1') return v === '1';
  return true; // default ON
}
function setGeoEnabled(on) { __lsSet('ems_geo_enabled', on ? '1' : '0'); }

function isNotifyEnabled() {
  const v = __lsGet('ems_notify_enabled');
  if (v === '0' || v === '1') return v === '1';

  // chưa set -> nếu user đã grant trước đó thì giữ ON; còn lại OFF để không tự xin quyền
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') return true;
  } catch { }
  return false;
}
function setNotifyEnabled(on) { __lsSet('ems_notify_enabled', on ? '1' : '0'); }

async function hasGeoPermission() {
  if (__lsGet('ems_geo_ok') === '1') return true;
  try {
    if (!navigator.permissions?.query) return false;
    const st = await navigator.permissions.query({ name: 'geolocation' });
    return st?.state === 'granted';
  } catch { return false; }
}

function markGeoOk() { __lsSet('ems_geo_ok', '1'); }

function isIOSDevice() {
  try {
    return /iphone|ipad|ipod/i.test(navigator.userAgent || "");
  } catch {
    return false;
  }
}

function isStandalonePWA() {
  try {
    return !!(window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)')?.matches);
  } catch {
    return false;
  }
}

function getGeoErrorMessage(err) {
  const code = Number(err?.code || 0);
  if (code === 1) {
    return "Bạn đã từ chối quyền vị trí. Vào Cài đặt iPhone > Privacy & Security > Location Services để bật lại cho app/web này.";
  }
  if (code === 2) {
    return "Không xác định được vị trí. Hãy bật GPS, Wi‑Fi hoặc 4G rồi thử lại.";
  }
  if (code === 3) {
    return "Lấy vị trí bị quá thời gian. Hãy ra khu vực thoáng hơn rồi thử lại.";
  }
  return err?.message || "Không lấy được vị trí.";
}

async function requestGeoPermissionInteractive() {
  if (!window.isSecureContext) {
    throw new Error(
      [
        "Ngữ cảnh hiện tại không được iPhone coi là secure context.",
        `href=${location.href}`,
        `isSecureContext=${window.isSecureContext}`,
        `topLevel=${window.top === window.self}`,
        `standalone=${window.navigator.standalone === true}`,
        `displayModeStandalone=${window.matchMedia?.("(display-mode: standalone)")?.matches === true}`
      ].join("\n")
    );
  }

  if (!navigator.geolocation) {
    throw new Error("Thiết bị/trình duyệt này không hỗ trợ GPS.");
  }

  return await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const pos = {
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracy: p.coords.accuracy || 0
        };

        markGeoOk();
        lastGoodLocation = {
          ...pos,
          timestamp: Date.now()
        };

        resolve(pos);
      },
      (err) => reject(new Error(getGeoErrorMessage(err))),
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 10000
      }
    );
  });
}

// =======================
// HELPERS: API
// =======================
async function apiGET(url) {
  try {
    const res = await fetch(url, { credentials: "include" });
    const txt = (await res.text()).trimStart();
    if (txt.startsWith("<")) { return null; }
    return JSON.parse(txt);
  } catch (e) { return null; }
}

async function apiPOST(url, body) {
  try {
    const res = await fetch(url, { method: "POST", body, credentials: "include" });
    const txt = (await res.text()).trimStart();
    if (txt.startsWith("<")) { return null; }
    return JSON.parse(txt);
  } catch (e) { return null; }
}

// =======================
// MAIN DATA: LINES
// =======================
async function loadMyLines() {
  const res = await apiGET("/api/employee/my-lines");
  const lines = (res && res.ok && Array.isArray(res.lines)) ? res.lines : [];

  // unique + sort
  const uniq = Array.from(new Set(lines.map(x => String(x).trim()).filter(Boolean)));
  uniq.sort();

  window.__USER_LINES = uniq;
  return uniq;
}

// =======================
// MAIN DATA: MACHINE CLUSTERS (giữ nguyên)
// =======================
window.MACHINE_CLUSTERS = {
  "CFA 124 - 36": {
    "DRIVE": ["DRIVE", "SHAFT", "GEAR BOX", "TENSIONING ROLLER"],
    "MAGAZINE": ["MAGAZINE", "SLEEVE FEED", "LIMIT SWITCH"],
    "OPENING STATION": ["GEARBOX UNIT"],
    "PUSHING FEEDER": ["PUSHING FEEDER"],
    "MANDREL WHEEL": ["MANDREL WHEEL"],
    "BOTTOM HEATER": ["BOTTOM HEATER (6.1)", "BOTTOM HEATER (6.2)"],
    "LAT BOTTOM FOLDER": ["LAT BOTTOM FOLDING (7.1)", "LAT BOTTOM FOLDING (7.2)"],
    "LONGITUD BOT FOLDER": ["LONGITUD BOT FOLDER (8.1)", "LONGITUD BOT FOLDER (8.2)"],
    "BOTTOM PRESS": ["BOTTOM PRESS (9.1)", "BOTTOM PRESS (9.2)"],
    "TRANSFER STATION (10)": ["CROSS BEAM", "CARTON GUIDE", "TRANSFER STATION"],
    "POCKET CHAIN": ["POCKET CHAIN", "POCKETS"],
    "BOTTOM GUIDE": ["BOTTOM GUIDE"],
    "TOP PREFOLD STATION": ["TOP PREFOLD STATION"],
    "FILLING STATION": ["FILLING STATION"],
    "VALVE ASSEMBLY": ["VALVE ASSEMBLY"],
    "TOP FORMING STATION": ["TOP FORMING STATION"],
    "PUSHER": ["PUSHER"],
    "TRANSFER STATION (18)": ["TRANSFER STATION (18)"],
    "SHEATHING": ["SHEATHING"],
    "POCKET CLEANING": ["POCKET CLEANING"],
    "LUBRICATION": ["LUBRICATION"],
    "COOLING": ["COOLING"],
    "PNEUMATIC": ["PNEUMATIC"],
    "TOP SEALING": ["TOP SEALING"],
    "STEAM INJECTION": ["STEAM INJECTION"],
    "H2O2 SYSTEM": ["H2O2 SYSTEM"],
    "STERI HOODS FIL STAT": ["STERI HOODS FIL STAT"],
    "STERILE AIR GENERATION": ["STERILE AIR GENERATION"],
    "EXHAUST SYSTEM": ["EXHAUST SYSTEM"],
    "ELEC PARTS GENERAL": ["ELEC PARTS GENERAL"],
    "ELEC CONTROL SYSTEM": ["ELEC CONTROL SYSTEM"],
    "All": []
  },

  Buffer: {
    "Belt Spider": ["Belt Spider"],
    "Chain and Extrusion": ["Chain and Extrusion"],
    "Infeed Outfeed Assembly": ["Infeed Outfeed Assembly"],
    "Take-up Assembly": ["Take-up Assembly"],
    "Interface Asssembly": ["Interface Asssembly"],
    "Drive Assembly": ["Drive Assembly"],
    "Lube Assembly": ["Lube Assembly"],
    "Sprockets Assembly": ["Sprockets Assembly"],
    "All": []
  },

  SA: {
    "Drum box unit": ["Drum box unit"],
    "Straw cutting unit": ["Straw cutting unit"],
    "Straw ejecting unit": ["Straw ejecting unit"],
    "Belt conveyor unit": ["Belt conveyor unit"],
    "Main conveyor unit": ["Main conveyor unit"],
    "Separation unit": ["Separation unit"],
    "Heating unit & Sensor unit": ["Heating unit & Sensor unit"],
    "Hotmelt gun unit": ["Hotmelt gun unit"],
    "Aligning station": ["Aligning station"],
    "All": []
  },

  SK: {
    "Separation and divider": ["Separation and divider"],
    "Grouping": ["Grouping"],
    "Film unwinding device": ["Film unwinding device"],
    "Film draw forth": ["Film draw forth"],
    "Folding and lengthways sealing": ["Folding and lengthways sealing"],
    "Crossways sealing and discharge": ["Crossways sealing and discharge"],
    "Shrinking": ["Shrinking"],
    "Aligning station": ["Aligning station"],
    "All": []
  },

  TP: {
    "Separation and divider": ["Separation and divider"],
    "Grouping": ["Grouping"],
    "Turning cassette and cross pusher": ["Turning cassette and cross pusher"],
    "Main infeed": ["Main infeed"],
    "Flap guides": ["Flap guides"],
    "Magazine": ["Magazine"],
    "Blank withdraw": ["Blank withdraw"],
    "Tray transport": ["Tray transport"],
    "Outfeed conveyor": ["Outfeed conveyor"],
    "Indexing unit": ["Indexing unit"],
    "Motor unit": ["Motor unit"],
    "All": []
  },

  A3S: {
    "SupperTructure": [
      "Aseptic Chamber", "UV Lamp", "Forming Section", "Drying Chamber", "Sterile Air Systems",
      "Filling Systems", "Cleaning Systems", "Hydrogen Peroxide", "Frame Section, Upper", "Pneumatic Systems"
    ],
    "Main Body": [
      "Rear Module", "Central Module", "Front Module", "Pipe Work Water", "Doors and Covers",
      "Waste Conveyor", "TPOP"
    ],
    "Drive Unit": ["Plate", "Photocell Unit", "Magnetic Design Reader"],
    "Jaw Systems": [
      "Sealing Jaw", "Pressure Jaw", "Drive Unit", "Volume Adjuster", "Design Correction",
      "Electrical Connection", "Waste Box", "Grease Lunricarion System"
    ],
    "Final Folder": ["Conveyor", "Final Folder", "Discharge Device"],
    "Service Unit": [
      "Cooling Water Systems", "Foaming Unit", "Water Panel", "Supply Systems", "Water Systems"
    ],
    "Automative Splicing Unit": [
      "Machine Body", "Covering Panel", "Strip Applicator", "Strip Magazine", "Splicing Device",
      "Material Holder", "Side Feeder", "Pneumatic Panel", "Magazine, Upper Part", "Magazine, Lower Part"
    ],
    "Electrical Systems": [
      "PLC", "Cooling Systems", "Distributed I/O", "Servo Systems", "Safety Systems",
      "Power Supply", "HMI and PLMS", "Control Devices and Sensors", "TMCC2 Controller", "TPIH"
    ],
    "All": []
  },

  CBP30: {
    "Infeed Unit": ["Divider", "Accumulation Unit", "Infeed Conveyor"],
    "Magazine Unit": ["Magazine", "Pneumatic Component"],
    "Grouping Unit": ["Flight Bar", "Stop Unit"],
    "Feed Unit": [
      "Rear Flap Folder", "Front Flap Folder", "Conveyor Body", "Drive Shaft (For Inner Chains)",
      "Drive Unit", "Gun Holder", "Side Adjuster", "Drive Shaft", "Chain Tensioner"
    ],
    "Base Unit": ["Installation", "TPOP", "Outfeeder", "Frame", "Pre-Folder"],
    "Wrap Around Unit": [
      "Wrap Around Unit", "Side Adjuster", "Folding Unit", "Spindle Guide", "Gun Holder", "Motor Unit"
    ],
    "All": []
  },

  Hilex: {
    "External Infeed": ["Guide", "Drive and End Unit"],

    "Accumulator": [
      "Frame", "Infeed", "Outfeed", "Spider", "Fallen Pack Sensor", "Water Systems",
      "Fallen pack sensor", "Water systems"
    ],

    "Extelnal Outfeed": ["Guide", "Outfeed Sensor"],

    "Electrical Equipment": ["Electrical Cabinet", "Control Panel", "Electrical cabinet", "Control panel"],
    "All": []
  },

  MS30: {
    "Infeed Unit": ["Divider", "Infeed"],
    "Flight Bar": ["Flight Bar Infeed", "Flight Bar Main", "Support Roller"],
    "Film Magazine": ["Splicing Device", "Suppor Roller"],
    "Machine Body": ["Film Tensioner", "Conveyor", "Pneumatic Unit"],
    "Cutting Unit": [
      "Frame Left", "Frame Right", "Roller", "Motor", "Knife Shaft", "Feeder (Upper Roller)",
      "Feeder (Lower Roller)", "Motor", "Anti-Static Equipment"
    ],
    "Wrapping": [
      "Wrapping", "Wrapping Around Unit", "Transfer Unit", "Top Unit",
      "Support Roller (Rear)", "Support Roller (Front)"
    ],
    "Shrink Tunnel": [
      "Shrink Tunnel", "Heating Chamber", "Conveyor Belt", "Out-feed Belt", "Panel"
    ],
    "All": []
  },

  SA30: {
    "Conveyor Section": ["Conveyor", "Belt Brake", "Adjustment Plate", "Top Support", "Height Adjustment"],
    "Applicator": [
      "Feed Wheel Unit", "Cutting Unit", "Squeezer", "Frame", "Ladder Band Guide",
      "Spring Holder", "Crankshaft", "Guide Arm"
    ],
    "Hotmelt Equipment": ["Hotmelt Equipment Miscellaneous", "Hotmelt Equipment Nordson"],
    "Machine Body": [
      "Cable Duct", "Connector", "Connection Box", "Machine Body", "Warning Lamp",
      "Light Fixture", "Vibration Damper", "Guide Arm", "Bracket", "Adjustment Plate", "Cable"
    ],
    "Machine Covering": [
      "Glass Door", "Covering Panel", "Covering Panel", "Covering Panel", "Covering Panel",
      "Tunnel", "Covering Panel", "Tunnel"
    ],
    "Air Equipment": ["Air Supply", "Main Pipe"],
    "Electrical Cabinet": [
      "Cooling Air Outlet", "Electrical Cabinet", "Mounting Plate",
      "El-Cabinet Door", "El-Cabinet Door", "Cover", "Electric Materials"
    ],
    "All": []
  },

  A3F: {
    "Suppertructure": [
      "Aseptic Chamber", "Forming Section", "Drying Chamber", "Sterile Air Systems",
      "Filling Systems", "Cleaning Systems", "Hydrogen Peroxide", "Frame Section, Upper", "Pneumatic Systems"
    ],
    "Main Body": ["Rear Module", "Central Module", "Front Module", "Pipe Work Water", "Doors and Covers", "Waste Conveyor", "TPOP"],
    "Drive Unit": ["Plate", "Photocell Unit", "Magnetic Design Reader"],
    "Jaw Systems": [
      "Sealing Jaw", "Pressure Jaw", "Drive Unit", "Volume Adjuster", "Design Correction",
      "Electrical Connection", "Waste Box", "Grease Lunricarion System"
    ],
    "Final Folder": ["Conveyor", "Final Folder", "Discharge Device"],
    "Service Unit": ["Cooling Water Systems", "Foaming Unit", "Water Panel", "Supply Systems", "Water Systems"],
    "Automatice Splicing Unit": [
      "Machine body", "Covering panel", "Strip applicator", "Strip magazine", "Splicing device",
      "Material holder", "Side feeder", "Pneumatic panel", "Magazine, upper part", "Magazine, lower part",
      "Covering Panel", "Bobbin Brake"
    ],
    "Electrical Systems": [
      "PLC", "Cooling Systems", "Distributed I/O", "Servo Systems", "Safety Systems",
      "Power Supply", "HMI and PLMS", "Control Devices and Sensors", "TMCC2 Controller", "TPIH", "Cooling System"
    ],
    "All": []
  },

  DIMC: {
    "Paper Web": [
      "General", "Infeed Drive Motor", "Infeed Loop", "Infeed Servo With PLH", "Tension Arm",
      "Bending Roller", "Outfeed Servo With PLH", "Outfeed Loop", "Web Guide",
      "Cap Detector for Underfilled Cap", "Bar Code Reader/Magnetic Design Reader", "Outfeed Brake",
      "Web Edge Rupture Detector", "Pull Ring Detector"
    ],
    "Punch Arrangement": ["Punch arrangement", "Punch head", "Punch arrangement: Place detector", "Punch arrangement: Collection box"],
    "Moulding Arrangement": ["Moulding arrangement", "Moulding arrangement: Mould trolley", "Moulding arrangement: Heater", "Moulding arrangement: Collection box"],
    "Granulate Unit": ["Granulate unit", "Dosage feeder"],
    "Pneumatic Units": ["Pneumatic unit"],
    "Cooling System": ["Cooling system"],
    "Electrical System": ["Electrical system: Electrical cabinet", "Electrical system: Control panel"],
    "All": []
  },

  CBP32: {
    "Infeed Unit": ["Divider", "Accumulation unit", "Infeed conveyor"],
    "Pattern Forming": [
      "Pattern forming: Control system",
      "Pattern forming: Tray elevator and tray magazine",
      "Pattern forming: Compactor",
      "Pattern forming: Empty tray discharge",
      "Pattern forming: Tray conveyor and tray stop",
      "Pattern forming: Tray pusher"
    ],
    "Tray Forming": ["Tray forming: Unit", "Tray forming: Magazine", "Tray forming: Control system"],
    "Magazine Unit": ["Magazine", "Pneumatic component"],
    "Wrap Around Unit": ["Wrap around unit", "Side adjuster", "Folding unit", "Spindle guide", "Gun holder", "Motor unit"],
    "Electrical Equipment": ["Electrical cabinet", "Control panel"],
    "All": []
  },

  CP25: {
    "Capping unit": ["Side Belts", "Tightening Unit", "Column"],
    "Cap Sorting Unit": [
      "Cap Sorting Knee Settings",
      "Cap Sorting Unit; Cap Sorting Belt",
      "Cap Sorting Unit; Gearbox"
    ],
    "Electrical Equipment": ["Electrical Cabinet", "Control Panel - TPOP"],
    "All": []
  },

  A1: {
    "Automatic Splicing Unit": ["Bobbin", "Magazine", "Splicing Device", "Strip Applicator", "Frame", "Door and cover", "Strip Magazine", "Connection Box", "Vale Panel", "Supply Unit Peroxide", "Paper Reel Troll", "Trolley Guide"],
    "Supperstructure": ["Tube Forming and Sterile Unit", "Filling Unit", "Sterile Air Systems", "Supply Unit"],
    "Platform": ["Platform", "Railling", "Warning Beacon", "Ladder", "Step", "Ink Jet Print", "Multi Installation"],
    "Main Body": ["Door and cover", "Connection", "Connection Box", "Frame", "Cable Duct", "Level Probe", "TPOP", "Package Outfeed", "Cleaning Systems", "Pressure Side", "Heating Side", "Splash Protection", "External Cleaning"],
    "All": []
  },

  CBP12: {
    "INFEED UNIT": ["Main body", "Carrier", "Crossbar", "Side Steering", "Top Rail", "Air Valve", "Conveyor Support", "Transfer Unit", "Package Guide"],
    "GROUPING UNIT": [, "Grouping Unit", "indexing Unit", "Turning Device"],
    "MERGE UNIT": [, "Linear Unit", "Vaccum Systems", "Picker", "Holder"],
    "MAGAZINE UNIT": [, "Drive", "Frame", "Feed Device", "Support", "Top Support", "Blanks Pusher", "Electrical Box"],
    "BLANK PICKER": [, "Blank picker drive", "Picker", "Suction cup arm", "Homing beam"],
    "BOX FOLDING UNIT": [, "Foldin unit", "Stamp"],
    "BOX TRANSPORT": [],
    "OUTFEED": [],
    "FRAME": [, "Frame", "Light fixture", "Cable duct", "Connection box", "Warning lamp"],
    "DOOR AND COVER": [, "Safeguard", "Door", "Cover", "Top cover", "TPOP HMI", "Touch Guard", "Tunnel"],
    "SUPPLY UNIT": [, "Air supply", "Glur Unit", "Water Connection"],
    "All": []
  },

  Robot: {
    "MÁY CẤP THÙNG": [, "Bộ tạo thùng", "Máy dán thùng", "Bộ cấp lót"],
    "ROBOT": [, "Bộ cấp thùng", "Robot 1", "Robot 2", "Robot 3"],
    "MÁY DÁN THÙNG": [],
    "All": []
  },
  SW40: {
    "infeed divider": [],
    "Infeed Section": [],
    "Wrapping": [],
    "Film Magazine": [],
    "Discharge unit": [],
    "Shrink Unit": [],
    "Unit Conveyor Module": [],
    "All": []
  }
};

// =======================
// HELPERS: MAP (Leaflet)
// =======================
let __receiveMap, __receiveMarker, __receiveCircle;
let __handoverMap, __handoverMarker, __handoverCircle;

function initLeafletMap(mapId, lat, lon) {
  const mapEl = document.getElementById(mapId);
  if (!mapEl || !window.L) return null;

  const map = L.map(mapId).setView([lat, lon], 17);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap",
    maxZoom: 19
  }).addTo(map);

  const marker = L.marker([lat, lon]).addTo(map);
  const circle = L.circle([lat, lon], { radius: 0, weight: 1 }).addTo(map);

  return { map, marker, circle };
}

//  guard an toàn để không bị undefined.setLatLng
function updateLeafletMap(state, lat, lon, accuracy = 0) {
  if (!state || !state.map || !state.marker || !state.circle) return;
  state.marker.setLatLng([lat, lon]);
  state.circle.setLatLng([lat, lon]).setRadius(accuracy || 0);
  state.map.setView([lat, lon], 17, { animate: true });
}

// =======================
// HELPERS: Google Maps iframe
// =======================
function updateGoogleMapIframe(frameId, lat, lon, zoom = 17) {
  const frame = document.getElementById(frameId);
  if (!frame) return;
  frame.src = `https://www.google.com/maps?q=${lat},${lon}&z=${zoom}&output=embed`;
}

// =======================
// HELPERS: GEO (1 NGUỒN DUY NHẤT)
// =======================
// khoảng cách Haversine (m)
function distance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// GPS “fresh” với 2 bước: đọc nhanh (có thể dùng cache) + đọc kỹ bằng watchPosition
async function getFreshGPS({ minAccuracy = GPS_MIN_ACCURACY, maxWait = GPS_MAX_WAIT } = {}) {
  if (!navigator.geolocation) {
    throw new Error("Trình duyệt không hỗ trợ định vị.");
  }

  // 1) Đọc nhanh – ưu tiên dùng position cache nếu có (cho UI phản hồi ngay)
  const quick = await new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(
      p => resolve({
        lat: p.coords.latitude,
        lon: p.coords.longitude,
        accuracy: p.coords.accuracy
      }),
      _ => resolve(null),
      {
        enableHighAccuracy: false,
        maximumAge: 30000,
        timeout: GPS_QUICK_TIMEOUT
      }
    );
  });

  // 2) Đọc kỹ – dùng watchPosition để cố gắng cải thiện độ chính xác trong khoảng maxWait
  const refined = await new Promise((resolve, reject) => {
    let best = quick; // bắt đầu từ quick nếu có
    const started = Date.now();

    const watchId = navigator.geolocation.watchPosition(
      pos => {
        const cur = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy
        };

        if (!best || cur.accuracy < best.accuracy) {
          best = cur;
        }

        // đủ chính xác theo ngưỡng yêu cầu → trả luôn
        if (cur.accuracy <= minAccuracy) {
          try { navigator.geolocation.clearWatch(watchId); } catch (e) { }
          resolve(cur);
        } else if (Date.now() - started > maxWait) {
          // hết thời gian chờ → dùng fix tốt nhất có được
          try { navigator.geolocation.clearWatch(watchId); } catch (e) { }
          if (best) resolve(best);
          else reject(new Error("Không lấy được vị trí (GPS timeout)."));
        }
      },
      err => {
        try { navigator.geolocation.clearWatch(watchId); } catch (e) { }
        // nếu đã có best (từ quick) thì vẫn trả, tránh báo lỗi quá gắt
        if (best) resolve(best);
        else reject(err);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: maxWait
      }
    );

    // phòng trường hợp watchPosition không tự timeout
    setTimeout(() => {
      try { navigator.geolocation.clearWatch(watchId); } catch (e) { }
      if (best) resolve(best);
      else reject(new Error("Không lấy được vị trí (timeout ngoài)."));
    }, maxWait + 500);
  });

  return refined;
}

// geofence so với nhà máy
function fence(lat, lon) {
  const d = distance(lat, lon, FACTORY_LAT, FACTORY_LON);
  return { distance: d, within: d <= MAX_DISTANCE };
}

// áp vị trí + (tuỳ chọn) địa chỉ vào 1 element hiển thị
//  tối ưu: không block UI vì reverse-geocode; giảm chờ GPS khi đã có cache
const __addrCache = new Map(); // key: "lat,lon" (rounded), val: { at, address }
async function reverseGeocodeOSM(lat, lon, { timeoutMs = 1200, cacheTtlMs = 5 * 60 * 1000 } = {}) {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`; // ~11m
  const now = Date.now();
  const hit = __addrCache.get(key);
  if (hit && (now - hit.at) < cacheTtlMs) return hit.address || "";

  try {
    const ctl = ("AbortController" in window) ? new AbortController() : null;
    const t = setTimeout(() => { try { ctl?.abort(); } catch { } }, timeoutMs);

    const r = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&namedetails=1`,
      ctl ? { signal: ctl.signal } : undefined
    );
    clearTimeout(t);

    if (!r.ok) return "";

    const j = await r.json();
    const poi = j?.namedetails?.name || "";
    const addr = j?.display_name || "";
    const address = (poi ? `${poi} - ${addr}` : addr) || "";

    __addrCache.set(key, { at: now, address });
    return address;
  } catch {
    return "";
  }
}

// GPS nhanh (không watchPosition) để UI phản hồi nhanh
async function getFastGPS({ timeoutMs = 1800, maxAgeMs = 15000, highAccuracy = true } = {}) {
  return await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      p => resolve({
        lat: p.coords.latitude,
        lon: p.coords.longitude,
        accuracy: p.coords.accuracy
      }),
      err => reject(err),
      {
        enableHighAccuracy: !!highAccuracy,
        maximumAge: maxAgeMs,
        timeout: timeoutMs
      }
    );
  });
}

// withAddressOrOpts: boolean (cũ) hoặc object options (mới)
async function applyFreshLocation(el, withAddressOrOpts = true) {
  if (!el) throw new Error("Không tìm thấy ô hiển thị vị trí.");

  // user có thể tắt GPS bằng nút "Vị trí" ở đầu trang
  if (!isGeoEnabled()) {
    try {
      el.textContent = "Vị trí đang tắt. Bấm ‘Vị trí: Bật’ để cho phép.";
      el.dataset.valid = "false";
    } catch { }
    throw new Error("Vị trí đang tắt. Bấm ‘Vị trí: Bật’ để cho phép.");
  }

  // backward-compatible
  const opts = (typeof withAddressOrOpts === "object" && withAddressOrOpts)
    ? withAddressOrOpts
    : { withAddress: !!withAddressOrOpts };

  const {
    withAddress = true,
    addressMode = "async", // "async" | "sync"
    allowStale = true,     // cho phép dùng GPS cache dù accuracy chưa đạt ngưỡng
  } = opts;

  el.textContent = "Đang lấy vị trí...";
  el.dataset.valid = "false";

  const now = Date.now();

  // 1) Ưu tiên dùng cache gần đây để UI phản hồi nhanh
  let pos = null;
  if (lastGoodLocation && (now - lastGoodLocation.timestamp) < GPS_CACHE_MS) {
    const acc = lastGoodLocation.accuracy || 9999;
    if (allowStale || acc <= GPS_MIN_ACCURACY || acc <= 120) {
      pos = { lat: lastGoodLocation.lat, lon: lastGoodLocation.lon, accuracy: acc };
    }
  }

  // 2) Nếu chưa có, thử GPS nhanh (timeout ngắn) → fallback sang getFreshGPS (watchPosition) khi cần
  if (!pos) {
    try {
      pos = await getFastGPS();
    } catch {
      // ignore
    }

    if (!pos) {
      // trường hợp đặc biệt (độ chính xác tệ hoặc bị chặn) → dùng flow cũ nhưng giảm thời gian chờ
      pos = await getFreshGPS({ maxWait: Math.min(GPS_MAX_WAIT, 2500) });
    }

    //  lấy được GPS => coi như đã cấp quyền (best-effort)
    markGeoOk();
    lastGoodLocation = { lat: pos.lat, lon: pos.lon, accuracy: pos.accuracy, timestamp: Date.now() };
  }

  const { distance: d, within } = fence(pos.lat, pos.lon);

  // set dataset trước để submit không phải chờ address
  el.dataset.lat = String(pos.lat);
  el.dataset.lon = String(pos.lon);
  el.dataset.valid = within ? "true" : "false";
  el.dataset.accuracy = String(pos.accuracy || 0);

  const accText = pos.accuracy ? ` (±${Math.round(pos.accuracy)}m)` : "";
  el.textContent = within
    ? `✔ Trong khu vực (~${Math.round(d)}m${accText})`
    : `❌ Ngoài khu vực (~${Math.round(d)}m${accText})`;

  // address (không block UI)
  if (withAddress) {
    const applyAddr = (address) => {
      if (!address) return;
      // chỉ update nếu user chưa đổi sang vị trí khác
      if (String(el.dataset.lat) !== String(pos.lat) || String(el.dataset.lon) !== String(pos.lon)) return;
      el.dataset.address = address;
      // append address nếu chưa có
      if (!el.textContent.includes("—")) el.textContent += ` — ${address}`;
    };

    if (addressMode === "sync") {
      const address = await reverseGeocodeOSM(pos.lat, pos.lon);
      applyAddr(address);
    } else {
      reverseGeocodeOSM(pos.lat, pos.lon).then(applyAddr).catch(() => { });
    }
  }

  return { lat: pos.lat, lon: pos.lon, distance: d, within, address: el.dataset.address || "", accuracy: pos.accuracy || 0 };
}


async function startHandoverCam() {
  if (__handoverStream) return;
  const v = document.getElementById("handoverCam");
  if (!v || !navigator.mediaDevices?.getUserMedia) return;
  __handoverStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" }, audio: false
  });
  v.srcObject = __handoverStream;
  await v.play().catch(() => { });
}

function stopHandoverCam() {
  try { __handoverStream?.getTracks()?.forEach(t => t.stop()); } catch { }
  __handoverStream = null;
  const v = document.getElementById("handoverCam");
  if (v) v.srcObject = null;
}

// =======================
// HELPERS: GALLERY (nhiều ảnh + xoá)
// =======================
function addPhotoToGallery(blob) {
  const id = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const url = URL.createObjectURL(blob);
  __photos.push({ id, blob, url });

  const g = document.getElementById("handoverGallery");
  const item = document.createElement("div");
  item.className = "shot";
  item.dataset.id = id;
  item.innerHTML = `
    <img src="${url}" alt="shot">
    <button type="button" class="del" title="Xoá"></button>
  `;
  g.appendChild(item);

  item.querySelector(".del").onclick = () => {
    URL.revokeObjectURL(url);
    __photos = __photos.filter(p => p.id !== id);
    item.remove();
  };
}

function clearGallery() {
  __photos.forEach(p => { try { URL.revokeObjectURL(p.url); } catch { } });
  __photos = [];
  const g = document.getElementById("handoverGallery");
  if (g) g.innerHTML = "";
}

// =======================
// MAIN UI: TABS — auto bật/tắt camera theo tab
// =======================
// =======================
// ROUTE (Employee Handover Tabs)
// Base: /menu/handover or /employee
// =======================
const EMP_TAB_SLUG = {
  receive: "tab-receive",
  handover: "tab-handover",
  schedule: "tab-schedule",
  history: "tab-history",
  improve: "tab-improve",
  pmreport: "tab-pmreport", //  NEW
};

const EMP_TAB_ID_TO_SLUG = Object.fromEntries(
  Object.entries(EMP_TAB_SLUG).map(([slug, id]) => [id, slug])
);

function empDetectBasePath() {
  const p = location.pathname || "";
  if (p.startsWith("/menu/handover")) return "/menu/handover";
  if (p.startsWith("/handover")) return "/handover";
  if (p.startsWith("/employee")) return "/employee";
  return "/menu/handover"; // fallback
}

function empSlugFromPath() {
  const base = empDetectBasePath();
  const p = (location.pathname || "").replace(/\/+$/, "");
  const rest = p.startsWith(base) ? p.slice(base.length) : "";
  const parts = rest.split("/").filter(Boolean);
  const slug = parts[0] || "receive";
  return EMP_TAB_SLUG[slug] ? slug : "receive";
}

function initTabs() {
  const btns = document.querySelectorAll(".tab-btn");
  const panels = document.querySelectorAll(".tab-panel");


  async function onTabChange(targetId, { push = true } = {}) {
    stopHandoverCam();

    // 2️⃣ Cập nhật giao diện tab
    btns.forEach(btn => btn.classList.remove("active"));
    panels.forEach(panel => panel.classList.remove("active"));

    const targetBtn = document.querySelector(`.tab-btn[data-tab="${targetId}"]`);
    const targetPanel = document.getElementById(targetId);

    if (targetBtn) targetBtn.classList.add("active");
    if (targetPanel) targetPanel.classList.add("active");


    // 4️⃣ Lazy-load dữ liệu theo tab (nếu có gắn loader từ initEmployeePage)
    if (typeof window.__employeeTabLoader === "function") {
      try { await window.__employeeTabLoader(targetId); }
      catch (e) { console.error("employee tab loader:", e); }
    }
    // 5️⃣ Sync URL
    if (push) {
      const base = empDetectBasePath();
      const slug = EMP_TAB_ID_TO_SLUG[targetId] || "receive";
      history.pushState({ screen: "handover", sub: slug }, "", `${base}/${slug}`);
    }

  }

  // Gán sự kiện click cho nút tab
  btns.forEach(btn => {
    btn.addEventListener("click", () => onTabChange(btn.dataset.tab, { push: true }));
  });

  // Tab đang active lúc load trang: gọi lại để set camera đúng
  // initial tab by URL
  const slug = empSlugFromPath();
  const initialTabId = EMP_TAB_SLUG[slug] || "tab-receive";
  onTabChange(initialTabId, { push: false });

  // back/forward
  window.addEventListener("popstate", () => {
    const s = empSlugFromPath();
    const id = EMP_TAB_SLUG[s] || "tab-receive";
    onTabChange(id, { push: false });
  });

  // expose for Menu router
  window.__handoverNavigate = (slug, opts = {}) => {
    const id = EMP_TAB_SLUG[slug] || "tab-receive";
    return onTabChange(id, { push: !!opts.push });
  };

}

// =======================
// MAIN DATA: CURRENT SHIFT
// =======================
async function loadCurrentShift() {
  const who = document.getElementById("who");
  const box1 = document.getElementById("currentShiftInfo");   // TAB NHẬN CA
  const box2 = document.getElementById("handoverShiftInfo");  // TAB GIAO CA

  const btnReceive = document.getElementById("btnReceiveShift");
  const stReceive = document.getElementById("receiveShiftStatus"); //  status dưới nút

  const setReceiveUI = (checkedIn, checkedInTime = "") => {
    // Nút
    if (btnReceive) {
      if (checkedIn) {
        btnReceive.disabled = true;
        btnReceive.textContent = "Đã nhận ca";
        btnReceive.style.opacity = "0.75";
      } else {
        btnReceive.disabled = false;
        btnReceive.textContent = "Xác nhận nhận ca";
        btnReceive.style.opacity = "";
      }
    }

    // Status dưới nút
    if (stReceive) {
      if (checkedIn) {
        const t = checkedInTime ? String(checkedInTime) : "";
        stReceive.innerHTML = `Đã nhận ca ${t ? `<div style="color:#6b7280;font-size:12px;margin-top:2px;font-family: system-ui;">${t}</div>` : ""
          }`;
        stReceive.style.color = "#16a34a";
        stReceive.style.fontWeight = "800";
        stReceive.style.textAlign = "center";
      } else {
        stReceive.textContent = "Chưa nhận ca ❌";
        stReceive.style.color = "#dc2626";
        stReceive.style.fontWeight = "800";
        stReceive.style.textAlign = "center";
        stReceive.style.fontFamily = "system-ui";
      }
    }
  };

  const setReceiveDisabledMessage = (msg) => {
    if (box1) box1.textContent = msg;
    if (box2) box2.textContent = msg;

    if (btnReceive) {
      btnReceive.disabled = true;
      btnReceive.textContent = msg;
      btnReceive.style.opacity = "0.75";
    }

    if (stReceive) {
      stReceive.textContent = msg;
      stReceive.style.color = "#64748b";
      stReceive.style.fontWeight = "700";
      stReceive.style.textAlign = "center";
    }
  };

  let data = null;
  try {
    data = await apiGET("/api/employee/current-shift");
  } catch (e) {
    console.error("loadCurrentShift apiGET error:", e);
    data = null;
  }

  if (!data) {
    setReceiveDisabledMessage("Không đọc được dữ liệu ca.");
    return;
  }

  if (who && data.user) {
    who.textContent = `${data.user.fullName} (${data.user.username})`;
  }

  if (!data.shift) {
    window.__RECEIVE_SHIFT = null;
    window.__CURRENT_SHIFT = null;
    setReceiveDisabledMessage("Không có ca hôm nay.");
    return;
  }

  const sPrev = data.prevShift || null;       // ca trước
  const hPrev = data.prevHandover || null;    // giao ca trước
  const sCurr = data.shift;                   // ca hiện tại

  window.__RECEIVE_SHIFT = sCurr;
  window.__CURRENT_SHIFT = sCurr;

  const checkedIn = !!data.currentCheckin;
  const checkedInTime = data.currentCheckin?.checkinTime || "";
  setReceiveUI(checkedIn, checkedInTime);

  // =====================================================
  // 1) THÔNG TIN CA HIỆN TẠI HOẶC CA TRƯỚC (NHẬN CA)
  // =====================================================
  const showReceive = sPrev || sCurr;

  //  BỎ "Trạng thái" khỏi info-grid (vì đã đưa xuống dưới nút)
  const htmlReceive = `
    <div class="card-box">
      <div class="card-title">THÔNG TIN CA TRƯỚC</div>

      <div class="info-grid">
        <div class="info-label">Ngày:</div><div class="info-value">${showReceive.date}</div>
        <div class="info-label">Line:</div><div class="info-value">${showReceive.line}</div>
        <div class="info-label">Ca:</div><div class="info-value">${showReceive.shiftName}</div>
        <div class="info-label">Giờ:</div><div class="info-value">${showReceive.startTime} - ${showReceive.endTime}</div>
      </div>
    </div>
  `;

  let htmlPrevHandover = "";
  if (hPrev) {
    const insp = typeof hPrev.inspectionJson === "string"
      ? JSON.parse(hPrev.inspectionJson)
      : hPrev.inspectionJson;

    htmlPrevHandover = `
      <div class="card-box">
        <div class="card-title">NỘI DUNG</div>

        <div class="info-grid">
          <div class="info-label">Thời gian giao ca:</div>
          <div class="info-value">${hPrev.submittedAt}</div>

          <div class="info-label">Tình trạng:</div>
          <div class="info-value">${insp.giaoCaTinhTrang || ""}</div>

          <div class="info-label">Công việc đã bàn giao:</div>
          <div class="info-value">${insp.giaoCaCongViec || ""}</div>

          <div class="info-label">Tồn đọng:</div>
          <div class="info-value">${insp.giaoCaTonDong || ""}</div>
        </div>

        ${(() => {
        const items = Array.isArray(insp?.giaoCaBangMay || insp?.handoverItems)
          ? (insp.giaoCaBangMay || insp.handoverItems)
          : [];

        if (!items.length) return "";

        const rows = items.map(it => `
            <tr>
              <td>${it.line || ""}</td>
              <td>${it.cluster || ""}</td>
              <td>${it.machine || ""}</td>
              <td>${it.detail || ""}</td>
              <td>${it.status || ""}</td>
            </tr>
          `).join("");

        return `
            <div class="table-wrapper" style="margin-top:8px;">
              <table class="table-modern">
                <thead>
                  <tr>
                    <th style="width:90px;">Line</th>
                    <th>Cụm máy</th>
                    <th>Máy</th>
                    <th>Chi tiết máy</th>
                    <th>Tình trạng trong ca</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          `;
      })()}

        ${(() => {
        let photos = [];
        try { photos = JSON.parse(hPrev.photoPath); } catch { }

        if (!Array.isArray(photos) || photos.length === 0) return "";

        let html = `<div class="photo-album">`;
        photos.forEach(p => {
          html += `<img src="/${p}" onclick="openPopupPhotoViewer('/${p}')" alt="Ảnh giao ca">`;
        });
        html += `</div>`;
        return html;
      })()}
      </div>
    `;
  }

  async function loadTasksForReceive() {
    const box = document.getElementById("receiveTasksBox");
    if (!box) return;

    const res = await apiGET("/api/tasks/employee/current");
    const tasks = (res && Array.isArray(res.tasks)) ? res.tasks : [];

    if (!tasks.length) {
      box.innerHTML = `<li>Không có nhiệm vụ.</li>`;
      return;
    }

    box.innerHTML = tasks.map(t => `<li>${t.task || ""}</li>`).join("");
  }

  // =====================================================
  // 4) GÁN VÀO GIAO DIỆN
  // =====================================================
  if (box1) box1.innerHTML = htmlReceive + htmlPrevHandover;

  try {
    const box = document.getElementById('receiveTasksBox');
    if (box && !box.innerHTML.trim()) box.innerHTML = '<li class="text-muted">Đang tải nhiệm vụ...</li>';
  } catch { }

  loadTasksForReceive().catch(e => console.error('loadTasksForReceive:', e));
}
// =======================
// MAIN DATA: HANDOVER SHIFT (tách riêng)
// =======================
async function loadHandoverShift() {
  const data = await apiGET("/api/employee/handover-shift");
  const box2 = document.getElementById("handoverShiftInfo");

  const form = document.getElementById("handoverForm");
  const submitBtn = form?.querySelector('button[type="submit"], input[type="submit"]');

  if (!data) {
    box2.textContent = "Không đọc được dữ liệu ca giao.";
    window.__HANDOVER_SHIFT = null;
    if (form) form.classList.add("disabled");
    if (submitBtn) submitBtn.disabled = true;
    return;
  }

  if (!data.shift) {
    box2.textContent = data.message || "Không có ca cần giao.";
    window.__HANDOVER_SHIFT = null;
    if (form) form.classList.add("disabled");
    if (submitBtn) submitBtn.disabled = true;
    return;
  }

  const s = data.shift;
  window.__HANDOVER_SHIFT = s;
  const c = data.checkin || null;
  const checkinHtml = c?.checkinTime
    ? `<div class="shift-item">
         <div class="label">Nhận ca</div>
         <div class="value" style="color:#16a34a;font-weight:800;">Đã nhận </div>
         <div class="value" style="color:#6b7280;font-size:12px;">${c.checkinTime}</div>
       </div>`
    : `<div class="shift-item">
         <div class="label">Nhận ca</div>
         <div class="value" style="color:#16a34a;font-weight:800;">Đã nhận </div>
       </div>`;

  if (form) form.classList.remove("disabled");
  if (submitBtn) submitBtn.disabled = false;

  box2.innerHTML = `
    <div class="shift-row">
      <div class="shift-item">
        <div class="label">Ngày</div>
        <div class="value">${s.date}</div>
      </div>
      <div class="shift-item">
        <div class="label">Line</div>
        <div class="value">${s.line}</div>
      </div>
      <div class="shift-item">
        <div class="label">Ca</div>
        <div class="value">${s.shiftName}</div>
      </div>
      <div class="shift-item">
        <div class="label">Giờ</div>
        <div class="value">${s.startTime} - ${s.endTime}</div>
      </div>
      ${checkinHtml}
    </div>
  `;
}

async function refreshShiftStateAfterCheckin() {
  try {
    await loadCurrentShift();
  } catch (e) {
    console.error("refresh loadCurrentShift:", e);
  }

  try {
    await loadHandoverShift();
  } catch (e) {
    console.error("refresh loadHandoverShift:", e);
  }

  try {
    await loadTasksForHandover();
  } catch (e) {
    console.error("refresh loadTasksForHandover:", e);
  }

  try {
    updateTabsByShiftState?.();
  } catch (e) {
    console.error("updateTabsByShiftState:", e);
  }
}

function updateTabsByShiftState() {
  const tabReceive = document.querySelector('.tab-btn[data-tab="tab-receive"]');
  const tabHandover = document.querySelector('.tab-btn[data-tab="tab-handover"]');
  if (!tabReceive || !tabHandover) return;

  tabReceive.style.display = "inline-flex";
  tabHandover.style.display = "inline-flex";

  const hasHandover = !!window.__HANDOVER_SHIFT;

  tabReceive.style.opacity = hasHandover ? "0.78" : "1";
  tabReceive.style.filter = hasHandover ? "saturate(0.9)" : "";

  tabHandover.style.opacity = hasHandover ? "1" : "0.55";
  tabHandover.style.filter = hasHandover ? "" : "grayscale(0.1)";
}

// =======================
// MAIN UI: NHẬN CA — QR + geofence
// =======================
function initReceiveShift() {
  const locationBox = document.getElementById("receiveLocationText");
  const btnSubmit = document.getElementById("btnReceiveShift");
  const btnRefresh = document.getElementById("btnRefreshReceiveLocation");
  if (!btnSubmit) return;

  // helper: update map (Leaflet + iframe)
  async function refreshReceiveLocation() {
    if (!locationBox) throw new Error("Không tìm thấy ô hiển thị vị trí.");

    const resLoc = await applyFreshLocation(locationBox, { withAddress: false, addressMode: 'async', allowStale: true });

    if (!__receiveMap) {
      const st = initLeafletMap("receiveMap", resLoc.lat, resLoc.lon);
      if (st) {
        __receiveMap = st.map;
        __receiveMarker = st.marker;
        __receiveCircle = st.circle;
      }
    }

    updateLeafletMap(
      { map: __receiveMap, marker: __receiveMarker, circle: __receiveCircle },
      resLoc.lat,
      resLoc.lon,
      resLoc.accuracy || Number(locationBox.dataset.accuracy) || 0
    );

    updateGoogleMapIframe("receiveMapFrame", resLoc.lat, resLoc.lon);
    return resLoc;
  }

  // 1) Nút “Lấy vị trí lại”
  if (btnRefresh && locationBox) {
    btnRefresh.onclick = async () => {
      try {
        await refreshReceiveLocation();
      } catch (e) {
        console.error("refreshReceiveLocation:", e);
        locationBox.textContent = "Không lấy được vị trí. Hãy bật GPS rồi thử lại.";
        locationBox.dataset.valid = "false";
      }
    };
  }

  // 2) Submit nhận ca
  btnSubmit.onclick = async () => {
    //  chặn double submit
    if (btnSubmit.dataset.submitting === "1") return;

    // ===== Overlay helpers (tự tạo, không cần sửa HTML/CSS) =====
    const ensureLoadingStyle = () => {
      if (document.getElementById("ems-receive-style")) return;
      const st = document.createElement("style");
      st.id = "ems-receive-style";
      st.textContent = `
    @keyframes emsSpin { to { transform: rotate(360deg); } }
    #emsReceiveOverlay {
      position: fixed; inset: 0;
      background: rgba(0,0,0,.45);
      display: none;
      align-items: center; justify-content: center;
      z-index: 999999;
      backdrop-filter: blur(2px);
    }
    #emsReceiveOverlay.active { display: flex; }
    #emsReceiveOverlay .box {
      background: #fff;
      border-radius: 14px;
      padding: 18px 18px;
      width: min(360px, calc(100vw - 32px));
      text-align: center;
      box-shadow: 0 12px 30px rgba(0,0,0,.18);
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    #emsReceiveOverlay .spinner {
      width: 44px; height: 44px;
      border: 4px solid #e5e7eb;
      border-top-color: #2563eb;
      border-radius: 50%;
      margin: 0 auto 10px;
      animation: emsSpin .85s linear infinite;
    }
    #emsReceiveOverlay .icon {
      display:none;
      width: 46px; height: 46px;
      margin: 0 auto 10px;
      border-radius: 999px;
      background: #16a34a;
      color: #fff;
      font-size: 26px;
      line-height: 46px;
      font-weight: 900;
    }
    #emsReceiveOverlay.is-success .spinner { display:none; }
    #emsReceiveOverlay.is-success .icon { display:block; }
    #emsReceiveOverlay.is-error .spinner { display:none; }
    #emsReceiveOverlay.is-error .icon { display:block; background:#dc2626; }
    #emsReceiveOverlay .title { font-weight: 800; font-size: 15px; margin-bottom: 4px; }
    #emsReceiveOverlay .desc { font-size: 13px; color: #6b7280; }
    #emsReceiveOverlay .closeBtn{ width:100%; }
  `;
      document.head.appendChild(st);
    };

    const ensureLoadingEl = () => {
      let el = document.getElementById("emsReceiveOverlay");
      if (el) return el;
      el = document.createElement("div");
      el.id = "emsReceiveOverlay";
      el.innerHTML = `
    <div class="box">
      <div class="spinner"></div>
      <div class="icon">✓</div>
      <div class="title">Đang xử lý...</div>
      <div class="desc">Vui lòng chờ...</div>
      <button type="button" class="closeBtn" style="display:none;margin-top:12px;padding:10px 12px;border:0;border-radius:10px;background:#111827;color:#fff;font-weight:700;cursor:pointer;">
        Đóng
      </button>
    </div>
  `;
      document.body.appendChild(el);
      return el;
    };

    const hideOverlay = () => {
      const el = document.getElementById("emsReceiveOverlay");
      if (!el) return;
      el.classList.remove("active", "is-success", "is-error");
      el.style.pointerEvents = "";
    };

    const setOverlay = (mode, title, desc) => {
      ensureLoadingStyle();
      const el = ensureLoadingEl();
      const btn = el.querySelector(".closeBtn");
      const icon = el.querySelector(".icon");

      el.classList.remove("is-success", "is-error");

      if (mode === "success") {
        el.classList.add("is-success");
        if (icon) icon.textContent = "✓";
      } else if (mode === "error") {
        el.classList.add("is-error");
        if (icon) icon.textContent = "!";
      }

      el.querySelector(".title").textContent = title || "";
      el.querySelector(".desc").textContent = desc || "";
      el.classList.add("active");

      if (mode === "loading") {
        if (btn) btn.style.display = "none";
        el.style.pointerEvents = "none";
      } else {
        if (btn) btn.style.display = "block";
        el.style.pointerEvents = "auto";
        if (btn) btn.onclick = () => hideOverlay();
      }
    };

    // ===== Validate / gather data =====
    if (!window.__RECEIVE_SHIFT) {
      setOverlay("error", "Không có ca!", "Không tìm thấy ca để nhận. Bấm Đóng để quay lại.");
      return;
    }

    const photoEl = document.getElementById("receivePhoto");
    const photo = photoEl?.files?.[0] || null;

    if (photoEl && !photo) {
      setOverlay("error", "Thiếu ảnh nhận ca", "Bạn chưa chọn ảnh nhận ca. Bấm Đóng để chọn lại.");
      return;
    }

    if (!isGeoEnabled()) {
      setOverlay("error", "Vị trí đang tắt", "Bấm ‘Vị trí: Bật’ ở đầu trang để cho phép định vị, rồi thử lại.");
      return;
    }
    // ====== END INSERT ======
    // Nếu chưa có vị trí hợp lệ, thử refresh lại
    try {
      if (locationBox && locationBox.dataset.valid !== "true") {
        await refreshReceiveLocation();
      }
    } catch (e) { }

    if (!locationBox) {
      setOverlay("error", "Thiếu vị trí", "Không tìm thấy khối hiển thị vị trí. Bấm Đóng để thử lại.");
      return;
    }

    if (locationBox.dataset.valid !== "true") {
      setOverlay(
        "error",
        "Vị trí chưa hợp lệ",
        "Bạn không đứng trong khu vực nhà máy (hoặc chưa cấp quyền vị trí). Bấm Đóng để thử lại."
      );
      return;
    }

    const fd = new FormData();
    fd.append("shiftId", __RECEIVE_SHIFT.shiftId);
    fd.append("date", __RECEIVE_SHIFT.date);
    fd.append("lat", locationBox.dataset.lat || "");
    fd.append("lon", locationBox.dataset.lon || "");
    if (locationBox.dataset.address) fd.append("address", locationBox.dataset.address);
    if (locationBox.dataset.accuracy) fd.append("accuracy", locationBox.dataset.accuracy);
    if (photo) fd.append("photo", photo);

    // ===== Start submit =====
    btnSubmit.dataset.submitting = "1";
    setOverlay("loading", "Đang lưu nhận ca...", "Vui lòng chờ, đừng bấm nhiều lần.");

    btnSubmit.disabled = true;
    btnSubmit.dataset.oldText = btnSubmit.textContent || "";
    if (btnSubmit.tagName.toLowerCase() === "button") btnSubmit.textContent = "Đang lưu...";
    btnSubmit.style.opacity = "0.75";
    btnSubmit.style.pointerEvents = "none";

    try {
      const res = await apiPOST("/api/employee/checkin", fd);
      if (!res || !res.ok) throw new Error(res?.message || "Nhận ca lỗi.");

      // reload toàn bộ state từ backend
      await refreshShiftStateAfterCheckin();

      // mở form giao ca
      const f = document.getElementById("handoverForm");
      if (f) f.classList.remove("disabled");

      // chuyển sang tab giao ca
      try {
        if (typeof window.__handoverNavigate === "function") {
          await window.__handoverNavigate("handover", { push: true });
        } else {
          document.querySelector('.tab-btn[data-tab="tab-handover"]')?.click();
        }
      } catch (e) {
        console.error("switch to handover tab:", e);
      }

      setTimeout(() => {
        startHandoverCam();
      }, 300);

      setOverlay("success", "Nhận ca thành công", "Hệ thống đã cập nhật ca cần giao.");
      setTimeout(() => hideOverlay(), 900);
      return;
    } catch (err) {
      console.error("receive submit error:", err);
      setOverlay("error", "Nhận ca thất bại", err?.message || "Có lỗi xảy ra khi nhận ca. Bấm Đóng để thử lại.");
    } finally {
      //  mở khóa nút (nhưng KHÔNG tắt overlay)
      btnSubmit.dataset.submitting = "";
      btnSubmit.disabled = false;
      btnSubmit.style.opacity = "";
      btnSubmit.style.pointerEvents = "";
      if (btnSubmit.tagName.toLowerCase() === "button") {
        btnSubmit.textContent = btnSubmit.dataset.oldText || "Xác nhận nhận ca";
      }
      delete btnSubmit.dataset.oldText;
    }
  };
}

// =======================
// MAIN UI: GIAO CA
// =======================
function initHandover() {
  const form = document.getElementById("handoverForm");

  const btnGetLoc = document.getElementById("btnGetHandoverLocation");
  const locBox = document.getElementById("handoverLocationText");
  const vCam = document.getElementById("handoverCam");
  const cShot = document.getElementById("handoverCanvas");
  const btnSnap = document.getElementById("btnSnap");
  const btnPickFromDevice = document.getElementById("btnPickFromDevice");
  const handoverUpload = document.getElementById("handoverUpload");
  const btnOpenCamera = document.getElementById("btnOpenCamera");
  const btnCloseCamera = document.getElementById("btnCloseCamera");
  const cameraBox = document.getElementById("handoverCameraBox");

  if (!form) return;
  // ===== Overlay dùng riêng cho tab GIAO CA =====
  const ensureLoadingStyle = () => {
    if (document.getElementById("ems-handover-style")) return;
    const st = document.createElement("style");
    st.id = "ems-handover-style";
    st.textContent = `
    @keyframes emsSpin { to { transform: rotate(360deg); } }
    #emsHandoverOverlay {
      position: fixed; inset: 0;
      background: rgba(0,0,0,.45);
      display: none;
      align-items: center; justify-content: center;
      z-index: 999999;
      backdrop-filter: blur(2px);
    }
    #emsHandoverOverlay.active { display: flex; }
    #emsHandoverOverlay .box {
      background: #fff;
      border-radius: 14px;
      padding: 18px 18px;
      width: min(340px, calc(100vw - 32px));
      text-align: center;
      box-shadow: 0 12px 30px rgba(0,0,0,.18);
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    #emsHandoverOverlay .spinner {
      width: 44px; height: 44px;
      border: 4px solid #e5e7eb;
      border-top-color: #2563eb;
      border-radius: 50%;
      margin: 0 auto 10px;
      animation: emsSpin .85s linear infinite;
    }
    #emsHandoverOverlay .icon {
      display:none;
      width: 46px; height: 46px;
      margin: 0 auto 10px;
      border-radius: 999px;
      background: #16a34a;
      color: #fff;
      font-size: 26px;
      line-height: 46px;
      font-weight: 900;
    }
    #emsHandoverOverlay.is-success .spinner { display:none; }
    #emsHandoverOverlay.is-success .icon { display:block; }
    #emsHandoverOverlay.is-error .spinner { display:none; }
    #emsHandoverOverlay.is-error .icon { display:block; background:#dc2626; }
    #emsHandoverOverlay .title { font-weight: 800; font-size: 15px; margin-bottom: 4px; }
    #emsHandoverOverlay .desc { font-size: 13px; color: #6b7280; }
  `;
    document.head.appendChild(st);
  };

  const ensureLoadingEl = () => {
    let el = document.getElementById("emsHandoverOverlay");
    if (el) return el;
    el = document.createElement("div");
    el.id = "emsHandoverOverlay";
    el.innerHTML = `
    <div class="box">
      <div class="spinner"></div>
      <div class="icon">✓</div>
      <div class="title">Đang xử lý...</div>
      <div class="desc">Vui lòng chờ...</div>
    </div>
  `;
    document.body.appendChild(el);
    return el;
  };

  const showOverlay = (mode, title, desc) => {
    ensureLoadingStyle();
    const el = ensureLoadingEl();

    // reset trạng thái trước (tránh giữ class cũ)
    el.classList.remove("is-success", "is-error");

    if (mode === "success") el.classList.add("is-success");
    if (mode === "error") el.classList.add("is-error");

    el.querySelector(".title").textContent = title || "";
    el.querySelector(".desc").textContent = desc || "";
    el.classList.add("active");
  };

  const hideOverlay = () => {
    const el = document.getElementById("emsHandoverOverlay");
    if (!el) return;
    el.classList.remove("active", "is-success", "is-error");
  };

  try {
    // =============================
    //  A) BẢNG BÀN GIAO (Dropdown CỤM → MÁY CON)
    // =============================
    const table = document.getElementById("handoverItemsTable");
    const tbody = table ? table.querySelector("tbody") : null;
    const btnAdd = document.getElementById("btnAddHandoverRow");

    const tasksContainer = document.getElementById("handoverNewTasks");
    const btnAddTask = document.getElementById("btnAddHandoverTask");

    function addHandoverTaskRow(prefillText = "") {
      if (!tasksContainer) return;

      const row = document.createElement("div");
      row.className = "task-row";
      row.style.display = "flex";
      row.style.gap = "8px";
      row.style.marginBottom = "4px";

      const input = document.createElement("input");
      input.type = "text";
      input.className = "input handover-task-input";
      input.placeholder = "Nhập công việc cần bàn giao";
      input.value = prefillText;

      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "btn btn-danger";
      btnDel.textContent = "x";
      btnDel.onclick = () => row.remove();

      row.appendChild(input);
      row.appendChild(btnDel);
      tasksContainer.appendChild(row);
    }

    function collectHandoverTasks() {
      if (!tasksContainer) return [];
      return Array.from(tasksContainer.querySelectorAll(".handover-task-input"))
        .map(i => i.value.trim())
        .filter(Boolean);
    }

    if (tasksContainer && tasksContainer.children.length === 0) {
      addHandoverTaskRow();
    }
    if (btnAddTask) {
      btnAddTask.onclick = () => addHandoverTaskRow();
    }

    // Tạo danh sách máy con dựa trên cụm
    function fillMachineOptions(machineEl, cluster) {
      machineEl.innerHTML = `<option value="">-- Chọn máy --</option>`;
      if (!cluster || !window.MACHINE_CLUSTERS[cluster]) return;

      const machines = Object.keys(window.MACHINE_CLUSTERS[cluster]);
      machines.forEach(m => {
        const op = document.createElement("option");
        op.value = m;
        op.textContent = m;
        machineEl.appendChild(op);
      });
    }

    function fillDetailOptions(detailEl, cluster, machine) {
      detailEl.innerHTML = `<option value="">-- Chọn chi tiết --</option>`;
      if (!cluster || !machine) return;

      const details = window.MACHINE_CLUSTERS?.[cluster]?.[machine] || [];
      details.forEach(d => {
        const op = document.createElement("option");
        op.value = d;
        op.textContent = d;
        detailEl.appendChild(op);
      });
    }

    // Tạo 1 dòng mới
    function addHandoverRow(prefill = {}) {
      const tr = document.createElement("tr");
      // ===== CỘT LINE =====
      const tdLine = document.createElement("td");
      const lineEl = document.createElement("select");
      lineEl.className = "input cell-line";

      const lines = Array.isArray(window.__USER_LINES) ? window.__USER_LINES : [];
      lineEl.innerHTML = `<option value="">-- Line --</option>` + lines
        .map(l => `<option value="${l}">${l}</option>`)
        .join("");

      lineEl.value = (prefill.line || window.__HANDOVER_SHIFT?.line || window.__RECEIVE_SHIFT?.line || "").toString();

      tdLine.appendChild(lineEl);
      tr.appendChild(tdLine);

      // ===== CỘT 1: CỤM MÁY =====
      const tdCluster = document.createElement("td");
      const clusterEl = document.createElement("select");
      clusterEl.className = "input cell-cluster";

      clusterEl.innerHTML =
        `<option value="">-- Chọn cụm máy --</option>` +
        Object.keys(window.MACHINE_CLUSTERS)
          .map(c => `<option value="${c}">${c}</option>`)
          .join("");

      if (prefill.cluster) clusterEl.value = prefill.cluster;
      tdCluster.appendChild(clusterEl);

      // ===== CỘT 2: MÁY =====
      const tdMachine = document.createElement("td");
      const machineEl = document.createElement("select");
      machineEl.className = "input cell-machine";

      function fillMachineOptionsInner() {
        machineEl.innerHTML = `<option value="">-- Chọn máy --</option>`;
        const cluster = clusterEl.value;

        if (!cluster || !window.MACHINE_CLUSTERS[cluster]) return;

        Object.keys(window.MACHINE_CLUSTERS[cluster]).forEach(machine => {
          const op = document.createElement("option");
          op.value = machine;
          op.textContent = machine;
          machineEl.appendChild(op);
        });
      }

      fillMachineOptionsInner();

      if (prefill.machine) machineEl.value = prefill.machine;
      tdMachine.appendChild(machineEl);

      // Update máy khi đổi cụm
      clusterEl.onchange = () => {
        fillMachineOptionsInner();
        fillDetailOptionsInner();
      };

      // ===== CỘT 3: CHI TIẾT MÁY =====
      const tdDetail = document.createElement("td");
      const detailEl = document.createElement("select");
      detailEl.className = "input cell-detail";

      function fillDetailOptionsInner() {
        detailEl.innerHTML = `<option value="">-- Chọn chi tiết máy --</option>`;
        const cluster = clusterEl.value;
        const machine = machineEl.value;

        if (!cluster || !machine) return;

        const details = window.MACHINE_CLUSTERS[cluster]?.[machine] || [];

        details.forEach(d => {
          const op = document.createElement("option");
          op.value = d;
          op.textContent = d;
          detailEl.appendChild(op);
        });
      }

      fillDetailOptionsInner();

      if (prefill.detail) detailEl.value = prefill.detail;
      tdDetail.appendChild(detailEl);

      // Update chi tiết khi đổi máy
      machineEl.onchange = () => {
        fillDetailOptionsInner();
      };

      // ===== CỘT 4: TÌNH TRẠNG =====
      const tdStatus = document.createElement("td");
      const statusEl = document.createElement("input");
      statusEl.type = "text";
      statusEl.className = "input cell-status";
      statusEl.placeholder = "Tình trạng cuối ca";
      if (prefill.status) statusEl.value = prefill.status;
      tdStatus.appendChild(statusEl);

      // ===== CỘT 5: XÓA =====
      const tdDel = document.createElement("td");
      tdDel.style.textAlign = "center";
      const btnDel = document.createElement("button");
      btnDel.className = "btn btn-danger";
      btnDel.textContent = "x";
      btnDel.onclick = () => tr.remove();
      tdDel.appendChild(btnDel);

      // Gắn các cột vào dòng
      tr.appendChild(tdCluster);
      tr.appendChild(tdMachine);
      tr.appendChild(tdDetail);
      tr.appendChild(tdStatus);
      tr.appendChild(tdDel);

      tbody.appendChild(tr);
    }

    loadTasksForHandover();

    // Thu thập dữ liệu của bảng
    function collectHandoverItems() {
      if (!tbody) return [];
      return Array.from(tbody.querySelectorAll("tr"))
        .map(tr => ({
          line: tr.querySelector(".cell-line")?.value || "",
          cluster: tr.querySelector(".cell-cluster")?.value || "",
          machine: tr.querySelector(".cell-machine")?.value || "",
          detail: tr.querySelector(".cell-detail")?.value || "",
          status: tr.querySelector(".cell-status")?.value.trim() || ""
        }))
        .filter(row => row.line || row.cluster || row.machine || row.detail || row.status);

    }

    // Tạo dòng đầu tiên mặc định
    (async () => {
      await loadMyLines();

      if (tbody && tbody.children.length === 0) addHandoverRow();
    })();

    if (btnAdd) btnAdd.onclick = () => addHandoverRow();

    // =============================
    //  B) GPS
    // =============================
    if (btnGetLoc) {
      btnGetLoc.onclick = async () => {
        try {
          const resLoc = await applyFreshLocation(locBox, true);
          const { lat, lon, address, accuracy } = resLoc;

          document.getElementById("handoverLat").value = lat;
          document.getElementById("handoverLon").value = lon;

          if (!__handoverMap) {
            const st = initLeafletMap("handoverMap", lat, lon);
            if (st) {
              __handoverMap = st.map;
              __handoverMarker = st.marker;
              __handoverCircle = st.circle;
            }
          }

          updateLeafletMap(
            { map: __handoverMap, marker: __handoverMarker, circle: __handoverCircle },
            lat,
            lon,
            accuracy || Number(locBox.dataset.accuracy) || 0
          );

          // Update Google Maps iframe
          updateGoogleMapIframe("handoverMapFrame", lat, lon);

          if (address) locBox.dataset.address = address;
        } catch (e) {
          locBox.textContent = "Lỗi định vị: " + (e.message || e);
        }
      };
    }

    // =============================
    //  C) CHỤP NHIỀU ẢNH + timestamp + toạ độ
    // =============================
    if (btnSnap) {
      btnSnap.onclick = async () => {
        if (!__handoverStream) await startHandoverCam();
        if (!vCam.videoWidth || !vCam.videoHeight) await new Promise(r => setTimeout(r, 200));

        const w = vCam.videoWidth || 1280, h = vCam.videoHeight || 720;
        cShot.width = w; cShot.height = h;

        const ctx = cShot.getContext("2d");
        ctx.drawImage(vCam, 0, 0, w, h);

        const now = new Date();
        const z = n => String(n).padStart(2, "0");
        const stamp = `${now.getFullYear()}-${z(now.getMonth() + 1)}-${z(now.getDate())} `
          + `${z(now.getHours())}:${z(now.getMinutes())}:${z(now.getSeconds())}`;

        const lat = document.getElementById("handoverLat").value || "";
        const lon = document.getElementById("handoverLon").value || "";
        const line2 = (lat && lon) ? `Lat: ${Number(lat).toFixed(6)}  Lon: ${Number(lon).toFixed(6)}` : "";

        if (!lat || !lon) {
          showOverlay("error", "Thiếu vị trí", "Bạn chưa lấy vị trí giao ca. Hãy bấm “Lấy vị trí” rồi thử lại.");
          await new Promise((r) => setTimeout(r, 1600));
          hideOverlay();
          return;
        }
        const pad = 16, barH = line2 ? 100 : 70;
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = "#fff";
        ctx.font = Math.round(w * 0.03) + "px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText(stamp, pad, h - barH / 2);
        if (line2) ctx.fillText(line2, pad + 380, h - barH / 2);

        cShot.toBlob(b => { if (b) addPhotoToGallery(b); }, "image/jpeg", 0.92);
      };
    }
    // 1) BẤM VÙNG "TẢI ẢNH" → mở file picker
    if (btnPickFromDevice && handoverUpload) {
      btnPickFromDevice.onclick = () => handoverUpload.click();

      handoverUpload.onchange = () => {
        const files = Array.from(handoverUpload.files || []);
        if (!files.length) return;

        files.forEach(f => {
          // f là File => dùng như blob luôn được
          addPhotoToGallery(f);
        });

        // reset để lần sau chọn lại cùng file vẫn trigger onchange
        handoverUpload.value = "";
      };
    }
    // 2) BẤM VÙNG "CHỤP ẢNH" → mở camera
    if (btnOpenCamera && cameraBox) {
      btnOpenCamera.onclick = async () => {
        cameraBox.style.display = "block";
        await startHandoverCam();
      };
    }

    // Đóng camera
    if (btnCloseCamera && cameraBox) {
      btnCloseCamera.onclick = () => {
        cameraBox.style.display = "none";
        stopHandoverCam();
      };
    }

    // =============================
    //  D) SUBMIT FORM GIAO CA
    // =============================
    form.onsubmit = async (e) => {
      e.preventDefault();

      if (form.dataset.submitting === "1") return;

      const submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');

      const hs = window.__HANDOVER_SHIFT;
      if (!hs || !hs.shiftId || !hs.date) {
        showOverlay("error", "Giao ca thất bại", "Không có ca cần giao hợp lệ. Hãy tải lại hoặc nhận ca trước.");
        await new Promise((r) => setTimeout(r, 1600));
        hideOverlay();
        return;
      }

      if (!__photos.length) {
        showOverlay("error", "Giao ca thất bại", "Chưa chụp ảnh giao ca!");
        await new Promise((r) => setTimeout(r, 1400));
        hideOverlay();
        return;
      }

      const latInput = document.getElementById("handoverLat");
      const lonInput = document.getElementById("handoverLon");

      if (!isGeoEnabled()) {
        showOverlay(
          "error",
          "Không lấy được vị trí",
          "Hãy bật GPS/cho phép định vị (nút 'Vị trí: Bật' ở đầu trang) rồi thử lại."
        );
        await new Promise((r) => setTimeout(r, 1600));
        hideOverlay();
        return;
      }

      let loc;
      try {
        const now = Date.now();
        const cached = lastGoodLocation && (now - lastGoodLocation.timestamp) < 20000
          ? (() => {
            const f = fence(lastGoodLocation.lat, lastGoodLocation.lon);
            return {
              lat: lastGoodLocation.lat,
              lon: lastGoodLocation.lon,
              accuracy: lastGoodLocation.accuracy || 0,
              address: locBox?.dataset?.address || "",
              within: !!f.within,
              distance: f.distance,
            };
          })()
          : null;

        if (cached?.within) {
          loc = cached;
        } else {
          showOverlay("loading", "Đang lấy vị trí...", "Vui lòng bật GPS/cho phép định vị.");
          loc = await applyFreshLocation(locBox, {
            withAddress: true,
            addressMode: "async",
            allowStale: true,
          });
          hideOverlay();
        }
      } catch (err) {
        showOverlay("error", "Không lấy được vị trí", err?.message || "Hãy bật GPS rồi thử lại.");
        await new Promise((r) => setTimeout(r, 1600));
        hideOverlay();
        return;
      }

      if (!loc?.within) {
        showOverlay(
          "error",
          "Chưa thể giao ca",
          "Bạn phải ở TRONG khu vực nhà máy để giao ca. Vui lòng di chuyển vào khu vực rồi thử lại."
        );
        await new Promise((r) => setTimeout(r, 1800));
        hideOverlay();
        return;
      }

      const lat = String(loc.lat ?? "").trim();
      const lon = String(loc.lon ?? "").trim();

      if (!lat || !lon) {
        showOverlay("error", "Không lấy được vị trí", "Vui lòng thử lại.");
        await new Promise((r) => setTimeout(r, 1600));
        hideOverlay();
        return;
      }

      if (latInput) latInput.value = lat;
      if (lonInput) lonInput.value = lon;

      if (loc?.address) locBox.dataset.address = loc.address;

      const items = collectHandoverItems();
      const handoverTasks = collectHandoverTasks();

      const f = form;
      const inspection = {
        nhanCaNoiDung: f.nhancaNoidung?.value || "",
        nhan3H: !!f.nhan3H?.checked,
        nhan5S: !!f.nhan5S?.checked,
        nhanCCDC: !!f.nhanCCDC?.checked,
        nhanBHLD: !!f.nhanBHLD?.checked,

        trongCaSuCo: f.trongCaSuCo?.value || "",

        giaoCaTinhTrang: f.giaoCaTinhTrang?.value || "",
        giaoCaCongViec: handoverTasks,
        giaoCaTonDong: f.giaoCaTonDong?.value || "",

        handoverItems: items,
      };

      form.dataset.submitting = "1";
      showOverlay("loading", "Đang lưu giao ca...", "Vui lòng chờ, đừng bấm Submit nhiều lần.");

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.oldText = submitBtn.textContent || "";
        if (submitBtn.tagName.toLowerCase() === "button") submitBtn.textContent = "Đang lưu...";
        submitBtn.style.opacity = "0.75";
        submitBtn.style.pointerEvents = "none";
      }

      try {
        const fd = new FormData();
        fd.append("shiftId", String(hs.shiftId));
        fd.append("date", String(hs.date));
        fd.append("inspectionJson", JSON.stringify(inspection));
        fd.append("lat", document.getElementById("handoverLat")?.value || "");
        fd.append("lon", document.getElementById("handoverLon")?.value || "");
        if (locBox?.dataset?.address) fd.append("address", locBox.dataset.address);

        __photos.forEach((p, i) => {
          const filename = `handover_${i + 1}_${Date.now()}.jpg`;
          if (i === 0) fd.append("photo", p.blob, filename);
          else fd.append("photos", p.blob, filename);
        });

        const res = await apiPOST("/api/employee/handovers", fd);
        if (!res || !res.ok) throw new Error(res?.message || "Giao ca lỗi.");

        const taskStates = [...document.querySelectorAll("#handoverTasksBox input")].map((c) => ({
          id: c.dataset.id,
          isDone: c.checked,
        }));

        const finalizeTaskRes = await fetch("/api/tasks/employee/handover/finalize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            date: hs?.date,
            shiftId: hs?.shiftId,
            taskStates,
            handoverTasks,
          }),
        });

        const finalizeTaskJson = await finalizeTaskRes.json().catch(() => null);
        if (!finalizeTaskRes.ok || !finalizeTaskJson?.ok) {
          throw new Error(finalizeTaskJson?.message || "Hoàn tất nhiệm vụ giao ca lỗi.");
        }

        window.__HANDOVER_SHIFT = null;

        const refreshResults = await Promise.allSettled([
          loadCurrentShift(),
          loadHandoverShift(),
          loadTasksForHandover(),
          loadHistory()
        ]);

        refreshResults.forEach((r, idx) => {
          if (r.status === "rejected") {
            console.error("post-handover refresh failed:", idx, r.reason);
          }
        });

        try {
          updateTabsByShiftState?.();
        } catch (e) {
          console.error("updateTabsByShiftState after handover:", e);
        }

        form.reset();
        clearGallery();

        showOverlay("success", "Giao ca thành công!", "Dữ liệu đã được lưu.");
        await new Promise((r) => setTimeout(r, 1000));
      } catch (err) {
        console.error("handover submit error:", err);
        showOverlay("error", "Giao ca thất bại", err?.message || "Có lỗi xảy ra khi giao ca.");
        await new Promise((r) => setTimeout(r, 1800));
      } finally {
        hideOverlay();
        form.dataset.submitting = "";

        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.style.opacity = "";
          submitBtn.style.pointerEvents = "";
          if (submitBtn.tagName.toLowerCase() === "button") {
            submitBtn.textContent = submitBtn.dataset.oldText || "✔ Gửi biểu mẫu giao ca";
          }
          delete submitBtn.dataset.oldText;
        }
      }
    };

  } catch (err) {
    console.error(err);
    alert("Có lỗi khi giao ca. Vui lòng thử lại!");
  } finally {
    // setLoading(false);
    // __SUBMITTING = false;
  }
}

async function loadTasksForHandover() {
  const hs = window.__HANDOVER_SHIFT;
  const qs =
    hs?.date && hs?.shiftId
      ? `?date=${encodeURIComponent(hs.date)}&shiftId=${encodeURIComponent(hs.shiftId)}`
      : "";

  const res = await apiGET(`/api/tasks/employee/handover${qs}`);

  const box = document.getElementById("handoverTasksBox");
  if (!box) return;

  const tasks = Array.isArray(res)
    ? res
    : (res && Array.isArray(res.tasks) ? res.tasks : []);

  const fmtTaskTime = (v) => {
    const s = String(v || "").trim();
    if (!s) return "";
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return s;
    const [, yyyy, mm, dd, hh, mi, ss] = m;
    return `${hh}:${mi}${ss ? ":" + ss : ""} ${dd}/${mm}/${yyyy}`;
  };

  if (!tasks.length) {
    box.innerHTML = `<div class="task-item task-item-empty">Không có nhiệm vụ.</div>`;
    return;
  }

  box.innerHTML = tasks
    .map((t) => {
      const timeText = fmtTaskTime(t.createdAt || "");
      return `
        <label class="task-item task-item-single">
          <input
            type="checkbox"
            data-id="${t.id ?? ""}"
            ${String(t.isDone).toUpperCase() === "TRUE" ? "checked" : ""}
          >
          <span class="task-text">${t.task ?? ""}</span>
          <span class="task-time">${timeText ? `Giao lúc: ${timeText}` : ""}</span>
        </label>
      `;
    })
    .join("");
}

// =======================
// MAIN DATA: LỊCH TUẦN
// =======================
async function loadSchedule() {
  const data = await apiGET("/api/employee/schedule");
  const weekText = document.getElementById("scheduleWeekText");
  const tbody = document.querySelector("#scheduleTable tbody");
  if (!tbody) return;

  tbody.innerHTML = "";
  if (!data || !data.items) { if (weekText) weekText.textContent = ""; return; }

  if (weekText && data.weekLabel) weekText.textContent = data.weekLabel;
  data.items.forEach(r => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${r.date}</td><td>${r.shiftId}</td><td>${r.line}</td>`;
    tbody.appendChild(tr);
  });
}

// =======================
// MAIN DATA: LỊCH SỬ GIAO CA
// =======================
async function loadHistory() {
  const data = await apiGET("/api/employee/history");
  const tbody = document.querySelector("#historyTable tbody");
  if (!tbody) return;

  tbody.innerHTML = "";
  if (!data || !data.items) return;

  data.items.forEach(r => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${r.date}</td>
      <td>${r.shiftId}</td>
      <td>${r.submittedAt}</td>
    `;

    tr.style.cursor = "pointer";
    //  mở theo id để không lẫn line
    tr.onclick = () => openHandoverDetail(r.id);

    tbody.appendChild(tr);
  });
}

function escapeHtmlText(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatMultilineText(s) {
  return escapeHtmlText(s).replace(/\r\n|\r|\n/g, "<br>");
}

function parseInspectionObject(v) {
  if (!v) return {};
  if (typeof v === "string") {
    try {
      const obj = JSON.parse(v);
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }
  return (typeof v === "object") ? v : {};
}

// Popup Function
async function openHandoverDetail(handoverId) {
  const box = document.getElementById("handoverDetailBox");
  const content = document.getElementById("handoverDetailContent");
  if (!box || !content) return;

  content.innerHTML = "Đang tải...";
  box.style.display = "flex";

  try {
    //  1) lấy detail theo id
    const detail = await apiGET(`/api/employee/handover/detail?id=${encodeURIComponent(handoverId)}`);

    if (!detail || !detail.ok) {
      content.innerHTML = detail?.message || "Không lấy được dữ liệu!";
      return;
    }

    // 2) Lấy nhiệm vụ theo đúng bản ghi lịch sử giao ca
    const taskRes = await apiGET(
      `/api/employee/handover/tasks?handoverId=${encodeURIComponent(handoverId)}`
    );

    const insp = parseInspectionObject(detail.inspection);
    const photos = Array.isArray(detail.photos) ? detail.photos : [];
    const tasks = (taskRes && taskRes.ok && Array.isArray(taskRes.tasks)) ? taskRes.tasks : [];

    // ============================
    // PHÂN LOẠI NHIỆM VỤ (3 PHẦN)
    // ============================
    const supervisorTasks = tasks.filter(
      t => String(t.carryToNext || "").toUpperCase() !== "TRUE"
    );

    const handedTasks = tasks.filter(
      t => String(t.carryToNext || "").toUpperCase() === "TRUE"
    );

    const handedUnfinishedTasks = handedTasks.filter(
      t => String(t.isDone || "").toUpperCase() !== "TRUE"
    );

    // ============================
    // BẮT ĐẦU BUILD HTML
    // ============================
    let html = `
      <div style="
        padding: 4px 0 12px;
        font-family: 'Segoe UI', Tahoma, sans-serif;
        color: #2d3436;
        line-height: 1.5;
      ">

        <div style="
          font-size: 20px;
          font-weight: 700;
          margin-bottom: 10px;
          color: #0984e3;
          display:flex;
          align-items:center;
        ">
          <span style="font-size:22px; margin-right:8px;">📋</span>
          Chi tiết giao ca
        </div>

        <div style="
          background:#ffffff;
          border-radius:10px;
          padding:12px 16px;
          border:1px solid #e0e0e0;
          margin-bottom:14px;
          box-shadow:0 2px 5px rgba(0,0,0,0.04);
        ">
          <div style="font-weight:600; margin-bottom:6px; color:#2d3436;">📅 Thông tin ca</div>

          <div style="margin-left:4px; font-size:14px;">
            <p><b>Ngày:</b> ${detail.date}</p>
            <p><b>Ca:</b> ${detail.shiftId}</p>
            <p><b>Giao ca lúc:</b> ${detail.submittedAt || ""}</p>
          </div>
        </div>
    `;

    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:12px 16px;
        border:1px solid #e0e0e0;
        margin-bottom:14px;
        box-shadow:0 2px 5px rgba(0,0,0,0.04);
      ">
        <div style="font-weight:600; margin-bottom:6px; color:#2d3436;">
          📑 Toàn bộ nội dung báo cáo ca
        </div>
        <div style="margin-left:4px; font-size:14px;">
    `;

    const fields = [
      ["nhanCaNoiDung", "Nội dung khi nhận ca"],
      ["nhan3H", "3H"],
      ["nhan5S", "5S"],
      ["nhanCCDC", "CCDC"],
      ["nhanBHLD", "BHLD"],
      ["trongCaSuCo", "Sự cố trong ca"],
      ["giaoCaTinhTrang", "Tình trạng chung cuối ca"],
      ["giaoCaCongViec", "Công việc trong ca"],
      ["giaoCaTonDong", "Vấn đề tồn đọng"]
    ];

    let hasField = false;
    fields.forEach(([key, label]) => {
      if (key === "nhan3H" || key === "nhan5S" || key === "nhanCCDC" || key === "nhanBHLD") {
        // tương thích dữ liệu cũ: nhanA3H -> nhan3H
        const v = (key === "nhan3H")
          ? !!(insp?.nhan3H ?? insp?.nhanA3H)
          : !!insp?.[key];

        html += `<p><b>${label}:</b> ${v ? "✔" : "✖"}</p>`;
        hasField = true;
        return;
      }

      if (insp && insp[key]) {
        hasField = true;
        html += `<p style="margin:0 0 10px 0;"><b>${label}:</b> <span style="white-space:pre-wrap;word-break:break-word;">${formatMultilineText(insp[key])}</span></p>`;
      }
    });
    if (!hasField) {
      html += `<p style="color:#636e72;">Không có dữ liệu chi tiết.</p>`;
    }
    html += `
        </div>
      </div>
    `;

    const items = Array.isArray(insp.handoverItems) ? insp.handoverItems : [];
    if (items.length) {
      html += `
        <div style="
          background:#ffffff;
          border-radius:10px;
          padding:12px 16px;
          border:1px solid #e0e0e0;
          margin-bottom:14px;
          box-shadow:0 2px 5px rgba(0,0,0,0.04);
        ">
          <div style="font-weight:600; margin-bottom:6px; color:#2d3436;">
            🛠 Bàn giao máy / thiết bị
          </div>
          <div class="table-wrapper" style="margin-top:4px;">
            <table class="table-modern" style="font-size:13px;">
              <thead>
                <tr>
                  <th>Cụm máy</th>
                  <th>Máy</th>
                  <th>Chi tiết</th>
                  <th>Tình trạng cuối ca</th>
                </tr>
              </thead>
              <tbody>
      `;

      items.forEach(it => {
        html += `
          <tr>
            <td>${it.cluster || ""}</td>
            <td>${it.machine || ""}</td>
            <td>${it.detail || ""}</td>
            <td>${it.status || ""}</td>
          </tr>
        `;
      });

      html += `
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (photos.length) {
      html += `
        <div style="
          background:#ffffff;
          border-radius:10px;
          padding:12px 16px;
          border:1px solid #e0e0e0;
          margin-bottom:14px;
          box-shadow:0 2px 5px rgba(0,0,0,0.04);
        ">
          <div style="font-weight:600; margin-bottom:6px; color:#2d3436;">
            📷 Ảnh giao ca
          </div>
          <div class="photo-album" style="display:flex;flex-wrap:wrap;gap:8px;">
      `;

      photos.forEach(p => {
        const src = p.startsWith("/") ? p : "/" + p;
        html += `
          <img
            src="${src}"
            alt="Ảnh giao ca"
            style="max-width:120px;max-height:90px;object-fit:cover;border-radius:6px;cursor:pointer;border:1px solid #e5e7eb;"
            onclick="openPopupPhotoViewer('${src}')"
          >
        `;
      });

      html += `
          </div>
        </div>
      `;
    }

    if (tasks.length > 0) {
      html += `
  <div style="max-width:100%;">
    <table
      class="table-modern"
      style="
        width:100%;
        max-width:100%;
        min-width:0;
        table-layout:fixed;
        border-collapse:collapse;
      "
    >
      <thead>
        <tr>
          <th style="width:55%; padding:4px 6px; text-align:center; word-break:break-word; white-space:normal;">
            Nhiệm vụ
          </th>
          <th style="width:20%; padding:4px 6px; text-align:center; word-break:break-word; white-space:normal;">
            Hoàn thành?
          </th>
        </tr>
      </thead>
      <tbody>
`;

      tasks.forEach(t => {
        const done = String(t.isDone || "").toUpperCase() === "TRUE";

        html += `
                <tr>
                  <td style="text-align:center;padding:4px 6px; word-break:break-word; white-space:normal;">
                    ${t.task}
                  </td>
                  <td style="text-align:center;padding:4px 6px; white-space:nowrap;">
                    ${done ? "✔ Hoàn thành" : "⏳ Chưa hoàn thành"}
                  </td>
                </tr>
                `;
      });

      html += `
            </tbody>
          </table>
        </div>
      `;
    }

    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:12px 16px;
        border:1px solid #e0e0e0;
        margin-bottom:14px;
        box-shadow:0 2px 5px rgba(0,0,0,0.04);
      ">
        <div style="font-weight:600; margin-bottom:6px; color:#2d3436;">
          🔁 Nhiệm vụ ca trước bàn giao cho ca này
        </div>
        <div style="margin-left:4px; font-size:13px;">
    `;

    if (!handedTasks.length) {
      html += `<p style="color:#636e72;">Không có nhiệm vụ nào được bàn giao từ ca trước.</p>`;
    } else {
      html += `
        <table class="table-modern" style="font-size:13px;">
          <thead>
            <tr>
              <th>Nhiệm vụ</th>
              <th>Trạng thái</th>
              <th>Bàn giao bởi</th>
            </tr>
          </thead>
          <tbody>
      `;

      handedTasks.forEach(t => {
        const done = String(t.isDone || "").toUpperCase() === "TRUE";
        html += `
          <tr>
            <td>${t.task}</td>
            <td>${done ? "✔ Hoàn thành" : "⏳ Chưa hoàn thành"}</td>
            <td>${t.byId || "—"}</td>
          </tr>
        `;
      });

      html += `
          </tbody>
        </table>
      `;
    }

    html += `
        </div>
      </div>
    `;

    html += `
      <div style="
        background:#ffffff;
        border-radius:10px;
        padding:12px 16px;
        border:1px solid #e0e0e0;
        margin-bottom:6px;
        box-shadow:0 2px 5px rgba(0,0,0,0.04);
      ">
        <div style="font-weight:600; margin-bottom:6px; color:#d63031;">
          ⚠ Nhiệm vụ ca trước bàn giao nhưng chưa hoàn thành
        </div>
        <div style="margin-left:4px; font-size:13px;">
    `;

    if (!handedUnfinishedTasks.length) {
      html += `<p style="color:#636e72;">Không còn nhiệm vụ bàn giao nào chưa hoàn thành.</p>`;
    } else {
      html += `
        <table class="table-modern" style="font-size:13px;">
          <thead>
            <tr>
              <th>Nhiệm vụ</th>
              <th>Bàn giao bởi</th>
            </tr>
          </thead>
          <tbody>
      `;

      handedUnfinishedTasks.forEach(t => {
        html += `
          <tr>
            <td>${t.task}</td>
            <td>${t.byId || "—"}</td>
          </tr>
        `;
      });

      html += `
          </tbody>
        </table>
      `;
    }

    html += `
        </div>
      </div>

      </div>
    `;

    content.innerHTML = html;
  } catch (err) {
    console.error("[openHandoverDetail] ERROR:", err);
    content.innerHTML = "Lỗi tải dữ liệu";
  }
}

//  chỉ giữ 1 hàm close
function closeHandoverDetail() {
  const box = document.getElementById("handoverDetailBox");
  if (box) box.style.display = "none";
}

// =======================
// MAIN: refresh data theo lazy-state
// =======================
async function refreshEmployeePageData() {
  const st = window.__employeeLazyState;
  // Chỉ refresh những phần đã được load / user đã mở tab
  if (!st || !st.loaded) {
    await loadCurrentShift();
    await loadTasksForHandover();
    await loadSchedule();
    await loadHistory();
    return;
  }

  if (st.loaded.receive) await loadCurrentShift();
  if (st.loaded.handoverTasks) await loadTasksForHandover();
  if (st.loaded.schedule) await loadSchedule();
  if (st.loaded.history) await loadHistory();
}

// =======================
// HELPERS: load external script only once
// =======================
function loadScriptOnce(src, id) {
  return new Promise((resolve, reject) => {
    if (document.getElementById(id)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.id = id;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Không thể tải ' + src));
    document.body.appendChild(s);
  });
}

// =======================
// HELPERS: LOADING overlay helpers
// =======================
let __SUBMITTING = false;

function setLoading(isOn, message = "Đang xử lý...") {
  const overlay = document.getElementById("loadingOverlay");
  const textEl = document.getElementById("loadingText");
  if (!overlay) return;

  if (textEl) textEl.textContent = message;

  overlay.style.display = isOn ? "flex" : "none";
}

// =======================
// UI: Toggle buttons (GPS / Notifications)
// =======================
function updateEmpToggleButtons() {
  const btnGeo = document.getElementById("btnToggleGeo");
  const btnNoti = document.getElementById("btnToggleNotify");
  const hint = document.getElementById("empPermHint");

  if (btnGeo) {
    btnGeo.textContent = `Vị trí: ${isGeoEnabled() ? "Bật" : "Tắt"}`;
    btnGeo.style.background = isGeoEnabled() ? "#dcfce7" : "#fee2e2";
    btnGeo.style.borderColor = isGeoEnabled() ? "#86efac" : "#fecaca";
    btnGeo.style.color = isGeoEnabled() ? "#166534" : "#991b1b";
  }

  if (btnNoti) {
    const on = isNotifyEnabled();
    btnNoti.textContent = `Thông báo: ${on ? "Bật" : "Tắt"}`;
    btnNoti.style.background = on ? "#dcfce7" : "#fee2e2";
    btnNoti.style.borderColor = on ? "#86efac" : "#fecaca";
    btnNoti.style.color = on ? "#166534" : "#991b1b";
  }

  if (hint) {
    const parts = [];
    try {
      if (typeof Notification !== "undefined") parts.push(`Quyền thông báo: ${Notification.permission}`);
    } catch { }

    // geolocation permission query best-effort
    Promise.resolve().then(async () => {
      let geoState = "unknown";
      try {
        if (navigator.permissions?.query) {
          const st = await navigator.permissions.query({ name: "geolocation" });
          geoState = st?.state || geoState;
        }
      } catch { }
      const p2 = parts.slice();
      p2.push(`Quyền vị trí: ${geoState}`);
      hint.textContent = p2.join(" · ");
    });
  }
}

async function initEmpToggleButtons() {
  const btnGeo = document.getElementById("btnToggleGeo");
  const btnNoti = document.getElementById("btnToggleNotify");

  if (btnGeo) {
    btnGeo.onclick = async () => {
      const turningOn = !isGeoEnabled();

      if (!turningOn) {
        setGeoEnabled(false);

        try { lastGoodLocation = null; } catch { }

        const a = document.getElementById("receiveLocationText");
        const b = document.getElementById("handoverLocationText");

        if (a) {
          a.textContent = "Vị trí đang tắt. Bấm 'Vị trí: Bật' để cho phép.";
          a.dataset.valid = "false";
        }
        if (b) {
          b.textContent = "Vị trí đang tắt. Bấm 'Vị trí: Bật' để cho phép.";
          b.dataset.valid = "false";
        }

        updateEmpToggleButtons();
        return;
      }

      try {
        setGeoEnabled(true);
        updateEmpToggleButtons();

        await requestGeoPermissionInteractive();

        const receiveBox = document.getElementById("receiveLocationText");
        if (receiveBox) {
          await applyFreshLocation(receiveBox, {
            withAddress: false,
            addressMode: "async",
            allowStale: true
          });
        }

        const handoverBox = document.getElementById("handoverLocationText");
        if (handoverBox && !handoverBox.dataset.lat) {
          try {
            await applyFreshLocation(handoverBox, {
              withAddress: false,
              addressMode: "async",
              allowStale: true
            });
          } catch { }
        }

        updateEmpToggleButtons();
      } catch (err) {
        setGeoEnabled(false);
        updateEmpToggleButtons();
        alert(err?.message || "Không bật được quyền vị trí.");
      }
    };
  }

  if (btnNoti) {
    btnNoti.onclick = async () => {
      if (isNotifyEnabled()) {
        setNotifyEnabled(false);
        updateEmpToggleButtons();
        await unsubscribePush();
        return;
      }

      await initPushNotifications({ userTriggered: true });
    };
  }

  updateEmpToggleButtons();
}

// =======================
// HELPERS: Push notifications
// =======================
// opts.userTriggered = true: user bấm nút "Bật thông báo" => cho phép hiện popup + xin quyền
async function initPushNotifications(opts = {}) {
  const { userTriggered = false } = opts;

  try {
    if (!window.isSecureContext) {
      if (userTriggered) {
        alert("Thông báo chỉ hoạt động khi web/app chạy bằng HTTPS.");
      }
      setNotifyEnabled(false);
      updateEmpToggleButtons();
      return;
    }

    if (!("serviceWorker" in navigator)) {
      if (userTriggered) {
        alert(
          [
            "Ngữ cảnh hiện tại không có Service Worker.",
            `href=${location.href}`,
            `isSecureContext=${window.isSecureContext}`,
            `topLevel=${window.top === window.self}`,
            `standalone=${window.navigator.standalone === true}`,
            `displayModeStandalone=${window.matchMedia?.("(display-mode: standalone)")?.matches === true}`,
            `userAgent=${navigator.userAgent}`
          ].join("\n")
        );
      }
      setNotifyEnabled(false);
      updateEmpToggleButtons();
      return;
    }

    if (!("PushManager" in window) || typeof Notification === "undefined") {
      if (userTriggered) {
        alert("Thiết bị/trình duyệt hiện tại chưa hỗ trợ thông báo web trong ngữ cảnh này.");
      }
      setNotifyEnabled(false);
      updateEmpToggleButtons();
      return;
    }

    if (isIOSDevice() && !isStandalonePWA()) {
      if (userTriggered) {
        alert("Trên iPhone, thông báo cho PWA chỉ hoạt động khi bạn mở web từ biểu tượng ngoài Màn hình chính (Add to Home Screen), không phải tab trình duyệt thường.");
      }
      setNotifyEnabled(false);
      updateEmpToggleButtons();
      return;
    }

    try { await navigator.serviceWorker.register("/sw.js"); } catch (e) { console.warn("SW register failed:", e); }

    const permission = Notification.permission;

    if (permission === "denied") {
      if (userTriggered) {
        alert("Thông báo đang bị chặn. Hãy vào Cài đặt iPhone > Notifications để bật lại cho EMS sau khi app đã được thêm ra Màn hình chính.");
      }
      setNotifyEnabled(false);
      updateEmpToggleButtons();
      return;
    }

    if (permission === "default") {
      if (!userTriggered) return;

      const result = await Notification.requestPermission();
      if (result !== "granted") {
        setNotifyEnabled(false);
        updateEmpToggleButtons();
        return;
      }
    }

    setNotifyEnabled(true);
    updateEmpToggleButtons();
    await subscribePush();
  } catch (err) {
    console.error("Push init error", err);
    setNotifyEnabled(false);
    updateEmpToggleButtons();
  }
}

async function subscribePush() {
  try {
    const reg = await navigator.serviceWorker.ready;

    // tránh subscribe nhiều lần (InvalidStateError)
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array("BA7SyHg0N2sEZ5oCcfSQ7A7hPdjgVs41TYf-s7ahUr__hwNjfScBUiF47xKkWtpvQS10WFG2JYxWEJShBu-9sNk")
      });
    }

    const res = await fetch("/api/tasks/push/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub)
    });

    if (!res.ok) {
      console.warn("Push save failed:", await res.text());
    }
  } catch (err) {
    console.error("Push subscribe error:", err);
  }
}

async function unsubscribePush() {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.ready;

    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;

    const endpoint = sub.endpoint;
    try { await sub.unsubscribe(); } catch { }

    // best-effort remove on server
    try {
      await fetch("/api/tasks/push/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint })
      });
    } catch { }
  } catch (err) {
    console.error("Push unsubscribe error:", err);
  }
}

// Base64 → Uint8Array
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

// =======================
// HELPERS: Viewers
// =======================

// 📷 Viewer ảnh tab nhận ca
window.openPhotoViewer = function (src) {
  const v = document.getElementById("photoViewer");
  const img = document.getElementById("photoViewerImg");
  if (!v || !img) return;

  img.src = src;
  v.classList.add("active");
};

window.closePhotoViewer = function () {
  const v = document.getElementById("photoViewer");
  if (!v) return;
  v.classList.remove("active");
};

// Viewer cho popup lịch sử
function openPopupPhotoViewer(src) {
  const box = document.getElementById("popupPhotoViewer");
  const img = document.getElementById("popupPhotoViewerImg");
  if (!box || !img) return;

  img.src = src;
  box.style.display = "flex";
}

function closePopupPhotoViewer() {
  const box = document.getElementById("popupPhotoViewer");
  if (!box) return;
  box.style.display = "none";
}

// =======================
// ENTRYPOINT: INIT (menu.js gọi)
// =======================


// =======================
// IMPROVEMENTS: Đề xuất cải tiến
// =======================
function _esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function improveStatusLabel(st) {
  const k = String(st || "").toLowerCase().trim();
  if (k === "confirmed" || k === "confirm") return "Đã xác nhận";
  if (k === "approved" || k === "ok") return "Đã duyệt";
  if (k === "rejected") return "Từ chối";
  if (k === "neededit" || k === "need_edit" || k === "edit") return "Yêu cầu chỉnh sửa";
  return "Chờ duyệt";
}

function improveStatusBadge(st) {
  const lab = improveStatusLabel(st);
  const k = String(st || "").toLowerCase().trim();

  let bg = "#fef3c7", fg = "#92400e", bd = "#fcd34d"; // pending
  if (k === "confirmed" || k === "confirm") { bg = "#dbeafe"; fg = "#1d4ed8"; bd = "#93c5fd"; }
  if (k === "approved" || k === "ok") { bg = "#dcfce7"; fg = "#166534"; bd = "#86efac"; }
  if (k === "rejected") { bg = "#fee2e2"; fg = "#991b1b"; bd = "#fecaca"; }
  if (k === "neededit" || k === "need_edit" || k === "edit") { bg = "#e0f2fe"; fg = "#075985"; bd = "#7dd3fc"; }

  return `<span style="display:inline-flex; padding:2px 8px; border-radius:999px; font-weight:700; font-size:12px; border:1px solid ${bd}; background:${bg}; color:${fg};">${_esc(lab)}</span>`;
}
// =========================
//  PREVIEW EXISTING IMPROVEMENT (EMP)
// =========================
async function openImprovePreviewEmp(id) {
  const modal = document.getElementById("improvePreviewModalEmp");
  const scroller = document.getElementById("improvePreviewScrollerEmp");
  if (!modal || !scroller) {
    alert("Thiếu modal preview (improvePreviewModalEmp / improvePreviewScrollerEmp).");
    return;
  }

  modal.style.display = "flex";
  scroller.innerHTML = `<div style="padding:12px;">Đang tải...</div>`;

  try {
    const url = `/api/employee/improvements/model/${encodeURIComponent(id)}`;

    //  FIX: employee.js không có hàm `api()` -> dùng apiGET hoặc fetch fallback
    let j;
    if (typeof apiGET === "function") {
      j = await apiGET(url);
    } else {
      const r = await fetch(url, { credentials: "include" });
      j = await r.json();
    }

    if (!j || !j.ok || !j.model) {
      scroller.innerHTML = `<div style="padding:12px;color:#ef4444;">Lỗi tải dữ liệu preview.</div>`;
      return;
    }

    // renderExcelModel có sẵn trong module excel-upgrade
    renderExcelModel(scroller, j.model);
  } catch (e) {
    console.error("[openImprovePreviewEmp] ERROR:", e);
    scroller.innerHTML = `<div style="padding:12px;color:#ef4444;">Lỗi tải dữ liệu preview.</div>`;
  }
}

// expose global để list gọi được
window.openImprovePreviewEmp = openImprovePreviewEmp;

let __IMPROVE_EMP_ALL = [];
let __IMPROVE_EMP_WEEK_START = null; // Monday 00:00
let __IMPROVE_EDIT_ID = null;
let __IMPROVE_EDIT_STATUS = null;

function improveNormStatusEmp(st) {
  const k = String(st || "").toLowerCase().trim();
  if (k === "confirmed" || k === "confirm") return "confirmed";
  if (k === "approved" || k === "ok") return "approved";
  if (k === "rejected") return "rejected";
  if (k === "neededit" || k === "need_edit" || k === "edit") return "neededit";
  return "pending";
}

function improveCanEditEmp(st) {
  return ["pending", "confirmed", "neededit"].includes(improveNormStatusEmp(st));
}

function _impPad2(n) { return String(n).padStart(2, '0'); }

function _impParseCreatedAt(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  // backend format: 'YYYY-MM-DD HH:mm:ss' (or 'YYYY-MM-DD')
  const iso = t.includes(' ') ? t.replace(' ', 'T') : (t.length === 10 ? (t + 'T00:00:00') : t);
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function _impStartOfISOWeek(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = x.getDay(); // 0 Sun .. 6 Sat
  const diff = (day === 0 ? -6 : 1) - day; // shift to Monday
  x.setDate(x.getDate() + diff);
  x.setHours(0, 0, 0, 0);
  return x;
}

function _impISOWeekInfo(date) {
  // ISO week number + ISO week-year
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Thursday of current week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return { week: weekNo, year: d.getUTCFullYear() };
}

function _impFmtDDMMYYYY(d) {
  return `${_impPad2(d.getDate())}/${_impPad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function _impWeekInputValue(weekStart) {
  const { week, year } = _impISOWeekInfo(weekStart);
  return `${year}-W${_impPad2(week)}`;
}

function _impWeekStartFromInput(val) {
  // val: YYYY-Www
  const m = String(val || '').match(/^(\d{4})-W(\d{2})$/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const week = parseInt(m[2], 10);

  // ISO week 1 contains Jan 4
  const jan4 = new Date(year, 0, 4);
  const week1Mon = _impStartOfISOWeek(jan4);
  const out = new Date(week1Mon);
  out.setDate(out.getDate() + (week - 1) * 7);
  out.setHours(0, 0, 0, 0);
  return out;
}

function improveEmpUpdateWeekUI() {
  const ws = __IMPROVE_EMP_WEEK_START;
  if (!ws) return;

  const { week, year } = _impISOWeekInfo(ws);
  const we = new Date(ws); we.setDate(we.getDate() + 6);

  const titleEl = document.getElementById('improveWeekTitleEmp');
  const rangeEl = document.getElementById('improveWeekRangeEmp');
  const inputEl = document.getElementById('improveWeekInputEmp');

  if (titleEl) titleEl.textContent = `Tuần ${week}. ${year}`;
  if (rangeEl) rangeEl.textContent = `${_impFmtDDMMYYYY(ws)} - ${_impFmtDDMMYYYY(we)}`;
  if (inputEl) inputEl.value = _impWeekInputValue(ws);
}

function improveEmpGetWeekFilteredItems() {
  const ws = __IMPROVE_EMP_WEEK_START;
  if (!ws) return Array.isArray(__IMPROVE_EMP_ALL) ? __IMPROVE_EMP_ALL.slice() : [];

  const we = new Date(ws); we.setDate(we.getDate() + 7); // exclusive
  return (Array.isArray(__IMPROVE_EMP_ALL) ? __IMPROVE_EMP_ALL : []).filter(it => {
    const d = _impParseCreatedAt(it?.createdAt);
    if (!d) return false;
    return d >= ws && d < we;
  });
}

function improveEmpRenderList(items) {
  const tb = document.querySelector("#improveTable tbody");
  if (!tb) return;

  if (!items || !items.length) {
    tb.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#64748b; padding:10px;">Không có đề xuất trong tuần này.</td></tr>`;
    return;
  }

  tb.innerHTML = "";
  items.forEach(it => {
    const tr = document.createElement("tr");
    const id = String(it.id || "").trim();
    const fileUrl = id ? `/api/employee/improvements/file/${encodeURIComponent(id)}` : "#";

    if (id) {
      tr.style.cursor = "pointer";
      tr.addEventListener("click", (e) => {
        const inAction = e.target.closest("a,button");
        if (inAction) return;
        openImprovePreviewEmp(id);
      });
    }

    // employee.js - improveEmpRenderList(items)

    const displayName = it.tenDeXuat || it.name || it.title || it.code || it.maDeXuat || "";

    const canEdit = improveCanEditEmp(it.status);

    tr.innerHTML = `
      <td>${_esc(displayName)}</td>
      <td>${_esc(it.createdAt || "")}</td>
      <td>${_esc(it.khuVuc || "")}</td>
      <td>${_esc(it.line || "")}</td>
      <td>${_esc(it.may || "")}</td>
      <td>${improveStatusBadge(it.status)}</td>
      <td style="text-align:center; white-space:nowrap;">
        <button type="button" class="btn btn-outline" data-act="view">Xem</button>
        ${canEdit ? `<button type="button" class="btn btn-primary" data-act="edit" style="margin-left:6px;">Sửa</button>` : ""}
        <a href="${fileUrl}" target="_blank" class="btn btn-outline" style="margin-left:6px;">Tải</a>
      </td>
    `;

    const btnView = tr.querySelector('button[data-act="view"]');
    if (btnView) btnView.addEventListener("click", (e) => {
      e.stopPropagation();
      openImprovePreviewEmp(id);
    });

    const btnEdit = tr.querySelector('button[data-act="edit"]');
    if (btnEdit) btnEdit.addEventListener("click", (e) => {
      e.stopPropagation();
      openImproveEditEmp(id);
    });

    tb.appendChild(tr);
  });
}

function improveEmpRenderCurrentWeek() {
  improveEmpUpdateWeekUI();
  const items = improveEmpGetWeekFilteredItems();
  improveEmpRenderList(items);
}

function improveEmpShiftWeek(delta) {
  const ws = __IMPROVE_EMP_WEEK_START || _impStartOfISOWeek(new Date());
  const d = new Date(ws);
  d.setDate(d.getDate() + delta * 7);
  __IMPROVE_EMP_WEEK_START = _impStartOfISOWeek(d);
  improveEmpRenderCurrentWeek();
}

function improveEmpBindWeekNav() {
  const nav = document.getElementById('improveWeekNavEmp');
  if (!nav || nav.__bound) return;
  nav.__bound = true;

  if (!__IMPROVE_EMP_WEEK_START) __IMPROVE_EMP_WEEK_START = _impStartOfISOWeek(new Date());

  const btnPrev = document.getElementById('improveWeekPrevEmp');
  const btnNext = document.getElementById('improveWeekNextEmp');
  const pill = document.getElementById('improveWeekPillEmp');
  const input = document.getElementById('improveWeekInputEmp');

  if (btnPrev) btnPrev.onclick = () => improveEmpShiftWeek(-1);
  if (btnNext) btnNext.onclick = () => improveEmpShiftWeek(1);

  if (pill && input) {
    pill.addEventListener('click', () => {
      if (typeof input.showPicker === 'function') input.showPicker();
      else input.click();
    });
  }

  if (input) {
    input.addEventListener('change', () => {
      const ws = _impWeekStartFromInput(input.value);
      if (!ws) return;
      __IMPROVE_EMP_WEEK_START = ws;
      improveEmpRenderCurrentWeek();
    });
  }

  improveEmpUpdateWeekUI();
}

async function loadImproveList() {
  const tb = document.querySelector("#improveTable tbody");
  if (!tb) return;

  tb.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#64748b; padding:10px;">Đang tải...</td></tr>`;

  const res = await apiGET("/api/employee/improvements");
  __IMPROVE_EMP_ALL = (res && res.ok && Array.isArray(res.items)) ? res.items : [];

  improveEmpBindWeekNav();
  improveEmpRenderCurrentWeek();
}


// (removed duplicate loadImproveList - keep tuần filter version)


async function openImproveModal(opts = {}) {
  if (typeof window.openImproveModal === "function") {
    return window.openImproveModal(opts);
  }
  console.error("[openImproveModal] window.openImproveModal chưa sẵn sàng");
}

function closeImproveModal() {
  if (typeof window.closeImproveModal === "function") {
    return window.closeImproveModal();
  }
}

async function submitImproveForm(e) {
  e?.preventDefault?.();

  const form = document.getElementById('improveForm');
  if (!form) return;

  const fd = new FormData(form);

  // simple validate required
  const must = ['khuVuc', 'line', 'may', 'vanDe', 'yTuong', 'loiIch'];
  for (const k of must) {
    const v = String(fd.get(k) || '').trim();
    if (!v) {
      alert('Vui lòng nhập đầy đủ thông tin bắt buộc.');
      return;
    }
  }

  try {
    setLoading(true, 'Đang lưu đề xuất...');
    const res = await apiPOST('/api/employee/improvements/create', fd);
    if (!res || !res.ok) {
      alert(res?.message || 'Lưu thất bại');
      return;
    }
    closeImproveModal();
    await loadImproveList();
  } catch (err) {
    console.error(err);
    alert('Lỗi lưu đề xuất');
  } finally {
    setLoading(false);
  }
}

window.initEmployeePage = async function () {

  const btnReceive = document.querySelector('.tab-btn[data-tab="tab-receive"]');
  const btns = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.tab-panel');
  const panelReceive = document.getElementById('tab-receive');

  // Reset active tab
  btns.forEach(b => b.classList.remove('active'));
  panels.forEach(p => p.classList.remove('active'));

  // Default tab theo URL
  const slug = empSlugFromPath();
  const initialTabId = EMP_TAB_SLUG[slug] || "tab-receive";
  const btnInit = document.querySelector(`.tab-btn[data-tab="${initialTabId}"]`);
  const panelInit = document.getElementById(initialTabId);

  if (btnInit) btnInit.classList.add('active');
  if (panelInit) panelInit.classList.add('active');

  // =======================
  // Lazy-load theo tab
  // =======================
  const state = window.__employeeLazyState = {
    inited: { receive: false, handover: false },
    loaded: { receive: false, handover: false, schedule: false, history: false, improve: false, pmreport: false }

  };

  window.__employeeTabLoader = async function (targetId) {
    // targetId: "tab-receive" | "tab-handover" | "tab-schedule" | "tab-history"
    if (targetId === "tab-receive") {
      if (!state.inited.receive) { initReceiveShift(); state.inited.receive = true; }
      if (!state.loaded.receive) { await loadCurrentShift(); state.loaded.receive = true; }
      return;
    }

    if (targetId === "tab-handover") {
      if (!state.loaded.handoverShift) { await loadHandoverShift(); state.loaded.handoverShift = true; }
      if (!state.inited.handover) { initHandover(); state.inited.handover = true; }
      if (!state.loaded.handoverTasks) { await loadTasksForHandover(); state.loaded.handoverTasks = true; }
      return;
    }

    if (targetId === "tab-schedule") {
      if (!state.loaded.schedule) { await loadSchedule(); state.loaded.schedule = true; }
      return;
    }

    if (targetId === "tab-improve") {
      if (!state.loaded.improve) { await loadImproveList(); state.loaded.improve = true; }
      return;
    }
    if (targetId === "tab-history") {
      if (!state.loaded.history) { await loadHistory(); state.loaded.history = true; }
      return;
    }
    else if (targetId === "tab-pmreport") {
      if (!state.loaded.pmreport) {
        initPmReportEmp();
        state.loaded.pmreport = true;
      }
      await pmReportEmpLoad();
    }

  };
  await initEmpToggleButtons();
  initTabs();

  // Bind tab "Đề xuất cải tiến" controls
  const btnNewImprove = document.getElementById("btnNewImprove");
  if (btnNewImprove) btnNewImprove.onclick = () => window.openImproveModal?.();

  const btnClose = document.getElementById("btnCloseImproveModal");
  if (btnClose) btnClose.onclick = () => window.closeImproveModal?.();

  const btnCancel = document.getElementById("btnCancelImprove");
  if (btnCancel) btnCancel.onclick = () => window.closeImproveModal?.();

  const formImprove = document.getElementById("improveForm");
  if (formImprove) formImprove.addEventListener("submit", submitImproveForm);

  try { await window.__employeeTabLoader("tab-receive"); } catch (e) { console.error(e); }

  // =======================
  // Non-critical: load sau (không block màn hình)
  // =======================
  loadScriptOnce('/public/function/weeklyTasksWidget.js', 'weeklyTasksWidgetScript')
    .then(async () => {
      if (window.initWeeklyTasksWidget) {
        try { await window.initWeeklyTasksWidget({ mountId: 'weeklyTasksWidget' }); } catch (e) { console.error('weekly widget:', e); }
      }
    })
    .catch(e => console.error('weekly widget:', e));

  // Push notifications
  Promise.resolve()
    .then(() => initPushNotifications())
    .catch(e => console.error('push notifications:', e));
};


// ===================================================================
//  UPGRADE: Đề xuất cải tiến "y hệt Excel" (render preview + overlay)
// ===================================================================
(function improveExcelUpgrade() {
  const COL_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  function colLetter(n) {
    let s = "";
    let x = n;
    while (x > 0) {
      const m = (x - 1) % 26;
      s = COL_LETTERS[m] + s;
      x = Math.floor((x - 1) / 26);
    }
    return s;
  }

  function parseRange(a1) {
    const s = String(a1 || "").replace(/\$/g, "").trim();
    const m = s.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
    if (!m) return null;
    const c1 = colToNum(m[1]);
    const r1 = parseInt(m[2], 10);
    const c2 = colToNum(m[3]);
    const r2 = parseInt(m[4], 10);
    return { r1, c1, r2, c2 };
  }

  function colToNum(s) {
    const t = String(s || "").toUpperCase();
    let n = 0;
    for (let i = 0; i < t.length; i++) {
      n = n * 26 + (t.charCodeAt(i) - 64);
    }
    return n;
  }

  function borderCss(style, color) {
    if (!style) return "none";
    let w = 1;
    if (style === "medium" || style === "thick") w = 2;
    if (style === "double") w = 2;
    const c = color || "#000";
    return `${w}px solid ${c}`;
  }

  function applyCellStyle(td, s) {
    if (!s) return;
    const f = s.font || {};
    const al = s.alignment || {};
    const fill = s.fill || {};
    const b = s.border || {};

    if (f.name) td.style.fontFamily = f.name;
    if (f.size) td.style.fontSize = `${f.size}px`;
    if (f.bold) td.style.fontWeight = "700";
    if (f.italic) td.style.fontStyle = "italic";
    if (f.underline) td.style.textDecoration = "underline";
    if (f.color) td.style.color = f.color;

    if (fill.bg) td.style.background = fill.bg;

    if (al.h) td.style.textAlign = al.h;
    if (al.v) td.style.verticalAlign = al.v;
    td.style.whiteSpace = al.wrap ? "pre-wrap" : "pre";
    td.style.lineHeight = "1.15";

    td.style.borderLeft = borderCss(b.left, b.leftColor);
    td.style.borderRight = borderCss(b.right, b.rightColor);
    td.style.borderTop = borderCss(b.top, b.topColor);
    td.style.borderBottom = borderCss(b.bottom, b.bottomColor);
  }

  function renderExcelModel(scrollerEl, model) {
    scrollerEl.innerHTML = "";
    scrollerEl.style.position = "relative";

    const table = document.createElement("table");
    table.className = "excel-like-table";
    table.style.borderCollapse = "collapse";
    table.style.tableLayout = "fixed";
    table.style.width = "max-content";

    // colgroup
    const cg = document.createElement("colgroup");
    const cw = Array.isArray(model.colWidthsPx) ? model.colWidthsPx : [];
    for (let c = 1; c <= model.cols; c++) {
      const col = document.createElement("col");
      col.style.width = `${cw[c - 1] || 90}px`;
      cg.appendChild(col);
    }
    table.appendChild(cg);

    // merge maps
    const skip = new Set();
    const mergeTL = new Map();
    const mergeOwner = new Map();

    (model.merges || []).forEach(rng => {
      const rg = parseRange(rng);
      if (!rg) return;

      const rs = rg.r2 - rg.r1 + 1;
      const cs = rg.c2 - rg.c1 + 1;
      mergeTL.set(`${rg.r1},${rg.c1}`, { rs, cs });

      for (let r = rg.r1; r <= rg.r2; r++) {
        for (let c = rg.c1; c <= rg.c2; c++) {
          mergeOwner.set(`${r},${c}`, { r: rg.r1, c: rg.c1 });
          if (r === rg.r1 && c === rg.c1) continue;
          skip.add(`${r},${c}`);
        }
      }
    });

    const rh = Array.isArray(model.rowHeightsPx) ? model.rowHeightsPx : [];

    for (let r = 1; r <= model.rows; r++) {
      const tr = document.createElement("tr");
      tr.style.height = `${rh[r - 1] || 20}px`;

      for (let c = 1; c <= model.cols; c++) {
        if (skip.has(`${r},${c}`)) continue;

        const td = document.createElement("td");
        td.dataset.r = String(r);
        td.dataset.c = String(c);
        const addr = `${colLetter(c)}${r}`;
        td.dataset.addr = addr;

        const span = mergeTL.get(`${r},${c}`);
        if (span) {
          td.rowSpan = span.rs;
          td.colSpan = span.cs;
        }

        const cell = model.cells?.[addr];
        const v = cell?.v ?? "";
        td.textContent = String(v);
        applyCellStyle(td, cell?.s);

        tr.appendChild(td);
      }
      table.appendChild(tr);
    }

    scrollerEl.appendChild(table);

    // ✅ Gom nhiều ảnh về đúng ô hiển thị (kể cả ô merged), không đè nhau
    try {
      const groups = new Map();

      (model.images || []).forEach(img => {
        if (!img?.dataUrl) return;

        const tl = img.tl || {};
        const rawR = Math.max(1, Math.floor(Number(tl.r || 1)));
        const rawC = Math.max(1, Math.floor(Number(tl.c || 1)));

        const owner = mergeOwner.get(`${rawR},${rawC}`) || { r: rawR, c: rawC };
        const addr = `${colLetter(owner.c)}${owner.r}`;

        if (!groups.has(addr)) groups.set(addr, []);
        groups.get(addr).push(img.dataUrl);
      });

      groups.forEach((urls, addr) => {
        const td = table.querySelector(`td[data-addr="${addr}"]`);
        if (!td) return;

        td.innerHTML = "";
        td.style.padding = "2px";

        const box = document.createElement("div");
        box.style.display = "flex";
        box.style.alignItems = "center";
        box.style.justifyContent = "center";
        box.style.gap = "4px";
        box.style.width = "100%";
        box.style.height = "100%";

        urls.forEach((url) => {
          const im = document.createElement("img");
          im.src = url;
          im.style.display = "block";
          im.style.flex = "1 1 0";
          im.style.minWidth = "0";
          im.style.maxWidth = "100%";
          im.style.maxHeight = "100%";
          im.style.objectFit = "contain";
          box.appendChild(im);
        });

        td.appendChild(box);
      });
    } catch { }

    return table;
  }

  function mountOverlays(scrollerEl, tableEl, fields) {
    // fields: [{name, addr, type, multiline, options, readonly, placeholder}]
    const layer = document.createElement("div");
    layer.style.position = "absolute";
    layer.style.left = "0";
    layer.style.top = "0";
    layer.style.width = "1px";
    layer.style.height = "1px";
    layer.style.pointerEvents = "none";
    scrollerEl.appendChild(layer);

    const els = {};

    fields.forEach(f => {
      let el;
      if (f.type === "select") {
        el = document.createElement("select");
        el.className = "excel-input excel-select";
        (f.options || []).forEach(opt => {
          const o = document.createElement("option");
          o.value = opt;
          o.textContent = opt;
          el.appendChild(o);
        });
      } else if (f.type === "textarea") {
        el = document.createElement("textarea");
        el.className = "excel-input excel-textarea";
      } else {
        el = document.createElement("input");
        el.type = f.type || "text";
        el.className = "excel-input";
      }

      if (f.readonly) el.disabled = true;
      if (f.placeholder) el.placeholder = f.placeholder;

      el.style.position = "absolute";
      el.style.pointerEvents = "auto";
      el.style.font = "inherit";

      layer.appendChild(el);
      els[f.name] = el;
    });

    function relayout() {
      const cr = scrollerEl.getBoundingClientRect();
      fields.forEach(f => {
        const td = tableEl.querySelector(`td[data-addr="${f.addr}"]`);
        const el = els[f.name];
        if (!td || !el) return;

        const r = td.getBoundingClientRect();
        const left = (r.left - cr.left) + scrollerEl.scrollLeft;
        const top = (r.top - cr.top) + scrollerEl.scrollTop;

        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.width = `${td.offsetWidth}px`;
        el.style.height = `${td.offsetHeight}px`;

        if (el.tagName === "TEXTAREA") {
          el.style.height = `${td.offsetHeight}px`;
        }
      });

      layer.style.width = `${tableEl.offsetWidth}px`;
      layer.style.height = `${tableEl.offsetHeight}px`;
    }

    let raf = null;
    const req = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(relayout);
    };

    scrollerEl.addEventListener("scroll", req);
    window.addEventListener("resize", () => setTimeout(req, 50));
    setTimeout(req, 30);

    return { els, relayout };
  }

  function mountPhotoBox(scrollerEl, tableEl, addr, label, options = {}) {
    const opt = options || {};
    const multiple = !!opt.multiple;
    const maxCount = Math.max(1, Math.min(6, Number(opt.maxCount || (multiple ? 3 : 1)) || 1));

    const cell = tableEl.querySelector(`[data-addr="${addr}"]`);
    if (!cell) return null;

    const box = document.createElement("div");
    box.className = "excel-photo-box";

    const btnPick = document.createElement("button");
    btnPick.type = "button";
    btnPick.className = "photo-pick";
    btnPick.textContent = multiple ? `${label} (1-${maxCount})` : label;

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "photo-del";
    btnDel.textContent = "×";
    btnDel.title = "Xóa ảnh";
    btnDel.style.display = "none";

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    if (multiple) input.multiple = true;
    input.style.display = "none";

    const img = document.createElement("img");
    img.style.display = "none";
    img.style.width = "100%";
    img.style.height = "100%";
    img.style.objectFit = "cover";
    img.style.borderRadius = "10px";

    const thumbs = document.createElement("div");
    thumbs.style.display = "none";
    thumbs.style.width = "100%";
    thumbs.style.height = "100%";
    thumbs.style.boxSizing = "border-box";
    thumbs.style.padding = "6px";
    thumbs.style.gap = "6px";
    thumbs.style.alignItems = "center";
    thumbs.style.justifyContent = "center";
    thumbs.style.flexWrap = "nowrap";

    let files = [];
    let objectUrls = [];
    let existingUrls = [];

    function toPreviewUrl(u) {
      const s = String(u || "").trim().replace(/\\/g, "/");
      if (!s) return "";

      if (/^(https?:)?\/\//i.test(s)) return s;
      if (/^(blob:|data:)/i.test(s)) return s;

      const clean = s.replace(/^\/+/, "");
      const fileName = clean.split("/").pop();
      if (!fileName) return "";

      // đã đúng chuẩn mới
      if (/^uploads\/improve_uploads\//i.test(clean)) return `/${clean}`;

      // dữ liệu cũ kiểu /uploads/abc.jpg hoặc uploads/abc.jpg
      if (/^uploads\//i.test(clean)) return `/uploads/improve_uploads/${fileName}`;

      // bare filename hoặc path lạ -> ép về chuẩn mới
      return `/uploads/improve_uploads/${fileName}`;
    }

    function normUrlList(arr) {
      return Array.from(
        new Set(
          (Array.isArray(arr) ? arr : [])
            .map((x) => toPreviewUrl(x))
            .filter(Boolean)
        )
      ).slice(0, maxCount);
    }

    function revokeAllObjectUrls() {
      objectUrls.forEach((u) => {
        try { URL.revokeObjectURL(u); } catch { }
      });
      objectUrls = [];
    }

    function getPreviewList() {
      const filePreviewUrls = (files || []).slice(0, maxCount).map((f) => URL.createObjectURL(f));
      revokeAllObjectUrls();
      objectUrls = filePreviewUrls.slice();

      const existingItems = existingUrls.map((u, idx) => ({
        kind: "existing",
        idx,
        url: u,
      }));

      const fileItems = filePreviewUrls.map((u, idx) => ({
        kind: "file",
        idx,
        url: u,
      }));

      return [...existingItems, ...fileItems].slice(0, maxCount);
    }

    function updateEmptyState() {
      const hasAny = existingUrls.length || files.length;
      btnPick.style.display = hasAny ? "none" : "";
      btnDel.style.display = hasAny ? "" : "none";
    }

    function clearAll() {
      revokeAllObjectUrls();
      files = [];
      existingUrls = [];
      input.value = "";
      img.src = "";
      img.style.display = "none";
      thumbs.innerHTML = "";
      thumbs.style.display = "none";
      updateEmptyState();
    }

    function renderMulti() {
      thumbs.innerHTML = "";
      const items = getPreviewList();

      if (!items.length) {
        thumbs.style.display = "none";
        img.style.display = "none";
        updateEmptyState();
        return;
      }

      img.style.display = "none";
      thumbs.style.display = "flex";
      updateEmptyState();

      const viewerUrls = items.map((x) => x.url);

      items.forEach((item, visualIdx) => {
        const wrap = document.createElement("div");
        wrap.style.position = "relative";
        wrap.style.flex = "1 1 0";
        wrap.style.height = "100%";
        wrap.style.minWidth = "0";
        wrap.style.borderRadius = "10px";
        wrap.style.overflow = "hidden";
        wrap.style.background = "rgba(0,0,0,0.04)";

        const im = document.createElement("img");
        im.src = item.url;
        im.alt = `${label} ${visualIdx + 1}`;
        im.style.width = "100%";
        im.style.height = "100%";
        im.style.objectFit = "cover";
        im.style.display = "block";
        im.style.cursor = "pointer";
        im.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof openViewer === "function") openViewer(viewerUrls, visualIdx);
        });

        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "×";
        x.title = "Xóa ảnh này";
        x.style.position = "absolute";
        x.style.top = "6px";
        x.style.right = "6px";
        x.style.width = "26px";
        x.style.height = "26px";
        x.style.borderRadius = "999px";
        x.style.border = "1px solid rgba(0,0,0,0.15)";
        x.style.background = "rgba(255,255,255,0.9)";
        x.style.cursor = "pointer";
        x.style.fontSize = "18px";
        x.style.lineHeight = "22px";

        x.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();

          if (item.kind === "existing") {
            existingUrls.splice(item.idx, 1);
          } else {
            files.splice(item.idx, 1);
          }

          renderMulti();
        });

        wrap.appendChild(im);
        wrap.appendChild(x);
        thumbs.appendChild(wrap);
      });
    }

    function renderSingle() {
      revokeAllObjectUrls();

      const file = files[0] || null;
      const existing = existingUrls[0] || "";
      const previewUrl = file ? URL.createObjectURL(file) : existing;

      if (file) objectUrls = [previewUrl];

      if (!previewUrl) {
        img.src = "";
        img.style.display = "none";
        thumbs.innerHTML = "";
        thumbs.style.display = "none";
        updateEmptyState();
        return;
      }

      img.src = previewUrl;
      img.style.display = "block";
      img.style.cursor = "pointer";
      img.onclick = () => {
        if (typeof openViewer === "function") openViewer([previewUrl], 0);
      };

      thumbs.innerHTML = "";
      thumbs.style.display = "none";
      updateEmptyState();
    }

    function setExistingUrls(list) {
      existingUrls = normUrlList(list);
      files = [];
      input.value = "";

      if (multiple) renderMulti();
      else renderSingle();
    }

    btnPick.addEventListener("click", () => {
      input.value = "";
      input.click();
    });

    btnDel.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      clearAll();
    });

    input.addEventListener("change", () => {
      const picked = Array.from(input.files || []);

      // chọn ảnh mới => thay cho ảnh cũ ở box đó
      existingUrls = [];

      if (multiple) {
        files = picked.slice(0, maxCount);
        renderMulti();
      } else {
        files = picked[0] ? [picked[0]] : [];
        renderSingle();
      }
    });

    box.appendChild(btnPick);
    box.appendChild(btnDel);
    box.appendChild(img);
    box.appendChild(thumbs);
    box.appendChild(input);
    scrollerEl.appendChild(box);

    function relayout() {
      const rCell = cell.getBoundingClientRect();
      const rSc = scrollerEl.getBoundingClientRect();
      box.style.position = "absolute";
      box.style.left = (rCell.left - rSc.left + scrollerEl.scrollLeft) + "px";
      box.style.top = (rCell.top - rSc.top + scrollerEl.scrollTop) + "px";
      box.style.width = rCell.width + "px";
      box.style.height = rCell.height + "px";
    }

    const onReq = () => requestAnimationFrame(relayout);
    scrollerEl.addEventListener("scroll", onReq, { passive: true });
    window.addEventListener("resize", onReq);
    relayout();

    return {
      input,
      relayout,
      clear: clearAll,
      getFile: () => (files && files[0]) || null,
      getFiles: () => (files || []).slice(0, maxCount),
      getExistingUrls: () => existingUrls.slice(0, maxCount),
      setExistingUrls,
    };
  }

  // Override open/close/save for employee improve
  // Override open/close/save for employee improve
  window.openImproveModal = async function openImproveModal(opts = {}) {
    const modal = document.getElementById("improveModal");
    const scroller = document.getElementById("improveExcelScroller");
    const title = document.getElementById("improveModalTitle");
    const btnSave = document.getElementById("btnSaveImproveExcel");
    if (!modal || !scroller) return;

    const item = opts?.item || null;

    // ✅ QUAN TRỌNG: set edit state để submit đi vào route update thay vì create
    __IMPROVE_EDIT_ID = String(item?.id || "").trim() || null;
    __IMPROVE_EDIT_STATUS = String(item?.status || "").trim() || null;

    if (title) {
      title.textContent = __IMPROVE_EDIT_ID
        ? "Sửa đề xuất cải tiến"
        : "Tạo đề xuất cải tiến";
    }
    if (btnSave) {
      btnSave.textContent = __IMPROVE_EDIT_ID
        ? "Lưu thay đổi"
        : "Lưu đề xuất";
    }

    // ensure lines
    if (!window.__USER_LINES || !window.__USER_LINES.length) {
      try { await loadMyLines(); } catch { }
    }

    modal.style.display = "flex";
    scroller.innerHTML = `<div style="padding:12px; color:#64748b;">Đang tải template...</div>`;

    let model = null;
    try {
      const res = await apiGET("/api/employee/improvements/template-model");
      model = res?.model;
    } catch (e) {
      console.error(e);
    }

    if (!model) {
      scroller.innerHTML = `<div style="padding:12px; color:#ef4444;">Không tải được template. Hãy kiểm tra route /api/employee/improvements/template-model</div>`;
      return;
    }

    const table = renderExcelModel(scroller, model);

    // overlays
    const lines = Array.isArray(window.__USER_LINES) ? window.__USER_LINES : [];
    const fields = [
      { name: "tenDeXuat", addr: "C3", type: "text", placeholder: "Tên đề xuất cải tiến..." },
      { name: "khuVuc", addr: "D2", type: "text", placeholder: "Khu vực..." },
      { name: "line", addr: "F2", type: "select", options: lines.length ? lines : [""] },
      { name: "may", addr: "H2", type: "text", placeholder: "Máy..." },
      { name: "nhanVienThucHien", addr: "C5", type: "textarea", placeholder: "VD: Nguyễn A, Trần B, Lê C..." },
      { name: "vanDe", addr: "C6", type: "textarea", placeholder: "Vấn đề hiện tại..." },
      { name: "yTuong", addr: "C7", type: "textarea", placeholder: "Nội dung / Ý tưởng..." },
      { name: "loiIch", addr: "C8", type: "textarea", placeholder: "Lợi ích dự kiến..." },
      { name: "chiPhi", addr: "C9", type: "text", placeholder: "Chi phí dự kiến..." },
    ];

    const overlay = mountOverlays(scroller, table, fields);
    try {
      const whoTxt = document.getElementById("who")?.textContent || "";
      const defaultName = whoTxt.split("(")[0].trim(); // lấy phần trước "(username)"
      if (overlay?.els?.nhanVienThucHien && !overlay.els.nhanVienThucHien.value) {
        overlay.els.nhanVienThucHien.value = defaultName;
      }
    } catch { }

    const photoProblem = mountPhotoBox(scroller, table, "G6", "Ảnh vấn đề", { multiple: true, maxCount: 3 });
    const photoIdea = mountPhotoBox(scroller, table, "G7", "Ảnh ý tưởng", { multiple: true, maxCount: 3 });

    const resultPhotos = ["C17", "D17", "E17", "F17", "G17", "H17"]
      .map((addr, i) => mountPhotoBox(scroller, table, addr, `Ảnh kết quả ${i + 1}`));

    // store state for save
    window.__IMPROVE_EXCEL_STATE = { overlay, photoProblem, photoIdea, resultPhotos };

    if (item) {
      if (overlay?.els?.tenDeXuat) overlay.els.tenDeXuat.value = item.tenDeXuat || "";
      if (overlay?.els?.nhanVienThucHien) overlay.els.nhanVienThucHien.value = item.nhanVienThucHien || "";
      if (overlay?.els?.mi) overlay.els.mi.value = item.mi || "";
      if (overlay?.els?.khuVuc) overlay.els.khuVuc.value = item.khuVuc || "";
      if (overlay?.els?.line) overlay.els.line.value = item.line || "";
      if (overlay?.els?.may) overlay.els.may.value = item.may || "";
      if (overlay?.els?.vanDe) overlay.els.vanDe.value = item.vanDe || "";
      if (overlay?.els?.yTuong) overlay.els.yTuong.value = item.yTuong || "";
      if (overlay?.els?.loiIch) overlay.els.loiIch.value = item.loiIch || "";
      if (overlay?.els?.chiPhi) overlay.els.chiPhi.value = item.chiPhi || "";

      photoProblem?.setExistingUrls?.(Array.isArray(item.problemPhotos) ? item.problemPhotos : []);
      photoIdea?.setExistingUrls?.(Array.isArray(item.ideaPhotos) ? item.ideaPhotos : []);

      const oldResults = Array.isArray(item.resultPhotos) ? item.resultPhotos : [];
      (resultPhotos || []).forEach((box, i) => {
        box?.setExistingUrls?.(oldResults[i] ? [oldResults[i]] : []);
      });
    }
  };

  window.closeImproveModal = function closeImproveModal() {
    const modal = document.getElementById("improveModal");
    const title = document.getElementById("improveModalTitle");
    const btnSave = document.getElementById("btnSaveImproveExcel");

    if (modal) modal.style.display = "none";
    if (title) title.textContent = "Tạo đề xuất cải tiến";
    if (btnSave) btnSave.textContent = "Lưu đề xuất";

    __IMPROVE_EDIT_ID = null;
    __IMPROVE_EDIT_STATUS = null;
    window.__IMPROVE_EXCEL_STATE = null;
  };

  window.submitImproveExcel = async function submitImproveExcel() {
    const st = window.__IMPROVE_EXCEL_STATE;
    if (!st) return;

    const { els } = st.overlay || {};
    if (!els) return;

    const data = {
      tenDeXuat: String(els.tenDeXuat?.value || "").trim(),
      nhanVienThucHien: String(els.nhanVienThucHien?.value || "").trim(),
      khuVuc: String(els.khuVuc?.value || "").trim(),
      line: String(els.line?.value || "").trim(),
      may: String(els.may?.value || "").trim(),
      vanDe: String(els.vanDe?.value || "").trim(),
      yTuong: String(els.yTuong?.value || "").trim(),
      loiIch: String(els.loiIch?.value || "").trim(),
      chiPhi: String(els.chiPhi?.value || "").trim(),
    };

    const must = ["tenDeXuat", "nhanVienThucHien", "khuVuc", "line", "may", "vanDe", "yTuong", "loiIch"];
    for (const k of must) {
      if (!data[k]) {
        alert("Vui lòng nhập đầy đủ thông tin bắt buộc.");
        return;
      }
    }

    const fd = new FormData();
    Object.entries(data).forEach(([k, v]) => fd.append(k, v));

    // giữ lại ảnh cũ mà user chưa xóa
    fd.append("oldProblemPhotos", JSON.stringify(st.photoProblem?.getExistingUrls?.() || []));
    fd.append("oldIdeaPhotos", JSON.stringify(st.photoIdea?.getExistingUrls?.() || []));
    fd.append(
      "oldResultPhotos",
      JSON.stringify(
        (st.resultPhotos || []).flatMap((p) => p?.getExistingUrls?.() || [])
      )
    );

    const probFiles = (st.photoProblem?.getFiles?.() || [])
      .filter(Boolean)
      .slice(0, 3);
    const ideaFiles = (st.photoIdea?.getFiles?.() || [])
      .filter(Boolean)
      .slice(0, 3);

    probFiles.forEach(f => fd.append("problemPhoto", f));
    ideaFiles.forEach(f => fd.append("ideaPhoto", f));

    (st.resultPhotos || []).forEach(p => {
      const f = p?.getFile?.();
      if (f) fd.append("resultPhotos", f);
    });
    try {
      setLoading(true, "Đang lưu đề xuất...");
      const url = __IMPROVE_EDIT_ID
        ? `/api/employee/improvements/update/${encodeURIComponent(__IMPROVE_EDIT_ID)}`
        : "/api/employee/improvements/create";

      const res = await apiPOST(url, fd);
      if (!res || !res.ok) {
        alert(res?.message || "Lưu thất bại");
        return;
      }
      window.closeImproveModal();
      await loadImproveList();
    } catch (e) {
      console.error(e);
      alert("Lỗi lưu đề xuất");
    } finally {
      setLoading(false);
    }
  };

  // Hook buttons (safe)
  document.addEventListener("click", (ev) => {
    const id = ev.target && ev.target.id;
    if (id === "btnSaveImproveExcel") {
      ev.preventDefault();
      window.submitImproveExcel();
    }
  });
  // =========================
  //  PREVIEW EXISTING IMPROVEMENT (EMP)
  // =========================
  async function openImprovePreviewEmp(id) {
    const modal = document.getElementById("improvePreviewModalEmp");
    const scroller = document.getElementById("improvePreviewScrollerEmp");
    if (!modal || !scroller) {
      alert("Thiếu modal preview (improvePreviewModalEmp / improvePreviewScrollerEmp).");
      return;
    }

    modal.style.display = "flex";
    scroller.innerHTML = `<div style="padding:12px;">Đang tải...</div>`;

    try {
      const url = `/api/employee/improvements/model/${encodeURIComponent(id)}`;

      // ❌ KHÔNG dùng api() vì không tồn tại
      //  dùng apiGET nếu có, fallback sang fetch
      let j;
      if (typeof apiGET === "function") {
        j = await apiGET(url);
      } else {
        const r = await fetch(url, { credentials: "include" });
        j = await r.json();
      }

      if (!j || !j.ok || !j.model) {
        scroller.innerHTML = `<div style="padding:12px;color:#ef4444;">Lỗi tải dữ liệu preview.</div>`;
        return;
      }

      if (typeof renderExcelModel !== "function") {
        scroller.innerHTML = `<div style="padding:12px;color:#ef4444;">
        Thiếu hàm renderExcelModel(). Kiểm tra script excel-preview/excel-upgrade đã được load chưa.
      </div>`;
        return;
      }

      renderExcelModel(scroller, j.model);
    } catch (e) {
      console.error("[openImprovePreviewEmp] ERROR:", e);
      scroller.innerHTML = `<div style="padding:12px;color:#ef4444;">Lỗi tải dữ liệu preview.</div>`;
    }
  }

  function closeImprovePreviewEmp() {
    const modal = document.getElementById("improvePreviewModalEmp");
    if (modal) modal.style.display = "none";
  }

  document.getElementById("btnCloseImprovePreviewEmp")?.addEventListener("click", closeImprovePreviewEmp);

  // expose global để list gọi được
  window.openImprovePreviewEmp = openImprovePreviewEmp;
  async function openImproveEditEmp(id) {
    try {
      const j = await apiGET(`/api/employee/improvements/edit-data/${encodeURIComponent(id)}`);
      if (!j || !j.ok || !j.item) {
        alert(j?.message || "Không tải được dữ liệu để sửa.");
        return;
      }

      await window.openImproveModal({ item: j.item });
    } catch (e) {
      console.error("[openImproveEditEmp] ERROR:", e);
      alert("Lỗi tải dữ liệu chỉnh sửa.");
    }
  }

  window.openImproveEditEmp = openImproveEditEmp;
})();
// =======================
// PM REPORT — EMPLOYEE TAB
// =======================

//  HARDCODE máy + cụm máy theo từng LINE (bạn điền đúng danh mục của bạn ở đây)
const PM_LINE_MACHINE_MAP = {
  "1": {
    "CFA 124 - 36": ["DRIVE", "MAGAZINE", "OPENING STATION", "PUSHING FEEDER", "MANDREL WHEEL", "BOTTOM HEATER", "LAT BOTTOM FOLDER", "LONGITUD BOT FOLDER", "BOTTOM PRESS", "TRANSFER STATION", "POCKET CHAIN", "BOTTOM GUIDE", "TOP PREFOLD STATION", "FILLING STATION", "VALVE ASSEMBLY", "TOP FORMING STATION", "PUSHER", "TRANSFER STATION", "SHEATHING", "POCKET CLEANING", "LUBRICATION", "COOLING", "PNEUMATIC", "TOP SEALING", "STEAM INJECTION", "H2O2 SYSTEM", "STERI HOODS FIL STAT", "STERILE AIR GENERATION", "EXHAUST SYSTEM", "ELEC PARTS GENERAL", "ELEC CONTROL SYSTEM"],
    "BUFFER": ["BELT SPIDER", "Chain and Extrusion", "Infeed Outfeed Assembly", "Take-up Assembly", "Interface Asssembly", "Drive Assembly", "Lube Assembly", "Sprockets Assembly"],
    "SA": ["Drum box unit", "Straw cutting unit", "Straw ejecting unit", "Belt conveyor unit", "Main conveyor unit", "Separation unit", "Heating unit & Sensor unit", "Hotmelt gun unit", "Drum slant unit"],
    "SK": ["Separation and divider", "Grouping", "Film unwinding device", "Film draw forth", "Folding and lengthways sealing", " Crossways sealing and discharge", "Shrinking", "Aligning station"],
    "TP": ["Separation and divider", "Grouping", "Turning cassette and cross pusher", "Main infeed", "Flap guides", "Magazine", "Blank withdraw", "Tray transport", "Hold down flaps and", "Hotmelt application", "Wrap-around-attachment"],
    "ROBOT": [],
  },
  "2": {
    "CFA 124 - 36": ["DRIVE", "MAGAZINE", "OPENING STATION", "PUSHING FEEDER", "MANDREL WHEEL", "BOTTOM HEATER", "LAT BOTTOM FOLDER", "LONGITUD BOT FOLDER", "BOTTOM PRESS", "TRANSFER STATION", "POCKET CHAIN", "BOTTOM GUIDE", "TOP PREFOLD STATION", "FILLING STATION", "VALVE ASSEMBLY", "TOP FORMING STATION", "PUSHER", "TRANSFER STATION", "SHEATHING", "POCKET CLEANING", "LUBRICATION", "COOLING", "PNEUMATIC", "TOP SEALING", "STEAM INJECTION", "H2O2 SYSTEM", "STERI HOODS FIL STAT", "STERILE AIR GENERATION", "EXHAUST SYSTEM", "ELEC PARTS GENERAL", "ELEC CONTROL SYSTEM"],
    "BUFFER": ["BELT SPIDER", "Chain and Extrusion", "Infeed Outfeed Assembly", "Take-up Assembly", "Interface Asssembly", "Drive Assembly", "Lube Assembly", "Sprockets Assembly"],
    "SA": ["Drum box unit", "Straw cutting unit", "Straw ejecting unit", "Belt conveyor unit", "Main conveyor unit", "Separation unit", "Heating unit & Sensor unit", "Hotmelt gun unit", "Drum slant unit"],
    "SK": ["Separation and divider", "Grouping", "Film unwinding device", "Film draw forth", "Folding and lengthways sealing", " Crossways sealing and discharge", "Shrinking", "Aligning station"],
    "TP": ["Separation and divider", "Grouping", "Turning cassette and cross pusher", "Main infeed", "Flap guides", "Magazine", "Blank withdraw", "Tray transport", "Hold down flaps and", "Hotmelt application", "Wrap-around-attachment"],
    "ROBOT": [],
  },
  "12": {
    "CFA 124 - 36": ["DRIVE", "MAGAZINE", "OPENING STATION", "PUSHING FEEDER", "MANDREL WHEEL", "BOTTOM HEATER", "LAT BOTTOM FOLDER", "LONGITUD BOT FOLDER", "BOTTOM PRESS", "TRANSFER STATION", "POCKET CHAIN", "BOTTOM GUIDE", "TOP PREFOLD STATION", "FILLING STATION", "VALVE ASSEMBLY", "TOP FORMING STATION", "PUSHER", "TRANSFER STATION", "SHEATHING", "POCKET CLEANING", "LUBRICATION", "COOLING", "PNEUMATIC", "TOP SEALING", "STEAM INJECTION", "H2O2 SYSTEM", "STERI HOODS FIL STAT", "STERILE AIR GENERATION", "EXHAUST SYSTEM", "ELEC PARTS GENERAL", "ELEC CONTROL SYSTEM"],
    "BUFFER": ["BELT SPIDER", "Chain and Extrusion", "Infeed Outfeed Assembly", "Take-up Assembly", "Interface Asssembly", "Drive Assembly", "Lube Assembly", "Sprockets Assembly"],
    "SA": ["Drum box unit", "Straw cutting unit", "Straw ejecting unit", "Belt conveyor unit", "Main conveyor unit", "Separation unit", "Heating unit & Sensor unit", "Hotmelt gun unit", "Drum slant unit"],
    "SK": ["Separation and divider", "Grouping", "Film unwinding device", "Film draw forth", "Folding and lengthways sealing", " Crossways sealing and discharge", "Shrinking", "Aligning station"],
    "TP": ["Separation and divider", "Grouping", "Turning cassette and cross pusher", "Main infeed", "Flap guides", "Magazine", "Blank withdraw", "Tray transport", "Hold down flaps and", "Hotmelt application", "Wrap-around-attachment"],
  },
  "15": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MEURER": ["INFEED DIVIDER", "SEPARATING", "GROUPING", "FOLDING CHANNEL"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "16": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MEURER": ["INFEED DIVIDER", "SEPARATING", "GROUPING", "FOLDING CHANNEL", "SHRINKER", "FILM"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "25": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "SW40": ["DIVIDER", "WRAPPER MODULE 1", "WRAPPER MODULE 2", "SHRINKER", "CONVEYOR MODULE"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "29": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MEURER": ["INFEED DIVIDER", "SEPARATING", "GROUPING", "FOLDING CHANNEL"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "3(2X3)": {
    "A3F": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "CAP25": ["CAPPING UNIT", "CAPPING SORTING UNIT", "ELECTRICAL EQUIPMENT"],
    "DIMC": ["PAPER WEB", "PUNCH ARRANGEMENT", "MOULDING ARRANGEMENT", "GRANULATE UNIT", "PNEUMATIC UNITS", "COOLING SYSTEM", "ELECTRICAL SYSTEM"],
    "CBP32": ["Infeed Unit", "Pattern Forming", "Tray Forming", "Magazine Unit", "Wrap Around Unit", "Electrical Equipment"],
  },
  "3(2X6)": {
    "A3F": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "CAP25": ["CAPPING UNIT", "CAPPING SORTING UNIT", "ELECTRICAL EQUIPMENT"],
    "DIMC": ["PAPER WEB", "PUNCH ARRANGEMENT", "MOULDING ARRANGEMENT", "GRANULATE UNIT", "PNEUMATIC UNITS", "COOLING SYSTEM", "ELECTRICAL SYSTEM"],
    "CBP32": ["Infeed Unit", "Pattern Forming", "Tray Forming", "Magazine Unit", "Wrap Around Unit", "Electrical Equipment"],
  },
  "7": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MS30": ["Infeed Unit", "Flight Bar", "Film Magazine", "Machine Body", "Cutting Unit", "Wrapping", "Shrink Tunnel"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "8": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MS30": ["Infeed Unit", "Flight Bar", "Film Magazine", "Machine Body", "Cutting Unit", "Wrapping", "Shrink Tunnel"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "9": {
    "A3S": ["SupperTructure", "Main Body", "Drive Unit", "Final Folder", "Automative Splicing Unit", "Electrical Systems"],
    "BUFFER": ["External Infeed", "Accumulator", "Extelnal Outfeed", "Electrical Equipment"],
    "SA30": ["Conveyor Section", "Applicator", "Hotmelt Equipment", "Machine Body", "Machine Covering", "Air Equipment", "Electrical Cabinet"],
    "MS30": ["Infeed Unit", "Flight Bar", "Film Magazine", "Machine Body", "Cutting Unit", "Wrapping", "Shrink Tunnel"],
    "CBP30": ["Infeed Unit", "Magazine Unit", "Grouping Unit", "Feed Unit", "Base Unit", "Wrap Around Unit"],
  },
  "11": {
    "A1": ["AUTOMATIC SPLICING UNIT", "SUPPER STRUCTURE", "PLATFORM", "MAIN BODY"],
    "ROBOT": ["MÁY CẤP THÙNG", "ROBOT", "MÁY DÁN THÙNG"],
  },
  "23": {
    "A1": ["AUTOMATIC SPLICING UNIT", "SUPPER STRUCTURE", "PLATFORM", "MAIN BODY"],
    "CBP12": ["INFEED UNIT", "GROUPING UNIT", "MERGE UNIT", "MAGAZINE UNIT", "BLANK PICKER", "BOX FOLDING UNIT", "BOX TRANSPORT", "OUTFEED", "FRAME", "DOOR AND COVER", "SUPPLY UNIT"],
  },
};

function _pmEsc(s) {
  if (window._esc) return window._esc(s);
  return String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m]));
}

function _pmParseImgList(v) {
  const s = String(v || "").trim();
  if (!s) return [];
  // JSON array
  try {
    const a = JSON.parse(s);
    if (Array.isArray(a)) return a.map(x => String(x || "").trim()).filter(Boolean);
  } catch { }
  // legacy delimiter
  if (s.includes("||")) return s.split("||").map(x => x.trim()).filter(Boolean);
  // legacy single
  return [s];
}

function _pmSetImgList(hiddenEl, arr) {
  const uniq = Array.from(new Set((arr || []).map(x => String(x || "").trim()).filter(Boolean)));
  hiddenEl.value = JSON.stringify(uniq);
  return uniq;
}

async function _pmApiJson(url, method, data) {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || j.ok === false) throw new Error(j?.error || res.statusText || "Request failed");
  return j;
}

function _pmGetCumMayOptions(line) {
  const map = PM_LINE_MACHINE_MAP[line];
  return map ? Object.keys(map) : [];
}

function _pmGetMayOptions(line, cumMay) {
  const map = PM_LINE_MACHINE_MAP[line];
  if (!map) return [];
  return Array.isArray(map[cumMay]) ? map[cumMay] : [];
}

let __pmEmpBound = false;

function initPmReportEmp() {
  if (__pmEmpBound) return;
  __pmEmpBound = true;

  document.getElementById("btnPmEmpReload")?.addEventListener("click", pmReportEmpLoad);
  document.getElementById("btnPmEmpAdd")?.addEventListener("click", pmReportEmpAddEmptyRow);
  document.getElementById("pmEmpLineFilter")?.addEventListener("change", pmReportEmpLoad);
}

async function pmReportEmpLoadMeta() {
  const meta = await apiGET("/api/employee/pm-report/meta");
  const lines = Array.isArray(meta.lines) ? meta.lines : [];
  window.__PM_EMP_LINES = lines;

  const sel = document.getElementById("pmEmpLineFilter");
  if (!sel) return;

  const cur = sel.value;
  sel.innerHTML =
    `<option value="">Tất cả</option>` +
    lines.map((l) => `<option value="${_pmEsc(l)}">${_pmEsc(l)}</option>`).join("");

  // restore selection if possible
  if (cur && lines.includes(cur)) sel.value = cur;
}

function _pmDateToTs(v) {
  if (v == null) return 0;
  if (v instanceof Date && !isNaN(v.getTime())) return v.getTime();

  const s = String(v).trim();
  if (!s) return 0;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00`);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("/");
    const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00`);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split("-");
    const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00`);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }

  const d = new Date(s);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

function _pmSortNewestFirst(items) {
  return [...(Array.isArray(items) ? items : [])].sort((a, b) => {
    const timeA = Math.max(
      _pmDateToTs(a?.ngayLam),
      _pmDateToTs(a?.updatedAt),
      _pmDateToTs(a?.createdAt)
    );
    const timeB = Math.max(
      _pmDateToTs(b?.ngayLam),
      _pmDateToTs(b?.updatedAt),
      _pmDateToTs(b?.createdAt)
    );

    if (timeB !== timeA) return timeB - timeA;

    const ttA = Number.parseInt(String(a?.tt ?? "").replace(/[^\d-]/g, ""), 10);
    const ttB = Number.parseInt(String(b?.tt ?? "").replace(/[^\d-]/g, ""), 10);

    if (Number.isFinite(ttB) && Number.isFinite(ttA) && ttB !== ttA) {
      return ttB - ttA;
    }

    return String(b?.tt || "").localeCompare(String(a?.tt || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

async function pmReportEmpLoad() {
  await pmReportEmpLoadMeta();

  const sel = document.getElementById("pmEmpLineFilter");
  const line = (sel?.value || "").trim();

  const url = line ? `/api/employee/pm-report?line=${encodeURIComponent(line)}` : `/api/employee/pm-report`;
  const data = await apiGET(url);
  const items = _pmSortNewestFirst(Array.isArray(data.items) ? data.items : []);

  pmReportEmpRender(items);
}

function pmReportEmpRender(items) {
  const tbody = document.querySelector("#pmEmpTable tbody");
  if (!tbody) return;

  const lines = window.__PM_EMP_LINES || [];

  tbody.innerHTML = items.map((it) => pmReportEmpRowHtml(it, lines)).join("");

  // bind row events
  tbody.querySelectorAll("tr[data-tt]").forEach((tr) => pmReportEmpBindRow(tr));
}

function pmReportEmpRowHtml(it, lines) {
  const tt = String(it.tt || "").trim();
  const lineVal = String(it.line || "").trim();
  const cumVal = String(it.cumMay || "").trim();
  const mayVal = String(it.may || "").trim();
  const hinhAnh = String(it.hinhAnh || "").trim();

  const imgUrl = !hinhAnh
    ? ""
    : (hinhAnh.startsWith("data:image")
      ? hinhAnh
      : `/api/employee/pm-report/image/${encodeURIComponent(hinhAnh)}`);

  const lineOptions = (lines || []).map(l => {
    const v = String(l || "").trim();
    const sel = v === lineVal ? "selected" : "";
    return `<option value="${_pmEsc(v)}" ${sel}>${_pmEsc(v)}</option>`;
  }).join("");

  return `
  <tr data-tt="${_pmEsc(tt)}" data-cum="${_pmEsc(cumVal)}" data-may="${_pmEsc(mayVal)}">
    <td><input class="pm-nguoi" value="${_pmEsc(it.nguoiThucHien || "")}" readonly></td>
    <td><input class="pm-ngay" type="date" value="${_pmEsc(it.ngayLam || "")}"></td>
    <td><input class="pm-nghin" value="${_pmEsc(it.nghinGio || "")}"></td>

    <td>
      <select class="pm-line">
        ${lineOptions}
      </select>
    </td>

    <td><select class="pm-cum"></select></td>
    <td><select class="pm-may"></select></td>

    <td><textarea class="pm-mota">${_pmEsc(it.moTa || "")}</textarea></td>
    <td><input class="pm-mapart" value="${_pmEsc(it.maPart || "")}"></td>
    <td><textarea class="pm-hanhdong">${_pmEsc(it.hanhDong || "")}</textarea></td>
    <td><textarea class="pm-dexuat">${_pmEsc(it.deXuat || "")}</textarea></td>

    <td class="pm-imgcell">
      <div class="pm-imgwrap">
        ${(() => {
      const imgs = _pmParseImgList(hinhAnh);
      if (!imgs.length) {
        return `<img class="pm-thumb pm-thumb--placeholder" src="">`;
      }
      return imgs.map((val, idx) => {
        const url = val.startsWith("data:image")
          ? val
          : `/api/employee/pm-report/image/${encodeURIComponent(val)}`;
        return `
              <div class="pm-imgitem" data-idx="${idx}">
                <img class="pm-thumb" src="${_pmEsc(url)}">
                <button type="button" class="pm-imgdel" title="Xóa ảnh">×</button>
              </div>
            `;
      }).join("");
    })()}
      </div>

      <input class="pm-hinhanh" type="hidden" value="${_pmEsc(hinhAnh || "")}">
      <input class="pm-imgfile" type="file" accept="image/*" multiple>
    </td>

    <td><input class="pm-chuy" value="${_pmEsc(it.chuY || "")}"></td>

    <td class="pmreport-actions">
      <button class="pm-save">Lưu</button>
      <button class="pm-del">Xóa</button>
    </td>
  </tr>`;
}

function pmReportEmpBindRow(tr) {
  const lineEl = tr.querySelector(".pm-line");
  const cumEl = tr.querySelector(".pm-cum");
  const mayEl = tr.querySelector(".pm-may");

  const fileInput = tr.querySelector(".pm-imgfile");
  const hiddenName = tr.querySelector(".pm-hinhanh");   // chứa JSON list
  const wrap = tr.querySelector(".pm-imgwrap");

  // ---------- helpers ----------
  const refreshMay = () => {
    const line = (lineEl?.value || "").trim();
    const cum = (cumEl?.value || "").trim();

    const mays = _pmGetMayOptions(line, cum);
    const curMay = mayEl?.dataset?.cur || "";

    if (mayEl) {
      mayEl.innerHTML = mays.length
        ? `<option value=""></option>` + mays.map(m => `<option value="${_pmEsc(m)}">${_pmEsc(m)}</option>`).join("")
        : `<option value="">(Chưa cấu hình)</option>`;

      if (curMay && mays.includes(curMay)) mayEl.value = curMay;
      else mayEl.value = "";
    }
  };

  const refreshCumMay = () => {
    const line = (lineEl?.value || "").trim();

    const cums = _pmGetCumMayOptions(line);
    const curCum = cumEl?.dataset?.cur || "";

    if (cumEl) {
      cumEl.innerHTML = cums.length
        ? `<option value=""></option>` + cums.map(c => `<option value="${_pmEsc(c)}">${_pmEsc(c)}</option>`).join("")
        : `<option value="">(Chưa cấu hình)</option>`;

      if (curCum && cums.includes(curCum)) cumEl.value = curCum;
      else cumEl.value = "";
    }

    refreshMay();
  };

  const renderImgs = () => {
    if (!wrap || !hiddenName) return;

    const imgs = _pmParseImgList(hiddenName.value);
    if (!imgs.length) {
      wrap.innerHTML = `<img class="pm-thumb pm-thumb--placeholder" src="">`;
      return;
    }

    wrap.innerHTML = imgs.map((val, idx) => {
      const url = val.startsWith("data:image")
        ? val
        : `/api/employee/pm-report/image/${encodeURIComponent(val)}`;

      return `
        <div class="pm-imgitem" data-idx="${idx}">
          <img class="pm-thumb" src="${_pmEsc(url)}">
          <button type="button" class="pm-imgdel" title="Xóa ảnh">×</button>
        </div>
      `;
    }).join("");
  };

  // ---------- init current selected from row attrs ----------
  if (cumEl) cumEl.dataset.cur = tr.getAttribute("data-cum") || "";
  if (mayEl) mayEl.dataset.cur = tr.getAttribute("data-may") || "";

  refreshCumMay();
  renderImgs();

  // ---------- events: line/cum change ----------
  lineEl?.addEventListener("change", () => {
    if (cumEl) cumEl.dataset.cur = "";
    if (mayEl) mayEl.dataset.cur = "";
    refreshCumMay();
  });

  cumEl?.addEventListener("change", () => {
    if (mayEl) mayEl.dataset.cur = "";
    refreshMay();
  });

  // ---------- save row ----------
  tr.querySelector(".pm-save")?.addEventListener("click", async () => {
    const tt = String(tr.getAttribute("data-tt") || "").trim();

    const payload = {
      ngayLam: (tr.querySelector(".pm-ngay")?.value || "").trim(),
      nghinGio: (tr.querySelector(".pm-nghin")?.value || "").trim(),
      line: (lineEl?.value || "").trim(),
      cumMay: (cumEl?.value || "").trim(),
      may: (mayEl?.value || "").trim(),
      moTa: (tr.querySelector(".pm-mota")?.value || "").trim(),
      maPart: (tr.querySelector(".pm-mapart")?.value || "").trim(),
      hanhDong: (tr.querySelector(".pm-hanhdong")?.value || "").trim(),
      deXuat: (tr.querySelector(".pm-dexuat")?.value || "").trim(),
      // IMPORTANT: giữ nguyên chuỗi JSON "[]"/"["a","b"]"
      hinhAnh: (hiddenName?.value ?? "").trim(),
      chuY: (tr.querySelector(".pm-chuy")?.value || "").trim(),
    };

    try {
      if (!payload.line) throw new Error("Bạn chưa chọn Line");

      if (tt && /^\d+$/.test(tt)) {
        await _pmApiJson(`/api/employee/pm-report/update/${encodeURIComponent(tt)}`, "POST", payload);
      } else {
        await _pmApiJson(`/api/employee/pm-report/add`, "POST", payload);
      }

      await pmReportEmpLoad();
      toast?.success?.("Đã lưu");
    } catch (e) {
      console.error(e);
      toast?.error?.(e?.message || "Lỗi lưu");
    }
  });

  // ---------- delete row ----------
  tr.querySelector(".pm-del")?.addEventListener("click", async () => {
    const tt = String(tr.getAttribute("data-tt") || "").trim();

    // dòng mới chưa có TT thật -> remove UI thôi
    if (!tt || !/^\d+$/.test(tt)) {
      tr.remove();
      return;
    }

    if (!confirm(`Xóa dòng TT=${tt}?`)) return;

    try {
      await _pmApiJson(`/api/employee/pm-report/delete/${encodeURIComponent(tt)}`, "DELETE");
      await pmReportEmpLoad();
      toast?.success?.("Đã xóa");
    } catch (e) {
      console.error(e);
      toast?.error?.(e?.message || "Lỗi xóa");
    }
  });

  // ---------- delete one image in UI ----------
  wrap?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".pm-imgdel");
    if (!btn) return;

    const item = btn.closest(".pm-imgitem");
    const idx = Number(item?.dataset?.idx);
    if (!Number.isFinite(idx)) return;

    const imgs = _pmParseImgList(hiddenName.value);
    imgs.splice(idx, 1);
    _pmSetImgList(hiddenName, imgs);
    renderImgs();
  });

  // ---------- upload multiple ----------
  fileInput?.addEventListener("change", async () => {
    const files = Array.from(fileInput.files || []);
    if (!files.length) return;

    try {
      const cur = _pmParseImgList(hiddenName.value);
      const set = new Set(cur);

      for (const f of files) {
        const fd = new FormData();
        fd.append("image", f);

        const res = await fetch("/api/employee/pm-report/upload-image", {
          method: "POST",
          credentials: "include",
          body: fd,
        });

        const j = await res.json().catch(() => null);
        if (!res.ok || !j || j.ok === false) {
          throw new Error(j?.error || res.statusText || "Upload failed");
        }

        const val = String(j.fileName || j.filename || j.dataUrl || "").trim();
        if (val) set.add(val);
      }

      _pmSetImgList(hiddenName, Array.from(set));
      renderImgs();
      fileInput.value = "";
      toast?.success?.("Đã upload ảnh");
    } catch (e) {
      console.error(e);
      toast?.error?.(e?.message || "Lỗi upload ảnh");
      fileInput.value = "";
    }
  });
}
// =========================
// PM REPORT - IMAGE VIEWER (Zoom / Prev / Next / Wheel zoom / Drag)
// Chỉ cần trong cell có <img class="pm-thumb" src="..."> là hoạt động
// =========================
(function pmReportImgViewerInitOnce() {
  if (window.__PM_IMG_VIEWER__) return;
  window.__PM_IMG_VIEWER__ = true;

  const box = document.getElementById("pmImgViewer");
  const imgEl = document.getElementById("pmImgViewerImg");
  const metaEl = document.getElementById("pmImgViewerMeta");
  const stripEl = document.getElementById("pmImgViewerStrip");
  const stageEl = document.getElementById("pmImgViewerStage");

  if (!box || !imgEl || !metaEl || !stripEl || !stageEl) return;

  let urls = [];
  let idx = 0;
  let thumbEls = [];
  let loadToken = 0;
  const preloadSet = new Set();

  // transform state
  let scale = 1;
  let tx = 0;
  let ty = 0;

  // drag
  let dragging = false;
  let startX = 0, startY = 0;
  let startTx = 0, startTy = 0;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function applyTransform() {
    imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  }

  function resetTransform() {
    scale = 1;
    tx = 0;
    ty = 0;
    applyTransform();
  }

  function setMeta() {
    metaEl.textContent = `${urls.length ? (idx + 1) : 0}/${urls.length || 0}`;
  }

  function setActiveThumb() {
    thumbEls.forEach((el, i) => {
      el.classList.toggle("is-active", i === idx);
    });
  }

  function preloadImage(url) {
    if (!url || preloadSet.has(url)) return;
    preloadSet.add(url);

    const im = new Image();
    im.decoding = "async";
    im.loading = "eager";
    im.src = url;
  }

  function preloadAround(index) {
    if (!urls.length) return;
    preloadImage(urls[index]);
    if (urls.length > 1) {
      preloadImage(urls[(index + 1) % urls.length]);
      preloadImage(urls[(index - 1 + urls.length) % urls.length]);
    }
  }

  function renderStrip() {
    stripEl.innerHTML = "";
    thumbEls = urls.map((u, i) => {
      const t = document.createElement("img");
      t.className = "pmviewer__thumb" + (i === idx ? " is-active" : "");
      t.src = u;
      t.alt = "thumb";
      t.onclick = () => openAt(i);
      stripEl.appendChild(t);
      preloadImage(u);
      return t;
    });
  }

  function fitToStage() {
    tx = 0;
    ty = 0;

    const sw = stageEl.clientWidth || 1;
    const sh = stageEl.clientHeight || 1;
    const iw = imgEl.naturalWidth || 1;
    const ih = imgEl.naturalHeight || 1;

    const s = Math.min(sw / iw, sh / ih);
    scale = clamp(s, 0.1, 6);
    applyTransform();
  }

  function openAt(i) {
    if (!urls.length) return;

    idx = clamp(i, 0, urls.length - 1);
    const nextUrl = urls[idx];

    setMeta();
    setActiveThumb();
    resetTransform();
    preloadAround(idx);

    const currentSrc = (imgEl.getAttribute("src") || "").trim();

    if (currentSrc === nextUrl) {
      if (imgEl.complete && imgEl.naturalWidth) {
        fitToStage();
      } else {
        const token = ++loadToken;
        imgEl.onload = () => {
          if (token !== loadToken) return;
          fitToStage();
        };
      }
      return;
    }

    const token = ++loadToken;
    imgEl.onload = () => {
      if (token !== loadToken) return;
      fitToStage();
    };

    imgEl.src = nextUrl;

    if (imgEl.complete && imgEl.naturalWidth) {
      fitToStage();
    }
  }

  function openViewer(list, startIndex = 0) {
    urls = Array.isArray(list) ? [...new Set(list.filter(Boolean))] : [];
    if (!urls.length) return;

    idx = clamp(startIndex, 0, urls.length - 1);

    box.classList.add("is-open");
    box.setAttribute("aria-hidden", "false");

    renderStrip();
    openAt(idx);
  }

  function closeViewer() {
    box.classList.remove("is-open");
    box.setAttribute("aria-hidden", "true");
    urls = [];
    idx = 0;
    thumbEls = [];
    stripEl.innerHTML = "";
    loadToken++;
    imgEl.onload = null;
    resetTransform();
    // không xóa imgEl.src để lần mở lại mượt hơn
  }

  function next() {
    if (urls.length) openAt((idx + 1) % urls.length);
  }

  function prev() {
    if (urls.length) openAt((idx - 1 + urls.length) % urls.length);
  }

  function zoom(delta, cx, cy) {
    const prevScale = scale;
    scale = clamp(scale + delta, 0.1, 6);

    const rect = stageEl.getBoundingClientRect();
    const x = cx - rect.left - rect.width / 2;
    const y = cy - rect.top - rect.height / 2;

    const k = scale / prevScale;
    tx = x - k * (x - tx);
    ty = y - k * (y - ty);

    applyTransform();
  }

  box.addEventListener("click", (e) => {
    const act = e.target?.dataset?.act;
    if (!act) return;

    if (act === "close") closeViewer();
    else if (act === "next") next();
    else if (act === "prev") prev();
    else if (act === "zoomin") {
      const r = stageEl.getBoundingClientRect();
      zoom(0.15, r.left + stageEl.clientWidth / 2, r.top + stageEl.clientHeight / 2);
    } else if (act === "zoomout") {
      const r = stageEl.getBoundingClientRect();
      zoom(-0.15, r.left + stageEl.clientWidth / 2, r.top + stageEl.clientHeight / 2);
    } else if (act === "fit") {
      fitToStage();
    }

    e.stopPropagation();
  });

  box.addEventListener("mousedown", (e) => {
    if (e.target === box) closeViewer();
  });

  document.addEventListener("keydown", (e) => {
    if (!box.classList.contains("is-open")) return;
    if (e.key === "Escape") closeViewer();
    if (e.key === "ArrowRight") next();
    if (e.key === "ArrowLeft") prev();
  });

  stageEl.addEventListener("wheel", (e) => {
    if (!box.classList.contains("is-open")) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.12 : 0.12;
    zoom(delta, e.clientX, e.clientY);
  }, { passive: false });

  imgEl.addEventListener("mousedown", (e) => {
    if (!box.classList.contains("is-open")) return;
    dragging = true;
    imgEl.classList.add("is-dragging");
    startX = e.clientX;
    startY = e.clientY;
    startTx = tx;
    startTy = ty;
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    tx = startTx + (e.clientX - startX);
    ty = startTy + (e.clientY - startY);
    applyTransform();
  });

  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    imgEl.classList.remove("is-dragging");
  });

  window.addEventListener("resize", () => {
    if (!box.classList.contains("is-open")) return;
    if (imgEl.complete && imgEl.naturalWidth) fitToStage();
  });

  document.addEventListener("click", (e) => {
    const thumb = e.target.closest("img.pm-thumb");
    if (!thumb) return;

    const table = thumb.closest("table.pmreport-table");
    if (!table) return;

    const cell = thumb.closest("td") || thumb.parentElement;
    if (!cell) return;

    const all = [...cell.querySelectorAll("img.pm-thumb")]
      .map(x => (x.getAttribute("src") || "").trim())
      .filter(Boolean);

    if (!all.length) return;

    const startIndex = Math.max(0, all.indexOf((thumb.getAttribute("src") || "").trim()));
    openViewer(all, startIndex);
  });

  window.pmOpenImgViewer = openViewer;
  window.pmCloseImgViewer = closeViewer;
})();

function pmReportEmpAddEmptyRow() {
  const tbody = document.querySelector("#pmEmpTable tbody");
  if (!tbody) return;

  const lines = window.__PM_EMP_LINES || [];

  const it = {
    tt: "",
    nguoiThucHien: "",
    ngayLam: "",
    nghinGio: "",
    line: lines[0] || "",   //  default line để select có giá trị
    cumMay: "",
    may: "",
    moTa: "",
    maPart: "",
    hanhDong: "",
    deXuat: "",
    hinhAnh: "",
    chuY: "",
  };

  const html = pmReportEmpRowHtml(it, lines);
  tbody.insertAdjacentHTML("afterbegin", html);

  const tr = tbody.querySelector("tr[data-tt]"); // row mới nhất vừa add lên đầu
  pmReportEmpBindRow(tr);
}
