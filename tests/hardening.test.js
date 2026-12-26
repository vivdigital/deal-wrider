// Review fixes: HTML fast-path fallback, SES region validation, storage access guard.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const shared = require("../shared.js");

const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

// Load background.js in a VM with a tiny chrome stub and a stubbed fetch.
function loadBackground(html, { tabPrice = null, tabText = null } = {}) {
  const calls = { fetch: 0, tabs: 0 };
  const listeners = { message: [] };
  const event = list => ({ addListener: fn => list.push(fn) });
  const chrome = {
    storage: { local: {
      get: async () => ({}), set: async () => {},
      setAccessLevel: async opts => { calls.accessLevel = opts; }
    }, sync: { get: async () => ({}), set: async () => {} } },
    alarms: { clear: async () => {}, create: () => {}, onAlarm: event([]) },
    runtime: { id: "ext", onInstalled: event([]), onStartup: event([]),
      onMessage: event(listeners.message), getURL: p => "chrome-extension://ext/" + p },
    tabs: {
      create: async () => { calls.tabs++; return { id: 99, status: "complete" }; },
      update: async () => {}, remove: async () => {}, get: async () => ({ status: "complete" }),
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      sendMessage: async (id, msg) => {
        if (msg.type === "dw-extract-selector")
          return tabText != null || tabPrice != null
            ? { host: "shop.example", price: tabPrice, text: tabText, value: null, availability: null } : null;
        return tabPrice != null ? { host: "shop.example", price: tabPrice } : null;
      }
    },
    notifications: { create: () => {}, onClicked: event([]) },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} }
  };
  const sandbox = {
    chrome, console, URL, TextEncoder, TextDecoder, crypto: globalThis.crypto,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)), clearTimeout,
    fetch: async () => { calls.fetch++; return { ok: true, status: 200, text: async () => html }; },
    module: { exports: {} },
    importScripts: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(read("shared.js"), sandbox);
  vm.runInContext(read("background.js"), sandbox);
  return { api: sandbox.module.exports, calls, chrome };
}

const pageWithOtherPrice = `<html><body>
  <div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$19.99</span></span></div>
  <p>Rendered later by JavaScript</p>
</body></html>`;

describe("HTML fast path for picked elements", () => {
  it("price watch with a picked element missing from static HTML does not use the page price", async () => {
    const { api } = loadBackground(pageWithOtherPrice);
    const res = await api.checkViaFetch({ url: "https://shop.example/p", host: "shop.example",
      selector: "#js-price", watchType: "price" });
    assert.equal(res.ok, false);
    assert.notEqual(res.price, 19.99);
  });

  it("falls back to the live tab when the picked element is missing from static HTML", async () => {
    const { api, calls } = loadBackground(pageWithOtherPrice, { tabPrice: 42.5 });
    const res = await api.checkItem({ url: "https://shop.example/p", host: "shop.example",
      selector: "#js-price", watchType: "price" });
    assert.equal(calls.tabs, 1);
    assert.equal(res.ok, true);
    assert.equal(res.price, 42.5);
  });

  it("non-price watch never reports success from a page-wide price", async () => {
    const { api } = loadBackground(pageWithOtherPrice);
    const missing = await api.checkViaFetch({ url: "https://shop.example/p", host: "shop.example",
      selector: "#lottery-status", watchType: "text" });
    assert.equal(missing.ok, false);
    const noSelector = await api.checkViaFetch({ url: "https://shop.example/p", host: "shop.example",
      watchType: "availability" });
    assert.equal(noSelector.ok, false);
  });

  it("still reads a picked element that is present in static HTML", async () => {
    const html = `<html><body><span id="deal">$12.00</span><div id="corePrice_feature_div"><span class="a-offscreen">$19.99</span></div></body></html>`;
    const { api } = loadBackground(html);
    const res = await api.checkViaFetch({ url: "https://shop.example/p", host: "shop.example",
      selector: "#deal", watchType: "price" });
    assert.equal(res.ok, true);
    assert.equal(res.price, 12);
  });

  it("plain price watches without a selector still use the page price", async () => {
    const { api } = loadBackground(pageWithOtherPrice);
    const res = await api.checkViaFetch({ url: "https://shop.example/p", host: "shop.example" });
    assert.equal(res.ok, true);
    assert.equal(res.price, 19.99);
  });
});

describe("SES region validation", () => {
  it("accepts real AWS regions", () => {
    for (const r of ["us-east-1", "us-west-2", "eu-west-1", "ap-southeast-2", "us-gov-west-1"])
      assert.equal(shared.dwValidSesRegion(r), true, r);
  });
  it("rejects malformed or injection strings", () => {
    for (const r of ["us-east-1/evil", "us-east-1#x", "us-east-1.evil.com", "evil.com/",
      "US-EAST-1", "us-east-", "", null, undefined, "us-east-1?x", "us-east-1:443"])
      assert.equal(shared.dwValidSesRegion(r), false, String(r));
  });
  it("refuses to sign a request for an invalid region and treats it as unconfigured", async () => {
    const ses = { enabled: true, region: "us-east-1/evil", from: "a@example.com", to: "b@example.com",
      accessKeyId: "AKIA", secretAccessKey: "secret" };
    assert.equal(shared.dwSesConfigured(ses), false);
    await assert.rejects(() => shared.dwSesSignRequest(ses, "s", "b"), /Invalid AWS region/);
    const ok = await shared.dwSesSignRequest({ ...ses, region: "us-east-1" }, "s", "b");
    assert.equal(ok.url, "https://email.us-east-1.amazonaws.com/v2/email/outbound-emails");
  });
});

describe("storage access guard", () => {
  it("restricts chrome.storage.local to trusted contexts on service worker start", async () => {
    const bg = read("background.js");
    assert.match(bg, /chrome\.storage\?\.local\?\.setAccessLevel/);
    assert.match(bg, /setAccessLevel\(\{ accessLevel: "TRUSTED_CONTEXTS" \}\)/);
    const { calls } = loadBackground("<html></html>");
    await new Promise(r => setTimeout(r, 10));
    assert.equal(calls.accessLevel && calls.accessLevel.accessLevel, "TRUSTED_CONTEXTS");
  });
  it("content script no longer reads or writes chrome.storage directly", () => {
    assert.doesNotMatch(read("content.js"), /chrome\.storage/);
  });
});
