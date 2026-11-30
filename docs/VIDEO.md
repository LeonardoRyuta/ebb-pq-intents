# Demo video: script and shot list

Footage 2:48, hard limit 3:00. Upload to YouTube (unlisted is fine) and paste the URL into the form.

Leo reads the voice-over. It is written in short spoken sentences at about 140 words a minute, with room to pause. Every number in it comes from the README, the tests or `deployments/`; don't improvise figures. Before recording, re-check the test count (256 today).

## Script

The timings below are the recorded footage: `video-out/ebb-demo-full.webm` (2:48, 1920×1080, 30 fps, silent), recorded 2026-11-30 against the live testnet deployment. The same shots are also in `video-out/` as numbered clips. Talk over the full file, or cut the clips in an editor.

### 0:00 to 0:20, cold open (clip 01)

Picture: the Drill page, no title card. Replay starts at 0:01; the rows come back one by one and each stamps REFUSED. At 0:11 the page scrolls back up and holds on the tally: 16/16 refused, 0 tokens moved, "Testnet drill · 2026-11-28 23:33 UTC · not a real incident".

> Twenty-three thirty-three UTC, QoreChain testnet.
>
> The attacker has the victim's private key, and the victim's window is open.
>
> Sixteen attempts on the money. Withdraw: refused. Forge an order: refused. Change the price: refused.
>
> Six minutes earlier, against our first contracts, it was fourteen out of sixteen.
>
> This is Ebb, and how we got to zero.

### 0:20 to 0:39, what was at stake (clip 02)

Picture: the README on GitHub. At 0:22 it scrolls to "How it works"; at 0:26 the diagram opens full width (maker, relay, solvers, EbbSettlement, with `pqcKeyStatus` and `pqcVerify` on the right) and holds.

> Ebb is a Dutch-auction exchange for intents. You don't send the trade. You sign an order, and a solver sends it later.
>
> So the signature is the whole authority. In Ebb it's ML-DSA-87, and the chain checks it with the pqcVerify precompile.
>
> Your trading funds wait in the settlement contract. In your wallet, a stolen key would just call transfer.

### 0:39 to 1:29, an honest trade (clip 03, real time)

Picture: Trade, signed in with the demo key (header chips "QoreChain testnet" and "Demo key"). The card: You sell 1 qETH, You receive at least 3,000.00 qUSD, Start price 3400, Duration 1m, "Vault 1.100 qETH". The ebb bar counts down from 3,400 (0:39). The cursor clicks "Sign order" (0:45), and the dialog shows the exact text: `qorechain-msg-v1|qorechain-diana|`, `Ebb order v1`, chain, settlement, order hash. "Sign" at 0:51. The order appears at the top of the book on a lime edge, status "open", its price falling (0:53). Solver1 fills it at 1:21, 30 s after signing: the row turns "filled" at 3,173.33 and a tile appears under Recent fills (1.00 qETH). The vault is now 0.100 qETH, so the button reads "Deposit qETH".

> Here's an honest trade. Sell one qETH. Start at thirty-four hundred qUSD, fall to three thousand over one minute.
>
> This is the exact text I'm signing. Chain, settlement, order hash. You can read all of it.
>
> I sign. One ML-DSA signature. No transaction, no gas.
>
> The price ebbs. The solver is watching the AMM.
>
> There. Once the price is under what the AMM pays, the solver fills, with gas from its own window. Thirty-one seventy-three.

### 1:29 to 1:37, the fill on the explorer (clip 04)

Picture: the dashboard explorer on Testnet, tx `0x95d824ac…d2bd` ([full hash](https://dashboard.qorechain.io/explorer/tx/0x95d824ac21a8219633997fcd6233b45185df9d111ca050c8014e372de145d2bd)), SUCCESS, sent to the settlement `0x0c2d…5955`, with the panel "Authorised by a PQC window".

> On the explorer, the fill was authorised by the solver's post-quantum window.

### 1:37 to 2:13, fourteen, then sixteen (clips 05 to 07)

Picture: the Drill again. Row 15 (credit an internal balance to an unregistered address) expands at 1:38 and row 16 (fill an order whose recipient is an unregistered address) at 1:41. Both are REFUSED with `PqcKeyNotProven(0xcc15…5A50)`, each with its mined, reverted tx. Cut to `docs/AUDIT.md` on GitHub, "M-1 before and after, on testnet": 14/16 refused on the left, "16/16 refused, 0 tokens moved" on the right (1:52). Then the explorer page of drill row 2, `0xd8cd8344…5ff1`: FAILED, again with the "Authorised by a PQC window" panel (2:05).

> The two that got through on the first run were the same mistake.
>
> We'd credit a balance to an address with no post-quantum key. On QoreChain, whoever registers that address first owns it.
>
> None of our tests tried that. A review agent did.
>
> We fixed it, redeployed, and ran the same drill. Sixteen out of sixteen.
>
> The cost is real. You can't send proceeds to a fresh cold wallet any more.
>
> Every refusal is a reverted transaction on testnet. You can open any of them.

### 2:13 to 2:37, tests and audit (clips 08 and 09)

Picture: a terminal. `forge test` is typed at 2:13, the output scrolls, and at 2:19 the last line reads "Ran 18 test suites … 256 tests passed, 0 failed, 0 skipped", held to 2:26. This is a replay of a real run's output from 2026-11-30, typed out in a styled page, not a screen recording. Then the stage-2 QCAI PDF on GitHub: Overall Security Score 85/100, Risk Level MEDIUM (2:26), scrolling to the five findings at 2:31.

> Two hundred and fifty-six Foundry tests pass, and they pass again on real ML-DSA signatures, pinned byte for byte to the TypeScript SDK.
>
> QoreChain's AI audit ran twice, on the draft and on the deployed code. Eighty-five out of a hundred both times, and every finding has a written answer and a test.

### 2:37 to 2:48, close (clip 10)

Picture: the featured image (2:37). `github.com/LeonardoRyuta/ebb-pq-intents` fades in underneath at 2:39, and the frame fades to black from 2:45.

> The code, the tests and the hash of every transaction you saw are in the repo.

The voice-over is about 355 words, roughly 2:30 at 140 words a minute, against 2:48 of footage. The tightest sections are the cold open (20 s for about 50 words) and what was at stake (19 s for about 50). If you run long there, start the next section's lines a beat late; the trade has slack while the price falls (0:53 to 1:21).

The voice-over was recorded and the video published on 2026-11-30: https://youtu.be/iW8qGYgY2VQ

## Recorded footage

All in `video-out/`, which is gitignored. The files are VP8 WebM, which YouTube and most editors accept; convert with a full ffmpeg if your editor needs MP4.

| # | File | Length | Source |
|---|---|---|---|
| 01 | `01-drill-replay.webm` | 20 s | Local app `/drill`, the recorded run in `deployments/attack-latest.json` |
| 02 | `02-readme-diagram.webm` | 18 s | GitHub README, the Mermaid diagram dialog |
| 03 | `03-trade.webm` | 50 s | Local app `/` in relay mode, demo key, live testnet, relay and both solvers running |
| 04 | `04-explorer-fill.webm` | 8 s | Dashboard explorer, the fill tx |
| 05 | `05-drill-15-16.webm` | 15 s | Local app `/drill`, rows 15 and 16 |
| 06 | `06-audit-m1.webm` | 13 s | GitHub, `docs/AUDIT.md`, the M-1 table |
| 07 | `07-explorer-refused.webm` | 8 s | Dashboard explorer, drill row 2 |
| 08 | `08-forge-test.webm` | 13 s | Terminal replay of a real `forge test` output |
| 09 | `09-qcai-stage2.webm` | 11 s | GitHub, `docs/audit/stage2-2026-11-30-qcai.pdf` |
| 10 | `10-end-card.webm` | 11 s | `docs/assets/featured.png` and the repo URL |
| | `ebb-demo-full.webm` | 2:48 | 01 to 10 joined, no gaps |

Not recorded: the QoreX signing prompt. The trade is signed with the demo key, and the header says so. If the QoreX `signArbitrary` probe is ever run, a QoreX prompt shot can be cut in after 0:51; the voice-over doesn't depend on it.

## Re-shooting

The recorder is in `video-out/recorder/` (`shoot.mjs`, `rec.mjs`): headless Chromium at 1920×1080 with the app at 125% zoom, captured over the DevTools screencast and encoded at 30 fps. It uses an existing Playwright install (see the paths at the top of `rec.mjs`). `node shoot.mjs` re-records everything, and `node shoot.mjs trade explorer-fill` only those shots. It loads the demo key from `~/.config/ebb/maker2.demo.json` straight into the page's file input, so the key's contents never appear on screen. The web app, relay and solvers must be running ([Full setup](../README.md#the-local-demo)).

Before re-shooting the trade, deposit qETH for the demo maker: its vault is at 0.100 qETH after the recorded fill, and the card blocks signing until the vault covers the order. With the AMM near 3,180 qUSD, a 3,400 → 3,000 order over 1m fills about 30 s after signing.

## Voice-over notes

Record the voice-over separately, in a quiet room with the mic about 15 cm away, and keep music about 20 dB under the voice. YouTube shows 3:00 for 2:59.5, so aim for 2:57 or less.

Never show secrets on screen: no `~/.config/ebb/*.env`, recovery codes or seed phrases. Delete `~/.config/ebb/maker2.demo.json` once the video is final.
