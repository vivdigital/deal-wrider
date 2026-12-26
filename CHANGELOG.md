# Changelog

All notable changes to Deal Wrider are documented in this file.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); [Semantic Versioning](https://semver.org/).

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

- Popup header keeps the animated KITT scanner as a placeholder matching
  the Wrider family look, ready to swap for Forge's shared scanner item.
- Import/export round-trips the new fields (stock, coupon, frequency,
  group, units), sanitized on import.

### Notes

- No email alerts: notifications stay in Chrome by design.

## [0.3.1] - 2026-12-24

### Changed

- Replaced the extension icons with the approved Option A (Unified KITT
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
