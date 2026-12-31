// Deal Wrider background: scheduled price checks + alerts.
// Fast path fetches HTML; fallback opens inactive muted tab (picked selector
// first). Hourly alarm tick; per-item frequency decides who is due.
// No server; optional alerts via ntfy, Discord, Slack, Pushover, or user's own AWS SES. Checks run while Chrome is open.
importScripts("shared.js", "alerts.js");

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
// Keep chrome.storage.local readable only by trusted extension pages and the
// service worker, so content scripts on websites cannot read saved AWS SES
// credentials. Content scripts save picks through background messages.
function restrictLocalStorage() {
  if (chrome.storage?.local?.setAccessLevel) {
    try {
      Promise.resolve(chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })).catch(() => {});
    } catch { /* older Chrome */ }
  }
}
restrictLocalStorage();
chrome.runtime.onInstalled.addListener(() => { restrictLocalStorage(); schedule(); updateBadge(); cleanupCheckTabs(); });
chrome.runtime.onStartup.addListener(() => { restrictLocalStorage(); schedule(); updateBadge(); cleanupCheckTabs(); });
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== ALARM) return;
  await flushDigestIfDue(await dwLoadSettings());
  checkAll();
});
cleanupCheckTabs();

function extractFromHtml(html, host) {
  return dwExtractFromHtml(html, host);
}
const DW_FETCH_TIMEOUT_MS = 20000;
async function checkViaFetch(item) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), DW_FETCH_TIMEOUT_MS) : null;
  let res, html;
  try {
    res = await fetch(item.url, { credentials: "include", redirect: "follow", signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) return { ok: false, reason: "HTTP " + res.status };
    html = await res.text();
  } catch (e) {
    const aborted = e && (e.name === "AbortError" || /abort/i.test(String(e.message || e)));
    return { ok: false, reason: aborted ? "page timed out" : String(e && e.message || e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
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
          stock: details.stock, coupon: details.coupon, promo: details.promo, variantStock: details.variantStock, category: details.category };
      if (price) return { ok: true, method: "html", price,
        stock: details.stock, coupon: details.coupon, promo: details.promo, variantStock: details.variantStock, category: details.category };
    }
    // Picked element missing from the static HTML (JS-rendered, complex
    // selector, or no price inside it). Never substitute the whole page's
    // price: report a miss so checkItem opens the live tab instead.
    return { ok: false, method: "html", reason: "watched element not in static HTML",
      stock: details.stock, coupon: details.coupon, promo: details.promo, variantStock: details.variantStock, category: details.category };
  }
  if (item.watchType && item.watchType !== "price") {
    // Element watch without a selector: a page-wide price is not the
    // watched element, so never report it as a successful read.
    return { ok: false, method: "html", reason: "watched element not in static HTML",
      stock: details.stock, coupon: details.coupon, promo: details.promo, variantStock: details.variantStock, category: details.category };
  }
  if (!details.price) return { ok: false, method: "html", reason: "price not found", stock: details.stock, coupon: details.coupon, promo: details.promo, variantStock: details.variantStock, category: details.category };
  return { ok: true, method: "html", price: details.price, stock: details.stock, coupon: details.coupon, promo: details.promo, variantStock: details.variantStock, category: details.category };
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
      // A watch with a picked element reads only that element. Falling back
      // to the page-wide price would record another item's price (or the
      // subtotal) on same-page multi-watches such as a cart.
      ? [{ type: "dw-extract-selector", selector: item.selector }]
      : [{ type: "dw-extract" }];
    for (const msg of messages) {
      try {
        const found = await chrome.tabs.sendMessage(tab.id, msg);
        const hostOk = found && (!found.host ||
          found.host.replace(/^www\./, "") === item.host.replace(/^www\./, ""));
        if (hostOk && item.watchType && item.watchType !== "price" && found.text)
          return { ok: true, method: "tab", price: found.price || null, text: found.text,
            value: found.value, availability: found.availability || null,
            stock: found.stock || null, coupon: found.coupon || null, promo: found.promo || null, variantStock: found.variantStock || null, category: found.category || null };
        if (hostOk && found.price > 0)
          return { ok: true, method: "tab", price: found.price, stock: found.stock || null, coupon: found.coupon || null, promo: found.promo || null, variantStock: found.variantStock || null, category: found.category || null };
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
let checkQueue = [];
function checkAll(onlyId, manual) {
  if (checking) {
    return new Promise((resolve, reject) => {
      checkQueue.push({ onlyId, manual, resolve, reject });
    });
  }
  checking = (async () => {
    const items = await dwLoadItems();
    const settings = await dwLoadSettings();
    const touched = {};
    for (const item of Object.values(items)) {
      if (onlyId && item.id !== onlyId) continue;
      if (!onlyId && item.paused) continue; // per-watch pause always respected
      if (!onlyId && !manual && !dwIsDue(item, settings)) continue;
      await new Promise(r => setTimeout(r, 800 + Math.random() * 1500));
      const priceWatch = !item.watchType || item.watchType === "price";
      const firstImportedCheck = !!item.importedFrom && !item.lastSuccessAt;
      const prevStock = item.stock || null;
      const prevVariantStock = item.variantStock || null;
      const prevPromo = item.promo || null;
      const prevSnapshot = item.snapshot || null;
      const startedAt = Date.now();
      const result = await checkItem(item);
      item.lastChecked = Date.now();
      item.lastCheckMs = item.lastChecked - startedAt;
      item.lastMethod = result.method || null;
      if (result.ok) { item.failStreak = 0; item.lastSuccessAt = item.lastChecked; }
      else item.failStreak = (item.failStreak || 0) + 1;
      // Page-level stock describes the product, not a picked availability
      // element. Applying it before comparison made a "Sold Out" element
      // look already in stock when the page also said "Add to Bag".
      if (result.stock && priceWatch) item.stock = result.stock;
      if (result.coupon !== undefined) item.coupon = result.coupon || null;
      if (result.promo !== undefined) item.promo = dwSanitizePromo(result.promo);
      if (result.variantStock) item.variantStock = result.variantStock;
      if (result.category) item.category = result.category;
      if (result.ok && item.watchType && item.watchType !== "price") {
        const ev = dwEvaluateWatch(item, {
          text: result.text, value: result.value,
          stock: result.availability || (priceWatch ? result.stock : null)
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
        let prev = item.history[item.history.length - 1];
        if (prev && !(isFinite(prev.price) && prev.price > 0)) {
          // A re-pick used to store a point with no price. Compare against
          // the last point that actually has a price.
          prev = [...item.history].reverse().find(h => isFinite(h.price) && h.price > 0) || null;
        }
        const priced = item.history.filter(h => isFinite(h.price) && h.price > 0);
        const prevLow = priced.length ? Math.min(...priced.map(h => h.price)) : null;
        const changedPrice = !prev || prev.price !== result.price;
        const stale = prev && Date.now() - prev.t > 20 * 3600 * 1000;
        const effNow = dwEffectivePrice(result.price, item.promo || item.coupon);
        const prevEffKnown = prev
          ? (prev.effectivePrice != null ? prev.effectivePrice
            : dwEffectivePrice(prev.price, prevPromo || prev.coupon))
          : null;
        const effChanged = !!prev && effNow != null && prevEffKnown != null &&
          Math.abs(effNow - prevEffKnown) > 0.004;
        if (changedPrice || stale || effChanged || firstImportedCheck) {
          const point = { t: Date.now(), price: result.price };
          if (result.stock) point.stock = result.stock;
          if (result.coupon) point.coupon = result.coupon;
          if (item.promo) point.promo = item.promo;
          if (effNow != null && effNow < result.price) point.effectivePrice = effNow;
          if (item.variantStock) point.variantStock = item.variantStock;
          item.history.push(point);
          item.history = dwCapHistory(item.history);
          if (changedPrice || effChanged || firstImportedCheck)
            await maybeAlert(item, prev && prev.price, result.price, settings, prevLow,
              { promo: item.promo, effectivePrice: effNow,
                prevEffectivePrice: prev ? dwEffectivePrice(prev.price, prevPromo || prev.coupon) : null,
                prevVariantStock, variantStock: item.variantStock,
                firstImportedCheck });
        }
      }
      if (prevVariantStock === "out" && item.variantStock === "in")
        await dispatchAlert(item,
          `your variant${item.variant ? " (" + item.variant + ")" : ""} is back in stock` +
          (dwStats(item) ? " at " + dwMoney(dwStats(item).current, item.currency) : ""),
          "Variant out of stock", "Variant in stock", settings);
      else if (prevStock === "out" && item.stock === "in" && (!item.watchType || item.watchType === "price" || item.watchType === "stock"))
        await maybeBackInStock(item, settings);
      touched[item.id] = item;
      await persistChecked({ [item.id]: item });
    }
    if (Object.keys(touched).length) {
      const fresh = await dwLoadItems();
      updateBadge(fresh);
      return fresh;
    }
    updateBadge(items);
    return items;
  })().finally(() => {
    checking = null;
    const next = checkQueue.shift();
    if (next) {
      checkAll(next.onlyId, next.manual).then(next.resolve, next.reject);
    }
  });
  return checking;
}
async function persistChecked(touched) {
  const fresh = await dwLoadItems();
  for (const [id, checked] of Object.entries(touched)) {
    if (!fresh[id]) continue;
    fresh[id].history = dwCapHistory(checked.history);
    fresh[id].lastChecked = checked.lastChecked;
    fresh[id].lastError = checked.lastError;
    fresh[id].stock = checked.stock;
    fresh[id].coupon = checked.coupon;
    fresh[id].promo = checked.promo || null;
    fresh[id].variantStock = checked.variantStock || null;
    if (checked.category) fresh[id].category = checked.category;
    if (checked.currency) fresh[id].currency = checked.currency;
    fresh[id].snapshot = checked.snapshot;
    fresh[id].value = checked.value;
    fresh[id].pendingSnapshot = checked.pendingSnapshot;
    fresh[id].failStreak = checked.failStreak || 0;
    fresh[id].lastCheckMs = checked.lastCheckMs;
    fresh[id].lastMethod = checked.lastMethod;
    fresh[id].lastSuccessAt = checked.lastSuccessAt;
  }
  await dwSaveItems(fresh);
}
// Every alert lands in the dashboard feed; notification + optional extra
// channels (ntfy, Discord, Slack, Pushover, SES email) are delivery on top.
// Feed is written even if notifications are off, so nothing is silently lost.
// Each extra channel fails independently and never blocks the others.
async function recordChannelFailure(alert, label) {
  await dwAddAlert(dwMakeAlert({ id: alert.itemId, title: alert.title, url: alert.url },
    label, null, null));
}
async function deliverExtraChannels(msg, sesSubject, sesBody, failTarget, failPrefix) {
  try {
    const results = await dwDispatchChannels(await dwLoadAlertChannels(), msg);
    for (const r of results) {
      if (r.ok) continue;
      try {
        await recordChannelFailure(failTarget,
          `${failPrefix}${DW_ALERT_CHANNEL_NAMES[r.channel]} failed: ${r.error}`.slice(0, 200));
      } catch { /* feed write failed; keep going */ }
    }
  } catch (e) {
    console.warn("Deal Wrider alert channels:", e);
  }
  try {
    const ses = await dwLoadSes();
    if (dwSesConfigured(ses)) await dwSendSesEmail(ses, sesSubject, sesBody);
  } catch (e) {
    try {
      await recordChannelFailure(failTarget,
        `${failPrefix}email failed: ` + String(e && e.message || e).slice(0, 120));
    } catch { /* ignore */ }
  }
}
async function deliverAlert(alert, settings) {
  if (settings.notifications) {
    chrome.notifications.create("dw-" + alert.itemId, {
      type: "basic", iconUrl: "icons/icon128.png",
      title: "Deal Wrider: " + alert.reason,
      message: alert.title.slice(0, 120)
    });
  }
  await deliverExtraChannels(dwChannelMessageFromAlert(alert),
    `Deal Wrider: ${alert.reason}`,
    `${alert.title}\n${alert.reason}\n` +
    (alert.before ? `Before: ${alert.before}\n` : "") +
    (alert.after ? `Now: ${alert.after}\n` : "") +
    `\n${alert.url}\n\n— Deal Wrider (wrider.dev)`,
    alert, "");
}
async function dispatchAlert(item, reason, before, after, settings) {
  const alert = dwMakeAlert(item, reason, before, after);
  await dwAddAlert(alert);
  if (dwShouldDeliverNow(settings)) await deliverAlert(alert, settings);
  else await dwQueueDigest(alert); // digest mode or quiet hours
  updateBadge();
}
// Flush queued alerts as one digest notification + one message per extra channel.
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
  await deliverExtraChannels(dwChannelMessageFromDigest(queue, summary), summary.title, summary.body,
    { id: "digest", title: "Alert digest", url: "https://wrider.dev" }, "digest ");
  updateBadge();
  return true;
}
async function maybeAlert(item, prevPrice, price, settings, prevLow, opts) {
  const reasons = dwAlertReasons(item, prevPrice, price, settings, prevLow, opts);
  const o = opts || {};
  if (o.firstImportedCheck && item.targetPrice && price != null && price <= item.targetPrice &&
      !reasons.some(r => /hit your target/.test(r))) {
    reasons.unshift(`hit your target of ${dwMoney(item.targetPrice, item.currency)}`);
  }
  if (!reasons.length) return;
  await dispatchAlert(item,
    `${dwMoney(price, item.currency)} — ${reasons.join(", ")}`,
    prevPrice != null ? dwMoney(prevPrice, item.currency) : null,
    dwMoney(price, item.currency), settings);
}
async function maybeBackInStock(item, settings) {
  const stats = dwStats(item);
  await dispatchAlert(item,
    `back in stock — it was out of stock at the last check${stats ? ", now " + dwMoney(stats.current, item.currency) : ""}`,
    "Out of stock", "In stock", settings);
}
chrome.notifications.onClicked.addListener(async id => {
  if (!id.startsWith("dw-")) return;
  const items = await dwLoadItems();
  const item = items[id.slice(3)];
  if (!item) return;
  // Alert notification click: tagged only if the affiliate hook is active and
  // the watched item has a real price benefit. Otherwise the stored URL.
  let url = item.url;
  if (DW_AFFILIATE_ENABLED) url = (await dwResolveOpenUrl(item.url, "alert", item)).url;
  chrome.tabs.create({ url });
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
// Picks made by the content script. chrome.storage.local is restricted to
// trusted contexts, so the content script sends the pick here to be saved.
let pickWrites = Promise.resolve();
function queuePickWrite(fn) {
  const run = pickWrites.then(fn, fn);
  pickWrites = run.catch(() => {});
  return run;
}
function validPickUrl(url) {
  return typeof url === "string" && /^https?:\/\//.test(url) && url.length <= 4000;
}
function cleanObs(obs) {
  const o = obs && typeof obs === "object" ? obs : {};
  return {
    text: typeof o.text === "string" ? o.text.slice(0, 5000) : "",
    value: isFinite(o.value) && o.value !== null ? Number(o.value) : null,
    price: isFinite(o.price) && o.price > 0 ? Number(o.price) : null,
    availability: o.availability === "in" || o.availability === "out" ? o.availability : null,
    tag: typeof o.tag === "string" ? o.tag.slice(0, 32) : null
  };
}
async function savePickedPrice(pick) {
  const p = pick && typeof pick === "object" ? pick : {};
  if (!validPickUrl(p.url)) return { ok: false, error: "bad url" };
  const price = Number(p.price);
  if (!isFinite(price) || price <= 0) return { ok: false, error: "bad price" };
  const selector0 = typeof p.selector === "string" ? p.selector.slice(0, 500) : null;
  const canonicalUrl = validPickUrl(p.canonicalUrl) ? p.canonicalUrl : null;
  const contextTitle = typeof p.contextTitle === "string" && p.contextTitle.trim()
    ? p.contextTitle.trim().slice(0, 300) : null;
  const id = dwWatchId(p.url, selector0, "price", contextTitle);
  const items = await dwLoadItems();
  const pickedCurrency = typeof p.currency === "string" && /^[A-Za-z]{3}$/.test(p.currency)
    ? p.currency.toUpperCase() : null;
  const currency = pickedCurrency || (items[id] && items[id].currency) || "USD";
  const stock = p.stock === "in" || p.stock === "out" ? p.stock : null;
  const coupon = dwSanitizeCoupon(p.coupon);
  const promo = dwSanitizePromo(p.promo);
  const variantStock = p.variantStock === "in" || p.variantStock === "out" ? p.variantStock : null;
  const selector = typeof p.selector === "string" ? p.selector.slice(0, 500) : null;
  const point = { t: Date.now(), price };
  if (stock) point.stock = stock;
  if (coupon) point.coupon = coupon;
  const existing = !!items[id];
  if (existing) {
    if (canonicalUrl) items[id].canonicalUrl = canonicalUrl;
    items[id].selector = selector;
    items[id].lastChecked = Date.now();
    items[id].stock = stock; items[id].coupon = coupon;
    items[id].promo = promo; items[id].variantStock = variantStock;
    if (p.category) items[id].category = String(p.category).slice(0, 60);
    const hist = items[id].history || (items[id].history = []);
    if (!hist.length || hist[hist.length - 1].price !== price) hist.push(point);
    items[id].history = dwCapHistory(hist);
  } else {
    let host = "";
    try { host = new URL(p.url).hostname; } catch { /* validated above */ }
    items[id] = {
      id, url: p.url, host, contextTitle, canonicalUrl,
      title: contextTitle || (typeof p.title === "string" && p.title ? p.title.slice(0, 300) : p.url),
      image: null, currency: pickedCurrency || "USD", selector,
      targetPrice: Math.floor(price * 0.9 * 100) / 100,
      addedAt: Date.now(), lastChecked: Date.now(), lastError: null,
      stock, coupon, promo, variantStock,
      category: typeof p.category === "string" ? p.category.slice(0, 60) : dwInferCategory(contextTitle || p.title || "", host),
      checkFreq: "normal", unitCount: null, unitLabel: null, group: null,
      paused: false, ignorePatterns: [], tolerancePercent: null,
      minChangePercent: null, failStreak: 0, lastCheckMs: null,
      lastMethod: null, lastSuccessAt: Date.now(), templateId: null,
      history: [point]
    };
  }
  await dwSaveItems(items);
  return { ok: true, existing, currency };
}
async function saveRepickedWatch(pick) {
  const p = pick && typeof pick === "object" ? pick : {};
  const items = await dwLoadItems();
  const item = typeof p.repickId === "string" ? items[p.repickId] : null;
  if (!item) return { ok: false, error: "watch no longer exists" };
  const obs = cleanObs(p.obs);
  const now = Date.now();
  item.selector = typeof p.selector === "string" ? p.selector.slice(0, 500) : null;
  item.snapshot = obs.text; item.value = obs.value;
  item.elementTag = obs.tag;
  item.lastChecked = now; item.lastSuccessAt = now;
  item.lastError = null; item.failStreak = 0; item.pendingSnapshot = null;
  if (obs.availability) item.stock = obs.availability;
  const point = { t: now, text: obs.text.slice(0, 500) };
  if (obs.value != null) point.value = obs.value;
  const repickType = item.watchType || "price";
  if (repickType === "price" && obs.price) point.price = obs.price;
  item.history = dwCapHistory([...(item.history || []), point]);
  await dwSaveItems(items);
  return { ok: true, id: item.id };
}
async function savePickedWatch(pick) {
  const p = pick && typeof pick === "object" ? pick : {};
  if (!validPickUrl(p.url)) return { ok: false, error: "bad url" };
  const selector = typeof p.selector === "string" ? p.selector.slice(0, 500) : null;
  const canonicalUrl = validPickUrl(p.canonicalUrl) ? p.canonicalUrl : null;
  const watchType = DW_WATCH_TYPES.includes(p.watchType) ? p.watchType : "text";
  const preset = p.preset && typeof p.preset === "object" ? p.preset : null;
  const obs = cleanObs(p.obs);
  const contextTitle = typeof p.contextTitle === "string" && p.contextTitle.trim()
    ? p.contextTitle.trim().slice(0, 300) : null;
  const id = dwWatchId(p.url, selector, watchType, contextTitle);
  const items = await dwLoadItems();
  const now = Date.now();
  const point = { t: now, text: obs.text.slice(0, 500) };
  if (obs.value != null) point.value = obs.value;
  if (watchType === "price" && obs.price) point.price = obs.price;
  if (obs.availability) point.stock = obs.availability;
  const existing = !!items[id];
  if (existing) {
    if (canonicalUrl) items[id].canonicalUrl = canonicalUrl;
    items[id].snapshot = obs.text; items[id].value = obs.value;
    items[id].lastChecked = now; items[id].lastError = null;
    items[id].failStreak = 0; items[id].lastSuccessAt = now;
  } else {
    let host = "";
    try { host = new URL(p.url).hostname; } catch { /* validated above */ }
    const title = typeof p.title === "string" ? p.title : "";
    items[id] = {
      id, url: p.url, host,
      contextTitle, canonicalUrl,
      title: (contextTitle || (title + " — " + obs.text.slice(0, 60))).slice(0, 300),
      image: null, currency: (typeof p.currency === "string" && /^[A-Za-z]{3}$/.test(p.currency) ? p.currency.toUpperCase() : (dwDetectCurrency(obs.text) || "USD")), selector,
      targetPrice: watchType === "price" && obs.price
        ? Math.floor(obs.price * 0.9 * 100) / 100 : null,
      addedAt: now, lastChecked: now, lastError: null,
      stock: obs.availability, coupon: null,
      checkFreq: ["turbo", "hot", "normal", "sleepy"].includes(preset && preset.checkFreq) ? preset.checkFreq : "normal",
      unitCount: null, unitLabel: null, group: null,
      watchType,
      condition: dwSanitizeCondition(preset && preset.condition, watchType),
      snapshot: obs.text, value: obs.value,
      confirmChange: preset ? preset.confirmChange === true : watchType === "text",
      templateId: preset && typeof preset.id === "string" ? preset.id.slice(0, 80) : null,
      paused: false, ignorePatterns: [], tolerancePercent: null,
      minChangePercent: null, failStreak: 0, lastCheckMs: null,
      lastMethod: null, lastSuccessAt: now,
      pendingSnapshot: null, elementTag: obs.tag,
      history: [point]
    };
    if (preset && preset.id === "sneaker-drop") {
      const setup = dwSneakerDropSetup({ text: obs.text, availability: obs.availability,
        variantStock: p.variantStock });
      const drop = items[id];
      drop.watchType = setup.watchType;
      drop.condition = setup.condition;
      drop.dropMode = setup.mode;
      drop.checkFreq = "turbo";
      if (!drop.group) drop.group = DW_SNEAKER_DROP_GROUP;
      if (setup.mode === "product" && (p.variantStock === "in" || p.variantStock === "out"))
        drop.variantStock = p.variantStock;
      if (setup.mode === "listing" && typeof p.shoeName === "string" && p.shoeName.trim())
        drop.condition = { kind: "contains", text: p.shoeName.trim().slice(0, 200) };
    }
  }
  await dwSaveItems(items);
  return { ok: true, id, existing, conditionText: existing ? null : dwConditionText(items[id]) };
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "dw-picked-price" || msg.type === "dw-picked-watch" || msg.type === "dw-repick-watch") {
    // Only this extension's own content scripts / pages may save picks.
    if (!sender || sender.id !== chrome.runtime.id) { sendResponse({ ok: false, error: "forbidden" }); return false; }
    const fn = msg.type === "dw-picked-price" ? savePickedPrice
      : msg.type === "dw-picked-watch" ? savePickedWatch : saveRepickedWatch;
    queuePickWrite(() => fn(msg.pick))
      .then(sendResponse, e => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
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
  if (msg.type === "dw-channel-test") {
    (async () => {
      try {
        // Only this extension's own pages may trigger test sends.
        if (!sender || sender.id !== chrome.runtime.id) throw new Error("forbidden");
        const id = msg.channel;
        if (!DW_ALERT_CHANNEL_IDS.includes(id)) throw new Error("unknown channel");
        const cfg = (await dwLoadAlertChannels())[id];
        const problem = dwChannelProblem(id, cfg);
        if (problem) throw new Error(problem);
        await dwSendChannel(id, cfg, dwChannelTestMessage());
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
  module.exports = { extractFromHtml, checkViaFetch, checkItem, deliverAlert, flushDigestIfDue };
