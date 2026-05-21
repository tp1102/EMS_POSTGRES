function initEMS() {

  const links = document.querySelectorAll(".ems-link");
  const content = document.getElementById("emsContent");

  if (!links.length || !content) {
    console.error("❌ Không tìm thấy phần tử EMS trong DOM");
    return;
  }

  const EMS_PAGE_BY_SLUG = {
    main: "/public/EMS/EMS-MainScreen.html",
    dashboard: "/public/EMS/EMS-DASHBOARD.html",
    week: "/public/EMS/EMS-DashboardTuan.html",
    honor: "/public/EMS/EMS-VinhDanhTuan.html",
    pending: "/public/EMS/EMS-PendingList.html",
    maintenance: "/public/EMS/EMS-MaintenanceHis.html",
    machineHours: "/public/EMS/EMS-MachineHours.html",
    scoring: "/public/EMS/EMS-ChamDiem.html",
  };

  function emsDetectBasePath() {
    const p = location.pathname || "";
    if (p.startsWith("/menu/devices")) return "/menu/devices";
    if (p.startsWith("/ems")) return "/ems";
    return "/menu/devices";
  }

  function emsSlugFromPath() {
    const base = emsDetectBasePath();
    const p = (location.pathname || "").replace(/\/+$/, "");
    const rest = p.startsWith(base) ? p.slice(base.length) : "";
    const parts = rest.split("/").filter(Boolean);
    let slug = parts[0] || "main";

    if (slug === "machine-hours") slug = "machineHours";

    return EMS_PAGE_BY_SLUG[slug] ? slug : "main";
  }

  // =========================
  // Accordion open/close
  // =========================
  document.querySelectorAll(".ems-section-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const section = btn.closest(".ems-section");
      if (!section) return;
      section.classList.toggle("open");
    });
  });

  // Ẩn tab SCORING/PENDING nếu là employee
  if (typeof role !== "undefined" && role === "employee") {
    const scoring = document.querySelector('.ems-link[data-tab="scoring"]');
    if (scoring) scoring.style.display = "none";

    const pending = document.querySelector('.ems-link[data-tab="pending"]');
    if (pending) pending.style.display = "none";

    // nếu section rỗng thì ẩn luôn
    const scoringSection = document.getElementById("emsScoringSection");
    if (scoringSection && (!scoring || scoring.style.display === "none")) {
      scoringSection.style.display = "none";
    }
  }

  // =========================
  // Load child page into emsContent
  // =========================
  async function loadPage(url) {
    content.innerHTML = "<p>Đang tải nội dung...</p>";
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("Không thể tải " + url);
      const html = await res.text();
      content.innerHTML = html;

      // re-run scripts inside loaded HTML
      const scripts = content.querySelectorAll("script");
      for (const oldScript of scripts) {
        const newScript = document.createElement("script");
        if (oldScript.src) {
          newScript.src = oldScript.src;
          newScript.defer = false;
        } else {
          newScript.textContent = oldScript.textContent;
        }
        document.body.appendChild(newScript);
      }
    } catch (err) {
      console.error("❌ Lỗi loadPage:", err);
      content.innerHTML = `<p style='color:red;'>${err.message}</p>`;
    }
  }

  function setActiveByPage(page) {
    links.forEach(l => l.classList.toggle("active", l.dataset.page === page));
  }

  function slugByPage(page) {
    const slug = Object.keys(EMS_PAGE_BY_SLUG).find(k => EMS_PAGE_BY_SLUG[k] === page) || "main";
    if (slug === "machineHours") return "machine-hours";
    return slug;
  }

  // Click navigation
  links.forEach(link => {
    link.addEventListener("click", () => {
      const page = link.dataset.page;
      const slug = slugByPage(page);

      setActiveByPage(page);
      loadPage(page);
      history.pushState({ screen: "devices", sub: slug }, "", `${emsDetectBasePath()}/${slug}`);
    });
  });

  // Default load by slug from URL
  function emsSetBySlug(slug, { push = false } = {}) {
    const s = EMS_PAGE_BY_SLUG[slug] ? slug : "main";
    const page = EMS_PAGE_BY_SLUG[s];

    setActiveByPage(page);
    loadPage(page);

    if (push) history.pushState({ screen: "devices", sub: s }, "", `${emsDetectBasePath()}/${s}`);
  }

  emsSetBySlug(emsSlugFromPath(), { push: false });

  window.addEventListener("popstate", () => {
    emsSetBySlug(emsSlugFromPath(), { push: false });
  });

  // external navigate hook
  window.__emsNavigate = (slug, opts = {}) => emsSetBySlug(slug || "main", { push: !!opts.push });
}
