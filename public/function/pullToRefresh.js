// /public/function/pullToRefresh.js
// Pull-to-refresh dùng chung cho toàn bộ màn hình (Employee / Supervisor / EMS / Critical / Report ...)
// - Chỉ gắn listener 1 lần (tránh bị nhân đôi khi đổi module trong Menu.html)
// - Tự nhận diện scroll container (Menu.html dùng .main-content { overflow:auto }) để kiểm tra "đang ở top" chính xác
(function () {
  function getTouchY(e) {
    if (e && e.touches && e.touches.length) return e.touches[0].clientY;
    return (e && (e.clientY || 0)) || 0;
  }

  // Tìm phần tử scrollable gần nhất (để không bị nhận nhầm là "đang ở top" khi thực tế
  // nội dung cuộn ở một container khác, rất hay gặp trên mobile/PWA)
  function findNearestScrollable(el) {
    var cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      try {
        var st = window.getComputedStyle(cur);
        var oy = (st.overflowY || st.overflow || '');
        var isScrollable = (oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight;
        if (isScrollable) return cur;
      } catch (e) {
        // ignore
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function getScrollContainer(opts, eventTarget) {
    // Ưu tiên option
    if (opts && opts.scrollContainer) return opts.scrollContainer;
    if (opts && opts.scrollContainerSelector) {
      var el = document.querySelector(opts.scrollContainerSelector);
      if (el) return el;
    }

    // Ưu tiên container gần nhất so với điểm chạm
    var near = eventTarget ? findNearestScrollable(eventTarget) : null;
    if (near) return near;

    // Auto detect: Menu.html có .main-content overflow:auto
    var mc = document.querySelector('.main-content');
    if (mc) return mc;

    // Fallback: dùng root scrolling element (ổn định hơn window.scrollY trong nhiều layout)
    return document.scrollingElement || document.documentElement || null;
  }

  function getAtTop(scrollContainer) {
    if (!scrollContainer) return true;
    return (scrollContainer.scrollTop || 0) <= 0;
  }

  // Singleton state + listeners
  var state = {
    onRefresh: null,
    opts: { pullDownHeight: 80 }
  };

  var listenersAttached = false;

  // Expose API tương thích tên cũ
  window.initEmployeePullToRefresh = function (onRefresh, options) {
    if (typeof onRefresh !== "function") return;

    state.onRefresh = onRefresh;
    state.opts = options || {};
    if (!state.opts.pullDownHeight) state.opts.pullDownHeight = 80;

    if (listenersAttached) return;

    listenersAttached = true;

    var startY = 0;
    var dragging = false;
    var refreshStarted = false;
    var refreshCompleted = false;
    var pullDownHeight = state.opts.pullDownHeight || 80;
    var activeScrollContainer = null;

    function resolveEls() {
      // Ưu tiên tìm trong màn hình đang active (Menu.html có nhiều screen cùng tồn tại)
      var scope = document.querySelector('.screen.active') || document;

      var bar = scope.querySelector("#pull-to-refresh");
      var statusEl = scope.querySelector("#pull-to-refresh-status");
      var loaderEl = scope.querySelector("#pull-to-refresh-loader");
      var content = scope.querySelector(".pullable-content");
      return { bar: bar, statusEl: statusEl, loaderEl: loaderEl, content: content };
    }

    function setHidden(bar) {
      if (!bar) return;
      bar.style.visibility = "hidden";
      bar.style.transform = "translateY(-100%)";
      bar.classList.remove("pull-visible");
      bar.classList.add("pull-hidden");
    }

    function setVisible(bar) {
      if (!bar) return;
      bar.style.visibility = "visible";
      bar.classList.remove("pull-hidden");
      bar.classList.add("pull-visible");
    }

    function resetStatus(statusEl, loaderEl) {
      if (statusEl) statusEl.textContent = "Kéo xuống để làm mới";
      if (loaderEl) loaderEl.style.opacity = "0";
    }

    function closeBar(bar, content, loaderEl) {
      if (bar) bar.style.transform = "translateY(-100%)";
      if (content) content.style.transform = "translateY(0)";
      if (loaderEl) loaderEl.style.opacity = "0";
      if (bar) {
        bar.classList.remove("pull-visible");
        bar.classList.add("pull-hidden");
      }
    }

    function dragUpdate(bar, content, loaderEl, offset, opacity) {
      if (bar) bar.style.transform = "translateY(" + (offset - pullDownHeight) + "px)";
      if (content) content.style.transform = "translateY(" + offset + "px)";
      if (loaderEl) loaderEl.style.opacity = String(opacity);
    }

    function prepareStart(bar, statusEl, loaderEl, content) {
      refreshStarted = false;
      refreshCompleted = false;
      pullDownHeight = (state.opts && state.opts.pullDownHeight) ? state.opts.pullDownHeight : 80;

      if (bar) bar.style.transition = "none";
      if (content) content.style.transition = "none";

      resetStatus(statusEl, loaderEl);
      setHidden(bar);
    }

    document.addEventListener(
      "touchstart",
      function (e) {
        var els = resolveEls();
        if (!els.bar || !els.content || !els.statusEl || !els.loaderEl) return;

        // Xác định đúng container đang cuộn dựa trên vị trí chạm
        var sc = getScrollContainer(state.opts, e.target);
        if (!getAtTop(sc)) return;

        // Ghi nhớ container để các event move/end sau kiểm đúng context
        activeScrollContainer = sc;

        startY = getTouchY(e);
        dragging = true;

        prepareStart(els.bar, els.statusEl, els.loaderEl, els.content);
      },
      { passive: true }
    );

    document.addEventListener(
      "touchmove",
      function (e) {
        if (!dragging) return;

        var els = resolveEls();
        if (!els.bar || !els.content || !els.statusEl || !els.loaderEl) return;

        // Luôn kiểm tra đúng scroll container đã bắt ở touchstart
        var sc = activeScrollContainer || getScrollContainer(state.opts, e.target);
        // Nếu trong lúc kéo mà scroll container không còn ở top -> hủy
        if (!getAtTop(sc)) {
          dragging = false;
          activeScrollContainer = null;
          closeBar(els.bar, els.content, els.loaderEl);
          return;
        }

        var currentY = getTouchY(e);
        var distance = currentY - startY;

        // chỉ xử lý khi kéo xuống
        if (distance <= 0) return;

        // chặn scroll/bounce khi đang kéo refresh
        if (e.cancelable) e.preventDefault();

        // Bật hiển thị bar
        setVisible(els.bar);

        var opacity = Math.min(distance / pullDownHeight, 1);

        if (distance >= pullDownHeight && !refreshStarted) {
          // Tới ngưỡng: bắt đầu refresh
          refreshStarted = true;
          els.statusEl.textContent = "Đang làm mới...";
          dragUpdate(els.bar, els.content, els.loaderEl, pullDownHeight, 1);

          Promise.resolve()
            .then(function () {
              return state.onRefresh && state.onRefresh();
            })
            .then(function () {
              refreshCompleted = true;
              els.statusEl.textContent = "Đã làm mới";
              setTimeout(function () {
                closeBar(els.bar, els.content, els.loaderEl);
              }, 700);
            })
            .catch(function () {
              refreshCompleted = true;
              els.statusEl.textContent = "Lỗi khi làm mới";
              setTimeout(function () {
                closeBar(els.bar, els.content, els.loaderEl);
              }, 700);
            });
        } else if (!refreshStarted) {
          // Chưa tới ngưỡng
          els.statusEl.textContent =
            distance > pullDownHeight * 0.7
              ? "Thả tay để làm mới"
              : "Kéo xuống để làm mới";
          dragUpdate(els.bar, els.content, els.loaderEl, distance, opacity);
        }
      },
      { passive: false }
    );

    document.addEventListener(
      "touchend",
      function () {
        if (!dragging) return;
        dragging = false;
        activeScrollContainer = null;

        var els = resolveEls();
        if (!els.bar || !els.content || !els.statusEl || !els.loaderEl) return;

        // restore transitions
        els.bar.style.transition = "transform 0.25s ease";
        els.content.style.transition = "transform 0.25s ease";

        if (!refreshStarted) {
          // chưa tới ngưỡng -> đóng
          closeBar(els.bar, els.content, els.loaderEl);
          // ẩn hẳn sau transition
          setTimeout(function () {
            setHidden(els.bar);
            resetStatus(els.statusEl, els.loaderEl);
          }, 300);
        }
      },
      { passive: true }
    );

    // Khi animation kết thúc: nếu đã refresh xong thì ẩn hẳn
    document.addEventListener("transitionend", function (ev) {
      var els = resolveEls();
      if (!els.bar || ev.target !== els.bar) return;
      if (refreshCompleted) {
        setHidden(els.bar);
      } else {
        resetStatus(els.statusEl, els.loaderEl);
      }
    });

    // init hidden
    (function initHide() {
      var els = resolveEls();
      if (els.bar) setHidden(els.bar);
      if (els.statusEl && els.loaderEl) resetStatus(els.statusEl, els.loaderEl);
    })();
  };
})();
