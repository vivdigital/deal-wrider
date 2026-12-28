// Alert channels (0.8.0): ntfy, Discord, Slack, Pushover.
const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ch = require("../alerts.js");
const shared = require("../shared.js");

const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

const NTFY = "https://ntfy.sh/dw-private-topic-7f3a";
const DISCORD = "https://discord.com/api/webhooks/123456789012345678/abcDEF_123-xyz";
// Built at runtime so the fixture never looks like a real Slack webhook to secret scanners.
const SLACK = ["https://hooks.slack.com", "services", "T00000000", "B00000000", "x".repeat(24)].join("/");
const PO_TOKEN = "azGDORePK8gMaC0QOYAMyEEuzJnyUi";
const PO_USER = "uQiRzpo4DXghDmr9QzzfQu27cmVRsG";

const alert = { id: "a1", itemId: "i1", title: "Wrider Scanner Lamp", reason: "$19.99 — target hit",
  before: "$29.99", after: "$19.99", url: "https://shop.example/p/lamp?x=1" };

function allEnabled() {
  return {
    ntfy: { enabled: true, topicUrl: NTFY, token: "" },
    discord: { enabled: true, webhookUrl: DISCORD },
    slack: { enabled: true, webhookUrl: SLACK },
    pushover: { enabled: true, appToken: PO_TOKEN, userKey: PO_USER }
  };
}

describe("channel defaults", () => {
  test("all four channels off by default", () => {
    const d = ch.dwSanitizeAlertChannels(undefined);
    for (const id of ch.DW_ALERT_CHANNEL_IDS) assert.strictEqual(d[id].enabled, false);
    assert.deepStrictEqual(ch.DW_ALERT_CHANNEL_IDS, ["ntfy", "discord", "slack", "pushover"]);
  });
  test("sanitize coerces junk", () => {
    const d = ch.dwSanitizeAlertChannels({ ntfy: { enabled: "yes", topicUrl: 5 }, discord: null, pushover: { appToken: "  abc " } });
    assert.strictEqual(d.ntfy.enabled, false);
    assert.strictEqual(d.ntfy.topicUrl, "");
    assert.strictEqual(d.discord.webhookUrl, "");
    assert.strictEqual(d.pushover.appToken, "abc");
  });
});

describe("ntfy URL validation", () => {
  test("accepts ntfy.sh and self-hosted https topics", () => {
    assert.ok(ch.dwValidNtfyUrl(NTFY));
    assert.ok(ch.dwValidNtfyUrl("https://ntfy.example.com/my_topic"));
    assert.ok(ch.dwValidNtfyUrl("https://example.com/ntfy/topic-1"));
    assert.ok(ch.dwValidNtfyUrl("http://localhost:8080/topic"));
    assert.ok(ch.dwValidNtfyUrl("http://127.0.0.1/topic"));
  });
  test("rejects malicious or wrong URLs", () => {
    for (const bad of ["javascript:alert(1)", "http://ntfy.sh/topic", "http://example.com/topic",
      "https://ntfy.sh/", "https://ntfy.sh", "ftp://ntfy.sh/topic", "data:text/html,hi",
      "https://user:pass@ntfy.sh/topic", "https://ntfy.sh/bad topic", "", null, 42,
      "//ntfy.sh/topic", "https://ntfy.sh/topic%0d%0aX"]) {
      assert.strictEqual(ch.dwValidNtfyUrl(bad), false, String(bad));
    }
  });
  test("token with header injection rejected", () => {
    assert.ok(ch.dwChannelProblem("ntfy", { topicUrl: NTFY, token: "tk_abc123" }) === null);
    assert.ok(ch.dwChannelProblem("ntfy", { topicUrl: NTFY, token: "abc\r\nX-Evil: 1" }));
  });
});

describe("Discord webhook validation", () => {
  test("accepts discord.com and discordapp.com webhooks", () => {
    assert.ok(ch.dwValidDiscordWebhook(DISCORD));
    assert.ok(ch.dwValidDiscordWebhook("https://discordapp.com/api/webhooks/123/abc"));
    assert.ok(ch.dwValidDiscordWebhook("https://discord.com/api/v10/webhooks/123/abc"));
  });
  test("rejects lookalike hosts, http, wrong paths", () => {
    for (const bad of ["http://discord.com/api/webhooks/123/abc",
      "https://discord.com.evil.com/api/webhooks/123/abc",
      "https://evil.com/api/webhooks/123/abc",
      "https://discord.com/channels/123/abc",
      "https://discord.com/api/webhooks/abc/def",
      "https://discord.com/api/webhooks/123/",
      "https://ptb.discord.com/api/webhooks/123/abc",
      "javascript:alert(1)", "https://discord.com:8443/api/webhooks/123/abc", ""]) {
      assert.strictEqual(ch.dwValidDiscordWebhook(bad), false, bad);
    }
  });
});

describe("Slack webhook validation", () => {
  test("accepts Slack and GovSlack incoming webhooks", () => {
    assert.ok(ch.dwValidSlackWebhook(SLACK));
    assert.ok(ch.dwValidSlackWebhook("https://hooks.gov-slack.com/services/T1/B1/abc"));
  });
  test("rejects wrong hosts and paths", () => {
    for (const bad of ["http://hooks.slack.com/services/T1/B1/abc",
      "https://hooks.slack.com.evil.com/services/T1/B1/abc",
      "https://slack.com/services/T1/B1/abc",
      "https://hooks.slack.com/triggers/T1/B1/abc",
      "https://hooks.slack.com/services/T1/B1",
      "javascript:alert(1)", ""]) {
      assert.strictEqual(ch.dwValidSlackWebhook(bad), false, bad);
    }
  });
});

describe("Pushover token validation", () => {
  test("accepts trimmed alphanumeric tokens", () => {
    assert.ok(ch.dwValidPushoverToken(PO_TOKEN));
    assert.ok(ch.dwValidPushoverToken("  " + PO_USER + "  "));
  });
  test("rejects empty, short, or non-alphanumeric", () => {
    for (const bad of ["", "   ", "short", "abc-def-ghi-jkl-mno-pqr-stu", "<script>alert(1)</script>xx", null])
      assert.strictEqual(ch.dwValidPushoverToken(bad), false, String(bad));
  });
  test("configured requires enabled + valid", () => {
    assert.strictEqual(ch.dwChannelConfigured("pushover", { enabled: false, appToken: PO_TOKEN, userKey: PO_USER }), false);
    assert.strictEqual(ch.dwChannelConfigured("pushover", { enabled: true, appToken: PO_TOKEN, userKey: PO_USER }), true);
    assert.strictEqual(ch.dwChannelConfigured("pushover", { enabled: true, appToken: PO_TOKEN, userKey: "" }), false);
  });
});

describe("payload builders — single alert", () => {
  const msg = ch.dwChannelMessageFromAlert(alert);
  test("ntfy POST with Title/Priority/Tags/Click and plain body", () => {
    const req = ch.dwBuildNtfyRequest({ topicUrl: NTFY, token: "" }, msg);
    assert.strictEqual(req.url, NTFY);
    assert.strictEqual(req.method, "POST");
    assert.strictEqual(req.headers.Title, "Deal Wrider: $19.99 - target hit");
    assert.strictEqual(req.headers.Priority, "high");
    assert.strictEqual(req.headers.Tags, "shopping_cart,bell");
    assert.strictEqual(req.headers.Click, "https://shop.example/p/lamp?x=1");
    assert.ok(!("Authorization" in req.headers));
    assert.match(req.body, /Wrider Scanner Lamp/);
    assert.match(req.body, /Before: \$29\.99/);
    assert.match(req.body, /Now: \$19\.99/);
    const withTok = ch.dwBuildNtfyRequest({ topicUrl: NTFY, token: "tk_secret" }, msg);
    assert.strictEqual(withTok.headers.Authorization, "Bearer tk_secret");
  });
  test("ntfy header values are Latin-1 and single line", () => {
    const m = ch.dwChannelMessageFromAlert({ ...alert, reason: "drop\r\nInjected: yes 🛒" });
    const req = ch.dwBuildNtfyRequest({ topicUrl: NTFY }, m);
    assert.ok(!/[\r\n]/.test(req.headers.Title));
    assert.ok(/^[\x20-\x7e\xa0-\xff]*$/.test(req.headers.Title));
  });
  test("ntfy omits Click for non-https product URLs", () => {
    const m = ch.dwChannelMessageFromAlert({ ...alert, url: "javascript:alert(1)" });
    const req = ch.dwBuildNtfyRequest({ topicUrl: NTFY }, m);
    assert.ok(!("Click" in req.headers));
    const m2 = ch.dwChannelMessageFromAlert({ ...alert, url: "http://shop.example/p" });
    assert.ok(!("Click" in ch.dwBuildNtfyRequest({ topicUrl: NTFY }, m2).headers));
  });
  test("Discord embed with crimson accent and clickable url", () => {
    const req = ch.dwBuildDiscordRequest({ webhookUrl: DISCORD }, msg);
    assert.strictEqual(req.url, DISCORD);
    const body = JSON.parse(req.body);
    assert.strictEqual(body.embeds.length, 1);
    assert.strictEqual(body.embeds[0].color, 0xff3131);
    assert.strictEqual(body.embeds[0].url, "https://shop.example/p/lamp?x=1");
    assert.match(body.embeds[0].title, /target hit/);
    assert.match(body.embeds[0].description, /Wrider Scanner Lamp/);
    assert.match(body.embeds[0].description, /Before: \$29\.99/);
  });
  test("Slack text with escaped content and product link", () => {
    const m = ch.dwChannelMessageFromAlert({ ...alert, title: "Tom & <Jerry>" });
    const req = ch.dwBuildSlackRequest({ webhookUrl: SLACK }, m);
    const body = JSON.parse(req.body);
    assert.match(body.text, /Tom &amp; &lt;Jerry&gt;/);
    assert.match(body.text, /<https:\/\/shop\.example\/p\/lamp\?x=1\|Open product>/);
  });
  test("Pushover form-encoded with token, user, url, url_title", () => {
    const req = ch.dwBuildPushoverRequest({ appToken: PO_TOKEN, userKey: PO_USER }, msg);
    assert.strictEqual(req.url, "https://api.pushover.net/1/messages.json");
    const p = new URLSearchParams(req.body);
    assert.strictEqual(p.get("token"), PO_TOKEN);
    assert.strictEqual(p.get("user"), PO_USER);
    assert.match(p.get("title"), /target hit/);
    assert.match(p.get("message"), /Wrider Scanner Lamp/);
    assert.strictEqual(p.get("url"), "https://shop.example/p/lamp?x=1");
    assert.strictEqual(p.get("url_title"), "Open product");
  });
});

describe("payload builders — digest", () => {
  const queue = [alert, { ...alert, id: "a2", title: "Flux Capacitor", reason: "back in stock",
    before: "Out of stock", after: "In stock", url: "https://shop.example/p/flux" }];
  const summary = shared.dwDigestSummary(queue);
  const msg = ch.dwChannelMessageFromDigest(queue, summary);
  test("ntfy digest uses default priority and lists both alerts", () => {
    const req = ch.dwBuildNtfyRequest({ topicUrl: NTFY }, msg);
    assert.strictEqual(req.headers.Priority, "default");
    assert.match(req.headers.Title, /2 alerts/);
    assert.match(req.body, /Wrider Scanner Lamp/);
    assert.match(req.body, /Flux Capacitor/);
    assert.ok(!("Click" in req.headers), "multi-item digest has no single click target");
  });
  test("Discord digest: one embed per alert", () => {
    const body = JSON.parse(ch.dwBuildDiscordRequest({ webhookUrl: DISCORD }, msg).body);
    assert.strictEqual(body.embeds.length, 2);
    assert.strictEqual(body.embeds[1].url, "https://shop.example/p/flux");
    assert.ok(body.embeds.every(e => e.color === 0xff3131));
  });
  test("Slack digest lists linked items", () => {
    const body = JSON.parse(ch.dwBuildSlackRequest({ webhookUrl: SLACK }, msg).body);
    assert.match(body.text, /<https:\/\/shop\.example\/p\/flux\|Flux Capacitor>/);
    assert.match(body.text, /2 alerts/);
  });
  test("Pushover digest message", () => {
    const p = new URLSearchParams(ch.dwBuildPushoverRequest({ appToken: PO_TOKEN, userKey: PO_USER }, msg).body);
    assert.match(p.get("title"), /2 alerts/);
    assert.match(p.get("message"), /Flux Capacitor/);
    assert.strictEqual(p.get("url"), null);
  });
  test("test message builds for every channel", () => {
    const t = ch.dwChannelTestMessage();
    for (const id of ch.DW_ALERT_CHANNEL_IDS) {
      const cfg = allEnabled()[id];
      const builders = { ntfy: ch.dwBuildNtfyRequest, discord: ch.dwBuildDiscordRequest,
        slack: ch.dwBuildSlackRequest, pushover: ch.dwBuildPushoverRequest };
      const req = builders[id](cfg, t);
      assert.strictEqual(req.method, "POST");
      assert.ok(req.body.length > 0);
    }
  });
});

describe("multi-channel dispatch", () => {
  const msg = ch.dwChannelMessageFromAlert(alert);
  test("sends to every enabled channel", async () => {
    const calls = [];
    const res = await ch.dwDispatchChannels(allEnabled(), msg, async (url, init) => {
      calls.push({ url, init }); return { ok: true, status: 200, text: async () => "" };
    });
    assert.strictEqual(calls.length, 4);
    assert.deepStrictEqual(res.map(r => r.channel + ":" + r.ok), ["ntfy:true", "discord:true", "slack:true", "pushover:true"]);
  });
  test("disabled channels are skipped", async () => {
    const cfg = allEnabled(); cfg.slack.enabled = false;
    const calls = [];
    const res = await ch.dwDispatchChannels(cfg, msg, async url => { calls.push(url); return { ok: true, status: 204, text: async () => "" }; });
    assert.strictEqual(res.length, 3);
    assert.ok(!calls.includes(SLACK));
  });
  test("one failing channel does not block the others", async () => {
    const res = await ch.dwDispatchChannels(allEnabled(), msg, async url => {
      if (url === DISCORD) return { ok: false, status: 404, text: async () => "Unknown Webhook" };
      if (url === SLACK) throw new Error("network down");
      return { ok: true, status: 200, text: async () => "" };
    });
    const by = Object.fromEntries(res.map(r => [r.channel, r]));
    assert.strictEqual(by.ntfy.ok, true);
    assert.strictEqual(by.pushover.ok, true);
    assert.strictEqual(by.discord.ok, false);
    assert.match(by.discord.error, /Discord HTTP 404/);
    assert.strictEqual(by.slack.ok, false);
    assert.match(by.slack.error, /network down/);
  });
  test("enabled but invalid config fails only that channel, without fetching it", async () => {
    const cfg = allEnabled(); cfg.ntfy.topicUrl = "javascript:alert(1)";
    const calls = [];
    const res = await ch.dwDispatchChannels(cfg, msg, async url => { calls.push(url); return { ok: true, status: 200, text: async () => "" }; });
    assert.strictEqual(calls.length, 3);
    assert.strictEqual(res.find(r => r.channel === "ntfy").ok, false);
  });
  test("nothing enabled sends nothing", async () => {
    let n = 0;
    const res = await ch.dwDispatchChannels(undefined, msg, async () => { n++; return { ok: true }; });
    assert.strictEqual(n, 0);
    assert.deepStrictEqual(res, []);
  });
});

describe("export scrubbing and import protection", () => {
  test("export bundle never contains channel URLs or tokens", () => {
    const bundle = shared.dwExportBundle({ i1: { id: "i1", url: "https://shop.example/p", title: "x", history: [] } }, {}, []);
    const json = JSON.stringify(bundle);
    assert.ok(!/dwAlertChannels|topicUrl|webhookUrl|appToken|userKey|ntfy|discord|pushover|accessKeyId|secretAccessKey/i.test(json));
    assert.deepStrictEqual(Object.keys(bundle).sort(), ["app", "exportedAt", "format", "items", "settings", "templates", "version"]);
  });
  test("import ignores channel config and SES credentials in a crafted file", () => {
    const crafted = { app: "deal-wrider", items: {}, settings: { checkHours: 3, dwAlertChannels: allEnabled() },
      dwAlertChannels: allEnabled(), dwSes: { accessKeyId: "AKIA", secretAccessKey: "s" },
      ntfy: { topicUrl: NTFY }, templates: [] };
    const bundle = shared.dwParseImportBundle(crafted);
    assert.deepStrictEqual(Object.keys(bundle).sort(), ["items", "settings", "templates"]);
    const json = JSON.stringify(bundle);
    assert.ok(!/dwAlertChannels|topicUrl|webhookUrl|appToken|userKey|dwSes|accessKeyId/i.test(json));
    assert.strictEqual(bundle.settings.checkHours, 3);
  });
  test("import code paths never write dwAlertChannels or dwSes", () => {
    for (const f of ["popup.js", "dashboard.js"]) {
      const src = read(f);
      const writes = src.match(/chrome\.storage\.local\.set\([^)]*\)/g) || [];
      for (const w of writes) assert.ok(!/dwAlertChannels|dwSes/.test(w), f + " " + w);
    }
    assert.ok(!/dwAlertChannels|dwSes/.test(shared.dwParseImportBundle.toString()));
  });
  test("channel config stored in local storage only", async () => {
    const store = {};
    global.chrome = { storage: { local: {
      get: async k => ({ [k]: store[k] }),
      set: async o => { Object.assign(store, o); }
    } } };
    try {
      await ch.dwSaveAlertChannels(allEnabled());
      assert.ok(store.dwAlertChannels.ntfy.enabled);
      const loaded = await ch.dwLoadAlertChannels();
      assert.strictEqual(loaded.discord.webhookUrl, DISCORD);
    } finally { delete global.chrome; }
  });
});

describe("security invariants", () => {
  test("storage stays restricted to trusted contexts", () => {
    assert.match(read("background.js"), /setAccessLevel\(\{ accessLevel: "TRUSTED_CONTEXTS" \}\)/);
    assert.ok(!/chrome\.storage/.test(read("content.js")), "content script never touches storage");
  });
  test("manifest permissions unchanged, version 0.8.7", () => {
    const m = JSON.parse(read("manifest.json"));
    assert.deepStrictEqual(m.permissions, ["storage", "alarms", "notifications"]);
    assert.deepStrictEqual(m.host_permissions, ["<all_urls>"]);
    assert.strictEqual(m.version, "0.8.7");
  });
  test("no innerHTML in channel UI, no text-shadow, scanner intact, pack includes alerts.js", () => {
    for (const f of ["popup.js", "dashboard.js", "alerts.js"]) assert.ok(!/innerHTML|insertAdjacentHTML/.test(read(f)), f);
    for (const f of ["popup.css", "dashboard.css", "popup.html", "dashboard.html"]) assert.ok(!/text-shadow/.test(read(f)), f);
    for (const f of ["popup.html", "dashboard.html"]) {
      const html = read(f);
      const m = html.match(/<span class="wrider-scanner"[^>]*>(.*?)<\/span>/);
      assert.ok(m && (m[1].match(/<i><\/i>/g) || []).length === 9, f + " scanner");
    }
    assert.match(read("tools/pack.sh"), /alerts\.js/);
    assert.match(read("popup.html"), /alerts\.js/);
    assert.match(read("background.js"), /importScripts\("shared\.js", "alerts\.js"\)/);
  });
});

// ---- Background integration: delivery path + failure isolation ----------
function loadBackground(opts) {
  opts = opts || {};
  const store = { local: { ...(opts.local || {}) }, sync: { ...(opts.sync || {}) } };
  const area = name => ({
    get: async key => {
      const keys = key == null ? Object.keys(store[name]) : Array.isArray(key) ? key : [key];
      const out = {}; for (const k of keys) if (k in store[name]) out[k] = store[name][k];
      return out;
    },
    set: async obj => { Object.assign(store[name], JSON.parse(JSON.stringify(obj))); },
    setAccessLevel: async () => {}
  });
  const notifications = [];
  const fetches = [];
  const listeners = [];
  const chrome = {
    storage: { local: area("local"), sync: area("sync") },
    alarms: { clear: async () => {}, create: () => {}, onAlarm: { addListener: () => {} } },
    runtime: { id: "ext", onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => listeners.push(fn) }, getURL: p => "chrome-extension://ext/" + p },
    tabs: { remove: async () => {}, create: () => {}, onUpdated: { addListener: () => {} }, onRemoved: { addListener: () => {} } },
    notifications: { create: (id, o) => notifications.push({ id, o }), onClicked: { addListener: () => {} } },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} }
  };
  const sandbox = {
    chrome, console, URL, URLSearchParams, TextEncoder, TextDecoder, crypto: globalThis.crypto,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)), clearTimeout,
    fetch: async (url, init) => {
      fetches.push({ url, init });
      if (opts.fail && opts.fail(url)) return { ok: false, status: 500, text: async () => "boom" };
      return { ok: true, status: 200, text: async () => "" };
    },
    module: { exports: {} },
    importScripts: (...files) => { for (const f of files) vm.runInContext(read(f), sandbox); }
  };
  vm.createContext(sandbox);
  vm.runInContext(read("background.js"), sandbox);
  const send = (msg, sender) => new Promise(resolve => {
    let async_ = false;
    for (const fn of listeners) { if (fn(msg, sender || { id: "ext" }, resolve)) async_ = true; }
    if (!async_) resolve(undefined);
  });
  return { store, notifications, fetches, send, api: sandbox.module.exports };
}

describe("background delivery integration", () => {
  test("instant alert reaches Chrome notification and all enabled channels", async () => {
    const bg = loadBackground({ local: { dwAlertChannels: allEnabled() } });
    await bg.send({ type: "dw-flush-digest" }); // no-op, ensures loaded
    // Drive delivery through the digest flush path with a queued alert.
    bg.store.local.dwDigestQueue = [alert];
    await bg.send({ type: "dw-flush-digest" });
    assert.strictEqual(bg.notifications.length, 1);
    const urls = bg.fetches.map(f => f.url);
    for (const u of [NTFY, DISCORD, SLACK, "https://api.pushover.net/1/messages.json"]) assert.ok(urls.includes(u), u);
  });
  test("channel failure is isolated: notification + other channels still delivered, failure logged to feed", async () => {
    const bg = loadBackground({ local: { dwAlertChannels: allEnabled() }, fail: url => url === DISCORD });
    bg.store.local.dwDigestQueue = [alert];
    await bg.send({ type: "dw-flush-digest" });
    assert.strictEqual(bg.notifications.length, 1);
    const urls = bg.fetches.map(f => f.url);
    assert.ok(urls.includes(NTFY) && urls.includes(SLACK));
    const feed = bg.store.local.dwAlerts || [];
    assert.ok(feed.some(a => /Discord failed: Discord HTTP 500/.test(a.reason)), JSON.stringify(feed));
  });
  test("quiet hours hold channel delivery until the digest flushes", async () => {
    const bg = loadBackground({ local: { dwAlertChannels: allEnabled(), dwDigestQueue: [alert] },
      sync: { dwSettings: { quietEnabled: true, quietStart: "00:00", quietEnd: "23:59", alertMode: "instant" } } });
    const settings = { ...shared.DW_SETTINGS_DEFAULT, quietEnabled: true, quietStart: "00:00", quietEnd: "23:59" };
    assert.strictEqual(await bg.api.flushDigestIfDue(settings), false);
    assert.strictEqual(bg.fetches.length, 0);
    assert.strictEqual(bg.notifications.length, 0);
    assert.strictEqual(await bg.api.flushDigestIfDue(settings, true), true);
    assert.strictEqual(bg.fetches.length, 4);
  });
  test("deliverAlert sends instant alert to notification + channels; notifications off still sends channels", async () => {
    const bg = loadBackground({ local: { dwAlertChannels: allEnabled() } });
    await bg.api.deliverAlert(alert, { ...shared.DW_SETTINGS_DEFAULT, notifications: true });
    assert.strictEqual(bg.notifications.length, 1);
    assert.strictEqual(bg.fetches.length, 4);
    const bg2 = loadBackground({ local: { dwAlertChannels: allEnabled() }, fail: url => url === NTFY });
    await bg2.api.deliverAlert(alert, { ...shared.DW_SETTINGS_DEFAULT, notifications: false });
    assert.strictEqual(bg2.notifications.length, 0);
    assert.strictEqual(bg2.fetches.length, 4);
    assert.ok((bg2.store.local.dwAlerts || []).some(a => /ntfy failed/.test(a.reason)));
  });
  test("SES still sends alongside channels and its failure is isolated", async () => {
    const ses = { enabled: true, region: "us-east-1", from: "a@example.com", to: "b@example.com",
      accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" };
    const bg = loadBackground({ local: { dwAlertChannels: allEnabled(), dwSes: ses },
      fail: url => url.includes("amazonaws.com") });
    await bg.api.deliverAlert(alert, { ...shared.DW_SETTINGS_DEFAULT });
    const urls = bg.fetches.map(f => f.url);
    assert.ok(urls.some(u => u.includes("amazonaws.com")));
    assert.strictEqual(urls.filter(u => !u.includes("amazonaws.com")).length, 4);
    assert.ok((bg.store.local.dwAlerts || []).some(a => /email failed: SES HTTP 500/.test(a.reason)));
  });
  test("test button message sends only the requested channel", async () => {
    const cfg = allEnabled(); cfg.slack.enabled = false;
    const bg = loadBackground({ local: { dwAlertChannels: cfg } });
    const res = await bg.send({ type: "dw-channel-test", channel: "slack" });
    assert.strictEqual(res.ok, true, JSON.stringify(res));
    assert.deepStrictEqual(bg.fetches.map(f => f.url), [SLACK]);
  });
  test("test rejects invalid config and foreign senders", async () => {
    const bg = loadBackground({ local: { dwAlertChannels: { discord: { enabled: true, webhookUrl: "https://evil.com/api/webhooks/1/a" } } } });
    const bad = await bg.send({ type: "dw-channel-test", channel: "discord" });
    assert.strictEqual(bad.ok, false);
    assert.match(bad.error, /Discord webhook URL/);
    const foreign = await bg.send({ type: "dw-channel-test", channel: "ntfy" }, { id: "someone-else" });
    assert.strictEqual(foreign.ok, false);
    assert.strictEqual(bg.fetches.length, 0);
  });
});
