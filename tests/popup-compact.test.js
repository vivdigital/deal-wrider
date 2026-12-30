const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const read = (f) => fs.readFileSync(f, "utf8");
test("0.9.2 compact popup: secondary fields behind More options", () => {
  const h = read("popup.html"), c = read("popup.css");
  const details = h.indexOf('id="more-options"');
  for (const id of ["check-freq", "group", "unit-count"]) assert.ok(h.indexOf(`id="${id}"`) > details, id);
  assert.ok(h.indexOf('id="target"') < details && h.indexOf('id="track"') > h.indexOf("</details>"));
  assert.match(h, /<summary>More options<\/summary>/);
  assert.match(c, /#tagline \{ white-space: nowrap/);
  assert.match(c, /\.tab-page \{ min-height: 0/);
  assert.equal(JSON.parse(read("manifest.json")).version, "0.9.4");
});
