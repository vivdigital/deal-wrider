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
  function promoFromDom() {
    const els = document.querySelectorAll(
      "[class*='promo' i], [class*='coupon' i], [data-testid*='promo' i], [id*='promo' i]");
    const priceEl = document.querySelector("[itemprop='price'], .a-price, [class*='price' i], [data-testid*='price' i]");
    for (const el of els) {
      if (!isVisibleEl(el)) continue;
      const text = el.innerText || el.textContent || "";
      if (dwPromoIsSignupOffer(text)) continue;
      if (priceEl && el !== priceEl && !priceEl.contains(el) && !el.contains(priceEl)) {
        const a = priceEl.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        const dist = Math.abs(a.top - b.top) + Math.abs(a.left - b.left) / 2;
        if (dist > 700) continue;
      }
      const promo = dwParsePromoText(text);
      if (promo && (promo.percent || promo.amount)) return promo;
    }
    const body = (document.body && document.body.innerText || "").slice(0, 30000);
    return dwDetectPromo(body);
  }
  function variantStockFromDom() {
    let sawSelected = false;
    const sels = '[role="radio"][aria-checked="true"], [role="option"][aria-selected="true"], ' +
      'input[type="radio"]:checked, [class*="selected" i]';
    for (const el of document.querySelectorAll(sels)) {
      const group = el.closest && el.closest('[class*="color" i],[class*="size" i],[class*="variant" i],[class*="swatch" i]');
      if (!group) continue;
      const hay = ((el.className || "") + " " + (el.getAttribute("aria-label") || "") +
        " " + (el.textContent || "")).toLowerCase();
      if (el.disabled || el.getAttribute("aria-disabled") === "true" ||
          /sold-?out|unavailable|out.of.stock|notify me/.test(hay)) return "out";
      sawSelected = true;
    }
    // A selected variant control with no sold-out marker means it is
    // available, so an out -> in restock of *your* variant can be seen.
    return sawSelected ? "in" : null;
  }
  function categoryFromDom(title) {
    const crumbs = [...document.querySelectorAll(
      '[class*="breadcrumb" i] a, [aria-label*="breadcrumb" i] a, nav[aria-label*="breadcrumb" i]')]
      .map(el => el.textContent.trim()).filter(Boolean);
    return dwInferCategory(title || document.title, location.hostname, crumbs);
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

  function isVisibleEl(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
  }
  function selectedVariant() {
    const fromUrl = dwVariantFromUrl(location.href);
    const labels = [];
    const seen = new Set();
    const push = raw => {
      const t = dwNormalizeText(raw || "");
      if (t && t.length >= 2 && t.length <= 80 && !seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase()); labels.push(t);
      }
    };
    // Selected swatch/size controls only: checked radios, aria-selected
    // options, and .selected elements inside a color/size/variant group.
    const cands = document.querySelectorAll(
      '[role="radio"][aria-checked="true"], [role="option"][aria-selected="true"], ' +
      'input[type="radio"]:checked, [aria-pressed="true"][class*="swatch" i]');
    for (const el of cands) {
      const group = el.closest('[class*="color" i],[class*="size" i],[class*="variant" i],[class*="swatch" i],[aria-label*="color" i],[aria-label*="size" i]');
      if (!group && el.tagName !== "INPUT") continue;
      const labelEl = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      push(el.getAttribute("aria-label") || el.getAttribute("title") ||
        (labelEl && labelEl.textContent) || el.value || el.textContent);
    }
    for (const el of document.querySelectorAll('[class*="selected" i]')) {
      const group = el.closest('[class*="color" i],[class*="size" i],[class*="swatch" i]');
      if (!group || !isVisibleEl(el)) continue;
      const img = el.querySelector && el.querySelector("img[alt]");
      push(el.getAttribute("aria-label") || el.getAttribute("title") ||
        (img && img.getAttribute("alt")) || el.textContent);
      if (labels.length >= 3) break;
    }
    const label = labels.slice(0, 3).join(" · ") || null;
    if (!label && !fromUrl) return null;
    return {
      label,
      key: (fromUrl ? fromUrl.key + "|" : "") +
        (label ? label.toLowerCase() : ""),
      inUrl: !!fromUrl
    };
  }
  function mainProductImage(title) {
    let best = null;
    for (const img of document.querySelectorAll("img")) {
      const src = img.currentSrc || img.src;
      if (!src || !/^https?:/i.test(src) || !isVisibleEl(img)) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 180 || r.height < 180) continue; // swatches/thumbs/icons
      const hay = ((img.className || "") + " " + (img.id || "") + " " +
        (img.getAttribute("alt") || "")).toLowerCase();
      if (/(logo|icon|sprite|avatar|badge)/.test(hay)) continue;
      let score = Math.min(r.width * r.height, 900000) / 10000;
      if (/(product|hero|main|gallery|zoom)/.test(hay)) score += 40;
      if (title && img.alt && title.toLowerCase().includes(
        img.alt.toLowerCase().slice(0, 24))) score += 20;
      if (r.top < innerHeight) score += 15;
      if (!best || score > best.score) best = { src, score };
    }
    return best ? best.src : null;
  }
  function fromVisibleDom() {
    const h1 = document.querySelector("h1");
    const title = (h1 && dwNormalizeText(h1.innerText || h1.textContent)) || null;
    const h1Rect = h1 && h1.getBoundingClientRect();
    let best = null;
    const els = document.querySelectorAll(
      '[itemprop="price"], [class*="price" i], [id*="price" i], ' +
      '[data-testid*="price" i], [data-test*="price" i]');
    for (const el of els) {
      if (!isVisibleEl(el)) continue;
      if (el.closest("header, footer, nav, aside")) continue;
      const hay = ((el.className || "") + " " + (el.id || "") + " " +
        (el.getAttribute("aria-label") || "")).toLowerCase();
      if (/(list|msrp|retail|was|original|rrp|compare|strike|recommend|carousel|related|similar|sponsored)/.test(hay)) continue;
      if (/^(s|del|strike)$/i.test(el.tagName)) continue;
      const cs = getComputedStyle(el);
      if (/line-through/.test(cs.textDecorationLine || cs.textDecoration || "")) continue;
      const raw = el.getAttribute("content") || el.innerText || el.textContent || "";
      const value = dwSinglePriceValue(raw) ||
        (dwCleanPriceText(raw).length <= 24 ? dwParsePrice(raw) : null);
      if (!value) continue;
      const r = el.getBoundingClientRect();
      let score = parseFloat(cs.fontSize) || 14;
      if (el.getAttribute("itemprop") === "price") score += 30;
      if (/(sale|current|now|final|special|deal|offer)/.test(hay)) score += 20;
      if (h1Rect) {
        const dist = Math.abs(r.top - h1Rect.top) + Math.abs(r.left - h1Rect.left) / 2;
        score += Math.max(0, 40 - dist / 25);
      }
      if (r.top >= 0 && r.top < innerHeight) score += 10;
      if (!best || score > best.score) best = { el, value, score };
    }
    if (!best) return null;
    const variant = selectedVariant();
    return {
      title: title || document.title,
      price: best.value,
      image: mainProductImage(title),
      currency: "USD",
      variant: variant && variant.label,
      variantKey: variant && variant.key,
      // Variant not encoded in the URL: pin checks to this element so a
      // reopened page showing the default variant cannot flip the price.
      selector: variant && !variant.inUrl ? uniqueSelector(best.el) : null,
      source: "page"
    };
  }
  function canonicalUrl() {
    const link = document.querySelector('link[rel~="canonical"][href]');
    if (!link) return null;
    try {
      const u = new URL(link.getAttribute("href"), location.href);
      return /^https?:$/.test(u.protocol) ? u.href : null;
    } catch { return null; }
  }
  function extract() {
    const adapter = fromAdapter();
    // Adapter prices are already read from the visible DOM. Otherwise the
    // visible selected-variant price wins over JSON-LD/meta defaults.
    const found = adapter ||
      dwMergeExtraction(fromJsonLd() || fromMeta(), fromVisibleDom());
    if (!found || !(found.price > 0)) return null;
    const variant = found.variantKey ? null : selectedVariant();
    const variantLabel = found.variant || (variant && variant.label) || null;
    let title = found.title || document.title;
    if (variantLabel && !title.toLowerCase().includes(variantLabel.toLowerCase()))
      title = title + " — " + variantLabel;
    return {
      ...found,
      title,
      variant: variantLabel,
      variantKey: found.variantKey || (variant && variant.key) || null,
      stock: found.stock || stockFromDom(),
      coupon: found.coupon || couponFromDom(adapterForHost()),
      promo: found.promo || promoFromDom(),
      variantStock: found.variantStock || variantStockFromDom(),
      category: found.category || categoryFromDom(title),
      url: location.href, host: location.hostname,
      canonicalUrl: canonicalUrl()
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
  function contextTitleFor(el) {
    // Nearest heading/link text around the picked element (cart rows, cards)
    // so same-page watches get distinct titles and fingerprints.
    let node = el;
    for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
      const cand = node.querySelector &&
        node.querySelector("h1,h2,h3,h4,[class*=title i] a,a[class*=title i]");
      const text = cand && dwUndoubleText(dwNormalizeText(cand.innerText || cand.textContent || ""));
      if (text && text.length >= 4 && !/^\$?[\d.,]+$/.test(text)) return text.slice(0, 300);
      const label = node.getAttribute && (node.getAttribute("aria-label") || node.getAttribute("title"));
      if (label && dwNormalizeText(label).length >= 4) return dwNormalizeText(label).slice(0, 300);
    }
    return null;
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
      if (!(e.target instanceof Element)) return;
      // Highlight the whole price when hovering one piece of a split price.
      const target = dwSnapPriceElement(e.target);
      if (target === last) return;
      restoreOutline();
      last = target; lastOutline = last.style.outline;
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
      // Split price (symbol / whole / decimal / cents in separate spans):
      // use the enclosing full-price container so the price and selector
      // are the same whichever piece was clicked.
      const el = e.target instanceof Element ? dwSnapPriceElement(e.target) : e.target;
      const raw = (el && (el.getAttribute && el.getAttribute("content") || el.textContent)) || "";
      const price = dwParsePrice(raw);
      if (!price) {
        banner.textContent = "Deal Wrider: no price found there — click the price itself (Esc to cancel)";
        return;
      }
      const selector = uniqueSelector(el);
      const contextTitle = contextTitleFor(el);
      const stock = stockFromDom();
      const coupon = couponFromDom(adapterForHost());
      cleanup();
      const id = dwWatchId(location.href, selector, "price", contextTitle);
      // Storage is restricted to trusted extension pages, so the background
      // service worker saves the pick.
      chrome.runtime.sendMessage({
        type: "dw-picked-price",
        pick: { id, url: location.href, host: location.hostname, title: document.title,
          canonicalUrl: canonicalUrl(),
          selector, contextTitle, price, stock, coupon,
          currency: dwDetectCurrency((document.querySelector('meta[property="product:price:currency"], meta[property="og:price:currency"]') || {}).content || "") ||
            dwDetectCurrency((document.body && document.body.innerText || "").slice(0, 4000)) || "USD",
          promo: promoFromDom(), variantStock: variantStockFromDom(),
          category: categoryFromDom() }
      }).then(res => {
        if (!res || !res.ok) throw new Error((res && res.error) || "save failed");
        const done = res.existing
          ? showBanner("Deal Wrider: already tracking, updated to " + dwMoney(price, res.currency || "USD"), "#4ade80")
          : showBanner("Deal Wrider: tracking at " + dwMoney(price, "USD"), "#4ade80");
        setTimeout(() => done.remove(), 2500);
        sendResponse({ price, stock, coupon });
      }).catch(() => {
        const fail = showBanner("Deal Wrider: could not save this pick — try again", "#f87171");
        setTimeout(() => fail.remove(), 3000);
        sendResponse(null);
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
      const contextTitle = contextTitleFor(el);
      const watchType = (preset && preset.watchType) || dwInferWatchType(obs.text);
      let shoeName = null;
      if (preset && preset.id === "sneaker-drop" && !(preset && preset.repickId)) {
        const setup = dwSneakerDropSetup({ text: obs.text, availability: obs.availability,
          variantStock: variantStockFromDom() });
        if (setup.mode === "listing") {
          const answer = window.prompt("Which shoe should this release list watch for?");
          if (answer && answer.trim()) shoeName = answer.trim().slice(0, 200);
        }
      }
      cleanup();
      if (preset && preset.repickId) {
        chrome.runtime.sendMessage({
          type: "dw-repick-watch",
          pick: { repickId: preset.repickId, selector, obs }
        }).then(res => {
          if (!res || !res.ok) {
            sendResponse({ ok: false, error: (res && res.error) || "watch no longer exists" });
            return;
          }
          const done = showBanner("Deal Wrider: element re-picked — watch healthy again", "#4ade80");
          setTimeout(() => done.remove(), 3000);
          sendResponse({ ok: true, id: res.id, repicked: true });
        }).catch(() => sendResponse({ ok: false, error: "could not save" }));
        return;
      }
      const id = dwWatchId(location.href, selector, watchType, contextTitle);
      chrome.runtime.sendMessage({
        type: "dw-picked-watch",
        pick: { id, url: location.href, host: location.hostname, title: document.title,
          canonicalUrl: canonicalUrl(),
          selector, contextTitle, watchType, obs,
          variantStock: variantStockFromDom(),
          shoeName,
          currency: dwDetectCurrency(obs.text) ||
            dwDetectCurrency((document.querySelector('meta[property="product:price:currency"], meta[property="og:price:currency"]') || {}).content || "") ||
            dwDetectCurrency((document.body && document.body.innerText || "").slice(0, 4000)) || "USD",
          preset: preset ? { id: preset.id || null, condition: preset.condition || null,
            checkFreq: preset.checkFreq || null,
            confirmChange: typeof preset.confirmChange === "boolean" ? preset.confirmChange : null } : null }
      }).then(res => {
        if (!res || !res.ok) throw new Error((res && res.error) || "save failed");
        const done = res.existing
          ? showBanner("Deal Wrider: already watching that — snapshot updated", "#4ade80")
          : showBanner("Deal Wrider: watching — " + (res.conditionText || ""), "#4ade80");
        setTimeout(() => done.remove(), res.existing ? 2500 : 3000);
        sendResponse({ ok: true, id, watchType });
      }).catch(() => {
        const fail = showBanner("Deal Wrider: could not save this watch — try again", "#f87171");
        setTimeout(() => fail.remove(), 3000);
        sendResponse(null);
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
          promo: promoFromDom(), variantStock: variantStockFromDom(),
          category: categoryFromDom(),
          source: "your picked element"
        });
      } catch { sendResponse(null); }
      return false;
    }
    return false;
  });
})();
