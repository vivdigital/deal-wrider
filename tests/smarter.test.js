const { test } = require("node:test");
const assert = require("node:assert/strict");
const dw = require("../shared.js");

// ---- Anti-noise v2 ----
test("ignore patterns: plain text and regex stripped, invalid regex literal", () => {
  assert.equal(dw.dwApplyIgnorePatterns("Price $10 updated 3:04 PM", ["updated 3:04 PM"]), "Price $10");
  assert.equal(dw.dwApplyIgnorePatterns("Seats: 4 left (12 watching)", ["/\\(\\d+ watching\\)/"]), "Seats: 4 left");
  assert.equal(dw.dwApplyIgnorePatterns("a /[/ b", ["/[/"]), "a b");
  assert.deepEqual(dw.dwSanitizeIgnorePatterns(" a ;b\nc "), ["a", "b", "c"]);
  assert.equal(dw.dwSanitizeIgnorePatterns(Array(20).fill("x")).length, 1);
});
test("evaluate: ignore patterns prevent noise alert", () => {
  const item = { watchType: "text", condition: { kind: "change" },
    snapshot: "Lottery opens Jan 5 · 1,234 views", ignorePatterns: ["/[\\d,]+ views/"] };
  const ev = dw.dwEvaluateWatch(item, { text: "Lottery opens Jan 5 · 9,999 views" });
  assert.equal(ev.alert, false);
  const ev2 = dw.dwEvaluateWatch(item, { text: "Lottery opens Jan 6 · 9,999 views" });
  assert.equal(ev2.alert, true);
});
test("evaluate: tolerance and magnitude gate numeric moves", () => {
  const base = { watchType: "number", condition: { kind: "change" },
    snapshot: "100", value: 100 };
  assert.equal(dw.dwEvaluateWatch({ ...base, tolerancePercent: 2 }, { text: "101", value: 101 }).alert, false);
  assert.equal(dw.dwEvaluateWatch({ ...base, tolerancePercent: 2 }, { text: "105", value: 105 }).alert, true);
  assert.equal(dw.dwEvaluateWatch({ ...base, minChangePercent: 10 }, { text: "105", value: 105 }).alert, false);
  assert.equal(dw.dwEvaluateWatch({ ...base, minChangePercent: 10 }, { text: "90", value: 90 }).alert, true);
  // threshold crossing still alerts inside tolerance
  const cross = { watchType: "number", condition: { kind: "below", value: 100 },
    snapshot: "101", value: 101, tolerancePercent: 5 };
  assert.equal(dw.dwEvaluateWatch(cross, { text: "99", value: 99 }).alert, true);
});
test("alert reasons respect magnitude floor, target always fires", () => {
  const settings = { dropPercent: 5 };
  const item = { targetPrice: 50, minChangePercent: 20, history: [{}, {}, {}] };
  assert.deepEqual(dw.dwAlertReasons(item, 100, 90, settings, 95), []);
  assert.ok(dw.dwAlertReasons(item, 100, 49, settings, 95).some(r => /target/.test(r)));
});

// ---- Health / diagnostics ----
test("health: paused, broken, failing, stale, ok", () => {
  const now = Date.now();
  assert.equal(dw.dwWatchHealth({ paused: true }, {}, now).status, "paused");
  assert.equal(dw.dwWatchHealth({}, { vacationMode: true }, now).status, "paused");
  assert.equal(dw.dwWatchHealth(
    { failStreak: 2, lastError: "watched element not found — re-pick it" }, {}, now).status, "broken");
  assert.equal(dw.dwWatchHealth({ failStreak: 4, lastError: "HTTP 503" }, {}, now).status, "failing");
  assert.equal(dw.dwWatchHealth(
    { lastChecked: now - 8 * 864e5, lastSuccessAt: now - 8 * 864e5, checkFreq: "sleepy" },
    {}, now).status, "stale");
  assert.equal(dw.dwWatchHealth(
    { lastChecked: now, lastSuccessAt: now, failStreak: 0 }, {}, now).status, "ok");
});
test("diagnostics text + next check", () => {
  const item = { lastMethod: "html", lastCheckMs: 1200, failStreak: 1,
    lastChecked: 1000000, checkFreq: "hot" };
  const text = dw.dwDiagnosticsText(item, {});
  assert.match(text, /via HTML/);
  assert.match(text, /1\.2s/);
  assert.match(text, /1 failure in a row/);
  assert.equal(dw.dwNextCheckAt(item, {}), 1000000 + 3600 * 1000);
});
test("paused and vacation watches are not due", () => {
  const item = { lastChecked: 0, checkFreq: "turbo" };
  assert.equal(dw.dwIsDue(item, {}), true);
  assert.equal(dw.dwIsDue({ ...item, paused: true }, {}), false);
  assert.equal(dw.dwIsDue(item, { vacationMode: true }), false);
});

// ---- Digest + quiet hours ----
test("quiet hours wrap midnight", () => {
  const s = { quietEnabled: true, quietStart: "22:00", quietEnd: "07:00" };
  assert.equal(dw.dwInQuietHours(s, new Date(2026, 0, 1, 23, 30)), true);
  assert.equal(dw.dwInQuietHours(s, new Date(2026, 0, 1, 3, 0)), true);
  assert.equal(dw.dwInQuietHours(s, new Date(2026, 0, 1, 12, 0)), false);
  assert.equal(dw.dwInQuietHours({ ...s, quietEnabled: false }, new Date(2026, 0, 1, 23, 30)), false);
  assert.equal(dw.dwInQuietHours({ quietEnabled: true, quietStart: "07:00", quietEnd: "07:00" },
    new Date(2026, 0, 1, 7, 0)), false);
});
test("digest due: hourly +1h, daily next 9am, quiet pushes", () => {
  const q = new Date(2026, 0, 1, 10, 15).getTime();
  assert.equal(dw.dwDigestDueAt({ alertMode: "hourly" }, q), q + 3600 * 1000);
  assert.equal(dw.dwDigestDueAt({ alertMode: "daily" }, q),
    new Date(2026, 0, 2, 9, 0).getTime());
  assert.equal(dw.dwDigestDueAt({ alertMode: "instant" }, q), null);
  const quiet = { alertMode: "hourly", quietEnabled: true, quietStart: "22:00", quietEnd: "07:00" };
  const late = new Date(2026, 0, 1, 22, 30).getTime();
  assert.equal(dw.dwDigestDueAt(quiet, late), new Date(2026, 0, 2, 7, 0).getTime());
  assert.equal(dw.dwShouldDeliverNow({ alertMode: "instant" }, new Date(2026, 0, 1, 12)), true);
  assert.equal(dw.dwShouldDeliverNow({ alertMode: "hourly" }, new Date(2026, 0, 1, 12)), false);
  assert.equal(dw.dwShouldDeliverNow(
    { alertMode: "instant", quietEnabled: true, quietStart: "22:00", quietEnd: "07:00" },
    new Date(2026, 0, 1, 23)), false);
});
test("digest summary lists alerts", () => {
  const summary = dw.dwDigestSummary([
    { title: "A", reason: "dropped", before: "$10", after: "$8", url: "https://x.test" },
    { title: "B", reason: "now available", url: "https://y.test" }]);
  assert.match(summary.title, /2 alerts/);
  assert.match(summary.body, /\$10 → \$8/);
});
test("settings sanitize new fields, rejects junk", () => {
  const s = dw.dwSanitizeSettings({ alertMode: "weekly", quietStart: "99:99",
    quietEnd: "06:30", vacationMode: true, onboarded: true });
  assert.equal(s.alertMode, "instant");
  assert.equal(s.quietStart, "22:00");
  assert.equal(s.quietEnd, "06:30");
  assert.equal(s.vacationMode, true);
  assert.equal(s.onboarded, true);
});

// ---- Bulk + stats ----
test("bulk pause/resume/delete", () => {
  const items = { a: { id: "a" }, b: { id: "b" }, c: { id: "c" } };
  let r = dw.dwBulkApply(items, ["a", "b", "missing"], "pause");
  assert.equal(r.count, 2);
  assert.equal(r.items.a.paused, true);
  assert.equal(items.a.paused, undefined); // pure
  r = dw.dwBulkApply(r.items, ["a"], "resume");
  assert.equal(r.items.a.paused, false);
  r = dw.dwBulkApply(r.items, ["b", "c"], "delete");
  assert.deepEqual(Object.keys(r.items), ["a"]);
});
test("dashboard stats", () => {
  const now = Date.now();
  const items = {
    a: { id: "a", title: "A", history: [{ t: now, price: 100 }, { t: now, price: 80 }] },
    b: { id: "b", title: "B", paused: true, failStreak: 5, history: [] }
  };
  const stats = dw.dwDashboardStats(items,
    [{ t: now }, { t: now - 8 * 864e5 }], now);
  assert.equal(stats.active, 1);
  assert.equal(stats.paused, 1);
  assert.equal(stats.failing, 1);
  assert.equal(stats.alertsThisWeek, 1);
  assert.equal(stats.bestDrop.drop, -20);
});

// ---- Element HTML re-read ----
test("extract element from HTML by id/class/tag, complex selector null", () => {
  const html = `<div id="price" class="a-offscreen">$42.50</div>
    <span class="status">Sold <b>out</b></span><p>hello &amp; bye</p>`;
  assert.equal(dw.dwExtractElementFromHtml(html, "#price"), "$42.50");
  assert.equal(dw.dwExtractElementFromHtml(html, ".status"), "Sold out");
  assert.equal(dw.dwExtractElementFromHtml(html, "span.status"), "Sold out");
  assert.equal(dw.dwExtractElementFromHtml(html, "p"), "hello & bye");
  assert.equal(dw.dwExtractElementFromHtml(html, "div > span:nth-of-type(2)"), null);
  assert.equal(dw.dwExtractElementFromHtml(html, "#missing"), null);
});

// ---- Templates ----
test("built-in templates cover the splash set", () => {
  const ids = dw.DW_TEMPLATES.map(t => t.id);
  for (const id of ["amazon-price-stock", "broadway-lottery", "met-rush",
    "ticket-onsale", "fare-watch", "restock", "appointment-slot"])
    assert.ok(ids.includes(id), id);
  for (const t of dw.DW_TEMPLATES) {
    assert.ok(t.name && t.description && t.pickPrompt, t.id);
    assert.ok(dw.DW_WATCH_TYPES.includes(t.watchType), t.id);
  }
});
test("template sanitize/apply/from-item round-trip", () => {
  const t = dw.dwSanitizeTemplate({ name: "My Watch!", watchType: "bogus",
    suggestedUrl: "javascript:alert(1)", checkFreq: "turbo" });
  assert.equal(t.watchType, "text");
  assert.equal(t.suggestedUrl, "");
  assert.match(t.id, /^custom-/);
  const applied = dw.dwApplyTemplate({ id: "x" }, dw.dwTemplateById("met-rush"));
  assert.equal(applied.templateId, "met-rush");
  assert.equal(applied.checkFreq, "turbo");
  assert.equal(applied.condition.kind, "available");
  const fromItem = dw.dwTemplateFromItem(
    { title: "T", host: "example.com", watchType: "number",
      condition: { kind: "below", value: 5 }, checkFreq: "hot" }, "Fare under 5");
  assert.equal(fromItem.watchType, "number");
  assert.equal(fromItem.hostHint, "example.com");
});
test("template bundle gallery format round-trips, junk rejected", () => {
  const bundle = dw.dwTemplateBundle(dw.DW_TEMPLATES);
  assert.equal(bundle.format, "wrider-template");
  assert.equal(dw.dwParseTemplateBundle(bundle).length, dw.DW_TEMPLATES.length);
  assert.deepEqual(dw.dwParseTemplateBundle({ templates: [{ noName: true }, null] }), []);
  assert.deepEqual(dw.dwParseTemplateBundle(null), []);
  const all = dw.dwAllTemplates([{ name: "Custom One" }, { id: "restock", name: "Dupe" }]);
  assert.equal(all.filter(t => t.id === "restock").length, 1);
  assert.ok(all.some(t => t.name === "Custom One"));
});

// ---- Import/export ----
test("export bundle excludes SES credentials, round-trips", () => {
  const items = { "https://example.com/p": {
    id: "https://example.com/p", url: "https://example.com/p", host: "example.com",
    title: "P", watchType: "availability", condition: { kind: "available" },
    snapshot: "Sold out", paused: true, ignorePatterns: ["/\\d+ views/"],
    tolerancePercent: 2, history: [{ t: 1, text: "Sold out" }] } };
  const bundle = dw.dwExportBundle(items,
    { alertMode: "daily", vacationMode: true }, [{ name: "Custom" }]);
  const json = JSON.stringify(bundle);
  assert.ok(!/accessKeyId|secretAccessKey|dwSes/.test(json), "no credential keys");
  const parsed = dw.dwParseImportBundle(JSON.parse(json));
  const item = Object.values(parsed.items)[0];
  assert.equal(item.paused, true);
  assert.deepEqual(item.ignorePatterns, ["/\\d+ views/"]);
  assert.equal(item.tolerancePercent, 2);
  assert.equal(parsed.settings.alertMode, "daily");
  assert.equal(parsed.templates.length, 1);
  assert.equal(dw.dwParseImportBundle("junk"), null);
});
test("sanitize items keeps 0.6 fields, clamps junk", () => {
  const clean = dw.dwSanitizeItems({ x: {
    url: "https://example.com/a", title: "A", watchType: "text",
    snapshot: "hi", paused: "yes", tolerancePercent: 500,
    failStreak: -3, lastMethod: "carrier-pigeon", templateId: "met-rush",
    history: [{ t: 1, text: "hi" }] } });
  const item = Object.values(clean)[0];
  assert.equal(item.paused, false);
  assert.equal(item.tolerancePercent, 100);
  assert.equal(item.failStreak, 0);
  assert.equal(item.lastMethod, null);
  assert.equal(item.templateId, "met-rush");
});
test("extract element: nested same-tag balanced, ambiguous null", () => {
  const html = `<div id="box">outer <div>inner</div> tail</div>
    <span class="dup">one</span><span class="dup">two</span>`;
  assert.equal(dw.dwExtractElementFromHtml(html, "#box"), "outer inner tail");
  assert.equal(dw.dwExtractElementFromHtml(html, ".dup"), null);
});
