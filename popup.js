// Deal Wrider popup.
const $ = id => document.getElementById(id);
let items = {}, settings, tab = null, found = null, currentId = null;

async function init() {
  items = await dwLoadItems();
  settings = await dwLoadSettings();
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { $("site-name").textContent = new URL(tab.url).hostname; } catch { $("site-name").textContent = "—"; }

  $("check-hours").value = settings.checkHours;
  $("drop-percent").value = settings.dropPercent;
  $("notifications").checked = settings.notifications;

  bindTabs();
  bindSettings();
  renderTracked();
  await detect();
}

async function detect() {
  found = null;
  try { found = await chrome.tabs.sendMessage(tab.id, { type: "dw-extract" }); } catch { /* no content script */ }
  renderProduct();
}

function renderProduct() {
  const has = !!found;
  $("found").hidden = !has;
  $("not-found").hidden = has;
  if (!has) return;
  currentId = dwIdFor(found.url);
  const existing = items[currentId];
  $("p-title").textContent = found.title;
  $("p-price").textContent = dwMoney(found.price) + (found.coupon ? " + coupon" : "");
  $("p-source").textContent = existing
    ? `Tracking since ${new Date(existing.addedAt).toLocaleDateString()} · via ${found.source}`
    : `Found via ${found.source}`;
  if (found.image) { $("p-image").src = found.image; $("p-image").hidden = false; }
  else $("p-image").hidden = true;
  $("target").value = existing && existing.targetPrice ? existing.targetPrice
    : Math.floor(found.price * 0.9 * 100) / 100;
  $("track").textContent = existing ? "Update target price" : "Track this product";
  $("untrack").hidden = !existing;
  drawChart(existing);
  const stats = existing && dwStats(existing);
  $("p-stats").textContent = stats && stats.points > 1
    ? `Low ${dwMoney(stats.low)} · Avg ${dwMoney(stats.avg)} · High ${dwMoney(stats.high)} · cheaper than ${stats.cheaperThan}% of price checks`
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
  const prices = pts.map(p => p.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const pad = (max - min) * 0.15 || 1;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = i => t1 > t0 ? 8 + (W - 16) * (pts[i].t - t0) / (t1 - t0)
                         : 8 + (W - 16) * i / (pts.length - 1);
  const y = v => H - 10 - (H - 20) * (v - (min - pad)) / ((max + pad) - (min - pad));
  ctx.strokeStyle = "#ff3131"; ctx.lineWidth = 2; ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.price)) : ctx.moveTo(x(i), y(p.price)));
  ctx.stroke();
  if (item.targetPrice) {
    ctx.strokeStyle = "#4ade80"; ctx.setLineDash([4, 4]); ctx.beginPath();
    ctx.moveTo(8, y(item.targetPrice)); ctx.lineTo(W - 8, y(item.targetPrice)); ctx.stroke();
    ctx.setLineDash([]);
  }
}

function renderTracked() {
  const list = $("item-list");
  list.innerHTML = "";
  const q = ($("search").value || "").toLowerCase();
  const all = Object.values(items).sort((a, b) => b.addedAt - a.addedAt);
  $("tracked-count").textContent = all.length ? String(all.length) : "";
  const shown = all.filter(i => i.title.toLowerCase().includes(q) || i.host.includes(q));
  $("item-list-empty").hidden = shown.length > 0;
  $("item-list-empty").textContent = all.length ? "No tracked products match." : "Nothing tracked yet. Open a product page and hit Track.";
  for (const item of shown) {
    const stats = dwStats(item);
    const first = item.history[0] && item.history[0].price;
    const delta = stats && first ? Math.round(100 * (stats.current - first) / first) : 0;
    const li = document.createElement("li");
    if (item.image) { const img = document.createElement("img"); img.src = item.image; li.appendChild(img); }
    const meta = document.createElement("div"); meta.className = "meta";
    const t = document.createElement("div"); t.className = "t"; t.textContent = item.title;
    t.title = item.title;
    t.onclick = () => chrome.tabs.create({ url: item.url });
    const sub = document.createElement("div"); sub.className = "sub";
    sub.textContent = `${item.host}${item.targetPrice ? " · target " + dwMoney(item.targetPrice) : ""}${item.lastError ? " · last check: " + item.lastError : ""}`;
    meta.append(t, sub);
    const now = document.createElement("div");
    now.innerHTML = `<span class="now">${dwMoney(stats && stats.current)}</span>` +
      (delta ? ` <span class="${delta < 0 ? "down" : "up"}">${delta > 0 ? "+" : ""}${delta}%</span>` : "");
    const remove = document.createElement("button");
    remove.textContent = "✕"; remove.title = "Stop tracking";
    remove.onclick = async () => { delete items[item.id]; await dwSaveItems(items); renderTracked(); renderProduct(); };
    li.append(meta, now, remove);
    list.appendChild(li);
  }
}

function bindTabs() {
  document.querySelectorAll("#tabs button").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b === btn));
      for (const page of ["product", "tracked", "settings"])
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
    const existing = items[currentId];
    if (existing) {
      existing.targetPrice = target;
      existing.title = found.title; existing.image = found.image || existing.image;
      existing.url = found.url; existing.host = found.host;
    } else {
      items[currentId] = {
        id: currentId, url: found.url, host: found.host, title: found.title,
        image: found.image || null, currency: found.currency || "USD",
        selector: found.selector || null, targetPrice: target,
        addedAt: Date.now(), lastChecked: Date.now(), lastError: null,
        history: [{ t: Date.now(), price: found.price }]
      };
    }
    await dwSaveItems(items);
    renderTracked(); renderProduct();
  };
  $("untrack").onclick = async () => {
    delete items[currentId];
    await dwSaveItems(items);
    renderTracked(); renderProduct();
  };
  $("pick").onclick = async () => {
    // Picker runs on the page and saves the item itself; close so the
    // click reaches the page.
    chrome.tabs.sendMessage(tab.id, { type: "dw-pick" }).catch(() => {});
    window.close();
  };
}

function bindSettings() {
  const save = async () => {
    settings = {
      checkHours: Math.min(72, Math.max(1, Number($("check-hours").value) || 6)),
      dropPercent: Math.min(90, Math.max(1, Number($("drop-percent").value) || 10)),
      notifications: $("notifications").checked
    };
    await dwSaveSettings(settings);
  };
  $("check-hours").onchange = save;
  $("drop-percent").onchange = save;
  $("notifications").onchange = save;
  $("export").onclick = () => {
    const blob = new Blob([JSON.stringify({ items, settings }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "deal-wrider-export.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $("import").onclick = () => $("import-file").click();
  $("import-file").onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed && parsed.items) {
        const clean = dwSanitizeItems(parsed.items);
        if (Object.keys(clean).length) {
          items = { ...items, ...clean };
          await dwSaveItems(items);
          renderTracked(); renderProduct();
        }
      }
    } catch { /* ignore bad file */ }
  };
}

init();
