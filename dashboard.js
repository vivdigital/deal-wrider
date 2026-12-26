// Deal Wrider dashboard: full-page cards, sorting, groups.
const $ = id => document.getElementById(id);
let items = {}, alerts = [];

async function init() {
  items = await dwLoadItems();
  alerts = await dwLoadAlerts();
  $("search").oninput = render;
  $("sort").onchange = render;
  $("filter").onchange = render;
  $("check-all").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Checking…";
    await chrome.runtime.sendMessage({ type: "dw-check-now" });
    items = await dwLoadItems();
    render();
    e.target.disabled = false; e.target.textContent = "Check all now";
  };
  chrome.storage.onChanged.addListener(async (c, area) => {
    if (area === "local" && c.dwItems) { items = await dwLoadItems(); render(); }
    if (area === "local" && c.dwAlerts) { alerts = await dwLoadAlerts(); renderAlerts(); }
  });
  $("alerts-read").onclick = async () => {
    await chrome.runtime.sendMessage({ type: "dw-alerts-read" }).catch(() => {});
    alerts = await dwLoadAlerts(); renderAlerts();
  };
  render(); renderAlerts();
}
function renderAlerts() {
  const feed = $("alert-feed");
  const list = $("alert-list");
  feed.hidden = !alerts.length;
  list.replaceChildren();
  for (const a of [...alerts].reverse().slice(0, 30)) {
    const li = document.createElement("li");
    if (!a.read) li.className = "unread";
    const when = new Date(a.t).toLocaleString();
    li.textContent = `${when} — ${a.title}: ${a.reason}` +
      (a.before && a.after ? ` (${a.before} → ${a.after})` : "");
    li.title = a.url || "";
    li.onclick = () => { if (a.url) chrome.tabs.create({ url: a.url }); };
    list.appendChild(li);
  }
}
function matches(item, q, filter) {
  if (q && !(item.title.toLowerCase().includes(q) || item.host.includes(q) ||
      (item.group || "").toLowerCase().includes(q))) return false;
  const stats = dwStats(item);
  if (filter === "in") return item.stock === "in";
  if (filter === "out") return item.stock === "out";
  if (filter === "coupon") return !!item.coupon;
  if (filter === "target") return !!(stats && item.targetPrice && stats.current <= item.targetPrice);
  if (filter.startsWith("type-")) return (item.watchType || "price") === filter.slice(5);
  return true;
}
function drawChart(canvas, item) {
  const pts = (item.history || []).filter(p => isFinite(p.price) || isFinite(p.value));
  const ctx = canvas.getContext("2d");
  const W = canvas.width = canvas.clientWidth * 2 || 640;
  const H = canvas.height = 220;
  ctx.clearRect(0, 0, W, H);
  if (pts.length < 2) {
    ctx.fillStyle = "#9a9ab0"; ctx.font = "24px sans-serif";
    ctx.fillText("History starts now", 16, H / 2);
    return;
  }
  const prices = pts.map(p => isFinite(p.price) ? p.price : p.value)
    .filter(v => isFinite(v));
  if (prices.length < 2) {
    ctx.fillStyle = "#9a9ab0"; ctx.font = "24px sans-serif";
    ctx.fillText("Watching for changes", 16, H / 2);
    return;
  }
  const min = Math.min(...prices), max = Math.max(...prices);
  const pad = (max - min) * 0.15 || 1;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = i => t1 > t0 ? 16 + (W - 32) * (pts[i].t - t0) / (t1 - t0)
                         : 16 + (W - 32) * i / (pts.length - 1);
  const y = v => H - 20 - (H - 40) * (v - (min - pad)) / ((max + pad) - (min - pad));
  ctx.strokeStyle = "#ff3131"; ctx.lineWidth = 3; ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.price)) : ctx.moveTo(x(i), y(p.price)));
  ctx.stroke();
  ctx.fillStyle = "#ff3131";
  ctx.beginPath(); ctx.arc(x(pts.length - 1), y(prices[prices.length - 1]), 5, 0, 7); ctx.fill();
  if (item.targetPrice) {
    ctx.strokeStyle = "#4ade80"; ctx.setLineDash([8, 8]); ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(16, y(item.targetPrice)); ctx.lineTo(W - 16, y(item.targetPrice)); ctx.stroke();
    ctx.setLineDash([]);
  }
}
async function saveField(id, patch) {
  items = await dwLoadItems();
  if (!items[id]) return;
  Object.assign(items[id], patch);
  await dwSaveItems(items);
  items = await dwLoadItems();
  render();
}
function badge(text, cls) {
  const el = document.createElement("span");
  el.className = "badge" + (cls ? " " + cls : "");
  el.textContent = text;
  return el;
}
function card(item, cheapestId) {
  const stats = dwStats(item);
  const delta = dwDropPercent(item);
  const el = document.createElement("article");
  el.className = "card" + (item.id === cheapestId ? " cheapest" : "");
  const top = document.createElement("div"); top.className = "top";
  const image = dwSafeImageUrl(item.image);
  if (image) { const img = document.createElement("img"); img.src = image; img.alt = ""; top.appendChild(img); }
  const head = document.createElement("div");
  const title = document.createElement("div");
  title.className = "title"; title.textContent = item.title; title.title = item.title;
  title.onclick = () => chrome.tabs.create({ url: item.url });
  const host = document.createElement("div");
  host.className = "host";
  host.textContent = item.host + (item.lastChecked
    ? " · checked " + new Date(item.lastChecked).toLocaleString() : "");
  head.append(title, host);
  top.appendChild(head);
  el.appendChild(top);

  const price = document.createElement("p"); price.className = "price";
  const isWatch = item.watchType && item.watchType !== "price";
  price.textContent = isWatch
    ? (item.value != null ? String(item.value) : (item.snapshot || "Watching").slice(0, 60))
    : dwMoney(stats && stats.current, item.currency);
  if (delta) {
    const d = document.createElement("span");
    d.className = "delta " + (delta < 0 ? "down" : "up");
    d.textContent = " " + (delta > 0 ? "+" : "") + delta + "% since tracking";
    price.appendChild(d);
  }
  el.appendChild(price);

  const badges = document.createElement("div"); badges.className = "badges";
  if (item.id === cheapestId) badges.appendChild(badge("Cheapest in group", "best"));
  const stock = dwStockText(item);
  if (stock) badges.appendChild(badge(stock, item.stock));
  const coupon = dwCouponText(item);
  if (coupon) badges.appendChild(badge("Coupon: " + coupon, "coupon"));
  const score = dwDealScoreText(item);
  if (score) badges.appendChild(badge(score));
  const unit = dwUnitPriceText(item);
  if (unit) badges.appendChild(badge(unit));
  if (item.targetPrice) badges.appendChild(badge("Target " + dwMoney(item.targetPrice, item.currency)));
  if (isWatch) badges.appendChild(badge(item.watchType + " watch · " + dwConditionText(item)));
  if (item.confirmChange) badges.appendChild(badge("Double-check on"));
  badges.appendChild(badge(item.checkFreq === "turbo" ? "Turbo · 15 min"
    : item.checkFreq === "hot" ? "Hot · hourly"
    : item.checkFreq === "sleepy" ? "Sleepy · daily" : "Normal checks"));
  if (item.lastError) badges.appendChild(badge("Last check: " + item.lastError, "out"));
  el.appendChild(badges);

  const canvas = document.createElement("canvas");
  el.appendChild(canvas);
  requestAnimationFrame(() => drawChart(canvas, item));

  const statsLine = document.createElement("p"); statsLine.className = "stats";
  if (isWatch) {
    const log = (item.history || []).filter(h => h.text).slice(-3)
      .map(h => `${new Date(h.t).toLocaleDateString()}: ${h.text.slice(0, 80)}`);
    statsLine.textContent = log.length ? log.join("  →  ") : "No changes yet.";
  } else {
    statsLine.textContent = stats
      ? `Low ${dwMoney(stats.low, item.currency)} · Avg ${dwMoney(stats.avg, item.currency)} · High ${dwMoney(stats.high, item.currency)} · ${stats.points} checks`
      : "";
  }
  el.appendChild(statsLine);

  const controls = document.createElement("div"); controls.className = "controls";
  const open = document.createElement("button"); open.textContent = "Open";
  open.onclick = () => chrome.tabs.create({ url: item.url });
  const check = document.createElement("button"); check.textContent = "Check now";
  check.onclick = async () => {
    check.disabled = true; check.textContent = "Checking…";
    await chrome.runtime.sendMessage({ type: "dw-check-now", id: item.id });
    items = await dwLoadItems(); render();
  };
  const targetLabel = document.createElement("label"); targetLabel.textContent = "Target";
  const target = document.createElement("input");
  target.type = "number"; target.min = "0"; target.step = "0.01";
  target.value = item.targetPrice || "";
  target.onchange = () => saveField(item.id, { targetPrice: parseFloat(target.value) || null });
  targetLabel.appendChild(target);
  const freq = document.createElement("select");
  for (const [value, label] of [["turbo", "Turbo 15m"], ["hot", "Hot 1h"], ["normal", "Normal"], ["sleepy", "Sleepy 24h"]]) {
    const opt = document.createElement("option");
    opt.value = value; opt.textContent = label;
    opt.selected = (item.checkFreq || "normal") === value;
    freq.appendChild(opt);
  }
  freq.onchange = () => saveField(item.id, { checkFreq: freq.value });
  const group = document.createElement("input");
  group.type = "text"; group.placeholder = "Group"; group.maxLength = 80;
  group.value = item.group || "";
  group.title = "Group name for multi-store comparison";
  group.onchange = () => saveField(item.id, { group: group.value.trim().slice(0, 80) || null });
  const units = document.createElement("input");
  units.type = "number"; units.min = "0"; units.step = "any"; units.placeholder = "Units";
  units.value = item.unitCount || "";
  units.title = "Units in pack, for price-per-unit";
  units.onchange = () => saveField(item.id, { unitCount: parseFloat(units.value) > 0 ? parseFloat(units.value) : null });
  const remove = document.createElement("button"); remove.textContent = "Remove";
  remove.onclick = async () => {
    items = await dwLoadItems();
    delete items[item.id];
    await dwSaveItems(items);
    items = await dwLoadItems(); render();
  };
  if (isWatch) {
    const condSel = document.createElement("select");
    condSel.title = "Alert condition";
    for (const [value, label] of [["change","Any change"],["available","Becomes available"],
        ["contains","Contains text"],["not-contains","Text disappears"],
        ["below","Below value"],["above","Above value"]]) {
      const opt = document.createElement("option");
      opt.value = value; opt.textContent = label;
      opt.selected = ((item.condition || {}).kind || "change") === value;
      condSel.appendChild(opt);
    }
    const condVal = document.createElement("input");
    condVal.type = "text"; condVal.placeholder = "text / value";
    condVal.value = (item.condition && (item.condition.text ?? item.condition.value)) ?? "";
    const applyCond = () => {
      const kind = condSel.value;
      const raw = condVal.value.trim();
      const condition = { kind };
      if (kind === "below" || kind === "above") condition.value = parseFloat(raw);
      if (kind === "contains" || kind === "not-contains") condition.text = raw;
      saveField(item.id, { condition: dwSanitizeCondition(condition, item.watchType) });
    };
    condSel.onchange = applyCond;
    condVal.onchange = applyCond;
    const confirmLabel = document.createElement("label");
    const confirmBox = document.createElement("input");
    confirmBox.type = "checkbox"; confirmBox.checked = !!item.confirmChange;
    confirmBox.title = "Require the change to persist across two checks before alerting";
    confirmBox.onchange = () => saveField(item.id, { confirmChange: confirmBox.checked });
    confirmLabel.append(confirmBox, document.createTextNode(" double-check"));
    controls.append(open, check, freq, condSel, condVal, confirmLabel, remove);
  } else {
    controls.append(open, check, targetLabel, freq, group, units, remove);
  }
  el.appendChild(controls);
  return el;
}
function render() {
  const q = ($("search").value || "").toLowerCase();
  const filter = $("filter").value;
  const mode = $("sort").value;
  const all = Object.values(items);
  const shown = all.filter(i => matches(i, q, filter));
  $("summary").textContent = `${all.length} tracked · ${shown.length} shown`;
  $("empty").hidden = all.length > 0;
  const board = $("board");
  board.replaceChildren();
  const { groups, ungrouped } = dwGroupItems(shown);
  for (const group of groups) {
    const h = document.createElement("h2");
    h.className = "group-name";
    h.textContent = group.name + " ";
    const hint = document.createElement("span");
    hint.className = "hint";
    hint.textContent = `(${group.items.length} stores, cheapest highlighted)`;
    h.appendChild(hint);
    board.appendChild(h);
    const grid = document.createElement("div");
    grid.className = "grid grouped";
    for (const item of dwSortItems(group.items, mode)) grid.appendChild(card(item, group.cheapestId));
    board.appendChild(grid);
  }
  if (ungrouped.length) {
    if (groups.length) {
      const h = document.createElement("h2");
      h.className = "group-name"; h.textContent = "Ungrouped";
      board.appendChild(h);
    }
    const grid = document.createElement("div");
    grid.className = "grid" + (groups.length ? " grouped" : "");
    for (const item of dwSortItems(ungrouped, mode)) grid.appendChild(card(item, null));
    board.appendChild(grid);
  }
  if (all.length && !shown.length) {
    const p = document.createElement("p");
    p.className = "hint"; p.textContent = "No tracked products match.";
    board.appendChild(p);
  }
}
init();
