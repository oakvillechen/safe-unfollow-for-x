// Shared floating dock for bottom-right widgets (runs in both ISOLATED and MAIN worlds).
// DOM + localStorage are shared across worlds, so position and drag state stay unified.
(function () {
  'use strict';

  const DOCK_ID = 'xhub-dock';
  const POS_KEY = 'xhub_dock_pos';

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(v, hi));
  }

  function applySavedPos(dock) {
    try {
      const raw = localStorage.getItem(POS_KEY);
      if (!raw) return;
      const pos = JSON.parse(raw);
      if (typeof pos.left === 'number' && typeof pos.top === 'number') {
        placeDock(dock, pos.left, pos.top);
      }
    } catch (_) {}
  }

  function placeDock(dock, left, top) {
    const rect = dock.getBoundingClientRect();
    const w = rect.width || 320;
    const h = rect.height || 60;
    const clampedLeft = clamp(left, 8, Math.max(8, window.innerWidth - w - 8));
    const clampedTop = clamp(top, 8, Math.max(8, window.innerHeight - h - 8));
    dock.style.left = `${Math.round(clampedLeft)}px`;
    dock.style.top = `${Math.round(clampedTop)}px`;
    dock.style.right = 'auto';
    dock.style.bottom = 'auto';
    dock.style.alignItems = 'flex-start';
  }

  function resetDockPos(dock) {
    dock.style.left = '';
    dock.style.top = '';
    dock.style.right = '18px';
    dock.style.bottom = '18px';
    dock.style.alignItems = 'flex-end';
    try {
      localStorage.removeItem(POS_KEY);
    } catch (_) {}
  }

  function saveDockPos(dock) {
    try {
      if (!dock.style.left || dock.style.left === 'auto') {
        localStorage.removeItem(POS_KEY);
        return;
      }
      localStorage.setItem(
        POS_KEY,
        JSON.stringify({
          left: parseFloat(dock.style.left),
          top: parseFloat(dock.style.top)
        })
      );
    } catch (_) {}
  }

  function keepInViewport(dock) {
    const d = dock || document.getElementById(DOCK_ID);
    if (!d) return;
    const rect = d.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // 若 dock 通过拖拽固定了 top/left，子节点展开变高/变宽时自动往上/左收回视口内，防止掉出屏幕底边
    if (d.style.top && d.style.top !== 'auto') {
      const curLeft = parseFloat(d.style.left) || rect.left;
      const curTop = parseFloat(d.style.top) || rect.top;
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const nextLeft = clamp(curLeft, 8, maxLeft);
      const nextTop = clamp(curTop, 8, maxTop);
      if (Math.abs(nextLeft - curLeft) > 1 || Math.abs(nextTop - curTop) > 1) {
        d.style.left = `${Math.round(nextLeft)}px`;
        d.style.top = `${Math.round(nextTop)}px`;
      }
    }
  }

  function getOrCreateDock() {
    let dock = document.getElementById(DOCK_ID);
    if (!dock) {
      dock = document.createElement('div');
      dock.id = DOCK_ID;
      (document.body || document.documentElement).appendChild(dock);
      applySavedPos(dock);
    }
    if (!dock.dataset.xhubDockRo && window.ResizeObserver) {
      dock.dataset.xhubDockRo = '1';
      new ResizeObserver(() => keepInViewport(dock)).observe(dock);
    }
    if (!document.documentElement.dataset.xhubDockResizeBound) {
      document.documentElement.dataset.xhubDockResizeBound = '1';
      window.addEventListener('resize', () => {
        const d = document.getElementById(DOCK_ID);
        if (!d || !d.style.left || d.style.left === 'auto') return;
        placeDock(d, parseFloat(d.style.left) || 8, parseFloat(d.style.top) || 8);
      });
    }
    return dock;
  }

  // Order inside the dock from top to bottom:
  // 10 = viral leaderboard, 20 = unfollower panel, 30 = space muter pill (closest to bottom edge)
  function mountToDock(el, order = 20) {
    const dock = getOrCreateDock();
    el.dataset.xhubOrder = String(order);
    el.style.order = String(order);
    if (el.parentElement !== dock) {
      dock.appendChild(el);
    }
    return dock;
  }

  // Bind pointer drag on a widget header/handle so dragging moves the shared dock.
  // Optional callbacks: onTap (fired when pointerup without movement), onDblClick.
  function bindDockDrag(handleEl, options = {}) {
    if (!handleEl || handleEl.dataset.xhubDragBound === '1') return;
    handleEl.dataset.xhubDragBound = '1';

    let dragging = false;
    let moved = false;
    let sx = 0;
    let sy = 0;
    let ox = 0;
    let oy = 0;

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, select, input, textarea, a')) return;
      const dock = getOrCreateDock();
      const rect = dock.getBoundingClientRect();
      sx = e.clientX;
      sy = e.clientY;
      ox = rect.left;
      oy = rect.top;
      dragging = true;
      moved = false;
      try {
        handleEl.setPointerCapture(e.pointerId);
      } catch (_) {}
    });

    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      const dock = getOrCreateDock();
      placeDock(dock, ox + dx, oy + dy);
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      try {
        handleEl.releasePointerCapture(e.pointerId);
      } catch (_) {}
      if (e.target.closest('button, select, input, textarea, a')) return;
      const dock = getOrCreateDock();
      if (moved) {
        saveDockPos(dock);
      } else if (typeof options.onTap === 'function') {
        options.onTap(e);
      }
    }

    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);

    handleEl.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, select, input, textarea, a')) return;
      const dock = getOrCreateDock();
      resetDockPos(dock);
      if (typeof options.onDblClick === 'function') {
        options.onDblClick(e);
      }
    });
  }

  window.XHubDock = {
    getOrCreateDock,
    mountToDock,
    bindDockDrag,
    resetDockPos,
    keepInViewport
  };
})();

