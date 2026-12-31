// Wrider family review invitation — shared, policy-safe prompt.
//
// Shows a small "Enjoying <Extension>? Help others find it" note at the bottom
// of the popup/panel, only after genuine use:
//   1. reviewPromptState is neither "dismissed" nor "rated", AND
//   2. at least 3 days have passed since firstSeenAt, AND
//   3. useCount >= 5, AND
//   4. a live Chrome Web Store reviews URL is available.
// Never shown on first launch, never gates any feature, and never shown again
// once dismissed or once "Rate" is clicked. Uses only chrome.storage.local and
// chrome.runtime, so no new permissions are needed.
//
// Storage (chrome.storage.local, one object):
//   wriderReviewPrompt -> { firstSeenAt, useCount, reviewPromptState }
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WriderReviewPrompt = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const STORAGE_KEY = "wriderReviewPrompt";
  const MIN_AGE_MS = 3 * 24 * 60 * 60 * 1000;
  const MIN_USES = 5;
  const STORE_ID_RE = /^[a-p]{32}$/;

  function reviewsUrlFor(id) {
    return STORE_ID_RE.test(String(id || "")) ? "https://chromewebstore.google.com/detail/" + id + "/reviews" : null;
  }

  // True when this copy was installed from the Chrome Web Store (store installs
  // carry an update_url in the manifest; unpacked / developer copies do not).
  function isStoreInstall(runtime) {
    try {
      return Boolean(runtime && typeof runtime.getManifest === "function" && runtime.getManifest().update_url);
    } catch (e) {
      return false;
    }
  }

  // options.publishedId: known CWS ID, used as a fallback for extensions that
  //   are already published (Dark Wrider, Phone Wrider).
  // options.requireStoreInstall: when true (Clip, QR, Deal Wrider), a reviews
  //   URL exists only for real CWS installs, so unpacked or pre-publication
  //   users never see a link that would 404.
  function resolveReviewsUrl(runtime, options) {
    const opts = options || {};
    const store = isStoreInstall(runtime);
    if (opts.requireStoreInstall && !store) return null;
    if (store && runtime && reviewsUrlFor(runtime.id)) return reviewsUrlFor(runtime.id);
    if (opts.publishedId) return reviewsUrlFor(opts.publishedId);
    return null;
  }

  function normalizeState(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    const first = Number(s.firstSeenAt);
    const uses = Number(s.useCount);
    return {
      firstSeenAt: Number.isFinite(first) && first > 0 ? first : null,
      useCount: Number.isFinite(uses) && uses > 0 ? Math.floor(uses) : 0,
      reviewPromptState: s.reviewPromptState === "dismissed" || s.reviewPromptState === "rated" ? s.reviewPromptState : null
    };
  }

  // Pure decision function.
  function shouldShow(state, now, reviewsUrl) {
    const s = normalizeState(state);
    if (!reviewsUrl) return false;
    if (s.reviewPromptState === "dismissed" || s.reviewPromptState === "rated") return false;
    if (!s.firstSeenAt) return false;
    if (now - s.firstSeenAt < MIN_AGE_MS) return false;
    if (s.useCount < MIN_USES) return false;
    return true;
  }

  async function readState(storage) {
    const got = await storage.get(STORAGE_KEY);
    return normalizeState(got && got[STORAGE_KEY]);
  }

  async function writeState(storage, state) {
    await storage.set({ [STORAGE_KEY]: state });
  }

  // Records firstSeenAt on the first run and counts one genuine use.
  async function recordUse(storage, now) {
    const s = await readState(storage);
    if (!s.firstSeenAt) s.firstSeenAt = now;
    s.useCount += 1;
    await writeState(storage, s);
    return s;
  }

  async function markState(storage, value) {
    const s = await readState(storage);
    s.reviewPromptState = value;
    await writeState(storage, s);
    return s;
  }

  function buildPrompt(doc, extensionName, reviewsUrl) {
    const box = doc.createElement("aside");
    box.className = "wrider-review-prompt";
    box.id = "wrider-review-prompt";
    box.setAttribute("aria-label", "Review " + extensionName);

    const text = doc.createElement("span");
    text.className = "wrider-review-text";
    text.textContent = "Enjoying " + extensionName + "? Help others find it";

    const rate = doc.createElement("a");
    rate.className = "wrider-review-rate";
    rate.href = reviewsUrl;
    rate.target = "_blank";
    rate.rel = "noopener noreferrer";
    rate.textContent = "Rate";

    const dismiss = doc.createElement("button");
    dismiss.className = "wrider-review-dismiss";
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", "Dismiss");
    dismiss.title = "Dismiss";
    dismiss.textContent = "\u00d7";

    box.appendChild(text);
    box.appendChild(rate);
    box.appendChild(dismiss);
    return { box, rate, dismiss };
  }

  // Records this use, then shows the prompt if every rule passes.
  // opts: { extensionName, publishedId?, requireStoreInstall?, container?, now?, chrome? }
  async function maybeShow(opts) {
    const o = opts || {};
    const api = o.chrome || (typeof chrome !== "undefined" ? chrome : null);
    const doc = o.document || (typeof document !== "undefined" ? document : null);
    if (!api || !api.storage || !api.storage.local || !doc) return { shown: false, reason: "unavailable" };
    const now = typeof o.now === "number" ? o.now : Date.now();
    let state;
    try {
      state = await recordUse(api.storage.local, now);
    } catch (e) {
      return { shown: false, reason: "storage" };
    }
    const url = resolveReviewsUrl(api.runtime, o);
    if (!shouldShow(state, now, url)) return { shown: false, state, url };
    if (doc.getElementById("wrider-review-prompt")) return { shown: true, state, url };

    const { box, rate, dismiss } = buildPrompt(doc, o.extensionName || "this extension", url);
    const hide = () => { box.hidden = true; if (box.remove) box.remove(); };
    dismiss.addEventListener("click", () => { hide(); markState(api.storage.local, "dismissed").catch(() => {}); });
    rate.addEventListener("click", () => { hide(); markState(api.storage.local, "rated").catch(() => {}); });
    const container = o.container || doc.body;
    const reportFooter = typeof container.querySelector === "function" ? container.querySelector("#wrider-report-footer") : null;
    if (reportFooter && reportFooter.parentNode === container) container.insertBefore(box, reportFooter);
    else container.appendChild(box);
    return { shown: true, state, url, element: box };
  }

  return {
    STORAGE_KEY, MIN_AGE_MS, MIN_USES,
    reviewsUrlFor, isStoreInstall, resolveReviewsUrl, normalizeState, shouldShow,
    recordUse, markState, buildPrompt, maybeShow
  };
});
