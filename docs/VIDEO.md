# Demo video: script and shot list (≤ 3:00)

The target is **2:55**. The hard limit is 3:00. Upload it to YouTube (unlisted is fine) and paste the URL into the form.

The voice-over runs about 150 words per minute. Lines marked **[VO]** are spoken. Lines marked **[ON SCREEN]** are captions or overlays. Every number shown must come from the README, tests or `deployments/9800.json`. Don't improvise figures.

## Script

### 0:00–0:25 · The problem

| Time | Picture | Audio |
|---|---|---|
| 0:00 | Black. A secp256k1 key types out in mono, then turns red. Caption: **"Q-Day: this key is no longer secret."** | [VO] "Imagine it's Q-Day. A quantum computer has just recovered your wallet's ECDSA key." |
| 0:07 | Split screen. Left: a wallet balance draining to 0. Right: a generic intent JSON with an `ecdsaSig` field | [VO] "Anything in that wallet is gone. And intents exchanges make it worse: an intent is *just a signature*. Whoever can sign, can trade your funds." |
| 0:17 | Caption: **"On QoreChain, ecrecover from a PQC-registered account → address(0) without a live window"** (R8) | [VO] "On QoreChain, classic signed orders don't even work for post-quantum accounts unless every maker keeps a window open." |

### 0:25–0:55 · The design

| Time | Picture | Audio |
|---|---|---|
| 0:25 | The Ebb wordmark over the lattice background, then the README architecture diagram | [VO] "Ebb is a post-quantum Dutch-auction intents exchange." |
| 0:30 | Diagram highlight 1: funds move into `EbbSettlement` | [VO] "One: your trading funds live in the settlement contract, not your wallet. So a stolen ECDSA key can't just call transfer." |
| 0:38 | Highlight 2: the order is signed with ML-DSA-87; `pqcKeyStatus` and `pqcVerify` light up | [VO] "Two: every order, cancel and withdrawal is signed with ML-DSA-87 and checked on chain by the pqcVerify precompile, against the key pqcKeyStatus reports right now." |
| 0:47 | Highlight 3: solver → scoped window → settlement | [VO] "Three: solvers pay the gas from windows scoped to the settlement, so makers never open a window to trade." |

### 0:55–1:50 · The live demo

| Time | Picture | Audio |
|---|---|---|
| 0:55 | Web app, **Trade** screen. Sell 1.5 qETH, start and floor price, decay 2m. The tide chart appears | [VO] "Here's a maker selling qETH. The price starts generous and ebbs toward their floor." |
| 1:05 | Scroll to **"What QoreX will show you"**: the `qorechain-msg-v1|qorechain-diana|Ebb order v1…` bytes | [VO] "This is the exact message QoreX signs. Chain, settlement and order hash, readable." |
| 1:12 | Click **Sign with QoreX (ML-DSA-87)**. The QoreX popup shows the message. Approve | [VO] "One ML-DSA signature. No transaction, no gas, no window." |
| 1:20 | **Order book**: the order appears, its price ticking down; the solver log streams quotes | [VO] "The relay verified it against my on-chain key. Now the price is ebbing, and the solver is watching the AMM." |
| 1:35 | Solver log: `FILLED tx 0x…`. The fills feed updates. The lattice ripples blue | [VO] "The moment it's profitable, a solver fills, paying the gas from its own scoped window." |
| 1:42 | Browser: `dashboard.qorechain.io/explorer/tx/0x…` (Testnet), showing "Authorised by a PQC window" → "Window opened by" | [VO] "On the explorer: the fill, authorised by the solver's post-quantum window." |

### 1:50–2:30 · The attack montage

| Time | Picture | Audio |
|---|---|---|
| 1:50 | **Attack console**. Stolen-key card: `secp256k1 · window open · any calldata`. Click **Run** | [VO] "Now the Q-Day attacker. They hold the maker's ECDSA key and an open window." |
| 1:57 | Cards flip one by one to **REFUSED**: withdraw → `BadSignatureLength`; forge → `BadPqcSignature`; replay filled → `Overfill`; tamper price / recipient → `BadPqcSignature` | [VO] "Withdraw: refused. Forge an order: refused. Replay a filled one, change the price, redirect the proceeds: refused." |
| 2:12 | Cancel, bump epoch, replay on deployment #2, stolen solver key below the curve, pulling tokens straight from the ERC-20, crediting an unregistered address → all **REFUSED**. Banner: **"16/16 attacks refused · 0 tokens moved"** | [VO] "Cancel their orders, wipe their epoch, replay on another deployment, a stolen solver key filling below the curve. Sixteen for sixteen refused. Zero tokens moved." |
| 2:22 | Terminal: the tail of `pnpm --filter ebb-scripts attack` (16/16 refused). Then click one hash, e.g. scenario 1a 0xd8cd8344…5ff1: the explorer shows the reverted tx `BadSignatureLength()` | [VO] "And these are real transactions on testnet. Even opening a window with the stolen key is refused by the chain itself." |
| 2:26 | The honest-fill card turns **FILLED** | [VO] "The honest fill still settles." |

### 2:30–2:50 · Tests and audit

| Time | Picture | Audio |
|---|---|---|
| 2:30 | Terminal: `forge test --summary` → the table, total **239 passed, 0 failed** (re-check the final count before recording) | [VO] "Two hundred and thirty-nine Foundry tests, including a Q-Day attacker suite and invariants." |
| 2:37 | Terminal: `EBB_FFI=true FOUNDRY_PROFILE=ffi forge test --mc "RealSignatures\|CrossLang\|QDay"` passing | [VO] "And they run against real ML-DSA-87 signatures, not mocks, pinned byte for byte to the TypeScript SDK." |
| 2:43 | `docs/AUDIT.md` findings table; the stage-1 and stage-2 QCAI PDFs; `internal-review-1.md` | [VO] "Two-stage QoreChain AI audit, plus an independent security review. Every finding fixed or explained." |

### 2:50–3:00 · The close

| Time | Picture | Audio |
|---|---|---|
| 2:50 | Featured image: wordmark, tagline, repo URL `github.com/LeonardoRyuta/ebb-pq-intents` | [VO] "Ebb. Post-quantum intents, where the price ebbs and your key can't be stolen into a trade." |
| 2:57 | Hold, then fade | (music out) |

Word count is about 380 spoken words, roughly 2:35 of VO, which leaves room for pauses. If you run over, cut the 0:17 caption line and the 2:22 explorer click first.

## Shot list

| # | Shot | Source | Pre-stage |
|---|---|---|---|
| 1 | The key typing out, the wallet draining | Simple title cards (any editor) or slides | — |
| 2 | Architecture diagram with three highlights | README Mermaid render (GitHub), or a recreation in slides | Screenshot at 1920 wide |
| 3 | Trade screen, order form, tide chart | `apps/web` in relay mode (`VITE_EBB_MOCK=0`) | QoreX connected on `qorechain-diana`. The maker has qETH **deposited** (Vault shows a balance). Form pre-filled |
| 4 | "What QoreX will show you" panel | Same | — |
| 5 | The QoreX approval popup | The QoreX extension | QoreX ≥ 0.4.0 with `signArbitrary`. TODO(qorex-probe): confirm the popup shows the full DATA |
| 6 | Order book with a live order, solver log streaming | Order book screen | Relay and solver1 running with `EBB_SOLVER_TOKEN` set. Solver window already open (check the window pill). AMM seeded so a fill happens within about 20–40 s |
| 7 | Explorer page of the fill | `https://dashboard.qorechain.io/explorer/tx/0x<hash>` | Header switched to **Testnet**. Open in a tab beforehand |
| 8 | Attack console run, and/or the `attack` script output | Attack console screen; terminal | The real results are in `deployments/attack-latest.json` (16 scenarios, every hash linked in the README). If the console runs in mock mode, caption it "simulation" and cut to the real terminal run and explorer pages |
| 9 | Explorer page of a refused attack tx | Dashboard explorer | Any hash from the README drill table |
| 10 | `forge test --summary` | Terminal, large font | Run once beforehand so the compile is cached |
| 11 | ffi real-signature run | Terminal | `contracts/ffi` `npm ci` done |
| 12 | AUDIT.md and the PDFs | Browser on GitHub | Both QCAI PDFs committed |
| 13 | End card | `docs/assets/featured.png` | — |

## Recording tips

- **Resolution:** 1920×1080 at 30 fps. Set the browser window to exactly 1920×1080, or record a 1920×1080 region in **OBS** (Display Capture plus a crop, or Window Capture). The web app's layout was tuned at 1280×720 (`apps/web/docs/screenshots/*-1280.png`). At 1080p, use browser zoom 125–150% so the text reads on a phone.
- **Terminal:** a dark theme, font size 20 or more, and the prompt shortened (`$`). Close notifications (Windows Focus Assist on).
- **Pre-stage the UI states** in separate browser tabs, so a failure costs one re-take, not the whole flow:
  1. Vault with a deposited balance.
  2. Trade with the form filled.
  3. The order book with a decaying order.
  4. The Attack console before Run.
  5. The explorer tabs.
- **Make the fill time predictable.** Use a short decay (1–2 minutes) and seed the AMM price inside the decay range, so the solver fills within the clip. Record the decay in real time and cut, or speed it up 2–4× with a visible "×4" badge. Don't hide a speed-up.
- **Honesty:** if any shot comes from mock mode, caption it "simulation (mock mode)". Testnet shots should show the `qorechain-diana · 9800` pill, not `mock`.
- **Audio:** record the VO separately (in a quiet room, with the mic about 15 cm away), then lay it over. Keep music under the voice at about −20 dB.
- **Check the length** in the editor before export. YouTube shows 3:00 for 2:59.5, so aim for ≤ 2:57.
- **Never show secrets:** no `~/.config/ebb/*.env`, no recovery codes, no seed phrases on screen. The Attack console's secret field is masked.
