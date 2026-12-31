// Deal Wrider dashboard: full-page cards, sorting, groups.
const $ = id => document.getElementById(id);
let items = {}, alerts = [], settings = null, customTemplates = [], pinnedTemplates = [];
const selected = new Set();
const openWatchOptions = new Set();

async function init() {
  items = await dwLoadItems();
  alerts = await dwLoadAlerts();
  settings = await dwLoadSettings();
  customTemplates = await dwLoadCustomTemplates();
  pinnedTemplates = await dwLoadPinnedTemplates();
  bindBulk(); bindTemplatesIo(); bindKeyboard(); bindGallery(); bindCompetitorImport();
  $("vacation").onclick = async () => {
    settings = await dwLoadSettings();
    settings.vacationMode = !settings.vacationMode;
    await dwSaveSettings(settings);
    render();
  };
  $("shortcuts-btn").onclick = () => { $("shortcuts").hidden = !$("shortcuts").hidden; };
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
    if (area === "local" && c.dwAlerts) { alerts = await dwLoadAlerts(); renderAlerts(); renderStats(); }
    if (area === "local" && c.dwTemplates) { customTemplates = await dwLoadCustomTemplates(); renderTemplates(); }
    if (area === "local" && c.dwPinnedTemplates) { pinnedTemplates = await dwLoadPinnedTemplates(); renderTemplates(); }
  });
  $("alerts-read").onclick = async () => {
    await chrome.runtime.sendMessage({ type: "dw-alerts-read" }).catch(() => {});
    alerts = await dwLoadAlerts(); renderAlerts();
  };
  render(); renderAlerts(); renderTemplates();
}
function downloadJson(name, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  URL.revokeObjectURL(a.href);
}
function ioStatus(text, isError) {
  const el = $("io-status");
  el.textContent = text || "";
  el.style.color = isError ? "#f87171" : "#4ade80";
}
function bindBulk() {
  const apply = async action => {
    if (!selected.size) return;
    if (action === "delete" && !confirm(`Delete ${selected.size} watch(es)?`)) return;
    items = await dwLoadItems();
    const result = dwBulkApply(items, [...selected], action);
    await dwSaveItems(result.items);
    if (action === "delete") selected.clear();
    items = await dwLoadItems(); render();
    chrome.runtime.sendMessage({ type: "dw-badge" }).catch(() => {});
  };
  $("bulk-pause").onclick = () => apply("pause");
  $("bulk-resume").onclick = () => apply("resume");
  $("bulk-delete").onclick = () => apply("delete");
  $("bulk-clear").onclick = () => { selected.clear(); render(); };
  $("bulk-export").onclick = async () => {
    items = await dwLoadItems(); settings = await dwLoadSettings();
    const subset = {};
    for (const id of selected) if (items[id]) subset[id] = items[id];
    downloadJson("deal-wrider-watches.json", dwExportBundle(subset, settings, customTemplates));
    ioStatus(`Exported ${Object.keys(subset).length} watch(es). SES credentials and alert channel URLs/tokens are never exported.`);
  };
}
function bindTemplatesIo() {
  $("export-templates").onclick = () =>
    downloadJson("wrider-templates.json", dwTemplateBundle(dwAllTemplates(customTemplates)));
  $("import-templates").onclick = () => $("import-templates-file").click();
  $("import-templates-file").onchange = async e => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      const incoming = dwParseTemplateBundle(JSON.parse(await file.text()));
      if (!incoming.length) throw new Error("none");
      const merged = [...customTemplates];
      for (const t of incoming)
        if (!dwTemplateById(t.id, merged)) merged.push(t);
      customTemplates = await dwSaveCustomTemplates(merged);
      renderTemplates();
      ioStatus(`Imported ${incoming.length} template(s).`);
    } catch { ioStatus("Could not import templates — use a wrider-template JSON file.", true); }
  };
  $("export-all").onclick = async () => {
    items = await dwLoadItems(); settings = await dwLoadSettings();
    downloadJson("deal-wrider-export.json", dwExportBundle(items, settings, customTemplates));
    ioStatus("Exported all watches. SES credentials and alert channel URLs/tokens are never exported.");
  };
  $("import-all").onclick = () => $("import-all-file").click();
  $("import-all-file").onchange = async e => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      const bundle = dwParseImportBundle(JSON.parse(await file.text()));
      if (!bundle) throw new Error("bad");
      const count = Object.keys(bundle.items).length;
      if (count) {
        items = { ...(await dwLoadItems()), ...bundle.items };
        await dwSaveItems(items); items = await dwLoadItems();
      }
      if (bundle.templates.length) {
        const merged = [...customTemplates];
        for (const t of bundle.templates) if (!dwTemplateById(t.id, merged)) merged.push(t);
        customTemplates = await dwSaveCustomTemplates(merged);
        renderTemplates();
      }
      render();
      ioStatus(count ? `Imported ${count} watch(es).` : "No watches found in that file.", !count);
    } catch { ioStatus("Could not import that file. Use a Deal Wrider JSON export.", true); }
  };
}
function bindKeyboard() {
  document.addEventListener("keydown", e => {
    const tag = (e.target && e.target.tagName) || "";
    if (e.key === "Escape") {
      selected.clear(); $("search").value = ""; render(); return;
    }
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "/") { e.preventDefault(); (document.querySelector(".toolbar").hidden ? $("template-search") : $("search")).focus(); }
    else if (e.key === "c") $("check-all").click();
    else if (e.key === "v") $("vacation").click();
    else if (e.key === "?") $("shortcuts").hidden = !$("shortcuts").hidden;
  });
}
function renderStats() {
  const stats = dwDashboardStats(items, alerts);
  const bits = [`${stats.active} active`, `${stats.paused} paused`,
    `${stats.alertsThisWeek} alert${stats.alertsThisWeek === 1 ? "" : "s"} this week`];
  if (stats.failing) bits.push(`${stats.failing} need attention`);
  if (stats.bestDrop) bits.push(`best drop ${stats.bestDrop.drop}% (${stats.bestDrop.title.slice(0, 40)})`);
  if (settings && settings.vacationMode) bits.push("🏖 vacation mode — scheduled checks paused");
  $("stats-header").textContent = bits.join(" · ");
  const vac = $("vacation");
  vac.setAttribute("aria-pressed", String(!!(settings && settings.vacationMode)));
  vac.classList.toggle("active", !!(settings && settings.vacationMode));
  vac.textContent = settings && settings.vacationMode ? "Vacation mode: ON" : "Vacation mode";
}
function bindGallery() {
  const cat = $("template-category");
  const fill = () => {
    const cur = cat.value || "all";
    cat.replaceChildren();
    for (const name of ["all", ...dwTemplateCategories(customTemplates)]) {
      const opt = document.createElement("option");
      opt.value = name; opt.textContent = name === "all" ? "All categories" : name;
      opt.selected = name === cur; cat.appendChild(opt);
    }
  };
  fill();
  $("template-search").oninput = renderTemplates;
  cat.onchange = renderTemplates;
  $("import-templates-url").onclick = async () => {
    const url = $("template-url").value.trim();
    if (!/^https:\/\//i.test(url)) { ioStatus("Template import URL must be https.", true); return; }
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const incoming = dwParseTemplateBundle(await res.json());
      if (!incoming.length) throw new Error("none");
      const merged = [...customTemplates];
      for (const t of incoming) if (!dwTemplateById(t.id, merged)) merged.push(t);
      customTemplates = await dwSaveCustomTemplates(merged);
      fill(); renderTemplates();
      ioStatus(`Imported ${incoming.length} template(s) from URL.`);
    } catch { ioStatus("Could not import templates from that URL — expected wrider-template JSON.", true); }
  };
}
function bindCompetitorImport() {
  const status = (t, err) => { const el = $("competitor-status");
    el.textContent = t || ""; el.style.color = err ? "#f87171" : "#4ade80"; };
  const run = async text => {
    const result = dwCompetitorImportItems(text);
    if (!result.count) { status("No product URLs or ASINs found in that import.", true); return; }
    items = await dwLoadItems();
    let added = 0;
    for (const [id, item] of Object.entries(result.items))
      if (!items[id]) { items[id] = item; added++; }
    await dwSaveItems(items); items = await dwLoadItems(); render();
    status(`Imported ${added} new watch(es) from ${result.source}` +
      (added < result.count ? ` (${result.count - added} already tracked)` : "") + ".");
  };
  $("competitor-import-btn").onclick = () => run($("competitor-text").value);
  $("competitor-file-btn").onclick = () => $("competitor-file").click();
  $("competitor-file").onchange = async e => {
    const f = e.target.files[0]; e.target.value = "";
    if (f) run(await f.text());
  };
}
function renderHealth() {
  const summary = dwHealthSummary(items, settings);
  const section = $("health"), list = $("health-list");
  section.hidden = !summary.needsAttention.length;
  $("health-summary").textContent = summary.needsAttention.length
    ? `(${summary.needsAttention.length} need attention · ${summary.counts.ok} healthy)` : "";
  list.replaceChildren();
  for (const { item, health } of summary.needsAttention) {
    const li = document.createElement("li");
    li.textContent = `${item.title.slice(0, 70)} — ${health.label} `;
    const repick = document.createElement("button");
    repick.textContent = "Re-pick";
    repick.setAttribute("aria-label", "Re-pick element for " + item.title);
    repick.onclick = async () => {
      const tab = await chrome.tabs.create({ url: item.url });
      const preset = { repickId: item.id, name: "Re-pick", watchType: item.watchType,
        pickPrompt: "click the element this watch should follow" };
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 700));
        try { await chrome.tabs.sendMessage(tab.id, { type: "dw-pick-watch", preset }); break; }
        catch { /* loading */ }
      }
    };
    const open = document.createElement("button");
    open.textContent = "Open";
    affiliateTitle(open, item.url, "watch", item);
    open.onclick = async () => chrome.tabs.create({ url: await openUrlFor(item.url, "watch", item) });
    li.append(repick, open);
    list.appendChild(li);
  }
}
function renderTemplates() {
  const grid = $("template-grid");
  grid.replaceChildren();
  const query = ($("template-search") && $("template-search").value) || "";
  const category = ($("template-category") && $("template-category").value) || "all";
  const shown = dwPinnedTemplatesFirst(dwTemplateGallery(customTemplates, query, category), pinnedTemplates);
  if (!shown.length) {
    const p = document.createElement("p"); p.className = "hint";
    p.textContent = "No templates match — try another search or category.";
    grid.appendChild(p);
  }
  for (const t of shown) {
    const el = document.createElement("article");
    el.className = "card template-card";
    const h = document.createElement("div");
    h.className = "title"; h.textContent = `${t.icon} ${t.name}`; h.title = t.name;
    const desc = document.createElement("p"); desc.className = "stats template-desc";
    desc.textContent = t.description; desc.title = t.description;
    const meta = document.createElement("p"); meta.className = "stats template-meta";
    meta.textContent = `${t.category || dwTemplateCategory(t)} · ${t.watchType} · ${dwConditionText({ condition: t.condition })} · ${t.checkFreq} checks`;
    meta.title = meta.textContent;
    const actions = document.createElement("div"); actions.className = "template-actions";
    if (t.suggestedUrl) {
      const open = document.createElement("button");
      open.textContent = "Open site";
      open.className = "primary";
      open.setAttribute("aria-label", "Open suggested site for " + t.name);
      open.onclick = () => chrome.tabs.create({ url: t.suggestedUrl });
      actions.appendChild(open);
    }
    const howPanel = document.createElement("div");
    howPanel.className = "template-how"; howPanel.hidden = true;
    howPanel.id = "how-" + String(t.id).replace(/[^a-zA-Z0-9_-]/g, "-");
    const ex = document.createElement("p"); ex.className = "stats"; ex.textContent = t.example;
    const how = document.createElement("p"); how.className = "stats";
    how.textContent = "Open the Deal Wrider popup on the page → Templates → " + t.name + ".";
    howPanel.append(ex, how);
    const howBtn = document.createElement("button");
    howBtn.textContent = "How to use";
    howBtn.setAttribute("aria-label", "How to use the " + t.name + " template");
    howBtn.setAttribute("aria-expanded", "false");
    howBtn.setAttribute("aria-controls", howPanel.id);
    howBtn.onclick = () => {
      howPanel.hidden = !howPanel.hidden;
      howBtn.setAttribute("aria-expanded", String(!howPanel.hidden));
    };
    actions.appendChild(howBtn);
    const isPinned = pinnedTemplates.includes(t.id);
    if (isPinned) el.classList.add("pinned");
    actions.appendChild(pinButton(isPinned, "template: " + t.name, async () => {
      pinnedTemplates = await dwTogglePinnedTemplate(t.id);
      renderTemplates();
    }));
    el.append(h, desc, meta, actions, howPanel);
    grid.appendChild(el);
  }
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
    const alertItem = a.itemId ? items[a.itemId] : null;
    if (a.url) affiliateTitle(li, a.url, "alert", alertItem);
    li.onclick = async () => {
      if (!a.url) return;
      chrome.tabs.create({ url: await openUrlFor(a.url, "alert", alertItem) });
    };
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
  if (filter === "paused") return !!item.paused;
  if (filter === "failing") return ["broken", "botwalled", "failing", "stale"].includes(dwWatchHealth(item, settings).status);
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
    ctx.fillStyle = "#9a9a9a"; ctx.font = "24px sans-serif";
    ctx.fillText("History starts now", 16, H / 2);
    return;
  }
  const prices = pts.map(p => isFinite(p.price) ? p.price : p.value)
    .filter(v => isFinite(v));
  if (prices.length < 2) {
    ctx.fillStyle = "#9a9a9a"; ctx.font = "24px sans-serif";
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
  const pointValue = p => isFinite(p.price) ? p.price : p.value;
  pts.forEach((p, i) => i ? ctx.lineTo(x(i), y(pointValue(p))) : ctx.moveTo(x(i), y(pointValue(p))));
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
// 0.9.3 affiliate hook: returns the URL to open. Unchanged unless the hook is
// active and this is an alert/watch open with a real price benefit.
async function openUrlFor(url, source, item) {
  if (!DW_AFFILIATE_ENABLED) return url;
  return (await dwResolveOpenUrl(url, source, item)).url;
}
function affiliateTitle(el, url, source, item) {
  if (!DW_AFFILIATE_ENABLED) return;
  if (dwAffiliateOpenUrl(url, source, item, settings).tagged) el.title = DW_AFFILIATE_TOOLTIP;
}
function pinButton(pinned, label, onToggle) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "pin-btn" + (pinned ? " pinned" : "");
  b.textContent = pinned ? "Unpin" : "Pin";
  b.setAttribute("aria-pressed", String(!!pinned));
  b.setAttribute("aria-label", (pinned ? "Unpin " : "Pin ") + label);
  b.title = pinned ? "Unpin from the top" : "Pin to the top";
  b.onclick = onToggle;
  return b;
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
  el.className = "card" + (item.id === cheapestId ? " cheapest" : "") + (item.paused ? " paused" : "");
  const selectLabel = document.createElement("label");
  selectLabel.className = "select-watch";
  const selectBox = document.createElement("input");
  selectBox.type = "checkbox"; selectBox.checked = selected.has(item.id);
  selectBox.setAttribute("aria-label", "Select watch: " + item.title);
  selectBox.onchange = () => {
    if (selectBox.checked) selected.add(item.id); else selected.delete(item.id);
    renderBulk();
  };
  selectLabel.append(selectBox, document.createTextNode(" select"));
  el.appendChild(selectLabel);
  const top = document.createElement("div"); top.className = "top";
  const image = dwSafeImageUrl(item.image);
  if (image) { const img = document.createElement("img"); img.src = image; img.alt = ""; top.appendChild(img); }
  const head = document.createElement("div");
  const title = document.createElement("div");
  title.className = "title"; title.textContent = item.title; title.title = item.title;
  affiliateTitle(title, item.url, "watch", item);
  title.onclick = async () => chrome.tabs.create({ url: await openUrlFor(item.url, "watch", item) });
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
  const eff = dwEffectivePriceText(item);
  if (eff) badges.appendChild(badge(eff, "coupon"));
  if (item.variantStock)
    badges.appendChild(badge("Your variant: " + (item.variantStock === "in" ? "in stock" : "out of stock"),
      item.variantStock === "in" ? "in" : "out"));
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
  const health = dwWatchHealth(item, settings);
  if (health.status !== "ok")
    badges.appendChild(badge(health.label, health.status === "paused" ? "" : "out"));
  const tpl = item.templateId && dwTemplateById(item.templateId, customTemplates);
  if (tpl) badges.appendChild(badge(tpl.icon + " " + tpl.name));
  if (item.ignorePatterns && item.ignorePatterns.length)
    badges.appendChild(badge(`Ignoring ${item.ignorePatterns.length} pattern(s)`));
  if (item.tolerancePercent) badges.appendChild(badge(`±${item.tolerancePercent}% tolerance`));
  if (item.minChangePercent) badges.appendChild(badge(`Min change ${item.minChangePercent}%`));
  el.appendChild(badges);
  const diag = dwDiagnosticsText(item, settings);
  if (diag) {
    const diagLine = document.createElement("p");
    diagLine.className = "stats diag";
    diagLine.textContent = "Diagnostics: " + diag;
    el.appendChild(diagLine);
  }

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
  open.className = "primary";
  affiliateTitle(open, item.url, "watch", item);
  open.onclick = async () => chrome.tabs.create({ url: await openUrlFor(item.url, "watch", item) });
  const pin = pinButton(item.pinned === true, "watch: " + item.title,
    () => saveField(item.id, { pinned: !(item.pinned === true) }));
  const copyLink = document.createElement("button"); copyLink.textContent = "Copy clean link";
  copyLink.title = "Copy this watch link without tracking parameters";
  copyLink.setAttribute("aria-label", "Copy clean link: " + item.title);
  copyLink.onclick = async () => {
    const clean = dwCleanShareUrl(item.url, item.canonicalUrl);
    dwShowToast(await dwCopyText(clean) ? "Clean link copied" : "Copy failed — " + clean);
  };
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
  const pauseBtn = document.createElement("button");
  pauseBtn.textContent = item.paused ? "Resume" : "Pause";
  pauseBtn.setAttribute("aria-label", (item.paused ? "Resume watch: " : "Pause watch: ") + item.title);
  pauseBtn.onclick = () => saveField(item.id, { paused: !item.paused });
  const repick = document.createElement("button");
  repick.textContent = "Re-pick element";
  repick.title = "Open the page and click the element again (fixes broken selectors)";
  repick.onclick = async () => {
    repick.disabled = true; repick.textContent = "Opening page…";
    const tab = await chrome.tabs.create({ url: item.url });
    const preset = { repickId: item.id, name: "Re-pick", watchType: item.watchType,
      pickPrompt: "click the element this watch should follow" };
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 700));
      try {
        await chrome.tabs.sendMessage(tab.id, { type: "dw-pick-watch", preset });
        break; // any response (picked or Esc) ends the retry loop
      } catch { /* page still loading */ }
    }
    repick.disabled = false; repick.textContent = "Re-pick element";
  };
  const saveTpl = document.createElement("button");
  saveTpl.textContent = "Save as template";
  saveTpl.onclick = async () => {
    const name = prompt("Template name", item.title.slice(0, 60));
    if (!name) return;
    const tpl = dwTemplateFromItem(item, name);
    if (!tpl) return;
    customTemplates = await dwSaveCustomTemplates(
      [...customTemplates.filter(t => t.id !== tpl.id), tpl]);
    renderTemplates();
    ioStatus(`Saved template “${tpl.name}”.`);
  };
  const remove = document.createElement("button"); remove.textContent = "Remove";
  remove.setAttribute("aria-label", "Remove watch: " + item.title);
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
    controls.append(open, copyLink, check, pin, pauseBtn, freq, condSel, condVal, confirmLabel, repick, saveTpl, remove);
  } else {
    controls.append(open, copyLink, check, pin, pauseBtn, targetLabel, freq, group, units, repick, saveTpl, remove);
  }
  // Anti-noise v2 controls (all watch types)
  const noise = document.createElement("div");
  noise.className = "controls noise";
  const ignoreLabel = document.createElement("label");
  ignoreLabel.textContent = "Ignore";
  const ignore = document.createElement("input");
  ignore.type = "text"; ignore.placeholder = "text or /regex/ per line, ; separated";
  ignore.title = "Ignore patterns: plain text or /regex/flags, separated by ; — stripped before comparing";
  ignore.setAttribute("aria-label", "Ignore patterns for " + item.title);
  ignore.value = (item.ignorePatterns || []).join("; ");
  ignore.onchange = () => saveField(item.id,
    { ignorePatterns: dwSanitizeIgnorePatterns(ignore.value.split(";")) });
  ignoreLabel.appendChild(ignore);
  const tolLabel = document.createElement("label");
  tolLabel.textContent = "Tolerance %";
  const tol = document.createElement("input");
  tol.type = "number"; tol.min = "0"; tol.max = "100"; tol.step = "any";
  tol.value = item.tolerancePercent || "";
  tol.title = "Ignore numeric moves within this percent";
  tol.onchange = () => saveField(item.id, { tolerancePercent: dwClampPercent(parseFloat(tol.value)) });
  tolLabel.appendChild(tol);
  const magLabel = document.createElement("label");
  magLabel.textContent = "Min change %";
  const mag = document.createElement("input");
  mag.type = "number"; mag.min = "0"; mag.max = "100"; mag.step = "any";
  mag.value = item.minChangePercent || "";
  mag.title = "Only alert when a numeric move is at least this percent";
  mag.onchange = () => saveField(item.id, { minChangePercent: dwClampPercent(parseFloat(mag.value)) });
  magLabel.appendChild(mag);
  noise.append(ignoreLabel, tolLabel, magLabel);
  // Keep common actions visible and tuck less-used settings into a disclosure.
  const more = document.createElement("details");
  more.className = "watch-more";
  more.open = openWatchOptions.has(item.id);
  const moreSummary = document.createElement("summary");
  moreSummary.textContent = "More options";
  const advanced = document.createElement("div");
  advanced.className = "controls advanced";
  const secondary = isWatch
    ? [copyLink, freq, ...[...controls.children].filter(c => c.tagName === "LABEL"), repick, saveTpl, remove]
    : [copyLink, freq, group, units, repick, saveTpl, remove];
  advanced.append(...secondary);
  more.append(moreSummary, advanced, noise);
  more.addEventListener("toggle", () => {
    if (more.open) openWatchOptions.add(item.id); else openWatchOptions.delete(item.id);
  });
  el.appendChild(controls);
  el.appendChild(more);
  return el;
}
function renderBulk() {
  for (const id of [...selected]) if (!items[id]) selected.delete(id);
  $("bulk-bar").hidden = !selected.size;
  $("bulk-count").textContent = selected.size + " selected";
}
function render() {
  renderStats(); renderBulk(); renderHealth();
  const q = ($("search").value || "").toLowerCase();
  const filter = $("filter").value;
  const mode = $("sort").value;
  const all = Object.values(items);
  const shown = all.filter(i => matches(i, q, filter));
  $("summary").textContent = `${all.length} tracked · ${shown.length} shown`;
  $("empty").hidden = all.length > 0;
  $("nav-watches").hidden = all.length === 0;
  document.querySelector(".toolbar").hidden = all.length === 0 && !(settings && settings.vacationMode);
  const board = $("board");
  board.replaceChildren();
  const pinnedWatches = shown.filter(i => i.pinned === true);
  const restShown = shown.filter(i => i.pinned !== true);
  if (pinnedWatches.length) {
    const h = document.createElement("h2");
    h.className = "group-name pinned-head"; h.textContent = "Pinned ";
    const hint = document.createElement("span");
    hint.className = "hint"; hint.textContent = "(" + pinnedWatches.length + ")";
    h.appendChild(hint);
    board.appendChild(h);
    const grid = document.createElement("div");
    grid.className = "grid pinned-grid";
    for (const item of dwSortItems(pinnedWatches, mode)) grid.appendChild(card(item, null));
    board.appendChild(grid);
  }
  const { groups, ungrouped } = dwGroupItems(restShown);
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
    if (groups.length || pinnedWatches.length) {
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
    p.className = "hint"; p.textContent = "No watches match — try clearing search or filter (Esc).";
    board.appendChild(p);
  }
}
init();
