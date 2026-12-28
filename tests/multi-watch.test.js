// Same-page multi-watch identity (0.8.5): two picks on one cart page must
// stay two watches; only identical fingerprints dedupe.
const test = require("node:test");
const assert = require("node:assert");
const m = require("../shared.js");

const CART = "https://www.amazon.com/gp/cart/view.html";

test("two price picks on same page get distinct ids", () => {
  const a = m.dwWatchId(CART, "#item1 .a-price", "price", "Collar Dots Collar Stays");
  const b = m.dwWatchId(CART, "#item2 .a-price", "price", "Slick Collar Support System");
  assert.notStrictEqual(a, b);
  assert.ok(a.startsWith(m.dwIdFor(CART) + "#dw:"));
});

test("identical fingerprint dedupes; context change separates", () => {
  const a = m.dwWatchId(CART, "#item1 .a-price", "price", "Collar Dots");
  assert.strictEqual(a, m.dwWatchId(CART, "#item1 .a-price", "price", "collar  dots"));
  assert.notStrictEqual(a, m.dwWatchId(CART, "#item1 .a-price", "price", "Other Product"));
});

test("no-selector page watch keeps legacy URL id (existing watches untouched)", () => {
  assert.strictEqual(m.dwWatchId(CART, null, "price"), m.dwIdFor(CART));
});

test("sanitize preserves contextTitle and scoped id", () => {
  const id = m.dwWatchId(CART, "#item1 .a-price", "price", "Collar Dots");
  const out = m.dwSanitizeItems({ [id]: {
    id, url: CART, title: "Collar Dots", contextTitle: "Collar Dots",
    selector: "#item1 .a-price", watchType: "price",
    history: [{ t: 1, price: 16.95 }]
  }});
  assert.strictEqual(out[id].contextTitle, "Collar Dots");
  assert.strictEqual(out[id].title, "Collar Dots");
});
