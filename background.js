// Deal Wrider background: scheduled price checks + alerts.
// Fast path fetches the page and re-extracts from HTML (JSON-LD / meta /
// Amazon buybox). If that fails — JS-rendered prices, bot walls, a manually
// picked price — it falls back to opening the page in an inactive tab and
// asking the content script, which sees the live DOM and the picked selector.
// No server; checks run while Chrome is open.
importScripts("shared.js");

const ALARM = "dw-check";
const CHECK_TABS_KEY = "dwCheckTabs";
let checking = null; // mutex: alarm + "Check now" must not race each other

async function schedule() {
  const s = await dwLoadSettings();
  await chrome.alarms.clear(ALARM);
  chrome.alarms.create(ALARM, { periodInMinutes: Math.max(1, s.checkHours) * 60, delayInMinutes: 5 });
}

async function rememberCheckTab(tabId) {
  const { [CHECK_TABS_KEY]: stored } = await chrome.storage.local.get(CHECK_TABS_KEY);
  const ids = Array.isArray(stored) ? stored.filter(id => id !== tabId) : [];
  ids.push(tabId);
  await chrome.storage.local.set({ [CHECK_TABS_KEY]: ids });
}
async function forgetCheckTab(tabId) {
  const { [CHECK_TABS_KEY]: stored } = await chrome.storage.local.get(CHECK_TABS_KEY);
  const ids = (Array.isArray(stored) ? stored : []).filter(id => id !== tabId);
  await chrome.storage.local.set({ [CHECK_TABS_KEY]: ids });
}
async function cleanupCheckTabs() {
  const { [CHECK_TABS_KEY]: stored } = await chrome.storage.local.get(CHECK_TABS_KEY);
  const ids = Array.isArray(stored) ? stored : [];
  for (const id of ids) {
    try { await chrome.tabs.remove(id); } catch { /* already gone */ }
  }
  await chrome.storage.local.set({ [CHECK_TABS_KEY]: [] });
}

chrome.runtime.onInstalled.addListener(() => { schedule(); updateBadge(); cleanupCheckTabs(); });
chrome.runtime.onStartup.addListener(() => { schedule(); updateBadge(); cleanupCheckTabs(); });
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== "sync" || !c.dwSettings) return;
  const prevHours = (c.dwSettings.oldValue && c.dwSettings.oldValue.checkHours) || DW_SETTINGS_DEFAULT.checkHours;
  const nextHours = (c.dwSettings.newValue && c.dwSettings.newValue.checkHours) || DW_SETTINGS_DEFAULT.checkHours;
  if (prevHours !== nextHours) schedule();
});
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) checkAll(); });
cleanupCheckTabs();

function extractFromHtml(html) {
  return dwExtractFromHtml(html);
}

async function checkViaFetch(item) {
  const res = await fetch(item.url, { credentials: "include", redirect: "follow" });
  if (!res.ok) return { ok: false, reason: "HTTP " + res.status };
  const html = await res.text();
  if (/are you a robot|robot check|enter the characters you see|verify you are human/i.test(html.slice(0, 20000)))
    return { ok: false, reason: "bot check" };
  const price = extractFromHtml(html);
  if (!price) return { ok: false, reason: "price not found" };
  return { ok: true, price };
}

function waitForTab(tabId, timeoutMs) {
  return new Promise(resolve => {
    const done = ok => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(t); resolve(ok); };
    const fn = (id, info) => { if (id === tabId && info.status === "complete") done(true); };
    const t = setTimeout(() => done(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(fn);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === "complete") done(true); }).catch(() => done(false));
  });
}

// Fallback: real page, real DOM. Inactive + muted, closed afterwards.
async function checkViaTab(item) {
  let tab = null;
  try {
    tab = await chrome.tabs.create({ url: item.url, active: false });
    await rememberCheckTab(tab.id);
    try { await chrome.tabs.update(tab.id, { muted: true }); } catch { /* optional */ }
    await waitForTab(tab.id, 25000);
    await new Promise(r => setTimeout(r, 1800)); // let JS-rendered prices settle
    const messages = item.selector
      ? [{ type: "dw-extract-selector", selector: item.selector }, { type: "dw-extract" }]
      : [{ type: "dw-extract" }];
    for (const msg of messages) {
      try {
        const found = await chrome.tabs.sendMessage(tab.id, msg);
        if (found && found.price > 0 &&
            (!found.host || found.host.replace(/^www\./, "") === item.host.replace(/^www\./, "")))
          return { ok: true, price: found.price };
      } catch { /* content script not ready / page blocked */ }
    }
    return { ok: false, reason: "price not found" };
  } catch (e) {
    return { ok: false, reason: String(e && e.message || e) };
  } finally {
    if (tab) {
      try { await chrome.tabs.remove(tab.id); } catch { /* already gone */ }
      try { await forgetCheckTab(tab.id); } catch { /* storage unavailable */ }
    }
  }
}

async function checkItem(item) {
  // A user-picked selector is the source of truth: generic HTML extraction
  // can succeed with a different price and must not override the pick.
  if (item.selector) return checkViaTab(item);
  let first;
  try { first = await checkViaFetch(item); }
  catch (e) { first = { ok: false, reason: String(e && e.message || e) }; }
  if (first.ok) return first;
  const viaTab = await checkViaTab(item);
  return viaTab.ok ? viaTab : first;
}

function checkAll(onlyId) {
  if (checking) return checking;
  checking = (async () => {
    const items = await dwLoadItems();
    const settings = await dwLoadSettings();
    const touched = {};
    for (const item of Object.values(items)) {
      if (onlyId && item.id !== onlyId) continue;
      await new Promise(r => setTimeout(r, 800 + Math.random() * 1500));
      const result = await checkItem(item);
      item.lastChecked = Date.now();
      if (!result.ok) {
        item.lastError = result.reason;
      } else {
        item.lastError = null;
        const prev = item.history[item.history.length - 1];
        const prevLow = item.history.length ? Math.min(...item.history.map(h => h.price)) : null;
        const changedPrice = !prev || prev.price !== result.price;
        // Record a daily point even when unchanged, so the chart and
        // averages reflect time, not just changes.
        const stale = prev && Date.now() - prev.t > 20 * 3600 * 1000;
        if (changedPrice || stale) {
          item.history.push({ t: Date.now(), price: result.price });
          item.history = dwCapHistory(item.history);
          if (changedPrice) maybeAlert(item, prev && prev.price, result.price, settings, prevLow);
        }
      }
      touched[item.id] = item;
    }
    if (Object.keys(touched).length) {
      // Merge into fresh storage: don't resurrect items deleted during the
      // check, and don't overwrite target/title edits made meanwhile.
      const fresh = await dwLoadItems();
      for (const [id, checked] of Object.entries(touched)) {
        if (!fresh[id]) continue;
        fresh[id].history = dwCapHistory(checked.history);
        fresh[id].lastChecked = checked.lastChecked;
        fresh[id].lastError = checked.lastError;
      }
      await dwSaveItems(fresh);
      updateBadge(fresh);
      return fresh;
    }
    updateBadge(items);
    return items;
  })().finally(() => { checking = null; });
  return checking;
}

function maybeAlert(item, prevPrice, price, settings, prevLow) {
  if (!settings.notifications) return;
  const reasons = dwAlertReasons(item, prevPrice, price, settings, prevLow);
  if (!reasons.length) return;
  chrome.notifications.create("dw-" + item.id, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: `Deal Wrider: ${dwMoney(price, item.currency)}`,
    message: `${item.title.slice(0, 90)} — ${reasons.join(", ")}.`
  });
}

chrome.notifications.onClicked.addListener(async id => {
  if (!id.startsWith("dw-")) return;
  const items = await dwLoadItems();
  const item = items[id.slice(3)];
  if (item) chrome.tabs.create({ url: item.url });
});

async function updateBadge(items) {
  items = items || await dwLoadItems();
  const hits = Object.values(items).filter(i =>
    i.targetPrice && i.history && i.history.length &&
    i.history[i.history.length - 1].price <= i.targetPrice).length;
  await chrome.action.setBadgeText({ text: hits ? String(hits) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#ff3131" });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "dw-check-now") {
    checkAll(msg.id).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
if (typeof module !== "undefined" && module.exports)
  module.exports = { extractFromHtml };
