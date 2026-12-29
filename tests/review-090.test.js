// Forge review fixes for 0.9.0 (PR #13).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dw = require("../shared.js");
const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("clean link ignores a canonical on a different site", () => {
  assert.equal(dw.dwCleanShareUrl("https://shop.example/p?color=red&utm_source=x", "https://evil.example/phish"),
    "https://shop.example/p?color=red");
  // www vs bare host is the same site.
  assert.equal(dw.dwCleanShareUrl("https://www.shop.example/p/shoe?color=red", "https://shop.example/p/shoe"),
    "https://shop.example/p/shoe?color=red");
});

test("affiliate ids are stripped without touching variant params", () => {
  assert.equal(dw.dwCleanShareUrl("https://www.zappos.com/p/x/product/1/color/2?affuid=abc"),
    "https://www.zappos.com/p/x/product/1/color/2");
  assert.equal(dw.dwCleanShareUrl("https://shop.example/p?AFFUID=1&size=10&affsub=2"),
    "https://shop.example/p?size=10");
});

test("competitor import only treats real ASIN shapes as ASINs", () => {
  assert.equal(dw.dwParseCompetitorImport("hello world ABCDEFGHIJ").drafts.length, 0);
  assert.equal(dw.dwParseCompetitorImport("B012345678").drafts[0].url, "https://www.amazon.com/dp/B012345678");
  const csv = "Title,ASIN\nSOMEPRODUCTX,B087654321";
  const d = dw.dwParseCompetitorImport(csv).drafts;
  assert.equal(d.length, 1);
  assert.equal(d[0].url, "https://www.amazon.com/dp/B087654321");
});

test("variant stock: a selected, available variant reads as in stock", () => {
  assert.equal(dw.dwVariantStockFromHtml('<button class="size selected" aria-selected="true">11</button>'), "in");
  assert.equal(dw.dwVariantStockFromHtml('<button class="size selected sold-out" aria-selected="true">11</button>'), "out");
  const src = read("content.js");
  assert.match(src, /return sawSelected \? "in" : null;/);
});

test("popup keeps an existing 0.8.6 page watch when a DOM-only variant is detected", () => {
  const src = read("popup.js");
  assert.match(src, /const legacyId = dwIdFor\(found\.url\);/);
  const url = "https://shop.example/shoe";
  const variantId = dw.dwVariantWatchId(url, "red · 10");
  assert.notEqual(variantId, dw.dwIdFor(url));
});

test("background records and judges promo-only effective price changes", () => {
  const src = read("background.js");
  assert.match(src, /changedPrice \|\| stale \|\| effChanged/);
  assert.match(src, /if \(changedPrice \|\| effChanged\)/);
});

test("0.8.6 price watches survive the 0.9.0 sanitizer unchanged", () => {
  const url = "https://shop.example/p?id=7";
  const id = dw.dwIdFor(url);
  const clean = dw.dwSanitizeItems({ [id]: { id, url, title: "Old watch", targetPrice: 9,
    history: [{ t: 1, price: 12 }, { t: 2, price: 10 }] } });
  assert.equal(clean[id].targetPrice, 9);
  assert.deepEqual(clean[id].history.map(h => h.price), [12, 10]);
  assert.equal(clean[id].promo, null);
});

test("README in the package has no retailer keyword list", () => {
  assert.ok(!/Walmart|Wayfair|Macy|Best Buy|Kohl/.test(read("README.md")));
});
