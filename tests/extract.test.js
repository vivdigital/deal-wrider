const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dwExtractFromHtml, dwAmazonHtmlPrice } = require("../shared.js");

const amazonPage = `
<html><body>
  <span class="a-price a-text-price" data-a-strike="true">
    <span class="a-offscreen">$49.99</span>
  </span>
  <div id="corePrice_feature_div">
    <span class="a-price aok-align-center reinventPricePriceToPayMargin priceToPay">
      <span class="a-offscreen">$19.99</span>
      <span aria-hidden="true">$19.99</span>
    </span>
  </div>
  <div class="sponsored">
    <span class="a-price"><span class="a-offscreen">$9.99</span></span>
  </div>
</body></html>
`;

describe("Amazon HTML extraction", () => {
  it("reads the buybox price, not a struck list price or recommendation", () => {
    assert.equal(dwAmazonHtmlPrice(amazonPage), 19.99);
    assert.equal(dwExtractFromHtml(amazonPage), 19.99);
  });

  it("does not fall back to the first .a-offscreen on the page", () => {
    const loose = `
      <span class="a-offscreen">$49.99</span>
      <div class="recommendations"><span class="a-offscreen">$9.99</span></div>
    `;
    assert.equal(dwAmazonHtmlPrice(loose), null);
    assert.equal(dwExtractFromHtml(loose), null);
  });

  it("reads corePriceDisplay_desktop_feature_div when that is the buybox", () => {
    const html = `
      <span class="a-offscreen">$80.00</span>
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-offscreen">$24.50</span>
      </div>
    `;
    assert.equal(dwAmazonHtmlPrice(html), 24.5);
  });
});

describe("generic HTML extraction", () => {
  it("prefers JSON-LD product offers", () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Product","name":"Lamp","offers":{"@type":"Offer","price":"31.20","availability":"https://schema.org/InStock"}}
      </script>
      <meta property="product:price:amount" content="99.00">
    `;
    assert.equal(dwExtractFromHtml(html), 31.2);
  });

  it("reads product meta tags when JSON-LD is absent", () => {
    const html = `<meta property="og:price:amount" content="14.00">`;
    assert.equal(dwExtractFromHtml(html), 14);
  });

  it("skips out-of-stock JSON-LD offers", () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Product","offers":[
          {"price":"5.00","availability":"https://schema.org/OutOfStock"},
          {"price":"18.00","availability":"https://schema.org/InStock"}
        ]}
      </script>
    `;
    assert.equal(dwExtractFromHtml(html), 18);
  });
});
