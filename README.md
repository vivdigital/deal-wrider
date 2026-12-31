# Deal Wrider — price & page watcher

**Watch any price, restock, or opening — on any page.**

Track prices at any store, build your own price history, and get alerted
on drops and restocks — or click *anything* on any page (a lottery date,
a sold-out button, a fare, an appointment slot) and watch it for changes.
Inspired by Keepa, built the other way around: no giant database, no
account, no server, no paywall, no caps. History starts the day you
track and gets smarter every day. Part of the Wrider family
(Dark Wrider, Phone Wrider, QR Wrider) — [wrider.dev](https://wrider.dev).

## Install

Icons are committed in `icons/`, so a GitHub source download works:

1. Download the repository zip (**Code → Download ZIP**), clone the repo,
   or grab `deal-wrider.zip` from the latest GitHub Release.
2. Unzip somewhere permanent; don't delete the folder afterward.
3. `chrome://extensions` → **Developer mode** → **Load unpacked** →
   select the folder with `manifest.json`. Pin the icon.

## How it works

- **Track from the page.** Structured data, built-in store extractors, meta tags — or **click the price yourself**.
- **Dashboard.** Open the full-page dashboard from the popup: cards with
  big history charts, search/filter, sorting by drop %, closest to
  target, recently checked, or deal score, and per-item controls.
- **Stock + coupons.** Checks detect in/out of stock (back-in-stock
  notification) and clippable coupons, shown next to the price.
- **Per-item frequency.** Hot items check hourly, sleepy daily, normal
  items use the global interval. Checks run while Chrome is open; the
  fast path re-reads HTML, with an inactive-tab live-page fallback
  (your picked price wins). Bot checks are skipped, never guessed.
- **Deal score + unit price.** "Cheaper than X% of days tracked" at a
  glance; set units in pack to see price per unit.
- **Multi-store groups.** Same group name = same product across stores;
  the dashboard highlights the cheapest.
- **Watch anything.** Click any element to watch it: price, stock, text
  change, number, or availability/date-opening. Conditions: below/above
  a value, any change, contains / no-longer-contains text, becomes
  available. Anti-noise normalization ignores timestamps and rotating
  clutter; optional double-check requires a change to persist across two
  checks before alerting. Several watches can share one page.
- **Alert feed.** Every alert lands in the dashboard feed with
  before → after, plus Chrome notifications and a badge count.
- **Optional phone & chat alerts.** ntfy (recommended — free phone
  push, no account), plus Discord, Slack, and Pushover webhooks. Each
  channel is off by default, has a Send test button, and follows your
  digest and quiet-hours settings. URLs and tokens stay on this device.
- **Optional email via your own AWS SES (advanced).** Bring your own SES
  credentials (stored only on this device, never synced or exported);
  Deal Wrider signs and sends directly to AWS. No middleman, no
  subscription. Use an IAM user limited to `ses:SendEmail`.
- **Alerts** by Chrome notification: target hit, big drop, new tracked
  low, back in stock, watch conditions. Turbo watches check every
  15 minutes while Chrome is open.
- **Smarter checks (0.6).** Element watches re-read fetched HTML
  before opening a tab. Every watch shows diagnostics (duration,
  method, next check, failure streak) and health — selector-broken,
  failing, or stale watches are flagged, with one-click re-pick to
  repair a broken selector. Anti-noise v2: per-watch ignore patterns
  (text or /regex/), numeric tolerance %, minimum-change threshold.
- **Delivery your way.** Instant alerts, hourly digest, or daily
  digest; quiet hours hold alerts until morning. Pause any watch,
  bulk pause/resume/delete/export in the dashboard, or flip vacation
  mode to pause all scheduled checks.
- **Templates (0.7).** One-click guided setups — Amazon price +
  stock, Broadway lottery, Met Opera rush, ticket on-sale, flight
  fare, restock, appointment slot — with condition and frequency
  prefilled. Save any watch as your own template; export/import
  template files to share via wrider.dev.
- **Dashboard stats + shortcuts.** Active/paused counts, alerts this
  week, best drop at a glance. Keyboard: `/` search, `c` check all,
  `v` vacation, `Esc` clear, `?` help.

## Honest limits

- No price backfill; no checks while Chrome is closed (no server).
- Element watches need the page structure to stay put; if a site
  redesigns, re-pick the element. Bot checks are reported, never guessed.
- Some stores' bot defenses may block checks; the item shows the error.
- Stock/coupon detection is heuristic; unknown stays unknown.
- Track the exact variant you want; the URL defines the item.

## Privacy

If you choose **Report a problem**, Deal Wrider opens a prefilled GitHub issue containing your note, the extension name, its version and your browser, plus the current page's domain only if you check the optional box showing that domain. The extension does not add page URLs, page content or browsing history. Nothing is opened until you press Send, and the issue is published only when you submit it on GitHub. GitHub handles the visit under its own privacy policy. See the [Wrider Privacy Policy](https://wrider.dev/privacy/).

## Develop

    npm test
    bash tools/pack.sh

## Regenerate icons

    pip install Pillow
    python3 tools/make_icons.py

## License

Apache-2.0.


## 0.9.0 highlights

Template gallery (search/category/URL import), variant-aware stock, category-aware deal score v2, promo-aware effective price, watch-health dashboard, explainable alerts, and CamelCamelCamel/Keepa import (CSV, URLs, or ASINs).
