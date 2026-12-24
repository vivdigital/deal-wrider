# Changelog

All notable changes to Deal Wrider are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/).

## [0.3.1] - 2026-12-24

### Changed

- Replaced the extension icons with Fred's approved Option A (Unified Wrider Hardware) icon set: `icons/icon16.png`, `icons/icon32.png`, `icons/icon48.png`, `icons/icon128.png`.
- Added the master vector source `icons/icon.svg` (not included in the release zip).

## [0.3.0] - 2026-12-23

### Added

- Committed `icons/icon16.png`, `icons/icon32.png`, `icons/icon48.png`, and `icons/icon128.png` so the extension can be loaded unpacked from a GitHub download.
- GitHub Actions workflow that runs unit tests, checks the manifest and icons, and uploads a `deal-wrider.zip` artifact.
- Unit tests for price parsing, currency formatting, alert reasons, import sanitization, and HTML/Amazon price extraction.
- Import now restores settings, reports success or failure in the popup, and resets the file input.

### Changed

- Dropped unused `tabs` and `activeTab` permissions; `<all_urls>` host access already covers tab URLs and messaging.
- Background HTML checks now share extraction helpers with the rest of the extension.
- Price display uses each item's stored currency instead of always prefixing `$`.
- Price history is capped so `chrome.storage.local` cannot grow without bound.
- Changing drop-percent or notification settings no longer reschedules the next price check.

### Fixed

- Amazon HTML fallback no longer records the first `.a-offscreen` price on the page (list prices, sponsored cards, recommendations).
- Background checks honor a user-picked selector instead of letting generic HTML extraction override it.
- Popup track / untrack / delete now merge with fresh storage so an in-flight background check cannot lose history.
- Hidden check tabs are remembered in storage and closed if the MV3 service worker dies mid-check.
- Manual picker restores the original element outline, reports when a click has no price, and saves a more specific selector.
- Decimal-comma prices such as `29,99` parse as `29.99`.
- Imported `image` values must be `http`/`https`; non-string `host` values are ignored.
- Tracked-list rendering builds DOM nodes instead of assigning `innerHTML`.

## [0.2.0] - 2026-12-22

### Added

- Live-page fallback: if HTML extraction fails, open the product in an inactive muted tab, read the content script, then close the tab.
- Bot-check pages are detected and skipped.

### Fixed

- Alert and storage race fixes from the first follow-up release.

## [0.1.0] - 2026-12-22

### Added

- Track a product from the current page using JSON-LD, store adapters, or meta tags.
- Manual price picker when automatic extraction fails.
- Background checks while Chrome is open, local price history, drop/target/low alerts, and a toolbar badge.
- Popup with product chart, tracked list, settings, and JSON export/import.
