// Deal Wrider background: scheduled price checks + alerts.
// Fast path fetches HTML; fallback opens inactive muted tab (picked selector
// first). Hourly alarm tick; per-item frequency decides who is due.
// No server, no email; checks run while Chrome is open.
importScripts("shared.js");

const ALARM = "dw-check";
const CHECK_TABS_KEY = "dwCheckTabs";
let checking = null;

async function schedule() {
  await chrome.alarms.clear(ALARM);
  // Hourly tick so hot (1h) items are honored; normal/sleepy filtered by due.
  chrome.alarms.create(ALARM, { periodInMinutes: 60, delayInMinutes: 5 });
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
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) checkAll(); });
cleanupCheckTabs();

function extractFromHtml(html, host) {
  return dwExtractFromHtml(html, host);
}
async function checkViaFetch(item) {
  const res = await fetch(item.url, { credentials: "include", redirect: "follow" });
  if (!res.ok) return { ok: false, reason: "HTTP " + res.status };
  const html = await res.text();
  if (/are you a robot|robot check|enter the characters you see|verify you are human/i.test(html.slice(0, 20000)))
    return { ok: false, reason: "bot check" };
  const details = dwExtractDetailsFromHtml(html, item.host);
  if (!details.price) return { ok: false, reason: "price not found", stock: details.stock, coupon: details.coupon };
  return { ok: true, price: details.price, stock: details.stock, coupon: details.coupon };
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
async function checkViaTab(item) {
  let tab = null;
  try {
    tab = await chrome.tabs.create({ url: item.url, active: false });
    await rememberCheckTab(tab.id);
    try { await chrome.tabs.update(tab.id, { muted: true }); } catch { /* optional */ }
    await waitForTab(tab.id, 25000);
    await new Promise(r => setTimeout(r, 1800));
    const messages = item.selector
      ? [{ type: "dw-extract-selector", selector: item.selector }, { type: "dw-extract" }]
      : [{ type: "dw-extract" }];
    for (const msg of messages) {
      try {
        const found = await chrome.tabs.sendMessage(tab.id, msg);
        if (found && found.price > 0 &&
            (!found.host || found.host.replace(/^www\./, "") === item.host.replace(/^www\./, "")))
          return { ok: true, price: found.price, stock: found.stock || null, coupon: found.coupon || null };
      } catch { /* not ready */ }
    }
    return { ok: false, reason: "price not found" };
  } catch (e) {
    return { ok: false, reason: String(e && e.message || e) };
  } finally {
    if (tab) {
      try { await chrome.tabs.remove(tab.id); } catch { /* gone */ }
      try { await forgetCheckTab(tab.id); } catch { /* storage unavailable */ }
    }
  }
}
async function checkItem(item) {
  if (item.selector) return checkViaTab(item);
  let first;
  try { first = await checkViaFetch(item); }
  catch (e) { first = { ok: false, reason: String(e && e.message || e) }; }
  if (first.ok) return first;
  const viaTab = await checkViaTab(item);
  return viaTab.ok ? viaTab : first;
}
function checkAll(onlyId, force) {
  if (checking) return checking;
  checking = (async () => {
    const items = await dwLoadItems();
    const settings = await dwLoadSettings();
    const touched = {};
    for (const item of Object.values(items)) {
      if (onlyId && item.id !== onlyId) continue;
      // Scheduled ticks honor per-item frequency. "Check now" (all or one)
      // always checks immediately, matching the previous behavior.
      if (!force && !onlyId && !dwIsDue(item, settings)) continue;
      await new Promise(r => setTimeout(r, 800 + Math.random() * 1500));
      const prevStock = item.stock || null;
      const result = await checkItem(item);
      item.lastChecked = Date.now();
      if (result.stock) item.stock = result.stock;
      if (result.coupon !== undefined) item.coupon = result.coupon || null;
      if (!result.ok) {
        item.lastError = result.reason;
        // Out-of-stock pages often hide price; still alert on return below.
      } else {
        item.lastError = null;
        const prev = item.history[item.history.length - 1];
        const prevLow = item.history.length ? Math.min(...item.history.map(h => h.price)) : null;
        const changedPrice = !prev || prev.price !== result.price;
        const stale = prev && Date.now() - prev.t > 20 * 3600 * 1000;
        if (changedPrice || stale) {
          const point = { t: Date.now(), price: result.price };
          if (result.stock) point.stock = result.stock;
          if (result.coupon) point.coupon = result.coupon;
          item.history.push(point);
          item.history = dwCapHistory(item.history);
          if (changedPrice) maybeAlert(item, prev && prev.price, result.price, settings, prevLow);
        }
      }
      if (prevStock === "out" && item.stock === "in") maybeBackInStock(item, settings);
      touched[item.id] = item;
    }
    if (Object.keys(touched).length) {
      const fresh = await dwLoadItems();
      for (const [id, checked] of Object.entries(touched)) {
        if (!fresh[id]) continue;
        fresh[id].history = dwCapHistory(checked.history);
        fresh[id].lastChecked = checked.lastChecked;
        fresh[id].lastError = checked.lastError;
        fresh[id].stock = checked.stock;
        fresh[id].coupon = checked.coupon;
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
    type: "basic", iconUrl: "icons/icon128.png",
    title: `Deal Wrider: ${dwMoney(price, item.currency)}`,
    message: `${item.title.slice(0, 90)} — ${reasons.join(", ")}.`
  });
}
function maybeBackInStock(item, settings) {
  if (!settings.notifications) return;
  const stats = dwStats(item);
  chrome.notifications.create("dw-" + item.id, {
    type: "basic", iconUrl: "icons/icon128.png",
    title: `Deal Wrider: back in stock${stats ? " at " + dwMoney(stats.current, item.currency) : ""}`,
    message: item.title.slice(0, 120)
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
    checkAll(msg.id, true).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
if (typeof module !== "undefined" && module.exports)
  module.exports = { extractFromHtml };
