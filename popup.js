// Deal Wrider popup.
const $ = id => document.getElementById(id);
let items = {}, settings, tab = null, found = null, currentId = null, customTemplates = [], pinnedTemplates = [];
function itemCurrency(item) { return (item && item.currency) || (found && found.currency) || "USD"; }
async function init() {
  items = await dwLoadItems();
  settings = await dwLoadSettings();
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { $("site-name").textContent = new URL(tab.url).hostname; } catch { $("site-name").textContent = "—"; }
  $("check-hours").value = settings.checkHours;
  $("drop-percent").value = settings.dropPercent;
  $("notifications").checked = settings.notifications;
  $("alert-mode").value = settings.alertMode || "instant";
  $("quiet-enabled").checked = !!settings.quietEnabled;
  $("quiet-start").value = settings.quietStart || "22:00";
  $("quiet-end").value = settings.quietEnd || "07:00";
  $("vacation-mode").checked = !!settings.vacationMode;
  // Affiliate toggle is only shown when the kill switch is on.
  if (DW_AFFILIATE_ENABLED) {
    $("affiliate-row").hidden = false;
    $("affiliate-hint").hidden = false;
    $("affiliate-links").checked = settings.affiliateLinks === true;
  }
  customTemplates = await dwLoadCustomTemplates();
  pinnedTemplates = await dwLoadPinnedTemplates();
  renderTemplates(); bindOnboarding();
  const openDash = () => chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
  $("open-dashboard").onclick = openDash;
  $("open-dashboard-2").onclick = openDash;
  bindTabs(); bindSettings(); renderTracked();
  await loadSes();
  await loadChannels();
  await detect();

  // Gentle review invitation: counts this open as one genuine use and shows
  // the prompt only after 3+ days and 5+ uses (never again once dismissed or rated).
  if (typeof WriderReviewPrompt !== "undefined") {
    WriderReviewPrompt.maybeShow({ extensionName: "Deal Wrider", requireStoreInstall: true }).catch(() => {});
  }
}
async function detect() {
  found = null;
  try { found = await chrome.tabs.sendMessage(tab.id, { type: "dw-extract" }); } catch { /* no content script */ }
  renderProduct();
}
function metaLine(item, currency) {
  const bits = [];
  const stock = dwStockText(item);
  if (stock) bits.push(stock);
  const coupon = dwCouponText(item);
  if (coupon) bits.push("Coupon: " + coupon);
  const eff = dwEffectivePriceText(item);
  if (eff) bits.push(eff);
  if (item.variantStock) bits.push("Your variant: " + (item.variantStock === "in" ? "in stock" : "out of stock"));
  const unit = dwUnitPriceText(item);
  if (unit) bits.push(unit);
  const score = dwDealScoreText(item);
  if (score) bits.push(score);
  return bits.join(" · ");
}
function renderProduct() {
  const has = !!found;
  $("found").hidden = !has;
  $("not-found").hidden = has;
  if (!has) return;
  currentId = dwVariantWatchId(found.url, found.variantKey);
  // 0.8.6 and earlier stored page watches under the plain page id. If this
  // page already has that watch and no variant-specific one, keep using it
  // so an upgrade never shows a tracked product as untracked or duplicates it.
  if (!items[currentId]) {
    const legacyId = dwIdFor(found.url);
    if (legacyId !== currentId && items[legacyId]) currentId = legacyId;
  }
  const existing = items[currentId];
  const currency = itemCurrency(existing || found);
  $("p-title").textContent = found.title;
  $("p-price").textContent = dwMoney(found.price, currency);
  const preview = existing
    ? { ...existing, stock: found.stock || existing.stock, coupon: found.coupon || existing.coupon,
        promo: found.promo || existing.promo, variantStock: found.variantStock || existing.variantStock,
        category: found.category || existing.category,
        history: [...(existing.history || []), { t: Date.now(), price: found.price }] }
    : { ...found, history: [{ t: Date.now(), price: found.price }] };
  $("p-meta").textContent = metaLine(preview, currency);
  $("p-source").textContent = existing
    ? `Tracking since ${new Date(existing.addedAt).toLocaleDateString()} · via ${found.source}`
    : `Found via ${found.source}`;
  const image = dwSafeImageUrl(found.image);
  if (image) { $("p-image").src = image; $("p-image").hidden = false; } else $("p-image").hidden = true;
  $("target-currency").textContent = currency === "USD" ? "$" : currency + " ";
  $("target").value = existing && existing.targetPrice ? existing.targetPrice
    : Math.floor(found.price * 0.9 * 100) / 100;
  $("check-freq").value = (existing && existing.checkFreq) || "normal";
  $("group").value = (existing && existing.group) || "";
  $("unit-count").value = (existing && existing.unitCount) || "";
  $("unit-label").value = (existing && existing.unitLabel) || "";
  $("track").textContent = existing ? "Update tracking" : "Track this product";
  $("untrack").hidden = !existing;
  drawChart(existing);
  const stats = existing && dwStats(existing);
  $("p-stats").textContent = stats && stats.points > 1
    ? `Low ${dwMoney(stats.low, currency)} · Avg ${dwMoney(stats.avg, currency)} · High ${dwMoney(stats.high, currency)} · ${dwDealScoreText(existing)}`
    : existing ? "History starts now — checks will build the chart." : "";
}
function drawChart(item) {
  const canvas = $("chart");
  if (!item || item.history.length < 2) { canvas.hidden = true; return; }
  canvas.hidden = false;
  const ctx = canvas.getContext("2d");
  const { width: W, height: H } = canvas;
  ctx.clearRect(0, 0, W, H);
  const pts = item.history;
  const pointValue = p => isFinite(p.price) ? p.price : p.value;
  const prices = pts.map(pointValue);
  const min = Math.min(...prices), max = Math.max(...prices);
  const pad = (max - min) * 0.15 || 1;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = i => t1 > t0 ? 8 + (W - 16) * (pts[i].t - t0) / (t1 - t0)
                         : 8 + (W - 16) * i / (pts.length - 1);
  const y = v => H - 10 - (H - 20) * (v - (min - pad)) / ((max + pad) - (min - pad));
  ctx.strokeStyle = "#ff3131"; ctx.lineWidth = 2; ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(x(i), y(pointValue(p))) : ctx.moveTo(x(i), y(pointValue(p))));
  ctx.stroke();
  if (item.targetPrice) {
    ctx.strokeStyle = "#4ade80"; ctx.setLineDash([4, 4]); ctx.beginPath();
    ctx.moveTo(8, y(item.targetPrice)); ctx.lineTo(W - 8, y(item.targetPrice)); ctx.stroke();
    ctx.setLineDash([]);
  }
}
function renderTracked() {
  const list = $("item-list");
  list.replaceChildren();
  const q = ($("search").value || "").toLowerCase();
  const all = dwPinnedFirst(dwSortItems(Object.values(items), "added"), i => i.pinned === true);
  $("tracked-count").textContent = all.length ? String(all.length) : "";
  const shown = all.filter(i => i.title.toLowerCase().includes(q) || i.host.includes(q) ||
    (i.group || "").toLowerCase().includes(q));
  $("item-list-empty").hidden = shown.length > 0;
  $("item-list-empty").textContent = all.length ? "No tracked products match." : "Nothing tracked yet. Open a product page and hit Track.";
  for (const item of shown) {
    const stats = dwStats(item);
    const delta = dwDropPercent(item);
    const li = document.createElement("li");
    const image = dwSafeImageUrl(item.image);
    if (image) { const img = document.createElement("img"); img.src = image; li.appendChild(img); }
    const meta = document.createElement("div"); meta.className = "meta";
    const t = document.createElement("div"); t.className = "t"; t.textContent = item.title; t.title = item.title;
    if (DW_AFFILIATE_ENABLED && dwAffiliateOpenUrl(item.url, "watch", item, settings).tagged)
      t.title = DW_AFFILIATE_TOOLTIP;
    t.onclick = async () => chrome.tabs.create({
      url: DW_AFFILIATE_ENABLED ? (await dwResolveOpenUrl(item.url, "watch", item)).url : item.url });
    const sub = document.createElement("div"); sub.className = "sub";
    const bits = [item.host];
    if (item.watchType && item.watchType !== "price")
      bits.push(item.watchType + " watch · " + dwConditionText(item));
    if (item.group) bits.push(item.group);
    if (item.targetPrice) bits.push("target " + dwMoney(item.targetPrice, item.currency));
    const extra = metaLine(item, item.currency);
    if (extra) bits.push(extra);
    if (item.checkFreq && item.checkFreq !== "normal") bits.push(item.checkFreq);
    if (item.paused) bits.push("paused");
    const health = dwWatchHealth(item, settings);
    if (health.status === "broken" || health.status === "failing") bits.push(health.label);
    if (item.lastError) bits.push("last check: " + item.lastError);
    sub.textContent = bits.join(" · ");
    meta.append(t, sub);
    const now = document.createElement("div");
    const price = document.createElement("span");
    price.className = "now";
    price.textContent = item.watchType && item.watchType !== "price"
      ? (item.value != null ? String(item.value)
        : (item.snapshot || "").slice(0, 24) || "watching")
      : dwMoney(stats && stats.current, item.currency);
    now.appendChild(price);
    if (delta) {
      now.appendChild(document.createTextNode(" "));
      const change = document.createElement("span");
      change.className = delta < 0 ? "down" : "up";
      change.textContent = (delta > 0 ? "+" : "") + delta + "%";
      now.appendChild(change);
    }
    const pin = document.createElement("button");
    const isPinned = item.pinned === true;
    pin.className = "pin-btn" + (isPinned ? " pinned" : "");
    pin.textContent = isPinned ? "★" : "☆";
    pin.title = isPinned ? "Unpin from the top" : "Pin to the top";
    pin.setAttribute("aria-pressed", String(isPinned));
    pin.setAttribute("aria-label", (isPinned ? "Unpin " : "Pin ") + item.title);
    pin.onclick = async () => {
      items = await dwLoadItems();
      if (items[item.id]) {
        if (items[item.id].pinned === true) delete items[item.id].pinned;
        else items[item.id].pinned = true;
        await dwSaveItems(items);
      }
      items = await dwLoadItems();
      renderTracked();
    };
    const remove = document.createElement("button");
    remove.textContent = "✕"; remove.title = "Stop tracking";
    remove.onclick = async () => {
      items = await dwLoadItems();
      delete items[item.id];
      await dwSaveItems(items);
      renderTracked(); renderProduct();
    };
    li.append(meta, now, pin, remove);
    if (isPinned) li.classList.add("pinned");
    list.appendChild(li);
  }
}
function bindTabs() {
  document.querySelectorAll("#tabs button").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b === btn));
      for (const page of ["product", "tracked", "templates", "settings"])
        $("tab-" + page).hidden = page !== btn.dataset.tab;
      if (btn.dataset.tab === "tracked") $("search").focus();
    };
  });
  $("search").oninput = renderTracked;
  $("check-now").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Checking…";
    await chrome.runtime.sendMessage({ type: "dw-check-now" });
    items = await dwLoadItems();
    renderTracked(); renderProduct();
    e.target.disabled = false; e.target.textContent = "Check all prices now";
  };
  $("track").onclick = async () => {
    const target = parseFloat($("target").value) || null;
    const unitCount = parseFloat($("unit-count").value) || null;
    items = await dwLoadItems();
    const existing = items[currentId];
    const fields = {
      targetPrice: target,
      checkFreq: $("check-freq").value,
      group: $("group").value.trim().slice(0, 80) || null,
      unitCount: unitCount > 0 ? unitCount : null,
      unitLabel: $("unit-label").value.trim().slice(0, 24) || null,
      stock: found.stock || (existing && existing.stock) || null,
      coupon: found.coupon || (existing && existing.coupon) || null,
      promo: found.promo || (existing && existing.promo) || null,
      variantStock: found.variantStock || (existing && existing.variantStock) || null,
      category: found.category || (existing && existing.category) || null
    };
    if (existing) {
      Object.assign(existing, fields);
      existing.title = found.title;
      existing.variant = found.variant || existing.variant || null;
      existing.image = dwSafeImageUrl(found.image) || existing.image;
      existing.url = found.url; existing.host = found.host;
      if (found.canonicalUrl) existing.canonicalUrl = found.canonicalUrl;
      if (found.currency) existing.currency = found.currency;
    } else {
      const point = { t: Date.now(), price: found.price };
      if (found.stock) point.stock = found.stock;
      if (found.coupon) point.coupon = found.coupon;
      items[currentId] = {
        id: currentId, url: found.url, host: found.host, title: found.title,
        canonicalUrl: found.canonicalUrl || null,
        image: dwSafeImageUrl(found.image), currency: found.currency || "USD",
        selector: found.selector || null,
        variant: found.variant || null,
        addedAt: Date.now(), lastChecked: Date.now(), lastError: null,
        history: [point], ...fields
      };
    }
    await dwSaveItems(items);
    items = await dwLoadItems();
    renderTracked(); renderProduct();
  };
  $("untrack").onclick = async () => {
    items = await dwLoadItems();
    delete items[currentId];
    await dwSaveItems(items);
    renderTracked(); renderProduct();
  };
  $("pick").onclick = async () => {
    chrome.tabs.sendMessage(tab.id, { type: "dw-pick" }).catch(() => {});
    window.close();
  };
  const pickWatch = async () => {
    chrome.tabs.sendMessage(tab.id, { type: "dw-pick-watch" }).catch(() => {});
    window.close();
  };
  $("pick-watch").onclick = pickWatch;
  $("pick-watch-2").onclick = pickWatch;
  const copyCleanLink = async () => {
    const clean = found
      ? dwCleanShareUrl(found.url, found.canonicalUrl)
      : dwCleanShareUrl(tab && tab.url);
    dwShowToast(await dwCopyText(clean) ? "Clean link copied" : "Copy failed — " + clean);
  };
  $("copy-clean-link").onclick = copyCleanLink;
  $("copy-clean-link-2").onclick = copyCleanLink;
}
function setImportStatus(text, isError) {
  const el = $("import-status");
  el.hidden = !text;
  el.textContent = text || "";
  el.style.color = isError ? "#f87171" : "#4ade80";
}
function bindSettings() {
  const save = async () => {
    settings = dwSanitizeSettings({
      ...(settings || {}),
      checkHours: Math.min(72, Math.max(1, Number($("check-hours").value) || 6)),
      dropPercent: Math.min(90, Math.max(1, Number($("drop-percent").value) || 10)),
      notifications: $("notifications").checked,
      alertMode: $("alert-mode").value,
      quietEnabled: $("quiet-enabled").checked,
      quietStart: $("quiet-start").value,
      quietEnd: $("quiet-end").value,
      vacationMode: $("vacation-mode").checked,
      ...(DW_AFFILIATE_ENABLED ? { affiliateLinks: $("affiliate-links").checked } : {})
    });
    await dwSaveSettings(settings);
  };
  $("check-hours").onchange = save;
  $("drop-percent").onchange = save;
  $("notifications").onchange = save;
  for (const id of ["alert-mode", "quiet-enabled", "quiet-start", "quiet-end", "vacation-mode", ...(DW_AFFILIATE_ENABLED ? ["affiliate-links"] : [])])
    $(id).onchange = save;
  $("flush-digest").onclick = async e => {
    e.target.disabled = true;
    await chrome.runtime.sendMessage({ type: "dw-flush-digest" }).catch(() => {});
    e.target.disabled = false;
  };
  $("export").onclick = async () => {
    items = await dwLoadItems();
    settings = await dwLoadSettings();
    const blob = new Blob([JSON.stringify(
      dwExportBundle(items, settings, customTemplates), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "deal-wrider-export.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $("import").onclick = () => $("import-file").click();
  $("import-file").onchange = async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("not an object");
      let imported = 0;
      const bundle = dwParseImportBundle(parsed);
      if (bundle && bundle.templates.length) {
        const merged = [...customTemplates];
        for (const t of bundle.templates) if (!dwTemplateById(t.id, merged)) merged.push(t);
        customTemplates = await dwSaveCustomTemplates(merged);
        renderTemplates();
      }
      if (parsed.items) {
        const clean = dwSanitizeItems(parsed.items);
        imported = Object.keys(clean).length;
        if (imported) {
          items = { ...(await dwLoadItems()), ...clean };
          await dwSaveItems(items);
          items = await dwLoadItems();
          renderTracked(); renderProduct();
        }
      }
      if (parsed.settings) {
        settings = dwSanitizeSettings(parsed.settings);
        await dwSaveSettings(settings);
        $("check-hours").value = settings.checkHours;
        $("drop-percent").value = settings.dropPercent;
        $("notifications").checked = settings.notifications;
  $("alert-mode").value = settings.alertMode || "instant";
  $("quiet-enabled").checked = !!settings.quietEnabled;
  $("quiet-start").value = settings.quietStart || "22:00";
  $("quiet-end").value = settings.quietEnd || "07:00";
  $("vacation-mode").checked = !!settings.vacationMode;
  customTemplates = await dwLoadCustomTemplates();
  renderTemplates(); bindOnboarding();
      }
      if (!imported && !parsed.settings) {
        setImportStatus("No tracked products or settings found in that file.", true);
        return;
      }
      const bits = [];
      if (imported) bits.push(`imported ${imported} product${imported === 1 ? "" : "s"}`);
      if (parsed.settings) bits.push("updated settings");
      setImportStatus(bits.join(" · ") + ".", false);
    } catch {
      setImportStatus("Could not import that file. Use a Deal Wrider JSON export.", true);
    }
  };
}
async function loadSes() {
  const ses = await dwLoadSes();
  $("ses-enabled").checked = ses.enabled;
  $("ses-region").value = ses.region || "";
  $("ses-from").value = ses.from || "";
  $("ses-to").value = ses.to || "";
  $("ses-key").value = ses.accessKeyId || "";
  $("ses-secret").value = ses.secretAccessKey || "";
  const save = async () => {
    const region = $("ses-region").value.trim() || "us-east-1";
    const status = $("ses-status");
    if (!dwValidSesRegion(region)) {
      status.hidden = false;
      status.textContent = "Invalid AWS region — use a region like us-east-1. SES settings not saved.";
      status.style.color = "#f87171";
      return false;
    }
    await dwSaveSes({
      enabled: $("ses-enabled").checked,
      region,
      from: $("ses-from").value.trim(),
      to: $("ses-to").value.trim(),
      accessKeyId: $("ses-key").value.trim(),
      secretAccessKey: $("ses-secret").value.trim()
    });
    return true;
  };
  for (const id of ["ses-enabled","ses-region","ses-from","ses-to","ses-key","ses-secret"])
    $(id).onchange = save;
  $("ses-test").onclick = async e => {
    if (!(await save())) return;
    e.target.disabled = true;
    const status = $("ses-status");
    status.hidden = false; status.textContent = "Sending…"; status.style.color = "";
    const res = await chrome.runtime.sendMessage({ type: "dw-ses-test" })
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
    status.textContent = res && res.ok ? "Test email sent — check your inbox."
      : "Failed: " + ((res && res.error) || "unknown error");
    status.style.color = res && res.ok ? "#4ade80" : "#f87171";
    e.target.disabled = false;
  };
}
function renderTemplates() {
  const list = $("template-list");
  if (!list) return;
  list.replaceChildren();
  for (const t of dwPinnedTemplatesFirst(dwAllTemplates(customTemplates), pinnedTemplates)) {
    const row = document.createElement("div");
    row.className = "template-row";
    const head = document.createElement("div");
    head.className = "t"; head.textContent = `${t.icon} ${t.name}`;
    const desc = document.createElement("div");
    desc.className = "sub"; desc.textContent = t.description + " " + t.pickPrompt;
    const use = document.createElement("button");
    use.textContent = "Use on this page";
    use.className = "primary";
    use.setAttribute("aria-label", "Use template " + t.name + " on this page");
    use.onclick = async () => {
      const preset = { id: t.id, name: t.name, watchType: t.watchType,
        condition: t.condition, checkFreq: t.checkFreq,
        confirmChange: t.confirmChange, pickPrompt: t.pickPrompt };
      try {
        await chrome.tabs.sendMessage(tab.id, { type: "dw-pick-watch", preset });
        window.close();
      } catch {
        $("template-status").textContent =
          "Can't pick on this page — open the site first" +
          (t.suggestedUrl ? ", e.g. " + t.suggestedUrl : "") + ", then use the template.";
      }
    };
    row.append(head, desc, use);
    if (t.suggestedUrl) {
      const open = document.createElement("button");
      open.textContent = "Open site";
      open.onclick = () => chrome.tabs.create({ url: t.suggestedUrl });
      row.appendChild(open);
    }
    const pinnedTpl = pinnedTemplates.includes(t.id);
    const pinTpl = document.createElement("button");
    pinTpl.className = "pin-btn" + (pinnedTpl ? " pinned" : "");
    pinTpl.textContent = pinnedTpl ? "Unpin" : "Pin";
    pinTpl.setAttribute("aria-pressed", String(pinnedTpl));
    pinTpl.setAttribute("aria-label", (pinnedTpl ? "Unpin template " : "Pin template ") + t.name);
    pinTpl.onclick = async () => { pinnedTemplates = await dwTogglePinnedTemplate(t.id); renderTemplates(); };
    row.appendChild(pinTpl);
    if (pinnedTpl) row.classList.add("pinned");
    list.appendChild(row);
  }
}
function bindOnboarding() {
  const show = settings && !settings.onboarded && !Object.keys(items).length;
  $("onboarding").hidden = !show;
  if (!show) return;
  let step = 1;
  const finish = async () => {
    settings = dwSanitizeSettings({ ...(settings || {}), onboarded: true });
    await dwSaveSettings(settings);
    $("onboarding").hidden = true;
  };
  $("onboard-next").onclick = () => {
    step++;
    if (step > 3) { finish(); return; }
    for (let i = 1; i <= 3; i++) $("onboard-step-" + i).hidden = i !== step;
    $("onboard-next").textContent = step === 3 ? "Got it" : "Next";
  };
  $("onboard-skip").onclick = finish;
  $("onboard-pick").onclick = async () => {
    await finish();
    chrome.tabs.sendMessage(tab.id, { type: "dw-pick-watch" }).catch(() => {});
    window.close();
  };
}
init();

// Optional alert channels: ntfy (recommended), Discord, Slack, Pushover.
const DW_CHANNEL_FIELDS = {
  ntfy: { "ntfy-url": "topicUrl", "ntfy-token": "token" },
  discord: { "discord-url": "webhookUrl" },
  slack: { "slack-url": "webhookUrl" },
  pushover: { "pushover-token": "appToken", "pushover-user": "userKey" }
};
function channelStatus(id, text, state) {
  const el = $(id + "-status");
  el.hidden = !text;
  el.textContent = text || "";
  el.style.color = state === "ok" ? "#4ade80" : state === "error" ? "#f87171" : "";
}
async function loadChannels() {
  let channels = await dwLoadAlertChannels();
  for (const id of DW_ALERT_CHANNEL_IDS) {
    const cfg = channels[id];
    $(id + "-enabled").checked = cfg.enabled;
    for (const [elId, key] of Object.entries(DW_CHANNEL_FIELDS[id])) $(elId).value = cfg[key] || "";
    const save = async () => {
      const next = { ...channels[id], enabled: $(id + "-enabled").checked };
      for (const [elId, key] of Object.entries(DW_CHANNEL_FIELDS[id])) next[key] = $(elId).value.trim();
      const problem = dwChannelProblem(id, next);
      if (next.enabled && problem) {
        // Keep the typed values but don't enable a channel that can't send.
        next.enabled = false;
        $(id + "-enabled").checked = false;
        channels = await dwSaveAlertChannels({ ...channels, [id]: next });
        channelStatus(id, problem, "error");
        return false;
      }
      channels = await dwSaveAlertChannels({ ...channels, [id]: next });
      channelStatus(id, "", null);
      return true;
    };
    $(id + "-enabled").onchange = save;
    for (const elId of Object.keys(DW_CHANNEL_FIELDS[id])) $(elId).onchange = save;
    $(id + "-test").onclick = async e => {
      if (!(await save())) return;
      const problem = dwChannelProblem(id, channels[id]);
      if (problem) { channelStatus(id, problem, "error"); return; }
      e.target.disabled = true;
      channelStatus(id, "Sending…", null);
      const res = await chrome.runtime.sendMessage({ type: "dw-channel-test", channel: id })
        .catch(err => ({ ok: false, error: String(err && err.message || err) }));
      if (res && res.ok) channelStatus(id, "Test sent — check " + DW_ALERT_CHANNEL_NAMES[id] + ".", "ok");
      else channelStatus(id, "Failed: " + ((res && res.error) || "unknown error"), "error");
      e.target.disabled = false;
    };
  }
}
