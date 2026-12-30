const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
test("0.9.2 review fix: popup header text column can shrink so Dashboard stays inside 320px", () => {
  const c = fs.readFileSync("popup.css", "utf8");
  assert.match(c, /header > div \{ min-width: 0; \}/);
  assert.match(c, /#tagline, #site-name \{ max-width: 100%; \}/);
  assert.match(c, /#open-dashboard \{ flex: none; \}/);
});
