const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  dwDetectStock, dwStockFromAvailability, dwDetectCoupon, dwParseCouponText,
  dwDealScore, dwDealScoreText, dwUnitPrice, dwCheckIntervalHours, dwIsDue,
  dwGroupItems, dwSortItems, dwSanitizeItems, dwStoreHtmlPrice,
  dwExtractDetailsFromHtml
} = require("../shared.js");

describe("stock detection", () => {
  it("reads schema.org availability", () => {
    assert.equal(dwStockFromAvailability("https://schema.org/InStock"), "in");
    assert.equal(dwStockFromAvailability("https://schema.org/OutOfStock"), "out");
    assert.equal(dwStockFromAvailability(""), null);
    assert.equal(dwDetectStock('<script>{"availability":"https://schema.org/OutOfStock"}</script>'), "out");
  });
  it("reads out-of-stock text and never guesses", () => {
    assert.equal(dwDetectStock("<p>Currently unavailable.</p>"), "out");
    assert.equal(dwDetectStock("<p>Some product description.</p>"), null);
  });
});

describe("coupon detection", () => {
  it("parses Amazon clippable coupons", () => {
    const html = '<span id="couponText">Save an extra 15% with coupon</span>';
    const c = dwDetectCoupon(html);
    assert.equal(c.percent, 15);
    assert.match(c.text, /15%/);
  });
  it("parses dollar coupons and rejects non-coupons", () => {
    assert.equal(dwParseCouponText("Clip the $5.00 coupon").amount, 5);
    assert.equal(dwParseCouponText("Free shipping"), null);
    assert.equal(dwDetectCoupon("<p>No deals here</p>"), null);
  });
});

describe("deal score and unit price", () => {
  const item = { currency: "USD", unitCount: 12, unitLabel: "roll",
    history: [{ t: 1, price: 24 }, { t: 2, price: 20 }, { t: 3, price: 12 }] };
  it("scores cheaper-than share of checks", () => {
    assert.equal(dwDealScore(item), 67);
    assert.match(dwDealScoreText(item), /deal score \d+\/100/); // v2 category-aware text
    assert.equal(dwDealScore({ history: [{ t: 1, price: 5 }] }), null);
  });
  it("computes price per unit", () => {
    assert.equal(dwUnitPrice(item), 1);
    assert.equal(dwUnitPrice({ history: [{ t: 1, price: 5 }] }), null);
  });
});

describe("per-item check frequency", () => {
  const settings = { checkHours: 6 };
  it("hot is hourly, sleepy daily, normal uses global", () => {
    assert.equal(dwCheckIntervalHours({ checkFreq: "hot" }, settings), 1);
    assert.equal(dwCheckIntervalHours({ checkFreq: "sleepy" }, settings), 24);
    assert.equal(dwCheckIntervalHours({ checkFreq: "normal" }, settings), 6);
    assert.equal(dwCheckIntervalHours({}, settings), 6);
  });
  it("due only after interval", () => {
    const now = 100 * 3600 * 1000;
    assert.equal(dwIsDue({ checkFreq: "hot", lastChecked: now - 2 * 3600e3 }, settings, now), true);
    assert.equal(dwIsDue({ checkFreq: "sleepy", lastChecked: now - 2 * 3600e3 }, settings, now), false);
  });
});

describe("grouping and sorting", () => {
  const a = { id: "a", group: "Towels", targetPrice: 10, lastChecked: 5,
    history: [{ t: 1, price: 20 }, { t: 2, price: 15 }] };
  const b = { id: "b", group: "Towels", targetPrice: 10, lastChecked: 9,
    history: [{ t: 1, price: 20 }, { t: 2, price: 11 }] };
  const c = { id: "c", history: [{ t: 1, price: 8 }] };
  it("groups by name and highlights cheapest", () => {
    const { groups, ungrouped } = dwGroupItems([a, b, c]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].cheapestId, "b");
    const out = { ...b, id: "b", stock: "out" };
    const stocked = dwGroupItems([a, out, c]);
    assert.equal(stocked.groups[0].cheapestId, "a");
    const bothOut = dwGroupItems([{ ...a, stock: "out" }, out]);
    assert.equal(bothOut.groups[0].cheapestId, "b");
    assert.equal(ungrouped.length, 1);
  });
  it("sorts by drop, target closeness, recency", () => {
    assert.equal(dwSortItems([a, b], "drop")[0].id, "b");
    assert.equal(dwSortItems([a, b], "target")[0].id, "b");
    assert.equal(dwSortItems([a, b], "recent")[0].id, "b");
  });
});

describe("sanitize new fields", () => {
  it("keeps valid stock/coupon/freq/group/unit, drops junk", () => {
    const clean = dwSanitizeItems({ x: {
      url: "https://shop.example/p", title: "W", history: [{ t: 1, price: 9, stock: "out" }],
      stock: "in", coupon: { text: "Save 10% with coupon" }, checkFreq: "hot",
      unitCount: 4, unitLabel: "pack", group: " Widgets "
    }, y: {
      url: "https://shop.example/q", title: "V", history: [{ t: 1, price: 9 }],
      stock: "maybe", checkFreq: "warp", unitCount: -1
    }});
    const [x, y] = Object.values(clean);
    assert.equal(x.stock, "in"); assert.equal(x.coupon.percent, 10);
    assert.equal(x.checkFreq, "hot"); assert.equal(x.group, "Widgets");
    assert.equal(x.history[0].stock, "out");
    assert.equal(y.stock, null); assert.equal(y.checkFreq, "normal"); assert.equal(y.unitCount, null);
  });
});

describe("store HTML patterns + details", () => {
  it("reads Costco/Kohl's style prices by host", () => {
    assert.equal(dwStoreHtmlPrice('<div class="price">$19.99</div>', "www.costco.com"), 19.99);
    assert.equal(dwStoreHtmlPrice('<span class="pdp-price">$24.50</span>', "www.kohls.com"), 24.5);
    assert.equal(dwStoreHtmlPrice('<div class="price">$19.99</div>', "example.com"), null);
  });
  it("extracts price, stock, coupon together", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","offers":{"price":"30.00","availability":"https://schema.org/InStock"}}</script>
      <span id="couponText">Save an extra 20% with coupon</span>`;
    const d = dwExtractDetailsFromHtml(html, "www.amazon.com");
    assert.equal(d.price, 30); assert.equal(d.stock, "in"); assert.equal(d.coupon.percent, 20);
  });
});
