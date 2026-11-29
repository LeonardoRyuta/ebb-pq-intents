# Featured image

![Ebb featured image](assets/featured.png)

| File | Size | Use |
|---|---|---|
| [`assets/featured.png`](assets/featured.png) | 1920×1080 (16:9) | The project form's featured image, and the README header |
| [`assets/featured-4k.png`](assets/featured-4k.png) | 3840×2160 | Covers render at 3840×2160 (R1), so upload this one if the form accepts it |
| [`assets/featured.html`](assets/featured.html) | — | The source: HTML + inline SVG |

## What's on it

It is drawn as a page from the app's chart table: chart paper, navy ink, chart magenta for "now" and for refusals, inside a chart border with alternating latitude ticks.

The left half carries the wordmark (a sounding mark over the datum line), the line "Sixteen tries with a stolen key. Nothing moved.", one sentence on what Ebb is, and the drill header: Q-Day drill report, live on testnet, qorechain-diana, 2026-11-28, 23:33 UTC, not a real incident. Under it, the tally from `deployments/attack-latest.json`: 16/16 attacks refused, 0 tokens moved.

The right half is a tide plot of one order in qUSD per qETH: start, the ebb, the floor drawn as chart datum, the AMM line, and the fill marked where the curve meets it. The curve is illustrative, not a recorded order. Below it are three entries from the drill's deck log (attempts 02, 07 and 14) with their real decoded errors.

Ink `#13283b`, magenta `#a0196c`, slate `#43576a`, paper `#fafbfa`, datum water `#b9d0d3`. Type is Source Serif 4 for the wordmark and figures, Overpass for labels, IBM Plex Mono for errors and hashes (all SIL OFL 1.1). The design rationale and references are in `apps/web/DESIGN.md`.

## Re-rendering

Use any Chromium in headless mode. This is how the committed PNGs were made, with Microsoft Edge on Windows:

```bash
U="file:///$(pwd)/docs/assets/featured.html"
msedge --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=8000 \
  --window-size=1920,1080 --screenshot=docs/assets/featured.png "$U"
msedge --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=8000 \
  --force-device-scale-factor=2 --window-size=1920,1080 --screenshot=docs/assets/featured-4k.png "$U"
```

Playwright gives the same result: `page.setViewportSize({width:1920,height:1080})`, wait for `document.fonts.ready`, then `page.screenshot()`. Use `deviceScaleFactor: 2` for the 4K version. The page needs network access to load the fonts.
