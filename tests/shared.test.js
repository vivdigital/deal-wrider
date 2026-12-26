const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  dwParsePrice, dwMoney, dwAlertReasons, dwSanitizeItems, dwSanitizeSettings,
  dwCapHistory, dwSafeImageUrl, dwIdFor, DW_HISTORY_MAX
} = require("../shared.js");

describe("dwParsePrice", () => {
  it("parses US dollar amounts and prefers the last $ price", () => {
    assert.equal(dwParsePrice("$29.99"), 29.99);
    assert.equal(dwParsePrice("was $49.99, now $29.99"), 29.99);
    assert.equal(dwParsePrice("1,234.56"), 1234.56);
  });
  it("parses decimal-comma prices", () => {
    assert.equal(dwParsePrice("29,99"), 29.99);
    assert.equal(dwParsePrice("1.234,56"), 1234.56);
  });
  it("returns null for empty or non-positive values", () => {
    assert.equal(dwParsePrice(null), null);
    assert.equal(dwParsePrice("free"), null);
    assert.equal(dwParsePrice(0), null);
  });
});
describe("dwMoney", () => {
  it("formats using stored currency, defaults USD", () => {
    assert.equal(dwMoney(29.99, "EUR"), "€29.99");
    assert.equal(dwMoney(10), "$10.00");
    assert.equal(dwMoney(null), "—");
  });
});
describe("dwAlertReasons", () => {
  const settings = { dropPercent: 10, notifications: true };
  it("target alert only on crossing", () => {
    const item = { targetPrice: 20, currency: "USD", history: [{ price: 25 }, { price: 22 }, { price: 19 }] };
    assert.ok(dwAlertReasons(item, 22, 19, settings, 22).includes("hit your target of $20.00"));
    assert.ok(!dwAlertReasons(item, 19, 18, settings, 19).some(r => r.startsWith("hit your target")));
  });
});
describe("dwSanitizeItems", () => {
  const base = { url: "https://shop.example/p/1", host: "shop.example", title: "Widget", history: [{ t: 1, price: 12.5 }] };
  it("drops bad urls/history and non-http images", () => {
    const clean = dwSanitizeItems({ a: base, b: { ...base, url: "javascript:alert(1)" }, c: { ...base, history: [] } });
    assert.equal(Object.keys(clean).length, 1);
    assert.equal(Object.values(dwSanitizeItems({ a: { ...base, image: "data:image/png;base64,aaa" } }))[0].image, null);
  });
  it("caps history", () => {
    const history = Array.from({ length: DW_HISTORY_MAX + 25 }, (_, i) => ({ t: i + 1, price: 10 + i }));
    assert.equal(Object.values(dwSanitizeItems({ a: { ...base, history } }))[0].history.length, DW_HISTORY_MAX);
  });
});
describe("helpers", () => {
  it("caps, validates, strips tracking params, sanitizes settings", () => {
    assert.equal(dwCapHistory(Array.from({ length: DW_HISTORY_MAX + 3 }, (_, i) => ({ t: i, price: 1 }))).length, DW_HISTORY_MAX);
    assert.equal(dwSafeImageUrl("ftp://img.example/a.jpg"), null);
    assert.equal(dwIdFor("https://www.amazon.com/dp/B00?tag=foo&utm_source=x&th=1"), "https://www.amazon.com/dp/B00?th=1");
    assert.deepEqual(dwSanitizeSettings({ checkHours: 0, dropPercent: 200, notifications: "yes" }),
      { checkHours: 1, dropPercent: 90, notifications: true, alertMode: 'instant', quietEnabled: false, quietStart: '22:00', quietEnd: '07:00', vacationMode: false, onboarded: false });
  });
});
