/**
 * Safe Unfollow for X — Background Service Worker
 * Handles user-scheduled cleanup alarms and SPA route updates on x.com / twitter.com.
 */

const ALARM = 'xsafe-start';

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'xsafe-schedule' && Number.isFinite(msg.when)) {
    chrome.alarms.create(ALARM, { when: msg.when });
  } else if (msg.type === 'xsafe-cancel') {
    chrome.alarms.clear(ALARM);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return;
  try {
    const { xSafeJob: job } = await chrome.storage.local.get('xSafeJob');
    if (!job || job.status !== 'scheduled' || !job.owner) return;

    const tabs = await chrome.tabs.query({
      url: ['https://x.com/*/following', 'https://twitter.com/*/following']
    });
    const tab = tabs.find((t) => {
      try {
        return new URL(t.url).pathname.split('/')[1].toLowerCase() === job.owner;
      } catch (_) {
        return false;
      }
    });

    if (tab) {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'xsafe-start' });
      } catch (_) {
        await chrome.tabs.reload(tab.id);
      }
    } else {
      await chrome.tabs.create({ url: `https://x.com/${job.owner}/following`, active: false });
    }
  } catch (err) {
    console.error('[Safe Unfollow] onAlarm error:', err);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  if (changeInfo.url.startsWith('https://x.com/') || changeInfo.url.startsWith('https://twitter.com/')) {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'XSU_NAV', url: changeInfo.url });
    } catch (_) {}
  }
});
