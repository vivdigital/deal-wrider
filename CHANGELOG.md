# Changelog

All notable changes to Deal Wrider are documented in this file.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); [Semantic Versioning](https://semver.org/).

## [0.9.5] - 2026-12-31

### Fixed

- Flight fare and Hotel rate watches alert on a drop again. An empty alert value was saved as 0.
- Availability watches notice "Sold Out" changing to "Add to Bag" when the page also contains stock wording.
- Footer and first-order or sign-up offers no longer count as a promo on the watched price.
- A price rise is no longer reported as a new low just because a promo is present.
- A number watch no longer alerts "now 0" when the watched number disappears.
- Re-picking a price watch keeps the price, so a later drop can alert.
- Turbo and Hot checks no longer skip a cycle because the previous check finished a few seconds after the tick.
- Imported items that are already at or below their target alert on the first check.
- Checks that use a multi-part selector read the picked element in the live tab.
- Check now waits for a check that is already running, then runs.
- A page that never responds times out, and each checked item is saved as soon as it finishes.
- Euro prices such as €1.299 are read as thousands, and a picked price keeps its currency.
- Charts for number watches draw the line.
- The sneaker release-list watch asks for the shoe name when it is created.

## [0.9.4] - 2026-12-30

### Changed

- Dashboard restyled to match wrider.dev: centered 1080px layout, consistent header and footer, and matching cards and panels.
- Templates and watches use four columns on desktop (twelve templates in three rows), three or two on tablets, and one on phones.
- Template titles and descriptions are fully readable. Less-used watch settings are under More options on each card.
- The watch toolbar is hidden while there are no watches, unless vacation mode is on, so templates start higher on the page.

## [0.9.3] - 2026-12-30

### Added

- Sneaker drop alert template. On a release list or calendar it watches the clicked list as text and alerts when it starts containing the shoe name (set under Contains on the dashboard). On a product page it alerts when the clicked element or your selected size/colorway becomes available, using the existing variant-stock check. Checks run on turbo (every 15 minutes). Watches made from this template share a "Sneaker drop" group so several retailers sit together.
- Price drop - any store template: a generic price-drop watch for any store.
- Pin toggle on template cards in the dashboard and popup. Pinned templates show first, in the order they were pinned, then the default order. Pins are stored in chrome.storage.local and survive reloads and updates. Nothing is pinned by default.
- Pin toggle on watches (dashboard cards and the popup Tracked list). Pinned watches show in a Pinned section at the top of the dashboard and first in the popup Tracked list.
- Affiliate link hook behind a kill switch that is off by default, with an empty publisher ID slot. While off, every open action uses the stored URL unchanged.
- Settings toggle "Support Wrider with affiliate links on deal clicks" (off by default), shown only when the kill switch is on, plus a tooltip on opens that would use an affiliate link.

### Changed

- Templates: exactly 12 cards in this order: Amazon price + stock, Sneaker drop alert, Ticket on-sale, Restock alert, Flight fare, Promo-stack deal, Hotel rate, Grocery staple, Appointment/permit opening, Broadway lottery, Met Opera rush, Price drop - any store.
- Restock alert absorbs Sneaker size restock (select your size/colorway first to watch just that variant). Appointment/permit opening absorbs Permit / registration opening.
- Watches that reference the retired template IDs `sneaker-variant-restock` and `permit-opening` are pointed at the absorbing template when loaded. Their other settings are unchanged. Custom templates are unchanged.
- Dashboard cards use a 1px #2e2e2e border.

## [0.9.2] - 2026-12-30

### Changed

- Compact popup: secondary fields (frequency, group, units) behind "More options", tighter header/product row/buttons; default view fits without a scrollbar.
- Compact dashboard: template "Use:" text behind a How to use button next to Open site, denser template grid, one-line header stats, collapsible onboarding/import sections.
- Fix (Forge review): popup header overflowed the 320px popup by ~36px (Dashboard button pushed off the edge, horizontal scrollbar) because the nowrap tagline kept the header text column from shrinking.
- Renumber note: popup/dashboard tightening was briefly versioned 0.9.1/0.9.2 on a side branch; Forge's crimson icons took 0.9.1 on main, so this combined tightening ships as 0.9.2.

## [0.9.1] - 2026-12-29

### Changed

- Brighter, larger toolbar icons in Wrider crimson.

## [0.9.0] - 2026-12-29

### Fixed (Forge review)

- Existing 0.8.6 page watches stay recognized in the popup when the page shows a variant that is not in the URL (no duplicate watch, no "Track" on an already tracked product).
- Variant stock now reports "in" for a selected variant that is not sold out, so a restock of your variant can be detected (it previously only ever reported "out").
- A promo that appears or ends while the listed price stays the same is now recorded and judged for target/drop alerts.
- Copy clean link ignores a rel=canonical that points at a different site.
- Competitor import only treats real ASIN shapes as ASINs, so ordinary 10-letter words are not turned into product watches.
- README no longer lists store names.

### Added

- **Template gallery.** Searchable, category-filtered template gallery in the dashboard (Shopping / Openings / Travel), five new curated templates (sneaker size restock, promo-stack price, grocery staple, hotel rate, permit opening), and import templates from an https URL (wrider.dev gallery-ready `wrider-template` JSON) as well as file.
- **Variant-aware stock.** Selected size/color stock is detected where the page exposes it (selected swatch/size controls, variant sold-out text); alerts fire when *your variant* restocks, separately from whole-product stock.
- **Deal score v2.** Category-aware scoring: category inferred from title/host/breadcrumbs, drop judged against category norms (a 20% shoe drop ≠ a 20% electronics drop), blended with the tracked-days percentile. Shown as score/100 with a plain verdict.
- **Promo-aware effective price.** Visible promo banners near the price ("Extra 25% off with TAKE25") are detected; popup and dashboard show the effective price, history records it, and target/drop alerts judge the effective price.
- **Watch health dashboard.** Broken-selector, bot-walled, failing, and stale watches are listed at the top of the dashboard with one-click Re-pick/Open, instead of failing silently.
- **Alert explainability.** Every alert states why: effective price hit your target, lowest in N days tracked, your variant is back in stock, changed from X to Y.
- **Competitor import.** Switch from CamelCamelCamel/Keepa: paste or upload a CSV export, product URLs, or Amazon ASINs. Titles and desired/target prices carry over; prices are never guessed.

## [0.8.9] - 2026-12-28

### Fixed

- Copy clean link now also strips affiliate-id parameters (`affuid` — Zappos appends it to shared links — plus `aff_uid`, `affiliateid`, `affiliate_uid`, `affsub`, and sub-affiliate spellings), so a copied Zappos link carries no query string at all. Variant and product-identity parameters are still preserved.

## [0.8.8] - 2026-12-28

### Added

- **Copy clean link.** A lean, shareable version of the product link, from the popup's This product tab and every dashboard watch card: tracking, affiliate, and session parameters (utm_*, fbclid/gclid/msclkid, ref/ref_, RAN/ShareASale/Amazon affiliate params, session ids) are stripped, while the selected variant and product identity (color/size/sku/variant params, Zappos-style /color/ path, Amazon ASIN path) are preserved. When the page declares a rel=canonical URL it is used as the base, with the selected variant re-applied if the canonical drops or defaults it. Copies to the clipboard with a "Clean link copied" toast; no new permissions.

## [0.8.7] - 2026-12-28

### Fixed

- Product extraction now matches the selected variant. JSON-LD/meta tags often describe the default color/size (for example Zappos showed the black shoe at $126.00 from structured data while the chosen colorway on screen was $108.50), so the visible page price, main product image, and heading now win when they differ, structured data only fills gaps, and the popup source label says "page (selected variant)". The target pre-fill is computed from the corrected price. Background HTML checks use the same visible-first order, so checks cannot flip-flop between the selected variant and the structured-data default. Selected color/size is detected from the URL and selected swatches, shown in the title, and a variant that is not encoded in the URL gets its own watch pinned to the picked price element.

## [0.8.6] - 2026-12-27

### Fixed

- Picking a price that is split across pieces (currency symbol, whole amount, decimal, cents — for example Amazon's price markup) now snaps to the enclosing full price, whichever piece is hovered or clicked. Clicking the cents of $16.95 no longer saves $95, and clicking the dollars or the cents of the same price saves the same element, so it dedupes into one watch. Snapping stops before any container that adds other text or a second price, and "Watch anything" still picks the exact clicked element.

## [0.8.5] - 2026-12-27

### Fixed

- Picking two prices on the same page (for example two items in an Amazon cart) no longer merges them into one watch with alternating prices. Watch identity is now URL + selector + nearby heading/title fingerprint; a second pick on a watched page creates a second watch, and only re-picking the identical element dedupes. Dashboard titles come from the element's context (the product name) instead of the page title. Existing watches are untouched. Context titles that read back doubled (screen-reader copy plus visible copy) are collapsed to one copy. A price watch with a picked element no longer falls back to the page-wide price in the live-tab check when the element is missing; it reports the element as not found instead.

## [0.8.4] - 2026-12-27

### Added

- Added a gentle, optional review invitation at the bottom of the popup: "Enjoying Deal Wrider? Help others find it" with a muted crimson Rate button (opens the Chrome Web Store reviews page in a new tab) and a dismiss button. It appears only after at least 3 days and 5 uses, never on first launch, never blocks any feature, and never appears again once dismissed or once Rate is clicked. No new permissions; the counts stay in local storage. Shown only when installed from the Chrome Web Store, so unpacked or pre-publication copies never link to a missing listing.

## [0.8.3] - 2026-12-27

### Changed

- High-contrast v2 16px and 32px toolbar icons from Lumen: solid white silhouettes with vivid Wrider Red scanner bars and a thin dark outline, so the icon stands out on black, dark, and light Chrome toolbars. The 48px and 128px dark-tile badges are unchanged.

## [0.8.2] - 2026-12-26

### Changed

- New full-bleed 16px and 32px toolbar icons from Lumen, so the icon reads clearly on dark and light Chrome toolbars. The 48px and 128px dark-tile badges are unchanged.

## [0.8.1] - 2026-12-26

### Changed

- Applied the finalized Wrider Family Style Guide: italic bold Wrider wordmark, cool crimson 9-LED Wrider Scanner, Neutral Obsidian surfaces (replacing the indigo background), Machined Soft-Square controls, and muted crimson buttons.

## [0.8.0] - 2026-12-26

Alert channels release.

### Added

- **ntfy phone push (recommended).** Free, no account: paste an
  `https://` topic URL (ntfy.sh or self-hosted; plain `http://` only
  for localhost) and an optional access token. Alerts arrive as push
  notifications with a tap-through link to the product.
- **Discord, Slack, and Pushover** as optional alert channels.
  Discord posts crimson embeds with a clickable title; Slack posts a
  formatted summary with a product link; Pushover sends a push with
  an "Open product" link.
- Each channel has its own **Send test** button with clear
  success/error feedback, and strict URL/token validation.
- All channels follow the same delivery rules as Chrome
  notifications and SES (instant, hourly/daily digest, quiet hours,
  vacation mode). One failing channel never blocks the others; a
  failure is recorded in the alert feed.

### Security

- Channel URLs and tokens are stored in `chrome.storage.local`
  (trusted extension pages only), never synced, never exported, and
  never overwritten by import. AWS SES stays available as the
  advanced bring-your-own-key email option.
- No new permissions.

## [0.7.0] - 2026-12-26

Templates & splash release. Tagline retained: "Watch any price,
restock, or opening — on any page."

### Added

- One-click templates with guided setup: Amazon price + stock,
  Broadway lottery, Met Opera rush, ticket on-sale, flight fare,
  restock alert, appointment slot. Pick a template in the popup,
  click the element — watch type, condition, frequency, and
  double-check come prefilled.
- Custom templates: save any watch as a template from the dashboard;
  export/import template files in a gallery-ready format
  (`wrider-template` v1) for wrider.dev sharing.
- First-run onboarding (3 steps: pick element, set condition, get
  alerted) in the popup; dashboard empty state teaches the same flow.
- Dashboard stats header: active/paused watches, alerts this week,
  best drop, watches needing attention.
- Polish: keyboard shortcuts (`/` search, `c` check all, `v` vacation,
  `Esc` clear, `?` help), accessibility labels, focus rings,
  reduced-motion support, richer empty states.

## [0.6.0] - 2026-12-26

Smarter checks release.

### Added

- Element-scoped HTML re-read: element watches try fetched HTML
  first and only open a live tab when the element is JS-rendered —
  faster checks, fewer tabs.
- Per-watch diagnostics + health: last check duration and method
  (HTML/live tab), next check time, failure streak with honest
  error, selector-broken / failing / stale warnings, and a one-click
  re-pick flow that repairs broken selectors in place.
- Anti-noise v2: per-watch ignore patterns (plain text or /regex/),
  numeric tolerance %, and minimum-change magnitude threshold.
- Alert delivery modes: instant, hourly digest, or daily digest
  (9am), for both notifications and SES email; quiet hours hold
  alerts and deliver after. Queued digest can be sent on demand.
- Pause/resume per watch, bulk pause/resume/delete/export-selected
  in the dashboard, and vacation mode (pause all scheduled checks;
  manual checks still work).
- Import/export v2 bundle (watches + settings + templates).
  SES credentials are never exported — verified by test.

### Changed

- Price-drop and new-low alerts respect tolerance/magnitude floors;
  target hits always alert.

## [0.5.0] - 2026-12-25

Universal watcher release. Tagline: "Watch any price, restock, or
opening — on any page." Competitor analysis in COMPETITORS.md.

### Added

- Watch anything: click any element on any page to watch it. Watch
  types: price, stock, text change, number, availability/date-opening
  (inferred from the clicked element, editable in the dashboard).
  Several watches can share one page.
- Alert conditions: below/above a value, any change, contains /
  no-longer-contains text, becomes available (sold-out → buyable,
  disabled button → enabled).
- Anti-noise normalization (relative timestamps, session tokens, view
  counters stripped) and optional double-check confirmation: a change
  must persist across two checks before it alerts.
- Alert feed in the dashboard: every alert with before → after,
  mark-all-read, badge counts unseen alerts plus target hits.
- Turbo check frequency: every 15 minutes (alarm tick is now 15 min;
  per-watch frequency still decides who is due). No watch/check caps.
- Optional email alerts via the user's own AWS SES: settings UI,
  SigV4-signed SES v2 SendEmail direct from the browser, test-email
  button. Credentials stored in local storage only — never synced,
  never exported. Off by default.
- Onboarding examples (lottery date, restock, fare, on-sale,
  appointment slot) and a "More Wrider tools" link to wrider.dev.
- Dashboard filter by watch type; watch cards show snapshot, condition
  controls, double-check toggle, and a before/after change log;
  numeric watches chart their value history.

### Changed

- Name/description: "Deal Wrider — Price & Page Watcher".
- Price alerts and back-in-stock now also write to the alert feed
  (and email, if SES is configured), even when notifications are off.
- Import/export round-trips watch fields, sanitized on import; SES
  credentials are deliberately excluded from export.

### Notes

- 0.4.0 tracked items migrate in place (they are price watches).
- Checks still run only while Chrome is open; element watches check
  via a live inactive tab so the picked element is read from the DOM.

## [0.4.0] - 2026-12-25

### Added

- Full-page dashboard (open from the popup): tracked items as cards with
  larger history charts, search, filter (in/out of stock, coupon,
  at/below target), and sorting by drop %, closest to target, recently
  checked, deal score, or recently added. Per-item actions: open, check
  now, edit target, check frequency, group, units, remove.
- Stock detection during checks (structured-data availability and
  out-of-stock text) with a back-in-stock notification; stock state shows
  in the popup and dashboard.
- Coupon detection (Amazon clippable coupons and generic coupon badges)
  shown next to the price and stored with the history point.
- Store adapters for Costco, BJ's Wholesale, Kohl's, Home Depot, and
  Lowe's, plus matching background HTML price patterns.
- Per-item check frequency: Hot (hourly), Normal (global setting),
  Sleepy (daily). The background alarm ticks hourly and checks only due
  items; "Check now" always checks immediately.
- Deal score in the tracked list and dashboard ("cheaper than X% of
  days tracked").
- Optional price-per-unit: set units in pack (and a label like "roll")
  to see $/unit in the list and dashboard.
- Multi-store grouping: give items the same group name and the dashboard
  shows them together with the cheapest store highlighted.

### Changed

- Popup header keeps the animated Wrider Scanner as a placeholder matching
  the Wrider family look, ready to swap for Forge's shared scanner item.
- Import/export round-trips the new fields (stock, coupon, frequency,
  group, units), sanitized on import.

### Notes

- No email alerts: notifications stay in Chrome by design.

## [0.3.1] - 2026-12-24

### Changed

- Replaced the extension icons with the approved Option A (Unified Wrider Scanner
  Hardware) icon set and added `icons/icon.svg` master source.

## [0.3.0] - 2026-12-23

### Added

- Committed icons so the extension loads unpacked from a GitHub download.
- GitHub Actions CI with tests, manifest/icon checks, zip artifact, and
  release-on-tag publishing.
- Unit tests; import restores settings with success/failure feedback.

### Changed

- Dropped unused `tabs`/`activeTab` permissions; stored-currency price
  display; capped price history.

### Fixed

- Amazon buybox-scoped extraction, picked-selector priority, storage
  merge races, hidden check-tab cleanup, picker outline/selector,
  decimal-comma prices, import sanitization.

## [0.2.0] - 2026-12-22

- Live-page check fallback in an inactive muted tab; bot-check detection;
  alert/storage race fixes.

## [0.1.0] - 2026-12-22

- Track from the page (JSON-LD, store adapters, meta, manual picker),
  local history, drop/target/low alerts, badge, export/import.
