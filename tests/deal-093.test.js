const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const dw = require("../shared.js");
const read = (f) => fs.readFileSync(f, "utf8");

const item = (prices, target) => ({
  id: "w1", url: "https://shop.example/p/1", targetPrice: target ?? null,
  history: prices.map((p, i) => ({ t: 1000 + i, price: p }))
});
const on = { affiliateLinks: true };
const off = { affiliateLinks: false };

test("0.9.4 version", () => {
  assert.equal(JSON.parse(read("manifest.json")).version, "0.9.5");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.5");
  assert.match(read("CHANGELOG.md"), /## \[0\.9\.3\]/);
});

test("template order: Muse spec, exactly 12 cards", () => {
  const t = dw.DW_TEMPLATES;
  assert.deepEqual(t.map(x => x.name), [
    "Amazon price + stock", "Sneaker drop alert", "Ticket on-sale", "Restock alert",
    "Flight fare", "Promo-stack deal", "Hotel rate", "Grocery staple",
    "Appointment/permit opening", "Broadway lottery", "Met Opera rush", "Price drop - any store"
  ]);
  assert.equal(t.length, 12);
  const ids = t.map(x => x.id);
  assert.ok(!ids.includes("sneaker-variant-restock"));
  assert.ok(!ids.includes("permit-opening"));
  const drop = t.find(x => x.id === "sneaker-drop");
  assert.equal(drop.checkFreq, "turbo");
  assert.match(drop.description, /We alert, you buy/);
  assert.ok(!/bot|checkout|draw/i.test(drop.description.replace(/We alert, you buy/, "")));
  for (const x of t) assert.ok(dw.dwSanitizeTemplate(x), x.id);
});

test("old template ids migrate to the absorbing template; watches otherwise untouched", () => {
  assert.equal(dw.dwMigrateTemplateId("sneaker-variant-restock"), "restock");
  assert.equal(dw.dwMigrateTemplateId("permit-opening"), "appointment-slot");
  assert.equal(dw.dwMigrateTemplateId("restock"), "restock");
  const items = {
    a: { id: "a", templateId: "sneaker-variant-restock", targetPrice: 120, group: "Mine" },
    b: { id: "b", templateId: "permit-opening" },
    c: { id: "c", templateId: "custom-user-template" },
    d: { id: "d", templateId: null }
  };
  assert.equal(dw.dwMigrateItemTemplateIds(items), 2);
  assert.equal(items.a.templateId, "restock");
  assert.equal(items.a.targetPrice, 120);
  assert.equal(items.a.group, "Mine");
  assert.equal(items.b.templateId, "appointment-slot");
  assert.equal(items.c.templateId, "custom-user-template");
  assert.equal(dw.dwMigrateItemTemplateIds(items), 0);
  assert.match(read("shared.js"), /dwMigrateItemTemplateIds\(items\)/);
});

test("sneaker drop: listing mode vs product mode", () => {
  assert.deepEqual(dw.dwSneakerDropSetup({ text: "Upcoming releases this week" }),
    { mode: "listing", watchType: "text", condition: { kind: "contains", text: "" } });
  assert.equal(dw.dwSneakerDropSetup({ text: "Sold Out", availability: "out" }).mode, "product");
  assert.equal(dw.dwSneakerDropSetup({ text: "Add to cart" }).mode, "product");
  assert.equal(dw.dwSneakerDropSetup({ text: "Size 11", variantStock: "out" }).mode, "product");
  assert.equal(dw.dwSneakerDropSetup({ text: "In stock" }).mode, "product");
  const bg = read("background.js");
  assert.match(bg, /preset\.id === "sneaker-drop"/);
  assert.match(bg, /drop\.group = DW_SNEAKER_DROP_GROUP/);
  assert.match(read("content.js"), /variantStock: variantStockFromDom\(\)/);
});

test("pins: pinned templates come first in pin order, then demand order", () => {
  const list = dw.DW_TEMPLATES;
  const out = dw.dwPinnedTemplatesFirst(list, ["hotel-rate", "restock"]);
  assert.deepEqual(out.slice(0, 2).map(t => t.id), ["hotel-rate", "restock"]);
  assert.deepEqual(out.slice(2).map(t => t.id), list.filter(t => !["hotel-rate", "restock"].includes(t.id)).map(t => t.id));
  assert.deepEqual(dw.dwPinnedTemplatesFirst(list, []).map(t => t.id), list.map(t => t.id));
  assert.match(read("dashboard.js"), /dwPinnedTemplatesFirst\(/);
  assert.match(read("popup.js"), /dwPinnedTemplatesFirst\(/);
  assert.match(read("shared.js"), /chrome\.storage\.local\.set\(\{ dwPinnedTemplates: next \}\)/);
});

test("pins: pinned entries move to the top, others keep order", () => {
  const list = [{ id: "a" }, { id: "b", pinned: true }, { id: "c" }, { id: "d", pinned: true }];
  assert.deepEqual(dw.dwPinnedFirst(list, x => x.pinned === true).map(x => x.id), ["b", "d", "a", "c"]);
  assert.deepEqual(dw.dwSanitizePinnedTemplates(["restock", "restock", "Bad Id", 3, "sneaker-drop"]), ["restock", "sneaker-drop"]);
  assert.deepEqual(dw.dwSanitizePinnedTemplates(null), []);
});

test("pins: pinned survives item sanitize/export; unpinned items gain no field", () => {
  const a = { url: "https://x.example/a", history: [{ t: 1, price: 5 }], pinned: true };
  const b = { url: "https://x.example/b", history: [{ t: 1, price: 5 }] };
  const out = Object.values(dw.dwSanitizeItems({ a, b }));
  assert.equal(out.find(i => i.url.endsWith("/a")).pinned, true);
  assert.ok(!("pinned" in out.find(i => i.url.endsWith("/b"))));
});

test("pins wired into dashboard and popup", () => {
  assert.match(read("dashboard.js"), /pinnedWatches/);
  assert.match(read("dashboard.js"), /dwTogglePinnedTemplate/);
  assert.match(read("popup.js"), /dwPinnedFirst/);
  assert.match(read("popup.js"), /dwTogglePinnedTemplate/);
});

test("affiliate kill switch is OFF by default with an empty publisher id", () => {
  assert.equal(dw.DW_AFFILIATE_ENABLED, false);
  assert.equal(dw.DW_SOVRN_PUBLISHER_ID, "");
  assert.equal(dw.dwAffiliateActive(on), false);
});

test("no tagging while the switch is off, even with the user toggle on and a price benefit", () => {
  const it = item([100, 80], 90);
  for (const source of ["alert", "watch", "plain"]) {
    assert.deepEqual(dw.dwAffiliateOpenUrl(it.url, source, it, on), { url: it.url, tagged: false });
  }
});

// Simulate the switch being on by evaluating the decision logic with overrides.
function withSwitchOn(fn) {
  const src = read("shared.js")
    .replace("const DW_AFFILIATE_ENABLED = false;", "const DW_AFFILIATE_ENABLED = true;")
    .replace('const DW_SOVRN_PUBLISHER_ID = "";', 'const DW_SOVRN_PUBLISHER_ID = "TESTPUB";');
  const mod = { exports: {} };
  new Function("module", "exports", src)(mod, mod.exports);
  return fn(mod.exports);
}

test("switch on: alert/watch opens with a price benefit are tagged via redirect", () => {
  withSwitchOn(d => {
    assert.equal(d.dwAffiliateActive(on), true);
    const belowTarget = item([100, 95], 96);
    const dropped = item([100, 90], null);
    for (const it of [belowTarget, dropped]) {
      for (const source of ["alert", "watch"]) {
        const r = d.dwAffiliateOpenUrl(it.url, source, it, on);
        assert.equal(r.tagged, true, source);
        assert.equal(r.url, "https://redirect.viglink.com/?key=TESTPUB&u=" + encodeURIComponent(it.url));
      }
    }
  });
});

test("switch on: user toggle off means no tagging", () => {
  withSwitchOn(d => {
    const it = item([100, 80], 90);
    assert.deepEqual(d.dwAffiliateOpenUrl(it.url, "alert", it, off), { url: it.url, tagged: false });
    assert.deepEqual(d.dwAffiliateOpenUrl(it.url, "watch", it, {}), { url: it.url, tagged: false });
  });
});

test("switch on: plain Open site clicks are never tagged", () => {
  withSwitchOn(d => {
    const it = item([100, 80], 90);
    assert.deepEqual(d.dwAffiliateOpenUrl(it.url, "plain", it, on), { url: it.url, tagged: false });
    assert.deepEqual(d.dwAffiliateOpenUrl(it.url, undefined, it, on), { url: it.url, tagged: false });
  });
});

test("switch on: no price benefit means no tagging", () => {
  withSwitchOn(d => {
    for (const it of [item([80, 100], 90), item([100, 100], 90), item([90, 95], 90), item([], 90), item([100], null)]) {
      assert.equal(d.dwHasPriceBenefit(it), false, JSON.stringify(it.history));
      assert.equal(d.dwAffiliateOpenUrl(it.url, "watch", it, on).tagged, false);
    }
    assert.equal(d.dwAffiliateOpenUrl("https://shop.example/p/1", "alert", null, on).tagged, false);
  });
});

test("existing affiliate tags are preserved", () => {
  const tagged = [
    "https://www.example.com/p?tag=someone-20",
    "https://www.example.com/p?affid=12",
    "https://www.example.com/p?aff_id=12",
    "https://www.example.com/p?irclickid=abc",
    "https://www.example.com/p?clickid=abc",
    "https://www.example.com/p?ranMID=1&ranSiteID=x",
    "https://www.example.com/p?utm_source=affiliate",
    "https://www.example.com/p?awc=123",
    "https://www.example.com/p?cjevent=123",
    "https://www.example.com/p?sscid=123",
    "https://redirect.viglink.com/?key=other&u=https%3A%2F%2Fexample.com",
    "https://sovrn.co/abc",
    "https://www.example.com/p?TAG=upper"
  ];
  for (const u of tagged) assert.equal(dw.dwHasAffiliateTag(u), true, u);
  assert.equal(dw.dwHasAffiliateTag("https://www.example.com/p?color=red&size=11"), false);
  withSwitchOn(d => {
    const it = item([100, 80], 90);
    for (const u of tagged) assert.deepEqual(d.dwAffiliateOpenUrl(u, "alert", it, on), { url: u, tagged: false }, u);
  });
});

test("clean link output is never changed by the affiliate hook", () => {
  const shared = read("shared.js");
  const clean = shared.slice(shared.indexOf("function dwCleanShareUrl"), shared.indexOf("function dwCleanShareUrl") + 3000);
  assert.ok(!/affiliate|sovrn|viglink/i.test(clean));
  for (const f of ["popup.js", "dashboard.js"]) {
    const src = read(f);
    const re = /dwCleanShareUrl\([^)]*\)/g;
    for (const m of src.match(re) || []) assert.ok(!/affiliate/i.test(m), f);
  }
  const url = "https://shop.example/p/1?utm_source=news&color=red";
  assert.equal(dw.dwCleanShareUrl(url), "https://shop.example/p/1?color=red");
});

test("nothing is injected into pages: content script has no affiliate code", () => {
  const c = read("content.js");
  assert.ok(!/affiliate|sovrn|viglink|DW_AFFILIATE/i.test(c));
  const m = JSON.parse(read("manifest.json"));
  assert.deepEqual(m.content_scripts[0].js, ["shared.js", "content.js"]);
  assert.deepEqual(m.permissions, ["storage", "alarms", "notifications"]);
});

test("template Open site buttons stay plain; alert and watch opens use the hook", () => {
  const d = read("dashboard.js"), p = read("popup.js"), b = read("background.js");
  assert.match(d, /open\.onclick = \(\) => chrome\.tabs\.create\(\{ url: t\.suggestedUrl \}\)/);
  assert.match(p, /open\.onclick = \(\) => chrome\.tabs\.create\(\{ url: t\.suggestedUrl \}\)/);
  assert.match(d, /openUrlFor\(a\.url, "alert", alertItem\)/);
  assert.match(d, /openUrlFor\(item\.url, "watch", item\)/);
  assert.match(b, /dwResolveOpenUrl\(item\.url, "alert", item\)/);
  // background page checks open tabs with the stored URL
  assert.match(b, /chrome\.tabs\.create\(\{ url: item\.url, active: false \}\)/);
});

test("disclosure toggle is dormant: hidden in markup, shown only when switch is on, off by default", () => {
  const h = read("popup.html");
  assert.match(h, /id="affiliate-row"[^>]* hidden>/);
  assert.match(h, /Support Wrider with affiliate links on deal clicks/);
  assert.ok(!/id="affiliate-links"[^>]*checked/.test(h));
  assert.match(read("popup.js"), /if \(DW_AFFILIATE_ENABLED\) \{\n    \$\("affiliate-row"\)\.hidden = false;/);
  assert.ok(!("affiliateLinks" in dw.DW_SETTINGS_DEFAULT));
  assert.equal(dw.dwSanitizeSettings({ affiliateLinks: true }).affiliateLinks, true);
});

test("no affiliate network requests in code paths while off; review prompt intact", () => {
  for (const f of ["background.js", "popup.js", "dashboard.js"]) {
    assert.ok(!/fetch\([^)]*(viglink|sovrn)/i.test(read(f)), f);
  }
  assert.match(read("review-prompt.js"), /Help others find it/);
});

test("no banned brand references", () => {
  for (const f of ["shared.js", "popup.js", "dashboard.js", "background.js", "popup.html", "CHANGELOG.md"]) {
    assert.ok(!new RegExp(["ki"+"tt", "knight"+" rider", "night"+" wrider"].join("|"), "i").test(read(f)), f);
  }
});
