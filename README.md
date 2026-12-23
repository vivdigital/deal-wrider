# Deal Wrider — price tracker

Track prices at any store, build your own price history, and get alerted
on drops. Inspired by Keepa, built the other way around: no giant
database, no account, no server — history starts the day you track and
gets smarter every day. Sibling of
[Night Wrider](https://github.com/vivdigital/night-wrider).

## Install

Icons are committed in `icons/`, so a GitHub source download works:

1. Download the repository zip from GitHub (**Code → Download ZIP**) or
   clone the repo. You can also download `deal-wrider.zip` from the
   latest GitHub Actions run's artifacts.
2. Unzip somewhere permanent; don't delete the folder afterward.
3. Open `chrome://extensions`, turn on **Developer mode**, choose
   **Load unpacked**, and select the folder that contains
   `manifest.json`. Pin the icon.

Chrome cannot install a `.crx` or a store listing from GitHub. Use
**Load unpacked** as above.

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

## Develop

    npm test
    bash tools/pack.sh

## Regenerate icons

    pip install Pillow
    python3 tools/make_icons.py

## License

Apache-2.0.
