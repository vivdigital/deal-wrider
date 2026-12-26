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

  it("parses decimal-comma prices instead of dropping the fraction", () => {
    assert.equal(dwParsePrice("29,99"), 29.99);
    assert.equal(dwParsePrice("29,99 €"), 29.99);
    assert.equal(dwParsePrice("€29,99"), 29.99);
    assert.equal(dwParsePrice("1.234,56"), 1234.56);
  });

  it("returns null for empty or non-positive values", () => {
    assert.equal(dwParsePrice(null), null);
    assert.equal(dwParsePrice(""), null);
    assert.equal(dwParsePrice("free"), null);
    assert.equal(dwParsePrice(0), null);
  });
});

describe("dwMoney", () => {
  it("formats using the stored currency", () => {
    assert.equal(dwMoney(29.99, "USD"), "$29.99");
    assert.equal(dwMoney(29.99, "EUR"), "€29.99");
    assert.equal(dwMoney(null, "EUR"), "—");
  });

  it("defaults to USD when currency is missing", () => {
    assert.equal(dwMoney(10), "$10.00");
  });
});

describe("dwAlertReasons", () => {
  const settings = { dropPercent: 10, notifications: true };

  it("fires a target alert only when crossing the target", () => {
    const item = { targetPrice: 20, currency: "USD", history: [{ price: 25 }, { price: 22 }, { price: 19 }] };
    const crossed = dwAlertReasons(item, 22, 19, settings, 22);
    assert.ok(crossed.includes("hit your target of $20.00"));
    const stillBelow = dwAlertReasons(item, 19, 18, settings, 19);
    assert.ok(!stillBelow.some(r => r.startsWith("hit your target")));
  });

  it("reports a percent drop and a new tracked low", () => {
    const item = { currency: "EUR", history: [{ price: 40 }, { price: 38 }, { price: 30 }] };
    const reasons = dwAlertReasons(item, 38, 30, settings, 38);
    assert.ok(reasons.some(r => r.includes("dropped 21%")));
    assert.ok(reasons.includes("new tracked low"));
    assert.ok(reasons.some(r => r.includes("€")));
  });
});

describe("dwSanitizeItems", () => {
  const base = {
    url: "https://shop.example/p/1",
    host: "shop.example",
    title: "Widget",
    history: [{ t: 1, price: 12.5 }]
  };

  it("keeps valid http(s) items and drops javascript: or missing history", () => {
    const clean = dwSanitizeItems({
      a: base,
      b: { ...base, url: "javascript:alert(1)" },
      c: { ...base, history: [] }
    });
    assert.equal(Object.keys(clean).length, 1);
    assert.equal(Object.values(clean)[0].title, "Widget");
  });

  it("accepts only http(s) image URLs", () => {
    const ok = dwSanitizeItems({ a: { ...base, image: "https://cdn.example/x.png" } });
    const bad = dwSanitizeItems({ a: { ...base, image: "javascript:alert(1)" } });
    const data = dwSanitizeItems({ a: { ...base, image: "data:image/png;base64,aaa" } });
    assert.equal(Object.values(ok)[0].image, "https://cdn.example/x.png");
    assert.equal(Object.values(bad)[0].image, null);
    assert.equal(Object.values(data)[0].image, null);
  });

  it("ignores a non-string host and derives hostname from the URL", () => {
    const clean = dwSanitizeItems({ a: { ...base, host: { evil: true } } });
    assert.equal(Object.values(clean)[0].host, "shop.example");
  });

  it("caps imported history length", () => {
    const history = Array.from({ length: DW_HISTORY_MAX + 25 }, (_, i) => ({ t: i + 1, price: 10 + i }));
    const clean = dwSanitizeItems({ a: { ...base, history } });
    assert.equal(Object.values(clean)[0].history.length, DW_HISTORY_MAX);
    assert.equal(Object.values(clean)[0].history[0].t, 26);
  });
});

describe("helpers", () => {
  it("caps history to the configured maximum", () => {
    const history = Array.from({ length: DW_HISTORY_MAX + 3 }, (_, i) => ({ t: i, price: 1 }));
    assert.equal(dwCapHistory(history).length, DW_HISTORY_MAX);
  });

  it("validates image URLs and strips tracking params from ids", () => {
    assert.equal(dwSafeImageUrl("http://img.example/a.jpg"), "http://img.example/a.jpg");
    assert.equal(dwSafeImageUrl("ftp://img.example/a.jpg"), null);
    assert.equal(
      dwIdFor("https://www.amazon.com/dp/B00?tag=foo&utm_source=x&th=1"),
      "https://www.amazon.com/dp/B00?th=1"
    );
  });

  it("sanitizes imported settings into allowed ranges", () => {
    const clean = dwSanitizeSettings({ checkHours: 0, dropPercent: 200, notifications: "yes" });
    assert.equal(clean.checkHours, 1);
    assert.equal(clean.dropPercent, 90);
    assert.equal(clean.notifications, true);
    assert.deepEqual(clean, {
      checkHours: 1, dropPercent: 90, notifications: true, alertMode: "instant", quietEnabled: false,
      quietStart: "22:00", quietEnd: "07:00", vacationMode: false, onboarded: false
    });
  });
});
