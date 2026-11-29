# Demo video: script and shot list

Target 2:55, hard limit 3:00. Upload to YouTube (unlisted is fine) and paste the URL into the form.

The voice-over is written to be read aloud at about 150 words a minute. Every number on screen or in the voice-over must come from the README, the tests or `deployments/`; don't improvise figures. Before recording, re-check the test count and whether both QCAI stages are done.

## Script

### 0:00 to 0:25, the problem

Picture: black screen. A secp256k1 private key types out in mono, then turns red. Caption: "Q-Day: this key is no longer secret." At 0:08, split screen: a wallet balance draining to zero, and a generic intent JSON with an `ecdsaSig` field. At 0:17, caption: "On QoreChain, ecrecover from a PQC-registered account returns address(0) without a live window" (R8).

> This is a wallet key. On Q-Day, a quantum computer works it out from your public key.
>
> Whatever is in that wallet is gone.
>
> Intents are worse. You don't send the trade. You sign an order and a solver sends it. So the signature is the whole authority. Forge it, and you trade someone else's funds.
>
> On QoreChain, ECDSA orders don't even work for post-quantum accounts, unless every maker keeps a window open.

### 0:25 to 0:55, the design

Picture: the Ebb wordmark, then the README architecture diagram. Highlight the deposit into `EbbSettlement` (0:30), then the ML-DSA order with `pqcKeyStatus` and `pqcVerify` lighting up (0:38), then solver, scoped window, settlement (0:47).

> Ebb is a Dutch-auction intents exchange where that signature is ML-DSA-87.
>
> Your trading funds sit in the settlement contract, not in your wallet. So a stolen ECDSA key can't just call transfer.
>
> Orders, cancels and withdrawals are all ML-DSA signatures. The pqcVerify precompile checks them, against the key the chain has for you right now.
>
> Solvers pay the gas, from windows scoped to the settlement. You never open a window to trade.

### 0:55 to 1:50, the live demo

Picture: the Trade screen. Sell 1.5 qETH, set start price and floor, decay 2 minutes; the tide chart appears (0:55). Scroll to "What QoreX will show you" (1:05). Click "Sign with QoreX (ML-DSA-87)"; the QoreX popup shows the message; approve (1:12). Order book: the order appears and its price ticks down while the solver log streams quotes (1:20). Solver log shows `FILLED tx 0x…`, the fills feed updates (1:35). Explorer at `dashboard.qorechain.io/explorer/tx/0x…` (Testnet) showing "Authorised by a PQC window" and "Window opened by" (1:42).

> I'm selling one and a half qETH. The price starts high and drops to my floor over two minutes.
>
> This is the exact text QoreX will sign. Chain, settlement, order hash. All readable.
>
> I sign. That's one ML-DSA signature. No transaction, no gas.
>
> The relay checked it against my key on chain. The price falls. The solver watches the AMM.
>
> There. Now it pays, so the solver fills it, with gas from its own window.
>
> On the explorer, the fill is authorised by the solver's post-quantum window.

### 1:50 to 2:30, the attack

Picture: the Attack console, stolen-key card `secp256k1 · window open · any calldata`; click Run (1:50). Cards flip to REFUSED one by one: withdraw `BadSignatureLength`; forge `BadPqcSignature`; replay `Overfill`; tamper price and recipient `BadPqcSignature` (1:57). Then cancel, epoch bump, replay on deployment #2, stolen solver key below the curve, pull from the ERC-20, credit an unregistered address, all REFUSED; banner "16/16 attacks refused · 0 tokens moved" (2:12). Terminal: tail of `pnpm --filter ebb-scripts attack`, then open scenario 1a `0xd8cd8344…5ff1` in the explorer, reverted with `BadSignatureLength()` (2:20). The honest-fill card turns FILLED (2:26).

> Now the attacker. They have the maker's ECDSA key, and the maker's window is open.
>
> Withdraw the balance. Refused. Forge an order. Refused. Replay a filled one, change the price, redirect the money. Refused.
>
> Cancel the orders. Wipe the epoch. Replay on a second deployment. Use a stolen solver key to fill below the curve. All refused.
>
> Sixteen attacks, all refused, and not one token moved.
>
> This ran on testnet. Each refusal is a reverted transaction. A window opened with the stolen key doesn't even get that far.
>
> And the honest fill still goes through.

### 2:30 to 2:50, tests and audit

Picture: `forge test --summary` with the total, 239 passed, 0 failed (2:30). `EBB_FFI=true FOUNDRY_PROFILE=ffi forge test --mc "RealSignatures\|CrossLang\|QDay"` passing (2:37). `docs/AUDIT.md`, the QCAI PDFs and `internal-review-1.md` (2:43).

> Two hundred and thirty-nine Foundry tests, including the attacker suite and invariants.
>
> They run on real ML-DSA signatures too, pinned byte for byte to the TypeScript SDK.
>
> An independent review did catch a real bug: credits to accounts with no post-quantum key. Before the fix, the drill stopped fourteen of sixteen.

### 2:50 to 3:00, close

Picture: the featured image with the wordmark, tagline and `github.com/LeonardoRyuta/ebb-pq-intents`. Hold, then fade; music out.

> That's Ebb. The code, the tests and every transaction are in the repo.

The voice-over is about 391 words, roughly 2:36 at 150 words a minute, which leaves room to pause. If you run long, cut the 0:17 ecrecover line first, then the explorer click at 2:20.

## Shot list

| # | Shot | Source | Prepare |
|---|---|---|---|
| 1 | The key typing out, the wallet draining | Title cards in any editor, or slides | none |
| 2 | Architecture diagram with three highlights | README Mermaid render on GitHub, or a recreation in slides | Screenshot at 1920 wide |
| 3 | Trade screen, order form, tide chart | `apps/web` in relay mode (`VITE_EBB_MOCK=0`) | QoreX connected on `qorechain-diana`. The maker has qETH deposited (Vault shows a balance). Form pre-filled |
| 4 | "What QoreX will show you" panel | Same | none |
| 5 | The QoreX approval popup | The QoreX extension | QoreX 0.4.0+ with `signArbitrary`. TODO(qorex-probe): confirm the popup shows the full DATA |
| 6 | Order book with a live order, solver log streaming | Order book screen | Relay and solver1 running with `EBB_SOLVER_TOKEN` set. Solver window already open (check the window pill). AMM seeded so a fill lands within about 20 to 40 s |
| 7 | Explorer page of the fill | `https://dashboard.qorechain.io/explorer/tx/0x<hash>` | Header on Testnet, tab opened beforehand |
| 8 | Attack console run and/or the `attack` script output | Attack console; terminal | The real results are in `deployments/attack-latest.json` (16 scenarios, every hash linked in the README). If the console is in mock mode, caption it "simulation" and cut to the real terminal run and explorer pages |
| 9 | Explorer page of a refused attack tx | Dashboard explorer | Any hash from the README drill table |
| 10 | `forge test --summary` | Terminal, large font | Run once beforehand so the compile is cached |
| 11 | ffi real-signature run | Terminal | `npm ci` done in `contracts/ffi` |
| 12 | AUDIT.md and the PDFs | Browser on GitHub | Both QCAI PDFs committed |
| 13 | End card | `docs/assets/featured.png` | none |

## Recording notes

Record at 1920×1080, 30 fps. Either size the browser window to exactly 1920×1080 or record that region in OBS (Display Capture plus a crop, or Window Capture). The web app's layout was tuned at 1280×720 (`apps/web/docs/screenshots/*-1280.png`), so at 1080p use 125 to 150% browser zoom to keep text readable on a phone. For the terminal, use a dark theme, font size 20 or more, a short `$` prompt, and turn notifications off (Windows Focus Assist).

Pre-stage each UI state in its own tab so a failure costs one retake, not the whole run: the Vault with a deposited balance, Trade with the form filled, the order book with a decaying order, the Attack console before Run, and the explorer tabs.

Make the fill time predictable: a short decay (1 to 2 minutes) and an AMM price inside the decay range, so the solver fills within the clip. Record the decay in real time and cut, or speed it up 2 to 4 times with a visible "×4" badge. Don't hide a speed-up. Likewise, caption any mock-mode shot "simulation (mock mode)"; testnet shots should show the `qorechain-diana · 9800` pill, not `mock`.

Record the voice-over separately, in a quiet room with the mic about 15 cm away, and keep music about 20 dB under the voice. Check the length before export: YouTube shows 3:00 for 2:59.5, so aim for 2:57 or less.

Never show secrets on screen: no `~/.config/ebb/*.env`, recovery codes or seed phrases. The Attack console's secret field is masked.
