# Ebb design: C ("Bold")

A swap app first: one chunky card on the left, the live order book on the right, almost no words. The spec is mockup C
(`docs/design/mockups/c.html` and `c.png`), chosen over A ("Quiet") and B ("Tide"). The chart-paper design before it is
gone.

## Tokens (`src/styles/index.css`)

| Token | Value | Use |
|---|---|---|
| bg / s1 / s2 / s3 | `#101010` / `#191919` / `#222222` / `#2C2C2C` | page, cards, wells, controls |
| fg / mut / dim | `#F3F3EF` / `#A3A39C` / `#8A8A83` | text, labels, quiet numbers |
| lime | `#D4FF3A` on `#141A00` | primary button, live price, "filling", drill tally. Nothing else. |
| warn / bad | `#FFB547` / `#FF6B5B` on dark tints | Mock data, awaiting deposit, demo key; errors |

Type: **Bricolage Grotesque** for headings and big numerals (68 px amounts, 40 px live price, 128 px drill tally),
**IBM Plex Mono** for small numbers, balances, hashes and labels. Tabular figures everywhere.

Shape: cards 28 px radius, wells 16, controls 10 to 16. Chips 36 px, the primary button 66 px. No borders, no shadows on
content, no gradients.

## The ebb

One mark carries the idea. The **segmented ebb bar** has 30 blocks from floor (left) to start (right); lit blocks are the
distance still above the floor, the leading block blinks, and a white tick marks the AMM level. Book rows use a 12-block
version. The wordmark's three stepped blocks are the same shape.

## Screens

- **Trade** (`/`): You sell, flip, You receive at least (the floor total), start price, 1m/2m/5m, the live ebb preview,
  Details (partial fills, + grace, exclusive solver, recipient, the signed text, ML-DSA-87), one button whose label is the
  state. Right: order book with live prices, your orders on a lime left edge with Cancel on hover, a solver-window chip,
  recent fills as tiles.
- **Vault** (`/vault`): balances as big numerals, Deposit/Withdraw tabs in one card, Cancel all as a quiet link with a
  one-line confirm.
- **Drill** (`/drill`): "16/16 refused", "0 tokens moved", then 16 compact rows (expand for why, mode, calldata) and the
  control fill. Replay re-reveals them one by one.

## Copy

Short labels, numbers over words, no paragraphs, no em dashes, no emoji. Explanations live in tooltips (`data-tip`) or
behind Details.
