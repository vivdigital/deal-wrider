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

// Review fixes (0.8.5): truncated titles read back doubled; a picked price
// element missing in the live tab must not fall back to the page-wide price.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

test("doubled context title collapses to one copy", () => {
  assert.strictEqual(m.dwUndoubleText("Collar Dots Collar StaysCollar Dots Collar Stays"), "Collar Dots Collar Stays");
  assert.strictEqual(m.dwUndoubleText("Slick Collar Support System"), "Slick Collar Support System");
  assert.strictEqual(m.dwUndoubleText("Bora Bora"), "Bora Bora");
  assert.ok(read("content.js").includes("dwUndoubleText(dwNormalizeText("));
});

function loadBackground({ selectorFound, pagePrice }) {
  const sent = [];
  const ev = () => ({ addListener() {} });
  const chrome = {
    storage: { local: { get: async () => ({}), set: async () => {}, setAccessLevel: async () => {} } },
    alarms: { clear: async () => {}, create() {}, onAlarm: ev() },
    runtime: { id: "ext", onInstalled: ev(), onStartup: ev(), onMessage: ev(), getURL: p => p },
    tabs: {
      create: async () => ({ id: 9, status: "complete" }), update: async () => {}, remove: async () => {},
      get: async () => ({ status: "complete" }), onUpdated: { addListener() {}, removeListener() {} },
      sendMessage: async (id, msg) => {
        sent.push(msg.type);
        if (msg.type === "dw-extract-selector") return selectorFound;
        return pagePrice != null ? { host: "www.amazon.com", price: pagePrice } : null;
      }
    },
    notifications: { create() {}, onClicked: ev() },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} }
  };
  const sb = { chrome, console, URL, TextEncoder, TextDecoder, crypto: globalThis.crypto,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)), clearTimeout,
    fetch: async () => ({ ok: true, status: 200, text: async () => "<html><body>cart</body></html>" }),
    module: { exports: {} }, importScripts() {} };
  vm.createContext(sb);
  vm.runInContext(read("shared.js"), sb);
  vm.runInContext(read("background.js"), sb);
  return { api: sb.module.exports, sent };
}

const cartItem = { url: CART, host: "www.amazon.com",
  selector: "div.sc-list-item:nth-of-type(1) > span.a-price", watchType: "price" };

test("picked price missing in live tab does not record the page-wide price", async () => {
  const { api, sent } = loadBackground({ selectorFound: null, pagePrice: 36.90 });
  const res = await api.checkItem(cartItem);
  assert.strictEqual(res.ok, false);
  assert.notStrictEqual(res.price, 36.90);
  assert.ok(!sent.includes("dw-extract"), "no page-wide fallback for a picked element");
});

test("picked price found in live tab reads that element", async () => {
  const { api } = loadBackground({ selectorFound: { host: "www.amazon.com", price: 16.95, text: "$16.95" }, pagePrice: 36.90 });
  const res = await api.checkItem(cartItem);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.price, 16.95);
});

test("plain price watch without selector still uses the page price in the live tab", async () => {
  const { api, sent } = loadBackground({ selectorFound: null, pagePrice: 36.90 });
  const res = await api.checkItem({ url: CART, host: "www.amazon.com" });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.price, 36.90);
  assert.deepStrictEqual(sent, ["dw-extract"]);
});
