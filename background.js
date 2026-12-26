// Deal Wrider background: scheduled price checks + alerts.
// Fast path fetches HTML; fallback opens inactive muted tab (picked selector
// first). Hourly alarm tick; per-item frequency decides who is due.
// No server; optional email via user's own AWS SES. Checks run while Chrome is open.
importScripts("shared.js");

const ALARM = "dw-check";
const CHECK_TABS_KEY = "dwCheckTabs";
let checking = null;

async function schedule() {
  await chrome.alarms.clear(ALARM);
  // 15-minute tick so turbo watches are honored; others filtered by due.
  chrome.alarms.create(ALARM, { periodInMinutes: 15, delayInMinutes: 2 });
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
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== ALARM) return;
  await flushDigestIfDue(await dwLoadSettings());
  checkAll();
});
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
  // Element-scoped re-read: if the picked element is in the static HTML,
  // use it and skip opening a tab entirely.
  if (item.selector) {
    const text = dwExtractElementFromHtml(html, item.selector);
    if (text) {
      const price = dwParsePrice(text);
      if (item.watchType && item.watchType !== "price")
        return { ok: true, method: "html", price, text,
          value: dwExtractNumber(text), availability: dwAvailabilityFromText(text),
          stock: details.stock, coupon: details.coupon };
      if (price) return { ok: true, method: "html", price,
        stock: details.stock, coupon: details.coupon };
    }
  }
  if (!details.price) return { ok: false, method: "html", reason: "price not found", stock: details.stock, coupon: details.coupon };
  return { ok: true, method: "html", price: details.price, stock: details.stock, coupon: details.coupon };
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
    const isElementWatch = item.watchType && item.watchType !== "price";
    const messages = item.selector
      ? (isElementWatch
          ? [{ type: "dw-extract-selector", selector: item.selector }]
          : [{ type: "dw-extract-selector", selector: item.selector }, { type: "dw-extract" }])
      : [{ type: "dw-extract" }];
    for (const msg of messages) {
      try {
        const found = await chrome.tabs.sendMessage(tab.id, msg);
        const hostOk = found && (!found.host ||
          found.host.replace(/^www\./, "") === item.host.replace(/^www\./, ""));
        if (hostOk && item.watchType && item.watchType !== "price" && found.text)
          return { ok: true, method: "tab", price: found.price || null, text: found.text,
            value: found.value, availability: found.availability || null,
            stock: found.stock || null, coupon: found.coupon || null };
        if (hostOk && found.price > 0)
          return { ok: true, method: "tab", price: found.price, stock: found.stock || null, coupon: found.coupon || null };
      } catch { /* not ready */ }
    }
    return { ok: false, method: "tab", reason: isElementWatch
      ? "watched element not found — re-pick it" : "price not found" };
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
  if (item.selector || (item.watchType && item.watchType !== "price")) {
    // Fast path first: element-scoped HTML re-read; live tab only if the
    // element is JS-rendered or the selector is complex.
    try {
      const viaHtml = await checkViaFetch(item);
      if (viaHtml.ok) return viaHtml;
    } catch { /* fall through to tab */ }
    return checkViaTab(item);
  }
  let first;
  try { first = await checkViaFetch(item); }
  catch (e) { first = { ok: false, reason: String(e && e.message || e) }; }
  if (first.ok) return first;
  const viaTab = await checkViaTab(item);
  return viaTab.ok ? viaTab : first;
}
function checkAll(onlyId, manual) {
  if (checking) return checking;
  checking = (async () => {
    const items = await dwLoadItems();
    const settings = await dwLoadSettings();
    const touched = {};
    for (const item of Object.values(items)) {
      if (onlyId && item.id !== onlyId) continue;
      if (!onlyId && item.paused) continue; // per-watch pause always respected
      if (!onlyId && !manual && !dwIsDue(item, settings)) continue;
      await new Promise(r => setTimeout(r, 800 + Math.random() * 1500));
      const prevStock = item.stock || null;
      const prevSnapshot = item.snapshot || null;
      const startedAt = Date.now();
      const result = await checkItem(item);
      item.lastChecked = Date.now();
      item.lastCheckMs = item.lastChecked - startedAt;
      item.lastMethod = result.method || null;
      if (result.ok) { item.failStreak = 0; item.lastSuccessAt = item.lastChecked; }
      else item.failStreak = (item.failStreak || 0) + 1;
      if (result.stock) item.stock = result.stock;
      if (result.coupon !== undefined) item.coupon = result.coupon || null;
      if (result.ok && item.watchType && item.watchType !== "price") {
        const ev = dwEvaluateWatch(item, {
          text: result.text, value: result.value,
          stock: result.availability || result.stock
        });
        item.pendingSnapshot = ev.pending;
        if (ev.pending) {
          // Hold prior snapshot/value/stock until the change confirms on
          // the next check; advancing now would swallow the alert.
        } else {
          if (ev.changed || !item.history.length) {
            const point = { t: Date.now(), text: ev.snapshot.slice(0, 500) };
            if (ev.value != null) point.value = ev.value;
            if (ev.availability) point.stock = ev.availability;
            item.history.push(point);
            item.history = dwCapHistory(item.history);
          }
          item.snapshot = ev.snapshot;
          item.value = ev.value;
          if (ev.availability) item.stock = ev.availability;
        }
        item.lastError = null;
        if (ev.alert)
          await dispatchAlert(item, ev.reason, prevSnapshot, ev.snapshot, settings);
      } else if (!result.ok) {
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
          if (changedPrice) await maybeAlert(item, prev && prev.price, result.price, settings, prevLow);
        }
      }
      if (prevStock === "out" && item.stock === "in" && (!item.watchType || item.watchType === "price" || item.watchType === "stock"))
        await maybeBackInStock(item, settings);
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
        fresh[id].snapshot = checked.snapshot;
        fresh[id].value = checked.value;
        fresh[id].pendingSnapshot = checked.pendingSnapshot;
        fresh[id].failStreak = checked.failStreak || 0;
        fresh[id].lastCheckMs = checked.lastCheckMs;
        fresh[id].lastMethod = checked.lastMethod;
        fresh[id].lastSuccessAt = checked.lastSuccessAt;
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
// Every alert lands in the dashboard feed; notification + optional SES
// email are delivery channels on top. Feed is written even if
// notifications are off, so nothing is silently lost.
async function deliverAlert(alert, settings) {
  if (settings.notifications) {
    chrome.notifications.create("dw-" + alert.itemId, {
      type: "basic", iconUrl: "icons/icon128.png",
      title: "Deal Wrider: " + alert.reason,
      message: alert.title.slice(0, 120)
    });
  }
  try {
    const ses = await dwLoadSes();
    if (dwSesConfigured(ses)) {
      await dwSendSesEmail(ses,
        `Deal Wrider: ${alert.reason}`,
        `${alert.title}\n${alert.reason}\n` +
        (alert.before ? `Before: ${alert.before}\n` : "") +
        (alert.after ? `Now: ${alert.after}\n` : "") +
        `\n${alert.url}\n\n— Deal Wrider (wrider.dev)`);
    }
  } catch (e) {
    await dwAddAlert(dwMakeAlert({ id: alert.itemId, title: alert.title, url: alert.url },
      "email failed: " + String(e && e.message || e).slice(0, 120), null, null));
  }
}
async function dispatchAlert(item, reason, before, after, settings) {
  const alert = dwMakeAlert(item, reason, before, after);
  await dwAddAlert(alert);
  if (dwShouldDeliverNow(settings)) await deliverAlert(alert, settings);
  else await dwQueueDigest(alert); // digest mode or quiet hours
  updateBadge();
}
// Flush queued alerts as one digest notification + one SES email.
async function flushDigestIfDue(settings, force) {
  const queue = await dwLoadDigestQueue();
  if (!queue.length) return false;
  const due = dwDigestDueAt(settings, queue[0].t);
  const quietOver = !dwInQuietHours(settings);
  const instantHeld = settings.alertMode === "instant" && quietOver;
  if (!force && !instantHeld && (due == null || Date.now() < due)) return false;
  await dwClearDigestQueue();
  const summary = dwDigestSummary(queue);
  if (settings.notifications) {
    chrome.notifications.create("dw-digest", {
      type: "basic", iconUrl: "icons/icon128.png",
      title: summary.title,
      message: queue.slice(0, 3).map(a => a.title.slice(0, 60)).join(" · ")
    });
  }
  try {
    const ses = await dwLoadSes();
    if (dwSesConfigured(ses)) await dwSendSesEmail(ses, summary.title, summary.body);
  } catch (e) {
    await dwAddAlert(dwMakeAlert({ id: "digest", title: "Alert digest", url: "https://wrider.dev" },
      "digest email failed: " + String(e && e.message || e).slice(0, 120), null, null));
  }
  updateBadge();
  return true;
}
async function maybeAlert(item, prevPrice, price, settings, prevLow) {
  const reasons = dwAlertReasons(item, prevPrice, price, settings, prevLow);
  if (!reasons.length) return;
  await dispatchAlert(item,
    `${dwMoney(price, item.currency)} — ${reasons.join(", ")}`,
    prevPrice != null ? dwMoney(prevPrice, item.currency) : null,
    dwMoney(price, item.currency), settings);
}
async function maybeBackInStock(item, settings) {
  const stats = dwStats(item);
  await dispatchAlert(item,
    `back in stock${stats ? " at " + dwMoney(stats.current, item.currency) : ""}`,
    "Out of stock", "In stock", settings);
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
  const unseen = (await dwLoadAlerts()).filter(a => !a.read).length;
  const total = hits + unseen;
  await chrome.action.setBadgeText({ text: total ? String(total) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#ff3131" });
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "dw-check-now") {
    checkAll(msg.id, true).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "dw-ses-test") {
    (async () => {
      try {
        const ses = await dwLoadSes();
        if (!dwSesConfigured(ses)) throw new Error("SES not configured/enabled");
        await dwSendSesEmail(ses, "Deal Wrider test email",
          "Your Deal Wrider email alerts are working.\n\n— Deal Wrider (wrider.dev)");
        sendResponse({ ok: true });
      } catch (e) { sendResponse({ ok: false, error: String(e && e.message || e) }); }
    })();
    return true;
  }
  if (msg.type === "dw-flush-digest") {
    dwLoadSettings().then(settings => flushDigestIfDue(settings, true))
      .then(flushed => sendResponse({ ok: true, flushed }));
    return true;
  }
  if (msg.type === "dw-badge") { updateBadge().then(() => sendResponse({ ok: true })); return true; }
  if (msg.type === "dw-alerts-read") {
    (async () => {
      const alerts = await dwLoadAlerts();
      alerts.forEach(a => { a.read = true; });
      await chrome.storage.local.set({ dwAlerts: alerts });
      updateBadge();
      sendResponse({ ok: true });
    })();
    return true;
  }
  return false;
});
if (typeof module !== "undefined" && module.exports)
  module.exports = { extractFromHtml };
