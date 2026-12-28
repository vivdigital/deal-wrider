// Review invitation tests (Deal Wrider).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const RP = require("../review-prompt.js");

const NAME = "Deal Wrider";
const REQUIRE_STORE = true;
const PUBLISHED_ID = null;
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1);
const STORE_ID = PUBLISHED_ID || "abcdefghijklmnopabcdefghijklmnop";
const OPTS = { extensionName: NAME, requireStoreInstall: REQUIRE_STORE, publishedId: PUBLISHED_ID };

function memStorage(initial) {
  const data = Object.assign({}, initial || {});
  return {
    data,
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(obj) { Object.assign(data, JSON.parse(JSON.stringify(obj))); }
  };
}

function fakeChrome({ storage, storeInstall, id }) {
  return {
    storage: { local: storage },
    runtime: {
      id: id || STORE_ID,
      getManifest: () => storeInstall ? { update_url: "https://clients2.google.com/service/update2/crx" } : {}
    }
  };
}

// Minimal DOM good enough for building and mounting the prompt.
function fakeDocument() {
  const byId = {};
  function el(tag) {
    const e = {
      tagName: tag, children: [], attrs: {}, listeners: {}, hidden: false, id: "", className: "", textContent: "",
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); if (c.id) byId[c.id] = c; return c; },
      addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
      click() { (this.listeners.click || []).forEach(fn => fn()); },
      remove() { delete byId[this.id]; this.removed = true; }
    };
    return e;
  }
  const body = el("body");
  return { body, createElement: el, getElementById: id => byId[id] || null };
}

async function open(chromeApi, doc, now, extra) {
  return RP.maybeShow(Object.assign({}, OPTS, { chrome: chromeApi, document: doc, now }, extra || {}));
}

test("not shown on first run, and firstSeenAt + useCount are recorded", async () => {
  const storage = memStorage();
  const res = await open(fakeChrome({ storage, storeInstall: true }), fakeDocument(), T0);
  assert.equal(res.shown, false);
  const s = storage.data[RP.STORAGE_KEY];
  assert.equal(s.firstSeenAt, T0);
  assert.equal(s.useCount, 1);
});

test("not shown when useCount < 5 even after 3+ days", async () => {
  const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 3 } });
  const res = await open(fakeChrome({ storage, storeInstall: true }), fakeDocument(), T0 + 10 * DAY);
  assert.equal(res.shown, false);
  assert.equal(storage.data[RP.STORAGE_KEY].useCount, 4);
});

test("not shown when fewer than 3 days have passed even with useCount >= 5", async () => {
  const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 20 } });
  const res = await open(fakeChrome({ storage, storeInstall: true }), fakeDocument(), T0 + 3 * DAY - 1);
  assert.equal(res.shown, false);
});

test("shown once both thresholds are met and a CWS reviews URL is available", async () => {
  const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 4 } });
  const doc = fakeDocument();
  const res = await open(fakeChrome({ storage, storeInstall: true }), doc, T0 + 3 * DAY);
  assert.equal(res.shown, true);
  assert.equal(storage.data[RP.STORAGE_KEY].useCount, 5);
  const box = res.element;
  assert.equal(box.children[0].textContent, "Enjoying " + NAME + "? Help others find it");
  const rate = box.children[1];
  assert.equal(rate.textContent, "Rate");
  assert.equal(rate.href, "https://chromewebstore.google.com/detail/" + STORE_ID + "/reviews");
  assert.equal(rate.target, "_blank");
  assert.equal(rate.rel, "noopener noreferrer");
  assert.equal(box.children[2].attrs["aria-label"], "Dismiss");
});

test("permanently hidden after dismiss", async () => {
  const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 9 } });
  const doc = fakeDocument();
  const res = await open(fakeChrome({ storage, storeInstall: true }), doc, T0 + 5 * DAY);
  assert.equal(res.shown, true);
  res.element.children[2].click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(storage.data[RP.STORAGE_KEY].reviewPromptState, "dismissed");
  const again = await open(fakeChrome({ storage, storeInstall: true }), fakeDocument(), T0 + 30 * DAY);
  assert.equal(again.shown, false);
});

test("permanently hidden after Rate is clicked", async () => {
  const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 9 } });
  const res = await open(fakeChrome({ storage, storeInstall: true }), fakeDocument(), T0 + 5 * DAY);
  assert.equal(res.shown, true);
  res.element.children[1].click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(storage.data[RP.STORAGE_KEY].reviewPromptState, "rated");
  const again = await open(fakeChrome({ storage, storeInstall: true }), fakeDocument(), T0 + 30 * DAY);
  assert.equal(again.shown, false);
});

if (REQUIRE_STORE) {
  test("hidden when unpacked / not installed from the Chrome Web Store", async () => {
    const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 9 } });
    const res = await open(fakeChrome({ storage, storeInstall: false, id: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }), fakeDocument(), T0 + 5 * DAY);
    assert.equal(res.shown, false);
    assert.equal(res.url, null);
    assert.equal(RP.resolveReviewsUrl({ id: STORE_ID, getManifest: () => ({}) }, OPTS), null);
  });
} else {
  test("published CWS ID is used as fallback for copies without update_url", async () => {
    const storage = memStorage({ [RP.STORAGE_KEY]: { firstSeenAt: T0, useCount: 9 } });
    const res = await open(fakeChrome({ storage, storeInstall: false, id: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }), fakeDocument(), T0 + 5 * DAY);
    assert.equal(res.shown, true);
    assert.equal(res.url, "https://chromewebstore.google.com/detail/" + PUBLISHED_ID + "/reviews");
  });
}

test("prompt is wired into the UI, packaged, and styled to the Wrider guide", () => {
  const root = path.join(__dirname, "..");
  const read = f => fs.readFileSync(path.join(root, f), "utf8");
  const html = read("popup.html");
  assert.ok(html.includes('src="review-prompt.js"'));
  assert.ok(read("popup.js").includes("WriderReviewPrompt.maybeShow"));
  assert.ok(read("tools/pack.sh").includes("review-prompt.js"));
  const css = read("popup.css");
  for (const token of ["#1a1a1a", "#2e2e2e", "border-radius: 8px", "#9e1b22", "#c2353b", "#b8252d", "#87161c"]) {
    assert.ok(css.includes(token), "missing " + token);
  }
  const src = read("review-prompt.js");
  assert.ok(src.includes("Help others find it"));
  assert.ok(!src.includes("A rating helps"));
  assert.equal(JSON.parse(read("manifest.json")).version, "0.8.7");
});
