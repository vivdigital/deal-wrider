// Universal watcher + SES tests (0.5.0).
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const m = require("../shared.js");

test("normalize strips volatile tokens, keeps meaning", () => {
  assert.strictEqual(
    m.dwNormalizeText("  Sold   out\n 3 minutes ago abcdef0123456789 1,234 views"),
    "Sold out");
  assert.strictEqual(m.dwNormalizeText("Jan 6 · $25"), "Jan 6 · $25");
  assert.strictEqual(m.dwNormalizeText(null), "");
});

test("extract number incl. zero and commas", () => {
  assert.strictEqual(m.dwExtractNumber("0 seats left"), 0);
  assert.strictEqual(m.dwExtractNumber("1,299 points"), 1299);
  assert.strictEqual(m.dwExtractNumber("no digits"), null);
});

test("availability detection", () => {
  assert.strictEqual(m.dwAvailabilityFromText("Sold out"), "out");
  assert.strictEqual(m.dwAvailabilityFromText("Buy tickets"), "in");
  assert.strictEqual(m.dwAvailabilityFromText("Enter lottery now"), "in");
  assert.strictEqual(m.dwAvailabilityFromText("Lottery closed"), "out");
  assert.strictEqual(m.dwAvailabilityFromText("Hello world"), null);
});

test("infer watch type", () => {
  assert.strictEqual(m.dwInferWatchType("Sold out"), "availability");
  assert.strictEqual(m.dwInferWatchType("$49.99"), "price");
  assert.strictEqual(m.dwInferWatchType("Opens Jan 6"), "availability");
  assert.strictEqual(m.dwInferWatchType("42 seats"), "number");
  assert.strictEqual(m.dwInferWatchType("Some headline text here"), "text");
});

test("watch id: no selector keeps legacy, picked elements scoped", () => {
  const url = "https://example.com/show?utm_source=x";
  assert.strictEqual(m.dwWatchId(url, null, "price"), "https://example.com/show");
  assert.notStrictEqual(m.dwWatchId(url, "#a", "price"), "https://example.com/show");
  const a = m.dwWatchId(url, "#a", "text");
  const b = m.dwWatchId(url, "#b", "text");
  assert.notStrictEqual(a, b);
  assert.ok(a.startsWith("https://example.com/show#dw:"));
});

test("evaluate: becomes available fires once", () => {
  const item = { watchType: "availability", condition: { kind: "available" },
    snapshot: "Sold out", stock: "out" };
  const ev = m.dwEvaluateWatch(item, { text: "Buy tickets" });
  assert.strictEqual(ev.alert, true);
  const again = m.dwEvaluateWatch(
    { ...item, snapshot: "Buy tickets", stock: "in" }, { text: "Buy tickets" });
  assert.strictEqual(again.alert, false);
});

test("evaluate: below/above thresholds cross once", () => {
  const item = { watchType: "number", condition: { kind: "below", value: 10 },
    snapshot: "12 seats", value: 12 };
  assert.strictEqual(m.dwEvaluateWatch(item, { text: "9 seats" }).alert, true);
  assert.strictEqual(m.dwEvaluateWatch(
    { ...item, snapshot: "9 seats", value: 9 }, { text: "8 seats" }).alert, false);
  const up = { watchType: "number", condition: { kind: "above", value: 100 },
    snapshot: "90", value: 90 };
  assert.strictEqual(m.dwEvaluateWatch(up, { text: "101" }).alert, true);
});

test("evaluate: contains / not-contains", () => {
  const item = { watchType: "text", condition: { kind: "contains", text: "Jan 6" },
    snapshot: "Dates soon" };
  assert.strictEqual(m.dwEvaluateWatch(item, { text: "Opens Jan 6" }).alert, true);
  assert.strictEqual(m.dwEvaluateWatch(
    { ...item, snapshot: "Opens Jan 6" }, { text: "Opens Jan 6" }).alert, false);
  const gone = { watchType: "text",
    condition: { kind: "not-contains", text: "sold out" }, snapshot: "Sold out" };
  assert.strictEqual(m.dwEvaluateWatch(gone, { text: "Buy now" }).alert, true);
});

test("evaluate: anti-noise — timestamp-only change does not alert", () => {
  const item = { watchType: "text", condition: { kind: "change" },
    snapshot: "Updated 2 minutes ago: doors 7pm" };
  const ev = m.dwEvaluateWatch(item, { text: "Updated 9 minutes ago: doors 7pm" });
  assert.strictEqual(ev.changed, false);
  assert.strictEqual(ev.alert, false);
});

test("evaluate: double-check holds then confirms", () => {
  const item = { watchType: "text", condition: { kind: "change" },
    snapshot: "Old", confirmChange: true, pendingSnapshot: null };
  const first = m.dwEvaluateWatch(item, { text: "New" });
  assert.strictEqual(first.alert, false);
  assert.strictEqual(first.pending, "New");
  const second = m.dwEvaluateWatch(
    { ...item, pendingSnapshot: first.pending }, { text: "New" });
  assert.strictEqual(second.alert, true);
  assert.strictEqual(second.pending, null);
  const flapped = m.dwEvaluateWatch(
    { ...item, pendingSnapshot: "New" }, { text: "Other" });
  assert.strictEqual(flapped.alert, false);
  assert.strictEqual(flapped.pending, "Other");
});

test("sanitize: 0.4.0 price item migrates, watch item round-trips", () => {
  const legacy = m.dwSanitizeItems({ x: {
    url: "https://shop.example/p", title: "Widget", history: [{ t: 1, price: 10 }]
  } });
  const [old] = Object.values(legacy);
  assert.strictEqual(old.watchType, "price");
  assert.strictEqual(old.id, "https://shop.example/p");

  const id = m.dwWatchId("https://example.com/show", "#dates", "availability");
  const clean = m.dwSanitizeItems({ [id]: {
    id, url: "https://example.com/show", title: "Show", watchType: "availability",
    condition: { kind: "available" }, snapshot: "Sold out", selector: "#dates",
    checkFreq: "turbo", confirmChange: true,
    history: [{ t: 5, text: "Sold out", stock: "out" }]
  } });
  const [watch] = Object.values(clean);
  assert.strictEqual(watch.id, id);
  assert.strictEqual(watch.watchType, "availability");
  assert.strictEqual(watch.checkFreq, "turbo");
  assert.strictEqual(watch.confirmChange, true);
  assert.strictEqual(watch.history[0].text, "Sold out");
});

test("sanitize: junk condition falls back by type", () => {
  assert.deepStrictEqual(m.dwSanitizeCondition({ kind: "nope" }, "text"), { kind: "change" });
  assert.deepStrictEqual(m.dwSanitizeCondition(null, "availability"), { kind: "available" });
  assert.deepStrictEqual(
    m.dwSanitizeCondition({ kind: "below", value: "x" }, "number"),
    { kind: "below", value: null });
});

test("turbo frequency is 15 minutes and due math honors it", () => {
  assert.strictEqual(m.dwCheckIntervalHours({ checkFreq: "turbo" }, {}), 0.25);
  const now = 10 * 3600 * 1000;
  assert.strictEqual(m.dwIsDue({ checkFreq: "turbo", lastChecked: now - 16 * 60 * 1000 }, {}, now), true);
  assert.strictEqual(m.dwIsDue({ checkFreq: "turbo", lastChecked: now - 10 * 60 * 1000 }, {}, now), false);
});

test("alert feed cap + make", () => {
  const many = Array.from({ length: 150 }, (_, i) => ({ id: String(i) }));
  assert.strictEqual(m.dwCapAlerts(many).length, 100);
  const a = m.dwMakeAlert({ id: "x", title: "T", url: "https://e.com" },
    "now available", "Sold out", "Buy", 123);
  assert.strictEqual(a.read, false);
  assert.strictEqual(a.before, "Sold out");
});

test("SES configured gate", () => {
  assert.strictEqual(m.dwSesConfigured(m.DW_SES_DEFAULT), false);
  assert.strictEqual(m.dwSesConfigured({ enabled: true, region: "us-east-1",
    from: "a@b.com", to: "c@d.com", accessKeyId: "AK", secretAccessKey: "s" }), true);
});

test("SES SigV4 signature matches independent Node-crypto computation", async () => {
  const ses = { enabled: true, region: "us-east-1", from: "alerts@example.com",
    to: "fayez@example.com", accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret123" };
  const date = new Date("2026-12-25T12:00:00Z");
  const req = await m.dwSesSignRequest(ses, "Deal Wrider: test", "Body", date);
  assert.strictEqual(req.url, "https://email.us-east-1.amazonaws.com/v2/email/outbound-emails");
  // Independent recomputation with node:crypto.
  const sha = s => crypto.createHash("sha256").update(s).digest("hex");
  const hmac = (k, s) => crypto.createHmac("sha256", k).update(s).digest();
  const payload = req.body;
  const canonical = ["POST", "/v2/email/outbound-emails", "",
    "content-type:application/json\nhost:email.us-east-1.amazonaws.com\nx-amz-date:20261225T120000Z\n",
    "content-type;host;x-amz-date", sha(payload)].join("\n");
  const scope = "20261225/us-east-1/ses/aws4_request";
  const sts = ["AWS4-HMAC-SHA256", "20261225T120000Z", scope, sha(canonical)].join("\n");
  let key = hmac("AWS4secret123", "20261225");
  key = hmac(key, "us-east-1"); key = hmac(key, "ses"); key = hmac(key, "aws4_request");
  const sig = crypto.createHmac("sha256", key).update(sts).digest("hex");
  assert.ok(req.headers.Authorization.endsWith("Signature=" + sig),
    "signature mismatch: " + req.headers.Authorization);
  const parsed = JSON.parse(payload);
  assert.strictEqual(parsed.FromEmailAddress, "alerts@example.com");
  assert.deepStrictEqual(parsed.Destination.ToAddresses, ["fayez@example.com"]);
});
