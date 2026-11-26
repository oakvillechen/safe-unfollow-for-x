const $ = (id) => document.getElementById(id);

const MINUTE = 60 * 1000;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const DEFAULT_CONFIG = {
  minuteLimit: 2,
  hourlyLimit: 30,
  dailyLimit: 100,
  minDelaySec: 30,
  maxDelaySec: 45,
  targetFilter: 'non_blue',
  uiLanguage: 'auto'
};

let activeDict = null;

function resolveLocale(pref) {
  if (pref === 'en' || pref === 'zh_CN') return pref;
  const ui = chrome.i18n?.getUILanguage?.() || navigator.language || 'en';
  return /^zh/i.test(ui) ? 'zh_CN' : 'en';
}

async function loadLocaleDict(pref) {
  const loc = resolveLocale(pref);
  try {
    const res = await fetch(chrome.runtime.getURL(`_locales/${loc}/messages.json`));
    if (res.ok) {
      activeDict = await res.json();
      return;
    }
  } catch (_) {}
  activeDict = null;
}

function msg(key, fallback = '') {
  if (activeDict && activeDict[key] && activeDict[key].message) {
    return activeDict[key].message;
  }
  return chrome.i18n.getMessage(key) || fallback;
}

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const val = msg(el.getAttribute('data-i18n'));
    if (val) el.textContent = val;
  });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
    const val = msg(el.getAttribute('data-i18n-ph'));
    if (val) el.placeholder = val;
  });
}

let toastTimer = null;
function showToast(text) {
  const el = $('toast');
  if (!el) return;
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.textContent = '';
  }, 1600);
}

function parseWhitelist(text) {
  return Array.from(
    new Set(
      String(text || '')
        .split(/[\n,，\s]+/)
        .map((s) => s.trim().replace(/^@/, '').toLowerCase())
        .filter(Boolean)
    )
  );
}

function renderStats(stored) {
  const cfg = { ...DEFAULT_CONFIG, ...(stored.xSafeConfig || {}) };
  const now = Date.now();
  const hist = Array.isArray(stored.xSafeHistory) ? stored.xSafeHistory : [];
  $('statMinute').textContent = `${hist.filter((t) => t > now - MINUTE).length} / ${cfg.minuteLimit || 2}`;
  $('statHourly').textContent = `${hist.filter((t) => t > now - HOUR).length} / ${cfg.hourlyLimit}`;
  $('statDaily').textContent = `${hist.filter((t) => t > now - DAY).length} / ${cfg.dailyLimit}`;

  const badge = $('statusBadge');
  const job = stored.xSafeJob;
  if (job && job.status === 'running') {
    badge.textContent = `${msg('statusRunning', 'Running')} ${job.done || 0}/${job.count || 0}`;
    badge.style.background = '#10b981';
  } else if (job && job.status === 'scheduled') {
    badge.textContent = `${msg('statusScheduled', 'Scheduled')} (${job.count || 0})`;
    badge.style.background = '#f59e0b';
  } else {
    badge.textContent = msg('statusIdle', 'Idle');
    badge.style.background = '#475569';
  }
}

function populateForm(stored) {
  const cfg = { ...DEFAULT_CONFIG, ...(stored.xSafeConfig || {}) };
  $('uiLanguage').value = cfg.uiLanguage || 'auto';
  $('targetFilter').value = cfg.targetFilter || 'non_blue';
  $('hourlyLimit').value = cfg.hourlyLimit;
  $('dailyLimit').value = cfg.dailyLimit;
  $('minDelaySec').value = cfg.minDelaySec;
  $('maxDelaySec').value = cfg.maxDelaySec;
  const wl = Array.isArray(stored.xSafeWhitelist) ? stored.xSafeWhitelist : [];
  $('whitelist').value = wl.join('\n');
  $('whitelistCount').textContent = String(wl.length);
}

async function init() {
  const stored = await chrome.storage.local.get([
    'xSafeConfig',
    'xSafeHistory',
    'xSafeWhitelist',
    'xSafeJob',
    'xSafeMe'
  ]);
  const initialLang = stored.xSafeConfig?.uiLanguage || 'auto';
  await loadLocaleDict(initialLang);
  applyI18n();
  renderStats(stored);
  populateForm(stored);

  $('uiLanguage').addEventListener('change', async () => {
    const uiLanguage = $('uiLanguage').value || 'auto';
    await loadLocaleDict(uiLanguage);
    applyI18n();
    const cur = await chrome.storage.local.get(['xSafeConfig', 'xSafeHistory', 'xSafeJob']);
    const nextCfg = { ...DEFAULT_CONFIG, ...(cur.xSafeConfig || {}), uiLanguage };
    await chrome.storage.local.set({ xSafeConfig: nextCfg });
    renderStats({ ...cur, xSafeConfig: nextCfg });
    showToast(msg('savedMsg', 'Saved'));
  });

  $('whitelist').addEventListener('input', () => {
    $('whitelistCount').textContent = String(parseWhitelist($('whitelist').value).length);
  });

  $('saveBtn').addEventListener('click', async () => {
    const hourlyLimit = Math.min(120, Math.max(1, parseInt($('hourlyLimit').value, 10) || 30));
    const dailyLimit = Math.min(1000, Math.max(hourlyLimit, parseInt($('dailyLimit').value, 10) || 100));
    const minDelaySec = Math.max(30, parseInt($('minDelaySec').value, 10) || 30);
    const maxDelaySec = Math.max(minDelaySec + 5, parseInt($('maxDelaySec').value, 10) || 45);
    const xSafeConfig = {
      minuteLimit: 2,
      hourlyLimit,
      dailyLimit,
      minDelaySec,
      maxDelaySec,
      targetFilter: $('targetFilter').value || 'non_blue',
      uiLanguage: $('uiLanguage').value || 'auto'
    };
    const xSafeWhitelist = parseWhitelist($('whitelist').value);

    $('hourlyLimit').value = hourlyLimit;
    $('dailyLimit').value = dailyLimit;
    $('minDelaySec').value = minDelaySec;
    $('maxDelaySec').value = maxDelaySec;
    $('whitelistCount').textContent = String(xSafeWhitelist.length);

    await chrome.storage.local.set({ xSafeConfig, xSafeWhitelist });
    const latest = await chrome.storage.local.get(['xSafeConfig', 'xSafeHistory', 'xSafeJob']);
    renderStats(latest);
    showToast(msg('savedMsg', 'Saved'));
  });

  $('resetQuotaBtn').addEventListener('click', async () => {
    await chrome.storage.local.set({ xSafeHistory: [] });
    const latest = await chrome.storage.local.get(['xSafeConfig', 'xSafeHistory', 'xSafeJob']);
    renderStats(latest);
    showToast(msg('resetQuotaMsg', 'Quota reset to 0'));
  });

  $('openFollowingBtn').addEventListener('click', async () => {
    const { xSafeMe, xSafeJob } = await chrome.storage.local.get(['xSafeMe', 'xSafeJob']);
    const handle = xSafeMe || (xSafeJob && xSafeJob.owner) || '';
    const targetUrl = handle ? `https://x.com/${handle}/following` : 'https://x.com/following';
    const existing = await chrome.tabs.query({
      url: ['https://x.com/*/following', 'https://twitter.com/*/following']
    });
    if (existing.length > 0) {
      const tab = existing[0];
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    } else {
      await chrome.tabs.create({ url: targetUrl, active: true });
    }
  });
}

init();
