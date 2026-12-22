// Deal Wrider shared: storage + price parsing helpers.
// History lives in chrome.storage.local (sync caps items at 8KB).
const DW_SETTINGS_DEFAULT = { checkHours: 6, dropPercent: 10, notifications: true };

async function dwLoadItems() {
  const { dwItems } = await chrome.storage.local.get("dwItems");
  return dwItems || {}; // id -> item
}
async function dwSaveItems(items) {
  await chrome.storage.local.set({ dwItems: items });
}
async function dwLoadSettings() {
  const { dwSettings } = await chrome.storage.sync.get("dwSettings");
  return { ...DW_SETTINGS_DEFAULT, ...(dwSettings || {}) };
}
async function dwSaveSettings(s) {
  await chrome.storage.sync.set({ dwSettings: s });
}
function dwIdFor(url) {
  // Stable id from URL without tracking params.
  try {
    const u = new URL(url);
    for (const p of [...u.searchParams.keys()])
      if (/^(utm_|ref|tag|ascsubtag|qid|sr|keywords|pd_rd_|pf_rd_|_encoding|linkCode|creative|creativeASIN)/.test(p))
        u.searchParams.delete(p);
    return u.origin + u.pathname + (u.search ? u.search : "");
  } catch { return url; }
}
function dwParsePrice(text) {
  if (text == null) return null;
  if (typeof text === "number") return isFinite(text) && text > 0 ? text : null;
  let s = String(text).trim();
  const euro = s.match(/(\d{1,3}(?:\.\d{3})+),(\d{2})\b/);
  if (euro) s = euro[1].replace(/\./g, "") + "." + euro[2];
  else {
    // Last $-amount wins: "was $49.99, now $29.99" means 29.99.
    const dollars = [...s.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g)];
    s = (dollars.length ? dollars[dollars.length - 1][1] : s).replace(/,/g, "");
  }
  const m = s.match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return isFinite(v) && v > 0 ? v : null;
}
function dwMoney(v) {
  return v == null ? "—" : "$" + Number(v).toFixed(2);
}
function dwStats(item) {
  const prices = (item.history || []).map(h => h.price);
  if (!prices.length) return null;
  const current = prices[prices.length - 1];
  const low = Math.min(...prices), high = Math.max(...prices);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  const cheaperThan = Math.round(100 * prices.filter(p => p > current).length / prices.length);
  return { current, low, high, avg, cheaperThan, points: prices.length };
}
// Pure alert logic, unit-tested. prevLow is the low BEFORE the new price.
// Target alerts fire only on crossing, so staying below target does not
// re-notify on every later change.
function dwAlertReasons(item, prevPrice, price, settings, prevLow) {
  const reasons = [];
  if (item.targetPrice && price <= item.targetPrice &&
      (prevPrice == null || prevPrice > item.targetPrice))
    reasons.push(`hit your target of ${dwMoney(item.targetPrice)}`);
  if (prevPrice && price < prevPrice) {
    const drop = Math.round(100 * (prevPrice - price) / prevPrice);
    if (drop >= settings.dropPercent) reasons.push(`dropped ${drop}% from ${dwMoney(prevPrice)}`);
  }
  if (prevLow != null && price < prevLow && (item.history || []).length > 2)
    reasons.push("new tracked low");
  return reasons;
}
// Validate imported items so a bad file cannot break rendering.
function dwSanitizeItems(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const it of Object.values(raw)) {
    if (!it || typeof it !== "object") continue;
    const url = typeof it.url === "string" ? it.url : null;
    if (!url || !/^https?:\/\//.test(url)) continue;
    const history = Array.isArray(it.history)
      ? it.history.filter(h => h && isFinite(h.t) && isFinite(h.price) && h.price > 0)
          .map(h => ({ t: Number(h.t), price: Number(h.price) }))
      : [];
    if (!history.length) continue;
    let host = typeof it.host === "string" && it.host ? it.host : "";
    if (!host) { try { host = new URL(url).hostname; } catch { continue; } }
    const id = dwIdFor(url);
    out[id] = {
      id, url, host,
      title: typeof it.title === "string" && it.title ? it.title.slice(0, 300) : url,
      image: typeof it.image === "string" ? it.image : null,
      currency: typeof it.currency === "string" ? it.currency : "USD",
      selector: typeof it.selector === "string" ? it.selector : null,
      targetPrice: isFinite(it.targetPrice) && it.targetPrice > 0 ? Number(it.targetPrice) : null,
      addedAt: isFinite(it.addedAt) ? Number(it.addedAt) : history[0].t,
      lastChecked: isFinite(it.lastChecked) ? Number(it.lastChecked) : history[history.length - 1].t,
      lastError: typeof it.lastError === "string" ? it.lastError : null,
      history
    };
  }
  return out;
}
if (typeof module !== "undefined" && module.exports)
  module.exports = { dwIdFor, dwParsePrice, dwMoney, dwStats, dwAlertReasons, dwSanitizeItems };
