# Demo video: script and shot list

Spoken length about 2:35 to 2:50, hard limit 3:00. Upload to YouTube (unlisted is fine) and paste the URL into the form.

Leo reads the voice-over. It is written in short spoken sentences at about 140 words a minute, with room to pause. Every number in it comes from the README, the tests or `deployments/`; don't improvise figures. Before recording, re-check the test count (251 today) and whether QCAI stage 2 is done.

## Script

### 0:00 to 0:25, cold open

Picture: the Drill page, already replaying, no title card. The rows come back one by one; each stamps REFUSED. Hold on the tally at the end: 16/16 refused, 0 tokens moved.

> Twenty-three thirty-three UTC, QoreChain testnet.
>
> The attacker has the victim's private key, and the victim's window is open.
>
> Sixteen attempts on the money. Withdraw: refused. Forge an order: refused. Change the price: refused.
>
> Six minutes earlier, against our first contracts, it was fourteen out of sixteen.
>
> This is Ebb, and how we got to zero.

### 0:25 to 0:45, what was at stake

Picture: the README diagram. Highlight the settlement contract, then `pqcVerify`.

> Ebb is a Dutch-auction exchange for intents. You don't send the trade. You sign an order, and a solver sends it later.
>
> So the signature is the whole authority. In Ebb it's ML-DSA-87, and the chain checks it with the pqcVerify precompile.
>
> Your trading funds wait in the settlement contract. In your wallet, a stolen key would just call transfer.

### 0:45 to 1:35, an honest trade

Picture: Trade. The card: You sell 1 qETH, You receive at least 3,000 qUSD, Start price 3,400, Duration 1m. The ebb bar steps the live price toward the floor, with the AMM tick and the countdown (0:45). Click "Sign order"; the dialog shows the exact text to be signed (0:58). Sign, then approve the QoreX prompt (1:03). Order book: the order sits on a lime left edge and its price falls; the solver window chip shows the solver's window (1:10). The fill lands; the row turns "filled" and a tile appears under Recent fills (1:22). Explorer tab: the fill tx, "Authorised by a PQC window" (1:28).

> Here's an honest trade. Sell one qETH. Start at thirty-four hundred qUSD, fall to three thousand over one minute.
>
> This is the exact text QoreX will sign. Chain, settlement, order hash. You can read all of it.
>
> I sign. One ML-DSA signature. No transaction, no gas.
>
> The price ebbs. The solver is watching the AMM.
>
> There. Once the price is under what the AMM pays, the solver fills, with gas from its own window.
>
> On the explorer, the fill was authorised by the solver's post-quantum window.

### 1:35 to 2:15, fourteen, then sixteen

Picture: back to the Drill, rows 15 and 16 expanded (credit an unregistered address; fill to an unregistered recipient), both REFUSED with `PqcKeyNotProven` (1:35). Cut to `docs/AUDIT.md`, the "M-1 before and after" table: 14/16 on the left, 16/16 on the right (1:50). Then the explorer page of row 2, `0xd8cd8344…5ff1`, reverted with `BadSignatureLength()` (2:05).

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

### 2:15 to 2:35, tests and audit

Picture: `forge test --summary`, 251 passed, 0 failed (2:15). Then the QCAI stage-1 page or PDF: 85/100, MEDIUM (2:25).

> Two hundred and fifty-one Foundry tests pass, and they pass again on real ML-DSA signatures, pinned byte for byte to the TypeScript SDK.
>
> QoreChain's AI audit scored the draft eighty-five out of a hundred, and each of its five findings now has a written answer and a test.

### 2:35 to 2:45, close

Picture: the featured image with `github.com/LeonardoRyuta/ebb-pq-intents`. Hold, then fade.

> The code, the tests and the hash of every transaction you saw are in the repo.

The voice-over is about 350 words, roughly 2:30 at 140 words a minute, which leaves 20 to 30 seconds for pauses and the fill. If you run long, cut the explorer line at 1:28 first, then "You can open any of them."

TODO(Leo: voice check): read it aloud once. Change any sentence you wouldn't say.

## Shot list

| # | Shot | Source | Prepare |
|---|---|---|---|
| 1 | Drill (`/drill`), Replay running to "16/16 refused, 0 tokens moved" | Drill, Replay | The app in relay mode with the recorded run loaded, so rows link real hashes. If the line under the tally reads "Simulated drill · mock data", caption it "simulation" and add shot 9 |
| 2 | The README diagram | The README Mermaid render on GitHub | Screenshot at 1920 wide |
| 3 | Trade: the card filled in, the ebb bar running | `apps/web` in relay mode (`VITE_EBB_MOCK=0`) | QoreX connected on `qorechain-diana` and chosen as the signer (chip reads "QoreX"); Vault shows a qETH balance. Card: You sell 1 qETH, You receive at least 3,000 qUSD, Start price 3,400, Duration 1m |
| 4 | The sign dialog with the exact text | Same | none |
| 5 | QoreX approval prompt | The QoreX extension | QoreX 0.4.0+ with `signArbitrary`. TODO(qorex-probe): confirm the prompt shows the full DATA |
| 6 | Order book: the order's price falling, solver window chip | Right side of Trade | Relay and solver1 running with `EBB_SOLVER_TOKEN` set; the solver window chip shows blocks and QOR left (hover for txs left); AMM price inside the decay range |
| 7 | Explorer page of the fill | `https://dashboard.qorechain.io/explorer/tx/0x<hash>` | Header on Testnet, tab opened beforehand |
| 8 | AUDIT.md "M-1 before and after" table | GitHub | none |
| 9 | Explorer page of a refused attack tx | Dashboard explorer | Row 2 of the README drill table, `0xd8cd8344…5ff1` |
| 10 | `forge test --summary` | Terminal, large font | Run once beforehand so the compile is cached |
| 11 | QCAI stage-1 result | `docs/audit/stage1-2026-11-29-qcai.pdf` or the dashboard | Stage 2 too, if it is done by then |
| 12 | End card | `docs/assets/featured.png` | none |

## Recording notes

Record at 1920×1080, 30 fps. Size the browser window to exactly 1920×1080 or record that region in OBS. At 1080p use 125 to 150% browser zoom so text is readable on a phone. For the terminal, use font size 20 or more, a short `$` prompt, and turn notifications off (Windows Focus Assist).

Pre-stage each UI state in its own tab so a failure costs one retake: Vault with a deposited balance, Trade with the card filled in, the Drill before Replay, and the explorer tabs.

Order A in the e2e run (90 s to the floor) filled at 50 s, with the AMM quoting about 3,187 qUSD. With Duration 1m the price reaches that level about 32 s in; the time depends on the AMM price. Record it in real time and cut, or speed it up 2 to 4 times with a visible "×4" badge. Don't hide a speed-up. Caption any mock-mode shot "simulation (mock mode)"; testnet shots should show the QoreChain testnet chip, not the Mock data chip.

Record the voice-over separately, in a quiet room with the mic about 15 cm away, and keep music about 20 dB under the voice. YouTube shows 3:00 for 2:59.5, so aim for 2:57 or less.

Never show secrets on screen: no `~/.config/ebb/*.env`, recovery codes or seed phrases. If you sign with the demo key, keep the key file's contents off screen.
