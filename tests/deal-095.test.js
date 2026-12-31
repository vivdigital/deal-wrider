// Deal Wrider 0.9.5 flow regressions for the alert findings.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const dw = require("../shared.js");

const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

function loadBackground(opts = {}) {
  const store = {
    local: JSON.parse(JSON.stringify(opts.local || {})),
    sync: JSON.parse(JSON.stringify(opts.sync || {}))
  };
  const saves = [];
  const area = name => ({
    get: async key => {
      const keys = key == null ? Object.keys(store[name]) : Array.isArray(key) ? key : [key];
      const out = {};
      for (const k of keys) if (k in store[name]) out[k] = JSON.parse(JSON.stringify(store[name][k]));
      return out;
    },
    set: async obj => {
      const copy = JSON.parse(JSON.stringify(obj));
      if (name === "local" && copy.dwItems) saves.push(JSON.parse(JSON.stringify(copy.dwItems)));
      Object.assign(store[name], copy);
    },
    setAccessLevel: async () => {}
  });
  const listeners = [];
  const tabsOpened = [];
  let tabSeq = 1;
  const pages = opts.pages || {};
  const chrome = {
    storage: { local: area("local"), sync: area("sync") },
    alarms: { clear: async () => {}, create: () => {}, onAlarm: { addListener: () => {} } },
    runtime: {
      id: "ext", onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => listeners.push(fn) }, getURL: p => "chrome-extension://ext/" + p
    },
    tabs: {
      create: async ({ url }) => { const id = ++tabSeq; tabsOpened.push({ id, url }); return { id, status: "complete", url }; },
      update: async () => {}, remove: async () => {}, get: async () => ({ status: "complete" }),
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      sendMessage: async (id, msg) => {
        const tab = tabsOpened.find(t => t.id === id);
        const page = tab && pages[tab.url];
        if (!page || !page.tab) return null;
        return typeof page.tab === "function" ? page.tab(msg) : page.tab;
      }
    },
    notifications: { create: () => {}, onClicked: { addListener: () => {} } },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} }
  };
  const sandbox = {
    chrome, console, URL, URLSearchParams, TextEncoder, TextDecoder, AbortController,
    crypto: globalThis.crypto,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 5)),
    clearTimeout,
    fetch: async (url, init) => {
      const page = pages[url];
      if (opts.fetchImpl) return opts.fetchImpl(url, init, page);
      if (!page) return { ok: false, status: 404, text: async () => "" };
      if (page.hang) {
        return new Promise((resolve, reject) => {
          const signal = init && init.signal;
          if (signal) signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }
      const html = typeof page.html === "function" ? page.html() : page.html;
      return { ok: true, status: 200, text: async () => html };
    },
    module: { exports: {} },
    importScripts: (...files) => { for (const f of files) vm.runInContext(read(f), sandbox); }
  };
  vm.createContext(sandbox);
  vm.runInContext(read("background.js"), sandbox);
  const send = msg => new Promise(resolve => {
    let async_ = false;
    for (const fn of listeners) if (fn(msg, { id: "ext" }, resolve)) async_ = true;
    if (!async_) resolve(undefined);
  });
  return { store, saves, tabsOpened, send, api: sandbox.module.exports };
}

function alerts(bg) { return bg.store.local.dwAlerts || []; }

test("0.9.5 version", () => {
  assert.equal(JSON.parse(read("manifest.json")).version, "0.9.5");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.5");
  assert.match(read("CHANGELOG.md"), /## \[0\.9\.5\]/);
});

test("fare template: pick, fare drop, alert", async () => {
  const url = "https://airline.example/fare";
  const bg = loadBackground({ pages: { [url]: {
    html: '<html><body><span id="fare">$49</span></body></html>',
    tab: () => ({ host: "airline.example", text: "$49", price: 49, value: 49 })
  } } });
  const fare = dw.DW_TEMPLATES.find(t => t.id === "fare-watch");
  const hotel = dw.DW_TEMPLATES.find(t => t.id === "hotel-rate");
  assert.equal(dw.dwSanitizeCondition(fare.condition, fare.watchType).value, null);
  assert.equal(dw.dwSanitizeCondition(hotel.condition, hotel.watchType).value, null);
  const pick = await bg.send({ type: "dw-picked-watch", pick: {
    url, host: "airline.example", title: "Fare", selector: "#fare", contextTitle: "Flight",
    watchType: fare.watchType, obs: { text: "$199", value: 199, price: 199 },
    preset: { id: fare.id, condition: fare.condition, checkFreq: fare.checkFreq, confirmChange: false }
  } });
  assert.equal(bg.store.local.dwItems[pick.id].condition.value, null);
  await bg.send({ type: "dw-check-now", id: pick.id });
  assert.ok(alerts(bg).some(a => /dropped to 49/.test(a.reason)), JSON.stringify(alerts(bg)));
});

test("stock watch: Sold Out then Add to Bag alerts even if the page also says Add to Bag", async () => {
  const url = "https://shop.example/shoe";
  const id = dw.dwWatchId(url, "#buy", "availability", "Air Shoe");
  let button = "Sold Out";
  const bg = loadBackground({
    local: { dwItems: { [id]: {
      id, url, host: "shop.example", title: "Air Shoe", selector: "#buy", watchType: "availability",
      condition: { kind: "available" }, snapshot: "Sold Out", stock: "out", confirmChange: false,
      history: [{ t: Date.now() - 3600000, text: "Sold Out", stock: "out" }], lastChecked: 0, currency: "USD"
    } } },
    pages: { [url]: {
      html: () => '<html><body><h1>Air Shoe</h1><button id="buy">' + button + '</button><div>Add to Bag</div></body></html>',
      tab: () => ({ host: "shop.example", text: button, availability: dw.dwAvailabilityFromText(button), stock: "in" })
    } }
  });
  button = "Add to Bag";
  await bg.send({ type: "dw-check-now", id });
  assert.ok(alerts(bg).some(a => /now available/.test(a.reason)), JSON.stringify(alerts(bg)));
});

test("footer first-order promo does not create a false target alert", async () => {
  const url = "https://shop.example/deal";
  const id = dw.dwIdFor(url);
  const html = '<html><body><div id="corePrice_feature_div"><span class="a-offscreen">$100.00</span></div>' +
    "<p>Product</p>" + "<p>filler text</p>".repeat(30) +
    "<footer>Extra 15% off your first order</footer></body></html>";
  const bg = loadBackground({ local: { dwItems: { [id]: {
    id, url, host: "shop.example", title: "Deal", targetPrice: 90, watchType: "price",
    history: [{ t: Date.now() - 86400000, price: 100 }], lastChecked: 0, currency: "USD"
  } } }, pages: { [url]: { html } } });
  await bg.send({ type: "dw-check-now", id });
  assert.equal(alerts(bg).length, 0, JSON.stringify(alerts(bg)));
  assert.equal(bg.store.local.dwItems[id].promo, null);
  const near = dw.dwDetectPromo('<div class="price">$100.00</div><p>Extra 15% off with code SAVE15</p>');
  assert.equal(near && near.code, "SAVE15");
});

test("price rise with a promo is not reported as a new low", async () => {
  const url = "https://shop.example/rise";
  const id = dw.dwIdFor(url);
  const t0 = Date.now() - 10 * 86400000;
  const html = '<html><body><div id="corePrice_feature_div"><span class="a-offscreen">$103.00</span></div><p>Extra 15% off with code SAVE15</p></body></html>';
  const bg = loadBackground({ local: { dwItems: { [id]: {
    id, url, host: "shop.example", title: "Rise", watchType: "price",
    promo: { text: "Extra 15% off with code SAVE15", percent: 15 },
    history: [
      { t: t0, price: 100, effectivePrice: 85 },
      { t: t0 + 86400000, price: 100, effectivePrice: 85 },
      { t: t0 + 2 * 86400000, price: 100, effectivePrice: 85 }
    ], lastChecked: 0, currency: "USD"
  } } }, pages: { [url]: { html } } });
  await bg.send({ type: "dw-check-now", id });
  assert.equal(alerts(bg).length, 0, JSON.stringify(alerts(bg)));
});

test("number watch: missing number is unknown, not zero", async () => {
  const url = "https://airline.example/fare";
  const id = dw.dwWatchId(url, "#fare", "number", "Flight");
  const bg = loadBackground({ local: { dwItems: { [id]: {
    id, url, host: "airline.example", title: "Fare", selector: "#fare", watchType: "number",
    condition: { kind: "below", value: 160 }, snapshot: "$199", value: 199, confirmChange: false,
    history: [{ t: 1, text: "$199", value: 199 }], lastChecked: 0, currency: "USD"
  } } }, pages: { [url]: {
    html: '<html><body><span id="fare">See price at checkout</span></body></html>',
    tab: () => ({ host: "airline.example", text: "See price at checkout", value: null })
  } } });
  await bg.send({ type: "dw-check-now", id });
  assert.equal(alerts(bg).length, 0, JSON.stringify(alerts(bg)));
  assert.equal(bg.store.local.dwItems[id].value, null);
});

test("re-pick on a price watch keeps the price so a later drop alerts", async () => {
  const url = "https://shop.example/p";
  const id = dw.dwIdFor(url);
  const bg = loadBackground({ local: { dwItems: { [id]: {
    id, url, host: "shop.example", title: "Thing", selector: "#price", targetPrice: 70,
    history: [{ t: Date.now() - 3600000, price: 100 }], lastChecked: Date.now(), currency: "USD"
  } } }, pages: { [url]: { html: '<html><body><span id="price">$60.00</span></body></html>' } } });
  await bg.send({ type: "dw-repick-watch", pick: { repickId: id, selector: "#price", obs: { text: "$100.00", price: 100, value: 100 } } });
  const repicked = bg.store.local.dwItems[id].history.at(-1);
  assert.equal(repicked.price, 100);
  await bg.send({ type: "dw-check-now", id });
  assert.ok(alerts(bg).some(a => /dropped 40%/.test(a.reason)), JSON.stringify(alerts(bg)));
});

test("turbo and hot checks are due a little before the exact interval", () => {
  const now = Date.now();
  assert.equal(dw.dwIsDue({ checkFreq: "turbo", lastChecked: now - (15 * 60 * 1000 - 10000) }, {}, now), true);
  assert.equal(dw.dwIsDue({ checkFreq: "hot", lastChecked: now - (60 * 60 * 1000 - 10000) }, {}, now), true);
  assert.equal(dw.dwIsDue({ checkFreq: "turbo", lastChecked: now - 10 * 60 * 1000 }, {}, now), false);
});

test("imported item already below target alerts on its first check", async () => {
  const imported = dw.dwCompetitorImportItems("Keepa\nASIN,Title,Current Price,Desired Price\nB012345678,Widget,40,50\n");
  const id = Object.keys(imported.items)[0];
  const item = imported.items[id];
  const bg = loadBackground({ local: { dwItems: imported.items }, pages: { [item.url]: {
    html: '<html><body><div id="corePrice_feature_div"><span class="a-offscreen">$40.00</span></div></body></html>'
  } } });
  await bg.send({ type: "dw-check-now", id });
  assert.ok(alerts(bg).some(a => /hit your target/.test(a.reason)), JSON.stringify(alerts(bg)));
  const count = alerts(bg).length;
  await bg.send({ type: "dw-check-now", id });
  assert.equal(alerts(bg).length, count);
});

test("multi-part selector is not read from the last part alone", async () => {
  const html = '<div id="recs"><span class="price">$5.00</span></div><div id="buybox"><div class="price">$100.00</div></div>';
  assert.equal(dw.dwExtractElementFromHtml(html, "#buybox > span.price"), null);
  assert.equal(dw.dwExtractElementFromHtml('<span id="deal">$12.00</span>', "#deal"), "$12.00");
  const url = "https://shop.example/multi";
  const id = dw.dwIdFor(url);
  const bg = loadBackground({ local: { dwItems: { [id]: {
    id, url, host: "shop.example", title: "Multi", selector: "#buybox > span.price", watchType: "price",
    history: [{ t: 1, price: 100 }], lastChecked: 0, currency: "USD"
  } } }, pages: { [url]: {
    html,
    tab: () => ({ host: "shop.example", price: 100, text: "$100.00" })
  } } });
  const res = await bg.api.checkItem(bg.store.local.dwItems[id]);
  assert.equal(bg.tabsOpened.length, 1);
  assert.equal(res.price, 100);
});

test("check now during a running check is queued and still runs", async () => {
  const urlA = "https://shop.example/a";
  const urlB = "https://shop.example/b";
  const idA = dw.dwIdFor(urlA), idB = dw.dwIdFor(urlB);
  let release;
  const gate = new Promise(r => { release = r; });
  const bg = loadBackground({ local: { dwItems: {
    [idA]: { id: idA, url: urlA, host: "shop.example", title: "A", history: [{ t: 1, price: 10 }], lastChecked: Date.now(), currency: "USD" },
    [idB]: { id: idB, url: urlB, host: "shop.example", title: "B", history: [{ t: 1, price: 20 }], lastChecked: Date.now(), currency: "USD" }
  } }, pages: { [urlA]: {}, [urlB]: {} }, fetchImpl: async url => {
    if (url === urlA) await gate;
    const price = url === urlA ? "$9.00" : "$15.00";
    return { ok: true, status: 200, text: async () => '<div id="corePrice_feature_div"><span class="a-offscreen">' + price + "</span></div>" };
  } });
  const first = bg.send({ type: "dw-check-now", id: idA });
  await new Promise(r => setTimeout(r, 20));
  const second = bg.send({ type: "dw-check-now", id: idB });
  release();
  await Promise.all([first, second]);
  assert.equal(bg.store.local.dwItems[idB].history.at(-1).price, 15);
});

test("a hung page times out and earlier results are saved per item", async () => {
  const urlA = "https://shop.example/saved";
  const urlB = "https://slow.example/hang";
  const idA = dw.dwIdFor(urlA), idB = dw.dwIdFor(urlB);
  const bg = loadBackground({ local: { dwItems: {
    [idA]: { id: idA, url: urlA, host: "shop.example", title: "Saved", history: [{ t: 1, price: 20 }], lastChecked: 0, currency: "USD" },
    [idB]: { id: idB, url: urlB, host: "slow.example", title: "Hang", history: [{ t: 1, price: 10 }], lastChecked: 0, currency: "USD" }
  } }, pages: {
    [urlA]: { html: '<div id="corePrice_feature_div"><span class="a-offscreen">$15.00</span></div>' },
    [urlB]: { hang: true }
  } });
  await bg.send({ type: "dw-check-now" });
  assert.ok(bg.saves.length >= 2, "saved " + bg.saves.length);
  assert.equal(bg.store.local.dwItems[idA].history.at(-1).price, 15);
  assert.match(String(bg.store.local.dwItems[idB].lastError || ""), /timed out/);
});

test("euro thousands separator and detected currency", async () => {
  assert.equal(dw.dwParsePrice("€1.299"), 1299);
  assert.equal(dw.dwParsePrice("1.299 €"), 1299);
  assert.equal(dw.dwParsePrice("$1,299.00"), 1299);
  assert.equal(dw.dwParsePrice("$12.99"), 12.99);
  assert.equal(dw.dwDetectCurrency("€1.299"), "EUR");
  const url = "https://shop.example.eu/p";
  const bg = loadBackground();
  await bg.send({ type: "dw-picked-price", pick: {
    url, host: "shop.example.eu", title: "Euro item", selector: "#p", price: 1299, currency: "EUR"
  } });
  const id = Object.keys(bg.store.local.dwItems)[0];
  assert.equal(bg.store.local.dwItems[id].currency, "EUR");
});

test("number-watch charts plot the watched value", () => {
  assert.match(read("dashboard.js"), /pointValue/);
  assert.match(read("popup.js"), /pointValue/);
  assert.match(read("dashboard.js"), /y\(pointValue\(p\)\)/);
  assert.match(read("popup.js"), /y\(pointValue\(p\)\)/);
});

test("sneaker release-list asks for the shoe name and alerts when it appears", async () => {
  assert.match(read("content.js"), /Which shoe should this release list watch for/);
  const url = "https://sneakers.example/releases";
  let text = "Upcoming releases this week";
  const bg = loadBackground({ pages: { [url]: {
    html: () => '<html><body><ul id="list"><li>' + text + "</li></ul></body></html>",
    tab: () => ({ host: "sneakers.example", text, availability: null })
  } } });
  const pick = await bg.send({ type: "dw-picked-watch", pick: {
    url, host: "sneakers.example", title: "Releases", selector: "#list", contextTitle: "Upcoming",
    watchType: "text", obs: { text }, shoeName: "Air Max 90",
    preset: { id: "sneaker-drop", condition: { kind: "available" }, checkFreq: "turbo", confirmChange: false }
  } });
  assert.equal(bg.store.local.dwItems[pick.id].condition.text, "Air Max 90");
  text = "Upcoming releases this week Air Max 90";
  await bg.send({ type: "dw-check-now", id: pick.id });
  assert.ok(alerts(bg).some(a => /Air Max 90/.test(a.reason)), JSON.stringify(alerts(bg)));
});
