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
  const m = String(text).replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return isFinite(v) && v > 0 ? v : null;
}
function dwMoney(v) {
  return v == null ? "—" : "$" + Number(v).toFixed(2);
}
function dwStats(item) {
  const prices = item.history.map(h => h.price);
  if (!prices.length) return null;
  const current = prices[prices.length - 1];
  const low = Math.min(...prices), high = Math.max(...prices);
  const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
  const cheaperThan = Math.round(100 * prices.filter(p => p > current).length / prices.length);
  return { current, low, high, avg, cheaperThan, points: prices.length };
}
