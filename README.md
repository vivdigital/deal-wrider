# Deal Wrider — price tracker

Track prices at any store, build your own price history, and get alerted
on drops. Inspired by Keepa, built the other way around: no giant
database, no account, no server — history starts the day you track and
gets smarter every day. Sibling of
[Night Wrider](https://github.com/vivdigital/night-wrider).

## Install

From GitHub: grab the zip from Releases (or the latest Actions run's
artifacts) — it already contains the generated icons. Chrome cannot
install extensions directly from GitHub, so then:

1. Unzip somewhere permanent; don't delete the folder afterward.
2. `chrome://extensions` → **Developer mode** → **Load unpacked** →
   select the folder. Pin the icon.

## How it works

- **Track from the page.** On a product page, open Deal Wrider and hit
  Track. It reads structured data (schema.org JSON-LD) first, then
  store-specific extractors (Amazon, Walmart, Target, Best Buy, Macy's,
  eBay, Wayfair), then meta tags. If all fail, **click the price
  yourself** and it remembers it.
- **Background checks** every N hours (default 6) while Chrome is open,
  appending each price to the item's history. The fast path re-reads the
  page HTML; if the price is JavaScript-rendered, bot-walled, or one you
  picked manually, it falls back to opening the page in an inactive,
  muted tab, reading the live price (your picked element first), and
  closing the tab. Bot-check pages are detected and skipped, never
  guessed.
- **Alerts** by Chrome notification: target price hit, drop of at least
  your chosen %, or a new tracked low. Toolbar badge counts items at or
  below target.
- **Popup tabs:** This product (track, target price, history chart with
  target line, low/avg/high, deal score), Tracked (searchable list with
  change since tracking), Settings (check frequency, alert threshold,
  export/import).

## Honest limits

- No price backfill — the chart starts when you track.
- No checks while Chrome is closed (there's no server).
- Some stores' bot defenses may block background checks; the item shows
  the last error instead of a wrong price.
- Track the exact variant (size/color) you want; the URL defines the item.

## Regenerate icons

    pip install Pillow
    python3 tools/make_icons.py

## License

Apache-2.0.
