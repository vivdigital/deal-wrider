// Clean share link (0.8.8): lean shareable product URL — tracking,
// affiliate, and session parameters stripped; variant and product
// identity preserved; rel=canonical as base with the selected variant
// re-applied when the canonical drops it.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dwCleanShareUrl, dwIsTrackingParam, dwSanitizeItems } =
  require("../shared.js");

describe("dwCleanShareUrl", () => {
  it("Zappos affiliate example: utm params gone, product+color path kept", () => {
    assert.equal(
      dwCleanShareUrl("https://www.zappos.com/p/mens-nike-vomero-18-white-black-racer-blue-atomic-pink/product/10020711/color/1133637?utm_source=RAN&utm_medium=affiliate"),
      "https://www.zappos.com/p/mens-nike-vomero-18-white-black-racer-blue-atomic-pink/product/10020711/color/1133637");
  });

  it("Zappos affuid example: affiliate uid gone, no query left", () => {
    assert.equal(
      dwCleanShareUrl("https://www.zappos.com/p/mens-nike-vomero-18-white-black-racer-blue-atomic-pink/product/10020711/color/1133637?affuid=6ff3b81e02f711f28ec0ea96277386070INT"),
      "https://www.zappos.com/p/mens-nike-vomero-18-white-black-racer-blue-atomic-pink/product/10020711/color/1133637");
    // Sibling affiliate-id spellings, variant params untouched.
    assert.equal(
      dwCleanShareUrl("https://shop.example/p?color=red&size=10&aff_id=1&affiliate_id=2&aff_uid=3&subid=4&sub_id5=5&affsub=6"),
      "https://shop.example/p?color=red&size=10");
  });

  it("strips click ids, ref, affiliate and session params", () => {
    assert.equal(
      dwCleanShareUrl("https://shop.example/p/shoe?fbclid=AbC&gclid=X&msclkid=Y&ref=hp&ref_=nav&ran=123&mid=456&raneaid=1&sscid=2&sessionid=zzz&sid=qq&phpsessid=pp&utm_campaign=sale"),
      "https://shop.example/p/shoe");
  });

  it("preserves variant and product-identity params", () => {
    assert.equal(
      dwCleanShareUrl("https://shop.example/p?color=red&size=10&sku=ABC-1&variant=wide&asin=B012345678&utm_source=x"),
      "https://shop.example/p?color=red&size=10&sku=ABC-1&variant=wide&asin=B012345678");
    // Unknown params are kept (they may be essential); tracking is a denylist.
    assert.equal(
      dwCleanShareUrl("https://shop.example/p?store=42&fulfillment=pickup&gclid=x"),
      "https://shop.example/p?store=42&fulfillment=pickup");
    // Lookalike names are not tracking: "range" is not RAN, "color" stays.
    assert.equal(dwIsTrackingParam("range"), false);
    assert.equal(dwIsTrackingParam("color"), false);
    assert.equal(dwIsTrackingParam("ran"), true);
    assert.equal(dwIsTrackingParam("utm_source"), true);
  });

  it("Amazon: affiliate/tag/search params gone, ASIN path kept", () => {
    assert.equal(
      dwCleanShareUrl("https://www.amazon.com/Some-Product/dp/B0HN6FKB31?tag=aff-20&linkCode=osi&th=1&psc=1&qid=123&sr=8-1&ref_=sr_1_1"),
      "https://www.amazon.com/Some-Product/dp/B0HN6FKB31?th=1&psc=1");
  });

  it("canonical is the base; dropped variant query params re-applied", () => {
    assert.equal(
      dwCleanShareUrl(
        "https://shop.example/p/shoe?color=red&size=10&utm_source=x",
        "https://shop.example/p/shoe"),
      "https://shop.example/p/shoe?color=red&size=10");
    // Canonical defaulting the variant: the selected one wins.
    assert.equal(
      dwCleanShareUrl(
        "https://shop.example/p/shoe?color=red",
        "https://shop.example/p/shoe?color=black"),
      "https://shop.example/p/shoe?color=red");
    // Canonical tracking params are stripped too.
    assert.equal(
      dwCleanShareUrl(
        "https://shop.example/p/shoe?color=red",
        "https://shop.example/p/shoe?utm_medium=email"),
      "https://shop.example/p/shoe?color=red");
  });

  it("canonical dropping the color path segment gets it re-appended", () => {
    assert.equal(
      dwCleanShareUrl(
        "https://www.zappos.com/p/shoe/product/10020711/color/1133637?utm_source=RAN",
        "https://www.zappos.com/p/shoe/product/10020711"),
      "https://www.zappos.com/p/shoe/product/10020711/color/1133637");
    // Canonical with the default color segment: selected color replaces it.
    assert.equal(
      dwCleanShareUrl(
        "https://www.zappos.com/p/shoe/product/10020711/color/1133637",
        "https://www.zappos.com/p/shoe/product/10020711/color/999"),
      "https://www.zappos.com/p/shoe/product/10020711/color/1133637");
  });

  it("canonical dropping the ASIN keeps the exact Amazon product", () => {
    assert.equal(
      dwCleanShareUrl(
        "https://www.amazon.com/dp/B0HN6FKB31?tag=aff-20",
        "https://www.amazon.com/gp/product/B0HN6FKB31"),
      "https://www.amazon.com/gp/product/B0HN6FKB31");
    assert.equal(
      dwCleanShareUrl(
        "https://www.amazon.com/dp/B0HN6FKB31?tag=aff-20",
        "https://www.amazon.com/s?k=chair"),
      "https://www.amazon.com/dp/B0HN6FKB31");
  });

  it("relative canonical resolves; broken canonical is ignored", () => {
    assert.equal(
      dwCleanShareUrl("https://shop.example/p/shoe?color=red&utm_source=x", "/p/shoe"),
      "https://shop.example/p/shoe?color=red");
    assert.equal(
      dwCleanShareUrl("https://shop.example/p/shoe?utm_source=x", "ht!tp://[bad"),
      "https://shop.example/p/shoe");
    assert.equal(
      dwCleanShareUrl("https://shop.example/p/shoe?utm_source=x", "javascript:alert(1)"),
      "https://shop.example/p/shoe");
  });

  it("credentials and text-fragment stripped; invalid input returned as-is", () => {
    assert.equal(
      dwCleanShareUrl("https://user:pass@shop.example/p/shoe#:~:text=hello"),
      "https://shop.example/p/shoe");
    assert.equal(dwCleanShareUrl("not a url"), "not a url");
    assert.equal(dwCleanShareUrl("chrome://extensions"), "chrome://extensions");
  });

  it("sanitize preserves canonicalUrl for dashboard cards", () => {
    const url = "https://www.zappos.com/p/shoe/product/1/color/2?utm_source=RAN";
    const clean = dwSanitizeItems({ x: {
      id: "x", url, host: "www.zappos.com", title: "Shoe",
      canonicalUrl: "https://www.zappos.com/p/shoe/product/1",
      history: [{ t: 1, price: 108.5 }]
    } });
    const item = Object.values(clean)[0];
    assert.equal(item.canonicalUrl, "https://www.zappos.com/p/shoe/product/1");
    assert.equal(dwCleanShareUrl(item.url, item.canonicalUrl),
      "https://www.zappos.com/p/shoe/product/1/color/2");
  });
});

describe("clean-link wiring", () => {
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  it("popup This product tab has Copy clean link + toast", () => {
    assert.match(read("popup.html"), /id="copy-clean-link"[^>]*>Copy clean link</);
    assert.match(read("popup.html"), /id="dw-toast"/);
    const src = read("popup.js");
    assert.match(src, /dwCleanShareUrl\(found\.url, found\.canonicalUrl\)/);
    assert.match(src, /"Clean link copied"/);
    assert.match(src, /canonicalUrl: found\.canonicalUrl/);
  });
  it("dashboard watch card has Copy clean link", () => {
    const src = read("dashboard.js");
    assert.match(src, /copyLink\.textContent = "Copy clean link"/);
    assert.match(src, /dwCleanShareUrl\(item\.url, item\.canonicalUrl\)/);
    assert.match(src, /"Clean link copied"/);
    assert.match(read("dashboard.html"), /id="dw-toast"/);
  });
  it("content captures rel=canonical; background saves it", () => {
    assert.match(read("content.js"), /link\[rel~="canonical"\]\[href\]/);
    assert.match(read("content.js"), /canonicalUrl: canonicalUrl\(\)/);
    assert.match(read("background.js"), /validPickUrl\(p\.canonicalUrl\)/);
  });
  it("toast styled in both pages, no text-shadow", () => {
    for (const f of ["popup.css", "dashboard.css"]) {
      assert.match(read(f), /\.dw-toast\.show/);
      assert.ok(!/text-shadow/.test(read(f)), f);
    }
  });
});
