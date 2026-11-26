/**
 * Safe Unfollow for X — Content Script (`content.js`)
 * Appears only on your own Following page; supports full-list audit, verified & whitelist protection,
 * human-paced randomized intervals, 1m/1h/24h rate limits, and scheduled runs.
 */
(function () {
  'use strict';

  if (document.documentElement.dataset.xsuMounted) return;
  if (document.getElementById('x-safe-panel')) return;
  document.documentElement.dataset.xsuMounted = '1';

  const browserUiLang = (chrome.i18n && typeof chrome.i18n.getUILanguage === 'function')
    ? chrome.i18n.getUILanguage()
    : navigator.language || 'en';
  let isZh = /^zh/i.test(browserUiLang);
  const t = (zh, en) => (isZh ? zh : en);

  function computeIsZh(pref) {
    if (pref === 'zh_CN') return true;
    if (pref === 'en') return false;
    return /^zh/i.test(browserUiLang);
  }

  let isRunning = false;
  let isFullScanning = false;
  let isQuotaWaiting = false;
  let timerId = null;
  let countdownId = null;
  let scheduleTimerId = null;

  const DEFAULT_CONFIG = {
    minuteLimit: 2,
    hourlyLimit: 30,
    dailyLimit: 100,
    minDelaySec: 30,
    maxDelaySec: 45,
    targetFilter: 'non_blue',
    uiLanguage: 'auto'
  };

  let config = { ...DEFAULT_CONFIG };
  let historyTimestamps = [];
  let whitelist = new Set();
  let lastScan = null;
  let job = null;

  const allSeen = new Map();
  let lastScanStats = null;

  const MINUTE = 60 * 1000;
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);

  async function loadStorage() {
    try {
      const res = await chrome.storage.local.get([
        'xSafeConfig',
        'xSafeHistory',
        'xSafeWhitelist',
        'xSafeLastScan',
        'xSafeJob'
      ]);
      if (res.xSafeConfig) {
        config = { ...DEFAULT_CONFIG, ...res.xSafeConfig };
        isZh = computeIsZh(config.uiLanguage);
      }
      if (Array.isArray(res.xSafeHistory)) {
        const oneDayAgo = Date.now() - DAY;
        historyTimestamps = res.xSafeHistory.filter((ts) => ts > oneDayAgo);
      }
      if (Array.isArray(res.xSafeWhitelist)) {
        whitelist = new Set(res.xSafeWhitelist);
      }
      lastScan = res.xSafeLastScan || null;
      job = res.xSafeJob || null;
    } catch (_) {}
  }

  function saveStorage() {
    const oneDayAgo = Date.now() - DAY;
    historyTimestamps = historyTimestamps.filter((ts) => ts > oneDayAgo);
    chrome.storage.local.set({
      xSafeConfig: config,
      xSafeHistory: historyTimestamps,
      xSafeWhitelist: Array.from(whitelist)
    }).catch(() => {});
  }

  const saveJob = () => chrome.storage.local.set({ xSafeJob: job }).catch(() => {});
  const saveLastScan = () => chrome.storage.local.set({ xSafeLastScan: lastScan }).catch(() => {});

  function sendBg(msg) {
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch (_) {}
  }

  function fmt(ms) {
    return new Date(ms).toLocaleString([], {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function fmtDur(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    if (m < 60) return isZh ? `${m} 分钟` : `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return isZh ? `${h} 小时 ${m % 60} 分` : `${h}h ${m % 60}m`;
    return isZh ? `${Math.floor(h / 24)} 天 ${h % 24} 小时` : `${Math.floor(h / 24)}d ${h % 24}h`;
  }

  function toLocalInput(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function getQuotaStats() {
    const now = Date.now();
    return {
      minuteUsed: historyTimestamps.filter((ts) => ts > now - MINUTE).length,
      hourlyUsed: historyTimestamps.filter((ts) => ts > now - HOUR).length,
      dailyUsed: historyTimestamps.filter((ts) => ts > now - DAY).length
    };
  }

  function quotaWaitMs(hist = historyTimestamps, now = Date.now()) {
    let wait = 0;
    const minuteLimit = config.minuteLimit || 2;
    const m = hist.filter((ts) => ts > now - MINUTE).sort((a, b) => a - b);
    if (m.length >= minuteLimit) wait = Math.max(wait, m[m.length - minuteLimit] + MINUTE - now);
    const h = hist.filter((ts) => ts > now - HOUR).sort((a, b) => a - b);
    if (h.length >= config.hourlyLimit) wait = Math.max(wait, h[h.length - config.hourlyLimit] + HOUR - now);
    const d = hist.filter((ts) => ts > now - DAY).sort((a, b) => a - b);
    if (d.length >= config.dailyLimit) wait = Math.max(wait, d[d.length - config.dailyLimit] + DAY - now);
    return wait > 0 ? wait + 1500 : 0;
  }

  function estimateEnd(startMs, count) {
    const hist = historyTimestamps.slice();
    const minS = Math.max(30, config.minDelaySec || 30);
    const maxS = Math.max(minS + 5, config.maxDelaySec || 45);
    const avg = ((minS + maxS) / 2 + 3) * 1000;
    let cur = startMs;
    for (let i = 0; i < count; i++) {
      cur += quotaWaitMs(hist, cur);
      hist.push(cur);
      if (i < count - 1) cur += avg;
    }
    return cur;
  }

  function getMyHandle() {
    const a = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    const href = a && a.getAttribute('href');
    const me = href ? href.slice(1).toLowerCase() : null;
    if (me) {
      chrome.storage.local.set({ xSafeMe: me }).catch(() => {});
    }
    return me;
  }

  function getPathOwner() {
    const m = location.pathname.match(/^\/([A-Za-z0-9_]+)\/following\/?$/);
    return m ? m[1].toLowerCase() : null;
  }

  function isOwnFollowingPage() {
    const owner = getPathOwner();
    if (!owner) return false;
    const me = getMyHandle();
    return !me || me === owner;
  }

  function extractHandle(cell) {
    const links = cell.querySelectorAll('a[href^="/"]');
    for (const a of links) {
      const href = a.getAttribute('href');
      if (href && /^\/[A-Za-z0-9_]+$/.test(href)) {
        return href.substring(1).toLowerCase();
      }
    }
    return null;
  }

  function extractName(cell) {
    const nameEl = cell.querySelector('a[href^="/"] span');
    return nameEl ? nameEl.innerText.trim() : '';
  }

  function isFollowsYou(cell) {
    if (cell.querySelector('[data-testid="userFollowIndicator"]')) return true;
    const text = cell.innerText || '';
    return (
      text.includes('Follows you') ||
      text.includes('关注了你') ||
      text.includes('跟隨你') ||
      text.includes('フォローされています')
    );
  }

  function isBlueVerified(cell) {
    if (!cell) return false;
    if (cell.querySelector('[data-testid="icon-verified"]')) return true;
    if (
      cell.querySelector(
        '[aria-label*="Verified"], [aria-label*="verified"], [aria-label*="已认证"], [aria-label*="认证"], [aria-label*="已認證"], [aria-label*="認證"], [aria-label*="認証"]'
      )
    ) {
      return true;
    }
    const nameArea = cell.querySelector('[data-testid="User-Name"]') || cell;
    for (const svg of nameArea.querySelectorAll('svg')) {
      if (svg.getAttribute('data-testid') === 'icon-verified') return true;
      const aria = (svg.getAttribute('aria-label') || '').toLowerCase();
      if (aria.includes('verified') || aria.includes('认证') || aria.includes('認證')) return true;
    }
    return false;
  }

  function isTargetUser(cell, handle) {
    if (whitelist.has(handle)) return false;
    const isBlue = isBlueVerified(cell);
    const followsMe = isFollowsYou(cell);
    const mode = config.targetFilter || 'non_blue';
    if (mode === 'non_blue') return !isBlue;
    if (mode === 'non_blue_unmutual') return !isBlue && !followsMe;
    if (mode === 'unmutual') return !followsMe;
    return !isBlue;
  }

  function findFollowingButton(cell) {
    const btn = cell.querySelector('[data-testid$="-unfollow"]');
    if (btn) return btn;
    const buttons = cell.querySelectorAll('button, [role="button"]');
    const prefixes = ['following', '正在关注', '已关注', '跟隨中', 'フォロー中'];
    for (const b of buttons) {
      if (b === cell) continue;
      const label = (b.getAttribute('aria-label') || b.innerText || '').trim().toLowerCase();
      if (prefixes.some((p) => label.startsWith(p))) return b;
    }
    return null;
  }

  function getUserCells() {
    const col = document.querySelector('[data-testid="primaryColumn"]') || document;
    return col.querySelectorAll('[data-testid="UserCell"]');
  }

  function scanCurrentPage() {
    const cells = getUserCells();
    const targetList = [];
    const stats = { cells: cells.length, noHandle: 0, noBtn: 0, followsMe: 0, isBlue: 0, kept: 0, targets: 0 };

    cells.forEach((cell) => {
      const handle = extractHandle(cell);
      if (!handle) { stats.noHandle++; return; }
      const unfollowBtn = findFollowingButton(cell);
      if (!unfollowBtn) { stats.noBtn++; return; }

      const followsMe = isFollowsYou(cell);
      const isBlue = isBlueVerified(cell);
      const isTarget = isTargetUser(cell, handle);

      if (followsMe) stats.followsMe++;
      if (isBlue) stats.isBlue++;
      if (whitelist.has(handle)) stats.kept++;
      if (isTarget) stats.targets++;
      allSeen.set(handle, { followsMe, isBlue, name: extractName(cell) });

      let keepBtn = cell.querySelector('.x-keep-btn');
      if (!keepBtn) {
        keepBtn = document.createElement('button');
        keepBtn.className = 'x-keep-btn' + (whitelist.has(handle) ? ' kept' : '');
        keepBtn.innerText = whitelist.has(handle)
          ? t('🛡️ 已保留', '🛡️ Kept')
          : isBlue
          ? t('🛡️ 蓝V保护', '🛡️ Verified')
          : t('🛡️ 保留', '🛡️ Keep');
        keepBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (whitelist.has(handle)) {
            whitelist.delete(handle);
            keepBtn.classList.remove('kept');
            keepBtn.innerText = isBlueVerified(cell) ? t('🛡️ 蓝V保护', '🛡️ Verified') : t('🛡️ 保留', '🛡️ Keep');
            if (isTargetUser(cell, handle)) cell.classList.add('x-non-follower-highlight');
          } else {
            whitelist.add(handle);
            keepBtn.classList.add('kept');
            keepBtn.innerText = t('🛡️ 已保留', '🛡️ Kept');
            cell.classList.remove('x-non-follower-highlight');
          }
          saveStorage();
          renderResults();
        });
        unfollowBtn.parentElement.appendChild(keepBtn);
      } else if (!whitelist.has(handle)) {
        keepBtn.innerText = isBlue ? t('🛡️ 蓝V保护', '🛡️ Verified') : t('🛡️ 保留', '🛡️ Keep');
      }

      if (isTarget) {
        cell.classList.add('x-non-follower-highlight');
        targetList.push({ cell, handle, unfollowBtn });
      } else {
        cell.classList.remove('x-non-follower-highlight');
      }
    });

    lastScanStats = stats;
    return targetList;
  }

  function logMsg(msg) {
    const logEl = $('x-safe-log');
    if (logEl) {
      const timeStr = new Date().toLocaleTimeString([], { hour12: false });
      logEl.innerText = `[${timeStr}] ${msg}`;
    }
  }

  const isScheduled = () => job && job.status === 'scheduled';
  const pendingTargetCount = () =>
    lastScan ? lastScan.non.filter((h) => !whitelist.has(h.handle)).length : null;

  function updatePanelUI() {
    const { minuteUsed, hourlyUsed, dailyUsed } = getQuotaStats();
    if ($('x-stat-minute')) $('x-stat-minute').innerText = `${minuteUsed} / ${config.minuteLimit || 2}`;
    if ($('x-stat-hourly')) $('x-stat-hourly').innerText = `${hourlyUsed} / ${config.hourlyLimit}`;
    if ($('x-stat-daily')) $('x-stat-daily').innerText = `${dailyUsed} / ${config.dailyLimit}`;

    const badge = $('x-safe-status');
    if (badge) {
      const [text, color] = isRunning
        ? [t('运行中', 'Running'), '#00ba7c']
        : isFullScanning
        ? [t('扫描中', 'Scanning'), '#1d9bf0']
        : isScheduled()
        ? [t('已预约', 'Scheduled'), '#ffad1f']
        : job && job.status === 'running'
        ? [t('已暂停', 'Paused'), '#ffad1f']
        : [t('已停止', 'Idle'), '#536471'];
      badge.innerText = text;
      badge.style.background = color;
    }

    const busy = isRunning || isFullScanning || isScheduled();
    const mini = $('x-safe-mini');
    if (mini) {
      mini.innerText =
        job && job.status === 'running'
          ? `${job.done}/${job.count}`
          : isScheduled()
          ? fmt(job.startAt)
          : isFullScanning
          ? `${allSeen.size}`
          : '';
    }
    ['x-btn-start', 'x-btn-scan', 'x-btn-full', 'x-plan-count', 'x-plan-mode', 'x-plan-at', 'x-cfg-target'].forEach(
      (id) => {
        if ($(id)) $(id).disabled = busy;
      }
    );
    if ($('x-btn-stop')) $('x-btn-stop').disabled = !busy && !(job && job.status === 'running');

    applyAway();
    updatePlanUI();
  }

  function updatePlanUI() {
    const countEl = $('x-plan-count');
    const modeEl = $('x-plan-mode');
    const etaEl = $('x-plan-eta');
    const startBtn = $('x-btn-start');
    if (!countEl || !etaEl) return;

    const targetCount = pendingTargetCount();
    $('x-plan-hint').innerText =
      targetCount != null ? t(`/ 待取关 ${targetCount}`, `/ ${targetCount} matched`) : t('(建议先全量扫描)', '(Run full scan first)');
    $('x-plan-at-row').style.display = modeEl.value === 'at' ? 'flex' : 'none';
    startBtn.innerText = modeEl.value === 'at' ? t('⏰ 预约清理', '⏰ Schedule') : t('▶️ 开始清理', '▶️ Start');

    const dailyNote = (n) =>
      n > config.dailyLimit
        ? `<br>${t(`受每日上限 ${config.dailyLimit} 限制，约需 ${Math.ceil(n / config.dailyLimit)} 天`, `Daily cap ${config.dailyLimit} applies (~${Math.ceil(n / config.dailyLimit)} days)`)}`
        : '';

    if (job && job.status === 'running') {
      const remain = Math.max(0, job.count - job.done);
      const end = estimateEnd(Date.now() + quotaWaitMs(), remain);
      etaEl.innerHTML =
        `${isRunning ? '🚀' : '⏸'} ${t('进度', 'Progress')} <b>${job.done} / ${job.count}</b> · ${t('预计', 'ETA')} <b>${fmt(end)}</b>` +
        `<br>${t('剩余约', 'Remaining ~')} ${fmtDur(end - Date.now())}${isRunning ? '' : t('（回到 Following 页自动继续）', ' (resumes on Following page)')}`;
      return;
    }
    if (isScheduled()) {
      const end = estimateEnd(job.startAt, job.count);
      etaEl.innerHTML =
        `⏰ ${t('已预约', 'Scheduled')} <b>${fmt(job.startAt)}</b> · <b>${job.count}</b> ${t('人', 'accounts')}` +
        `<br>${t('预计结束', 'ETA')} <b>${fmt(end)}</b> (~${fmtDur(end - job.startAt)})${dailyNote(job.count)}`;
      return;
    }

    const count = parseInt(countEl.value, 10) || 0;
    if (count <= 0) {
      etaEl.innerText = t('设置清理数量后显示预计时间', 'Enter count to preview ETA');
      return;
    }
    let start = Date.now();
    if (modeEl.value === 'at') {
      const ts = new Date($('x-plan-at').value).getTime();
      if (!isNaN(ts)) start = Math.max(ts, Date.now());
    }
    const end = estimateEnd(start, count);
    etaEl.innerHTML =
      `${t('开始', 'Start')} <b>${fmt(start)}</b> → ${t('预计结束', 'ETA')} <b>${fmt(end)}</b>` +
      `<br>~${fmtDur(end - start)}${dailyNote(count)}`;
  }

  function renderResults() {
    const box = $('x-safe-results');
    if (!box) return;
    if (!lastScan) {
      box.hidden = true;
      return;
    }
    const targets = lastScan.non.filter((h) => !whitelist.has(h.handle));
    const blueCount = lastScan.blueCount || 0;
    const modeName =
      config.targetFilter === 'non_blue'
        ? t('非蓝V', 'Non-verified')
        : config.targetFilter === 'non_blue_unmutual'
        ? t('非蓝V且未回关', 'Non-verified & non-mutual')
        : t('未回关', 'Non-mutual');
    box.hidden = false;
    box.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'x-res-head';
    head.innerHTML = `<span>${t('关注', 'Following')} <b>${lastScan.total}</b> · ${t('待取关', 'Matched')} <b style="color:#f4212e">${targets.length}</b> (${t('蓝V保护', 'Verified')} ${blueCount})<br><small>${fmt(lastScan.time)} · ${modeName}</small></span>`;

    const copyBtn = document.createElement('button');
    copyBtn.className = 'x-res-copy';
    copyBtn.innerText = t('复制', 'Copy');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(targets.map((h) => '@' + h.handle).join('\n'));
        copyBtn.innerText = t('已复制 ✓', 'Copied ✓');
        setTimeout(() => { copyBtn.innerText = t('复制', 'Copy'); }, 1500);
      } catch (_) {}
    });
    head.appendChild(copyBtn);
    box.appendChild(head);

    const ul = document.createElement('ul');
    targets.forEach(({ handle, name, isBlue }) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `https://x.com/${handle}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `@${handle}`;
      li.appendChild(a);
      if (name) {
        const s = document.createElement('span');
        s.textContent = name;
        li.appendChild(s);
      }
      const tag = document.createElement('span');
      tag.style.fontSize = '10px';
      tag.style.padding = '1px 5px';
      tag.style.borderRadius = '3px';
      tag.style.flexShrink = '0';
      tag.innerText = isBlue ? t('蓝V', 'Verified') : t('非蓝V', 'Standard');
      tag.style.color = isBlue ? '#1d9bf0' : '#8b98a5';
      tag.style.background = isBlue ? 'rgba(29, 155, 240, 0.15)' : 'rgba(139, 152, 165, 0.15)';
      li.appendChild(tag);

      const keep = document.createElement('button');
      keep.className = 'x-res-keep';
      keep.innerText = t('保留', 'Keep');
      keep.title = t('加入白名单，清理时跳过', 'Add to whitelist');
      keep.addEventListener('click', () => {
        whitelist.add(handle);
        saveStorage();
        renderResults();
      });
      li.appendChild(keep);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    updatePlanUI();
  }

  function removeFromLastScan(handle) {
    if (!lastScan) return;
    const before = lastScan.non.length;
    lastScan.non = lastScan.non.filter((h) => h.handle !== handle);
    if (lastScan.non.length !== before) {
      lastScan.total = Math.max(0, lastScan.total - 1);
      saveLastScan();
      renderResults();
    }
  }

  async function fullScan() {
    if (isRunning || isFullScanning) return;
    if (!isOwnFollowingPage()) {
      logMsg(t(`⚠️ 当前页面是 ${location.pathname}，请先进入 x.com/你的用户名/following`, `⚠️ Open your own x.com/<handle>/following page first.`));
      return;
    }
    isFullScanning = true;
    allSeen.clear();
    updatePanelUI();
    logMsg(t('📜 回到顶部，开始全量扫描...', '📜 Scrolling to top, starting full audit...'));
    window.scrollTo({ top: 0 });
    await sleep(1500);

    const MAX_IDLE = 6;
    let idle = 0;
    while (isFullScanning) {
      const before = allSeen.size;
      scanCurrentPage();
      window.scrollBy({ top: Math.round(window.innerHeight * 0.95), behavior: 'auto' });
      await sleep(idle ? 1500 + Math.random() * 700 : 500 + Math.random() * 250);
      if (!isFullScanning) break;
      scanCurrentPage();

      if (allSeen.size > before) idle = 0;
      else idle++;

      const targetCount = [...allSeen.entries()].filter(([handle, v]) => {
        if (whitelist.has(handle)) return false;
        const mode = config.targetFilter || 'non_blue';
        if (mode === 'non_blue') return !v.isBlue;
        if (mode === 'non_blue_unmutual') return !v.isBlue && !v.followsMe;
        if (mode === 'unmutual') return !v.followsMe;
        return !v.isBlue;
      }).length;
      const blueCount = [...allSeen.values()].filter((v) => v.isBlue).length;
      logMsg(
        t(
          `📜 已扫描 ${allSeen.size} 人 | 蓝V ${blueCount} | 待取关 ${targetCount}${idle ? ` | 等待加载 ${idle}/${MAX_IDLE}` : ''}`,
          `📜 Scanned ${allSeen.size} | Verified ${blueCount} | Matched ${targetCount}${idle ? ` | Loading ${idle}/${MAX_IDLE}` : ''}`
        )
      );
      if (idle >= MAX_IDLE) break;
    }

    const wasStopped = !isFullScanning;
    isFullScanning = false;

    const blueCount = [...allSeen.values()].filter((v) => v.isBlue).length;
    lastScan = {
      time: Date.now(),
      total: allSeen.size,
      blueCount,
      non: [...allSeen.entries()]
        .filter(([handle, v]) => {
          if (whitelist.has(handle)) return false;
          const mode = config.targetFilter || 'non_blue';
          if (mode === 'non_blue') return !v.isBlue;
          if (mode === 'non_blue_unmutual') return !v.isBlue && !v.followsMe;
          if (mode === 'unmutual') return !v.followsMe;
          return !v.isBlue;
        })
        .map(([handle, v]) => ({ handle, name: v.name, isBlue: v.isBlue, followsMe: v.followsMe }))
    };
    saveLastScan();
    if ($('x-plan-count')) $('x-plan-count').value = pendingTargetCount();
    renderResults();
    updatePanelUI();
    logMsg(
      t(
        `${wasStopped ? '⏹ 已中止' : '✅ 扫描完成'}：共 ${lastScan.total} 人，蓝V ${blueCount} 人已保护，待取关 ${pendingTargetCount()} 人。`,
        `${wasStopped ? '⏹ Stopped' : '✅ Audit complete'}: ${lastScan.total} total, ${blueCount} verified protected, ${pendingTargetCount()} matched.`
      )
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function clearTimers() {
    isQuotaWaiting = false;
    if (timerId) clearTimeout(timerId);
    if (countdownId) clearInterval(countdownId);
    timerId = null;
    countdownId = null;
  }

  function wakeFromQuotaWaitIfReady() {
    if (!isRunning || !isQuotaWaiting) return;
    if (quotaWaitMs() === 0) {
      clearTimers();
      logMsg(t('⚡ 检测到配额上限已调高，立即继续清理...', '⚡ Quota updated, resuming now...'));
      performSingleStep();
    }
  }

  function stopCleanup(reason = t('🛑 已手动终止。', '🛑 Stopped by user.')) {
    isRunning = false;
    isFullScanning = false;
    clearTimers();
    clearTimeout(scheduleTimerId);
    if (job && (job.status === 'running' || job.status === 'scheduled')) {
      job.status = 'cancelled';
      saveJob();
      sendBg({ type: 'xsafe-cancel' });
    }
    updatePanelUI();
    logMsg(reason);
  }

  function pauseJob(reason) {
    isRunning = false;
    isFullScanning = false;
    clearTimers();
    updatePanelUI();
    logMsg(reason);
  }

  function finishJob(reason) {
    isRunning = false;
    clearTimers();
    if (job) {
      job.status = 'done';
      saveJob();
    }
    updatePanelUI();
    logMsg(reason);
  }

  async function startJob() {
    if (isRunning || isFullScanning || !job) return;
    if (job.status !== 'running' && job.status !== 'scheduled') return;
    if (!isOwnFollowingPage()) {
      logMsg(t('⚠️ 请进入你自己的 Following 页面，任务将自动开始。', '⚠️ Open your Following page to resume the task.'));
      return;
    }
    clearTimeout(scheduleTimerId);
    job.status = 'running';
    saveJob();
    isRunning = true;
    updatePanelUI();
    logMsg(t(`🚀 开始清理：目标 ${job.count} 人，已完成 ${job.done}。`, `🚀 Starting: ${job.done}/${job.count} completed.`));
    if (job.done === 0 && scanCurrentPage().length === 0 && window.scrollY > 300) {
      window.scrollTo({ top: 0 });
      await sleep(800);
    }
    performSingleStep();
  }

  function resumeIfNeeded() {
    if (!job || isRunning || isFullScanning) return;
    const due = job.status === 'running' || (job.status === 'scheduled' && job.startAt <= Date.now());
    if (due) {
      if (isOwnFollowingPage()) {
        logMsg(t('⏳ 检测到待执行任务，3 秒后自动继续...', '⏳ Pending task detected, resuming in 3s...'));
        setTimeout(startJob, 3000);
      } else {
        logMsg(t('⚠️ 有待执行任务，回到 Following 页自动继续。', '⚠️ Pending task ready; open Following page to resume.'));
      }
    } else if (job.status === 'scheduled') {
      clearTimeout(scheduleTimerId);
      const ms = Math.min(job.startAt - Date.now(), 2 ** 31 - 1);
      scheduleTimerId = setTimeout(resumeIfNeeded, Math.max(0, ms));
    }
    updatePanelUI();
  }

  async function scrollToFindTarget({ quiet = false, deadline = Infinity } = {}) {
    const MAX_IDLE = 6;
    let idle = 0;
    let screens = 0;
    while (isRunning && Date.now() < deadline) {
      const before = allSeen.size;
      window.scrollBy({ top: Math.round(window.innerHeight * 0.95), behavior: 'auto' });
      const waitMs = idle ? 1400 + Math.random() * 600 : 450 + Math.random() * 250;
      await sleep(Math.min(waitMs, Math.max(100, deadline - Date.now())));
      if (!isRunning) return null;
      screens++;
      const targets = scanCurrentPage();
      if (targets.length) return targets[0];
      if (allSeen.size > before) idle = 0;
      else idle++;
      if (!quiet) {
        logMsg(
          t(
            `🔍 本屏无目标，向下寻找中…（已滚 ${screens} 屏${idle ? `，等待加载 ${idle}/${MAX_IDLE}` : ''}）`,
            `🔍 Scanning down… (screen ${screens}${idle ? `, loading ${idle}/${MAX_IDLE}` : ''})`
          )
        );
      }
      if (idle >= MAX_IDLE) return null;
    }
    return null;
  }

  function findCellByHandle(handle) {
    if (!handle) return null;
    for (const cell of getUserCells()) {
      if (extractHandle(cell) === handle) return cell;
    }
    return null;
  }

  function simulateClick(el) {
    if (!el) return;
    try { el.focus(); } catch (_) {}
    const opts = { bubbles: true, cancelable: true, view: window };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', opts));
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      el.dispatchEvent(new PointerEvent('pointerup', opts));
      el.dispatchEvent(new MouseEvent('mouseup', opts));
    } catch (_) {}
    try { el.click(); } catch (_) {}
  }

  function findConfirmationButton() {
    const byTestId = document.querySelector('[data-testid="confirmationSheetConfirm"], [data-testid="unfollow"]');
    if (byTestId) return byTestId;

    const dialog = document.querySelector(
      '[role="dialog"], [role="alertdialog"], [data-testid="sheetDialog"], [data-testid="confirmationSheetDialog"]'
    );
    if (dialog) {
      const inside = dialog.querySelector('[data-testid="confirmationSheetConfirm"], [data-testid="unfollow"]');
      if (inside) return inside;

      const btns = dialog.querySelectorAll('button, [role="button"]');
      for (const b of btns) {
        const text = (b.innerText || b.getAttribute('aria-label') || '').trim().toLowerCase();
        if (
          text === 'unfollow' ||
          text.includes('unfollow') ||
          text.includes('取消关注') ||
          text.includes('取消追蹤') ||
          text.includes('フォロー解除')
        ) {
          return b;
        }
      }
      if (btns.length === 2) {
        const cancelTexts = ['cancel', '取消', 'キャンセル', '放弃'];
        const nonCancel = Array.from(btns).find((b) => {
          const text = (b.innerText || b.getAttribute('aria-label') || '').trim().toLowerCase();
          return !cancelTexts.some((c) => text.includes(c));
        });
        if (nonCancel) return nonCancel;
      }
    }
    return null;
  }

  async function waitForConfirmButton(timeoutMs = 3500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (!isRunning) return null;
      const btn = findConfirmationButton();
      if (btn) return btn;
      await sleep(150);
    }
    return null;
  }

  async function performSingleStep() {
    if (!isRunning || !job) return;
    updatePanelUI();

    if (job.done >= job.count) {
      finishJob(t(`✅ 任务完成：共取关 ${job.done} 人。`, `✅ Done: unfollowed ${job.done} accounts.`));
      return;
    }

    const wait = quotaWaitMs();
    if (wait > 0) {
      isQuotaWaiting = true;
      const { minuteUsed, hourlyUsed, dailyUsed } = getQuotaStats();
      logMsg(
        t(
          `⏳ 触发防风控冷却（1m ${minuteUsed}/${config.minuteLimit || 2}，1h ${hourlyUsed}/${config.hourlyLimit}，24h ${dailyUsed}/${config.dailyLimit}），预计 ${fmt(Date.now() + wait)} 继续...`,
          `⏳ Safety cooldown (1m ${minuteUsed}/${config.minuteLimit || 2}, 1h ${hourlyUsed}/${config.hourlyLimit}, 24h ${dailyUsed}/${config.dailyLimit}), resuming at ${fmt(Date.now() + wait)}...`
        )
      );
      timerId = setTimeout(() => {
        isQuotaWaiting = false;
        performSingleStep();
      }, Math.min(wait, 10 * 60 * 1000));
      return;
    }
    isQuotaWaiting = false;

    let target = scanCurrentPage()[0];
    if (!target) {
      target = await scrollToFindTarget();
      if (!isRunning) return;
      if (!target) {
        finishJob(
          t(
            `✅ 列表已到底，没有更多匹配账号（本次共取关 ${job.done} 人）。`,
            `✅ Reached end of list (${job.done} unfollowed).`
          )
        );
        return;
      }
    }

    logMsg(t(`🎯 准备取关 @${target.handle}（${job.done + 1}/${job.count}）...`, `🎯 Unfollowing @${target.handle} (${job.done + 1}/${job.count})...`));

    let cell = findCellByHandle(target.handle) || target.cell;
    cell.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await sleep(1200 + Math.random() * 800);
    if (!isRunning) return;

    cell = findCellByHandle(target.handle) || cell;
    let unfollowBtn = findFollowingButton(cell);
    if (!unfollowBtn) {
      logMsg(t(`⚠️ 未找到 @${target.handle} 的按钮，跳过...`, `⚠️ Button missing for @${target.handle}, skipping...`));
      removeFromLastScan(target.handle);
      timerId = setTimeout(performSingleStep, 2000);
      return;
    }

    simulateClick(unfollowBtn);
    let confirmBtn = await waitForConfirmButton(3000);

    if (!confirmBtn) {
      cell = findCellByHandle(target.handle) || cell;
      unfollowBtn = findFollowingButton(cell);
      if (unfollowBtn) {
        simulateClick(unfollowBtn);
        confirmBtn = await waitForConfirmButton(3000);
      }
    }

    if (!confirmBtn) {
      cell = findCellByHandle(target.handle);
      const isStillFollowing = cell && Boolean(findFollowingButton(cell));
      if (!isStillFollowing) {
        logMsg(t(`✅ @${target.handle} 已直接取关。`, `✅ Unfollowed @${target.handle}.`));
      } else {
        logMsg(t(`⚠️ @${target.handle} 未弹出确认框，跳过。`, `⚠️ No confirmation dialog for @${target.handle}, skipping.`));
        whitelist.add(target.handle);
        removeFromLastScan(target.handle);
        timerId = setTimeout(performSingleStep, 3000);
        return;
      }
    } else {
      simulateClick(confirmBtn);
      await sleep(1000 + Math.random() * 500);
    }

    if (cell) cell.classList.remove('x-non-follower-highlight');

    historyTimestamps.push(Date.now());
    job.done++;
    saveStorage();
    saveJob();
    removeFromLastScan(target.handle);
    updatePanelUI();

    if (job.done >= job.count) {
      finishJob(t(`✅ 任务完成：共取关 ${job.done} 人。`, `✅ Done: unfollowed ${job.done} accounts.`));
      return;
    }

    const minMs = Math.max(30, config.minDelaySec || 30) * 1000;
    const maxMs = Math.max(minMs + 5000, (config.maxDelaySec || 45) * 1000);
    const needMicroBreak = job.done > 0 && job.done % (5 + (job.done % 3)) === 0;
    const microBreakMs = needMicroBreak ? Math.floor((60 + Math.random() * 90) * 1000) : 0;
    const nextDelayMs = Math.floor(minMs + Math.random() * (maxMs - minMs)) + microBreakMs;
    const cooldownEndAt = Date.now() + nextDelayMs;
    let nextReadyHandle = scanCurrentPage()[0]?.handle || null;

    if (countdownId) clearInterval(countdownId);
    countdownId = setInterval(() => {
      if (!isRunning) {
        clearInterval(countdownId);
        return;
      }
      const remainSec = Math.max(0, Math.ceil((cooldownEndAt - Date.now()) / 1000));
      if (remainSec > 0) {
        const nextHint = nextReadyHandle
          ? t(` · 下一位 @${nextReadyHandle} 已就位`, ` · next @${nextReadyHandle} ready`)
          : t(' · 后台寻人中', ' · locating next');
        const breakTag = needMicroBreak ? t('☕ 防风控随机休整 ', '☕ Safety pause ') : t('冷却 ', 'Wait ');
        logMsg(
          t(
            `✅ 已取关 @${target.handle}（${job.done}/${job.count}）。${breakTag}${remainSec}s${nextHint}`,
            `✅ Unfollowed @${target.handle} (${job.done}/${job.count}). ${breakTag}${remainSec}s${nextHint}`
          )
        );
      }
    }, 1000);

    timerId = setTimeout(() => {
      clearInterval(countdownId);
      performSingleStep();
    }, nextDelayMs);

    if (!nextReadyHandle && nextDelayMs > 3000) {
      (async () => {
        const found = await scrollToFindTarget({ quiet: true, deadline: cooldownEndAt - 1500 });
        if (isRunning && found) {
          nextReadyHandle = found.handle;
          found.cell.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      })();
    }
  }

  function setupPanelWindowing(panel) {
    const handle = $('x-safe-title');
    const minBtn = $('x-btn-min');

    const saveUI = () =>
      chrome.storage.local.set({ xSafeUI: { collapsed: panel.classList.contains('collapsed') } }).catch(() => {});

    const isMinimized = () => panel.classList.contains('collapsed') || panel.classList.contains('away');
    const setCollapsed = (v) => {
      panel.classList.toggle('collapsed', v);
      if (!v) panel.classList.remove('away');
      minBtn.innerText = v ? '▢' : '—';
      saveUI();
    };

    minBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setCollapsed(!isMinimized());
    });

    if (window.XHubDock) {
      window.XHubDock.bindDockDrag(handle, {
        onTap: () => setCollapsed(!isMinimized()),
        onDblClick: () => setCollapsed(false)
      });
    }

    (async () => {
      try {
        const { xSafeUI: ui } = await chrome.storage.local.get('xSafeUI');
        if (!ui) return;
        panel.classList.toggle('collapsed', !!ui.collapsed);
        minBtn.innerText = isMinimized() ? '▢' : '—';
      } catch (_) {}
    })();
  }

  function injectPanel() {
    if ($('x-safe-panel')) return;

    const panel = document.createElement('div');
    panel.id = 'x-safe-panel';
    panel.innerHTML = `
      <h3 id="x-safe-title" title="${t('拖动移动 · 单击折叠 · 双击复位', 'Drag to move · Click to collapse · Double-click to reset')}">
        <span class="x-title-text"><span class="x-grip">⠿</span> 🛡️<span class="x-title-name"> ${t('安全取关助手', 'Safe Unfollow')}</span></span>
        <span class="x-title-right">
          <span id="x-safe-mini"></span>
          <span id="x-safe-status" class="x-safe-badge" style="background:#536471;">${t('已停止', 'Idle')}</span>
          <button type="button" id="x-btn-lang" class="x-icon-btn" style="width:auto;padding:0 5px;font-size:10.5px;font-weight:700;" title="${t('切换为 English', 'Switch to 中文')}">${isZh ? 'EN' : '中'}</button>
          <button id="x-btn-min" class="x-icon-btn" title="${t('最小化 / 展开', 'Minimize / Expand')}">—</button>
        </span>
      </h3>
      <div class="x-safe-stats">
        <div>⚡ ${t('1分钟已取关：', '1m used: ')}<strong id="x-stat-minute">0 / 2</strong> ${t('（限速最多2人）', '(max 2/min)')}</div>
        <div>⏱️ ${t('本小时已取关：', '1h used: ')}<strong id="x-stat-hourly">0 / 30</strong></div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span>📅 ${t('24小时已取关：', '24h used: ')}<strong id="x-stat-daily">0 / 100</strong></span>
          <button type="button" id="x-btn-reset-quota" title="${t('清空当前计数记录，立即解除冷却', 'Reset local quota counters')}" style="background:#273340;border:1px solid #4b5c6b;color:#eff3f4;border-radius:999px;padding:1px 8px;font-size:11px;cursor:pointer;">🔄 ${t('重置', 'Reset')}</button>
        </div>
      </div>
      <div class="x-safe-row">
        <span>${t('取关目标策略:', 'Target filter:')}</span>
        <select id="x-cfg-target" style="width:162px;background:#273340;border:1px solid #4b5c6b;color:#fff;border-radius:4px;padding:2px 4px;font-size:12px;">
          <option value="non_blue">${t('🔹 不是蓝V的用户 (默认)', '🔹 Non-verified (default)')}</option>
          <option value="non_blue_unmutual">${t('🔹❌ 非蓝V 且 未回关', '🔹❌ Non-verified & non-mutual')}</option>
          <option value="unmutual">${t('❌ 仅未回关 (全量)', '❌ All non-mutual')}</option>
        </select>
      </div>
      <div class="x-safe-row">
        <span>${t('每小时 / 每日上限:', 'Hourly / 24h cap:')}</span>
        <div>
          <input type="number" id="x-cfg-hourly" min="1" max="120" value="${config.hourlyLimit}" style="width:46px;"> /
          <input type="number" id="x-cfg-daily" min="1" max="1000" value="${config.dailyLimit}" style="width:46px;">
        </div>
      </div>
      <div class="x-safe-row">
        <span>${t('间隔秒数 (≥30s):', 'Delay sec (≥30s):')}</span>
        <div>
          <input type="number" id="x-cfg-min" min="30" max="300" value="${config.minDelaySec}" style="width:42px;"> ~
          <input type="number" id="x-cfg-max" min="35" max="600" value="${config.maxDelaySec}" style="width:42px;">
        </div>
      </div>
      <div class="x-plan">
        <div class="x-safe-row">
          <span>${t('清理数量:', 'Count:')}</span>
          <div>
            <input type="number" id="x-plan-count" min="1" value="${pendingTargetCount() || ''}" style="width:56px;">
            <small id="x-plan-hint"></small>
          </div>
        </div>
        <div class="x-safe-row">
          <span>${t('开始时间:', 'Start:')}</span>
          <select id="x-plan-mode">
            <option value="now">${t('立即开始', 'Now')}</option>
            <option value="at">${t('指定日期时间', 'Schedule')}</option>
          </select>
        </div>
        <div class="x-safe-row" id="x-plan-at-row" style="display:none;">
          <span></span>
          <input type="datetime-local" id="x-plan-at" value="${toLocalInput(Date.now() + HOUR)}">
        </div>
        <div id="x-plan-eta"></div>
      </div>
      <div class="x-safe-btns">
        <button id="x-btn-full" class="x-safe-btn btn-full">📜 ${t('全量扫描', 'Full Audit')}</button>
        <button id="x-btn-scan" class="x-safe-btn btn-scan">🔍 ${t('当前屏', 'This Screen')}</button>
        <button id="x-btn-start" class="x-safe-btn btn-start">▶️ ${t('开始清理', 'Start')}</button>
        <button id="x-btn-stop" class="x-safe-btn btn-stop" disabled>⏹ ${t('停止/取消', 'Stop')}</button>
      </div>
      <div id="x-safe-log">${t('进入你的 Following 页面后即可开始。', 'Ready on your Following page.')}</div>
      <div id="x-safe-results" hidden></div>
    `;

    if (window.XHubDock) {
      window.XHubDock.mountToDock(panel, 20);
    } else {
      document.body.appendChild(panel);
    }

    setupPanelWindowing(panel);

    const langBtn = $('x-btn-lang');
    if (langBtn) {
      langBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        config.uiLanguage = isZh ? 'en' : 'zh_CN';
        isZh = computeIsZh(config.uiLanguage);
        saveStorage();
        const oldPanel = $('x-safe-panel');
        if (oldPanel) oldPanel.remove();
        injectPanel();
        applyAway();
        document.querySelectorAll('.x-keep-btn').forEach((el) => el.remove());
        if (isOwnFollowingPage()) scanCurrentPage();
      });
    }

    const saveCfgFromInputs = () => {
      const h = parseInt($('x-cfg-hourly').value, 10) || 30;
      const d = parseInt($('x-cfg-daily').value, 10) || 100;
      const minS = parseInt($('x-cfg-min').value, 10) || 30;
      const maxS = parseInt($('x-cfg-max').value, 10) || 45;
      const target = $('x-cfg-target') ? $('x-cfg-target').value : 'non_blue';
      config.minuteLimit = 2;
      config.hourlyLimit = Math.min(120, Math.max(1, h));
      config.dailyLimit = Math.min(1000, Math.max(config.hourlyLimit, d));
      config.minDelaySec = Math.max(30, minS);
      config.maxDelaySec = Math.max(config.minDelaySec + 5, maxS);
      config.targetFilter = target;
      $('x-cfg-hourly').value = config.hourlyLimit;
      $('x-cfg-daily').value = config.dailyLimit;
      $('x-cfg-min').value = config.minDelaySec;
      $('x-cfg-max').value = config.maxDelaySec;
      saveStorage();
      updatePanelUI();
      wakeFromQuotaWaitIfReady();
    };

    if ($('x-cfg-target')) {
      $('x-cfg-target').value = config.targetFilter || 'non_blue';
      $('x-cfg-target').addEventListener('change', () => {
        saveCfgFromInputs();
        scanCurrentPage();
      });
    }

    ['x-cfg-hourly', 'x-cfg-daily', 'x-cfg-min', 'x-cfg-max'].forEach((id) => {
      $(id).addEventListener('change', saveCfgFromInputs);
      $(id).addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveCfgFromInputs();
      });
    });

    if ($('x-btn-reset-quota')) {
      $('x-btn-reset-quota').addEventListener('click', (e) => {
        e.stopPropagation();
        historyTimestamps = [];
        saveStorage();
        updatePanelUI();
        logMsg(t('🔄 已重置取关计数，配额恢复为 0。', '🔄 Local quota reset to 0.'));
        wakeFromQuotaWaitIfReady();
      });
    }

    ['x-plan-count', 'x-plan-mode', 'x-plan-at'].forEach((id) => {
      $(id).addEventListener('input', updatePlanUI);
      $(id).addEventListener('change', updatePlanUI);
    });

    $('x-btn-scan').addEventListener('click', (e) => {
      e.stopPropagation();
      if (!isOwnFollowingPage()) {
        logMsg(t(`⚠️ 请先进入 x.com/你的用户名/following`, `⚠️ Open your own x.com/<handle>/following page first.`));
        return;
      }
      const list = scanCurrentPage();
      const s = lastScanStats;
      if (s.cells === 0) {
        logMsg(t('⚠️ 当前未检测到用户卡片，请稍候或滚动一下。', '⚠️ No user cards visible yet. Scroll slightly and retry.'));
        return;
      }
      logMsg(
        t(
          `🔍 卡片 ${s.cells} | 蓝V ${s.isBlue} | 已回关 ${s.followsMe} | 白名单 ${s.kept} → 待取关 ${list.length}`,
          `🔍 Cards ${s.cells} | Verified ${s.isBlue} | Mutual ${s.followsMe} | Kept ${s.kept} → Matched ${list.length}`
        )
      );
    });

    $('x-btn-full').addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await fullScan();
      } catch (err) {
        isFullScanning = false;
        updatePanelUI();
        logMsg(`❌ ${err && err.message}`);
      }
    });

    $('x-btn-start').addEventListener('click', () => {
      if (isRunning || isFullScanning || isScheduled()) return;
      if (!isOwnFollowingPage()) {
        logMsg(t('⚠️ 请先进入你自己的 Following 列表页面！', '⚠️ Open your own Following page first.'));
        return;
      }
      saveCfgFromInputs();
      const count = parseInt($('x-plan-count').value, 10);
      if (!count || count < 1) {
        logMsg(t('⚠️ 请填写清理数量。', '⚠️ Please enter a target count.'));
        return;
      }
      let startAt = Date.now();
      if ($('x-plan-mode').value === 'at') {
        startAt = new Date($('x-plan-at').value).getTime();
        if (isNaN(startAt)) {
          logMsg(t('⚠️ 请选择开始日期和时间。', '⚠️ Please pick a start date & time.'));
          return;
        }
      }

      job = { owner: getPathOwner(), count, done: 0, startAt, status: 'scheduled', createdAt: Date.now() };
      if (startAt <= Date.now() + 5000) {
        startJob();
      } else {
        saveJob();
        sendBg({ type: 'xsafe-schedule', when: startAt });
        resumeIfNeeded();
        logMsg(
          t(
            `⏰ 已预约 ${fmt(startAt)} 开始清理 ${count} 人。保持浏览器开启即可。`,
            `⏰ Scheduled for ${fmt(startAt)} (${count} accounts). Keep Chrome open.`
          )
        );
      }
    });

    $('x-btn-stop').addEventListener('click', () => {
      stopCleanup(isScheduled() ? t('🛑 已取消预约。', '🛑 Schedule cancelled.') : t('🛑 已手动终止，任务已取消。', '🛑 Stopped & cancelled.'));
    });

    renderResults();
    updatePanelUI();
    setInterval(updatePanelUI, 30 * 1000);
  }

  function applyAway() {
    const panel = $('x-safe-panel');
    if (!panel) return;
    const onFollowing = Boolean(getPathOwner());
    panel.hidden = !onFollowing;
    panel.classList.remove('away');
    if (onFollowing) {
      const minBtn = $('x-btn-min');
      if (minBtn) minBtn.innerText = panel.classList.contains('collapsed') ? '▢' : '—';
    }
  }

  let lastUrl = location.href;
  function handleUrlChange() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    getMyHandle();
    if (isOwnFollowingPage()) {
      resumeIfNeeded();
    } else if (isFullScanning) {
      isFullScanning = false;
    } else if (isRunning) {
      pauseJob(t('⏸ 已离开关注列表，任务暂停。回到 Following 页面自动继续。', '⏸ Left Following page; paused until you return.'));
    }
    applyAway();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'xsafe-start') {
      (async () => {
        const res = await chrome.storage.local.get('xSafeJob');
        if (res.xSafeJob) job = res.xSafeJob;
        applyAway();
        resumeIfNeeded();
      })();
    } else if (msg.type === 'XSU_NAV') {
      handleUrlChange();
    }
  });

  window.addEventListener('popstate', handleUrlChange);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.xSafeConfig && changes.xSafeConfig.newValue) {
      const prevIsZh = isZh;
      config = { ...DEFAULT_CONFIG, ...changes.xSafeConfig.newValue };
      isZh = computeIsZh(config.uiLanguage);
      if (prevIsZh !== isZh) {
        const oldPanel = $('x-safe-panel');
        if (oldPanel) oldPanel.remove();
        injectPanel();
        applyAway();
        document.querySelectorAll('.x-keep-btn').forEach((el) => el.remove());
        if (isOwnFollowingPage()) scanCurrentPage();
      } else {
        if ($('x-cfg-target')) $('x-cfg-target').value = config.targetFilter || 'non_blue';
        if ($('x-cfg-hourly')) $('x-cfg-hourly').value = config.hourlyLimit;
        if ($('x-cfg-daily')) $('x-cfg-daily').value = config.dailyLimit;
        if ($('x-cfg-min')) $('x-cfg-min').value = config.minDelaySec;
        if ($('x-cfg-max')) $('x-cfg-max').value = config.maxDelaySec;
        updatePanelUI();
      }
      wakeFromQuotaWaitIfReady();
    }
    if (changes.xSafeHistory && Array.isArray(changes.xSafeHistory.newValue)) {
      const oneDayAgo = Date.now() - DAY;
      historyTimestamps = changes.xSafeHistory.newValue.filter((ts) => ts > oneDayAgo);
      updatePanelUI();
      wakeFromQuotaWaitIfReady();
    }
    if (changes.xSafeWhitelist && Array.isArray(changes.xSafeWhitelist.newValue)) {
      whitelist = new Set(changes.xSafeWhitelist.newValue);
      renderResults();
    }
    if (changes.xSafeJob) {
      job = changes.xSafeJob.newValue || null;
      applyAway();
      updatePanelUI();
      wakeFromQuotaWaitIfReady();
    }
  });

  (async () => {
    await loadStorage();
    getMyHandle();
    injectPanel();
    applyAway();
    resumeIfNeeded();
  })();
})();
