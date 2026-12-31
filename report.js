// Wrider family problem reports.
// Send opens a prefilled GitHub issue for the user to review and submit.
// The report carries only the typed note, extension name, version and browser,
// plus the domain when the user opts in. Never a page URL, page content or history.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else {
    root.WriderReport = factory();
    if (typeof document !== "undefined") {
      const api = typeof chrome !== "undefined" ? chrome : (typeof browser !== "undefined" ? browser : null);
      const start = () => root.WriderReport.init({ document, api, navigator: root.navigator, open: (url) => root.open(url, "_blank", "noopener") });
      start();
    }
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const REPO = "deal-wrider";
  const NAME = "Deal Wrider";
  const DOMAIN = true;

  function browserName(nav) {
    const ua = String((nav && nav.userAgent) || "");
    if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return "Microsoft Edge";
    if (/\b(?:Firefox|FxiOS)\//.test(ua)) return "Firefox";
    if (/\bOPR\//.test(ua)) return "Opera";
    if (/\b(?:Chrome|CriOS)\//.test(ua)) return "Chrome";
    if (/\bSafari\//.test(ua)) return "Safari";
    return "Unknown";
  }

  function domainFromUrl(value) {
    try {
      const u = new URL(value);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      return u.hostname.toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function buildReport(input) {
    const i = input || {};
    const note = String(i.note || "").trim().slice(0, 1000);
    const domain = DOMAIN && i.includeDomain ? String(i.domain || "") : "";
    const lines = [
      "Extension: " + NAME,
      "Version: " + String(i.version || ""),
      "Browser: " + String(i.browser || "Unknown")
    ];
    if (domain) lines.push("Site: " + domain);
    if (note) lines.push("Note: " + note);
    const title = "[problem] " + NAME;
    const body = lines.join("\n");
    const url = "https://github.com/vivdigital/" + REPO + "/issues/new?title=" +
      encodeURIComponent(title) + "&body=" + encodeURIComponent(body);
    return { title, body, url };
  }

  function init(env) {
    const doc = env.document;
    const api = env.api;
    const box = doc.getElementById("report-box");
    if (!box || box.dataset.ready) return;
    box.dataset.ready = "1";
    const $ = id => doc.getElementById(id);
    const summary = box.querySelector("summary");
    const note = $("report-note");
    const status = $("report-status");
    const version = () => {
      try { return api.runtime.getManifest().version || ""; } catch (e) { return ""; }
    };
    let shownDomain = "";

    function showMeta() {
      $("report-meta").textContent = NAME + " " + version() + " · " + browserName(env.navigator);
    }

    async function loadDomain() {
      if (!DOMAIN) return;
      let domain = "";
      try {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        domain = domainFromUrl(tab && tab.url);
      } catch (e) {
        domain = "";
      }
      if (domain !== shownDomain) $("report-include-domain").checked = false;
      shownDomain = domain;
      $("report-domain").textContent = domain;
      $("report-domain-row").hidden = !domain;
    }

    showMeta();
    box.addEventListener("toggle", () => {
      if (box.open) {
        showMeta();
        loadDomain();
      }
    });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && box.open) {
        box.open = false;
        summary.focus();
        e.stopPropagation();
      }
    });
    $("report-send").addEventListener("click", () => {
      status.textContent = "";
      const include = DOMAIN && Boolean(shownDomain) && !$("report-domain-row").hidden && $("report-include-domain").checked;
      const report = buildReport({
        note: note.value,
        version: version(),
        browser: browserName(env.navigator),
        includeDomain: include,
        domain: include ? shownDomain : ""
      });
      const failed = () => { status.textContent = "Could not open GitHub. Try again."; };
      try {
        if (api && api.tabs && api.tabs.create) {
          const result = api.tabs.create({ url: report.url });
          if (result && typeof result.catch === "function") result.catch(failed);
        } else {
          env.open(report.url);
        }
      } catch (e) {
        failed();
      }
    });
  }

  return { browserName, domainFromUrl, buildReport, init };
});
