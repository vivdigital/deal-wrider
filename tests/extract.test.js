const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dwExtractFromHtml, dwAmazonHtmlPrice } = require("../shared.js");

const amazonPage = `<html><body>
  <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">$49.99</span></span>
  <div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$19.99</span></span></div>
  <div class="sponsored"><span class="a-offscreen">$9.99</span></div>
</body></html>`;

describe("Amazon HTML extraction", () => {
  it("reads buybox, not list/sponsored", () => {
    assert.equal(dwAmazonHtmlPrice(amazonPage), 19.99);
    assert.equal(dwExtractFromHtml(amazonPage), 19.99);
  });
  it("does not fall back to first .a-offscreen", () => {
    const loose = `<span class="a-offscreen">$49.99</span><div><span class="a-offscreen">$9.99</span></div>`;
    assert.equal(dwAmazonHtmlPrice(loose), null);
  });
});
describe("generic HTML extraction", () => {
  it("prefers JSON-LD, skips out-of-stock offers", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","offers":[
      {"price":"5.00","availability":"https://schema.org/OutOfStock"},
      {"price":"18.00","availability":"https://schema.org/InStock"}]}</script>`;
    assert.equal(dwExtractFromHtml(html), 18);
  });
  it("reads meta price", () => {
    assert.equal(dwExtractFromHtml(`<meta property="og:price:amount" content="14.00">`), 14);
  });
});
