const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

describe("shared scanner badge", () => {
  it("keeps the shared 9-LED .wrider-scanner in popup and dashboard", () => {
    for (const file of ["popup.html", "dashboard.html"]) {
      const html = read(file);
      assert.match(html, /class="wrider-scanner"/);
      assert.equal((html.match(/<i><\/i>/g) || []).length, 9);
      assert.doesNotMatch(html, /class="scanner"/);
    }
    for (const file of ["popup.css", "dashboard.css"]) {
      const css = read(file);
      assert.match(css, /\.wrider-scanner/);
      assert.match(css, /@keyframes wrider-scan/);
      assert.doesNotMatch(css, /\.scanner\b/);
    }
  });
});

describe("manual check now", () => {
  it("forces an immediate check instead of skipping items that are not due", () => {
    const bg = read("background.js");
    assert.match(bg, /checkAll\(msg\.id, true\)/);
    // 0.6.0 renamed the flag to `manual`; a manual "Check all now" still bypasses the due filter.
    assert.match(bg, /function checkAll\(onlyId, manual\)/);
    assert.match(bg, /if \(!onlyId && !manual && !dwIsDue\(item, settings\)\) continue;/);
    assert.doesNotMatch(bg, /if \(!onlyId && !dwIsDue\(item, settings\)\) continue;/);
  });
});
