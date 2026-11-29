# Featured image

![Ebb featured image](assets/featured.png)

| File | Size | Use |
|---|---|---|
| [`assets/featured.png`](assets/featured.png) | 1920×1080 (16:9) | The project form's featured image, and the README header |
| [`assets/featured-4k.png`](assets/featured-4k.png) | 3840×2160 | Covers render at 3840×2160 (R1), so upload this one if the form accepts it |
| [`assets/featured.html`](assets/featured.html) | — | The source: HTML + inline SVG |

## What's on it

Design C from the web app (`apps/web/DESIGN.md`): charcoal `#101010`, warm white `#F3F3EF`, lime `#D4FF3A`.
Left: the `ebb` wordmark with its three stepped blocks, the line "Sixteen tries with a stolen key. Nothing moved.", and the segmented ebb bar with a live-looking price (illustrative, not a recorded order) and the AMM tick.
Right: "16/16 refused · 0 tokens moved" from `deployments/attack-latest.json`, and "Testnet drill · 2026-11-28 23:33 UTC".
Type: Bricolage Grotesque and IBM Plex Mono (both SIL OFL 1.1), loaded from Google Fonts.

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
