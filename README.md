# Deal Wrider — price tracker

Track prices at any store, build your own price history, and get alerted
on drops and restocks. Inspired by Keepa, built the other way around: no
giant database, no account, no server, no email — history starts the day
you track and gets smarter every day. Part of the Wrider family
(Night Wrider, Phone Wrider, QR Wrider).

## Install

Icons are committed in `icons/`, so a GitHub source download works:

1. Download the repository zip (**Code → Download ZIP**), clone the repo,
   or grab `deal-wrider.zip` from the latest GitHub Release.
2. Unzip somewhere permanent; don't delete the folder afterward.
3. `chrome://extensions` → **Developer mode** → **Load unpacked** →
   select the folder with `manifest.json`. Pin the icon.

## How it works

- **Track from the page.** Structured data, store extractors (Amazon,
  Walmart, Target, Best Buy, Macy's, eBay, Wayfair, Costco, BJ's, Kohl's,
  Home Depot, Lowe's), meta tags — or **click the price yourself**.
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
- **Alerts** by Chrome notification: target hit, big drop, new tracked
  low, back in stock. Badge counts items at/below target.

## Honest limits

- No price backfill; no checks while Chrome is closed (no server).
- Some stores' bot defenses may block checks; the item shows the error.
- Stock/coupon detection is heuristic; unknown stays unknown.
- Track the exact variant you want; the URL defines the item.

## Develop

    npm test
    bash tools/pack.sh

## Regenerate icons

    pip install Pillow
    python3 tools/make_icons.py

## License

Apache-2.0.
