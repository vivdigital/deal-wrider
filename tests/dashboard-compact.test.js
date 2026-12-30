const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const read = (f) => fs.readFileSync(f, "utf8");
test("0.9.2 compact dashboard: How to use button, denser cards, one-line stats", () => {
  const h = read("dashboard.html"), j = read("dashboard.js"), c = read("dashboard.css");
  // Template cards: Use/example text hidden behind a How to use toggle next to Open site
  assert.match(j, /howBtn\.textContent = "How to use"/);
  assert.match(j, /howPanel\.hidden = true/);
  assert.match(j, /aria-expanded", "false"/);
  assert.match(j, /actions\.appendChild\(howBtn\)/);
  assert.ok(!j.includes('"Use: open the Deal Wrider popup'), "no always-visible Use: line");
  assert.match(j, /el\.append\(h, desc, meta, actions, howPanel\)/);
  // Denser template grid, one-line desc/meta
  assert.match(c, /#template-grid \{ grid-template-columns: repeat\(auto-fill, minmax\(250px, 1fr\)\)/);
  assert.match(c, /\.template-desc, \.template-meta \{ white-space: nowrap/);
  // Header stats on one line
  assert.match(h, /class="header-stats"><span id="summary">/);
  assert.match(c, /\.header-stats \{ white-space: nowrap/);
  // Onboarding compact + collapsible; search in Templates header; IO tucked away
  assert.match(h, /<details id="empty" hidden open>/);
  assert.ok(h.indexOf('id="template-search"') < h.indexOf('id="template-grid"'));
  assert.ok(h.indexOf('class="io-details"') < h.indexOf('id="import-templates-url"'));
  assert.match(h, /<details id="competitor-import"/);
  assert.equal(JSON.parse(read("manifest.json")).version, "0.9.3");
});
