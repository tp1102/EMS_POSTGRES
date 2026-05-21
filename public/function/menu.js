// --- Biến toàn cục ---
const sidebar = document.getElementById('sidebar');
const toggleBtn = document.getElementById('toggleSidebar');
const logoutBtn = document.getElementById('logoutBtn');
const userName = document.getElementById('userName');
const avatar = document.getElementById('userAvatar');
const popup = document.getElementById('userPopup');
const menuItems = document.querySelectorAll('.menu-item');
const screens = document.querySelectorAll('.screen');

const taskNotifyBtn = document.getElementById('taskNotifyBtn');
const taskNotifyBadge = document.getElementById('taskNotifyBadge');
const taskNotifyPopup = document.getElementById('taskNotifyPopup');
const taskNotifyClose = document.getElementById('taskNotifyClose');
const taskNotifySummary = document.getElementById('taskNotifySummary');
const taskNotifyTitle = document.getElementById('taskNotifyTitle');
const taskNotifyStats = document.getElementById('taskNotifyStats');
const taskNotifyEventSection = document.getElementById('taskNotifyEventSection');
const taskNotifyEventList = document.getElementById('taskNotifyEventList');
const taskNotifyShiftSection = document.getElementById('taskNotifyShiftSection');
const taskNotifyShiftList = document.getElementById('taskNotifyShiftList');
const taskNotifyTaskSectionTitle = document.getElementById('taskNotifyTaskSectionTitle');
const taskNotifyItemsList = document.getElementById('taskNotifyItemsList');

let __taskNotifyTimer = null;
let __taskNotifyLoadedOnce = false;

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  return s;
}

function taskStatusHtml(item) {
  const cancelled = String(item?.isCancelled || '').toUpperCase() === 'TRUE';
  const done = String(item?.isDone || '').toUpperCase() === 'TRUE';

  if (cancelled) return `<span class="task-status-pill cancelled">Đã hủy</span>`;
  if (done) return `<span class="task-status-pill done">Hoàn thành</span>`;
  return `<span class="task-status-pill pending">Đang mở</span>`;
}

function fmtDateTime(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  return s.replace('T', ' ');
}

function shiftStatusHtml(item) {
  const status = String(item?.status || '').trim();
  const labelMap = {
    'upcoming': 'Sắp vào ca',
    'in-progress': 'Đang trong ca',
    'ended': 'Đã qua',
    'tomorrow': 'Ca ngày mai'
  };
  return `<span class="shift-status-pill ${escHtml(status || 'upcoming')}">${escHtml(labelMap[status] || 'Thông báo ca')}</span>`;
}

function renderTaskNotifyStats(summary = {}) {
  if (!taskNotifyStats) return;
  const cards = [
    ['Đang mở', Number(summary.pending || 0)],
    ['Hoàn thành', Number(summary.done || 0)],
    ['Đã hủy', Number(summary.cancelled || 0)],
    ['Thông báo ca', Number(summary.shiftAlerts || 0)],
    ['Thông báo hệ thống', Number(summary.eventUnreadCount || summary.eventCount || 0)]
  ];
  taskNotifyStats.innerHTML = cards.map(([label, value]) => `
    <div class="task-notify-stat-card">
      <div class="task-notify-stat-label">${escHtml(label)}</div>
      <div class="task-notify-stat-value">${value}</div>
    </div>
  `).join('');
}

function eventTypeLabel(meta = {}) {
  const type = String(meta?.type || '').trim().toLowerCase();

  if (type === 'rcfa-status') return 'RCFA';
  if (type === 'improvement-status') return 'Cải tiến';
  if (type === 'improvement-submitted') return 'Cải tiến mới';
  if (type === 'rcfa-pending-admin') return 'RCFA chờ duyệt';
  if (type === 'improvement-pending-admin') return 'Cải tiến chờ duyệt';

  return 'Hệ thống';
}

function eventStatusHtml(item = {}) {
  const type = String(item?.meta?.type || '').trim().toLowerCase();
  const status = String(item?.meta?.status || '').trim().toLowerCase();

  if (type === 'rcfa-status') {
    const rcfaMap = {
      tracking: 'Đã duyệt',
      notapproved: 'Không duyệt',
      'second time': 'Làm lại',
    };
    return `<span class="task-status-pill pending">${escHtml(rcfaMap[status] || 'RCFA')}</span>`;
  }

  if (type === 'improvement-status') {
    const impMap = {
      confirmed: 'Đã xác nhận',
      approved: 'Đã duyệt',
      rejected: 'Từ chối',
      neededit: 'Cần sửa',
    };
    return `<span class="task-status-pill pending">${escHtml(impMap[status] || 'Cải tiến')}</span>`;
  }

  if (type === 'improvement-submitted') {
    return `<span class="task-status-pill pending">Mới</span>`;
  }

  if (type === 'rcfa-pending-admin') {
    const txt = status === 'second time' ? 'Chờ duyệt lại' : 'Chờ duyệt';
    return `<span class="task-status-pill pending">${escHtml(txt)}</span>`;
  }

  if (type === 'improvement-pending-admin') {
    const txt = status === 'confirmed' ? 'Chờ duyệt' : 'Chờ xác nhận';
    return `<span class="task-status-pill pending">${escHtml(txt)}</span>`;
  }

  return `<span class="task-status-pill pending">Thông báo</span>`;
}

function renderTaskNotifyEvents(items = []) {
  if (!taskNotifyEventSection || !taskNotifyEventList) return;

  taskNotifyEventSection.style.display = '';

  if (!items.length) {
    taskNotifyEventList.innerHTML = `<div class="task-notify-empty-card">Không có thông báo hệ thống.</div>`;
    return;
  }

  taskNotifyEventList.innerHTML = items.map((item) => `
    <div class="task-notify-card ${item.read ? '' : 'is-unread'}">
      <div class="task-notify-card-top">
        <div>
          <div class="task-notify-card-title">${escHtml(item.title || 'Thông báo')}</div>
          <div class="task-notify-card-meta">
            <span class="task-notify-chip">🔔 ${escHtml(eventTypeLabel(item.meta || {}))}</span>
            ${item?.meta?.line ? `<span class="task-notify-chip">🏭 Line ${escHtml(item.meta.line)}</span>` : ''}
            ${item?.meta?.date ? `<span class="task-notify-chip">📅 ${escHtml(fmtDate(item.meta.date))}</span>` : ''}
            <span class="task-notify-chip">🕒 ${escHtml(fmtDateTime(item.createdAt || ''))}</span>
          </div>
        </div>
        <div>${eventStatusHtml(item)}</div>
      </div>
      <div class="task-notify-note">${escHtml(item.body || '')}</div>
    </div>
  `).join('');
}

function renderTaskNotifyTasks(items = [], role = 'employee') {
  if (!taskNotifyItemsList) return;

  if (taskNotifyTaskSectionTitle) {
    taskNotifyTaskSectionTitle.textContent =
      role === 'admin'
        ? 'Nhiệm vụ trong phạm vi quản lý'
        : role === 'supervisor'
          ? 'Nhiệm vụ trong line quản lý'
          : 'Nhiệm vụ của bạn';
  }

  if (!items.length) {
    taskNotifyItemsList.innerHTML = `<div class="task-notify-empty-card">Không có thông báo nhiệm vụ.</div>`;
    return;
  }

  taskNotifyItemsList.innerHTML = items.map(item => `
    <div class="task-notify-card">
      <div class="task-notify-card-top">
        <div>
          <div class="task-notify-card-title">${escHtml(item.task || '')}</div>
          <div class="task-notify-card-meta">
            <span class="task-notify-chip">📅 ${escHtml(fmtDate(item.date))}</span>
            <span class="task-notify-chip">🏭 Line ${escHtml(item.line || '-')}</span>
            <span class="task-notify-chip">🕒 ${escHtml(item.shiftName || '-')}</span>
            ${role === 'admin' ? `<span class="task-notify-chip">👤 ${escHtml(item.employeeName || item.employeeId || '-')}</span>` : ''}
          </div>
        </div>
        <div>${taskStatusHtml(item)}</div>
      </div>
      <div class="task-notify-note">
        Tạo lúc: ${escHtml(fmtDateTime(item.createdAt || ''))}
      </div>
    </div>
  `).join('');
}

function renderTaskNotifyShifts(items = [], role = 'employee') {
  if (!taskNotifyShiftSection || !taskNotifyShiftList) return;

  const isEmployee = String(role || '').toLowerCase() === 'employee';
  taskNotifyShiftSection.style.display = isEmployee ? '' : 'none';
  if (!isEmployee) return;

  if (!items.length) {
    taskNotifyShiftList.innerHTML = `<div class="task-notify-empty-card">Không có thông báo giờ làm gần nhất.</div>`;
    return;
  }

  taskNotifyShiftList.innerHTML = items.map(item => `
    <div class="task-notify-card">
      <div class="task-notify-card-top">
        <div>
          <div class="task-notify-card-title">${escHtml(item.title || 'Thông báo giờ làm')}</div>
          <div class="task-notify-card-meta">
            <span class="task-notify-chip">📅 ${escHtml(fmtDate(item.date))}</span>
            <span class="task-notify-chip">🕒 ${escHtml(item.startTime || '--:--')} - ${escHtml(item.endTime || '--:--')}</span>
            <span class="task-notify-chip">🏭 Line ${escHtml(item.line || '-')}</span>
            <span class="task-notify-chip">🔖 ${escHtml(item.shiftName || '-')}</span>
          </div>
        </div>
        <div>${shiftStatusHtml(item)}</div>
      </div>
      <div class="task-notify-note">${escHtml(item.message || '')}</div>
    </div>
  `).join('');
}

function positionTaskNotifyPopup() {
  if (!taskNotifyBtn || !taskNotifyPopup) return;

  const rect = taskNotifyBtn.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const gap = 10;
  const popupWidth = Math.min(920, vw - 24);
  const popupHeight = Math.min(vh - 110, 720);

  let left = rect.right + gap;
  let top = Math.max(56, rect.top);

  // Nếu bị tràn phải thì kéo popup sang trái
  if (left + popupWidth > vw - 12) {
    left = vw - popupWidth - 12;
  }

  // Nếu sidebar đang ở sát trái, ưu tiên bám theo mép trái màn hình
  if (left < 12) left = 12;

  // Nếu bị tràn dưới
  if (top + popupHeight > vh - 12) {
    top = Math.max(56, vh - popupHeight - 12);
  }

  taskNotifyPopup.style.left = `${left}px`;
  taskNotifyPopup.style.top = `${top}px`;
  taskNotifyPopup.style.right = 'auto';
}

async function loadTaskNotifications(force = false) {
  try {
    const res = await fetch('/api/tasks/notifications', {
      credentials: 'same-origin',
      cache: 'no-store'
    });

    const data = await res.json();
    if (!data || !data.ok) throw new Error(data?.error || 'Lỗi tải dữ liệu');

    const role = String(data.role || '').toLowerCase();
    const summary = data.summary || {};
    const items = Array.isArray(data.items) ? data.items : [];
    const eventItems = Array.isArray(data.eventItems) ? data.eventItems : [];
    const shiftItems = Array.isArray(data.shiftItems) ? data.shiftItems : [];

    const badgeCount = Number(summary.badgeCount || 0);
    if (taskNotifyBadge) {
      if (badgeCount > 0) {
        taskNotifyBadge.style.display = 'inline-block';
        taskNotifyBadge.textContent = badgeCount > 99 ? '99+' : String(badgeCount);
      } else {
        taskNotifyBadge.style.display = 'none';
      }
    }

    if (taskNotifyTitle) {
      taskNotifyTitle.textContent =
        role === 'admin' ? 'Thông báo toàn hệ thống' : 'Thông báo của bạn';
    }

    if (taskNotifySummary) {
      taskNotifySummary.textContent =
        role === 'employee'
          ? 'Nhiệm vụ cá nhân, lịch làm và thông báo hệ thống của bạn'
          : role === 'supervisor'
            ? 'Thông báo nhiệm vụ trong line quản lý và các cập nhật RCFA/cải tiến liên quan'
            : 'Admin đang xem RCFA / cải tiến chờ xử lý trong phạm vi line hoặc nhân sự mình quản lý';
    }

    renderTaskNotifyStats(summary);
    renderTaskNotifyEvents(eventItems);
    renderTaskNotifyTasks(items, role);
    renderTaskNotifyShifts(shiftItems, role);

    __taskNotifyLoadedOnce = true;
    return data;
  } catch (err) {
    console.error('loadTaskNotifications error:', err);

    if (force) {
      if (taskNotifySummary) {
        taskNotifySummary.textContent = 'Không tải được thông báo nhiệm vụ';
      }
      if (taskNotifyStats) {
        renderTaskNotifyStats({ pending: 0, done: 0, cancelled: 0, shiftAlerts: 0 });
      }
      if (taskNotifyEventList) {
        taskNotifyEventList.innerHTML = `<div class="task-notify-empty-card">Không tải được dữ liệu</div>`;
      }
      if (taskNotifyShiftList) {
        taskNotifyShiftList.innerHTML = `<div class="task-notify-empty-card">Không tải được dữ liệu</div>`;
      }
      if (taskNotifyItemsList) {
        taskNotifyItemsList.innerHTML = `<div class="task-notify-empty-card">Không tải được dữ liệu</div>`;
      }
    }
  }
}

function bindTaskNotifyEvents() {
  if (taskNotifyBtn) {
    taskNotifyBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      popup.classList.remove('show');

      const willOpen = !taskNotifyPopup.classList.contains('show');
      taskNotifyPopup.classList.toggle('show', willOpen);

      if (willOpen) {
        positionTaskNotifyPopup();
      }

      if (willOpen && !__taskNotifyLoadedOnce) {
        await loadTaskNotifications(true);
      }
      if (willOpen) {
        const data = await loadTaskNotifications(true);

        const unreadStoredIds = (Array.isArray(data?.eventItems) ? data.eventItems : [])
          .filter(x => !x.read && !String(x.id || '').startsWith('admin-'))
          .map(x => String(x.id || '').trim())
          .filter(Boolean);

        if (unreadStoredIds.length > 0) {
          try {
            await fetch('/api/report/notifications/read', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ids: unreadStoredIds })
            });
            await loadTaskNotifications(false);
          } catch (err) {
            console.error('mark report notifications read error:', err);
          }
        }

        positionTaskNotifyPopup();
      }
    });
  }

  if (taskNotifyClose) {
    taskNotifyClose.addEventListener('click', (e) => {
      e.stopPropagation();
      taskNotifyPopup.classList.remove('show');
    });
  }
}

// =============================
// ROUTER (Menu-level)
// URL format: /menu/:screen/:sub?
// =============================
function parseMenuPath() {
  const p = (location.pathname || '').replace(/\/+$/, '');
  const parts = p.split('/').filter(Boolean);

  // expect: ["menu", screen, sub...]
  const idx = parts.indexOf('menu');
  if (idx < 0) return { screen: 'home', sub: '' };

  const screen = parts[idx + 1] || 'home';
  const sub = parts[idx + 2] || '';
  return { screen, sub };
}

function buildMenuPath(screen, sub = '') {
  let url = `/menu/${encodeURIComponent(screen)}`;
  if (sub) url += `/${encodeURIComponent(sub)}`;
  return url;
}

function setActiveScreenUI(screen) {
  // highlight sidebar
  menuItems.forEach(i => i.classList.toggle('active', i.dataset.screen === screen));

  // show screen panel
  screens.forEach(s => s.classList.remove('active'));
  const el = document.getElementById(screen);
  if (el) el.classList.add('active');
}

// =============================
// 1️⃣ XỬ LÝ GIAO DIỆN SIDEBAR
// =============================
toggleBtn.addEventListener('click', () => {
  if (window.innerWidth <= 768) {
    sidebar.classList.toggle('show');
    sidebar.classList.remove('collapsed');
  } else {
    sidebar.classList.toggle('collapsed');
  }

  if (taskNotifyPopup?.classList.contains('show')) {
    setTimeout(positionTaskNotifyPopup, 10);
  }
});

// 👉 Bấm bên ngoài sidebar (ngoài overlay & toggle) thì đóng
document.addEventListener('click', (e) => {
  if (window.innerWidth <= 768) {
    const isClickInsideSidebar = sidebar.contains(e.target);
    const isClickToggle = toggleBtn.contains(e.target);
    if (!isClickInsideSidebar && !isClickToggle) {
      sidebar.classList.remove('show');
    }
  }
});
// Khi resize lại về desktop thì reset trạng thái
window.addEventListener('resize', () => {
  if (window.innerWidth > 768) {
    sidebar.classList.remove('show');
  }

  if (taskNotifyPopup?.classList.contains('show')) {
    positionTaskNotifyPopup();
  }
});

// =============================
// 2️⃣ CHUYỂN MENU (Giao ca / Thiết bị / Critical)
// =============================
function navigateMenu(screen, sub = '', { push = true } = {}) {
  setActiveScreenUI(screen);

  // Expose base/sub for child modules
  window.__MENU_ROUTE = { screen, sub, base: `/menu/${screen}` };

  // Load module theo màn hình (lazy)
  if (screen === 'home') {
    loadHomeModule();
  }

  if (screen === 'handover') {
    // Handover is loaded once based on role (employee/supervisor/admin)
    // If module already mounted, just navigate its tab
    if (window.__handoverNavigate) {
      window.__handoverNavigate(sub || 'receive', { push: false });
    }
  }

  if (screen === 'devices') {
    loadEMSModule().then(() => {
      if (window.__emsNavigate) window.__emsNavigate(sub || 'main', { push: false });
    });
  }

  if (screen === 'critical') {
    loadCriticalModule();
  }

  if (screen === 'plan') {
    loadPlanModule().then(() => {
      if (window.__planNavigate) window.__planNavigate(sub || 'charts', { push: false });
    });
  }

  if (screen === 'admin') {
    loadAdminModule();
  }

  if (screen === 'report') {
    loadReportModule().then(() => {
      if (window.__reportNavigate) window.__reportNavigate(sub || 'day', { push: false });
    });
  }

  if (push) {
    history.pushState({ screen, sub }, '', buildMenuPath(screen, sub));
  }

  // Mobile: close sidebar overlay
  if (window.innerWidth <= 768) sidebar.classList.remove('show');
}

// Cho các dashboard/card bên trong module gọi điều hướng menu-level
window.navigateMenu = navigateMenu;

menuItems.forEach(item => {
  item.addEventListener('click', () => {
    const screen = item.dataset.screen;
    navigateMenu(screen, '', { push: true });
  });
});

// Back/Forward
window.addEventListener('popstate', () => {
  const r = parseMenuPath();
  navigateMenu(r.screen, r.sub, { push: false });
});

// =============================
// 3️⃣ XỬ LÝ AVATAR + POPUP
// =============================
avatar.addEventListener('click', (e) => {
  e.stopPropagation();
  taskNotifyPopup.classList.remove('show');
  popup.classList.toggle('show');
});

document.addEventListener('click', (e) => {
  if (!popup.contains(e.target) && !avatar.contains(e.target)) {
    popup.classList.remove('show');
  }

  if (
    taskNotifyPopup &&
    !taskNotifyPopup.contains(e.target) &&
    !taskNotifyBtn?.contains(e.target)
  ) {
    taskNotifyPopup.classList.remove('show');
  }
});

document.getElementById('infoBtn').addEventListener('click', () => {
  popup.classList.remove('show');
  // Admin: mở màn hình quản lý nhân viên (users.xlsx)
  if (window.role === 'admin') {
    window.location.href = '/public/admin_employees.html';
    return;
  }
  alert('Trang quản lý thông tin cá nhân (đang phát triển)');
});

document.getElementById('changePassBtn').addEventListener('click', async () => {
  popup.classList.remove('show');
  const oldPassword = prompt('Nhập mật khẩu cũ:');
  if (!oldPassword) return;
  const newPassword = prompt('Nhập mật khẩu mới:');
  if (!newPassword) return;
  const confirm = prompt('Xác nhận mật khẩu mới:');
  if (newPassword !== confirm) return alert('Mật khẩu xác nhận không khớp.');

  const res = await fetch('/api/user/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oldPassword, newPassword })
  });
  const data = await res.json();
  if (res.ok) alert(data.message);
  else alert(data.error || 'Lỗi đổi mật khẩu');
});

// =============================
// 4️⃣ ĐĂNG XUẤT
// =============================
logoutBtn.addEventListener('click', async () => {
  try {
    // 1️⃣ Unsubscribe push TRƯỚC
    await unsubscribePush();

    // 2️⃣ Gọi API logout
    const res = await fetch('/api/logout', {
      method: 'POST',
      credentials: 'include',
    });

    // 3️⃣ Xoá cache PWA
    if ('caches' in window) {
      const names = await caches.keys();
      for (let name of names) {
        await caches.delete(name);
      }
    }

    // 4️⃣ Redirect
    window.location.href = '/login';

  } catch (err) {
    console.error("Logout FE error:", err);
  }
});

// =============================
// 🧠 HÀM LẤY THÔNG TIN NGƯỜI DÙNG
// =============================
async function loadUserInfo() {
  try {
    const res = await fetch('/api/me');
    const data = await res.json();

    if (!data.user) {
      location.href = '/';
      return;
    }

    const { fullName, role, image } = data.user;

    // Gán global để EMS.js có thể đọc
    window.role = role;

    // Hiện menu Admin Tasks CHỈ cho admin
    const adminItem = document.getElementById('adminMenuItem');
    if (adminItem) {
      const isAdmin = role === 'admin';
      adminItem.style.display = isAdmin ? '' : 'none';
    }

    // Hiện menu Report cho supervisor + admin
    const reportItem = document.getElementById('reportMenuItem');
    if (reportItem) {
      const canSeeReport = role === 'supervisor' || role === 'admin';
      reportItem.style.display = canSeeReport ? '' : 'none';
    }

    const roleLabel =
      role === 'supervisor'
        ? 'Giám sát'
        : role === 'admin'
          ? 'Admin'
          : 'Nhân viên';

    document.getElementById('userName').textContent = `${fullName} (${roleLabel})`;

    bindTaskNotifyEvents();
    await loadTaskNotifications(true);

    if (__taskNotifyTimer) clearInterval(__taskNotifyTimer);
    __taskNotifyTimer = setInterval(() => {
      loadTaskNotifications(false);
    }, 60000);

    const avatarEl = document.getElementById('userAvatar');
    let imageUrl = image;

    if (imageUrl) {
      // ✅ Chuẩn hóa đường dẫn trước khi nối domain
      imageUrl = imageUrl.replace(/\\/g, '/');
      if (!imageUrl.startsWith('/')) imageUrl = '/' + imageUrl;
      if (!imageUrl.startsWith('http')) {
        imageUrl = `${window.location.origin}${imageUrl}`;
      }
      avatarEl.src = `${imageUrl}?v=${Date.now()}`;
    } else {
      avatarEl.src = '/public/avatars/default.jpg';
    }

    await loadHandoverScreen(role);
    // Apply current URL route after role + handover module are ready
    const r = parseMenuPath();
    navigateMenu(r.screen || 'home', r.sub || '', { push: false });

    // If user is at /menu (no screen), normalize to /menu/home
    if ((location.pathname || '').replace(/\/+$/, '') === '/menu') {
      history.replaceState({ screen: 'home', sub: '' }, '', '/menu/home');
    }

  } catch (err) {
    console.error('Lỗi loadUserInfo:', err);
    location.href = '/';
  }
}

// =============================
// 🧩 HÀM LOAD MÀN HÌNH GIAO CA THEO ROLE
// =============================
async function loadHandoverScreen(role) {
  const frame = document.getElementById('handoverFrame');

  const isSupervisorLike = role === 'supervisor' || role === 'admin';

  const htmlFile = isSupervisorLike
    ? '/public/supervisor.html'
    : '/public/employee.html';

  const jsFile = isSupervisorLike
    ? '/public/function/supervisor.js'
    : '/public/function/employee.js';
  try {
    // --- 1️⃣ Tải HTML ---
    const res = await fetch(htmlFile);
    if (!res.ok) throw new Error(`Không thể tải file: ${htmlFile}`);
    const htmlContent = await res.text();

    // Gắn vào vùng nội dung
    frame.innerHTML = htmlContent;

    // --- 2️⃣ Xóa script cũ nếu có ---
    const oldScript = document.getElementById('handoverScript');
    if (oldScript) oldScript.remove();

    // --- 3️⃣ Nạp script mới ---
    const script = document.createElement('script');
    script.src = jsFile;
    script.id = 'handoverScript';
    script.onload = () => {
      if (typeof initEmployeePage === "function") {
        initEmployeePage();
      } else {
      }
    };
    document.body.appendChild(script);
  } catch (err) {
    console.error('Lỗi loadHandoverScreen:', err);
    frame.innerHTML = `<p style="color:red;">Không thể tải màn hình giao ca.</p>`;
  }
}

// =============================
// 🚀 CHẠY NGAY KHI LOAD TRANG
// =============================
loadUserInfo();

// =============================
// 🏠 HOME DASHBOARD MODULE
// =============================
async function loadHomeModule() {
  const container = document.getElementById('homeFrame');
  if (!container) return;

  if (typeof window.__homeDashboardDestroy === 'function') {
    window.__homeDashboardDestroy();
  }

  container.innerHTML = 'Đang tải trang chủ...';

  const oldScript = document.getElementById('homeDashboardScript');
  if (oldScript) oldScript.remove();

  try {
    const res = await fetch('/public/HOME/home-dashboard.html', { cache: 'no-store' });
    if (!res.ok) throw new Error('Không thể tải home-dashboard.html');
    container.innerHTML = await res.text();

    const script = document.createElement('script');
    script.src = '/public/HOME/home-dashboard.js?v=' + Date.now();
    script.id = 'homeDashboardScript';
    script.onload = () => {
      if (typeof initHomeDashboard === 'function') initHomeDashboard();
      else console.error('⚠️ initHomeDashboard() không tồn tại');
    };
    document.body.appendChild(script);
  } catch (err) {
    console.error('loadHomeModule:', err);
    container.innerHTML = `<p style="color:red;padding:16px;">Không thể tải trang chủ.<br>${err.message}</p>`;
  }
}

async function loadEMSModule() {
  const container = document.getElementById("emsFrame");
  container.innerHTML = "Đang tải EMS...";

  try {
    // 1️⃣ Tải file EMS-Main.html
    const res = await fetch("/public/EMS/EMS-Main.html");
    if (!res.ok) throw new Error("Không thể tải EMS-Main.html");
    const html = await res.text();
    container.innerHTML = html;

    // 2️⃣ Khi HTML đã vào DOM, nạp script EMS.js
    const oldScript = document.getElementById("emsScript");
    if (oldScript) oldScript.remove();

    const script = document.createElement("script");
    script.src = "/public/function/EMS.js";
    script.id = "emsScript";

    // ✅ Khi script load xong thì gọi initEMS()
    script.onload = () => {
      if (typeof initEMS === "function") {
        initEMS();
      } else {
        console.error("⚠️ initEMS() không tồn tại trong EMS.js");
      }
    };

    document.body.appendChild(script);
  } catch (err) {
    container.innerHTML = `<p style="color:red;">Không thể tải module EMS.<br>${err.message}</p>`;
    console.error("Lỗi loadEMSModule:", err);
  }
}
loadEMSModule();

// ==== TẮT CAMERA KHI ĐỔI MÀN HÌNH SIDEBAR ==== //
document.querySelectorAll(".menu-item").forEach(item => {
  item.addEventListener("click", () => {
    const screen = item.dataset.screen;

    // Nếu KHÔNG phải màn hình handover → tắt camera
    if (screen !== "handover") {
      if (window.stopReceiveScanner) window.stopReceiveScanner();
      if (window.stopHandoverCam) window.stopHandoverCam();
    }
  });
});

document.querySelectorAll(".menu-item").forEach(item => {
  item.addEventListener("click", () => {
    const screen = item.dataset.screen;

    // Tắt camera nếu rời handover
    if (screen !== "handover") {
      if (window.stopReceiveScanner) window.stopReceiveScanner();
      if (window.stopHandoverCam) window.stopHandoverCam();
    }
  });
});

async function unsubscribePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();

    if (!sub) return;

    // Gửi endpoint để server xoá
    await fetch("/api/tasks/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint })
    });

    // Xoá subscription ở device
    await sub.unsubscribe();
    console.log("Đã hủy subscription");

  } catch (e) {
    console.error("unsubscribePush error:", e);
  }
}

async function loadCriticalModule() {
  const container = document.getElementById("criticalFrame");
  if (!container) return;
  container.innerHTML = "Đang tải Critical Control...";

  try {
    // 1️⃣ Tải file critical-control.html
    const res = await fetch("/public/CCTR/critical-control.html");
    if (!res.ok) throw new Error("Không thể tải critical-control.html");
    const html = await res.text();
    container.innerHTML = html;

    // 2️⃣ Load script 1 lần (không remove, không cache-bust)
    let script = document.getElementById("criticalScript");
    if (!script) {
      script = document.createElement("script");
      script.src = "/public/CCTR/critical-control.js";
      script.id = "criticalScript";
      script.onload = () => {
        if (typeof initCritical === "function") initCritical();
        else console.error("⚠️ initCritical() không tồn tại trong Critical.js");
      };
      document.body.appendChild(script);
    } else {
      // đã load rồi → chỉ init lại
      if (typeof initCritical === "function") initCritical();
    }

  } catch (err) {
    container.innerHTML = `<p style="color:red;">Không thể tải module Critical Control.<br>${err.message}</p>`;
    console.error("Lỗi loadCriticalModule:", err);
  }
}
loadCriticalModule();

// =============================
// 📅 PLAN MODULE
// =============================
async function loadPlanModule() {
  const container = document.getElementById('planFrame');
  if (!container) return;
  container.innerHTML = 'Đang tải Plan...';

  // Dọn script cũ
  const old = document.getElementById('planScript');
  if (old) old.remove();

  try {
    const res = await fetch('/public/PLAN/plan.html', { cache: 'no-store' });
    if (!res.ok) throw new Error('Không thể tải plan.html');
    container.innerHTML = await res.text();

    const script = document.createElement('script');
    script.src = '/public/PLAN/plan.js?v=' + Date.now();
    script.id = 'planScript';
    script.onload = () => {
      if (typeof initPlan === 'function') initPlan();
      else console.error('⚠️ initPlan() không tồn tại');
    };
    document.body.appendChild(script);
  } catch (err) {
    console.error('loadPlanModule:', err);
    container.innerHTML = `<p style="color:red;">Không thể tải Plan.<br>${err.message}</p>`;
  }
}

// =============================
// 🛠️ ADMIN TASKS MODULE
// =============================

async function loadAdminModule() {
  const container = document.getElementById('adminFrame');
  if (!container) return;
  // CHỈ ADMIN ĐƯỢC VÀO
  if (window.role !== 'admin') {
    container.innerHTML = `<p style="color:red;">Không đủ quyền truy cập Admin Tasks.</p>`;
    return;
  }
  container.innerHTML = 'Đang tải Admin Tasks...';

  try {
    const res = await fetch('/public/admin.html');
    if (!res.ok) throw new Error('Không thể tải admin.html');
    const html = await res.text();
    container.innerHTML = html;

    // nạp script admin.js
    const old = document.getElementById('adminScript');
    if (old) old.remove();

    const script = document.createElement('script');
    script.src = '/public/function/admin.js';
    script.id = 'adminScript';
    document.body.appendChild(script);
  } catch (err) {
    container.innerHTML = `<p style="color:red;">Không thể tải Admin Tasks.<br>${err.message}</p>`;
    console.error('loadAdminModule:', err);
  }
}

// 📊 REPORT MODULE (Shell giống EMS)
async function loadReportModule() {
  const container = document.getElementById('reportFrame');
  if (!container) return;

  // Quyền truy cập (giữ logic cũ)
  const ok = (window.role === 'supervisor' || window.role === 'admin');
  if (!ok) {
    container.innerHTML = `<p style="color:red;">Không đủ quyền truy cập Report.</p>`;
    return;
  }

  container.innerHTML = 'Đang tải Report...';

  // Dọn các thứ report đã inject từ lần trước (tránh nhân đôi event/script)
  // - data-menu-report: script do menu inject (shell)
  // - data-report-shell / data-report-style: do REPORT.js (shell controller) inject khi load daily/weekly
  document.querySelectorAll('script[data-menu-report="1"]').forEach(s => s.remove());
  document.querySelectorAll('script[data-report-shell="1"]').forEach(s => s.remove());
  document.querySelectorAll('link[data-report-style="1"]').forEach(l => l.remove());

  try {
    // ✅ load shell HTML (bạn sẽ thay report.html thành shell)
    const res = await fetch('/public/REPORT/report.html', { cache: 'no-store' });
    if (!res.ok) throw new Error('Không thể tải report.html');
    const html = await res.text();

    // Nhét shell vào frame
    container.innerHTML = html;

    // ✅ QUAN TRỌNG: innerHTML không chạy <script>, nên phải re-inject
    const scripts = Array.from(container.querySelectorAll('script'));

    for (const oldScript of scripts) {
      const s = document.createElement('script');
      s.dataset.menuReport = '1';

      // copy attributes (trừ src/defer)
      for (const attr of Array.from(oldScript.attributes)) {
        if (attr.name === 'src' || attr.name === 'defer') continue;
        s.setAttribute(attr.name, attr.value);
      }

      if (oldScript.src) {
        const src = oldScript.getAttribute('src');
        s.src = src + (src.includes('?') ? '&' : '?') + 'v=' + Date.now();
        s.async = false; // giữ thứ tự chạy

        await new Promise((resolve, reject) => {
          s.onload = resolve;
          s.onerror = () => reject(new Error('Không thể tải script: ' + s.src));
          document.body.appendChild(s);
        });
      } else {
        s.textContent = oldScript.textContent;
        document.body.appendChild(s);
      }
    }

    // Optional: kéo lên đầu frame
    container.scrollTop = 0;
  } catch (err) {
    console.error('loadReportModule:', err);
    container.innerHTML = `<p style="color:red;">Không thể tải Report.<br>${err.message}</p>`;
  }
}
