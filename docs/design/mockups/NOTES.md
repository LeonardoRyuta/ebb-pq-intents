# Ebb main screen: three mockups

These are static HTML files rendered at 1920×1080 (`a/b/c.html` → `.png`). Each one has a small script that ticks the prices, so opening the HTML shows the ebb moving.

**What the references have in common.** Uniswap, CoW Swap, Jupiter, Matcha and the Rabby/Phantom swaps all use one card about 440–480 px wide. Each side gets one big amount (36–46 px, regular or medium weight) with a token pill on the right. The rate sits on one quiet row with a chevron, and fees, slippage and routing are folded into it. There is one full-width button whose label explains why it is blocked, if it is. Numbers are tabular, and the page has a lot of empty space around the card.
1inch Fusion and CoW also treat the "minimum received" as the number that matters.

**What makes a swap UI look like AI slop:** the default shadcn look, purple-to-blue gradients, glows and glass, every block in an identical rounded card with a shadow, Inter as the only font, emoji, and helper sentences.

## A: Quiet
- **Palette:** near-black `#09090A`, graphite hairlines `#1F1F22`, text `#EDEDEE` / `#9A9AA2`, and one amber accent `#F2A93B`, used only for "live" things (current price, the filling row, the drained part of the curve).
- **Fonts:** Geist and Geist Mono, both SIL OFL 1.1.
- **Key idea:** a precision instrument. The card is split by hairlines instead of nested boxes. The ebb is a thin linear curve that is solid where it has elapsed and dashed ahead, with the AMM 3,175 level marked. The order book is a plain hairline table. The off-white button carries no colour.
- **Borrows:** Uniswap's card proportions and token pill, and CoW's habit of showing "at least" as the headline number.

## B: Tide
- **Palette:** blue-black `#0B0E12`, surfaces `#11151B` / `#0D1116`, and one coral accent `#FF7E5F` (dark text on it for contrast). The green `#5FD39A` appears only as the network dot and the qUSD icon.
- **Fonts:** Space Grotesk for the UI and amounts, JetBrains Mono for book numbers. Both SIL OFL 1.1.
- **Key idea:** the ebb is a liquid level. The card holds a small tank whose waterline drops from the start price to the floor, with a gently moving surface and the AMM line drawn across it. Each order-book row has a tiny vial draining the same way. The wordmark is "ebb" with a coral waterline through the letters. The book sits on the left and the card on the right.
- **Borrows:** Jupiter's stacked input wells inside one card, and Uniswap's single loud CTA colour.

## C: Bold
- **Palette:** charcoal `#101010` / `#191919`, warm white `#F3F3EF`, and one electric lime accent `#D4FF3A` (button, live price, filling state).
- **Fonts:** Bricolage Grotesque for the 68 px numerals and headings, IBM Plex Mono for data. Both SIL OFL 1.1.
- **Key idea:** chunky and confident. The controls are big, the duration chips are 36 px, the button is 66 px tall, and the ebb is a 30-block bar that loses a block as the price steps toward the floor (the same blocks appear in the stepped wordmark). Recent fills are a row of four tiles instead of a list.
- **Borrows:** Matcha's oversized amounts, and the segmented countdown feel of 1inch Fusion's auction state.

**Copy:** each mockup has about 37 words of copy, counting each status word once. Details stay collapsed in all three. The row shows "ML-DSA-87", and partial fills and exclusive solver sit behind it.

**My pick: B.** It is as clean as A, but the tide tank makes the core idea (the price ebbs to your floor) readable at a glance, and the coral gives Ebb an identity that A's neutrality doesn't. A is the safe fallback. C demos loudly, but it is the one most likely to feel heavy in daily use.
