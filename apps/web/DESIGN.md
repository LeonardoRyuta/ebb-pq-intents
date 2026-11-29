# Ebb design: the chart table

Ebb's price falls like a tide, so the app is drawn as the paperwork a navigator keeps for one: a chart, a tide table and
a deck log. It is a light, printed-looking interface on purpose. Most trading screens are dark navy with a glowing
accent. This one is chart paper with ink, and the magenta that charts keep for the few things you must notice.

**Concept.** One order is one tide. Its decay curve is plotted on graph paper. The floor is *chart datum*, the level the
water never goes below. "Now" is a *sounding*: a plumb line dropped to the curve and read off in figures. A fill is a
*fix*, the circle-and-dot position mark. The order book is a tide table. The Attack console is a deck log.

## References, and what each gave

1. **UKHO, ADMIRALTY Tide Tables sample (Dover 2020, high and low waters, four months per A4 page)**,
   <https://www.gov.uk/government/publications/ukho-tidal-prediction-service-sample-pdf-format-one>. A page that is nothing
   but times and heights in tight columns. The order book copies that: signed time, amount, owed now, price, in tabular
   figures, with no cards.
2. **NOAA Tide Tables 2020, Europe and West Coast of Africa**, <https://tidesandcurrents.noaa.gov/tidetables/2020/eutt_2020_full_book.pdf>.
   Printed predictions sit next to typical tide curves. So the Book page puts the selected order's curve directly over its
   table, on the same sheet.
3. **AM Nautical, "Nautical chart symbols explained"**, <https://www.amnautical.com/a/s/blogs/the-mariners-blog/nautical-chart-symbols-explained>.
   Soundings are depths below chart datum; drying heights are underlined; magenta is kept for lights. That gave us the floor
   as datum, and magenta used for "now" and refusals only.
4. **UKHO NP5011 / INT 1, symbols and abbreviations on paper charts**, <https://store.imray.com/products/np5011-symbols-abbreviations-used-on-admiralty-paper-charts-abnp5011>,
   and an **IHO chart-specification letter** on black position circles with magenta emphasis,
   <https://docs.iho.int/mtg_docs/com_wg/CSPCWG/CSPCWG_MISC/CSPCWG_Letters/2009/CSPCWG_L02-09_B480-499_round1.pdf>. A chart has
   a closed vocabulary where every mark is defined in a key. Hence the rule below that every mark here means one thing, and
   the circle-and-dot used for a fill.
5. **The National Archives, Royal Navy ships' log books**, <https://www.nationalarchives.gov.uk/help-with-your-research/research-guides/royal-navy-ships-voyages-log-books>,
   and **Brohan, deck logs in The National Archives**, <https://brohan.org/UK-digitisation/sources/TNA.html>. Logs record
   observations at fixed intervals with a remarks column. The Attack console is ruled the same way: entry number, attempt,
   outcome, and the remark saying why.
6. **Old Weather transcriptions on Naval-History.net**, <https://naval-history.net/OWShips-LogBooksWW1.htm>. Log events are
   kept "formatted but not edited". The attacker's console prints the recorded trace verbatim, unedited.
7. **Edward Tufte, sparklines (Beautiful Evidence, 2006)**. A word-sized graphic inside a sentence: the AMM price trace sits
   in the Book page's opening line instead of in a stat tile.

## Layout, screen by screen

- **Trade.** The order is written, not filled in: one sentence with blanks ("Sell 1.50 qETH for qUSD, starting at …
  and falling to a floor of … over 2 minutes, then stays open 2 more minutes"), as an instruction is entered in a book.
  The tide plot of that sentence spans the sheet under it. The signed text and the sign button sit in a ruled strip at
  the foot. No form column, no chart card.
- **Order book.** A running sentence about the market, the selected order's plot, then the tide table. A side ledger holds
  the solver window gauges, fills and the solver log. "Curves" shows the book as small multiples.
- **Attack console.** A drill report. The header is the report's fixed facts (network, recorded time, status, attempts,
  tokens moved), then the deck log: one line per attempt, title and REFUSED stamp with the decoded error first, the tx
  and how it was refused beside them, calldata behind a toggle. The pinned console rests on the tally and its last line;
  during a replay it prints the current entry's transcript in step with the highlighted log entry and folds finished
  entries to one line.
- **Vault.** A passbook ledger of balances, deposit and withdraw split by a rule, and cancel-all as a boxed notice.
- **How it works.** A passage plan (five numbered steps, because it is a real sequence) and a key to the plot, set out
  like the NP5011 symbol sheet: every mark on the chart, drawn and defined once.

## One unit

Every plot is in qUSD per qETH: start, datum, AMM line, sounding and fixes. Totals for the whole order appear once, in a
secondary line. A qUSD seller's price rises to a ceiling; their plot uses a reversed scale, labelled as such, so the
worse direction for the maker is always down and the curve still ebbs to its datum.

## Voice

The drill report (docs/voice/VOICE_OPTIONS.md): dry, exact, the operator's log. Facts before adjectives, numbers instead
of claims, no per-attempt clock times we don't have. "Drill report, not a real incident" comes before anything else on
the Attack console.

## Every mark means something

| Mark | Meaning |
|---|---|
| Graduated border on the plot, alternating ink bars | One bar per major time or price division, as on a chart's neatline. |
| Shoal blue fill | Value still above the floor. Deeper blue below the datum line: never reached. |
| Magenta | The sounding (now), refusals, focus. Nothing else. |
| Buff tint | Your own orders. |
| Double rule under the header | The sheet's neatline. |
| Heavier rule every fifth table row | A reading aid, as in printed tables. |
| Italic figures | The live, ebbing price. Fixed values (start, floor, fills) are upright. |

## Palette

paper `#F1F4F2`, ink `#13283B` (13.6:1), ink-2 `#43576A` (6.8:1), ink-3 `#516375` (5.6:1; 4.7:1 on shoal and buff),
shoal `#CFE5EC` and `#A9CFDD`, grid `#D9E6E6`, rule `#BFCBD0`, magenta `#A0196C` (6.7:1), buff `#EDE3C2`, fix green
`#2D6A3E`, ochre `#7A5200` on amber `#F5E7B5` (mock data, warnings), red `#B0281F` (real errors only). All text passes AA.

## Type

[Overpass](https://github.com/RedHatOfficial/Overpass) (SIL OFL 1.1), the open cut of Highway Gothic, for labels and body:
signage lettering that stays legible in a screen recording. [Source Serif 4](https://github.com/adobe-fonts/source-serif)
(SIL OFL 1.1) for every figure and for titles, with tabular lining figures. [IBM Plex Mono](https://github.com/IBM/plex)
(SIL OFL 1.1) only for machine strings: hashes, addresses, signed text, the attacker's trace. All bundled via Fontsource.

## Motion

Three things move: the sounding tracks the live price, a new fill or log entry settles in with a short buff highlight,
and an attack's outcome is stamped when entered. No page transitions or hover lifts. Under `prefers-reduced-motion` the
clock steps once a second and nothing animates.

## We don't do

Dark mode by default, gradients, glows, glass blur, drop shadows on content, rounded cards in a grid, stat-tile rows,
pills, an icon on every heading, ALL-CAPS eyebrows, middle-dot meta strings, arrows appended to buttons, emoji,
exclamation marks, marketing adjectives, animated backgrounds.
