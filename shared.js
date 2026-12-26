// Deal Wrider shared: storage + price parsing helpers.
// History lives in chrome.storage.local (sync caps items at 8KB).
const DW_SETTINGS_DEFAULT = { checkHours: 6, dropPercent: 10, notifications: true };
const DW_HISTORY_MAX = 400;
const DW_CHECK_FREQS = { turbo: 0.25, hot: 1, normal: null, sleepy: 24 }; // normal = global setting
const DW_WATCH_TYPES = ["price","stock","text","number","availability"];
const DW_CONDITIONS = ["below","above","change","contains","not-contains","available"];
const DW_ALERTS_MAX = 100;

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
  const prices = (item.history || []).map(h => h.price).filter(p => isFinite(p) && p > 0);
  if (!prices.length) return null;
  const current = prices[prices.length - 1];
  const low = Math.min(...prices), high = Math.max(...prices);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  const cheaperThan = Math.round(100 * prices.filter(p => p > current).length / prices.length);
  return { current, low, high, avg, cheaperThan, points: prices.length };
}
// Deal score: % of tracked price checks that were more expensive than now.
function dwDealScore(item) {
  const stats = dwStats(item || {});
  return stats && stats.points > 1 ? stats.cheaperThan : null;
}
function dwDealScoreText(item) {
  const score = dwDealScore(item);
  return score == null ? null : `cheaper than ${score}% of days tracked`;
}
function dwUnitPrice(item) {
  const stats = dwStats(item || {});
  const count = item && Number(item.unitCount);
  if (!stats || !isFinite(count) || count <= 0) return null;
  return stats.current / count;
}
function dwUnitPriceText(item) {
  const unit = dwUnitPrice(item);
  if (unit == null) return null;
  const label = typeof item.unitLabel === "string" && item.unitLabel.trim()
    ? item.unitLabel.trim().slice(0, 24) : "unit";
  return `${dwMoney(unit, item.currency)}/${label}`;
}
// Per-item check frequency: hot 1h, sleepy 24h, normal = global setting.
function dwCheckIntervalHours(item, settings) {
  const freq = item && item.checkFreq;
  if (freq === "turbo") return DW_CHECK_FREQS.turbo;
  if (freq === "hot") return DW_CHECK_FREQS.hot;
  if (freq === "sleepy") return DW_CHECK_FREQS.sleepy;
  const global = settings && isFinite(settings.checkHours) ? Number(settings.checkHours) : DW_SETTINGS_DEFAULT.checkHours;
  return Math.min(72, Math.max(1, global));
}
function dwIsDue(item, settings, now) {
  const at = isFinite(now) ? now : Date.now();
  const last = item && isFinite(item.lastChecked) ? Number(item.lastChecked) : 0;
  return at - last >= dwCheckIntervalHours(item, settings) * 3600 * 1000;
}
// Multi-store grouping: items sharing a non-empty group name.
function dwGroupItems(items) {
  const list = Array.isArray(items) ? items : Object.values(items || {});
  const byName = new Map();
  const ungrouped = [];
  for (const item of list) {
    const name = typeof item.group === "string" ? item.group.trim() : "";
    if (!name) { ungrouped.push(item); continue; }
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(item);
  }
  const groups = [...byName.entries()].map(([name, members]) => {
    let cheapestId = null, cheapest = Infinity;
    for (const m of members) {
      const s = dwStats(m);
      if (s && s.current < cheapest) { cheapest = s.current; cheapestId = m.id; }
    }
    return { name, items: members, cheapestId };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { groups, ungrouped };
}
function dwDropPercent(item) {
  const hist = (item && item.history) || [];
  if (hist.length < 2) return 0;
  const priced = hist.filter(h => isFinite(h.price) && h.price > 0);
  if (priced.length < 2) return 0;
  const first = priced[0].price, current = priced[priced.length - 1].price;
  return first > 0 ? Math.round(100 * (current - first) / first) : 0;
}
function dwSortItems(items, mode) {
  const list = [...(Array.isArray(items) ? items : Object.values(items || {}))];
  const by = {
    drop: (a, b) => dwDropPercent(a) - dwDropPercent(b),
    target: (a, b) => {
      const gap = it => {
        const s = dwStats(it);
        return s && it.targetPrice ? (s.current - it.targetPrice) / it.targetPrice : Infinity;
      };
      return gap(a) - gap(b);
    },
    recent: (a, b) => (b.lastChecked || 0) - (a.lastChecked || 0),
    score: (a, b) => (dwDealScore(b) ?? -1) - (dwDealScore(a) ?? -1),
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0)
  };
  return list.sort(by[mode] || by.added);
}
// Stock: "in" | "out" | null (unknown — never guess).
function dwStockFromAvailability(value) {
  const s = String(value || "");
  if (/OutOfStock|SoldOut|Discontinued/i.test(s)) return "out";
  if (/InStock|LimitedAvailability|PreOrder|PreSale|OnlineOnly|InStoreOnly/i.test(s)) return "in";
  return null;
}
function dwDetectStock(html) {
  if (!html || typeof html !== "string") return null;
  for (const m of html.matchAll(/"availability"\s*:\s*"([^"]+)"/gi)) {
    const stock = dwStockFromAvailability(m[1]);
    if (stock) return stock;
  }
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  if (/\b(currently unavailable|out of stock|sold out|not available online|temporarily out of stock)\b/i.test(text))
    return "out";
  if (/\b(in stock|add to cart|add to bag|ship it|pickup today)\b/i.test(text)) return "in";
  return null;
}
// Coupon: { text, amount, percent } or null. Amazon clippable first.
function dwParseCouponText(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!text) return null;
  const pct = text.match(/(\d+(?:\.\d+)?)\s*%/);
  const amt = text.match(/\$\s*([\d.,]+)/);
  if (!pct && !amt && !/coupon/i.test(text)) return null;
  return {
    text,
    percent: pct ? Number(pct[1]) : null,
    amount: amt ? dwParsePrice(amt[0]) : null
  };
}
function dwDetectCoupon(html) {
  if (!html || typeof html !== "string") return null;
  const patterns = [
    /id=["']couponText["'][^>]*>([\s\S]{0,300}?)</i,
    /class=["'][^"']*couponBadge[^"']*["'][^>]*>([\s\S]{0,300}?)</i,
    /class=["'][^"']*promoPriceBlockMessage[^"']*["'][^>]*>([\s\S]{0,300}?)</i,
    />([^<]{0,80}?\bclip(?:ped)?\s+(?:the\s+)?coupon[^<]{0,80})</i,
    />([^<]{0,80}?\bsave\s+(?:an\s+extra\s+)?(?:\$[\d.,]+|\d+(?:\.\d+)?%)[^<]{0,60}\bcoupon\b[^<]{0,40})</i
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (!m) continue;
    const coupon = dwParseCouponText(m[1].replace(/<[^>]+>/g, " "));
    if (coupon) return coupon;
  }
  return null;
}
function dwCouponText(item) {
  const c = item && item.coupon;
  if (!c) return null;
  if (typeof c === "string") return c;
  return c.text || (c.percent ? `${c.percent}% coupon` : c.amount ? `${dwMoney(c.amount, item.currency)} coupon` : "coupon");
}
function dwStockText(item) {
  if (!item || !item.stock) return null;
  return item.stock === "out" ? "Out of stock" : item.stock === "in" ? "In stock" : null;
}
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
function dwSanitizeCoupon(raw) {
  if (!raw) return null;
  if (typeof raw === "string") return dwParseCouponText(raw);
  if (typeof raw === "object") return dwParseCouponText(raw.text || "");
  return null;
}
function dwSanitizeItems(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const it of Object.values(raw)) {
    if (!it || typeof it !== "object") continue;
    const url = typeof it.url === "string" ? it.url : null;
    if (!url || !/^https?:\/\//.test(url)) continue;
    const history = dwCapHistory(Array.isArray(it.history)
      ? it.history.filter(h => h && isFinite(h.t) &&
            ((isFinite(h.price) && h.price > 0) || isFinite(h.value) ||
             (typeof h.text === "string" && h.text)))
          .map(h => {
            const point = { t: Number(h.t) };
            if (isFinite(h.price) && h.price > 0) point.price = Number(h.price);
            if (isFinite(h.value)) point.value = Number(h.value);
            if (typeof h.text === "string" && h.text) point.text = h.text.slice(0, 500);
            if (h.stock === "in" || h.stock === "out") point.stock = h.stock;
            const coupon = dwSanitizeCoupon(h.coupon);
            if (coupon) point.coupon = coupon;
            return point;
          })
      : []);
    const watchType = DW_WATCH_TYPES.includes(it.watchType) ? it.watchType : "price";
    if (!history.length && watchType === "price") continue;
    let host = typeof it.host === "string" && it.host.trim() ? it.host.trim().slice(0, 253) : "";
    if (!host) { try { host = new URL(url).hostname; } catch { continue; } }
    const id = typeof it.id === "string" && it.id.startsWith(dwIdFor(url) + "#dw:") ? it.id.slice(0, 600) : dwIdFor(url);
    out[id] = {
      id, url, host,
      title: typeof it.title === "string" && it.title ? it.title.slice(0, 300) : url,
      image: dwSafeImageUrl(it.image),
      currency: typeof it.currency === "string" && /^[A-Za-z]{3}$/.test(it.currency)
        ? it.currency.toUpperCase() : "USD",
      selector: typeof it.selector === "string" ? it.selector.slice(0, 500) : null,
      targetPrice: isFinite(it.targetPrice) && it.targetPrice > 0 ? Number(it.targetPrice) : null,
      addedAt: isFinite(it.addedAt) ? Number(it.addedAt) : (history[0] ? history[0].t : Date.now()),
      lastChecked: isFinite(it.lastChecked) ? Number(it.lastChecked) : (history.length ? history[history.length - 1].t : 0),
      lastError: typeof it.lastError === "string" ? it.lastError : null,
      stock: it.stock === "in" || it.stock === "out" ? it.stock : null,
      coupon: dwSanitizeCoupon(it.coupon),
      checkFreq: ["turbo", "hot", "normal", "sleepy"].includes(it.checkFreq) ? it.checkFreq : "normal",
      watchType,
      condition: dwSanitizeCondition(it.condition, watchType),
      snapshot: typeof it.snapshot === "string" ? it.snapshot.slice(0, 1000) : null,
      value: isFinite(it.value) ? Number(it.value) : null,
      confirmChange: it.confirmChange === true,
      pendingSnapshot: typeof it.pendingSnapshot === "string" ? it.pendingSnapshot.slice(0, 1000) : null,
      elementTag: typeof it.elementTag === "string" ? it.elementTag.slice(0, 32) : null,
      unitCount: isFinite(it.unitCount) && it.unitCount > 0 ? Number(it.unitCount) : null,
      unitLabel: typeof it.unitLabel === "string" ? it.unitLabel.slice(0, 24) : null,
      group: typeof it.group === "string" && it.group.trim() ? it.group.trim().slice(0, 80) : null,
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
// Store HTML price patterns for adapters whose prices often render in HTML.
function dwStoreHtmlPrice(html, host) {
  if (!html || typeof html !== "string") return null;
  const h = String(host || "").toLowerCase();
  const patterns = [];
  if (/(^|\.)costco\.com$/.test(h)) patterns.push(
    /class=["'][^"']*price[^"']*["'][^>]*>\s*\$([\d,]+\.\d{2})/i,
    /"price"\s*:\s*"?([\d.]+)"?/i);
  if (/(^|\.)bjs\.com$/.test(h)) patterns.push(
    /class=["'][^"']*(?:price|Price)[^"']*["'][^>]*>[\s\S]{0,120}?\$([\d,]+\.\d{2})/i);
  if (/(^|\.)kohls\.com$/.test(h)) patterns.push(
    /class=["'][^"']*pdp-price[^"']*["'][^>]*>[\s\S]{0,200}?\$([\d,]+\.\d{2})/i,
    /"salePrice"\s*:\s*"?([\d.]+)"?/i);
  if (/(^|\.)homedepot\.com$/.test(h)) patterns.push(
    /class=["'][^"']*price[^"']*["'][^>]*>[\s\S]{0,200}?\$([\d,]+\.\d{2})/i,
    /"price"\s*:\s*([\d.]+)/i);
  if (/(^|\.)lowes\.com$/.test(h)) patterns.push(
    /class=["'][^"']*(?:price|Price)[^"']*["'][^>]*>[\s\S]{0,200}?\$([\d,]+\.\d{2})/i,
    /"sellingPrice"\s*:\s*"?([\d.]+)"?/i);
  for (const re of patterns) {
    const m = html.match(re);
    const v = m && dwParsePrice(m[1]);
    if (v) return v;
  }
  return null;
}
function dwExtractFromHtml(html, host) {
  if (!html || typeof html !== "string") return null;
  return dwJsonLdPrice(html) || dwMetaPrice(html) || dwAmazonHtmlPrice(html) ||
    dwStoreHtmlPrice(html, host);
}
function dwExtractDetailsFromHtml(html, host) {
  return {
    price: dwExtractFromHtml(html, host),
    stock: dwDetectStock(html),
    coupon: dwDetectCoupon(html)
  };
}


// ---- Universal watcher (0.5.0) -------------------------------------------
// Watch types: price | stock | text | number | availability.
// Conditions: below | above | change | contains | not-contains | available.
function dwWatchId(url, selector, watchType) {
  // Price watches keep the legacy URL id (0.4.0 migration); element watches
  // get a selector-scoped id so several watches can share one page.
  if (!selector || watchType === "price") return dwIdFor(url);
  let hash = 0;
  const raw = selector + "|" + (watchType || "text");
  for (let i = 0; i < raw.length; i++) hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  return dwIdFor(url) + "#dw:" + (hash >>> 0).toString(36);
}
function dwSanitizeCondition(raw, watchType) {
  const fallback = watchType === "availability" || watchType === "stock"
    ? { kind: "available" }
    : watchType === "price" ? { kind: "below", value: null } : { kind: "change" };
  if (!raw || typeof raw !== "object" || !DW_CONDITIONS.includes(raw.kind)) return fallback;
  const cond = { kind: raw.kind };
  if (raw.kind === "below" || raw.kind === "above")
    cond.value = isFinite(raw.value) ? Number(raw.value) : null;
  if (raw.kind === "contains" || raw.kind === "not-contains")
    cond.text = typeof raw.text === "string" ? raw.text.slice(0, 200) : "";
  return cond;
}
// Anti-noise: collapse whitespace, drop volatile tokens (relative times,
// long hex/session ids, view counters) so ad rotation and timestamps
// don't fire alerts. Real numbers/dates/prices are preserved.
function dwNormalizeText(raw) {
  if (raw == null) return "";
  return String(raw)
    .replace(/\b\d+\s*(seconds?|minutes?|hours?|days?)\s+ago\b/gi, " ")
    .replace(/\bjust now\b/gi, " ")
    .replace(/\b[0-9a-f]{16,}\b/gi, " ")
    .replace(/\b\d{1,3}(?:,\d{3})+\s*(views?|watching|people)\b/gi, " ")
    .replace(/[​‌‍﻿]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
}
function dwExtractNumber(raw) {
  if (raw == null) return null;
  if (typeof raw === "number") return isFinite(raw) ? raw : null;
  const m = String(raw).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = parseFloat(m[0]);
  return isFinite(v) ? v : null;
}
const DW_UNAVAILABLE_RE = /\b(sold out|out of stock|currently unavailable|not available|no tickets|fully booked|waitlist only|coming soon|on sale soon|presale soon|registration closed|lottery closed|entries closed)\b/i;
const DW_AVAILABLE_RE = /\b(in stock|add to cart|add to bag|buy tickets|get tickets|tickets available|now available|available now|book now|register now|enter now|enter lottery|on sale now|seats available|spots available|open for registration)\b/i;
function dwAvailabilityFromText(raw) {
  const s = String(raw || "");
  if (!s.trim()) return null;
  if (DW_UNAVAILABLE_RE.test(s)) return "out";
  if (DW_AVAILABLE_RE.test(s)) return "in";
  return null;
}
// Infer a sensible watch type from clicked element text.
function dwInferWatchType(raw) {
  const s = String(raw || "");
  if (dwAvailabilityFromText(s)) return "availability";
  if (/\$\s*[\d.,]+/.test(s)) return "price";
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i.test(s))
    return "availability"; // date-opening watch
  const num = dwExtractNumber(s);
  if (num != null && s.replace(/[\d.,\s%$]/g, "").length <= 24) return "number";
  return "text";
}
function dwConditionText(item) {
  const c = (item && item.condition) || { kind: "change" };
  switch (c.kind) {
    case "below": return c.value != null ? `alert below ${c.value}` : "alert on drop";
    case "above": return c.value != null ? `alert above ${c.value}` : "alert on rise";
    case "contains": return `alert when it says "${c.text || ""}"`;
    case "not-contains": return `alert when "${c.text || ""}" disappears`;
    case "available": return "alert when available";
    default: return "alert on any change";
  }
}
// Evaluate one observation against a watch. Pure; background applies it.
// observation: { text, value, stock } (any subset). Returns
// { changed, alert, reason, snapshot, value, pending } — pending means a
// change was seen but confirmChange requires it to persist one more check.
function dwEvaluateWatch(item, observation) {
  const obs = observation || {};
  const snapshot = dwNormalizeText(obs.text != null ? obs.text : item.snapshot);
  const value = isFinite(obs.value) ? Number(obs.value)
    : (item.watchType === "number" || item.watchType === "price")
      ? dwExtractNumber(snapshot) : null;
  const prevSnapshot = dwNormalizeText(item.snapshot);
  const prevValue = isFinite(item.value) ? Number(item.value) : null;
  const textChanged = snapshot !== "" && prevSnapshot !== "" && snapshot !== prevSnapshot;
  const valueChanged = value != null && prevValue != null && value !== prevValue;
  const changed = textChanged || valueChanged;
  const cond = item.condition || { kind: "change" };
  let alert = false, reason = null;
  const avail = obs.stock || dwAvailabilityFromText(snapshot);
  const prevAvail = item.stock || dwAvailabilityFromText(prevSnapshot);
  switch (cond.kind) {
    case "below":
      if (value != null && cond.value != null && value < cond.value &&
          (prevValue == null || prevValue >= cond.value)) {
        alert = true; reason = `dropped below ${cond.value} (now ${value})`;
      } else if (value != null && cond.value == null && prevValue != null && value < prevValue) {
        alert = true; reason = `dropped to ${value}`;
      }
      break;
    case "above":
      if (value != null && cond.value != null && value > cond.value &&
          (prevValue == null || prevValue <= cond.value)) {
        alert = true; reason = `rose above ${cond.value} (now ${value})`;
      } else if (value != null && cond.value == null && prevValue != null && value > prevValue) {
        alert = true; reason = `rose to ${value}`;
      }
      break;
    case "contains":
      if (cond.text && snapshot.toLowerCase().includes(cond.text.toLowerCase()) &&
          !prevSnapshot.toLowerCase().includes(cond.text.toLowerCase())) {
        alert = true; reason = `now says "${cond.text}"`;
      }
      break;
    case "not-contains":
      if (cond.text && prevSnapshot.toLowerCase().includes(cond.text.toLowerCase()) &&
          !snapshot.toLowerCase().includes(cond.text.toLowerCase())) {
        alert = true; reason = `"${cond.text}" disappeared`;
      }
      break;
    case "available":
      if (avail === "in" && prevAvail !== "in") {
        alert = true; reason = "now available";
      }
      break;
    default: // change
      if (changed) { alert = true; reason = "changed"; }
  }
  // Double-check confirmation: first sighting is held as pending; the same
  // snapshot on the next check confirms. A different snapshot resets.
  let pending = null;
  if (alert && item.confirmChange) {
    if (item.pendingSnapshot && dwNormalizeText(item.pendingSnapshot) === snapshot) {
      pending = null; // confirmed — alert stands
    } else {
      pending = snapshot;
      alert = false;
      reason = null;
    }
  }
  return { changed, alert, reason, snapshot, value, pending, availability: avail };
}
// Alert feed (local, capped). Entry: {id,itemId,t,title,reason,before,after,url,read}
function dwMakeAlert(item, reason, before, after, now) {
  return {
    id: "a" + (now || Date.now()).toString(36) + Math.random().toString(36).slice(2, 7),
    itemId: item.id, t: now || Date.now(),
    title: String(item.title || item.url || "").slice(0, 200),
    reason: String(reason || "changed").slice(0, 200),
    before: before != null ? String(before).slice(0, 300) : null,
    after: after != null ? String(after).slice(0, 300) : null,
    url: item.url, read: false
  };
}
function dwCapAlerts(alerts) {
  return (Array.isArray(alerts) ? alerts : []).slice(-DW_ALERTS_MAX);
}
async function dwLoadAlerts() {
  const { dwAlerts } = await chrome.storage.local.get("dwAlerts");
  return Array.isArray(dwAlerts) ? dwAlerts : [];
}
async function dwAddAlert(alert) {
  const alerts = dwCapAlerts([...await dwLoadAlerts(), alert]);
  await chrome.storage.local.set({ dwAlerts: alerts });
  return alerts;
}
// ---- Optional email via user's own AWS SES -------------------------------
// Credentials live in chrome.storage.local only (never sync, never export).
// SigV4-signed SES v2 SendEmail, direct browser -> AWS. Off by default.
const DW_SES_DEFAULT = { enabled: false, region: "us-east-1", from: "", to: "",
  accessKeyId: "", secretAccessKey: "" };
async function dwLoadSes() {
  const { dwSes } = await chrome.storage.local.get("dwSes");
  return { ...DW_SES_DEFAULT, ...(dwSes || {}) };
}
async function dwSaveSes(ses) {
  await chrome.storage.local.set({ dwSes: { ...DW_SES_DEFAULT, ...(ses || {}) } });
}
function dwSesConfigured(ses) {
  return !!(ses && ses.enabled && ses.region && ses.from && ses.to &&
    ses.accessKeyId && ses.secretAccessKey);
}
async function dwSha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function dwHmac(key, text) {
  const k = typeof key === "string" ? new TextEncoder().encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey("raw", k,
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(text));
}
// Build a signed SES v2 SendEmail request. Pure given `date`; testable.
async function dwSesSignRequest(ses, subject, bodyText, date) {
  const now = date instanceof Date ? date : new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const host = `email.${ses.region}.amazonaws.com`;
  const payload = JSON.stringify({
    FromEmailAddress: ses.from,
    Destination: { ToAddresses: [ses.to] },
    Content: { Simple: {
      Subject: { Data: String(subject).slice(0, 200), Charset: "UTF-8" },
      Body: { Text: { Data: String(bodyText).slice(0, 4000), Charset: "UTF-8" } }
    } }
  });
  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-date";
  const canonicalRequest = ["POST", "/v2/email/outbound-emails", "",
    canonicalHeaders, signedHeaders, await dwSha256Hex(payload)].join("\n");
  const scope = `${dateStamp}/${ses.region}/ses/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope,
    await dwSha256Hex(canonicalRequest)].join("\n");
  let key = await dwHmac("AWS4" + ses.secretAccessKey, dateStamp);
  key = await dwHmac(key, ses.region);
  key = await dwHmac(key, "ses");
  key = await dwHmac(key, "aws4_request");
  const signatureBuf = await dwHmac(key, stringToSign);
  const signature = [...new Uint8Array(signatureBuf)]
    .map(b => b.toString(16).padStart(2, "0")).join("");
  return {
    url: `https://${host}/v2/email/outbound-emails`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Amz-Date": amzDate,
      "Authorization": `AWS4-HMAC-SHA256 Credential=${ses.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`
    },
    body: payload
  };
}
async function dwSendSesEmail(ses, subject, bodyText) {
  const req = await dwSesSignRequest(ses, subject, bodyText);
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error("SES HTTP " + res.status + (detail ? ": " + detail : ""));
  }
  return true;
}

if (typeof module !== "undefined" && module.exports)
  module.exports = {
    DW_HISTORY_MAX, DW_SETTINGS_DEFAULT, DW_CHECK_FREQS,
    dwIdFor, dwParsePrice, dwMoney, dwStats, dwAlertReasons, dwSanitizeItems,
    dwSanitizeSettings, dwCapHistory, dwSafeImageUrl, dwExtractFromHtml,
    dwExtractDetailsFromHtml, dwAmazonHtmlPrice, dwJsonLdPrice, dwMetaPrice,
    dwStoreHtmlPrice, dwDetectStock, dwStockFromAvailability, dwDetectCoupon,
    dwParseCouponText, dwDealScore, dwDealScoreText, dwUnitPrice, dwUnitPriceText,
    dwCheckIntervalHours, dwIsDue, dwGroupItems, dwDropPercent, dwSortItems,
    dwCouponText, dwStockText, dwSanitizeCoupon,
    DW_WATCH_TYPES, DW_CONDITIONS, DW_ALERTS_MAX, DW_SES_DEFAULT,
    dwWatchId, dwSanitizeCondition, dwNormalizeText, dwExtractNumber,
    dwAvailabilityFromText, dwInferWatchType, dwConditionText, dwEvaluateWatch,
    dwMakeAlert, dwCapAlerts, dwSesConfigured, dwSesSignRequest, dwSha256Hex
  };
