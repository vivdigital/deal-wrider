// Deal Wrider shared: storage + price parsing helpers.
// History lives in chrome.storage.local (sync caps items at 8KB).
const DW_SETTINGS_DEFAULT = { checkHours: 6, dropPercent: 10, notifications: true };
const DW_HISTORY_MAX = 400;

async function dwLoadItems() {
  const { dwItems } = await chrome.storage.local.get("dwItems");
  return dwItems || {}; // id -> item
}
async function dwSaveItems(items) {
  const capped = {};
  for (const [id, item] of Object.entries(items || {})) {
    capped[id] = item && typeof item === "object"
      ? { ...item, history: dwCapHistory(item.history) }
      : item;
  }
  await chrome.storage.local.set({ dwItems: capped });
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
function dwCapHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.length > DW_HISTORY_MAX ? history.slice(-DW_HISTORY_MAX) : history.slice();
}
function dwSafeImageUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
}
function dwNormalizeNumber(raw) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/[^\d.,]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma !== -1) {
    const frac = s.slice(lastComma + 1);
    // 1–2 digits after the last comma: decimal comma ("29,99").
    // 3 digits: thousands separator ("1,234").
    if (/^\d{1,2}$/.test(frac)) s = s.slice(0, lastComma).replace(/,/g, "") + "." + frac;
    else s = s.replace(/,/g, "");
  } else if (lastDot !== -1) {
    const dots = s.match(/\./g) || [];
    const frac = s.slice(lastDot + 1);
    if (dots.length > 1 && /^\d{3}$/.test(frac)) s = s.replace(/\./g, "");
  }
  const v = parseFloat(s);
  return isFinite(v) && v > 0 ? v : null;
}
function dwParsePrice(text) {
  if (text == null) return null;
  if (typeof text === "number") return isFinite(text) && text > 0 ? text : null;
  const s = String(text).trim();
  if (!s) return null;
  // Last $-amount wins: "was $49.99, now $29.99" means 29.99.
  const dollars = [...s.matchAll(/\$\s*([\d.,]+)/g)];
  if (dollars.length) return dwNormalizeNumber(dollars[dollars.length - 1][1]);
  const euros = [...s.matchAll(/(?:€\s*([\d.,]+)|([\d.,]+)\s*€)/g)];
  if (euros.length) {
    const last = euros[euros.length - 1];
    return dwNormalizeNumber(last[1] || last[2]);
  }
  const tokens = [...s.matchAll(/\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+[.,]\d{1,2}|\d+/g)];
  if (!tokens.length) return null;
  return dwNormalizeNumber(tokens[tokens.length - 1][0]);
}
function dwMoney(v, currency) {
  if (v == null || !isFinite(Number(v))) return "—";
  const amount = Number(v);
  const cur = typeof currency === "string" && /^[A-Za-z]{3}$/.test(currency)
    ? currency.toUpperCase() : "USD";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(amount);
  } catch {
    return amount.toFixed(2) + " " + cur;
  }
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
  const currency = item && item.currency;
  if (item.targetPrice && price <= item.targetPrice &&
      (prevPrice == null || prevPrice > item.targetPrice))
    reasons.push(`hit your target of ${dwMoney(item.targetPrice, currency)}`);
  if (prevPrice && price < prevPrice) {
    const drop = Math.round(100 * (prevPrice - price) / prevPrice);
    if (drop >= settings.dropPercent) reasons.push(`dropped ${drop}% from ${dwMoney(prevPrice, currency)}`);
  }
  if (prevLow != null && price < prevLow && (item.history || []).length > 2)
    reasons.push("new tracked low");
  return reasons;
}
function dwSanitizeSettings(raw) {
  const s = { ...DW_SETTINGS_DEFAULT };
  if (!raw || typeof raw !== "object") return s;
  if (isFinite(raw.checkHours)) s.checkHours = Math.min(72, Math.max(1, Number(raw.checkHours)));
  if (isFinite(raw.dropPercent)) s.dropPercent = Math.min(90, Math.max(1, Number(raw.dropPercent)));
  if (typeof raw.notifications === "boolean") s.notifications = raw.notifications;
  return s;
}
// Validate imported items so a bad file cannot break rendering.
function dwSanitizeItems(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const it of Object.values(raw)) {
    if (!it || typeof it !== "object") continue;
    const url = typeof it.url === "string" ? it.url : null;
    if (!url || !/^https?:\/\//.test(url)) continue;
    const history = dwCapHistory(Array.isArray(it.history)
      ? it.history.filter(h => h && isFinite(h.t) && isFinite(h.price) && h.price > 0)
          .map(h => ({ t: Number(h.t), price: Number(h.price) }))
      : []);
    if (!history.length) continue;
    let host = typeof it.host === "string" && it.host.trim() ? it.host.trim().slice(0, 253) : "";
    if (!host) { try { host = new URL(url).hostname; } catch { continue; } }
    const id = dwIdFor(url);
    out[id] = {
      id, url, host,
      title: typeof it.title === "string" && it.title ? it.title.slice(0, 300) : url,
      image: dwSafeImageUrl(it.image),
      currency: typeof it.currency === "string" && /^[A-Za-z]{3}$/.test(it.currency)
        ? it.currency.toUpperCase() : "USD",
      selector: typeof it.selector === "string" ? it.selector.slice(0, 500) : null,
      targetPrice: isFinite(it.targetPrice) && it.targetPrice > 0 ? Number(it.targetPrice) : null,
      addedAt: isFinite(it.addedAt) ? Number(it.addedAt) : history[0].t,
      lastChecked: isFinite(it.lastChecked) ? Number(it.lastChecked) : history[history.length - 1].t,
      lastError: typeof it.lastError === "string" ? it.lastError : null,
      history
    };
  }
  return out;
}

function dwJsonLdPrice(html) {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]);
      const nodes = Array.isArray(data) ? data : (data["@graph"] || [data]);
      for (const node of nodes) {
        if (!node || !/Product/i.test(node["@type"] || "")) continue;
        const offerList = Array.isArray(node.offers) ? node.offers : [node.offers];
        const offer = offerList.find(o => o &&
          !/OutOfStock/i.test(o.availability || "") &&
          !/UsedCondition/i.test(o.itemCondition || "") &&
          (o.price ?? o.lowPrice) != null);
        const v = offer && dwParsePrice(offer.price ?? offer.lowPrice);
        if (v) return v;
      }
    } catch { /* next */ }
  }
  return null;
}
function dwMetaPrice(html) {
  const meta = html.match(/property=["'](?:product|og):price:amount["'][^>]*content=["']([\d.,]+)["']/i) ||
               html.match(/content=["']([\d.,]+)["'][^>]*property=["'](?:product|og):price:amount["']/i) ||
               html.match(/itemprop=["']price["'][^>]*content=["']([\d.,]+)["']/i) ||
               html.match(/content=["']([\d.,]+)["'][^>]*itemprop=["']price["']/i);
  return meta ? dwParsePrice(meta[1]) : null;
}
// Amazon HTML: only read the buybox / core price containers, matching
// content.js adapters. Never take the first .a-offscreen on the page —
// that is often a struck list price or a sponsored recommendation.
function dwAmazonHtmlPrice(html) {
  const containers = [
    /id=["']corePriceDisplay_desktop_feature_div["'][\s\S]{0,5000}/i,
    /id=["']corePrice_feature_div["'][\s\S]{0,5000}/i,
    /id=["']corePrice_desktop["'][\s\S]{0,4000}/i,
    /id=["']apex_desktop["'][\s\S]{0,5000}/i,
    /id=["']priceblock_ourprice["'][^>]*>[\s\S]{0,200}/i,
    /id=["']priceblock_dealprice["'][^>]*>[\s\S]{0,200}/i
  ];
  for (const re of containers) {
    const block = html.match(re);
    if (!block) continue;
    const chunk = block[0];
    const off = chunk.match(/class=["'][^"']*\ba-offscreen\b[^"']*["'][^>]*>\s*([^<]+)/i);
    const raw = off ? off[1] : chunk.replace(/<[^>]+>/g, " ");
    const v = dwParsePrice(raw);
    if (v) return v;
  }
  return null;
}
function dwExtractFromHtml(html) {
  if (!html || typeof html !== "string") return null;
  return dwJsonLdPrice(html) || dwMetaPrice(html) || dwAmazonHtmlPrice(html);
}

if (typeof module !== "undefined" && module.exports)
  module.exports = {
    DW_HISTORY_MAX, DW_SETTINGS_DEFAULT,
    dwIdFor, dwParsePrice, dwMoney, dwStats, dwAlertReasons, dwSanitizeItems,
    dwSanitizeSettings, dwCapHistory, dwSafeImageUrl, dwExtractFromHtml,
    dwAmazonHtmlPrice, dwJsonLdPrice, dwMetaPrice
  };
