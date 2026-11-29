# Ebb

Ebb is a Dutch-auction intents exchange on QoreChain. In an intents system the maker never sends the trade; a solver does, carrying a signature the maker made earlier. That signature is the maker's authority over their funds, and it is what a quantum attacker who recovers an ECDSA key gets to forge. So in Ebb it is ML-DSA-87, checked on chain by the `pqcVerify` precompile. The funds sit in the settlement contract, not in the maker's wallet, because otherwise the attacker would skip the order book and call `token.transfer` with the stolen key.

![Ebb](docs/assets/featured.png)

Built for Build Before Q-Day: The QoreChain Developer Fest, Post-Quantum dApp track (`quantum_safe_dapp`). Runs on QoreChain testnet `qorechain-diana`, EVM chain id 9800. [MIT](LICENSE).

Docs: [Architecture](docs/ARCHITECTURE.md) · [Threat model](docs/THREAT_MODEL.md) · [Audit](docs/AUDIT.md) · [Testnet runs](docs/E2E.md) · [Spec](docs/SPEC.md) · [AI usage](AI_USAGE.md) · [Research](docs/RESEARCH.md)

## Evidence: the Q-Day drill on testnet

We gave an attacker the victim's secp256k1 key (plus solver2's, for 9a/9b), left the victim's unscoped EVM window open, and ran 16 attacks against the deployed contracts. All 16 were refused and 0 tokens moved. Every refusal after the first is a mined, reverted transaction. Source: [`deployments/attack-latest.json`](deployments/attack-latest.json).

"#" is the numbering in the web Attack console; "id" is the scenario id in the JSON and in [E2E.md](docs/E2E.md).

| # | id | Attack | Error | Tx |
|---|---|---|---|---|
| 1 | 0 | Open an EVM window with the stolen ECDSA key | code 20 `hybrid PQC signature required` / code 21 `hybrid PQC signature verification failed` | refused at admission, no tx, 0 fee |
| 2 | 1a | Withdraw the victim's internal balance with an ECDSA signature | `BadSignatureLength()` | [`0xd8cd8344…5ff1`](https://dashboard.qorechain.io/explorer/tx/0xd8cd83446ad7c3486743a5c1d18ff6e239ada57a402e1605dc466118294b5ff1) |
| 3 | 1b | Withdraw with a garbage ML-DSA-sized signature | `BadPqcSignature()` | [`0x0dcf3029…6746`](https://dashboard.qorechain.io/explorer/tx/0x0dcf30293519d567fa321dcf6273931924e00219f5f4f50c953d63c4b9e96746) |
| 4 | 1c | Withdraw with the attacker's own registered ML-DSA key | `BadPqcSignature()` | [`0x0a72308f…0cc8`](https://dashboard.qorechain.io/explorer/tx/0x0a72308f5a25bc434f915af102d284fe2008c9039900823e58fbaa182a540cc8) |
| 5 | 2 | Forge an order for the victim with the attacker's ML-DSA key | `BadPqcSignature()` | [`0xf4e6b43e…725d`](https://dashboard.qorechain.io/explorer/tx/0xf4e6b43eb4fca51352b659326e494ae1a62557ccbd943d577da2eec8730e725d) |
| 6 | 3 | Replay an order that already filled | `Overfill()` | [`0x035978ff…5202`](https://dashboard.qorechain.io/explorer/tx/0x035978ffa3fe982fb5669e595171fa551fb4b72003e8e56786e9f49218f35202) |
| 7 | 4 | Tamper with the price of a signed order | `BadPqcSignature()` | [`0x5ee840fd…ac8f`](https://dashboard.qorechain.io/explorer/tx/0x5ee840fd63970d12ac951c514055bb77cfc472bf963a7be095ed0501b92eac8f) |
| 8 | 5 | Redirect the proceeds of a signed order | `BadPqcSignature()` | [`0xc2a0216a…d0fe`](https://dashboard.qorechain.io/explorer/tx/0xc2a0216a5f3d7c85c4f574b663f9518b4dffcff5fb0b7e592844c159891ed0fe) |
| 9 | 6 | Cancel the victim's open orders | `BadPqcSignature()` | [`0xe35bb504…27b7`](https://dashboard.qorechain.io/explorer/tx/0xe35bb50493ad7977597129fadc0d015992a7fd2b35d5e04c34b7022e6a9e27b7) |
| 10 | 7 | Bump the victim's epoch (wipe the book) | `BadPqcSignature()` | [`0x1b3b6896…ad14`](https://dashboard.qorechain.io/explorer/tx/0x1b3b68969a19848c5af6ff5b44e40d45e5e281535d3a81efcd5022744eacad14) |
| 11 | 8 | Replay a victim-signed order on a second deployment | `BadPqcSignature()` | [`0x0d695799…1180`](https://dashboard.qorechain.io/explorer/tx/0x0d6957990f64ccccd510cffaf6988b5e3a64943addbc4b14150adbb74b5b1180) |
| 12 | 9a | Stolen solver key fills below the curve | `BadPqcSignature()` | [`0x80623dbd…3f56`](https://dashboard.qorechain.io/explorer/tx/0x80623dbdadeb5972ded50c115a36b1d02514fdef2df2524faee05f8a48a23f56) |
| 13 | 9b | Stolen solver key fills inside another solver's exclusivity window | `NotExclusiveFiller()` | [`0xed1e1c1b…5e5b`](https://dashboard.qorechain.io/explorer/tx/0xed1e1c1b5015ee70d14138205ef9bd5f706b32a87ddd9dd411689568521a5e5b) |
| 14 | 10 | Pull settlement-held tokens directly from the ERC-20 | `InsufficientAllowance()` | [`0xe59d43c8…1817`](https://dashboard.qorechain.io/explorer/tx/0xe59d43c8dd4547eff0ccff6c92be81320f98ad8525933e237bde85aa2b0c1817) |
| 15 | 11a | Credit an internal balance to an unregistered address (deposit) | `PqcKeyNotProven(<unregistered>)` | [`0x11ce7e2f…8b99`](https://dashboard.qorechain.io/explorer/tx/0x11ce7e2f59b61afbec7a1daf5e2bd630f7ea7cf6b15c21b7dd80109525768b99) |
| 16 | 11b | Fill an order whose recipient is an unregistered address | `PqcKeyNotProven(<unregistered>)` | [`0xc0a82d38…fcf9`](https://dashboard.qorechain.io/explorer/tx/0xc0a82d38b7d546d05af1c5bb565414add104f4e5529da3d0729f13b641d0fcf9) |

Afterwards solver1's honest fill of the victim's exclusive order went through ([`0x9d0073fb…e9ee`](https://dashboard.qorechain.io/explorer/tx/0x9d0073fbd8d6a84dc54140d0f2a75d6ec4c54e79d881e3d1297e41c5a538e9ee), 323,917 gas), and the victim's balances, withdraw nonce, epoch and cancel flags were unchanged on both deployments (`victimStateUnchanged: true`). Reverted txs show `gasUsed` as 50% of the gas limit, the minimum QoreChain bills (`min_gas_multiplier = 0.5`).

On our first deployment the same drill scored 14/16: 11a succeeded as a real tx ([`0x62b60924…b60e`](https://dashboard.qorechain.io/explorer/tx/0x62b60924e955ff3d88d022b11088056878758df77acf3b53f4cfd1a8c182b60e)) and 11b as an `eth_call` we didn't broadcast. That is finding M-1 from our internal review; see [AUDIT.md](docs/AUDIT.md#m-1-before-and-after-on-testnet).

The honest path ran on the same contracts. maker1 deposited 5 qETH and signed four orders; solver1 filled Dutch order A about 50 s into its decay, then partial order B twice, the second time from the verify-once cache with an empty signature; the relay submitted maker1's signed cancel, withdraw and epoch bump, after which solver1's fills of the cancelled and stale-epoch orders reverted. Every tx is linked in [E2E.md](docs/E2E.md#the-end-to-end-flow-e2e).

239 Foundry tests pass in two modes: fixtures, and real ML-DSA-87 signing and verification through `vm.ffi` (merge `5c54789`). They include a Q-Day attacker suite and invariants, and cross-language vectors pin the TypeScript SDK to the bytes Solidity builds. An independent internal review found no Critical or High issues; its findings and the QCAI audit are in [AUDIT.md](docs/AUDIT.md).

| | |
|---|---|
| ![Trade](apps/web/docs/screenshots/trade-1280.png) | ![Attack console](apps/web/docs/screenshots/attack-1280.png) |
| *Trade: the decay curve and the exact bytes QoreX will sign* | *Attack console replaying the drill (mock-mode screenshot)* |

## Run it

Requirements: [Foundry](https://getfoundry.sh), Node 22.13+ (the relay uses `node:sqlite`), pnpm 10, npm (for `contracts/ffi` only) and [gitleaks](https://github.com/gitleaks/gitleaks) (the pre-commit hook needs it). The live web demo also needs [QoreX](https://chromewebstore.google.com/detail/qorex/cflpnggbnnifibblifgbeobogdpfjpcg) 0.4.0+ in Chrome or Edge, set to testnet (diana).

```bash
git clone https://github.com/LeonardoRyuta/ebb-pq-intents && cd ebb-pq-intents
git submodule update --init --recursive
git config core.hooksPath .githooks       # gitleaks pre-commit hook (needs gitleaks on PATH)
```

Contract tests:

```bash
cd contracts
forge test                                    # fixture mode: real ML-DSA-87 public keys; FixturePqcVerify accepts only the exact (pk, msg, sig) triples a test signed
(cd ffi && npm ci)                            # once
EBB_FFI=true FOUNDRY_PROFILE=ffi forge test   # ffi mode: every signature verified for real by @noble/post-quantum
forge test --mc GasTest -vv                   # execution-gas measurements
```

`RealSignatures.t.sol` and `CrossLang.t.sol` carry committed real ML-DSA-87 signatures; elsewhere fixture mode uses 4,627-byte stand-ins registered for one exact triple. Fuzz, invariant and gas suites always run in fixture mode. See [contracts/README.md](contracts/README.md#running-the-tests).

TypeScript workspace (SDK, CLI, relay, solver, web):

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

### The local demo

Nothing needs deploying: [`deployments/9800.json`](deployments/9800.json) points at the live testnet contracts. For the UI alone, with no chain or wallet:

```bash
VITE_EBB_MOCK=1 pnpm --filter web dev      # http://localhost:5173
```

Orders decay with the SPEC maths, a simulated solver fills them, and the Attack console replays the 16 drill scenarios. With `VITE_EBB_MOCK` unset, the app tries the relay's `GET /config` (1.8 s timeout) and falls back to the mock if no settlement address comes back; `VITE_EBB_MOCK=0` forces the relay. Mock data always carries a "mock data" pill in the header.

Against testnet, keys live only in `~/.config/ebb/<name>.env` (mode 600):

```bash
pnpm --filter @ebb/cli ebb account new relay      # likewise solver1, solver2 (optional), maker (CLI trading only; in the browser the maker is your QoreX account)
pnpm --filter @ebb/cli ebb account show solver1    # prints the 0x / qor1 addresses
```

Fund them from the [faucet](https://dashboard.qorechain.io/faucet) (sign-in required, `qor1…` addresses only, 100 testnet QOR per claim, once per 24 h per account and address). We used 6 QOR per solver and 4 QOR each for the relay and a maker, so one claim covers everything if you forward from the funded account. Then register each ML-DSA-87 key (`register` never re-registers), mint demo tokens for the solvers with `ebb mint <name> qUSD|qETH <amount>`, and start everything:

```bash
pnpm --filter @ebb/cli ebb register relay      # and solver1, solver2, maker
export EBB_SOLVER_TOKEN=$(openssl rand -hex 16)                     # >= 16 chars, same for relay and solvers; streams solver logs to the UI
pnpm --filter relay start                                           # :8787, verifies orders, indexes the settlement
pnpm --filter solver start --account solver1                        # opens its scoped window on first send
pnpm --filter solver start --account solver2 --min-profit-bps 60    # optional, less eager competitor
pnpm --filter web dev                                               # goes live once the relay answers; connect QoreX on qorechain-diana
```

An order from a maker who hasn't deposited is accepted but marked `funded: false`; solvers skip it and the book shows "Awaiting deposit".

Ports: the relay listens on `EBB_RELAY_PORT` (default `8787`, host `EBB_RELAY_HOST`, default `127.0.0.1`), the web server on `5173` unless you pass `-- --port`. The web dev proxy sends `/relay` to `http://localhost:8787`; change that with `EBB_RELAY_PROXY`, or point the app at the relay directly with `VITE_RELAY_URL` (`apps/web/.env.example`) and allow the origin with `EBB_CORS_ORIGINS` (default `http://localhost:5173,http://127.0.0.1:5173`):

```bash
EBB_RELAY_PORT=9000 EBB_CORS_ORIGINS=http://localhost:5180 pnpm --filter relay start
VITE_RELAY_URL=http://localhost:9000 pnpm --filter web dev -- --port 5180
```

### Redeploying from scratch

Only needed if you want your own copy; our results are committed in `deployments/`. `pnpm --filter ebb-scripts accounts`, then `deploy`, `e2e` and `attack` reproduce everything, and [E2E.md](docs/E2E.md#reproduce) walks through it. Budget about 70 QOR for the deployer on the first run and about 2 QOR in fees per full cycle. Don't run `pnpm setup`; that is pnpm's own command.

## How it works

```mermaid
flowchart LR
  M["Maker · QoreX wallet"] -- "1 · deposit / approve<br/>(ECDSA EVM tx, QoreX per-tx window)" --> S[("EbbSettlement")]
  M -- "2 · signArbitrary → ML-DSA-87 order" --> R["Relay<br/>order book · SSE · LCD proxy"]
  R -- "verifies ML-DSA off chain<br/>against pqcKeyStatus" --> R
  R -- "orders (SSE / REST)" --> V["Solver bot(s)"]
  R -- "book · fills · window log" --> UI["Web app"]
  V -- "3 · fill / fillBatch<br/>scoped window: settlement, AMM, qUSD, qETH" --> S
  R -- "signed cancel / epoch / withdraw<br/>scoped window: settlement only" --> S
  S -- "pqcKeyStatus(maker)" --> P2(("0x…0a02"))
  S -- "pqcVerify(pk, sig, msg)" --> P1(("0x…0a01"))
  V -. "reference price, rebalancing" .-> A["MiniAMM (demo)"]
```

The maker deposits once with ordinary ECDSA transactions through QoreX; after that, everything they do is a signature. Tokens leave `EbbSettlement` only two ways. A `fill`/`fillBatch` pays out the sell side against the maker's ML-DSA-87 order signature (or a cache entry made under the same current key), at a price taken from the signed curve. A `withdraw` needs an ML-DSA-87 signature binding token, amount, `to`, nonce and deadline. `cancel` and `bumpEpoch` can freeze orders but not move funds, and are ML-DSA-signed too. `msg.sender` is never an authority, so anyone can relay. With only the ECDSA key, an attacker can add to the internal balance and nothing else.

The key never travels in calldata. The contract reads `pqcKeyStatus(maker)` at call time and requires `registered && algorithmId == 1 && possessionProven && pubkey.length == 2592`, so a rotation on chain takes effect at the next fill.

QoreChain adds a second reason to avoid ECDSA intents. Since chain v3.2.8, `ecrecover` of a signature from a PQC-registered account succeeds only while the signer's own EVM window is live and admits the verifying contract, or when `tx.origin` is the signer; otherwise it returns `address(0)` without reverting ([R8 §8](docs/research/R8-spike.md)). A relayed EIP-712 intent would need every maker to keep a window open listing the settlement, which rules out gasless, set-and-forget orders. Accounts without a PQC key still recover normally, which is why Ebb requires a registered, possession-proven ML-DSA-87 key.

| Component | Path | Role |
|---|---|---|
| Settlement | [`contracts/src/EbbSettlement.sol`](contracts/src/EbbSettlement.sol) | Internal balances; ML-DSA-authorised fill, cancel, epoch, withdraw. No owner, admin, upgradability or ETH |
| PQC wrappers | [`contracts/src/lib/PqcLib.sol`](contracts/src/lib/PqcLib.sol) | Gas-capped `staticcall`s to `0x…0a01` / `0x…0a02` that fail closed |
| Message builder | [`contracts/src/lib/EbbMessages.sol`](contracts/src/lib/EbbMessages.sol) | The exact bytes the maker signs |
| SDK | [`packages/ebb-sdk`](packages/ebb-sdk/README.md) | Types, hashing, decay, message builders, QoreX and local signers, window manager |
| CLI | `apps/cli` | `ebb account / window / mint / deposit / order / cancel / epoch / withdraw / status / hash` |
| Relay | [`apps/relay`](apps/relay/README.md) | Fastify + SQLite order book that verifies ML-DSA before accepting; indexer, SSE, `/relay/*`, LCD proxy |
| Solver | [`apps/solver`](apps/solver/README.md) | Fills profitable orders, batches, uses the verify-once cache, renews its scoped window |
| Web | [`apps/web`](apps/web/README.md) | Trade, order book, vault, Attack console, how-it-works |

Sequence diagrams for every flow are in [ARCHITECTURE.md](docs/ARCHITECTURE.md).

### The auction

The amount owed for the full order starts at `startBuyAmount`, falls linearly to the maker's floor `endBuyAmount` by `endTime`, and holds there until `deadline`:

```
 buy amount owed (for the full sellAmount)
   │
 startBuy ┤■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
            ●───────╮
                     ╲   ← decays linearly; solvers fill when
                      ╲    AMM price − owed − gas > their margin
                       ╲
                        ╲
   endBuy ┤··············●━━━━━━━━━━━━━━━━━━━━━━━━━━●   (floor, held until deadline)
   │      │              │                          │
   └──────┴──────────────┴──────────────────────────┴──▶ block.timestamp
      startTime        endTime                   deadline   (fills revert after this)
```

```
t <= startTime  → startBuyAmount
t >= endTime    → endBuyAmount
otherwise       → startBuyAmount − floor((startBuyAmount − endBuyAmount) · (t − startTime) / (endTime − startTime))
buyOwed(sellFill) = ceil(sellFill · decayed(t) / sellAmount)        // every rounding favours the maker
```

Solvers compete on timing: the first whose margin clears takes the order, so the maker gets close to the market price without naming a limit. `exclusiveFiller` / `exclusivityEnd` give one filler a head start, and `partiallyFillable` orders fill in pieces. Only the first fill under a key pays for `pqcVerify` (~91k gas) and the 4.6 KB signature; later fills hit a cache entry bound to `keccak256(pubkey)`.

### What the maker signs

Following qoresign `message-signing-v1`, ML-DSA-87 (FIPS 204, pure, empty context) signs:

```
SIGNED = "qorechain-msg-v1|" || COSMOS_CHAIN_ID || "|" || DATA          (COSMOS_CHAIN_ID = "qorechain-diana")

ORDER     Ebb order v1\nchain:<block.chainid>\nsettlement:<address(this)>\norder:<orderHash>
CANCEL    Ebb cancel v1\nchain:…\nsettlement:…\nmaker:<maker>\norders:<keccak256(abi.encodePacked(orderHashes))>
EPOCH     Ebb epoch v1\nchain:…\nsettlement:…\nmaker:<maker>\nepoch:<newEpoch>
WITHDRAW  Ebb withdraw v1\nchain:…\nsettlement:…\nmaker:…\ntoken:…\namount:…\nto:…\nnonce:…\ndeadline:…
```

`orderHash = keccak256(abi.encode(ORDER_TYPEHASH, …all 15 fields))` commits the curve, times, recipient, exclusivity, epoch, partial-fill flag and salt ([SPEC §1](docs/SPEC.md)). The text is ASCII (lowercase `0x` hex, decimal integers, no trailing newline), so the maker can read it in the QoreX prompt. The contract rebuilds it from `block.chainid` and `address(this)`, which stops replay on another chain or deployment, and each action has its own title line. The `orderMessage`, `cancelMessage`, `epochMessage` and `withdrawMessage` views return the exact bytes, and `contracts/test/fixtures/sdk-vectors.json` pins the TypeScript builder to them. R8 confirmed that the live `pqcVerify` accepts these bytes signed by qoresign, `@qorechain/sdk` and `@noble/post-quantum`.

### QoreChain features used

`pqcVerify` (`0x…0a01`, selector `0xf52bde0a`) checks every signature (`PqcLib.verify`). The call is capped at `75,000 + 8 × input length` gas, because a malformed call burns everything it is forwarded (R8 saw ~4.9M). `pqcKeyStatus` (`0x…0a02`, selector `0x850dfe51`) supplies the key (`PqcLib.provenKey`); reading it there instead of from calldata saves ~2.6 KB of EIP-7623-priced calldata. We decode the chain's real 4-output ABI, because `@qorechain/evm@0.14` lists only 3 outputs and drops `possessionProven`. Both wrappers fail closed: an inactive precompile (mainnet returns `0x` today), a reverting or codeless one, or malformed returndata reverts `PqcUnavailable`, and an out-of-gas never becomes a silent `false` (`contracts/test/Pqc.t.sol`).

Scoped EVM windows (`MsgOpenEVMWindow.allowed_targets`) are a security boundary here. Each bot's window lists only the contracts it calls and is opened by a native tx signed hybrid (secp256k1 + ML-DSA-87) via `EthNativeSigner({ signMode: "hybrid" })`. Testnet refused an ECDSA-only open in CheckTx (code 20) and an open signed with the attacker's own ML-DSA key (code 21), so a stolen ECDSA key can't open one ([R8 §4](docs/research/R8-spike.md)).

| Account | EVM txs for | `allowed_targets` | Default size |
|---|---|---|---|
| Maker | Adding funds only: mint (demo), approve, deposit | QoreX's per-tx flow in the web app; `[settlement, qETH]` in the E2E script | QoreX-managed / small |
| Solver | `fill` / `fillBatch`, AMM rebalancing, token approvals | `[settlement, MiniAMM, qUSD, qETH]` | 3,600 blocks (~87 min), 200 txs, `max_value` 45 QOR |
| Relay | Relayed `cancel` / `bumpEpoch` / `withdraw` | `[settlement]` | 3,600 blocks, 100 txs, `max_value` 22.5 QOR |
| Deployer | Contract creation | none (a scoped window refuses creation) | small, short-lived |

A stolen solver key with a live window can fill only at signed prices, and the settlement accepts nothing from the relay without a maker's signature. The solver and relay renew their windows before they run dry, pausing the send queue so nonces stay in order; the protocol and error classification are in the [solver README](apps/solver/README.md#window-strategy).

QoreX `signArbitrary` signs in the wallet (`window.qorex.native.signArbitrary("qorechain-diana", qor1, DATA)`), so no secret touches the page, and `QorexPqcSigner` (`packages/ebb-sdk/src/signer.ts`) extracts the ML-DSA-87 half. Its result parser follows the documented message-signing-v1 shape, but we have not captured a live QoreX signature yet: `TODO(qorex-probe)`. `@qorechain/qorex-rainbowkit` connects the wallet (`apps/web/src/wallet`), and QoreX opens a per-tx window for mint, approve and deposit. The relay proxies an allow-listed subset of the LCD under `/lcd/*`, because the LCD sends no CORS headers.

## Testnet record

Deployed on 2026-11-28 from commit `4997f8c` (the IR-1-fixed contracts) with `forge script script/Deploy.s.sol --broadcast --slow`. Source of truth: [`deployments/9800.json`](deployments/9800.json), actors in [`deployments/accounts.json`](deployments/accounts.json). The pre-IR-1 deployment is kept under `previous` in `9800.json`.

| Contract | `0x` address | `qor1` address | Deploy tx |
|---|---|---|---|
| `EbbSettlement` | `0x0c2de79f882bab11b9cf83f7a31f027a29e65955` | `qor1psk708ug9w43rww0s0m6x8cz0g57vk246f2qwk` | [`0x04394f7f…9e03`](https://dashboard.qorechain.io/explorer/tx/0x04394f7f66c3f1e4f91dfaef1395c849a5e94b4ecafc73886d5157039bd19e03) |
| `EbbSettlement` #2 (replay target for the drill) | `0xf0e8e9d4f52252aff9445b02cdbfacdb44003c0d` | `qor17r5wn484yff2l72ytvpvm0avmdzqq0qd0mm3zq` | [`0x579edaa9…70a4`](https://dashboard.qorechain.io/explorer/tx/0x579edaa935e9b20034b7b104f9d33e3efc63d8976eab38abcd7431769b4770a4) |
| qUSD (`EbbTestToken`, 6 dec, demo) | `0x9a058b88bffd24ff81be116e41c741933640068d` | `qor1ngzchz9ll5j0lqd7z9hyr36pjvmyqp5d88uere` | [`0xc0f57353…053a`](https://dashboard.qorechain.io/explorer/tx/0xc0f57353a45b42c3a3932af89ec87a34f57ee4835832edf4a036b7d10a80053a) |
| qETH (`EbbTestToken`, 18 dec, demo) | `0xb7fc39a786ca361a67888db30f81c043be4f03df` | `qor1kl7rnfuxegmp5eug3keslqwqgwly7q7lymj5qa` | [`0x0b46793e…303c`](https://dashboard.qorechain.io/explorer/tx/0x0b46793e5c3a19eaeee56b91f9bebb972720c3f1e727ac20dbb1f43ef1e8303c) |
| `MiniAMM` (demo, seeded 3,200,000 qUSD / 1,000 qETH) | `0xfece1d7bfa820d20216250a5fa8ffb400f70f2bb` | `qor1lm8p67l6sgxjqgtz2zjl4rlmgq8hpu4m94rjgl` | [`0x0210aa25…630a`](https://dashboard.qorechain.io/explorer/tx/0x0210aa2547f91d1e1262fe804074229522264e05b7e0d14108cc3be759b5630a) |

The deployer window was opened by [`C24BA30B5D…7788`](https://dashboard.qorechain.io/explorer/tx/C24BA30B5D30CCC6EE193AFD152665B6261F127D140B144E0446ED37820D7788) (native, hybrid-signed, unscoped because scoped windows refuse contract creation) and closed by [`8F49BD802C…AECF`](https://dashboard.qorechain.io/explorer/tx/8F49BD802C91CC655E9996483D68753CCE8C64B00EA8D62593B80E7CBB49AECF).

The actor accounts (makers, victim, solvers, relay, attacker), with their PQC key registration txs, are listed in [E2E.md](docs/E2E.md#accounts), and every step of the end-to-end run is linked in [E2E.md](docs/E2E.md#the-end-to-end-flow-e2e).

In the explorer, EVM txs are at `https://dashboard.qorechain.io/explorer/tx/0x<hash>` and native txs at `…/explorer/tx/<HASH>`, with the header switched to Testnet. An EVM tx page shows "Authorised by a PQC window" and links to the ML-DSA-signed window tx. Addresses are at `https://explore.qore.network/address/<qor1|0x>` (Testnet toggle); the `qor1` form is the same 20 bytes as the `0x` form.

To check the deployed bytecode, build with the settings in `contracts/foundry.toml` (solc 0.8.28, `evm_version = prague`, optimizer 200 runs) and compare:

```bash
cd contracts && forge build
cast code 0x0c2de79f882bab11b9cf83f7a31f027a29e65955 --rpc-url https://evm-testnet.qore.host   # compare with out/EbbSettlement.sol/EbbSettlement.json deployedBytecode (immutables differ)
```

### Gas

From testnet receipts on the IR-1 deployment (`deployments/e2e-latest.json`):

| Tx | gasUsed |
|---|---|
| `fill`, first fill of an order: `pqcKeyStatus` + `pqcVerify` + cache write, first-touch balances | 357,478 |
| `fill`, first fill of an order, warm balance slots | 322,890 |
| `fill`, cache hit (`sig = 0x`, partial order) | 103,656 (71% less than the cold fill) |
| `withdraw` (ML-DSA, relayed) | 272,361 |
| `cancel`, one order (ML-DSA, relayed) | 241,074 |
| `bumpEpoch` (ML-DSA, relayed) | 233,482 |
| `deposit` / ERC-20 `approve` | 91,371 / 46,463 |
| `EbbSettlement` creation | 2,420,343 |
| `MsgOpenEVMWindow` (native, hybrid-signed) | ~186–189k gas, 19–25k uqor at the minimum gas price (R8) |

The R8 spike measured a real `pqcVerify` call at 91,425 gas, and a probe tx carrying both pk and sig in calldata (7,620 B) at 348,053 gas first time and 249,353 warm, which is why Ebb reads the pk on chain. More in [E2E.md](docs/E2E.md#measured-gas).

Foundry's execution-gas numbers (`contracts/test/Gas.t.sol`) are in the [contracts README](contracts/README.md#gas).

## Limitations

Funds still in the maker's wallet are not protected. Anyone holding the ECDSA key plus a window can move them, as on any EVM account. Keep trading funds deposited.

Every credited address needs a PQC key (IR-1 M-1, fixed in `45c4b5b`). On QoreChain the first PQC registration for an account wins, so `deposit(onBehalfOf)` and fills to a third-party `recipient` revert `PqcKeyNotProven` unless that account already holds a proven key. Proceeds can't go to a fresh cold wallet or a contract.

Rotating your PQC key suspends old orders and cached approvals; it does not cancel them, and rotating back revives them (IR-1 L-2, `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`). The durable cancel-all is `bumpEpoch`, so pair any rotation with one.

The relay can censor or delay, but not forge or alter. Anyone can run one, and makers can submit through the CLI. Solvers can wait for the worst price the maker signed; the floor is the bound.

qUSD, qETH and `MiniAMM` are worthless test contracts with an open, capped `mint`. Moving the AMM's spot price can cost a solver money, never a maker.

The PQC precompiles are inactive on mainnet, so every Ebb path, deposits included, fails closed there with `PqcUnavailable`.

Future work: delegating a scoped, expiring session key with one ML-DSA statement, so the UI can sign many orders without a prompt each (R4 option b); a best-effort `fillBatch` (IR-1 I-1); a TWAP or sanity band for the solver's price (I-9); binding the key hash into the epoch so rotation is also a durable cancel-all (an L-2 option we didn't take); more relays and CoW-style direct matching.

## Credits

All Ebb code was written for this hackathon (MIT); none was copied.

From QoreChain (Apache-2.0, QoreChain Association):
- the [`qorechain/build-before-qday`](https://github.com/qorechain/build-before-qday) workshop repo. We reimplemented its `pqcKeyStatus` / possession check / `pqcVerify` flow from `QDayVault`, its `vm.etch` precompile stand-ins and its `scripts/window.ts` open/status flow, adding fail-closed length checks, gas caps, real ML-DSA through ffi and `allowed_targets` scoping;
- `@qorechain/sdk` 0.14.0 (`openEvmWindowMsg`, `EthNativeSigner`, `fetchEvmWindow`, `unifiedAccountFromSeed`, `ensurePqcRegistered`), which brings in `@qorechain/evm` and `@qorechain/pqc` 0.2.3;
- `@qorechain/qorex-rainbowkit` 0.1.0 and `@qorechain/qorex-types`;
- the qoresign `message-signing-v1` spec for the signed-message domain.

Cryptography and chain tooling: [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) 0.7.1 (MIT) for ML-DSA-87, used directly by the SDK and the Foundry ffi helpers and also through `@qorechain/pqc`; `@noble/hashes`, `@scure/base` and `@scure/bip39` (MIT); [viem](https://viem.sh) (MIT); `@cosmjs/stargate` (Apache-2.0); [Foundry](https://getfoundry.sh) and [forge-std](https://github.com/foundry-rs/forge-std) (MIT / Apache-2.0).

Apps: [Fastify](https://fastify.dev) and `@fastify/cors`, [pino](https://getpino.io), [commander](https://github.com/tj/commander.js), [Vite](https://vite.dev), [React](https://react.dev), [wagmi](https://wagmi.sh), [RainbowKit](https://rainbowkit.com), [TanStack Query](https://tanstack.com/query), [Motion](https://motion.dev) and [Tailwind CSS](https://tailwindcss.com) (all MIT); [Lucide](https://lucide.dev) (ISC); Schibsted Grotesk and IBM Plex Mono (SIL OFL 1.1) via Fontsource. Dev tooling: TypeScript, Vitest, Biome, ESLint, tsx.

Ideas borrowed, not code: [UniswapX](https://github.com/Uniswap/UniswapX) for Dutch decay rounding toward the start value, a separate deadline and an exclusive-filler window; [CoW Protocol](https://cow.fi) for partial-fill rounding and pre-signing, which inspired verify-once; [1inch Fusion](https://1inch.io) for epoch-based mass cancel; [Permit2](https://github.com/Uniswap/permit2) for ordered withdrawal nonces; Uniswap v2 for the constant-product formula with a 0.3% fee in the demo AMM. Notes in [R6](docs/research/R6-prior-art.md). Of Plinth, the other intents project in this category, we read only the public README, never the code ([PLAN §1](docs/PLAN.md)).

Ebb was built with Claude Code, with a human making the decisions. [AI_USAGE.md](AI_USAGE.md) describes the workflow and what went wrong.
