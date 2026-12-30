// 0.9.1: brighter, larger toolbar icons in Wrider crimson.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const root = path.join(__dirname, "..");
const EXPECTED = {
  16: "ec4dde07c60a75aafedc49d6e46fa819a6222bf3cd7a7e86f045fd63431adb1e",
  32: "7abbc0add7879ffd89d5236d22762f914fdc117f45359afb2ed22cb00659731a",
  48: "b65ca6201e2bd13b7dd84e5ee05be66cfb28ec5f93ed6d9c58dc3d28dc7f2865",
  128: "20738026e279a80b0f76086d5c8e1656bd451e64cbfe535e78d51bc98e38d220"
};
test("toolbar icons are the approved Wrider crimson set", () => {
  for (const [size, sha] of Object.entries(EXPECTED)) {
    const buf = fs.readFileSync(path.join(root, "icons", `icon${size}.png`));
    assert.equal(buf.readUInt32BE(16), Number(size));
    assert.equal(buf.readUInt32BE(20), Number(size));
    assert.equal(crypto.createHash("sha256").update(buf).digest("hex"), sha, `icon${size}.png`);
  }
  const m = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(m.version, "0.9.3");
  assert.equal(m.action.default_icon["16"], "icons/icon16.png");
});
