# Featured image

![Ebb featured image](assets/featured.png)

| File | Size | Use |
|---|---|---|
| [`assets/featured.png`](assets/featured.png) | 1920×1080 (16:9) | The project form's featured image, and the README header |
| [`assets/featured-4k.png`](assets/featured-4k.png) | 3840×2160 | Covers render at 3840×2160 (R1), so upload this one if the form accepts it |
| [`assets/featured.html`](assets/featured.html) | — | The source: HTML + inline SVG |

## What's on it

- **The "ebb" wordmark.** Three receding waterlines (moon, tide-bright, tide), the same mark as `apps/web/src/components/Wordmark.tsx`.
- **The tagline:** "Post-quantum Dutch-auction intents. A stolen ECDSA key moves nothing."
- **A decaying price curve.** The order starts high, ebbs to the floor and holds until the deadline. A solver fills where the curve meets the market (the water line). It mirrors the app's tide chart on the Trade screen.
- **"9/9 attacks refused · 0 tokens moved."** These are the nine stolen-ECDSA-key scenarios of the Attack console (`apps/web/src/data/attacks.ts`), each refused by the contract and covered by `contracts/test/QDayAttack.t.sol`.
- **A lattice background** built from the same skewed 2-D basis as `apps/web/src/components/LatticeField.tsx` (a nod to the q-ary lattices under ML-DSA), with nodes lit in the app's pulse colours.
- **Chips** for `pqcVerify 0x…0a01`, `pqcKeyStatus 0x…0a02` and scoped EVM windows.

Colours and fonts are the web app's tokens (`apps/web/src/styles/index.css`): abyss `#050a12`, foam `#e8eef6`, moon `#f2c660`, tide `#3b8edb`, ok `#3dd69a`. Fonts are Schibsted Grotesk and IBM Plex Mono, loaded from Google Fonts (SIL OFL 1.1).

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
