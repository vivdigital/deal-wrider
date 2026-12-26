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
  function stockFromDom() {
    const avail = attr('[itemprop="availability"]', "href") ||
      attr('[itemprop="availability"]', "content") ||
      attr('link[itemprop="availability"]', "href");
    const fromMeta = dwStockFromAvailability(avail);
    if (fromMeta) return fromMeta;
    const body = (document.body && document.body.innerText || "").slice(0, 30000);
    if (/\b(currently unavailable|out of stock|sold out|not available online|temporarily out of stock)\b/i.test(body))
      return "out";
    if (document.querySelector("#add-to-cart-button, [data-test='shipItButton'], [data-testid='add-to-cart-button']") ||
        /\b(in stock|add to cart|add to bag)\b/i.test(body)) return "in";
    return null;
  }
  function couponFromDom(adapter) {
    const selectors = [
      "#couponText", ".couponBadge", ".promoPriceBlockMessage",
      "[class*='coupon' i]", "[data-testid*='coupon' i]"
    ];
    if (adapter && adapter.coupon) selectors.unshift(adapter.coupon);
    for (const sel of selectors) {
      try {
        for (const el of document.querySelectorAll(sel)) {
          const coupon = dwParseCouponText(el.textContent);
          if (coupon && (coupon.percent || coupon.amount || /clip/i.test(coupon.text))) return coupon;
        }
      } catch { /* bad selector */ }
    }
    const body = (document.body && document.body.innerText || "").slice(0, 30000);
    const m = body.match(/(?:clip(?:ped)?\s+(?:the\s+)?coupon[^\n]{0,60}|save\s+(?:an\s+extra\s+)?(?:\$[\d.,]+|\d+(?:\.\d+)?%)[^\n]{0,40}coupon[^\n]{0,20})/i);
    return m ? dwParseCouponText(m[0]) : null;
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
            !/UsedCondition/i.test(o.itemCondition || "") && (o.price ?? o.lowPrice) != null) ||
            offerList.find(o => o && (o.price ?? o.lowPrice) != null);
          const price = offers && (offers.price ?? offers.lowPrice);
          if (price != null) {
            return {
              title: node.name || document.title,
              price: dwParsePrice(price),
              image: Array.isArray(node.image) ? node.image[0] : (node.image && node.image.url) || node.image || null,
              currency: (offers && offers.priceCurrency) || "USD",
              stock: dwStockFromAvailability(offers && offers.availability),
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
      price: ["#corePrice_feature_div .a-offscreen", "#corePriceDisplay_desktop_feature_div .a-offscreen",
              "#priceblock_ourprice", "#priceblock_dealprice", "#apex_desktop .a-price .a-offscreen"],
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
    { host: /(^|\.)costco\.com$/, title: "h1",
      price: ["[automation-id='productPriceOutput']", ".price .value", "[itemprop='price']", ".your-price .value"],
      image: "#productImage, img[automation-id='productImage']", coupon: "[class*='coupon' i]" },
    { host: /(^|\.)bjs\.com$/, title: "h1",
      price: ["[data-testid='price']", ".price-value", "[itemprop='price']", ".product-price"],
      image: "img[data-testid='product-image'], .product-image img", coupon: "[class*='coupon' i]" },
    { host: /(^|\.)kohls\.com$/, title: "h1",
      price: [".pdp-price .price-value", "[data-testid='pdp-price']", ".sale-price", "[itemprop='price']"],
      image: ".pdp-image img, img[data-testid='pdp-image']", coupon: "[class*='coupon' i], [class*='promo' i]" },
    { host: /(^|\.)homedepot\.com$/, title: "h1",
      price: ["[data-testid='price-simple']", ".price-format__main-price", "[itemprop='price']"],
      image: "img[data-testid='product-image'], #mainImage", coupon: "[class*='coupon' i]" },
    { host: /(^|\.)lowes\.com$/, title: "h1",
      price: ["[data-testid='price']", ".price-value", "[itemprop='price']", "[class*='Price' i]"],
      image: "img[data-testid='product-image'], .product-image img", coupon: "[class*='coupon' i]" },
  ];
  function adapterForHost() {
    return ADAPTERS.find(x => x.host.test(location.hostname)) || null;
  }
  function fromAdapter() {
    const a = adapterForHost();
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
      coupon: couponFromDom(a),
      stock: stockFromDom(),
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
    const found = fromAdapter() || fromJsonLd() || fromMeta();
    if (!found || !(found.price > 0)) return null;
    return {
      ...found,
      stock: found.stock || stockFromDom(),
      coupon: found.coupon || couponFromDom(adapterForHost()),
      url: location.href, host: location.hostname
    };
  }
  function uniqueSelector(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.id) {
      const byId = "#" + CSS.escape(el.id);
      try { if (document.querySelectorAll(byId).length === 1) return byId; } catch { /* invalid */ }
    }
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 8) {
      if (node.id) { parts.unshift("#" + CSS.escape(node.id)); break; }
      let part = node.tagName.toLowerCase();
      const classes = [...node.classList]
        .filter(c => c && !/^(hover|active|focus|selected)$/i.test(c)).slice(0, 3);
      if (classes.length) part += "." + classes.map(c => CSS.escape(c)).join(".");
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter(c => c.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      const sel = parts.join(" > ");
      try { if (document.querySelectorAll(sel).length === 1) return sel; } catch { /* keep walking */ }
      node = parent;
    }
    return parts.join(" > ") || el.tagName.toLowerCase();
  }
  function showBanner(text, color) {
    const banner = document.createElement("div");
    banner.setAttribute("data-dw-banner", "1");
    banner.textContent = text;
    banner.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0a0a10;color:#fff;border:1px solid " +
      (color || "#ff3131") + ";border-radius:8px;padding:8px 14px;font:14px sans-serif";
    document.body.appendChild(banner);
    return banner;
  }
  let picking = false;
  function startPicker(sendResponse) {
    if (picking) return;
    picking = true;
    const banner = showBanner("Deal Wrider: click the price on the page (Esc to cancel)");
    let last = null, lastOutline = "";
    const restoreOutline = () => {
      if (last) last.style.outline = lastOutline;
      last = null; lastOutline = "";
    };
    const over = e => {
      if (!(e.target instanceof Element) || e.target === last) return;
      restoreOutline();
      last = e.target; lastOutline = last.style.outline;
      last.style.outline = "2px solid #ff3131";
    };
    const out = e => { if (last && e.target === last) restoreOutline(); };
    const cleanup = () => {
      picking = false; banner.remove(); restoreOutline();
      document.removeEventListener("mouseover", over, true);
      document.removeEventListener("mouseout", out, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
    const click = e => {
      e.preventDefault(); e.stopPropagation();
      const el = e.target;
      const raw = (el && (el.getAttribute && el.getAttribute("content") || el.textContent)) || "";
      const price = dwParsePrice(raw);
      if (!price) {
        banner.textContent = "Deal Wrider: no price found there — click the price itself (Esc to cancel)";
        return;
      }
      const selector = uniqueSelector(el);
      const stock = stockFromDom();
      const coupon = couponFromDom(adapterForHost());
      cleanup();
      const id = dwIdFor(location.href);
      chrome.storage.local.get("dwItems").then(({ dwItems }) => {
        const items = dwItems || {};
        const currency = (items[id] && items[id].currency) || "USD";
        const point = { t: Date.now(), price };
        if (stock) point.stock = stock;
        if (coupon) point.coupon = coupon;
        if (items[id]) {
          items[id].selector = selector;
          items[id].lastChecked = Date.now();
          items[id].stock = stock; items[id].coupon = coupon;
          const hist = items[id].history || (items[id].history = []);
          if (!hist.length || hist[hist.length - 1].price !== price) hist.push(point);
          items[id].history = dwCapHistory(hist);
          chrome.storage.local.set({ dwItems: items });
          const done = showBanner("Deal Wrider: already tracking, updated to " + dwMoney(price, currency), "#4ade80");
          setTimeout(() => done.remove(), 2500);
        } else {
          items[id] = {
            id, url: location.href, host: location.hostname, title: document.title,
            image: null, currency: "USD", selector,
            targetPrice: Math.floor(price * 0.9 * 100) / 100,
            addedAt: Date.now(), lastChecked: Date.now(), lastError: null,
            stock, coupon, checkFreq: "normal", unitCount: null, unitLabel: null, group: null,
            paused: false, ignorePatterns: [], tolerancePercent: null,
            minChangePercent: null, failStreak: 0, lastCheckMs: null,
            lastMethod: null, lastSuccessAt: Date.now(), templateId: null,
            history: [point]
          };
          chrome.storage.local.set({ dwItems: items });
          const done = showBanner("Deal Wrider: tracking at " + dwMoney(price, "USD"), "#4ade80");
          setTimeout(() => done.remove(), 2500);
        }
        sendResponse({ price, stock, coupon });
      });
    };
    const key = e => { if (e.key === "Escape") { cleanup(); sendResponse(null); } };
    document.addEventListener("mouseover", over, true);
    document.addEventListener("mouseout", out, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
  }

  function elementObservation(el) {
    const raw = (el.getAttribute && (el.getAttribute("content") || el.getAttribute("aria-label"))) ||
      el.innerText || el.textContent || "";
    const snapshot = dwNormalizeText(raw);
    const disabled = !!(el.disabled || el.getAttribute("aria-disabled") === "true" ||
      el.classList && el.classList.contains("disabled"));
    let availability = dwAvailabilityFromText(snapshot);
    if (!availability && /^(button|a)$/i.test(el.tagName))
      availability = disabled ? "out" : "in";
    return { text: snapshot, value: dwExtractNumber(snapshot),
      price: dwParsePrice(snapshot), availability, disabled,
      tag: el.tagName.toLowerCase() };
  }
  let pickingWatch = false;
  function startWatchPicker(sendResponse, preset) {
    if (pickingWatch || picking) return;
    pickingWatch = true;
    const banner = showBanner(preset && preset.pickPrompt
      ? "Deal Wrider — " + (preset.name || "template") + ": " + preset.pickPrompt + " (Esc to cancel)"
      : "Deal Wrider: click anything to watch it — a price, date, button, or text (Esc to cancel)");
    let last = null, lastOutline = "";
    const restore = () => { if (last) last.style.outline = lastOutline; last = null; lastOutline = ""; };
    const over = e => {
      if (!(e.target instanceof Element) || e.target === last) return;
      restore(); last = e.target; lastOutline = last.style.outline;
      last.style.outline = "2px solid #ff3131";
    };
    const out = e => { if (last && e.target === last) restore(); };
    const cleanup = () => {
      pickingWatch = false; banner.remove(); restore();
      document.removeEventListener("mouseover", over, true);
      document.removeEventListener("mouseout", out, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
    const click = e => {
      e.preventDefault(); e.stopPropagation();
      const el = e.target;
      const obs = elementObservation(el);
      if (!obs.text) {
        banner.textContent = "Deal Wrider: no readable text there — click the words, number, or button itself (Esc to cancel)";
        return;
      }
      const selector = uniqueSelector(el);
      const watchType = (preset && preset.watchType) || dwInferWatchType(obs.text);
      cleanup();
      if (preset && preset.repickId) {
        chrome.storage.local.get("dwItems").then(({ dwItems }) => {
          const items = dwItems || {};
          const item = items[preset.repickId];
          if (!item) { sendResponse({ ok: false, error: "watch no longer exists" }); return; }
          const now = Date.now();
          item.selector = selector;
          item.snapshot = obs.text; item.value = obs.value;
          item.elementTag = obs.tag;
          item.lastChecked = now; item.lastSuccessAt = now;
          item.lastError = null; item.failStreak = 0; item.pendingSnapshot = null;
          if (obs.availability) item.stock = obs.availability;
          const point = { t: now, text: obs.text.slice(0, 500) };
          if (obs.value != null) point.value = obs.value;
          if (item.watchType === "price" && obs.price) point.price = obs.price;
          item.history = dwCapHistory([...(item.history || []), point]);
          chrome.storage.local.set({ dwItems: items });
          const done = showBanner("Deal Wrider: element re-picked — watch healthy again", "#4ade80");
          setTimeout(() => done.remove(), 3000);
          sendResponse({ ok: true, id: item.id, repicked: true });
        });
        return;
      }
      const id = dwWatchId(location.href, selector, watchType);
      chrome.storage.local.get("dwItems").then(({ dwItems }) => {
        const items = dwItems || {};
        const now = Date.now();
        const point = { t: now, text: obs.text.slice(0, 500) };
        if (obs.value != null) point.value = obs.value;
        if (watchType === "price" && obs.price) point.price = obs.price;
        if (obs.availability) point.stock = obs.availability;
        if (items[id]) {
          items[id].snapshot = obs.text; items[id].value = obs.value;
          items[id].lastChecked = now; items[id].lastError = null;
          items[id].failStreak = 0; items[id].lastSuccessAt = now;
          const done = showBanner("Deal Wrider: already watching that — snapshot updated", "#4ade80");
          setTimeout(() => done.remove(), 2500);
        } else {
          items[id] = {
            id, url: location.href, host: location.hostname,
            title: (document.title + " — " + obs.text.slice(0, 60)).slice(0, 300),
            image: null, currency: "USD", selector,
            targetPrice: watchType === "price" && obs.price
              ? Math.floor(obs.price * 0.9 * 100) / 100 : null,
            addedAt: now, lastChecked: now, lastError: null,
            stock: obs.availability, coupon: null,
            checkFreq: (preset && preset.checkFreq) || "normal",
            unitCount: null, unitLabel: null, group: null,
            watchType,
            condition: dwSanitizeCondition(preset && preset.condition, watchType),
            snapshot: obs.text, value: obs.value,
            confirmChange: preset ? preset.confirmChange === true : watchType === "text",
            templateId: (preset && preset.id) || null,
            paused: false, ignorePatterns: [], tolerancePercent: null,
            minChangePercent: null, failStreak: 0, lastCheckMs: null,
            lastMethod: null, lastSuccessAt: now,
            pendingSnapshot: null, elementTag: obs.tag,
            history: [point]
          };
          const done = showBanner("Deal Wrider: watching — " + dwConditionText(items[id]), "#4ade80");
          setTimeout(() => done.remove(), 3000);
        }
        chrome.storage.local.set({ dwItems: items });
        sendResponse({ ok: true, id, watchType });
      });
    };
    const key = e => { if (e.key === "Escape") { cleanup(); sendResponse(null); } };
    document.addEventListener("mouseover", over, true);
    document.addEventListener("mouseout", out, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
  }
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "dw-extract") { sendResponse(extract()); return false; }
    if (msg.type === "dw-pick") { startPicker(sendResponse); return true; }
    if (msg.type === "dw-pick-watch") { startWatchPicker(sendResponse, msg.preset || null); return true; }
    if (msg.type === "dw-extract-selector" && msg.selector) {
      try {
        const el = document.querySelector(msg.selector);
        if (!el) { sendResponse(null); return false; }
        const obs = elementObservation(el);
        sendResponse({
          price: obs.price, text: obs.text, value: obs.value,
          availability: obs.availability, disabled: obs.disabled, tag: obs.tag,
          url: location.href, host: location.hostname,
          stock: stockFromDom(), coupon: couponFromDom(adapterForHost()),
          source: "your picked element"
        });
      } catch { sendResponse(null); }
      return false;
    }
    return false;
  });
})();
