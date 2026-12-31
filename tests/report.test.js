"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const R = require("../report.js");

const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const REPO = "deal-wrider", NAME = "Deal Wrider", DOMAIN = true, PAGES = [["popup.html", "popup.css"]];
const NL = String.fromCharCode(10);

function findChrome() {
  for (const c of [process.env.CHROME_BIN, "google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].filter(Boolean)) {
    const res = spawnSync(c, ["--version"], { encoding: "utf8" });
    if (!res.error && res.status === 0) return c;
  }
  return null;
}

test("report payload contains only allowed fields", () => {
  const note = "Broken & stuck #1? <b>test</b>" + NL + "Second line";
  const report = R.buildReport({
    note: "  " + note + "  ", version: "1.2.3", browser: "Firefox",
    includeDomain: true, domain: "shop.example.com",
    url: "https://shop.example.com/private?token=secret", content: "private content"
  });
  const u = new URL(report.url);
  assert.equal(u.origin + u.pathname, "https://github.com/vivdigital/" + REPO + "/issues/new");
  assert.deepEqual(Array.from(u.searchParams.keys()), ["title", "body"]);
  assert.equal(u.searchParams.get("title"), "[problem] " + NAME);
  const expected = ["Extension: " + NAME, "Version: 1.2.3", "Browser: Firefox"];
  if (DOMAIN) expected.push("Site: shop.example.com");
  expected.push("Note: " + note);
  assert.equal(u.searchParams.get("body"), expected.join(NL));
  const empty = R.buildReport({ version: "1.2.3", browser: "Chrome", domain: "shop.example.com" });
  assert.equal(empty.body, ["Extension: " + NAME, "Version: 1.2.3", "Browser: Chrome"].join(NL));
  assert.equal(R.buildReport({ note: "x".repeat(1200) }).body.split("Note: ")[1].length, 1000);
});

test("browser detection and domain extraction minimize shared data", () => {
  const cases = [
    ["Mozilla/5.0 Chrome/140.0 Safari/537.36", "Chrome"],
    ["Mozilla/5.0 Chrome/140.0 Safari/537.36 Edg/140.0", "Microsoft Edge"],
    ["Mozilla/5.0 Gecko/20100101 Firefox/140.0", "Firefox"],
    ["Mozilla/5.0 Chrome/140.0 Safari/537.36 OPR/120.0", "Opera"],
    ["Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15", "Safari"],
    ["", "Unknown"]
  ];
  for (const [ua, name] of cases) assert.equal(R.browserName({ userAgent: ua }), name);
  assert.equal(R.domainFromUrl("https://user:pass@Shop.Example.com:8443/private?q=1#x"), "shop.example.com");
  for (const url of ["chrome://extensions", "file:///tmp/a", "about:blank", "", "not a url"]) {
    assert.equal(R.domainFromUrl(url), "");
  }
});

test("report link is packaged, styled and covered by the privacy text", () => {
  const pack = fs.existsSync(path.join(ROOT, "tools/pack.sh")) ? read("tools/pack.sh") : read("tools/pack.py");
  assert.ok(pack.includes("report.js"));
  for (const [page, style] of PAGES) {
    const html = read(page);
    assert.ok(html.includes('<script src="report.js">' + "</" + "script>"), page);
    assert.ok(html.includes('id="report-box"'), page);
    const css = read(style);
    const block = css.slice(css.indexOf("/* Wrider family problem report"));
    assert.ok(block.includes("color: #9a9a9a; font-size: 11px"));
    assert.ok(block.includes("#report-box > summary:hover { color: #ff3131"));
    for (const m of block.matchAll(/text-shadow:\s*([^;]+);/g)) assert.equal(m[1], "none");
  }
  const src = read("report.js");
  assert.ok(!src.includes("fetch(") && !src.includes("XMLHttpRequest") && !src.includes(".storage"));
  const readme = read("README.md");
  assert.ok(readme.includes("## Privacy"));
  assert.ok(readme.includes("**Report a problem**"));
  assert.ok(readme.includes("the extension name, its version and your browser"));
});

function browserSetup() {
  window.opened = []; window.queries = 0; window.stored = 0; window.requests = 0;
  window.tabUrl = "https://shop.example.com:8443/private/path?token=secret#hidden";
  window.fetch = () => { window.requests++; return Promise.reject(new Error("no network")); };
  Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 Gecko/20100101 Firefox/140.0" });
  window.chrome = {
    runtime: { getManifest: () => ({ version: window.__version }) },
    tabs: {
      query: async () => { window.queries++; return [{ url: window.tabUrl, title: "Private page title" }]; },
      create: async ({ url }) => { if (window.failOpen) throw new Error("cannot open"); window.opened.push(url); }
    },
    storage: { local: { get: async () => ({}), set: async () => { window.stored++; } } }
  };
}

async function browserFlow() {
  const out = {};
  const tick = () => new Promise(r => setTimeout(r, 30));
  const $ = id => document.getElementById(id);
  try {
    if (document.readyState === "loading") await new Promise(r => document.addEventListener("DOMContentLoaded", r, { once: true }));
    document.body.classList.add("panel-expanded");
    if ($("dashboard")) $("dashboard").hidden = false;
    const box = $("report-box");
    const footer = $("wrider-report-footer");
    const summary = box.querySelector("summary");
    const parse = () => window.opened.map(url => {
      const u = new URL(url);
      return { target: u.origin + u.pathname, title: u.searchParams.get("title"), body: u.searchParams.get("body") };
    });
    const s = getComputedStyle(summary);
    out.closed = !box.open;
    out.style = { color: s.color, size: s.fontSize, shadow: s.textShadow };
    out.before = window.opened.length;
    out.queriesBefore = window.queries;
    summary.click();
    await tick();
    out.openedForm = box.open;
    out.meta = $("report-meta").textContent;
    out.domainVisible = !!($("report-domain-row") && !$("report-domain-row").hidden);
    out.domainText = $("report-domain") ? $("report-domain").textContent : "";
    out.domainChecked = $("report-include-domain") ? $("report-include-domain").checked : false;
    $("report-note").value = "  It stopped working & froze  ";
    out.typed = window.opened.length;
    $("report-send").click();
    await tick();
    out.first = parse();

    if ($("report-include-domain")) {
      $("report-include-domain").click();
      $("report-send").click();
      await tick();
      out.withDomain = parse().slice(-1)[0];
      box.open = false; await tick();
      window.tabUrl = "https://other.example.org/secret#fragment";
      box.open = true; await tick();
      out.changedDomain = $("report-domain").textContent;
      out.resetChecked = !$("report-include-domain").checked;
      box.open = false; await tick();
      window.tabUrl = "chrome://extensions";
      box.open = true; await tick();
      out.restrictedHidden = $("report-domain-row").hidden;
      $("report-note").value = "";
      $("report-send").click();
      await tick();
      out.restricted = parse().slice(-1)[0];
    }

    const review = await window.WriderReviewPrompt.maybeShow({
      extensionName: "Test",
      publishedId: "abcdefghijklmnopabcdefghijklmnop",
      container: footer.parentNode,
      chrome: {
        storage: { local: {
          get: async () => ({ wriderReviewPrompt: { firstSeenAt: 1, useCount: 10 } }),
          set: async () => {}
        } },
        runtime: { id: "abcdefghijklmnopabcdefghijklmnop", getManifest: () => ({ update_url: "https://clients2.google.com/service/update2/crx" }) }
      }
    });
    const prompt = $("wrider-review-prompt");
    out.reviewShown = review.shown;
    out.promptBeforeReport = !!prompt && !!(prompt.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING);
    out.last = Array.from(footer.parentNode.children).filter(el => el.tagName !== "SCRIPT" && el.id !== "dw-toast").slice(-1)[0].id;

    $("report-note").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    out.closedByEscape = !box.open;
    out.refocused = document.activeElement === summary;

    box.open = true; await tick();
    window.failOpen = true;
    $("report-send").click();
    await tick();
    out.error = $("report-status").textContent;
    out.queries = window.queries;
    out.stored = window.stored;
    out.requests = window.requests;
  } catch (e) {
    out.exception = String(e && e.stack || e);
  }
  document.documentElement.setAttribute("data-report-test", encodeURIComponent(JSON.stringify(out)));
}

const chromeBin = findChrome();

for (const [page] of PAGES) {
  test(page + ": open report, write a note, send, and close", {
    skip: !chromeBin && "no Chrome/Chromium found"
  }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wrider-report-"));
    try {
      const manifest = JSON.parse(read("manifest.json"));
      const end = "</" + "script>";
      let html = read(page);
      while (html.indexOf("<script") !== -1) {
        const a = html.indexOf("<script");
        const b = html.indexOf(end, a);
        assert.ok(b !== -1);
        html = html.slice(0, a) + html.slice(b + end.length);
      }
      html = html.replace(/<head[^>]*>/i, m => m + '<base href="file://' + ROOT + '/">');
      const tag = code => "<script>" + code.split(end).join("<" + "\\" + "/script>") + end;
      const scripts =
        tag("window.__version = " + JSON.stringify(manifest.version) + "; (" + browserSetup.toString() + ")();") +
        tag(read("review-prompt.js")) + tag(read("report.js")) + tag("(" + browserFlow.toString() + ")();");
      html = html.split("</" + "body>").join(scripts + "</" + "body>");
      const testPage = path.join(dir, "test.html");
      fs.writeFileSync(testPage, html);
      const res = spawnSync(chromeBin, [
        "--headless=new", "--no-sandbox", "--disable-gpu", "--allow-file-access-from-files", "--virtual-time-budget=5000",
        
        "--dump-dom", "file://" + testPage
      ], { encoding: "utf8", timeout: 60000, maxBuffer: 10 * 1024 * 1024 });
      const m = /data-report-test="([^"]*)"/.exec(res.stdout || "");
      assert.ok(m, "Browser did not return report results: " + (res.stderr || "").slice(-800));
      const out = JSON.parse(decodeURIComponent(m[1]));
      assert.equal(out.exception, undefined);
      assert.equal(out.closed, true);
      assert.equal(out.before, 0);
      assert.equal(out.queriesBefore, 0);
      assert.equal(out.typed, 0);
      assert.equal(out.openedForm, true);
      assert.equal(out.style.color, "rgb(154, 154, 154)");
      assert.equal(out.style.size, "11px");
      assert.equal(out.style.shadow, "none");
      assert.equal(out.meta, NAME + " " + manifest.version + " · Firefox");
      const head = ["Extension: " + NAME, "Version: " + manifest.version, "Browser: Firefox"].join(NL);
      assert.deepEqual(out.first, [{
        target: "https://github.com/vivdigital/" + REPO + "/issues/new",
        title: "[problem] " + NAME,
        body: head + NL + "Note: It stopped working & froze"
      }]);
      if (DOMAIN) {
        assert.equal(out.domainVisible, true);
        assert.equal(out.domainText, "shop.example.com");
        assert.equal(out.domainChecked, false);
        assert.equal(out.withDomain.body, [head, "Site: shop.example.com", "Note: It stopped working & froze"].join(NL));
        assert.equal(out.changedDomain, "other.example.org");
        assert.equal(out.resetChecked, true);
        assert.equal(out.restrictedHidden, true);
        assert.equal(out.restricted.body, head);
      } else {
        assert.equal(out.domainVisible, false);
        assert.equal(out.queries, 0);
      }
      const serialized = JSON.stringify([out.first, out.withDomain, out.restricted]);
      for (const secret of ["private/path", "token=secret", "Private page title", "#hidden", "fragment"]) {
        assert.ok(!serialized.includes(secret), secret);
      }
      assert.equal(out.reviewShown, true);
      assert.equal(out.promptBeforeReport, true);
      assert.equal(out.last, "wrider-report-footer");
      assert.equal(out.closedByEscape, true);
      assert.equal(out.refocused, true);
      assert.equal(out.error, "Could not open GitHub. Try again.");
      assert.equal(out.stored, 0);
      assert.equal(out.requests, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
