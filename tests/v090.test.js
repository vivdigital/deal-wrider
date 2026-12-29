const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const dw = require("../shared.js");
const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

// 4 promo effective price
test("promo: Zappos TAKE25 effective price", () => {
  const promo = dw.dwDetectPromo("<div>Extra 25% off with TAKE25 *Select styles only</div>");
  assert.equal(promo.percent, 25); assert.equal(promo.code, "TAKE25");
  assert.equal(dw.dwEffectivePrice(108.50, promo), 81.38);
  const item = { currency: "USD", promo, history: [{ t: 1, price: 108.50 }] };
  assert.match(dw.dwEffectivePriceText(item), /\$81\.38 effective/);
  assert.match(dw.dwPromoText(item), /TAKE25/);
});
test("promo: rejects unrelated percents, amount promos work", () => {
  assert.equal(dw.dwDetectPromo("<p>4.5 stars, 30% of reviewers recommend</p>"), null);
  assert.equal(dw.dwParsePromoText("Save an extra $10 with code SAVE10").amount, 10);
  assert.equal(dw.dwEffectivePrice(50, { amount: 10 }), 40);
  assert.equal(dw.dwEffectivePrice(50, null), 50);
});
test("promo: extraction details include promo", () => {
  const d = dw.dwExtractDetailsFromHtml(
    `<h1>Shoe</h1><span class="price">$108.50</span><div>Extra 25% off with TAKE25</div>`, "zappos.com");
  assert.equal(d.price, 108.50); assert.equal(d.promo.code, "TAKE25");
});

// 6 alert explainability
test("alerts explain why: effective target, lowest in days, variant restock", () => {
  const item = { currency: "USD", targetPrice: 90, variant: "Size 11",
    history: [{ t: Date.now() - 40 * 86400000, price: 120 }, { t: 2, price: 115 }, { t: 3, price: 110 }] };
  const promo = dw.dwParsePromoText("Extra 25% off with TAKE25");
  const reasons = dw.dwAlertReasons(item, 108.50, 108.50, { dropPercent: 10 }, 100,
    { promo, effectivePrice: 81.38, prevEffectivePrice: 108.50,
      prevVariantStock: "out", variantStock: "in" });
  assert.ok(reasons.some(r => /effective price \$81\.38 hit your target/.test(r)), reasons.join());
  assert.ok(reasons.some(r => /lowest in \d+ days/.test(r)), reasons.join());
  assert.ok(reasons.some(r => /variant \(Size 11\) is back in stock/.test(r)), reasons.join());
});

// 3 deal score v2
test("deal score v2 category-aware", () => {
  assert.equal(dw.dwInferCategory("Nike Vomero 18 running shoes", "zappos.com"), "shoes");
  assert.equal(dw.dwInferCategory("Samsung OLED TV 65", "bestbuy.com"), "tv");
  const shoe = { title: "Running shoes", history: [
    { t: 1, price: 155 }, { t: 2, price: 140 }, { t: 3, price: 108.50 }] };
  const v2 = dw.dwDealScoreV2(shoe);
  assert.equal(v2.category, "shoes");
  assert.ok(v2.score > 50 && v2.dropVsAvg > 15, JSON.stringify(v2));
  assert.match(dw.dwDealScoreText(shoe), /deal score \d+\/100/);
  const flat = { title: "TV", history: [{ t: 1, price: 500 }, { t: 2, price: 500 }] };
  assert.match(dw.dwDealScoreV2(flat).verdict, /not a deal/);
});

// 2 variant stock
test("variant stock from HTML selected control", () => {
  const html = `<button class="size selected sold-out" aria-selected="true">11</button>`;
  assert.equal(dw.dwVariantStockFromHtml(html, "11"), "out");
  assert.equal(dw.dwVariantStockFromHtml(`<p>Size 11 sold out</p>`, "Size 11"), "out");
  assert.equal(dw.dwVariantStockFromHtml(`<p>hello</p>`), null);
  const items = dw.dwSanitizeItems({ x: { url: "https://a.com/p", variantStock: "out",
    promo: { text: "Extra 25% off with TAKE25" }, category: "shoes",
    history: [{ t: 1, price: 10, variantStock: "out", effectivePrice: 7.5 }] } });
  const it = Object.values(items)[0];
  assert.equal(it.variantStock, "out"); assert.equal(it.promo.code, "TAKE25");
  assert.equal(it.history[0].effectivePrice, 7.5);
});

// 5 health
test("health: bot-walled + summary", () => {
  const now = Date.now();
  assert.equal(dw.dwWatchHealth({ failStreak: 1, lastError: "bot check" }, {}, now).status, "botwalled");
  assert.equal(dw.dwWatchHealth({ failStreak: 1, lastError: "HTTP 403" }, {}, now).status, "botwalled");
  const s = dw.dwHealthSummary([
    { id: "a", title: "A", failStreak: 3, lastError: "element not found — re-pick" },
    { id: "b", title: "B", failStreak: 0, lastSuccessAt: now, lastChecked: now },
    { id: "c", title: "C", paused: true }], {}, now);
  assert.equal(s.needsAttention.length, 1);
  assert.equal(s.counts.ok, 1); assert.equal(s.counts.paused, 1);
});

// 1 template gallery
test("template gallery search/category + curated additions", () => {
  assert.ok(dw.dwTemplateGallery([], "sneaker").some(t => t.id === "sneaker-variant-restock"));
  assert.ok(dw.dwTemplateGallery([], "", "Travel").every(t =>
    (t.category || dw.dwTemplateCategory(t)) === "Travel"));
  assert.ok(dw.dwTemplateCategories([]).includes("Shopping"));
  const bundle = dw.dwTemplateBundle(dw.dwAllTemplates([]));
  const parsed = dw.dwParseTemplateBundle(bundle);
  assert.ok(parsed.find(t => t.id === "promo-stack").category === "Shopping");
});

// 7 competitor import
test("competitor import CSV/ASIN/URLs", () => {
  const csv = 'Title,ASIN,Desired Price,Current Price\n"Nike Shoes, Red",B012345678,80,108.50\nOther,B087654321,50,60';
  const r = dw.dwCompetitorImportItems(csv, 1000);
  assert.equal(r.count, 2);
  const first = Object.values(r.items)[0];
  assert.equal(first.url, "https://www.amazon.com/dp/B012345678");
  assert.equal(first.targetPrice, 80);
  assert.equal(first.history[0].price, 108.50);
  const keepa = dw.dwParseCompetitorImport("Keepa export\nhttps://www.amazon.com/dp/B012345678?tag=aff-20");
  assert.equal(keepa.source, "Keepa");
  assert.ok(!keepa.drafts[0].url.includes("tag="));
  const bare = dw.dwCompetitorImportItems("B012345678\nhttps://www.zappos.com/p/x/product/1/color/2?affuid=abc");
  assert.equal(bare.count, 2);
  // imported no-price watch survives sanitize
  const clean = dw.dwSanitizeItems(bare.items);
  assert.equal(Object.keys(clean).length, 2);
});

// wiring
test("0.9.1 wiring present", () => {
  assert.match(read("dashboard.html"), /id="health"/);
  assert.match(read("dashboard.html"), /competitor-import/);
  assert.match(read("dashboard.html"), /import-templates-url/);
  assert.match(read("dashboard.js"), /dwHealthSummary/);
  assert.match(read("dashboard.js"), /dwCompetitorImportItems/);
  assert.match(read("background.js"), /variantStock/);
  assert.match(read("content.js"), /promoFromDom/);
  assert.equal(JSON.parse(read("manifest.json")).version, "0.9.1");
});
