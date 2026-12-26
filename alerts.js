// Deal Wrider optional alert channels (0.8.0): ntfy (recommended), Discord,
// Slack, Pushover. All off by default. Config lives in chrome.storage.local
// (trusted contexts only) and is never synced, exported, or imported.
// Loaded by the service worker and popup via <script>/importScripts after
// shared.js; also require()-able from Node tests.

const DW_ALERT_CHANNELS_DEFAULT = Object.freeze({
  ntfy: { enabled: false, topicUrl: "", token: "" },
  discord: { enabled: false, webhookUrl: "" },
  slack: { enabled: false, webhookUrl: "" },
  pushover: { enabled: false, appToken: "", userKey: "" }
});
const DW_ALERT_CHANNEL_IDS = ["ntfy", "discord", "slack", "pushover"];
const DW_ALERT_CHANNEL_NAMES = { ntfy: "ntfy", discord: "Discord", slack: "Slack", pushover: "Pushover" };
const DW_ALERT_CHANNELS_KEY = "dwAlertChannels";
const DW_CHANNEL_ACCENT = 0xff3131;

function dwChannelStr(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max || 2000) : "";
}
function dwSanitizeAlertChannels(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const pick = id => (r[id] && typeof r[id] === "object" ? r[id] : {});
  const n = pick("ntfy"), d = pick("discord"), s = pick("slack"), p = pick("pushover");
  return {
    ntfy: { enabled: n.enabled === true, topicUrl: dwChannelStr(n.topicUrl), token: dwChannelStr(n.token, 500) },
    discord: { enabled: d.enabled === true, webhookUrl: dwChannelStr(d.webhookUrl) },
    slack: { enabled: s.enabled === true, webhookUrl: dwChannelStr(s.webhookUrl) },
    pushover: { enabled: p.enabled === true, appToken: dwChannelStr(p.appToken, 100), userKey: dwChannelStr(p.userKey, 100) }
  };
}
async function dwLoadAlertChannels() {
  const got = await chrome.storage.local.get(DW_ALERT_CHANNELS_KEY);
  return dwSanitizeAlertChannels(got[DW_ALERT_CHANNELS_KEY]);
}
async function dwSaveAlertChannels(channels) {
  const clean = dwSanitizeAlertChannels(channels);
  await chrome.storage.local.set({ [DW_ALERT_CHANNELS_KEY]: clean });
  return clean;
}

function dwParseUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 2000) return null;
  try { return new URL(value.trim()); } catch { return null; }
}
// Product links used as click targets must be plain https.
function dwHttpsLink(url) {
  const u = dwParseUrl(url);
  return u && u.protocol === "https:" && !u.username && !u.password ? u.href : null;
}

// ntfy: https URL with a topic path. Plain http only for localhost /
// 127.0.0.1 / [::1] (local self-hosted testing). No credentials in URL.
function dwValidNtfyUrl(value) {
  const u = dwParseUrl(value);
  if (!u || u.username || u.password) return false;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (!(u.protocol === "https:" || (u.protocol === "http:" && local))) return false;
  const segs = u.pathname.split("/").filter(Boolean);
  if (!segs.length) return false;
  const topic = segs[segs.length - 1];
  return /^[A-Za-z0-9_-]{1,64}$/.test(topic);
}
function dwValidDiscordWebhook(value) {
  const u = dwParseUrl(value);
  if (!u || u.protocol !== "https:" || u.username || u.password || u.port) return false;
  if (!["discord.com", "discordapp.com"].includes(u.hostname)) return false;
  return /^\/api\/(v\d+\/)?webhooks\/\d+\/[A-Za-z0-9_-]+\/?$/.test(u.pathname);
}
function dwValidSlackWebhook(value) {
  const u = dwParseUrl(value);
  if (!u || u.protocol !== "https:" || u.username || u.password || u.port) return false;
  if (!["hooks.slack.com", "hooks.gov-slack.com"].includes(u.hostname)) return false;
  return /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9_-]+\/?$/.test(u.pathname);
}
function dwValidPushoverToken(value) {
  return typeof value === "string" && /^[A-Za-z0-9]{20,40}$/.test(value.trim());
}

// Returns null when valid, otherwise a short human-readable problem.
function dwChannelProblem(id, cfg) {
  const c = cfg || {};
  if (id === "ntfy") {
    if (!dwValidNtfyUrl(c.topicUrl)) return "Enter an https:// ntfy topic URL, e.g. https://ntfy.sh/your-private-topic";
    if (c.token && !/^[A-Za-z0-9_.-]+$/.test(c.token)) return "ntfy token contains invalid characters";
    return null;
  }
  if (id === "discord")
    return dwValidDiscordWebhook(c.webhookUrl) ? null : "Enter a Discord webhook URL (https://discord.com/api/webhooks/…)";
  if (id === "slack")
    return dwValidSlackWebhook(c.webhookUrl) ? null : "Enter a Slack incoming webhook URL (https://hooks.slack.com/services/…)";
  if (id === "pushover")
    return dwValidPushoverToken(c.appToken) && dwValidPushoverToken(c.userKey) ? null
      : "Enter your Pushover application token and user key";
  return "Unknown channel";
}
function dwChannelConfigured(id, cfg) {
  return !!(cfg && cfg.enabled && dwChannelProblem(id, cfg) === null);
}

// ---- Message model -------------------------------------------------------
// msg: { kind: "alert"|"digest"|"test", title, body, url, lines: [{title, reason, before, after, url}] }
function dwChannelMessageFromAlert(alert) {
  const a = alert || {};
  const lines = [];
  if (a.before) lines.push("Before: " + a.before);
  if (a.after) lines.push("Now: " + a.after);
  return {
    kind: "alert",
    title: "Deal Wrider: " + (a.reason || "changed"),
    body: [a.title || "", ...lines].filter(Boolean).join("\n"),
    url: dwHttpsLink(a.url),
    lines: [{ title: a.title || "", reason: a.reason || "", before: a.before || null, after: a.after || null, url: dwHttpsLink(a.url) }]
  };
}
function dwChannelMessageFromDigest(queue, summary) {
  const list = Array.isArray(queue) ? queue : [];
  const s = summary || {};
  return {
    kind: "digest",
    title: s.title || ("Deal Wrider: " + list.length + " alerts"),
    body: String(s.body || "").replace(/\n\n— Deal Wrider \(wrider\.dev\)$/, ""),
    url: list.length === 1 ? dwHttpsLink(list[0].url) : null,
    lines: list.map(a => ({ title: a.title || "", reason: a.reason || "", before: a.before || null,
      after: a.after || null, url: dwHttpsLink(a.url) }))
  };
}
function dwChannelTestMessage() {
  return {
    kind: "test",
    title: "Deal Wrider test alert",
    body: "Your Deal Wrider alerts are working on this channel.",
    url: "https://wrider.dev",
    lines: [{ title: "Deal Wrider test alert", reason: "test", before: null, after: null, url: "https://wrider.dev" }]
  };
}
function dwChannelPlainText(msg) {
  return msg.body + (msg.url && msg.kind !== "digest" ? "\n\n" + msg.url : "") + "\n\n— Deal Wrider (wrider.dev)";
}
// HTTP header values must be Latin-1 and single-line.
function dwHeaderSafe(text, max) {
  return String(text || "").replace(/[‒-―−]/g, "-").replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"').replace(/…/g, "...").replace(/ /g, " ").replace(/[\r\n]+/g, " ").replace(/[^\x20-\x7e\xa0-\xff]/g, "?").slice(0, max || 200);
}
function dwClip(text, max) {
  const s = String(text || "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// ---- Request builders (pure) --------------------------------------------
function dwBuildNtfyRequest(cfg, msg) {
  const headers = {
    "Title": dwHeaderSafe(msg.title),
    "Priority": msg.kind === "alert" ? "high" : "default",
    "Tags": "shopping_cart,bell",
    "Content-Type": "text/plain; charset=utf-8"
  };
  if (msg.url) headers["Click"] = msg.url;
  if (cfg.token) headers["Authorization"] = "Bearer " + cfg.token;
  return { url: cfg.topicUrl.trim(), method: "POST", headers, body: dwClip(dwChannelPlainText(msg), 4000) };
}
function dwBuildDiscordRequest(cfg, msg) {
  const embeds = [];
  if (msg.kind === "digest" && msg.lines.length) {
    for (const l of msg.lines.slice(0, 10)) {
      const e = { title: dwClip(l.title || "Watch", 250), color: DW_CHANNEL_ACCENT,
        description: dwClip(l.reason + (l.before && l.after ? " (" + l.before + " → " + l.after + ")" : ""), 1000) };
      if (l.url) e.url = l.url;
      embeds.push(e);
    }
    embeds[0].author = { name: dwClip(msg.title, 250) };
    if (msg.lines.length > 10)
      embeds.push({ description: "…and " + (msg.lines.length - 10) + " more in the Deal Wrider dashboard.", color: DW_CHANNEL_ACCENT });
  } else {
    const e = { title: dwClip(msg.title, 250), description: dwClip(msg.body, 4000), color: DW_CHANNEL_ACCENT };
    if (msg.url) e.url = msg.url;
    embeds.push(e);
  }
  return { url: cfg.webhookUrl.trim(), method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "Deal Wrider", embeds }) };
}
function dwSlackEscape(text) {
  return String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function dwBuildSlackRequest(cfg, msg) {
  let text;
  if (msg.kind === "digest" && msg.lines.length) {
    text = "*" + dwSlackEscape(msg.title) + "*\n" + msg.lines.slice(0, 20).map(l =>
      "• " + (l.url ? "<" + l.url + "|" + dwSlackEscape(l.title) + ">" : dwSlackEscape(l.title)) +
      ": " + dwSlackEscape(l.reason) + (l.before && l.after ? " (" + dwSlackEscape(l.before) + " → " + dwSlackEscape(l.after) + ")" : "")
    ).join("\n") + (msg.lines.length > 20 ? "\n…and " + (msg.lines.length - 20) + " more" : "");
  } else {
    text = "*" + dwSlackEscape(msg.title) + "*\n" + dwSlackEscape(msg.body) +
      (msg.url ? "\n<" + msg.url + "|Open product>" : "");
  }
  return { url: cfg.webhookUrl.trim(), method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: dwClip(text, 3500) }) };
}
function dwBuildPushoverRequest(cfg, msg) {
  const params = new URLSearchParams();
  params.set("token", cfg.appToken.trim());
  params.set("user", cfg.userKey.trim());
  params.set("title", dwClip(msg.title, 250));
  params.set("message", dwClip(msg.body || msg.title, 1024));
  if (msg.url) { params.set("url", msg.url); params.set("url_title", "Open product"); }
  return { url: "https://api.pushover.net/1/messages.json", method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString() };
}
const DW_CHANNEL_BUILDERS = { ntfy: dwBuildNtfyRequest, discord: dwBuildDiscordRequest,
  slack: dwBuildSlackRequest, pushover: dwBuildPushoverRequest };

async function dwSendChannel(id, cfg, msg, fetchImpl) {
  const problem = dwChannelProblem(id, cfg);
  if (problem) throw new Error(problem);
  const req = DW_CHANNEL_BUILDERS[id](cfg, msg);
  const doFetch = fetchImpl || fetch;
  const res = await doFetch(req.url, { method: req.method, headers: req.headers, body: req.body });
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
    throw new Error(DW_ALERT_CHANNEL_NAMES[id] + " HTTP " + res.status + (detail ? ": " + detail : ""));
  }
  return true;
}

// Send to every enabled + valid channel. Failures are isolated per channel:
// returns [{ channel, ok, error? }] and never throws.
async function dwDispatchChannels(channels, msg, fetchImpl) {
  const cfg = dwSanitizeAlertChannels(channels);
  const ids = DW_ALERT_CHANNEL_IDS.filter(id => cfg[id].enabled);
  const settled = await Promise.allSettled(ids.map(id => dwSendChannel(id, cfg[id], msg, fetchImpl)));
  return settled.map((r, i) => r.status === "fulfilled"
    ? { channel: ids[i], ok: true }
    : { channel: ids[i], ok: false, error: String((r.reason && r.reason.message) || r.reason).slice(0, 160) });
}

if (typeof module !== "undefined" && module.exports)
  module.exports = {
    DW_ALERT_CHANNELS_DEFAULT, DW_ALERT_CHANNEL_IDS, DW_ALERT_CHANNEL_NAMES, DW_CHANNEL_ACCENT,
    dwSanitizeAlertChannels, dwLoadAlertChannels, dwSaveAlertChannels,
    dwValidNtfyUrl, dwValidDiscordWebhook, dwValidSlackWebhook, dwValidPushoverToken,
    dwChannelProblem, dwChannelConfigured, dwHttpsLink,
    dwChannelMessageFromAlert, dwChannelMessageFromDigest, dwChannelTestMessage,
    dwBuildNtfyRequest, dwBuildDiscordRequest, dwBuildSlackRequest, dwBuildPushoverRequest,
    dwSendChannel, dwDispatchChannels
  };
