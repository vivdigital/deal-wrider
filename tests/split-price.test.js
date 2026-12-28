// Split-price snapping (0.8.6): clicking any piece of a price that is split
// across child spans (symbol / whole / decimal / cents) resolves to the
// enclosing full-price container, without climbing into sale+list prices or
// product cards. "Watch anything" keeps the exact clicked element.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const m = require("../shared.js");

// Minimal DOM: enough of Element for dwSnapPriceElement + uniqueSelector-like paths.
let uid = 0;
function h(tag, attrs = {}, ...kids) {
  const node = { nodeType: 1, tagName: tag.toUpperCase(), attrs, children: [], parentElement: null, _id: ++uid };
  for (const k of kids.flat()) {
    if (k == null) continue;
    if (typeof k === "string") node.children.push({ nodeType: 3, text: k, parentElement: node });
    else { k.parentElement = node; node.children.push(k); }
  }
  Object.defineProperty(node, "textContent", {
    get() { return node.children.map(c => c.nodeType === 3 ? c.text : c.textContent).join(""); }
  });
  node.querySelectorAll = () => [];
  return node;
}
const find = (node, pred) => {
  if (node.nodeType === 1 && pred(node)) return node;
  for (const c of node.children || []) { const f = c.nodeType === 1 && find(c, pred); if (f) return f; }
  return null;
};
const cls = name => n => String(n.attrs.class || "").split(/\s+/).includes(name);
const text = t => n => n.textContent === t && n.children.every(c => c.nodeType === 3);

function amazonPrice(amount) {
  const [whole, frac] = amount.split(".");
  return h("span", { class: "a-price a-text-price sc-product-price" },
    h("span", { class: "a-offscreen" }, "$" + amount),
    h("span", { "aria-hidden": "true" },
      h("span", { class: "a-price-symbol" }, "$"),
      h("span", { class: "a-price-whole" }, whole, h("span", { class: "a-price-decimal" }, ".")),
      h("span", { class: "a-price-fraction" }, frac)));
}
function cartRow(title, amount, n) {
  return h("div", { class: "sc-list-item", n: String(n) },
    h("div", { class: "sc-list-item-content" },
      h("a", { class: "sc-product-title" }, title),
      h("span", { class: "sc-product-availability" }, "In Stock"),
      h("div", { class: "sc-badge-price-to-pay" }, h("p", {}, amazonPrice(amount)))));
}
const cart = h("div", { id: "sc-active-cart" }, h("h1", {}, "Shopping Cart"),
  cartRow("Collar Dots", "16.95", 1), cartRow("Slick Collar", "19.95", 2),
  h("div", { id: "subtotal" }, "Subtotal (2 items): ", h("span", {}, "$36.90")));

test("Amazon split price: symbol, whole, decimal, cents and offscreen all snap to the same full-price container", () => {
  const price = find(cart, n => cls("a-price")(n) && n.textContent.includes("16.95"));
  for (const part of ["a-price-symbol", "a-price-whole", "a-price-decimal", "a-price-fraction", "a-offscreen"]) {
    const piece = find(price, cls(part));
    const snapped = m.dwSnapPriceElement(piece);
    assert.equal(snapped, find(price.parentElement.parentElement, cls("sc-badge-price-to-pay")), part);
    assert.ok(snapped.textContent.includes("16.95"), part);
  }
  assert.equal(m.dwSnapPriceElement(price), price.parentElement.parentElement);
  assert.equal(m.dwParsePrice(m.dwSnapPriceElement(find(price, cls("a-price-fraction"))).textContent), 16.95);
});

test("dollars click and cents click give the same element, so the same selector and watch id", () => {
  const price = find(cart, n => cls("a-price")(n) && n.textContent.includes("16.95"));
  const fromWhole = m.dwSnapPriceElement(find(price, cls("a-price-whole")));
  const fromFrac = m.dwSnapPriceElement(find(price, cls("a-price-fraction")));
  assert.equal(fromWhole, fromFrac);
  const sel = "span.a-price.item1";
  const ctx = "Collar Dots";
  assert.equal(m.dwWatchId("https://www.amazon.com/gp/cart/view.html", sel, "price", ctx),
    m.dwWatchId("https://www.amazon.com/gp/cart/view.html", sel, "price", ctx));
});

test("two cart items snap to their own price containers", () => {
  const p2 = find(cart, n => cls("a-price")(n) && n.textContent.includes("19.95"));
  const snapped = m.dwSnapPriceElement(find(p2, cls("a-price-whole")));
  assert.equal(snapped, p2.parentElement.parentElement);
  assert.ok(cls("sc-badge-price-to-pay")(snapped));
  assert.equal(m.dwParsePrice(snapped.textContent), 19.95);
});

test("generic split markup <span>$</span><span>24</span><span>.99</span> resolves to $24.99", () => {
  const box = h("div", { class: "product" }, h("h2", {}, "Widget"),
    h("span", { class: "price" }, h("span", {}, "$"), h("span", {}, "24"), h("span", {}, ".99")));
  const container = find(box, cls("price"));
  for (const piece of container.children) {
    const snapped = m.dwSnapPriceElement(piece);
    assert.equal(snapped, container);
    assert.equal(m.dwParsePrice(snapped.textContent), 24.99);
  }
});

test("does not climb into a container holding two prices (was $29.99, now $19.99)", () => {
  const box = h("div", { class: "price-block" },
    h("span", { class: "was" }, h("span", {}, "$"), h("span", {}, "29.99")),
    h("span", { class: "now" }, h("span", {}, "$"), h("span", {}, "19"), h("span", {}, ".99")));
  const now = find(box, cls("now"));
  const snapped = m.dwSnapPriceElement(now.children[1]);
  assert.equal(snapped, now);
  assert.equal(m.dwParsePrice(snapped.textContent), 19.99);
  const was = find(box, cls("was"));
  assert.equal(m.dwSnapPriceElement(was.children[1]), was);
});

test("does not climb into a product card with a title and other text", () => {
  const card = h("article", { class: "card" }, h("h3", {}, "Blue Shirt"),
    h("span", { class: "price" }, "$24.99"), h("button", {}, "Add to cart"));
  const price = find(card, cls("price"));
  assert.equal(m.dwSnapPriceElement(price), price);
});

test("a plain full price element stays itself", () => {
  const p = h("p", {}, "Price: ", h("b", {}, "$12.00"), " each");
  const b = find(p, n => n.tagName === "B");
  assert.equal(m.dwSnapPriceElement(b), b);
});

test("price picker snaps hover + click; Watch anything picker keeps the clicked element", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");
  const pricePicker = src.slice(src.indexOf("function startPicker("), src.indexOf("function elementObservation("));
  const watchPicker = src.slice(src.indexOf("function startWatchPicker("));
  assert.equal((pricePicker.match(/dwSnapPriceElement\(e\.target\)/g) || []).length, 2, "hover and click snap");
  assert.ok(!watchPicker.includes("dwSnapPriceElement"), "watch-anything picker unchanged");
});
