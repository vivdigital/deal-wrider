// Deal Wrider content script: extract product info from the live page,
// and let the user click a price manually when extraction fails.
(() => {
  "use strict";

  function text(sel) {
    const el = document.querySelector(sel);
    return el ? el.textContent.trim() : null;
  }
  function attr(sel, name) {
    const el = document.querySelector(sel);
    return el ? el.getAttribute(name) : null;
  }

  function fromJsonLd() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(script.textContent);
        const nodes = Array.isArray(data) ? data : (data["@graph"] || [data]);
        for (const node of nodes) {
          if (!node || !/Product/i.test(node["@type"] || "")) continue;
          const offerList = Array.isArray(node.offers) ? node.offers : [node.offers];
          const offers = offerList.find(o => o && !/OutOfStock/i.test(o.availability || "") &&
            !/UsedCondition/i.test(o.itemCondition || "") && (o.price ?? o.lowPrice) != null);
          const price = offers && (offers.price ?? offers.lowPrice);
          if (price != null) {
            return {
              title: node.name || document.title,
              price: dwParsePrice(price),
              image: Array.isArray(node.image) ? node.image[0] : (node.image && node.image.url) || node.image || null,
              currency: (offers && offers.priceCurrency) || "USD",
              source: "structured data"
            };
          }
        }
      } catch { /* keep looking */ }
    }
    return null;
  }

  const ADAPTERS = [
    { host: /(^|\.)amazon\./, title: "#productTitle",
      price: ["#corePrice_feature_div .a-offscreen", "#priceblock_ourprice", "#priceblock_dealprice", ".a-price .a-offscreen"],
      image: "#landingImage", coupon: ".couponBadge, #couponText, .promoPriceBlockMessage" },
    { host: /(^|\.)walmart\.com$/, title: "h1",
      price: ["[itemprop='price']", "[data-testid='price-wrap'] span"],
      image: "img[data-testid='hero-image']", coupon: null },
    { host: /(^|\.)target\.com$/, title: "h1",
      price: ["[data-test='product-price']", "[data-test='current-price']"],
      image: "img[data-test='@web/ProductCardImage']", coupon: null },
    { host: /(^|\.)bestbuy\.com$/, title: ".sku-title h1, h1",
      price: [".priceView-customer-price span", "[data-testid='customer-price'] span"],
      image: ".primary-image", coupon: null },
    { host: /(^|\.)macys\.com$/, title: "h1",
      price: ["[data-auto='main-price']", ".price .discount"],
      image: "img[data-auto='main-image']", coupon: null },
    { host: /(^|\.)ebay\.com$/, title: ".x-item-title__mainTitle, h1",
      price: [".x-price-primary span", "#prcIsum"],
      image: "#icImg", coupon: null },
    { host: /(^|\.)wayfair\.com$/, title: "h1",
      price: ["[data-enzyme-id='PriceDisplay']", ".PriceDisplay"],
      image: "img[data-enzyme-id='ImageComponent']", coupon: null },
  ];

  function fromAdapter() {
    const a = ADAPTERS.find(x => x.host.test(location.hostname));
    if (!a) return null;
    let price = null;
    for (const sel of a.price) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const raw = el.getAttribute("content") || el.textContent;
      const v = dwParsePrice(raw);
      if (v) { price = v; break; }
    }
    if (price == null) return null;
    const img = a.image && document.querySelector(a.image);
    return {
      title: text(a.title) || document.title,
      price,
      image: img ? (img.currentSrc || img.src) : null,
      currency: "USD",
      coupon: a.coupon ? !!document.querySelector(a.coupon) : false,
      source: "store adapter"
    };
  }

  function fromMeta() {
    const price = attr('meta[property="product:price:amount"]', "content") ||
                  attr('meta[property="og:price:amount"]', "content") ||
                  attr('[itemprop="price"]', "content");
    if (!price) return null;
    return {
      title: attr('meta[property="og:title"]', "content") || document.title,
      price: dwParsePrice(price),
      image: attr('meta[property="og:image"]', "content"),
      currency: attr('meta[property="product:price:currency"]', "content") || "USD",
      source: "meta tags"
    };
  }

  function extract() {
    // Visible store price first: structured data can be stale or a different variant.
    const found = fromAdapter() || fromJsonLd() || fromMeta();
    if (!found || !(found.price > 0)) return null;
    return { ...found, url: location.href, host: location.hostname };
  }

  // Manual price picker: highlight on hover, click to capture.
  let picking = false;
  function startPicker(sendResponse) {
    if (picking) return;
    picking = true;
    const banner = document.createElement("div");
    banner.textContent = "Deal Wrider: click the price on the page (Esc to cancel)";
    banner.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0a0a10;color:#fff;border:1px solid #ff3131;border-radius:8px;padding:8px 14px;font:14px sans-serif";
    document.body.appendChild(banner);
    let last = null;
    const over = e => {
      if (last) last.style.outline = "";
      last = e.target;
      last.style.outline = "2px solid #ff3131";
    };
    const cleanup = () => {
      picking = false;
      banner.remove();
      if (last) last.style.outline = "";
      document.removeEventListener("mouseover", over, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
    const click = e => {
      e.preventDefault(); e.stopPropagation();
      const el = e.target;
      const raw = el.textContent || "";
      const price = dwParsePrice(raw);
      const selector = el.id ? "#" + CSS.escape(el.id)
        : el.className && typeof el.className === "string"
          ? el.tagName.toLowerCase() + "." + el.className.trim().split(/\s+/).map(c => CSS.escape(c)).join(".")
          : el.tagName.toLowerCase();
      cleanup();
      if (!price) { sendResponse(null); return; }
      // Popup is closed during picking, so save the tracked item directly.
      // Same id the popup uses, so manual + automatic tracking never duplicate.
      const id = dwIdFor(location.href);
      chrome.storage.local.get("dwItems").then(({ dwItems }) => {
        const items = dwItems || {};
        if (items[id]) {
          items[id].selector = selector;
          items[id].lastChecked = Date.now();
          const hist = items[id].history || (items[id].history = []);
          if (!hist.length || hist[hist.length - 1].price !== price)
            hist.push({ t: Date.now(), price });
          chrome.storage.local.set({ dwItems: items });
          banner.textContent = "Deal Wrider: already tracking, updated to $" + price.toFixed(2);
          banner.style.borderColor = "#4ade80";
          document.body.appendChild(banner);
          setTimeout(() => banner.remove(), 2500);
        } else {
          items[id] = {
            id, url: location.href, host: location.hostname, title: document.title,
            image: null, currency: "USD", selector,
            targetPrice: Math.floor(price * 0.9 * 100) / 100,
            addedAt: Date.now(), lastChecked: Date.now(), lastError: null,
            history: [{ t: Date.now(), price }]
          };
          chrome.storage.local.set({ dwItems: items });
          banner.textContent = "Deal Wrider: tracking at $" + price.toFixed(2);
          banner.style.borderColor = "#4ade80";
          document.body.appendChild(banner);
          setTimeout(() => banner.remove(), 2500);
        }
        sendResponse({ price });
      });
    };
    const key = e => { if (e.key === "Escape") { cleanup(); sendResponse(null); } };
    document.addEventListener("mouseover", over, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "dw-extract") { sendResponse(extract()); return false; }
    if (msg.type === "dw-pick") { startPicker(sendResponse); return true; }
    if (msg.type === "dw-extract-selector" && msg.selector) {
      try {
        const el = document.querySelector(msg.selector);
        const price = el ? dwParsePrice(el.getAttribute("content") || el.textContent) : null;
        sendResponse(price ? { price, url: location.href, host: location.hostname, source: "your picked price" } : null);
      } catch { sendResponse(null); }
      return false;
    }
    return false;
  });
})();
