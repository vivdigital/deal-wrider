# Competitor research — Deal Wrider (0.5.0, updated 0.7.0)

Sources: vendor/review pages found via web search Dec 25, 2026 (Distill,
Visualping, Keepa, CamelCamelCamel, Honey/Capital One Shopping,
changedetection.io, Page Monitor). Figures are as reported then; recheck
before quoting publicly.

## Feature matrix

| | Keepa | CamelCamelCamel | Distill | Visualping | changedetection.io | Page Monitor | Honey / Cap One Shopping | **Deal Wrider 0.5** |
|---|---|---|---|---|---|---|---|---|
| Watch types | Amazon price/stock | Amazon price | Any page/element, PDF, feeds | Page visual/text | Any page/element, JSON, price/restock | Element text/HTML/image/number | Product price (partner stores) | Price, stock, text, number, date/availability — any element |
| Scope | Amazon only (11 locales) | Amazon only | Any site | Any site | Any site | Any site | Partner retailers | Any site/store |
| Conditions | Target price, back-in-stock, rearm timer | Target / % drop | Conditions, regex, macros | AI important flag, area select | Above/below, keyword in/out, % threshold, schedules | Equals, numeric rules | % drop in 30/60/90d window | Below/above, any change, contains/not-contains, becomes available |
| Fastest free check | ~hourly (tracked) | 6–12h | Local 5s; cloud 6h free | 60 min free, 150 checks/mo, 5 pages | Self-host: any; SaaS $8.99/mo | 60s free (Pro faster) | Opaque | 15 min hot, unlimited watches (Chrome open) |
| Paywall | Pro €29/mo (seller data) | None (affiliate) | $15–80+/mo; free = 25 monitors, 5 cloud, 30 emails/mo | $14–70/mo personal; checks don't roll over, monitoring pauses at cap | Free self-host (Docker) or $8.99 SaaS | Pro for <60s | Free (affiliate/rewards) | **None. No caps, no account** |
| Alerts | Email, push, Telegram, RSS, app | Email only | Email/SMS/Slack/webhook (paid tiers gate) | Email/webhook free; SMS/chat paid | Apprise: email/Discord/Slack/Telegram/webhook… | Notification, badge, sound, SMTP relay, Telegram | Email | Chrome notification, badge, alert feed, **optional email via user's own AWS SES** |
| History | Years of Amazon history (database) | Years (Amazon) | Version history paid (10–20) | Screenshots/diffs | Diff history, price graph | Diff viewer | 30–120d snapshot (Honey) | Local history from track day: chart + before/after change log |
| Onboarding | Chart on Amazon page | Paste URL / Camelizer | Visual selector, AI setup | ~1 min, area select | Visual selector, browser steps | Visual selector | Automatic popups | Click any element; examples (lottery, restock, fare, on-sale) |
| Killer feature | Deepest Amazon data, deals feed | Free forever, simple | Macros/login, managed scrapers, AI summaries | AI summary + important flag | Self-host power, browser steps, ignore rules | Local, private, free | Coupon testing, cross-store compare | Free+local+any-element+conditions+own-SES email |
| Complaints | Amazon-only, euro pricing, chart learning curve | Email-only, no app, lag | Free cloud nearly useless (6h), metered checks | Alert noise (ads/timestamps), pricey, renewals, checks pause | Needs Docker/server, setup weight | Chrome-open only, noisy on dynamic pages, selector breakage | Affiliate-cookie hijacking scandal, lawsuits, rating collapse, popups | Chrome-open only (honest), no backfill |

## Gaps Deal Wrider owns

1. **Free without caps.** Rivals meter monitors/checks/emails or pause at
   quota. Local checks cost us nothing — unlimited watches, 15-min hot
   checks, no account, no paywall. This is the headline.
2. **Any store, any element, one tool.** Keepa/Camel stop at Amazon;
   Honey stops at partners; page monitors don't understand prices/stock/
   coupons/deal score. Deal Wrider does product intelligence *and*
   generic watching (lottery dates, fares, appointment slots).
3. **Conditions + anti-noise.** Visualping's #1 complaint is alert noise
   (ad rotation, timestamps, cookie banners). Normalized comparison,
   contains/not-contains, thresholds, and optional double-check
   confirmation attack exactly that — locally, no AI upsell.
4. **Email without a server or subscription.** Distill/Visualping gate
   email volume; Page Monitor needs an SMTP relay you host. Optional
   bring-your-own AWS SES (credentials stay on device, SigV4 direct to
   AWS) gives real email alerts at ~$0.10/1000 with no middleman.
5. **Trust positioning.** No affiliate injection, no browsing-data
   collection, no account — the anti-Honey stance, stated plainly.
6. **Alert feed with before/after.** Distill's Change Feed is paid-tier
   adjacent; ours is a local feed in the dashboard, free.

## What we deliberately don't chase

- Cloud checks while Chrome is closed (needs servers/accounts; be honest).
- Amazon historical database / sales rank (Keepa's moat; our history
  starts at track time).
- Macros/login replay, PDF/feed monitoring, AI summaries (scope + CWS
  single-purpose discipline).
- Coupon auto-testing at checkout (Honey's trust crater).

## 0.6.0 / 0.7.0 update (2026-12-26)

Smarter checks + templates close the remaining feature gaps rivals
charge for:

- **Digest + quiet hours** (Distill/Visualping gate alert volume and
  scheduling behind paid tiers): instant / hourly / daily digest and
  quiet hours are free, for notifications and own-SES email alike.
- **Ignore rules** (changedetection.io's headline power feature):
  per-watch ignore patterns (text or regex), numeric tolerance, and
  magnitude thresholds — no server, no Docker.
- **Watch health + re-pick** (Page Monitor's selector-breakage
  complaint): failure streaks, stale/broken flags, diagnostics, and
  one-click selector repair instead of silent dead watches.
- **Templates + onboarding** (Visualping's ~1-minute setup): guided
  lottery/rush/restock/fare/on-sale/appointment templates, shareable
  template files for a wrider.dev gallery, 3-step first-run flow.
- **Bulk + vacation mode**: pause everything without deleting —
  rivals make you disable monitors one by one or pay for schedules.
