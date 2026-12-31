// Deal Wrider shared: storage + price parsing helpers.
// History lives in chrome.storage.local (sync caps items at 8KB).
const DW_SETTINGS_DEFAULT = { checkHours: 6, dropPercent: 10, notifications: true,
  alertMode: "instant", quietEnabled: false, quietStart: "22:00", quietEnd: "07:00",
  vacationMode: false, onboarded: false };
const DW_ALERT_MODES = ["instant", "hourly", "daily"];
const DW_HISTORY_MAX = 400;
const DW_CHECK_FREQS = { turbo: 0.25, hot: 1, normal: null, sleepy: 24 }; // normal = global setting
const DW_WATCH_TYPES = ["price","stock","text","number","availability"];
const DW_CONDITIONS = ["below","above","change","contains","not-contains","available"];
const DW_ALERTS_MAX = 100;

async function dwLoadItems() {
  const { dwItems } = await chrome.storage.local.get("dwItems");
  const items = dwItems || {}; // id -> item
  // 0.9.3: move references to retired built-in template ids to the absorbing template.
  if (typeof dwMigrateItemTemplateIds === "function" && dwMigrateItemTemplateIds(items)) {
    try { await chrome.storage.local.set({ dwItems: items }); } catch { /* read-only context */ }
  }
  return items;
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
function dwDetectCurrency(text) {
  const s = String(text || "");
  if (/€|\bEUR\b/i.test(s)) return "EUR";
  if (/£|\bGBP\b/i.test(s)) return "GBP";
  if (/¥|\bJPY\b/i.test(s)) return "JPY";
  if (/₹|\bINR\b/i.test(s)) return "INR";
  if (/\bCAD\b|CA\$|C\$/.test(s)) return "CAD";
  if (/\bAUD\b|A\$/.test(s)) return "AUD";
  if (/\$|\bUSD\b/.test(s)) return "USD";
  const code = s.match(/\b([A-Z]{3})\b/);
  if (code && /^(EUR|GBP|USD|JPY|INR|CAD|AUD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN)$/.test(code[1]))
    return code[1];
  return null;
}
function dwNormalizeNumber(raw, currency) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/[^\d.,]/g, "");
  if (!s) return null;
  const euroStyle = currency === "EUR" || /€/.test(String(raw));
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
    else if (euroStyle && dots.length === 1 && /^\d{3}$/.test(frac) && /^\d{1,3}\.\d{3}$/.test(s))
      s = s.replace(/\./g, "");
  }
  const v = parseFloat(s);
  return isFinite(v) && v > 0 ? v : null;
}
function dwParsePrice(text, currency) {
  if (text == null) return null;
  if (typeof text === "number") return isFinite(text) && text > 0 ? text : null;
  const s = String(text).trim();
  if (!s) return null;
  const cur = currency || dwDetectCurrency(s);
  const dollars = [...s.matchAll(/\$\s*([\d.,]+)/g)];
  if (dollars.length) return dwNormalizeNumber(dollars[dollars.length - 1][1], cur);
  const euros = [...s.matchAll(/(?:€\s*([\d.,]+)|([\d.,]+)\s*€)/g)];
  if (euros.length) {
    const last = euros[euros.length - 1];
    return dwNormalizeNumber(last[1] || last[2], "EUR");
  }
  const tokens = [...s.matchAll(/\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+[.,]\d{1,2}|\d+/g)];
  if (!tokens.length) return null;
  return dwNormalizeNumber(tokens[tokens.length - 1][0], cur);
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
  const v2 = dwDealScoreV2(item);
  if (v2) return v2.text;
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
  if (item && item.paused) return false;
  if (settings && settings.vacationMode) return false;
  const at = isFinite(now) ? now : Date.now();
  const last = item && isFinite(item.lastChecked) ? Number(item.lastChecked) : 0;
  const interval = dwCheckIntervalHours(item, settings) * 3600 * 1000;
  // Alarm ticks are 15 minutes apart, but a check finishes a few seconds
  // after the tick that started it. Without slack the next tick is a few
  // seconds short of the interval and turbo/hot watches skip a cycle.
  const slack = Math.min(2 * 60 * 1000, interval / 4);
  return at - last >= interval - slack;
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
    // Prefer the cheapest in-stock member. An out-of-stock price is not a
    // buyable deal, so it only wins when every member is out of stock.
    const buyable = members.filter(m => m.stock !== "out");
    const pool = buyable.length ? buyable : members;
    let cheapestId = null, cheapest = Infinity;
    for (const m of pool) {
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
function dwAlertReasons(item, prevPrice, price, settings, prevLow, opts) {
  const reasons = [];
  const currency = item && item.currency;
  const o = opts || {};
  // isFinite(null) is true and Number(null) is 0, so a missing effective
  // price must be checked for null before treating it as a number.
  const effective = o.effectivePrice != null && isFinite(o.effectivePrice) ? Number(o.effectivePrice) : null;
  const prevEffective = o.prevEffectivePrice != null && isFinite(o.prevEffectivePrice) ? Number(o.prevEffectivePrice) : null;
  const judge = effective != null ? effective : price;
  const prevJudge = prevEffective != null ? prevEffective : prevPrice;
  const judgedEffective = effective != null && price != null && effective < price;
  if (item.targetPrice && judge <= item.targetPrice &&
      (prevJudge == null || prevJudge > item.targetPrice))
    reasons.push(effective != null && effective < price
      ? `effective price ${dwMoney(effective, currency)} hit your target of ${dwMoney(item.targetPrice, currency)}`
      : `hit your target of ${dwMoney(item.targetPrice, currency)}`);
  if (prevJudge && judge < prevJudge) {
    const drop = Math.round(100 * (prevJudge - judge) / prevJudge);
    const floor = Math.max(settings.dropPercent || 0,
      isFinite(item.minChangePercent) ? item.minChangePercent : 0,
      isFinite(item.tolerancePercent) ? item.tolerancePercent : 0);
    if (drop >= floor && drop > (isFinite(item.tolerancePercent) ? item.tolerancePercent : 0))
      reasons.push(`dropped ${drop}% from ${dwMoney(prevJudge, currency)}`);
  }
  const lowDrop = prevJudge ? Math.round(100 * (prevJudge - judge) / prevJudge) : null;
  const noiseFloor = Math.max(isFinite(item.minChangePercent) ? item.minChangePercent : 0,
    isFinite(item.tolerancePercent) ? item.tolerancePercent : 0);
  let comparableLow = prevLow;
  if (judgedEffective) {
    const lows = (item.history || []).map(h => {
      if (h.effectivePrice != null && isFinite(h.effectivePrice) && h.effectivePrice > 0)
        return Number(h.effectivePrice);
      if (isFinite(h.price) && h.price > 0)
        return dwEffectivePrice(h.price, h.promo || h.coupon);
      return null;
    }).filter(v => v != null && isFinite(v) && v > 0);
    if (lows.length) comparableLow = Math.min(...lows);
  }
  if (comparableLow != null && judge < comparableLow && (item.history || []).length > 2 &&
      (lowDrop == null || noiseFloor === 0 || lowDrop >= noiseFloor)) {
    const hist = (item.history || []).filter(h => isFinite(h.t));
    const days = hist.length > 1
      ? Math.max(1, Math.round((Date.now() - hist[0].t) / 86400000)) : null;
    reasons.push(days && days > 1 ? `lowest in ${days} days tracked` : "new tracked low");
  }
  if (effective != null && effective < price && o.promo &&
      (prevEffective == null || effective < prevEffective) &&
      !reasons.some(r => /effective price/.test(r)))
    reasons.push(`promo ${dwPromoText({ promo: o.promo, currency }) || "applied"} brings it to ${dwMoney(effective, currency)}`);
  if (o.prevVariantStock === "out" && o.variantStock === "in")
    reasons.push(`your variant${item.variant ? " (" + item.variant + ")" : ""} is back in stock`);
  return reasons;
}
function dwSanitizeSettings(raw) {
  const s = { ...DW_SETTINGS_DEFAULT };
  if (!raw || typeof raw !== "object") return s;
  if (isFinite(raw.checkHours)) s.checkHours = Math.min(72, Math.max(1, Number(raw.checkHours)));
  if (isFinite(raw.dropPercent)) s.dropPercent = Math.min(90, Math.max(1, Number(raw.dropPercent)));
  if (typeof raw.notifications === "boolean") s.notifications = raw.notifications;
  if (DW_ALERT_MODES.includes(raw.alertMode)) s.alertMode = raw.alertMode;
  if (typeof raw.quietEnabled === "boolean") s.quietEnabled = raw.quietEnabled;
  if (dwValidClock(raw.quietStart)) s.quietStart = raw.quietStart;
  if (dwValidClock(raw.quietEnd)) s.quietEnd = raw.quietEnd;
  if (typeof raw.vacationMode === "boolean") s.vacationMode = raw.vacationMode;
  if (typeof raw.onboarded === "boolean") s.onboarded = raw.onboarded;
  if (typeof raw.affiliateLinks === "boolean") s.affiliateLinks = raw.affiliateLinks;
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
            const promo = dwSanitizePromo(h.promo);
            if (promo) point.promo = promo;
            if (isFinite(h.effectivePrice) && h.effectivePrice > 0)
              point.effectivePrice = Number(h.effectivePrice);
            if (h.variantStock === "in" || h.variantStock === "out")
              point.variantStock = h.variantStock;
            return point;
          })
      : []);
    const watchType = DW_WATCH_TYPES.includes(it.watchType) ? it.watchType : "price";
    if (!history.length && watchType === "price" && !it.importedFrom) continue;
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
      contextTitle: typeof it.contextTitle === "string" && it.contextTitle.trim()
        ? it.contextTitle.trim().slice(0, 300) : null,
      variant: typeof it.variant === "string" && it.variant.trim()
        ? it.variant.trim().slice(0, 200) : null,
      canonicalUrl: typeof it.canonicalUrl === "string" &&
          /^https?:\/\//.test(it.canonicalUrl)
        ? it.canonicalUrl.slice(0, 4000) : null,
      targetPrice: isFinite(it.targetPrice) && it.targetPrice > 0 ? Number(it.targetPrice) : null,
      addedAt: isFinite(it.addedAt) ? Number(it.addedAt) : (history[0] ? history[0].t : Date.now()),
      lastChecked: isFinite(it.lastChecked) ? Number(it.lastChecked) : (history.length ? history[history.length - 1].t : 0),
      lastError: typeof it.lastError === "string" ? it.lastError : null,
      stock: it.stock === "in" || it.stock === "out" ? it.stock : null,
      variantStock: it.variantStock === "in" || it.variantStock === "out" ? it.variantStock : null,
      coupon: dwSanitizeCoupon(it.coupon),
      promo: dwSanitizePromo(it.promo),
      category: typeof it.category === "string" && it.category.trim()
        ? it.category.trim().slice(0, 60) : null,
      importedFrom: typeof it.importedFrom === "string" && it.importedFrom.trim()
        ? it.importedFrom.trim().slice(0, 40) : null,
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
      paused: it.paused === true,
      ...(it.pinned === true ? { pinned: true } : {}),
      ignorePatterns: dwSanitizeIgnorePatterns(it.ignorePatterns),
      tolerancePercent: dwClampPercent(it.tolerancePercent),
      minChangePercent: dwClampPercent(it.minChangePercent),
      failStreak: isFinite(it.failStreak) ? Math.max(0, Math.floor(it.failStreak)) : 0,
      lastCheckMs: isFinite(it.lastCheckMs) ? Math.max(0, Math.round(it.lastCheckMs)) : null,
      lastMethod: it.lastMethod === "html" || it.lastMethod === "tab" ? it.lastMethod : null,
      lastSuccessAt: isFinite(it.lastSuccessAt) ? Number(it.lastSuccessAt) : null,
      templateId: typeof it.templateId === "string" ? it.templateId.slice(0, 64) : null,
      ...(it.dropMode === "listing" || it.dropMode === "product" ? { dropMode: it.dropMode } : {}),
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

// ---- Selected-variant extraction (0.8.7) ---------------------------------
// JSON-LD/meta often describe the default variant, not the color/size the
// user selected (Zappos: popup showed black $126 structured data while the
// page showed the chosen colorway at $108.50). The visible DOM price for
// the selected variant wins; structured data only fills gaps. Background
// HTML checks use the same visible-first order so checks cannot flip-flop
// between the selected variant and the structured-data default.
const DW_VARIANT_PARAMS = ["color", "colour", "size", "variant", "style",
  "sku", "option", "finish", "pattern", "width", "length"];
function dwVariantFromUrl(url) {
  try {
    const u = new URL(url);
    const parts = [];
    for (const key of DW_VARIANT_PARAMS) {
      const v = u.searchParams.get(key);
      if (v) parts.push(key + "=" + v.trim().toLowerCase());
    }
    // Path-encoded variant, e.g. Zappos /color/1133637
    const m = u.pathname.match(/\/(?:color|colour|variant|style)\/([^\/]+)/i);
    if (m) parts.push("color=" + decodeURIComponent(m[1]).toLowerCase());
    if (!parts.length) return null;
    return { key: parts.join("|"), label: null, inUrl: true };
  } catch { return null; }
}
function dwVariantWatchId(url, variantKey) {
  // URL already encodes the variant -> legacy page id (existing watches
  // keep matching). Variant only in the DOM -> distinct id per variant.
  if (!variantKey || dwVariantFromUrl(url)) return dwIdFor(url);
  let hash = 0;
  const raw = "variant|" + String(variantKey).toLowerCase();
  for (let i = 0; i < raw.length; i++) hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  return dwIdFor(url) + "#dw:v" + (hash >>> 0).toString(36);
}

// ---- Clean share link (0.8.8) --------------------------------------------
// Lean, shareable version of a product URL: tracking/affiliate/session
// parameters stripped, variant + product-identity parameters preserved.
// A rel=canonical URL, when the page declares one, is the base — but the
// selected variant is re-applied if the canonical drops it (canonicals
// usually point at the default color/size).
const DW_TRACKING_PREFIXES = ["utm_", "pk_", "piwik_", "matomo_", "hsa_",
  "mc_", "_hs", "vero_", "pd_rd_", "pf_rd_", "gad_", "aff_sub", "subid",
  "sub_id", "at_", "wt_", "ns_", "icid", "cmpid"];
const DW_TRACKING_PARAMS = new Set([
  // Ad click ids
  "fbclid", "gclid", "dclid", "gbraid", "wbraid", "msclkid", "twclid",
  "ttclid", "yclid", "li_fat_id", "igshid", "igsh", "rb_clickid", "srsltid",
  "gad_source", "wickedid", "epik", "qclid", "irclickid", "clickid",
  "click_id", "clickid2",
  // Referral / campaign
  "ref", "ref_", "referrer", "referral", "refsrc", "ref_url", "source",
  "campaign", "campaignid", "campaign_id", "adgroup", "adgroupid",
  "adgroup_id", "adid", "ad_id", "trk", "trkcampaign", "tracking",
  "tracker", "mkt_tok", "mc_cid", "mc_eid", "_ga", "_gl", "_gac", "_gid",
  "_ke", "__hstc", "__hssc", "__hsfp", "hsctatracking", "hsenc", "hsmi",
  "oly_enc_id", "oly_anon_id", "spm", "scm", "share", "shared", "si",
  "feature", "app", "social_share",
  // Affiliate networks (RAN/Rakuten, ShareASale, Amazon, eBay, Walmart…)
  "ran", "mid", "raneaid", "ransiteid", "ranmid", "sscid", "afftrack",
  "affiliate", "affiliate_id", "affiliateid", "affiliate_uid",
  "affiliateuid", "aff_id", "affid", "affuid", "aff_uid", "affsub",
  "aff_sub_id", "sub_affiliate_id", "subaffiliateid", "partner", "partner_id",
  "partnerid", "u1", "tag", "ascsubtag", "linkcode", "linkid", "creative",
  "creativeasin", "camp", "crid", "qid", "sr", "sprefix", "dib", "dib_tag",
  "_encoding", "keywords", "mkcid", "mkrid", "mkevt", "campid", "toolid",
  "customid", "affsellerid", "sourceid", "wmlspartner", "wl13", "veh",
  "ircid", "sharedid", "subid1", "subid2", "subid3",
  // Session ids / tokens (never share these)
  "session", "sessionid", "session_id", "sid", "phpsessid", "jsessionid",
  "asp.net_sessionid", "cfid", "cftoken", "token", "access_token",
  "auth_token", "auth", "key", "api_key", "apikey"
]);
// Parameters that identify the product or the selected variant: never
// stripped, and re-applied onto a canonical base that drops them.
const DW_VARIANT_SHARE_PARAMS = new Set([...DW_VARIANT_PARAMS,
  "variantid", "variant_id", "colorid", "color_id", "sizeid", "size_id",
  "skuid", "sku_id", "optionid", "option_id"]);
const DW_ESSENTIAL_SHARE_PARAMS = new Set([...DW_VARIANT_SHARE_PARAMS,
  "asin", "id", "pid", "productid", "product_id", "itemid", "item_id",
  "model", "upc", "ean", "isbn", "mpn", "partnumber", "part_number"]);
function dwIsTrackingParam(name) {
  const key = String(name || "").toLowerCase();
  if (DW_ESSENTIAL_SHARE_PARAMS.has(key)) return false;
  if (DW_TRACKING_PARAMS.has(key)) return true;
  return DW_TRACKING_PREFIXES.some(p => key.startsWith(p));
}
function dwStripTrackingParams(u) {
  for (const key of [...u.searchParams.keys()])
    if (dwIsTrackingParam(key)) u.searchParams.delete(key);
  u.username = ""; u.password = "";
  if (/^#:~:/.test(u.hash)) u.hash = ""; // text-fragment highlight
  return u;
}
function dwCleanShareUrl(url, canonicalUrl) {
  let original;
  try { original = new URL(String(url || "").trim()); } catch { return url; }
  if (!/^https?:$/.test(original.protocol)) return url;
  const canonicalRaw = canonicalUrl && typeof canonicalUrl === "object"
    ? canonicalUrl.canonicalUrl : canonicalUrl;
  let base = null;
  if (canonicalRaw) {
    try {
      const raw = String(canonicalRaw).trim();
      // Absolute http(s), or root-relative (content script normally
      // resolves it first). Anything else is a broken canonical: ignore.
      if (/^https?:\/\//i.test(raw) || /^\/(?!\/)/.test(raw)) {
        const c = new URL(raw, original.href);
        if (/^https?:$/.test(c.protocol)) base = c;
        // A canonical on a different site is not this product: ignore it
        // so the copied link never points somewhere else.
        const bare = h => h.toLowerCase().replace(/^www\./, "");
        if (base && bare(base.hostname) !== bare(original.hostname)) base = null;
      }
    } catch { /* ignore a broken canonical */ }
  }
  if (!base) return dwStripTrackingParams(original).href;
  dwStripTrackingParams(base);
  base.hash = "";
  // Re-apply the selected variant the canonical dropped (or defaulted):
  // variant params from the page URL win over the canonical's.
  for (const [key, value] of original.searchParams) {
    const lower = key.toLowerCase();
    if (DW_VARIANT_SHARE_PARAMS.has(lower)) base.searchParams.set(key, value);
    else if (DW_ESSENTIAL_SHARE_PARAMS.has(lower) &&
             ![...base.searchParams.keys()].some(k => k.toLowerCase() === lower))
      base.searchParams.append(key, value);
  }
  // Path-encoded variant, e.g. Zappos /color/1133637: append it when the
  // canonical stops at the product, replace a defaulted segment otherwise.
  const seg = original.pathname.match(/\/(color|colour|variant|style|size|sku)\/([^\/]+)/i);
  if (seg) {
    const segRe = new RegExp("/" + seg[1] + "/[^\\/]+", "i");
    if (segRe.test(base.pathname))
      base.pathname = base.pathname.replace(segRe, "/" + seg[1] + "/" + seg[2]);
    else if (!base.pathname.toLowerCase().includes("/" + seg[2].toLowerCase()))
      base.pathname = base.pathname.replace(/\/$/, "") + "/" + seg[1] + "/" + seg[2];
  }
  // Amazon ASIN path: keep the exact product even if the canonical
  // points at a parent/search page.
  const asin = original.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[\/?]|$)/i);
  if (asin && !base.pathname.toUpperCase().includes(asin[1].toUpperCase())) {
    base.pathname = "/dp/" + asin[1].toUpperCase();
    // The canonical was not this product (e.g. a search page): its query
    // is not ours either. Keep only variant/identity params.
    for (const key of [...base.searchParams.keys()])
      if (!DW_ESSENTIAL_SHARE_PARAMS.has(key.toLowerCase()))
        base.searchParams.delete(key);
  }
  return dwStripTrackingParams(base).href;
}
// Copy helper for extension pages (popup/dashboard). Async Clipboard API
// first, textarea fallback; no clipboard permission needed either way.
async function dwCopyText(text) {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard &&
        navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the textarea path */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch { return false; }
}
function dwShowToast(message) {
  let toast = document.getElementById("dw-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "dw-toast";
    toast.className = "dw-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toast._dwTimer);
  toast._dwTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}
function dwMergeExtraction(structured, dom) {
  if (!dom || !(dom.price > 0)) return structured || null;
  if (!structured || !(structured.price > 0))
    return { ...dom, source: dom.source || "page" };
  const conflict = Math.abs(dom.price - structured.price) >
    Math.max(0.01, structured.price * 0.005);
  if (!conflict) {
    // Same price: structured data is fine, but the DOM image/title reflect
    // the selected variant (og:image / JSON-LD image may be the default).
    return { ...structured,
      title: dom.title || structured.title,
      image: dom.image || structured.image,
      variant: dom.variant || structured.variant || null,
      variantKey: dom.variantKey || structured.variantKey || null,
      selector: dom.selector || structured.selector || null };
  }
  return { ...structured, ...dom,
    currency: dom.currency || structured.currency || "USD",
    stock: dom.stock || structured.stock || null,
    coupon: dom.coupon || structured.coupon || null,
    promo: dom.promo || structured.promo || null,
    variantStock: dom.variantStock || structured.variantStock || null,
    category: dom.category || structured.category || null,
    source: "page (selected variant)" };
}
// Visible price in fetched HTML: a price-looking element's text, excluding
// struck/list/MSRP prices and recommendation rails. Structured data is
// deliberately not consulted here.
function dwVisiblePriceFromHtml(html) {
  if (!html || typeof html !== "string") return null;
  const clean = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ");
  const h1 = clean.search(/<h1\b/i);
  let best = null;
  const re = /<([a-z][a-z0-9]*)\b([^>]*)>([^<]{1,80})<\/\1>/gi;
  for (const m of clean.matchAll(re)) {
    const [, tag, attrs, rawText] = m;
    if (/^(s|del|strike)$/i.test(tag)) continue;
    const text = rawText.replace(/&nbsp;|&#160;/gi, " ").trim();
    const value = dwSinglePriceValue(text);
    if (!value) continue;
    const attrText = attrs.toLowerCase();
    if (/(list|msrp|retail|was|original|rrp|compare|strike|strikethrough|regular-price)/.test(attrText)) continue;
    if (/(recommend|carousel|related|similar|sponsored|also-like|recently-viewed)/.test(attrText)) continue;
    if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(attrText)) continue;
    const railBefore = clean.slice(Math.max(0, m.index - 2000), m.index).toLowerCase();
    if (/class=["'][^"']*(recommend|carousel|related|similar|sponsored|also-like|recently-viewed)/.test(railBefore))
      continue; // inside a recommendation rail, not the product buy box
    const before = clean.slice(Math.max(0, m.index - 160), m.index)
      .replace(/<[^>]+>/g, " ").toLowerCase();
    if (/\b(list price|msrp|retail|was|originally|compare at)\b[^$]{0,30}$/.test(before.trim())) continue;
    let score = 0;
    if (/itemprop=["']price["']/.test(attrText)) score += 60;
    if (/(price|amount|cost)/.test(attrText)) score += 50;
    if (/(sale|current|now|final|special|deal|offer)/.test(attrText)) score += 25;
    if (h1 >= 0) {
      const dist = Math.abs(m.index - h1);
      if (dist < 6000) score += 40 - Math.floor(dist / 200);
    }
    if (m.index < 60000) score += 10;
    if (score < 50) continue; // need price-ish markup or h1 proximity
    if (!best || score > best.score) best = { value, score };
  }
  return best ? best.value : null;
}
function dwExtractFromHtml(html, host) {
  if (!html || typeof html !== "string") return null;
  // Visible/adapter DOM price first: it reflects the selected variant in
  // the URL. JSON-LD/meta describe the default variant and only fill gaps.
  return dwAmazonHtmlPrice(html) || dwStoreHtmlPrice(html, host) ||
    dwVisiblePriceFromHtml(html) || dwJsonLdPrice(html) || dwMetaPrice(html);
}
function dwExtractDetailsFromHtml(html, host) {
  const domPrice = dwAmazonHtmlPrice(html) || dwStoreHtmlPrice(html, host) ||
    dwVisiblePriceFromHtml(html);
  const structuredPrice = domPrice ? null : (dwJsonLdPrice(html) || dwMetaPrice(html));
  return {
    price: domPrice || structuredPrice,
    source: domPrice ? "page (selected variant)" : (structuredPrice ? "structured data" : null),
    stock: dwDetectStock(html),
    coupon: dwDetectCoupon(html),
    promo: dwDetectPromo(html),
    variantStock: dwVariantStockFromHtml(html),
    category: dwInferCategory("", "", dwBreadcrumbsFromHtml(html))
  };
}


// ---- Universal watcher (0.5.0) -------------------------------------------
// Watch types: price | stock | text | number | availability.
// Conditions: below | above | change | contains | not-contains | available.
function dwWatchId(url, selector, watchType, contextTitle) {
  // Identity = URL + selector + context fingerprint (nearest heading/title
  // text). Picking two prices on one page (e.g. a cart) creates two watches;
  // only an identical fingerprint dedupes. No selector = legacy page watch.
  if (!selector) return dwIdFor(url);
  let hash = 0;
  const raw = selector + "|" + (watchType || "text") + "|" +
    dwNormalizeText(contextTitle || "").toLowerCase();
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
    cond.value = raw.value != null && raw.value !== "" && isFinite(raw.value) ? Number(raw.value) : null;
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
// Truncated titles (e.g. a screen-reader copy plus a visible copy of the
// same product name) read back as "NameName". Collapse an exact repeat so
// dashboard titles and context fingerprints stay the product name once.
function dwUndoubleText(text) {
  const t = String(text || "").trim();
  if (t.length >= 8 && t.length % 2 === 0) {
    const half = t.slice(0, t.length / 2);
    if (half === t.slice(t.length / 2) && half.trim().length >= 4) return half.trim();
  }
  return t;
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
  const snapshot = dwApplyIgnorePatterns(
    dwNormalizeText(obs.text != null ? obs.text : item.snapshot), item.ignorePatterns);
  const value = obs.value != null && isFinite(obs.value) ? Number(obs.value)
    : (item.watchType === "number" || item.watchType === "price")
      ? dwExtractNumber(snapshot) : null;
  const prevSnapshot = dwApplyIgnorePatterns(dwNormalizeText(item.snapshot), item.ignorePatterns);
  const prevValue = isFinite(item.value) ? Number(item.value) : null;
  const textChanged = snapshot !== "" && prevSnapshot !== "" && snapshot !== prevSnapshot;
  const pctMove = dwPercentChange(prevValue, value);
  const tolerance = isFinite(item.tolerancePercent) ? item.tolerancePercent : 0;
  const magnitude = isFinite(item.minChangePercent) ? item.minChangePercent : 0;
  const valueChanged = value != null && prevValue != null && value !== prevValue &&
    (pctMove == null || pctMove > tolerance);
  const numericWatch = item.watchType === "number" || item.watchType === "price";
  const changed = numericWatch && value != null && prevValue != null
    ? valueChanged : (textChanged || valueChanged);
  const cond = item.condition || { kind: "change" };
  let alert = false, reason = null;
  const avail = obs.stock || dwAvailabilityFromText(snapshot);
  const prevAvail = item.stock || dwAvailabilityFromText(prevSnapshot);
  switch (cond.kind) {
    case "below":
      if (value != null && cond.value != null && value < cond.value &&
          (prevValue == null || prevValue >= cond.value)) {
        alert = true; reason = `dropped below ${cond.value} (now ${value})`;
      } else if (value != null && cond.value == null && prevValue != null && value < prevValue &&
          (pctMove == null || pctMove > tolerance) && (magnitude === 0 || pctMove == null || pctMove >= magnitude)) {
        alert = true; reason = `dropped to ${value}`;
      }
      break;
    case "above":
      if (value != null && cond.value != null && value > cond.value &&
          (prevValue == null || prevValue <= cond.value)) {
        alert = true; reason = `rose above ${cond.value} (now ${value})`;
      } else if (value != null && cond.value == null && prevValue != null && value > prevValue &&
          (pctMove == null || pctMove > tolerance) && (magnitude === 0 || pctMove == null || pctMove >= magnitude)) {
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
        alert = true; reason = item.variant ? `your variant (${item.variant}) is now available` : "now available — it was unavailable at the last check";
      }
      break;
    default: // change
      const numericOnly = item.watchType === "number" || item.watchType === "price";
      if (changed && !(valueChanged && magnitude > 0 && pctMove != null &&
          pctMove < magnitude && (numericOnly || !textChanged))) {
        alert = true; reason = `changed: "${prevSnapshot.slice(0, 60)}" → "${snapshot.slice(0, 60)}"`;
      }
  }
  // Double-check confirmation: first sighting is held as pending; the same
  // snapshot on the next check confirms. A different snapshot resets.
  let pending = null;
  if (alert && item.confirmChange) {
    if (item.pendingSnapshot &&
        dwApplyIgnorePatterns(dwNormalizeText(item.pendingSnapshot), item.ignorePatterns) === snapshot) {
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
// AWS region names look like us-east-1, eu-west-2, us-gov-west-1.
// Anything else (slashes, #, dots, uppercase) is rejected so the region can
// never redirect the signed request to a non-AWS host.
const DW_SES_REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d+$/;
function dwValidSesRegion(region) {
  return typeof region === "string" && region.length <= 32 && DW_SES_REGION_RE.test(region);
}
function dwSesConfigured(ses) {
  return !!(ses && ses.enabled && dwValidSesRegion(ses.region) && ses.from && ses.to &&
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
  if (!dwValidSesRegion(ses && ses.region))
    throw new Error("Invalid AWS region — use a region like us-east-1");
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

// ---- Smarter checks (0.6.0) ----------------------------------------------
// Anti-noise v2, diagnostics/health, digest + quiet hours, bulk actions,
// import/export bundles. All pure where possible; storage helpers at end.
function dwValidClock(v) {
  return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}
function dwClampPercent(v) {
  return isFinite(v) && Number(v) > 0 ? Math.min(100, Number(v)) : null;
}
function dwSanitizeIgnorePatterns(raw) {
  const list = Array.isArray(raw) ? raw
    : typeof raw === "string" ? raw.split(/\n|;/) : [];
  const out = [];
  for (const entry of list) {
    const pat = String(entry || "").trim().slice(0, 200);
    if (pat && !out.includes(pat)) out.push(pat);
    if (out.length >= 10) break;
  }
  return out;
}
// Ignore patterns: "/regex/flags" or plain text (case-insensitive substring).
// Invalid regex falls back to literal text removal — never throws.
function dwApplyIgnorePatterns(text, patterns) {
  let out = String(text || "");
  for (const pat of dwSanitizeIgnorePatterns(patterns)) {
    const m = pat.match(/^\/(.+)\/([a-z]*)$/s);
    let applied = false;
    if (m) {
      try {
        const flags = m[2].includes("g") ? m[2] : m[2] + "g";
        out = out.replace(new RegExp(m[1], flags), " ");
        applied = true;
      } catch { /* literal fallback below */ }
    }
    if (!applied) {
      const escaped = pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(escaped, "gi"), " ");
    }
  }
  return dwNormalizeText(out);
}
function dwPercentChange(prev, next) {
  if (!isFinite(prev) || !isFinite(next) || prev === 0) return null;
  return Math.abs(100 * (next - prev) / prev);
}
function dwNextCheckAt(item, settings) {
  const last = item && isFinite(item.lastChecked) ? Number(item.lastChecked) : 0;
  if (!last) return Date.now();
  return last + dwCheckIntervalHours(item, settings) * 3600 * 1000;
}
// Health: ok | paused | broken (selector) | failing | stale.
function dwWatchHealth(item, settings, now) {
  const at = isFinite(now) ? now : Date.now();
  const nextCheckAt = dwNextCheckAt(item, settings);
  if (item && item.paused) return { status: "paused", label: "Paused", nextCheckAt };
  if (settings && settings.vacationMode)
    return { status: "paused", label: "Vacation mode", nextCheckAt };
  const streak = item && isFinite(item.failStreak) ? item.failStreak : 0;
  const err = String((item && item.lastError) || "");
  if (/bot check|captcha|verify you are human|robot|HTTP (403|429)/i.test(err))
    return { status: "botwalled", label: "Bot-walled — site is blocking checks; open it once, then re-check", nextCheckAt };
  if (streak >= 2 && /element not found|re-pick/i.test(err))
    return { status: "broken", label: "Selector broken — re-pick element", nextCheckAt };
  if (streak >= 3)
    return { status: "failing", label: `Failing (${streak} checks): ${err || "unknown error"}`, nextCheckAt };
  const intervalMs = dwCheckIntervalHours(item, settings) * 3600 * 1000;
  const lastSuccess = item && isFinite(item.lastSuccessAt) ? item.lastSuccessAt
    : item && isFinite(item.lastChecked) && !item.lastError ? item.lastChecked : 0;
  if (lastSuccess && at - lastSuccess > Math.max(3 * intervalMs, 24 * 3600 * 1000))
    return { status: "stale", label: "Stale — no successful check recently", nextCheckAt };
  if (streak > 0) return { status: "failing", label: `Last check failed: ${err}`, nextCheckAt };
  return { status: "ok", label: "Healthy", nextCheckAt };
}
function dwDiagnosticsText(item, settings) {
  const bits = [];
  if (item && item.lastMethod) bits.push(item.lastMethod === "html" ? "via HTML" : "via live tab");
  if (item && isFinite(item.lastCheckMs)) bits.push((item.lastCheckMs / 1000).toFixed(1) + "s");
  if (item && item.failStreak) bits.push(item.failStreak + " failure" + (item.failStreak === 1 ? "" : "s") + " in a row");
  if (!(item && item.paused) && !(settings && settings.vacationMode))
    bits.push("next " + new Date(dwNextCheckAt(item, settings)).toLocaleString());
  return bits.join(" · ");
}
// Quiet hours (local time, may wrap midnight). Equal start/end = disabled.
function dwInQuietHours(settings, date) {
  if (!settings || !settings.quietEnabled) return false;
  if (!dwValidClock(settings.quietStart) || !dwValidClock(settings.quietEnd)) return false;
  if (settings.quietStart === settings.quietEnd) return false;
  const d = date instanceof Date ? date : new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  const toMins = v => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  const start = toMins(settings.quietStart), end = toMins(settings.quietEnd);
  return start < end ? mins >= start && mins < end : mins >= start || mins < end;
}
function dwQuietEndsAt(settings, date) {
  const d = date instanceof Date ? new Date(date) : new Date();
  if (!dwInQuietHours(settings, d)) return null;
  const end = settings.quietEnd;
  const out = new Date(d);
  out.setHours(Number(end.slice(0, 2)), Number(end.slice(3, 5)), 0, 0);
  if (out <= d) out.setDate(out.getDate() + 1);
  return out.getTime();
}
// When a queued digest should flush. Hourly: 1h after first queued alert.
// Daily: next 09:00 local after queueing. Quiet hours push past their end.
function dwDigestDueAt(settings, queuedAt, now) {
  const mode = settings && settings.alertMode;
  if (mode !== "hourly" && mode !== "daily") return null;
  const q = isFinite(queuedAt) ? queuedAt : (isFinite(now) ? now : Date.now());
  let due;
  if (mode === "hourly") due = q + 3600 * 1000;
  else {
    const d = new Date(q);
    d.setHours(9, 0, 0, 0);
    if (d.getTime() <= q) d.setDate(d.getDate() + 1);
    due = d.getTime();
  }
  const quietEnd = dwQuietEndsAt(settings, new Date(due));
  if (quietEnd && quietEnd > due) due = quietEnd;
  return due;
}
function dwShouldDeliverNow(settings, date) {
  if (!settings || settings.alertMode !== "instant") return false;
  return !dwInQuietHours(settings, date);
}
function dwDigestSummary(alerts) {
  const list = Array.isArray(alerts) ? alerts : [];
  const lines = list.map(a =>
    `• ${a.title}: ${a.reason}` + (a.before && a.after ? ` (${a.before} → ${a.after})` : "") +
    (a.url ? `\n  ${a.url}` : ""));
  return {
    title: `Deal Wrider: ${list.length} alert${list.length === 1 ? "" : "s"}`,
    body: lines.join("\n") + "\n\n— Deal Wrider (wrider.dev)"
  };
}
// Bulk actions. Pure: returns { items, count } with a fresh items object.
function dwBulkApply(items, ids, action) {
  const out = { ...(items || {}) };
  let count = 0;
  for (const id of Array.isArray(ids) ? ids : []) {
    if (!out[id]) continue;
    if (action === "delete") { delete out[id]; count++; }
    else if (action === "pause") { out[id] = { ...out[id], paused: true }; count++; }
    else if (action === "resume") { out[id] = { ...out[id], paused: false }; count++; }
  }
  return { items: out, count };
}
function dwDashboardStats(items, alerts, now) {
  const list = Array.isArray(items) ? items : Object.values(items || {});
  const at = isFinite(now) ? now : Date.now();
  const weekAgo = at - 7 * 24 * 3600 * 1000;
  let bestDrop = null;
  for (const item of list) {
    const drop = dwDropPercent(item);
    if (drop < 0 && (!bestDrop || drop < bestDrop.drop))
      bestDrop = { id: item.id, title: item.title, drop };
  }
  return {
    total: list.length,
    active: list.filter(i => !i.paused).length,
    paused: list.filter(i => i.paused).length,
    failing: list.filter(i => (i.failStreak || 0) >= 3).length,
    alertsThisWeek: (Array.isArray(alerts) ? alerts : []).filter(a => a.t >= weekAgo).length,
    bestDrop
  };
}
// Element-scoped HTML re-read: match simple selectors (#id, .class,
// tag, tag.class, tag#id, descendant chains of those) in fetched HTML so
// element watches can skip opening a tab. Returns text or null.
function dwExtractElementFromHtml(html, selector) {
  if (!html || !selector || typeof html !== "string") return null;
  const parts = String(selector).split(/\s*>\s*|\s+/).filter(Boolean);
  // A multi-part selector names ancestors. Matching only the last part can
  // read a different element with the same tag/class, so use the live tab.
  if (parts.length > 1) return null;
  const last = parts[parts.length - 1];
  if (!last || /[:[\]*+~]/.test(last)) return null; // complex selector: live tab
  const m = last.match(/^([a-zA-Z][\w-]*)?(?:#([\w-]+))?(?:\.([\w-]+))?$/);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  const [, tag, id, cls] = m;
  const tagPat = tag ? tag : "[a-zA-Z][\\w-]*";
  const openRe = new RegExp(`<(${tagPat})\\b([^>]*)>`, "gi");
  const matches = [];
  for (const hit of html.matchAll(openRe)) {
    const attrs = hit[2] || "";
    if (/\/>\s*$/.test(hit[0])) continue;
    if (id && !new RegExp(`\\bid\\s*=\\s*["']${id}["']`, "i").test(attrs)) continue;
    if (cls) {
      const cm = attrs.match(/\bclass\s*=\s*["']([^"']*)["']/i);
      if (!cm || !cm[1].split(/\s+/).includes(cls)) continue;
    }
    // Balance nested same-tag elements to the matching close tag.
    const elTag = hit[1];
    const scan = new RegExp(`</?${elTag}\\b[^>]*>`, "gi");
    scan.lastIndex = hit.index + hit[0].length;
    let depth = 1, inner = null, step;
    while ((step = scan.exec(html))) {
      if (step[0].startsWith("</")) { depth--; if (!depth) { inner = html.slice(hit.index + hit[0].length, step.index); break; } }
      else if (!/\/>$/.test(step[0])) depth++;
    }
    if (inner == null) continue;
    const text = dwNormalizeText(inner.replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " "));
    if (text) matches.push(text);
    if (matches.length > 1) return null; // ambiguous: live tab decides
  }
  return matches.length === 1 ? matches[0] : null;
}

// ---- Templates (0.7.0) ----------------------------------------------------
// One-click guided setups. Gallery-ready share format:
// { format: "wrider-template", version: 1, templates: [...] }
const DW_TEMPLATES = [
// 0.9.3 order (Muse spec): demand order. Pinned templates are shown first, in pin order.
// Ticket templates are for discovery only: no resale links (StubHub, Vivid Seats,
// SeatGeek). Future resale rule, if ever added: show resale only when the resale
// price is under the user's target or under face value plus fees, never just
// because a show is sold out.
  { id: "amazon-price-stock", name: "Amazon price + stock", icon: "🛒",
    description: "Watch an Amazon product's price and catch restocks.",
    watchType: "price", condition: { kind: "below", value: null },
    checkFreq: "hot", confirmChange: false,
    hostHint: "amazon.", suggestedUrl: "https://www.amazon.com",
    pickPrompt: "Open the Amazon product, then click its price (or the availability line).",
    example: "A sold-out gadget, a pricey LEGO set, diapers on subscribe-and-save." },
  { id: "sneaker-drop", name: "Sneaker drop alert", icon: "👟",
    description: "Get alerted when a shoe shows up on a release list, or when your size is available on the product page. We alert, you buy.",
    watchType: "availability", condition: { kind: "available" },
    checkFreq: "turbo", confirmChange: true, hostHint: "", suggestedUrl: "",
    pickPrompt: "Release list or calendar: click the list and set the condition to Contains with the shoe name. Product page: select your size and colorway, then click the size or availability text.",
    example: "A Saturday release on a launch calendar, size 11 of a limited colorway.",
    category: "Shopping", tags: ["sneaker", "drop", "release", "variant"] },
  { id: "ticket-onsale", name: "Ticket on-sale", icon: "🎟️",
    description: "Know the moment tickets go on sale.",
    watchType: "availability", condition: { kind: "available" },
    checkFreq: "hot", confirmChange: true,
    hostHint: "", suggestedUrl: "https://www.ticketmaster.com",
    pickPrompt: "Open the event page, then click the on-sale date or Buy button.",
    example: "Concert presale, playoff tickets, a sold-out show adding dates." },
  { id: "restock", name: "Restock alert", icon: "📦",
    description: "Get pinged when a sold-out item is back. Optional: pick your size/colorway first to watch just that variant.",
    watchType: "stock", condition: { kind: "available" },
    checkFreq: "turbo", confirmChange: false,
    hostHint: "", suggestedUrl: "",
    pickPrompt: "Open the product page, then click the sold-out / availability text. For one size or colorway, select it first.",
    example: "Sneakers, a console, a limited colorway." },
  { id: "fare-watch", name: "Flight fare", icon: "✈️",
    description: "Watch a fare and get alerted when it drops.",
    watchType: "number", condition: { kind: "below", value: null },
    checkFreq: "hot", confirmChange: false,
    hostHint: "", suggestedUrl: "https://www.united.com",
    pickPrompt: "Search your flight, then click the fare for the flight you want.",
    example: "EWR→Orlando under $160, a holiday weekend fare." },
  { id: "promo-stack", name: "Promo-stack deal", icon: "🏷️",
    description: "Watch the effective price after visible promo codes/coupons.",
    watchType: "price", condition: { kind: "below", value: null },
    checkFreq: "hot", confirmChange: false, hostHint: "", suggestedUrl: "",
    pickPrompt: "Open the product, then click its price. Promo banners near it are factored in.",
    example: "Extra 25% off with a code on top of the sale price.", category: "Shopping", tags: ["promo", "coupon", "effective price"] },
  { id: "hotel-rate", name: "Hotel rate", icon: "🏨",
    description: "Watch a nightly rate for your dates.",
    watchType: "number", condition: { kind: "below", value: null },
    checkFreq: "hot", confirmChange: true, hostHint: "", suggestedUrl: "",
    pickPrompt: "Search your dates, then click the nightly rate.",
    example: "Orlando hotel under $120/night.", category: "Travel", tags: ["hotel", "fare"] },
  { id: "grocery-staple", name: "Grocery staple", icon: "🧺",
    description: "Track a repeat buy and its price per unit.",
    watchType: "price", condition: { kind: "below", value: null },
    checkFreq: "sleepy", confirmChange: false, hostHint: "", suggestedUrl: "",
    pickPrompt: "Open the product, then click its price; set units in pack on the dashboard.",
    example: "Coffee, diapers, paper towels.", category: "Shopping", tags: ["grocery", "unit price"] },
  { id: "appointment-slot", name: "Appointment/permit opening", icon: "🗓️",
    description: "Catch an opening: reservations, DMV, doctor, tee time, permits, or registration.",
    watchType: "availability", condition: { kind: "available" },
    checkFreq: "turbo", confirmChange: true,
    hostHint: "", suggestedUrl: "",
    pickPrompt: "Open the booking page, then click the availability / next-opening text.",
    example: "A restaurant table, a passport appointment, a tee time." },
  { id: "broadway-lottery", name: "Broadway lottery", icon: "🎭",
    description: "Catch a lottery opening or a new performance date.",
    watchType: "availability", condition: { kind: "available" },
    checkFreq: "turbo", confirmChange: true,
    hostHint: "", suggestedUrl: "https://lottery.broadwaydirect.com",
    pickPrompt: "Open the lottery page, then click the date or Enter button area.",
    example: "Lotto 666, a $45 rush lottery, a new week of entries." },
  { id: "met-rush", name: "Met Opera rush", icon: "🎼",
    description: "Watch for $25 rush tickets to open.",
    watchType: "availability", condition: { kind: "available" },
    checkFreq: "turbo", confirmChange: true,
    hostHint: "metopera.org", suggestedUrl: "https://www.metopera.org",
    pickPrompt: "Open the performance page, then click the rush/lottery status text.",
    example: "Tosca rush, a Saturday matinee, first-come noon sale." },
  { id: "price-drop-any", name: "Price drop - any store", icon: "💲",
    description: "Watch a price on any store and get alerted when it drops or goes below your target.",
    watchType: "price", condition: { kind: "below", value: null },
    checkFreq: "normal", confirmChange: false, hostHint: "", suggestedUrl: "",
    pickPrompt: "Open the product page on any store, then click its price.",
    example: "A jacket, a coffee maker, a replacement part.",
    category: "Shopping", tags: ["price drop", "any store"] }
];
// 0.9.3: retired built-in template ids map to the template that absorbed them.
// Watches keep all their own settings; only the templateId reference moves.
const DW_TEMPLATE_ID_MIGRATIONS = {
  "sneaker-variant-restock": "restock",
  "permit-opening": "appointment-slot"
};
function dwMigrateTemplateId(id) {
  return typeof id === "string" && DW_TEMPLATE_ID_MIGRATIONS[id] ? DW_TEMPLATE_ID_MIGRATIONS[id] : id;
}
function dwMigrateItemTemplateIds(items) {
  let changed = 0;
  for (const it of Object.values(items || {})) {
    if (it && typeof it.templateId === "string") {
      const next = dwMigrateTemplateId(it.templateId);
      if (next !== it.templateId) { it.templateId = next; changed++; }
    }
  }
  return changed;
}
function dwSanitizeTemplate(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "";
  if (!name) return null;
  const watchType = DW_WATCH_TYPES.includes(raw.watchType) ? raw.watchType : "text";
  const id = typeof raw.id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(raw.id)
    ? raw.id : "custom-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  return {
    id, name,
    icon: typeof raw.icon === "string" ? raw.icon.slice(0, 8) : "👁️",
    description: typeof raw.description === "string" ? raw.description.slice(0, 240) : "",
    watchType,
    condition: dwSanitizeCondition(raw.condition, watchType),
    checkFreq: ["turbo", "hot", "normal", "sleepy"].includes(raw.checkFreq) ? raw.checkFreq : "normal",
    confirmChange: raw.confirmChange === true,
    hostHint: typeof raw.hostHint === "string" ? raw.hostHint.slice(0, 120) : "",
    suggestedUrl: typeof raw.suggestedUrl === "string" && /^https?:\/\//.test(raw.suggestedUrl)
      ? raw.suggestedUrl.slice(0, 500) : "",
    pickPrompt: typeof raw.pickPrompt === "string" ? raw.pickPrompt.slice(0, 300)
      : "Click the element you want to watch.",
    example: typeof raw.example === "string" ? raw.example.slice(0, 240) : "",
    category: typeof raw.category === "string" && raw.category.trim()
      ? raw.category.trim().slice(0, 40) : "General",
    tags: Array.isArray(raw.tags)
      ? raw.tags.map(t => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 8) : []
  };
}
function dwTemplateById(id, custom) {
  return DW_TEMPLATES.find(t => t.id === id) ||
    (Array.isArray(custom) ? custom.find(t => t.id === id) : null) || null;
}
function dwAllTemplates(custom) {
  const seen = new Set(DW_TEMPLATES.map(t => t.id));
  const extras = (Array.isArray(custom) ? custom : [])
    .map(dwSanitizeTemplate).filter(t => t && !seen.has(t.id));
  return [...DW_TEMPLATES, ...extras];
}
function dwApplyTemplate(item, template) {
  const t = dwSanitizeTemplate(template);
  if (!t) return item;
  return { ...item, templateId: t.id, watchType: t.watchType,
    condition: t.condition, checkFreq: t.checkFreq, confirmChange: t.confirmChange };
}
function dwTemplateFromItem(item, name) {
  return dwSanitizeTemplate({
    name: name || (item && item.title) || "My watch template",
    description: "Saved from a Deal Wrider watch on " + ((item && item.host) || "the web") + ".",
    watchType: item && item.watchType, condition: item && item.condition,
    checkFreq: item && item.checkFreq, confirmChange: item && item.confirmChange,
    hostHint: (item && item.host) || "",
    pickPrompt: "Click the element you want to watch."
  });
}
function dwTemplateBundle(templates) {
  return { format: "wrider-template", version: 1,
    exportedAt: new Date().toISOString(),
    templates: (Array.isArray(templates) ? templates : DW_TEMPLATES)
      .map(dwSanitizeTemplate).filter(Boolean) };
}
function dwParseTemplateBundle(parsed) {
  if (!parsed || typeof parsed !== "object") return [];
  const list = Array.isArray(parsed.templates) ? parsed.templates
    : parsed.format === "wrider-template" && parsed.template ? [parsed.template] : [];
  return list.map(dwSanitizeTemplate).filter(Boolean).slice(0, 100);
}
async function dwLoadCustomTemplates() {
  const { dwTemplates } = await chrome.storage.local.get("dwTemplates");
  return Array.isArray(dwTemplates) ? dwTemplates.map(dwSanitizeTemplate).filter(Boolean) : [];
}
async function dwSaveCustomTemplates(templates) {
  const clean = (Array.isArray(templates) ? templates : [])
    .map(dwSanitizeTemplate).filter(Boolean).slice(0, 100);
  await chrome.storage.local.set({ dwTemplates: clean });
  return clean;
}
// Import/export bundle. SES credentials and alert channel URLs/tokens
// (dwAlertChannels: ntfy, Discord, Slack, Pushover) are NEVER included — the
// bundle is built field-by-field, and tests assert no credential keys appear.
// Import only reads items/settings/templates, so a crafted file can never
// overwrite saved channel config or SES credentials.
function dwExportBundle(items, settings, templates) {
  return {
    app: "deal-wrider", format: "deal-wrider-export", version: 2,
    exportedAt: new Date().toISOString(),
    items: dwSanitizeItems(items || {}),
    settings: dwSanitizeSettings(settings || {}),
    templates: dwTemplateBundle(templates || []).templates
  };
}
function dwParseImportBundle(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  return {
    items: parsed.items ? dwSanitizeItems(parsed.items) : {},
    settings: parsed.settings ? dwSanitizeSettings(parsed.settings) : null,
    templates: dwParseTemplateBundle(parsed)
  };
}
// Digest queue storage (local). Alerts queue here in digest/quiet mode.
async function dwLoadDigestQueue() {
  const { dwDigestQueue } = await chrome.storage.local.get("dwDigestQueue");
  return Array.isArray(dwDigestQueue) ? dwDigestQueue : [];
}
async function dwQueueDigest(alert) {
  const queue = [...await dwLoadDigestQueue(), alert].slice(-200);
  await chrome.storage.local.set({ dwDigestQueue: queue });
  return queue;
}
async function dwClearDigestQueue() {
  await chrome.storage.local.set({ dwDigestQueue: [] });
}

// ---- Split-price snapping (0.8.6) -----------------------------------------
// Many stores render one price as separate pieces (currency symbol, whole
// amount, decimal separator, cents), e.g. "$" + "16" + "." + "95". Clicking a
// piece would save "95" as $95. Snap such a piece up to the smallest ancestor
// whose text is exactly one clean price, and stop before any ancestor that
// adds other text or a second price (sale + list price, product cards).
const DW_ONE_PRICE_RE = /^(?:(?:(?:US|CA|AU|NZ|HK)\s?\$|[$€£¥₹₩]|USD|EUR|GBP|CAD|AUD)\s?(?:\d{1,3}(?:[.,\s\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)|(?:\d{1,3}(?:[.,\s\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s?(?:[$€£¥₹₩]|USD|EUR|GBP|CAD|AUD)|(?:\d{1,3}(?:[.,\s\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?))$/i;
function dwCleanPriceText(text) {
  return String(text == null ? "" : text).replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
}
// Returns the price if text is exactly one price (optionally repeated once
// for a screen-reader copy plus a visual copy), otherwise null.
function dwSinglePriceValue(text) {
  const t = dwCleanPriceText(text);
  if (!t || t.length > 48) return null;
  if (DW_ONE_PRICE_RE.test(t)) return dwParsePrice(t);
  for (let i = 2; i < t.length - 1; i++) {
    const a = t.slice(0, i).trim(), b = t.slice(i).trim();
    if (a && a === b && DW_ONE_PRICE_RE.test(a)) return dwParsePrice(a);
  }
  return null;
}
// A partial price such as "16." (whole + decimal separator), "$", "." or
// "95": only currency symbols/codes, digits and separators, at most one number.
const DW_PRICE_FRAGMENT_RE = /^[\s\d.,$€£¥₹₩]*(?:USD|EUR|GBP|CAD|AUD)?[\s\d.,$€£¥₹₩]*$/i;
function dwIsPriceFragment(text) {
  const t = dwCleanPriceText(text);
  if (!t || t.length > 48 || !DW_PRICE_FRAGMENT_RE.test(t)) return false;
  return (t.match(/\d+/g) || []).length <= 1;
}
function dwSnapPriceElement(el) {
  if (!el || el.nodeType !== 1) return el;
  let best = el;
  let node = el;
  for (let depth = 0; depth < 5; depth++) {
    const parent = node.parentElement;
    if (!parent || /^(body|html)$/i.test(parent.tagName || "")) break;
    const value = dwSinglePriceValue(parent.textContent);
    if (value == null && !dwIsPriceFragment(parent.textContent)) break; // parent adds other text or more prices: stop
    best = parent;
    node = parent;
  }
  return best;
}

// ---- 0.9.0: promo effective price, deal score v2, variant stock,
// health summary, template gallery, competitor import ---------------------
function dwSanitizePromo(raw) {
  if (!raw) return null;
  if (typeof raw === "string") return dwParsePromoText(raw);
  if (typeof raw === "object") {
    const parsed = dwParsePromoText(raw.text || "");
    if (!parsed && !(raw.percent > 0) && !(raw.amount > 0)) return null;
    return {
      text: String(raw.text || (parsed && parsed.text) || "").slice(0, 160),
      percent: isFinite(raw.percent) && raw.percent > 0 && raw.percent < 100
        ? Number(raw.percent) : (parsed ? parsed.percent : null),
      amount: isFinite(raw.amount) && raw.amount > 0 ? Number(raw.amount)
        : (parsed ? parsed.amount : null),
      code: typeof raw.code === "string" && /^[A-Za-z0-9_-]{3,24}$/.test(raw.code)
        ? raw.code : (parsed ? parsed.code : null)
    };
  }
  return null;
}
function dwParsePromoText(raw) {
  const text = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!text) return null;
  const pct = text.match(/(?:extra\s+|additional\s+|save\s+(?:an\s+extra\s+)?)?(\d+(?:\.\d+)?)\s*%\s*off/i) ||
    text.match(/(\d+(?:\.\d+)?)\s*%\s*(?:coupon|promo|discount)/i);
  const amt = text.match(/(?:extra\s+|save\s+(?:an\s+extra\s+)?)\$\s*([\d.,]+)\s*(?:off|coupon|promo)?/i);
  const codeM = text.match(/\b(?:with|use|code|promo(?:\s+code)?)\s*:?\s*([A-Z][A-Z0-9_-]{2,23})\b/) ||
    text.match(/\b([A-Z]{2,}[0-9]{1,4})\b/);
  const percent = pct ? Number(pct[1]) : null;
  const amount = amt ? dwParsePrice(amt[1]) : null;
  if (!percent && !amount) return null;
  if (percent != null && !(percent > 0 && percent < 100)) return null;
  // Reject unrelated percents (ratings, "30% off list" is the sale itself is
  // handled by callers preferring extra/code promos; financing APR etc.)
  if (/\b(apr|financing|interest|rating|reviews?|sold|claimed)\b/i.test(text) &&
      !/\b(code|coupon|promo|extra)\b/i.test(text)) return null;
  return { text, percent, amount,
    code: codeM && !/^(OFF|THE|AND|FOR|WITH|SAVE|EXTRA)$/i.test(codeM[1]) ? codeM[1] : null };
}
function dwPromoIsSignupOffer(text) {
  return /\b(first order|first purchase|first-order|sign[ -]?up|signup|newsletter|subscribe|new customers?|new subscribers?|create an account|join (?:our|the) (?:list|club))\b/i.test(String(text || ""));
}
function dwPromoNearPriceText(html) {
  const stripped = html.replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ")
    .replace(/\s+/g, " ").trim();
  const priceRe = /(?:[$€£¥₹]|\b(?:USD|EUR|GBP)\b)\s*[\d.,]+|[\d.,]+\s*(?:€|£)/g;
  const hits = [...stripped.matchAll(priceRe)];
  if (!hits.length) return "";
  // Keep text around each price and drop distant footer/header offers.
  const windows = [];
  for (const hit of hits) {
    const start = Math.max(0, hit.index - 280);
    const end = Math.min(stripped.length, hit.index + hit[0].length + 280);
    windows.push(stripped.slice(start, end));
  }
  return windows.join(" \n ");
}
function dwDetectPromo(html) {
  if (!html || typeof html !== "string") return null;
  let text = dwPromoNearPriceText(html);
  if (!text) {
    // No price in this HTML (a promo fragment). Still ignore sign-up offers.
    text = html.replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ")
      .replace(/\s+/g, " ");
  }
  const patterns = [
    /extra\s+\d+(?:\.\d+)?\s*%\s*off[^.]{0,80}/i,
    /additional\s+\d+(?:\.\d+)?\s*%\s*off[^.]{0,80}/i,
    /save\s+(?:an\s+extra\s+)?(?:\d+(?:\.\d+)?\s*%|\$[\d.,]+)[^.]{0,80}?(?:with|use|code|coupon|promo)[^.]{0,40}/i,
    /\d+(?:\.\d+)?\s*%\s*off\s+(?:with|using)\s+(?:code\s+)?[A-Z0-9_-]{3,24}/i,
    /use\s+code\s+[A-Z0-9_-]{3,24}[^.]{0,60}/i,
    /promo(?:\s+code)?\s*:?\s*[A-Z0-9_-]{3,24}[^.]{0,60}/i
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m) continue;
    const promo = dwParsePromoText(m[0]);
    if (promo && (promo.percent || promo.amount) && !dwPromoIsSignupOffer(m[0]) && !dwPromoIsSignupOffer(promo.text))
      return promo;
  }
  return null;
}
function dwEffectivePrice(price, promoOrCoupon) {
  if (!(price > 0)) return null;
  const p = dwSanitizePromo(promoOrCoupon) || dwSanitizeCoupon(promoOrCoupon);
  if (!p) return price;
  let eff = price;
  if (p.percent > 0 && p.percent < 100) eff = price * (1 - p.percent / 100);
  else if (p.amount > 0) eff = price - p.amount;
  return Math.max(0.01, Math.round(eff * 100) / 100);
}
function dwPromoText(item) {
  const p = item && dwSanitizePromo(item.promo);
  if (!p) return null;
  const bits = [];
  if (p.percent) bits.push(`extra ${p.percent}% off`);
  else if (p.amount) bits.push(`extra ${dwMoney(p.amount, item.currency)} off`);
  if (p.code) bits.push(`code ${p.code}`);
  return bits.join(" · ") || p.text || null;
}
function dwEffectivePriceText(item) {
  const stats = dwStats(item || {});
  if (!stats) return null;
  const eff = dwEffectivePrice(stats.current, (item && (item.promo || item.coupon)));
  if (eff == null || eff >= stats.current) return null;
  return `${dwMoney(eff, item.currency)} effective (${dwPromoText(item) || dwCouponText(item) || "promo"})`;
}
// Category-aware deal score. Norms: typical good/great drop % vs average.
const DW_CATEGORY_NORMS = {
  shoes: { good: 20, great: 35, label: "shoes" },
  apparel: { good: 25, great: 45, label: "apparel" },
  electronics: { good: 10, great: 20, label: "electronics" },
  tv: { good: 15, great: 30, label: "TVs" },
  appliances: { good: 15, great: 30, label: "appliances" },
  furniture: { good: 20, great: 40, label: "furniture" },
  grocery: { good: 10, great: 20, label: "grocery" },
  toys: { good: 20, great: 40, label: "toys" },
  tickets: { good: 10, great: 25, label: "tickets" },
  travel: { good: 10, great: 25, label: "travel" },
  beauty: { good: 15, great: 30, label: "beauty" },
  general: { good: 15, great: 30, label: "general" }
};
function dwInferCategory(title, host, breadcrumbs) {
  const hay = [title, host, Array.isArray(breadcrumbs) ? breadcrumbs.join(" ") : breadcrumbs]
    .filter(Boolean).join(" ").toLowerCase();
  if (!hay.trim()) return null;
  const rules = [
    ["shoes", /\b(shoes?|sneakers?|running|vomero|boots?|sandals?|footwear)\b/],
    ["tv", /\b(tv|television|oled|qled)\b/],
    ["electronics", /\b(laptop|phone|iphone|tablet|headphones?|earbuds?|console|monitor|camera|ssd|gpu|computer)\b/],
    ["appliances", /\b(refrigerator|washer|dryer|dishwasher|oven|microwave|air fryer|vacuum)\b/],
    ["furniture", /\b(sofa|couch|recliner|chair|desk|mattress|table|dresser)\b/],
    ["grocery", /\b(coffee|diapers?|paper towels?|detergent|snack|cereal|grocery)\b/],
    ["toys", /\b(lego|toy|doll|action figure|board game)\b/],
    ["tickets", /\b(tickets?|broadway|lottery|concert|theatre|theater|opera)\b/],
    ["travel", /\b(flight|fare|hotel|airline|united\.com)\b/],
    ["beauty", /\b(mascara|lipstick|skincare|perfume|cologne|makeup)\b/],
    ["apparel", /\b(shirt|hoodie|jacket|dress|pants|jeans|clothing|apparel)\b/]
  ];
  for (const [cat, re] of rules) if (re.test(hay)) return cat;
  return "general";
}
function dwBreadcrumbsFromHtml(html) {
  if (!html || typeof html !== "string") return [];
  const out = [];
  for (const m of html.matchAll(/"BreadcrumbList"[\s\S]{0,4000}?"itemListElement"\s*:\s*\[([\s\S]{0,3000}?)\]/gi)) {
    for (const n of m[1].matchAll(/"name"\s*:\s*"([^"]{1,80})"/g)) out.push(n[1]);
  }
  const nav = html.match(/<(?:nav|ol|ul)[^>]*(?:breadcrumb|crumb)[^>]*>([\s\S]{0,2000}?)<\/(?:nav|ol|ul)>/i);
  if (nav) out.push(nav[1].replace(/<[^>]+>/g, " "));
  return out.slice(0, 12);
}
function dwDealScoreV2(item) {
  const stats = dwStats(item || {});
  if (!stats || stats.points < 2) return null;
  const category = (item && item.category && DW_CATEGORY_NORMS[item.category])
    ? item.category : dwInferCategory(item && item.title, item && item.host) || "general";
  const norms = DW_CATEGORY_NORMS[category] || DW_CATEGORY_NORMS.general;
  const eff = dwEffectivePrice(stats.current, item && (item.promo || item.coupon));
  const current = eff != null ? eff : stats.current;
  const dropVsAvg = stats.avg > 0 ? Math.round(100 * (stats.avg - current) / stats.avg) : 0;
  // Blend: percentile of tracked days (v1) + category-normalized drop.
  const catScore = Math.max(0, Math.min(100,
    Math.round(50 + 50 * dropVsAvg / Math.max(1, norms.great))));
  const score = Math.round(0.55 * stats.cheaperThan + 0.45 * catScore);
  const verdict = dropVsAvg >= norms.great ? "great for " + norms.label
    : dropVsAvg >= norms.good ? "good for " + norms.label
    : dropVsAvg > 0 ? "below average" : "not a deal yet";
  return { score, category, dropVsAvg, verdict,
    text: `deal score ${score}/100 · ${verdict} (${dropVsAvg}% vs tracked avg)` };
}
// Variant stock from fetched HTML: selected option disabled/sold-out,
// JSON-LD offer matching variant, or explicit variant sold-out text.
function dwVariantStockFromHtml(html, variantLabel) {
  if (!html || typeof html !== "string") return null;
  const label = String(variantLabel || "").trim().toLowerCase();
  // Selected size/color control marked unavailable.
  const selRe = /<(button|option|li|div|span|input|label)\b([^>]*(?:aria-selected=["']true["']|aria-checked=["']true["']|checked|class=["'][^"']*\bselected\b[^"']*["'])[^>]*)>([\s\S]{0,200}?)<\/\1>/gi;
  for (const m of html.matchAll(selRe)) {
    const attrs = m[2].toLowerCase();
    const inner = m[3].replace(/<[^>]+>/g, " ").toLowerCase();
    if (label && !inner.includes(label.split("·")[0].trim()) && !attrs.includes(label.split("·")[0].trim())) {
      // still consider: selected control is the variant by definition
    }
    if (/\b(disabled|aria-disabled=["']true["']|sold-?out|unavailable|out-of-stock)\b/.test(attrs + " " + inner))
      return "out";
    return "in";
  }
  if (label) {
    const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const near = new RegExp(esc + "[^<]{0,120}?(sold out|out of stock|unavailable|notify me)", "i");
    if (near.test(html.replace(/<[^>]+>/g, " "))) return "out";
  }
  return null;
}
function dwHealthSummary(items, settings, now) {
  const list = Array.isArray(items) ? items : Object.values(items || {});
  const groups = { broken: [], botwalled: [], failing: [], stale: [], paused: [], ok: [] };
  for (const item of list) {
    const h = dwWatchHealth(item, settings, now);
    (groups[h.status] || groups.failing).push({ item, health: h });
  }
  const needsAttention = [...groups.broken, ...groups.botwalled, ...groups.failing, ...groups.stale];
  return { groups, needsAttention,
    counts: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])) };
}
// Template gallery: search + category filter over built-in + custom.
function dwTemplateGallery(custom, query, category) {
  const q = String(query || "").trim().toLowerCase();
  const cat = String(category || "").trim().toLowerCase();
  return dwAllTemplates(custom).filter(t => {
    const tCat = (t.category || dwTemplateCategory(t)).toLowerCase();
    if (cat && cat !== "all" && tCat !== cat) return false;
    if (!q) return true;
    const hay = [t.name, t.description, t.example, tCat, ...(t.tags || [])]
      .join(" ").toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  });
}
function dwTemplateCategory(t) {
  if (t && t.category) return t.category;
  const id = (t && t.id) || "";
  if (/lottery|rush|ticket|appointment|permit/.test(id)) return "Openings";
  if (/fare|hotel/.test(id)) return "Travel";
  return "Shopping";
}
function dwTemplateCategories(custom) {
  return [...new Set(dwAllTemplates(custom).map(t => t.category || dwTemplateCategory(t)))].sort();
}
// Competitor import: CamelCamelCamel / Keepa exports (CSV), pasted URLs,
// or ASIN lists. Returns watch drafts; never guesses a price.
function dwParseCsvRows(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(v => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(v => v.trim())) rows.push(row);
  return rows;
}
// Amazon ASINs: B + 9 alphanumerics, or a 10-digit ISBN-10.
const DW_ASIN_RE = /\b(B[0-9A-Z]{9}|\d{9}[\dX])\b/;
const DW_ASIN_RE_G = /\b(B[0-9A-Z]{9}|\d{9}[\dX])\b/g;
function dwParseCompetitorImport(text) {
  const raw = String(text || "").slice(0, 500000);
  const source = /camelcamelcamel/i.test(raw) ? "CamelCamelCamel"
    : /keepa/i.test(raw) ? "Keepa" : "import";
  const drafts = [];
  const seen = new Set();
  const add = d => {
    if (!d || !d.url || seen.has(d.url)) return;
    seen.add(d.url); drafts.push(d);
  };
  const rows = dwParseCsvRows(raw);
  let header = null;
  for (const row of rows) {
    const cells = row.map(c => c.trim());
    const joined = cells.join(" ").toLowerCase();
    if (!header && /(asin|url|title|product|price|desired|target)/.test(joined) &&
        !/https?:\/\//.test(joined)) { header = cells.map(c => c.toLowerCase()); continue; }
    const urlCell = cells.find(c => /https?:\/\//i.test(c));
    const asinCell = cells.find(c => DW_ASIN_RE.test(c) &&
      !/https?:/i.test(c));
    let url = urlCell ? (urlCell.match(/https?:\/\/[^\s"']+/i) || [])[0] : null;
    if (!url && asinCell) {
      const asin = asinCell.match(DW_ASIN_RE)[1];
      url = "https://www.amazon.com/dp/" + asin;
    }
    if (!url) continue;
    let title = null, targetPrice = null, price = null;
    cells.forEach((c, i) => {
      const h = header ? header[i] || "" : "";
      if (/title|product|name/.test(h) && c && !/https?:/i.test(c)) title = c.slice(0, 300);
      else if (/desired|target|alert/.test(h)) targetPrice = dwParsePrice(c) || targetPrice;
      else if (/current|price/.test(h)) price = dwParsePrice(c) || price;
    });
    if (!title) {
      const longest = cells.filter(c => c && !/https?:/i.test(c) &&
        !/^\$?[\d.,]+$/.test(c) && !/^[A-Z0-9]{10}$/.test(c))
        .sort((a, b) => b.length - a.length)[0];
      if (longest && longest.length > 8) title = longest.slice(0, 300);
    }
    add({ url: dwCleanShareUrl(url), title, targetPrice, price, source });
  }
  // Pasted bare URLs / ASINs (not CSV).
  if (!drafts.length) {
    for (const m of raw.matchAll(/https?:\/\/[^\s"'<>\]]+/gi))
      add({ url: dwCleanShareUrl(m[0].replace(/[.,;]+$/, "")), title: null,
        targetPrice: null, price: null, source });
    if (!drafts.length)
      for (const m of raw.matchAll(DW_ASIN_RE_G))
        add({ url: "https://www.amazon.com/dp/" + m[1], title: null,
          targetPrice: null, price: null, source });
  }
  return { source, drafts: drafts.slice(0, 500) };
}
function dwCompetitorImportItems(text, now) {
  const { source, drafts } = dwParseCompetitorImport(text);
  const at = isFinite(now) ? now : Date.now();
  const items = {};
  for (const d of drafts) {
    let host = "";
    try { host = new URL(d.url).hostname; } catch { continue; }
    const id = dwIdFor(d.url);
    if (items[id]) continue;
    items[id] = {
      id, url: d.url, host,
      title: d.title || d.url,
      image: null, currency: "USD", selector: null, contextTitle: null,
      variant: null, canonicalUrl: null,
      targetPrice: d.targetPrice || (d.price ? Math.floor(d.price * 0.9 * 100) / 100 : null),
      addedAt: at, lastChecked: 0, lastError: null,
      stock: null, variantStock: null, coupon: null, promo: null,
      category: dwInferCategory(d.title || "", host),
      importedFrom: source,
      checkFreq: "normal", watchType: "price",
      condition: { kind: "below", value: null }, snapshot: null, value: null,
      confirmChange: false, pendingSnapshot: null, elementTag: null,
      unitCount: null, unitLabel: null, group: null, paused: false,
      ignorePatterns: [], tolerancePercent: null, minChangePercent: null,
      failStreak: 0, lastCheckMs: null, lastMethod: null, lastSuccessAt: null,
      templateId: null,
      history: d.price ? [{ t: at, price: d.price }] : []
    };
  }
  return { source, items, count: Object.keys(items).length };
}

// ---- Pins (0.9.3) ----------------------------------------------------------
// Watches: item.pinned === true. Templates: a local list of pinned template ids
// (dwPinnedTemplates), so built-in templates never need to be copied.
function dwPinnedFirst(list, isPinned) {
  const arr = Array.isArray(list) ? list : [];
  return [...arr.filter(x => isPinned(x)), ...arr.filter(x => !isPinned(x))];
}
function dwSanitizePinnedTemplates(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const id of raw) {
    if (typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && !out.includes(id)) out.push(id);
    if (out.length >= 200) break;
  }
  return out;
}
async function dwLoadPinnedTemplates() {
  const { dwPinnedTemplates } = await chrome.storage.local.get("dwPinnedTemplates");
  return dwSanitizePinnedTemplates(dwPinnedTemplates).map(dwMigrateTemplateId)
    .filter((id, i, arr) => arr.indexOf(id) === i);
}
// Pinned templates first, in the order they were pinned; the rest keep demand order.
function dwPinnedTemplatesFirst(list, pinnedIds) {
  const arr = Array.isArray(list) ? list : [];
  const ids = Array.isArray(pinnedIds) ? pinnedIds : [];
  const pinned = [];
  for (const id of ids) {
    const t = arr.find(x => x && x.id === id);
    if (t && !pinned.includes(t)) pinned.push(t);
  }
  return [...pinned, ...arr.filter(t => !pinned.includes(t))];
}
async function dwTogglePinnedTemplate(id) {
  const cur = await dwLoadPinnedTemplates();
  const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
  await chrome.storage.local.set({ dwPinnedTemplates: next });
  return next;
}

// ---- Affiliate hook (0.9.3) ------------------------------------------------
// Kill switch: OFF by default. While false, every open action uses the stored
// URL unchanged and nothing here builds or requests a redirect.
// Flip to true only when Fred says to turn it on, and fill in the publisher id.
const DW_AFFILIATE_ENABLED = false;
const DW_SOVRN_PUBLISHER_ID = ""; // empty slot, filled in later
const DW_AFFILIATE_TOOLTIP = "Affiliate link: Deal Wrider may earn a commission if you buy through this deal link, at no extra cost to you. Turn this off in Settings.";
// Query parameters that mean a link already carries an affiliate tag.
const DW_AFFILIATE_PARAMS = new Set([
  "tag", "affid", "aff_id", "aff", "affiliate", "affiliate_id", "aff_sub", "afftrack",
  "irclickid", "clickid", "ranmid", "ransiteid", "awc", "cjevent", "sscid",
  "sv1", "sv_campaign_id", "u1", "wmlspartner", "clickref", "zanpid", "avad", "ssaid"
]);
const DW_AFFILIATE_HOSTS = /(^|\.)(sovrn\.com|viglink\.com|redirect\.viglink\.com|go\.skimresources\.com|sjv\.io|pxf\.io|ojrq\.net|awin1\.com|linksynergy\.com|anrdoezrs\.net|dpbolvw\.net|kqzyfj\.com|jdoqocy\.com|tkqlhce\.com|shareasale\.com|click\.linksynergy\.com)$/i;

function dwAffiliateActive(settings) {
  return DW_AFFILIATE_ENABLED === true &&
    typeof DW_SOVRN_PUBLISHER_ID === "string" && DW_SOVRN_PUBLISHER_ID.trim() !== "" &&
    !!settings && settings.affiliateLinks === true;
}

// True when the URL already carries an affiliate tag or is itself an affiliate redirect.
function dwHasAffiliateTag(url) {
  let u;
  try { u = new URL(String(url || "")); } catch { return true; } // unparseable: leave alone
  if (DW_AFFILIATE_HOSTS.test(u.hostname)) return true;
  if (/viglink|sovrn/i.test(u.hostname)) return true;
  for (const [k, v] of u.searchParams) {
    const key = k.toLowerCase();
    if (DW_AFFILIATE_PARAMS.has(key)) return true;
    if (key === "utm_source" && /affiliate/i.test(v)) return true;
    if (key === "utm_medium" && /affiliate/i.test(v)) return true;
  }
  // Some redirects carry the tag in the path or fragment.
  if (/[?&#](tag|aff_?id|irclickid|ranMID|sscid|cjevent|awc)=/i.test(u.href)) return true;
  return false;
}

// Real price benefit: current price is below the user's target, or below the
// previously seen price (a drop since the last check).
function dwHasPriceBenefit(item) {
  if (!item || typeof item !== "object") return false;
  const prices = (item.history || []).map(h => h && h.price).filter(p => isFinite(p) && p > 0);
  if (!prices.length) return false;
  const current = prices[prices.length - 1];
  const target = Number(item.targetPrice);
  if (isFinite(target) && target > 0 && current < target) return true;
  if (prices.length >= 2 && current < prices[prices.length - 2]) return true;
  return false;
}

function dwSovrnRedirect(url) {
  return "https://redirect.viglink.com/?key=" + encodeURIComponent(DW_SOVRN_PUBLISHER_ID.trim()) +
    "&u=" + encodeURIComponent(url);
}

// Decide the URL for an open action.
// source: "alert" (alert feed entry or alert notification) | "watch" (a watched
// item's Open button / tracked entry) | "plain" (template Open site, anything else).
// Only "alert" and "watch" opens of an item with a real price benefit are tagged,
// and only when the hook is active. Returns { url, tagged }.
function dwAffiliateOpenUrl(url, source, item, settings) {
  const plain = { url, tagged: false };
  if (!DW_AFFILIATE_ENABLED) return plain;
  if (!dwAffiliateActive(settings)) return plain;
  if (source !== "alert" && source !== "watch") return plain;
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return plain;
  if (!dwHasPriceBenefit(item)) return plain;
  if (dwHasAffiliateTag(url)) return plain;
  return { url: dwSovrnRedirect(url), tagged: true };
}

// Convenience for UI handlers: loads settings, opens nothing itself.
async function dwResolveOpenUrl(url, source, item) {
  if (!DW_AFFILIATE_ENABLED) return { url, tagged: false };
  let settings = null;
  try { settings = await dwLoadSettings(); } catch { settings = null; }
  return dwAffiliateOpenUrl(url, source, item, settings);
}

// Sneaker drop alert (0.9.3). Two modes, picked from what the user clicked:
// (a) listing/calendar page: the clicked element has no availability wording, so
//     watch it as text and alert when it starts containing the shoe name.
// (b) product page: the clicked element (or the selected size/colorway) reports
//     availability, so alert when it becomes available; the 0.9.0 variant-stock
//     check also alerts when the selected size/colorway comes back in stock.
// Watches from this template share the "Sneaker drop" group so several
// retailers for the same drop sit together. We alert, you buy.
function dwSneakerDropSetup(obs) {
  const o = obs || {};
  const avail = o.availability || dwAvailabilityFromText(o.text);
  const variantKnown = o.variantStock === "in" || o.variantStock === "out";
  if (avail || variantKnown)
    return { mode: "product", watchType: "availability", condition: { kind: "available" } };
  return { mode: "listing", watchType: "text", condition: { kind: "contains", text: "" } };
}
const DW_SNEAKER_DROP_GROUP = "Sneaker drop";

if (typeof module !== "undefined" && module.exports)
  module.exports = {
    DW_HISTORY_MAX, DW_SETTINGS_DEFAULT, DW_CHECK_FREQS,
    dwIdFor, dwParsePrice, dwMoney, dwStats, dwAlertReasons, dwSanitizeItems,
    dwSanitizeSettings, dwCapHistory, dwSafeImageUrl, dwExtractFromHtml,
    dwExtractDetailsFromHtml, dwAmazonHtmlPrice, dwJsonLdPrice, dwMetaPrice,
    dwVariantFromUrl, dwVariantWatchId, dwCleanShareUrl, dwIsTrackingParam,
    dwCopyText, dwShowToast, dwMergeExtraction, dwVisiblePriceFromHtml,
    dwStoreHtmlPrice, dwDetectStock, dwStockFromAvailability, dwDetectCoupon,
    dwParseCouponText, dwDealScore, dwDealScoreText, dwUnitPrice, dwUnitPriceText,
    dwCheckIntervalHours, dwIsDue, dwGroupItems, dwDropPercent, dwSortItems,
    dwCouponText, dwStockText, dwSanitizeCoupon,
    DW_WATCH_TYPES, DW_CONDITIONS, DW_ALERTS_MAX, DW_SES_DEFAULT,
    dwWatchId, dwSanitizeCondition, dwNormalizeText, dwUndoubleText, dwSinglePriceValue, dwSnapPriceElement, dwExtractNumber,
    dwAvailabilityFromText, dwInferWatchType, dwConditionText, dwEvaluateWatch,
    dwMakeAlert, dwCapAlerts, dwSesConfigured, dwSesSignRequest, dwSha256Hex, dwValidSesRegion,
    DW_ALERT_MODES, dwValidClock, dwClampPercent, dwSanitizeIgnorePatterns,
    dwApplyIgnorePatterns, dwPercentChange, dwNextCheckAt, dwWatchHealth,
    dwDiagnosticsText, dwInQuietHours, dwQuietEndsAt, dwDigestDueAt,
    dwShouldDeliverNow, dwDigestSummary, dwBulkApply, dwDashboardStats,
    dwExtractElementFromHtml, DW_TEMPLATES, dwSanitizeTemplate, dwTemplateById,
    dwAllTemplates, dwApplyTemplate, dwTemplateFromItem, dwTemplateBundle,
    dwParseTemplateBundle, dwExportBundle, dwParseImportBundle,
    dwSanitizePromo, dwParsePromoText, dwDetectPromo, dwEffectivePrice,
    dwPromoText, dwEffectivePriceText, DW_CATEGORY_NORMS, dwInferCategory,
    dwBreadcrumbsFromHtml, dwDealScoreV2, dwVariantStockFromHtml,
    dwHealthSummary, dwTemplateGallery, dwTemplateCategory,
    dwTemplateCategories, dwParseCsvRows, dwParseCompetitorImport,
    dwCompetitorImportItems,
    dwPinnedFirst, dwPinnedTemplatesFirst, dwSanitizePinnedTemplates, dwMigrateTemplateId, dwMigrateItemTemplateIds, DW_TEMPLATE_ID_MIGRATIONS, dwLoadPinnedTemplates, dwTogglePinnedTemplate,
    dwSneakerDropSetup, DW_SNEAKER_DROP_GROUP, dwDetectCurrency, dwPromoIsSignupOffer,
    DW_AFFILIATE_ENABLED, DW_SOVRN_PUBLISHER_ID, DW_AFFILIATE_TOOLTIP,
    dwAffiliateActive, dwHasAffiliateTag, dwHasPriceBenefit, dwAffiliateOpenUrl, dwResolveOpenUrl
  };
