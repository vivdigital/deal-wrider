"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");
const html = read("dashboard.html");
const css = read("dashboard.css").replace(/\/\*[\s\S]*?\*\//g, "");
const js = read("dashboard.js");

test("0.9.4 dashboard uses a centered container matching wrider.dev", () => {
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(css, /--dw-max:\s*1080px/);
  assert.match(css, /\.wrap\s*\{[^}]*margin-inline:\s*auto/);
  assert.match(html, /<header class="site-header">\s*<div class="wrap header-inner">/);
  assert.match(html, /<div class="wrap dashboard-content">/);
  assert.match(html, /<footer class="site-footer">\s*<div class="wrap footer-inner">/);
  assert.match(html, /<h1 class="brand">Deal <span>Wrider<\/span><\/h1>/);
  assert.ok(fs.existsSync(path.join(root, "icons/icon48.png")));
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, "HTML ids are unique");
  for (const m of js.matchAll(/\$\("([^"]+)"\)/g)) {
    assert.ok(ids.includes(m[1]), "dashboard element exists: " + m[1]);
  }
  for (const m of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(m[1]), m[1]);
});

test("0.9.4 template and watch grids adapt from desktop to phone", () => {
  const flat = css.replace(/\s+/g, " ");
  const blocks = flat.split("@media");
  assert.ok(flat.includes("#template-grid { grid-template-columns: repeat(4, minmax(0, 1fr))"));
  assert.ok(flat.includes(".grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr))"));
  for (const [query, value] of [
    ["(max-width: 1127px) and (min-width: 641px)", "repeat(3, minmax(0, 1fr))"],
    ["(max-width: 767px) and (min-width: 641px)", "repeat(2, minmax(0, 1fr))"],
    ["(max-width: 640px)", "minmax(0, 1fr)"]
  ]) {
    const block = blocks.find(b => b.startsWith(" " + query + " {"));
    assert.ok(block, query);
    assert.ok(block.includes(".grid, #template-grid { grid-template-columns: " + value + ";"), query);
  }
  assert.ok(flat.includes("align-items: stretch"));
});

test("0.9.4 dashboard follows the Wrider wordmark, control and motion rules", () => {
  assert.match(css, /header h1\.brand span \{[^}]*color: #ff3131;[^}]*font-style: italic/);
  assert.match(css, /button\.primary[^{]*\{[^}]*background: #9e1b22; border: 1px solid #87161c; color: #f5f5f5/);
  assert.doesNotMatch(css, /animation(?:-direction)?\s*:[^;]*alternate/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(css + html, /text-shadow/i);
  assert.equal(JSON.parse(read("manifest.json")).version, "0.9.5");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.5");
  assert.match(read("CHANGELOG.md"), /## \[0\.9\.4\]/);
});

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.className = "";
    this.hidden = false;
    this.value = "";
    this._text = "";
    this.style = {};
    const self = this;
    this.classList = {
      add(c) { if (!self.classList.contains(c)) self.className = (self.className + " " + c).trim(); },
      contains(c) { return self.className.split(/\s+/).includes(c); },
      toggle(c, on) {
        const list = new Set(self.className.split(/\s+/).filter(Boolean));
        if (on === undefined) on = !list.has(c);
        if (on) list.add(c); else list.delete(c);
        self.className = [...list].join(" ");
      }
    };
  }
  set textContent(v) { this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(""); }
  attach(items) {
    for (let c of items) {
      if (!(c instanceof Node)) { const t = new Node("#text"); t._text = String(c); c = t; }
      if (c.parent) c.parent.children = c.parent.children.filter(x => x !== c);
      c.parent = this;
      this.children.push(c);
    }
  }
  append(...items) { this.attach(items); }
  appendChild(c) { this.attach([c]); return c; }
  replaceChildren(...items) {
    for (const c of this.children) c.parent = null;
    this.children = []; this._text = ""; this.append(...items);
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(k, fn) { (this.listeners[k] ||= []).push(fn); }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
}

function dashboard() {
  const elements = new Map();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) elements.set(m[1], new Node("div"));
  elements.get("filter").value = "all";
  elements.get("sort").value = "drop";
  const toolbar = new Node("div");
  const store = {};
  const document = {
    getElementById(id) { assert.ok(elements.has(id), id); return elements.get(id); },
    querySelector(s) { assert.equal(s, ".toolbar"); return toolbar; },
    createElement(tag) { return new Node(tag); },
    createTextNode(t) { const n = new Node("#text"); n._text = String(t); return n; },
    addEventListener() {}
  };
  const chrome = {
    runtime: { sendMessage: async () => ({}), getManifest: () => ({ version: "0.9.5" }) },
    storage: {
      local: {
        async get(keys) {
          if (typeof keys === "string") return { [keys]: store[keys] };
          if (Array.isArray(keys)) return Object.fromEntries(keys.map(k => [k, store[k]]));
          if (keys && typeof keys === "object") return { ...keys, ...store };
          return { ...store };
        },
        async set(v) { Object.assign(store, structuredClone(v)); }
      },
      onChanged: { addEventListener() {} }
    }
  };
  const sb = { document, chrome, console, URL, structuredClone, setTimeout, clearTimeout,
    requestAnimationFrame() {}, Date, Intl };
  sb.globalThis = sb; sb.self = sb; sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read("shared.js"), sb);
  assert.match(js, /\ninit\(\);\s*$/);
  vm.runInContext(js.replace(/\ninit\(\);\s*$/, "\n"), sb);
  const run = code => vm.runInContext(code, sb);
  run("settings = { ...DW_SETTINGS_DEFAULT };");
  return { run, elements, toolbar };
}

test("0.9.4 dashboard renders twelve templates in order and toggles instructions", () => {
  const d = dashboard();
  d.run("renderTemplates();");
  const grid = d.elements.get("template-grid");
  assert.equal(grid.children.length, 12);
  const names = grid.children.map(c => c.children[0].title);
  assert.deepEqual(names, Array.from(d.run("DW_TEMPLATES.map(t => t.name)")));
  const first = grid.children[0];
  const how = first.all().find(n => n.tagName === "BUTTON" && n.textContent === "How to use");
  const panel = first.all().find(n => n.className === "template-how");
  assert.equal(panel.hidden, true);
  how.onclick();
  assert.equal(panel.hidden, false);
  assert.equal(first.all().find(n => n.textContent === "Open site" && n.tagName === "BUTTON").className, "primary");
  d.elements.get("template-search").value = "no matching template xyz";
  d.run("renderTemplates();");
  assert.equal(grid.children.length, 1);
  assert.match(grid.children[0].textContent, /No templates match/);
});

test("0.9.4 watch cards retain every action and show the toolbar only when needed", () => {
  const d = dashboard();
  d.run("render();");
  assert.equal(d.toolbar.hidden, true);
  assert.equal(d.elements.get("nav-watches").hidden, true);
  d.run("settings.vacationMode = true; render();");
  assert.equal(d.toolbar.hidden, false);
  d.run(`
    settings.vacationMode = false;
    items = {
      a: { id: "a", title: "Price watch", host: "shop.example", url: "https://shop.example/a",
           history: [{ t: Date.now(), price: 20 }] },
      b: { id: "b", title: "Text watch", host: "shop.example", url: "https://shop.example/b",
           watchType: "text", condition: { kind: "change" }, history: [] }
    };
    render();
  `);
  assert.equal(d.toolbar.hidden, false);
  assert.equal(d.elements.get("nav-watches").hidden, false);
  assert.equal(d.run("DW_AFFILIATE_ENABLED"), false);

  for (const id of ["a", "b"]) {
    const card = d.run(`card(items["${id}"], null)`);
    const more = card.children.find(c => c.className === "watch-more");
    assert.ok(more);
    assert.equal(more.open, false);
    const buttons = card.all().filter(n => n.tagName === "BUTTON").map(n => n.textContent);
    for (const label of ["Open", "Check now", "Pin", "Pause", "Copy clean link", "Re-pick element", "Save as template", "Remove"]) {
      assert.equal(buttons.filter(b => b === label).length, 1, id + ": " + label);
    }
    assert.ok(more.all().some(n => n.className === "controls noise"));
    more.open = true;
    for (const fn of more.listeners.toggle) fn();
    assert.equal(d.run(`card(items["${id}"], null)`).children.find(c => c.className === "watch-more").open, true);
  }
});
