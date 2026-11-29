# Demo video: script and shot list

Spoken length about 2:35 to 2:50, hard limit 3:00. Upload to YouTube (unlisted is fine) and paste the URL into the form.

Leo reads the voice-over. It is written in short spoken sentences at about 140 words a minute, with room to pause. Every number in it comes from the README, the tests or `deployments/`; don't improvise figures. Before recording, re-check the test count (251 today) and whether QCAI stage 2 is done.

## Script

### 0:00 to 0:25, cold open

Picture: the Attack console, already running, no title card. The deck log types out attempt by attempt; each row stamps REFUSED. Hold on the counters at the end: attacks refused 16, tokens moved 0.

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

Picture: the About / how-it-works page, or the README diagram. Highlight the settlement contract, then `pqcVerify`.

> Ebb is a Dutch-auction exchange for intents. You don't send the trade. You sign an order, and a solver sends it later.
>
> So the signature is the whole authority. In Ebb it's ML-DSA-87, and the chain checks it with the pqcVerify precompile.
>
> Your trading funds wait in the settlement contract. In your wallet, a stolen key would just call transfer.

### 0:45 to 1:35, an honest trade

Picture: Trade. The order reads as a sentence: sell 1 qETH, starting at 3,400, floor 3,000, 90 seconds to reach the floor. The tide plot draws the curve (0:45). Scroll to "What you'll sign" (0:58). Click "Sign with QoreX"; the QoreX prompt shows the message; approve (1:03). Order book: the order sits in the tide table and its owed amount falls while the solver log streams (1:10). The fill lands; the fills list and solver log update (1:22). Explorer tab: the fill tx, "Authorised by a PQC window" (1:28).

> Here's an honest trade. Sell one qETH. Start at thirty-four hundred qUSD, fall to three thousand over ninety seconds.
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

Picture: back to the Attack console log, scrolled to rows 15 and 16 (credit an unregistered address; fill to an unregistered recipient), both REFUSED with `PqcKeyNotProven` (1:35). Cut to `docs/AUDIT.md`, the "M-1 before and after" table: 14/16 on the left, 16/16 on the right (1:50). Then the explorer page of row 2, `0xd8cd8344…5ff1`, reverted with `BadSignatureLength()` (2:05).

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

The web app now uses design C ("Bold", apps/web/DESIGN.md): dark, a swap card beside the live order book on Trade, and the Drill page (`/drill`) in place of the Attack console. The shot list below predates it; map "Attack console" to Drill and "Order book" to the right side of Trade, and check labels against the app before recording.

| # | Shot | Source | Prepare |
|---|---|---|---|
| 1 | Attack console, the deck log running to "16 refused, 0 moved" | Attack console, "Replay the recorded drill" | The app in relay mode with the recorded run loaded, so rows link real hashes. If it shows "simulated drill (mock data)", caption it "simulation" and add shot 9 |
| 2 | How it works | About page, or the README Mermaid render | Screenshot at 1920 wide |
| 3 | Trade: the order sentence and tide plot | `apps/web` in relay mode (`VITE_EBB_MOCK=0`) | QoreX connected on `qorechain-diana`; Vault shows a qETH balance. Sentence filled: 1 qETH, start 3,400, floor 3,000, 90 s |
| 4 | "What you'll sign" panel | Same | none |
| 5 | QoreX approval prompt | The QoreX extension | QoreX 0.4.0+ with `signArbitrary`. TODO(qorex-probe): confirm the prompt shows the full DATA |
| 6 | Order book tide table, owed amount falling, solver log streaming | Order book | Relay and solver1 running with `EBB_SOLVER_TOKEN` set; solver window already open ("Solver window" panel shows blocks and txs left); AMM price inside the decay range |
| 7 | Explorer page of the fill | `https://dashboard.qorechain.io/explorer/tx/0x<hash>` | Header on Testnet, tab opened beforehand |
| 8 | AUDIT.md "M-1 before and after" table | GitHub | none |
| 9 | Explorer page of a refused attack tx | Dashboard explorer | Row 2 of the README drill table, `0xd8cd8344…5ff1` |
| 10 | `forge test --summary` | Terminal, large font | Run once beforehand so the compile is cached |
| 11 | QCAI stage-1 result | `docs/audit/stage1-2026-11-29-qcai.pdf` or the dashboard | Stage 2 too, if it is done by then |
| 12 | End card | `docs/assets/featured.png` | none |

## Recording notes

Record at 1920×1080, 30 fps. Size the browser window to exactly 1920×1080 or record that region in OBS. At 1080p use 125 to 150% browser zoom so text is readable on a phone. For the terminal, use font size 20 or more, a short `$` prompt, and turn notifications off (Windows Focus Assist).

Pre-stage each UI state in its own tab so a failure costs one retake: Vault with a deposited balance, Trade with the sentence filled, the Order book, the Attack console before Run, and the explorer tabs.

With these numbers, order A in the e2e run filled at 50 s, with the AMM quoting about 3,187 qUSD; the time depends on the AMM price. Record it in real time and cut, or speed it up 2 to 4 times with a visible "×4" badge. Don't hide a speed-up. Caption any mock-mode shot "simulation (mock mode)"; testnet shots should show the testnet pill, not the mock one.

Record the voice-over separately, in a quiet room with the mic about 15 cm away, and keep music about 20 dB under the voice. YouTube shows 3:00 for 2:59.5, so aim for 2:57 or less.

Never show secrets on screen: no `~/.config/ebb/*.env`, recovery codes or seed phrases. The Attack console's secret field is masked.
