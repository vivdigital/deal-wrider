// Selected-variant extraction (0.8.7): JSON-LD/meta describe the default
// variant; the visible DOM price/image for the selected variant must win,
// in the popup and in background HTML checks alike (no flip-flopping).
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  dwMergeExtraction, dwVisiblePriceFromHtml, dwExtractFromHtml,
  dwExtractDetailsFromHtml, dwVariantFromUrl, dwVariantWatchId,
  dwSanitizeItems, dwIdFor
} = require("../shared.js");

// Fayez's Zappos screenshot: selected white/blue/pink colorway $108.50 on
// screen; JSON-LD default (black) $126.00.
const zapposHtml = `
<html><head>
<script type="application/ld+json">
{"@type":"Product","name":"Vomero Plus","image":"https://example.com/black.jpg",
 "offers":{"@type":"Offer","price":"126.00","priceCurrency":"USD",
 "availability":"https://schema.org/InStock"}}
</script>
<meta property="og:image" content="https://example.com/black.jpg">
</head><body>
<h1>Nike Vomero 18</h1>
<div class="priceBlock">
  <span class="salePrice">$108.50</span>
  <span class="listPrice"><s>$155</s></span>
</div>
<div class="recommendations"><span class="price">$59.99</span></div>
</body></html>`;

describe("DOM vs JSON-LD conflict", () => {
  it("visible selected-variant price wins in HTML extraction", () => {
    assert.equal(dwVisiblePriceFromHtml(zapposHtml), 108.5);
    assert.equal(dwExtractFromHtml(zapposHtml, "www.zappos.com"), 108.5);
    const details = dwExtractDetailsFromHtml(zapposHtml, "www.zappos.com");
    assert.equal(details.price, 108.5);
    assert.equal(details.source, "page (selected variant)");
  });

  it("merge: DOM price/image/title win, structured fills gaps, label is honest", () => {
    const merged = dwMergeExtraction(
      { title: "Vomero Plus", price: 126, image: "https://example.com/black.jpg",
        currency: "USD", stock: "in", source: "structured data" },
      { title: "Nike Vomero 18", price: 108.5, image: "https://example.com/white-blue-pink.jpg",
        variant: "White/Black/Racer Blue", variantKey: "color=1133637", source: "page" });
    assert.equal(merged.price, 108.5);
    assert.equal(merged.image, "https://example.com/white-blue-pink.jpg");
    assert.equal(merged.title, "Nike Vomero 18");
    assert.equal(merged.stock, "in"); // gap filled from structured data
    assert.equal(merged.source, "page (selected variant)");
    // Target pre-fill in the popup is 90% of found.price: $97.65, not $113.40.
    assert.equal(Math.floor(merged.price * 0.9 * 100) / 100, 97.65);
  });

  it("same price: structured data kept, DOM image still preferred", () => {
    const merged = dwMergeExtraction(
      { title: "Shoe", price: 100, image: "https://example.com/default.jpg", source: "structured data" },
      { title: "Shoe", price: 100, image: "https://example.com/selected.jpg", source: "page" });
    assert.equal(merged.price, 100);
    assert.equal(merged.image, "https://example.com/selected.jpg");
    assert.equal(merged.source, "structured data");
  });

  it("structured-only and DOM-only still extract", () => {
    assert.equal(dwMergeExtraction({ price: 42, source: "structured data" }, null).price, 42);
    assert.equal(dwMergeExtraction(null, { price: 42, source: "page" }).price, 42);
    assert.equal(dwExtractFromHtml(
      `<script type="application/ld+json">{"@type":"Product","offers":{"price":"31.20"}}</script>`), 31.2);
  });

  it("struck/list prices and recommendation rails are not the visible price", () => {
    const html = `<h1>Shoe</h1><span class="listPrice">$155</span>
      <div class="carousel"><span class="price">$59.99</span></div>`;
    assert.equal(dwVisiblePriceFromHtml(html), null);
  });
});

describe("variant identity", () => {
  it("reads variant from URL params and Zappos-style color path", () => {
    assert.equal(dwVariantFromUrl("https://www.zappos.com/p/x/product/10020711/color/1133637").key,
      "color=1133637");
    assert.equal(dwVariantFromUrl("https://shop.example/p?color=red&size=10&utm_source=x").key,
      "color=red|size=10");
    assert.equal(dwVariantFromUrl("https://shop.example/p"), null);
  });

  it("URL-encoded variant keeps legacy id; DOM-only variant gets its own watch", () => {
    const zappos = "https://www.zappos.com/p/x/product/10020711/color/1133637";
    assert.equal(dwVariantWatchId(zappos, "color=1133637"), dwIdFor(zappos));
    const plain = "https://shop.example/shoe";
    const red = dwVariantWatchId(plain, "red · 10");
    const blue = dwVariantWatchId(plain, "blue · 10");
    assert.notEqual(red, blue);
    assert.notEqual(red, dwIdFor(plain));
    assert.equal(dwVariantWatchId(plain, null), dwIdFor(plain));
  });

  it("sanitize preserves variant and variant watch id", () => {
    const url = "https://shop.example/shoe";
    const id = dwVariantWatchId(url, "red · 10");
    const clean = dwSanitizeItems({ [id]: {
      id, url, host: "shop.example", title: "Shoe — Red", variant: "Red · 10",
      history: [{ t: 1, price: 108.5 }]
    } });
    assert.equal(clean[id].variant, "Red · 10");
  });
});

describe("wiring", () => {
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  it("content extract merges visible DOM over structured data", () => {
    const src = read("content.js");
    assert.match(src, /dwMergeExtraction\(fromJsonLd\(\) \|\| fromMeta\(\), fromVisibleDom\(\)\)/);
    assert.match(src, /mainProductImage/);
    assert.match(src, /selectedVariant/);
  });
  it("popup keys watches by variant and saves it", () => {
    const src = read("popup.js");
    assert.match(src, /dwVariantWatchId\(found\.url, found\.variantKey\)/);
    assert.match(src, /variant: found\.variant/);
  });
});
