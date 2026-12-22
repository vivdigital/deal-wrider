// Deal Wrider background: scheduled price checks + alerts.
// Fetches tracked pages and re-extracts price from HTML (JSON-LD / meta /
// known patterns). No server; checks run while Chrome is open.
importScripts("shared.js");

const ALARM = "dw-check";

async function schedule() {
  const s = await dwLoadSettings();
  await chrome.alarms.clear(ALARM);
  chrome.alarms.create(ALARM, { periodInMinutes: Math.max(1, s.checkHours) * 60, delayInMinutes: 5 });
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.storage.onChanged.addListener((c, area) => { if (area === "sync" && c.dwSettings) schedule(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) checkAll(); });

function extractFromHtml(html) {
  // JSON-LD Product offers
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]);
      const nodes = Array.isArray(data) ? data : (data["@graph"] || [data]);
      for (const node of nodes) {
        if (!node || !/Product/i.test(node["@type"] || "")) continue;
        const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        const price = offers && (offers.price ?? offers.lowPrice);
        const v = dwParsePrice(price);
        if (v) return v;
      }
    } catch { /* next */ }
  }
  // Meta price tags
  const meta = html.match(/property=["'](?:product|og):price:amount["'][^>]*content=["']([\d.,]+)["']/i) ||
               html.match(/content=["']([\d.,]+)["'][^>]*property=["'](?:product|og):price:amount["']/i) ||
               html.match(/itemprop=["']price["'][^>]*content=["']([\d.,]+)["']/i);
  if (meta) return dwParsePrice(meta[1]);
  // Amazon-style offscreen price
  const amz = html.match(/class=["'][^"']*a-offscreen[^"']*["'][^>]*>\s*\$([\d,]+\.\d{2})/i);
  if (amz) return dwParsePrice(amz[1]);
  return null;
}

async function checkItem(item) {
  try {
    const res = await fetch(item.url, { credentials: "include", redirect: "follow" });
    if (!res.ok) return { ok: false, reason: "HTTP " + res.status };
    const html = await res.text();
    if (/captcha|robot check|enter the characters/i.test(html.slice(0, 4000)))
      return { ok: false, reason: "bot check" };
    const price = extractFromHtml(html);
    if (!price) return { ok: false, reason: "price not found" };
    return { ok: true, price };
  } catch (e) {
    return { ok: false, reason: String(e && e.message || e) };
  }
}

async function checkAll(onlyId) {
  const items = await dwLoadItems();
  const settings = await dwLoadSettings();
  let changed = false;
  for (const item of Object.values(items)) {
    if (onlyId && item.id !== onlyId) continue;
    // Small jitter between requests; be polite.
    await new Promise(r => setTimeout(r, 800 + Math.random() * 1500));
    const result = await checkItem(item);
    item.lastChecked = Date.now();
    if (!result.ok) { item.lastError = result.reason; changed = true; continue; }
    item.lastError = null;
    const prev = item.history[item.history.length - 1];
    if (!prev || prev.price !== result.price) {
      item.history.push({ t: Date.now(), price: result.price });
      changed = true;
      maybeAlert(item, prev && prev.price, result.price, settings);
    }
  }
  if (changed) await dwSaveItems(items);
  updateBadge(items);
  return items;
}

function maybeAlert(item, prevPrice, price, settings) {
  if (!settings.notifications) return;
  const reasons = [];
  if (item.targetPrice && price <= item.targetPrice)
    reasons.push(`hit your target of ${dwMoney(item.targetPrice)}`);
  if (prevPrice && price < prevPrice) {
    const drop = Math.round(100 * (prevPrice - price) / prevPrice);
    if (drop >= settings.dropPercent) reasons.push(`dropped ${drop}% from ${dwMoney(prevPrice)}`);
  }
  const low = Math.min(...item.history.map(h => h.price));
  if (price <= low && item.history.length > 2) reasons.push("new tracked low");
  if (!reasons.length) return;
  chrome.notifications.create("dw-" + item.id, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: `Deal Wrider: ${dwMoney(price)}`,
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
    i.targetPrice && i.history.length && i.history[i.history.length - 1].price <= i.targetPrice).length;
  await chrome.action.setBadgeText({ text: hits ? String(hits) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#ff3131" });
}
chrome.runtime.onStartup.addListener(() => updateBadge());

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "dw-check-now") {
    checkAll(msg.id).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
