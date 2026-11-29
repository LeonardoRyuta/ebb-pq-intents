# Ebb: post-quantum Dutch-auction intents on QoreChain

> Makers sign trade intents with **ML-DSA-87**. The price ebbs from generous down to the maker's floor, and solvers fill the moment it pays. A stolen ECDSA key can't move a single token out of the contract.

![Ebb](docs/assets/featured.png)

Built for **Build Before Q-Day: The QoreChain Developer Fest**, *Post-Quantum dApp* track (`quantum_safe_dapp`). Network: QoreChain testnet `qorechain-diana`, EVM chain id `9800`. License: [MIT](LICENSE).

**Docs:** [Architecture](docs/ARCHITECTURE.md) · [Threat model](docs/THREAT_MODEL.md) · [Audit (two-stage QCAI + internal review)](docs/AUDIT.md) · [Spec](docs/SPEC.md) · [AI usage](AI_USAGE.md) · [Research](docs/RESEARCH.md)

---

## The 30-second version

- **Problem.** In an intents exchange, the authority *is* the off-chain signature. If that signature is ECDSA, a quantum attacker who recovers the key can sign whatever they like. On QoreChain, ECDSA intents also don't work for PQC-registered makers (see below).
- **Ebb.** Makers deposit into `EbbSettlement` and sign Dutch-auction orders with ML-DSA-87. The contract checks every signature with the `pqcVerify` precompile, against the key that `pqcKeyStatus` reports *at call time*.
- **Every exit is post-quantum.** Tokens leave the contract only through a fill inside the signed price curve, or through an ML-DSA-signed withdrawal. Cancels and epoch bumps are ML-DSA-signed too. `msg.sender` is never an authority.
- **Makers never open a window to trade.** Solvers pay the gas from their own **contract-scoped EVM windows**. The relay submits signed cancels and withdrawals from its own window, which is scoped to the settlement contract alone.
- **Proof on testnet.** The live Q-Day drill: **16/16 attacks refused, 0 tokens moved**, each refusal a real tx ([table](#the-q-day-drill-on-testnet-deploymentsattack-latestjson-1616-refused-0-tokens-moved)). A full end-to-end run covers deposit → Dutch fill → cache-hit partial fill → relayed cancel, withdraw and epoch bump.
- **Proof in tests.** 239 Foundry tests, 0 failing, in both modes: the default fixture mode, and an ffi mode that signs and verifies **real ML-DSA-87** through `vm.ffi` (merge `5c54789`). They include a Q-Day attacker suite and invariants. Cross-language vectors pin the TypeScript SDK to the Solidity bytes. The project went through an independent internal security review and a two-stage QCAI audit ([AUDIT.md](docs/AUDIT.md)).

| | |
|---|---|
| ![Trade](apps/web/docs/screenshots/trade-1280.png) | ![Attack console](apps/web/docs/screenshots/attack-1280.png) |
| *Trade: the decay curve and the exact bytes QoreX will sign* | *Attack console: the Q-Day drill against the settlement (mock-mode screenshot)* |

---

## Why post-quantum intents

**The authority in an intents system is the off-chain signature.** The maker never sends the trade. A solver does, carrying a signature the maker made earlier. Whoever can produce that signature controls the maker's funds. With ECDSA or EIP-712 orders, the maker's secp256k1 key is the authority, and a cryptographically relevant quantum computer recovers it from any public key the chain has seen. Window rules and transaction gating don't help here, because the attacker never needs to send a transaction *as* the maker. They sign an order and hand it to any solver.

**On QoreChain, ECDSA intents also break for honest users.** Since chain v3.2.8, `ecrecover` of a signature from a **PQC-registered** account succeeds only while that signer's own EVM window is live and admits the verifying contract, or when `tx.origin` is the signer. We tested this on testnet ([R8 §8](docs/research/R8-spike.md)). With no window, or a window scoped elsewhere, `ecrecover` returns **`address(0)`**. It doesn't revert. So an EIP-712 intent from a PQC-registered maker, relayed by a solver, works only if **every maker keeps a window open** that lists the settlement contract. That rules out gasless, set-and-forget orders. Accounts without a PQC key still recover normally, which is why Ebb *requires* a registered, possession-proven ML-DSA-87 key.

**Ebb's answer:** the order is signed with ML-DSA-87 and checked on chain by `pqcVerify`. No `ecrecover` sits on any path. Solvers send the transaction and pay its gas through their own windows, so **a maker needs no window to trade**. Signing an order is free and offline. Cancels and withdrawals are signatures too, and anyone may relay them.

## The key design insight

**Funds live in the settlement contract, not in the maker's wallet.**

If an intents exchange settles from the maker's EOA (for example via `transferFrom` on an allowance), a post-quantum order signature doesn't help. An attacker with the stolen ECDSA key, plus an open window, just calls `token.transfer` and walks away. QoreChain's Q-Day Drill (18 Nov) tested exactly that ([R1 §5](docs/research/R1-hackathon.md)).

In Ebb, the maker's tradable balance is an **internal balance inside `EbbSettlement`**. Every way out is post-quantum:

| Way out | Authority | Enforced in |
|---|---|---|
| `fill` / `fillBatch` (the sell side) | Maker's ML-DSA-87 order signature, or a verify-once cache entry made under the *same current* key. The price comes from the signed curve | `EbbSettlement._approve`, `_checkFillable`, `OrderLib.buyOwed` |
| `withdraw` | ML-DSA-87 WITHDRAW signature that binds the token, amount, `to`, nonce and deadline | `EbbSettlement.withdraw` → `PqcLib.authorize` |
| `cancel`, `bumpEpoch` (can freeze orders, not move funds) | ML-DSA-87 CANCEL / EPOCH signature | `PqcLib.authorize` |

With the maker's ECDSA key alone, the most an attacker can do to the internal balance is **add** to it. Funds still in the maker's EOA are not protected, and we say so under [Limitations](#limitations-and-future-work).

---

## Architecture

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

| Component | Path | Role |
|---|---|---|
| Settlement | [`contracts/src/EbbSettlement.sol`](contracts/src/EbbSettlement.sol) | Internal balances. ML-DSA-authorised fill / cancel / epoch / withdraw. No owner, no admin, no upgradability, no ETH |
| PQC wrappers | [`contracts/src/lib/PqcLib.sol`](contracts/src/lib/PqcLib.sol) | Raw, gas-capped `staticcall`s to `0x…0a01` / `0x…0a02` that fail closed |
| Message builder | [`contracts/src/lib/EbbMessages.sol`](contracts/src/lib/EbbMessages.sol) | Builds the exact bytes the maker signs |
| SDK | [`packages/ebb-sdk`](packages/ebb-sdk/README.md) | Types, hashing, decay, message builders, signers (QoreX and local), window manager |
| CLI | `apps/cli` | `ebb account / window / mint / deposit / order / cancel / epoch / withdraw / status / hash` |
| Relay | [`apps/relay`](apps/relay/README.md) | Fastify + SQLite order book. Verifies ML-DSA before accepting. Indexer, SSE, `/relay/*`, LCD proxy |
| Solver | [`apps/solver`](apps/solver/README.md) | Fills profitable orders, batches, uses verify-once caching, renews its scoped window |
| Web | [`apps/web`](apps/web/README.md) | Trade, order book, vault, **Attack console**, how-it-works |

Sequence diagrams for create → fill, cancel, withdraw and window renewal are in [ARCHITECTURE.md](docs/ARCHITECTURE.md).

### The Dutch auction

The amount owed for the full order starts at `startBuyAmount`, falls linearly to the maker's floor `endBuyAmount` by `endTime`, then holds at the floor until `deadline`:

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

Solvers compete on **when** they fill. The first one whose margin clears takes the order, so the maker gets roughly the best price the market will bear without posting a limit price. An optional `exclusiveFiller` / `exclusivityEnd` gives one filler a head start. `partiallyFillable` orders can be filled in pieces. Only the first fill under a given key pays for `pqcVerify` (~91k gas) and the 4.6 KB signature in calldata. Later fills ride the verify-once cache, which is bound to `keccak256(pubkey)`.

### The message format

Following qoresign `message-signing-v1`, ML-DSA-87 (FIPS 204, pure, empty context) signs:

```
SIGNED = "qorechain-msg-v1|" || COSMOS_CHAIN_ID || "|" || DATA          (COSMOS_CHAIN_ID = "qorechain-diana")

ORDER     Ebb order v1\nchain:<block.chainid>\nsettlement:<address(this)>\norder:<orderHash>
CANCEL    Ebb cancel v1\nchain:…\nsettlement:…\nmaker:<maker>\norders:<keccak256(abi.encodePacked(orderHashes))>
EPOCH     Ebb epoch v1\nchain:…\nsettlement:…\nmaker:<maker>\nepoch:<newEpoch>
WITHDRAW  Ebb withdraw v1\nchain:…\nsettlement:…\nmaker:…\ntoken:…\namount:…\nto:…\nnonce:…\ndeadline:…
```

- `orderHash = keccak256(abi.encode(ORDER_TYPEHASH, …all 15 fields))`, so every field is committed: price curve, times, recipient, exclusivity, epoch, partial-fill flag, salt. See [SPEC §1](docs/SPEC.md).
- The text is ASCII. Addresses and hashes are lowercase `0x` hex, integers are decimal, and there is no trailing newline. The maker reads the whole message in the QoreX prompt.
- The contract **rebuilds the bytes itself** from `block.chainid` and `address(this)`, so a signature can't be replayed on another chain or deployment. Each action has its own title line, so one kind of message can't be passed off as another.
- The views `orderMessage`, `cancelMessage`, `epochMessage` and `withdrawMessage` return the exact bytes. `contracts/test/fixtures/sdk-vectors.json` pins the TypeScript builder to them byte for byte.
- R8 confirmed on testnet that `pqcVerify` checks pure ML-DSA-87 with an empty context over exactly these bytes, and that signatures from qoresign, `@qorechain/sdk` and `@noble/post-quantum` all verify.

---

## How Ebb uses QoreChain

| QoreChain feature | How Ebb uses it | Where |
|---|---|---|
| **`pqcVerify` precompile** (`0x…0a01`, selector `0xf52bde0a`) | Every order, cancel, epoch and withdraw signature is verified on chain. The pubkey is never passed in calldata: it is read from `pqcKeyStatus`, which saves ~2.6 KB of EIP-7623-priced calldata. The call is gas-capped at `75,000 + 8 × input length`, because a malformed call burns all forwarded gas (R8 saw ~4.9M) | `PqcLib.verify` |
| **`pqcKeyStatus` precompile** (`0x…0a02`, selector `0x850dfe51`) | The maker's key is read **at call time** and must have `registered && algorithmId == 1 && possessionProven && pubkey.length == 2592`. We decode the chain's real **4-output** ABI; `@qorechain/evm@0.14` lists only 3 outputs and drops `possessionProven` | `PqcLib.provenKey` |
| **Fail closed** | An inactive precompile (mainnet today returns an empty `0x`), a reverting or codeless one, short or non-canonical returndata, or an out-of-bounds offset or length all revert `PqcUnavailable`. A precompile out-of-gas never becomes a silent `false` | `PqcLib`, tested in `contracts/test/Pqc.t.sol` |
| **Scoped EVM windows** (`MsgOpenEVMWindow.allowed_targets`) | Every bot account sends EVM txs only through a window whose `allowed_targets` lists exactly the contracts it needs, so a leaked bot key reaches nothing else (table below) | `packages/ebb-sdk/src/node/window.ts`, `apps/solver/src/sender.ts`, `apps/relay/src/main.ts` |
| **Hybrid-signed window opening** | Windows are opened with a native `MsgOpenEVMWindow` signed **hybrid** (secp256k1 + ML-DSA-87) through `EthNativeSigner({ signMode: "hybrid" })`. On testnet, an ECDSA-only open was refused in CheckTx (code 20), and so was an open with the attacker's own ML-DSA key (code 21). So a stolen ECDSA key can't open a window ([R8 §4](docs/research/R8-spike.md)) | `WindowManager` in `@ebb/sdk/node` |
| **QoreX `signArbitrary`** | The maker signs orders, cancels, epoch bumps and withdrawals in the wallet via `window.qorex.native.signArbitrary("qorechain-diana", qor1, DATA)`, so no secret touches the page. The SDK detects the `signArbitrary` capability and extracts the ML-DSA-87 half. **Status:** the result parser follows the documented message-signing-v1 shape; capturing a live QoreX signature is `TODO(qorex-probe)` | `packages/ebb-sdk/src/signer.ts` (`QorexPqcSigner`) |
| **QoreX + RainbowKit** | Wallet connection through `@qorechain/qorex-rainbowkit`. ECDSA txs (mint, approve, deposit) go through QoreX, which opens a per-tx window in its approval flow | `apps/web/src/wallet` |
| **LCD (REST)** | Window status and PQC key status for the UI and bots. The relay proxies an allow-listed subset, because the LCD sends no CORS headers | `apps/relay` `/lcd/*` |

### Who opens which window

| Account | Needs EVM txs for | `allowed_targets` | Default size | Why |
|---|---|---|---|---|
| **Maker** | Only to *add* funds: mint (demo), approve, deposit | In the web app, set by QoreX's per-tx approval flow. In the E2E script, `[settlement, qETH]` (the `approve` goes to the token) | QoreX-managed / small | Trading, cancelling and withdrawing are signatures; someone else submits them |
| **Solver** | `fill` / `fillBatch`, AMM rebalancing swaps, token approvals | `[settlement, MiniAMM, qUSD, qETH]` | 3,600 blocks (~87 min), 200 txs, `max_value` 45 QOR | The only contracts it ever calls. A stolen solver key with a live window can fill only at signed prices, and can't open a new window without ML-DSA |
| **Relay** | Relayed `cancel` / `bumpEpoch` / `withdraw` | `[settlement]` | 3,600 blocks, 100 txs, `max_value` 22.5 QOR | The settlement accepts nothing from the relay without a maker's ML-DSA signature |
| **Deployer** | Contract creation | none (a scoped window refuses creation) | small, short-lived | Deploy only |

**The renewal loop** (solver and relay, `WindowedSender`). Before every send, the bot checks the live window: at least N blocks left (200 for the solver, 100 for the relay), at least N txs (5 / 2), at least `k × gasLimit × maxFee` of value left (3× / 2×), and every target listed. If any check fails, it renews:

1. Pause the send queue.
2. Await the receipts of the txs in flight.
3. Open a new hybrid-signed window. This *replaces* the old one, resets its counters and consumes one nonce.
4. Wait until the window shows up over REST.
5. Resync the EVM nonce.
6. Resume.

Rejections are classified:
- Window exhausted (code 27) or no window (26): renew and retry once.
- Scope refusal: also code 27, but the text says "does not list … as an allowed recipient". The bot treats it as a config bug: no renewal loop.
- `nonce too low`: resync and retry.

Every tx is `estimateGas`'d first. That is free and needs no window, so a tx that would revert never burns window budget. Each tx also carries tight caps (`gas = estimate × 1.2`, `maxFee = baseFee × 1.25 + tip`), because the window charges `gasLimit × maxFeePerGas` at admission, not the fee actually paid.

---

## Quickstart

Requirements:

| Tool | Why |
|---|---|
| [Foundry](https://getfoundry.sh) (forge, cast) | Contracts, tests, deploy |
| **Node ≥ 22.13** | The relay uses the built-in `node:sqlite` (the solver needs ≥ 22) |
| pnpm 10 | The TypeScript workspace |
| npm | Only for `contracts/ffi` (`npm ci`), the real-ML-DSA test mode |
| [gitleaks](https://github.com/gitleaks/gitleaks) | The pre-commit hook (`.githooks/pre-commit`) refuses to commit without it |
| [QoreX](https://chromewebstore.google.com/detail/qorex/cflpnggbnnifibblifgbeobogdpfjpcg) **≥ 0.4.0** (Chrome or Edge) | Only for the live web demo: wallet-native ML-DSA signing via `signArbitrary`. Switch it to testnet (diana) |

```bash
git clone https://github.com/LeonardoRyuta/ebb-pq-intents && cd ebb-pq-intents
git submodule update --init --recursive
git config core.hooksPath .githooks       # enables the gitleaks pre-commit hook (needs gitleaks on PATH)
```

### 1. Contract tests (two modes)

```bash
cd contracts
forge test                                    # default/CI mode: real ML-DSA-87 public keys; FixturePqcVerify accepts only the exact (pk, msg, sig) triples a test signed
(cd ffi && npm ci)                            # once
EBB_FFI=true FOUNDRY_PROFILE=ffi forge test   # ffi mode: every signature is verified for real by @noble/post-quantum through vm.ffi
forge test --mc GasTest -vv                   # execution-gas measurements
```

In fixture mode, most signatures are 4,627-byte stand-ins registered for one exact triple. `RealSignatures.t.sol` and `CrossLang.t.sol` carry committed **real** ML-DSA-87 signatures, which the ffi mode checks again with a real verifier. Fuzz, invariant and gas suites always run in fixture mode. More on the two modes is in [contracts/README.md](contracts/README.md#running-the-tests).

### 2. TypeScript (SDK, CLI, relay, solver, web)

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

### 3. Local demo

The committed [`deployments/9800.json`](deployments/9800.json) already points at the live testnet contracts, so **a judge doesn't need to deploy anything**. Run the relay, a solver and the web app against them.

**UI only (no chain, no wallet):**

```bash
VITE_EBB_MOCK=1 pnpm --filter web dev      # → http://localhost:5173, forced mock
```

Orders decay with the real SPEC maths, a simulated solver fills them, and the Attack console replays the 16 drill scenarios.

How the web app picks its data source (`apps/web/src/data/client.ts`):
- `VITE_EBB_MOCK=1` forces the mock; `VITE_EBB_MOCK=0` forces the relay.
- **Unset (the default)**, it calls the relay's `GET /config` (1.8 s timeout). If that answers with a settlement address, it goes **live**; otherwise it falls back to the mock.
- Whenever mock data is on screen, the header shows a **"mock data"** pill, at every width, so mock data never passes for real.

**Against testnet.** Keys live only in `~/.config/ebb/<name>.env` (mode 600), never in the repo.

1. Create the accounts:
   ```bash
   pnpm --filter @ebb/cli ebb account new relay
   pnpm --filter @ebb/cli ebb account new solver1
   pnpm --filter @ebb/cli ebb account new solver2      # optional second competitor
   pnpm --filter @ebb/cli ebb account new maker        # only for CLI trading; in the browser the maker is your QoreX account
   pnpm --filter @ebb/cli ebb account show solver1     # prints the public 0x / qor1 addresses
   ```
2. Fund each one from the **faucet**, https://dashboard.qorechain.io/faucet. You must sign in, the form accepts **`qor1…` addresses only**, and it gives 100 testnet QOR per claim, once per 24 h per account and per address. Suggested amounts, the same as our own run ([docs/E2E.md](docs/E2E.md)): **6 QOR per solver, 4 QOR for the relay and for a maker**. One claim covers all of them if you forward QOR from the funded account.
3. Register each account's ML-DSA-87 key on chain. `register` is a top-level command, and it never re-registers:
   ```bash
   pnpm --filter @ebb/cli ebb register relay
   pnpm --filter @ebb/cli ebb register solver1
   pnpm --filter @ebb/cli ebb register solver2
   pnpm --filter @ebb/cli ebb register maker
   ```
4. Mint demo tokens for the solvers (`ebb mint <name> qUSD|qETH <amount>`), then start everything:
   ```bash
   export EBB_SOLVER_TOKEN=$(openssl rand -hex 16)               # ≥ 16 chars, the same for relay and solvers; streams solver logs to the UI
   pnpm --filter relay start                                   # :8787, verifies orders, indexes the settlement
   pnpm --filter solver start --account solver1                # fills through its scoped window
   pnpm --filter solver start --account solver2 --min-profit-bps 60   # optional second, less eager competitor
   pnpm --filter web dev                                       # live automatically once the relay answers; connect QoreX on qorechain-diana
   ```
   The solvers open their own scoped windows on first send.

In the browser, a maker with no deposit can still sign and post an order. The relay accepts it, but its derived `funded` flag stays `false` until the maker's internal balance covers the order, and solvers skip it. The order book shows it as **"Awaiting deposit"**.

**Changing ports:**

| What | How | Default |
|---|---|---|
| Relay port | `EBB_RELAY_PORT=9000 pnpm --filter relay start` (bind address: `EBB_RELAY_HOST`) | `8787` on `127.0.0.1` |
| Web dev server port | `pnpm --filter web dev -- --port 5180` | `5173` |
| Relay URL the web app calls | `VITE_RELAY_URL` (see `apps/web/.env.example`) | `/relay` |
| Dev proxy target for `/relay` | `EBB_RELAY_PROXY=http://localhost:9000` | `http://localhost:8787` |
| Browser origins the relay allows (CORS) | `EBB_CORS_ORIGINS=http://localhost:5180,http://127.0.0.1:5180` | `http://localhost:5173,http://127.0.0.1:5173` |

The dev server's `/relay` proxy targets `http://localhost:8787`; override it with `EBB_RELAY_PROXY=http://localhost:9000 pnpm --filter web dev` (or point the app at the relay directly with `VITE_RELAY_URL`, and allow the web origin via `EBB_CORS_ORIGINS`).

```bash
EBB_RELAY_PORT=9000 EBB_CORS_ORIGINS=http://localhost:5180 pnpm --filter relay start
VITE_RELAY_URL=http://localhost:9000 pnpm --filter web dev -- --port 5180
```

If you only move the web port, the proxy still works, and only `EBB_CORS_ORIGINS` matters when `VITE_RELAY_URL` points at the relay directly.

### 4. Reproducing the testnet deployment, E2E and Q-Day drill

**This is the reproduction path, not the judging path.** Everything below has already been run, and its results are committed in `deployments/`. To try Ebb, use §3 with the committed `deployments/9800.json`. Run this section only to redeploy your own copy from scratch. The `scripts/` workspace package (`ebb-scripts`) drives it, and the full write-up is in [docs/E2E.md](docs/E2E.md). Keys stay in `~/.config/ebb/*.env`; only public data goes to `deployments/`.

```bash
pnpm --filter ebb-scripts accounts   # creates or loads ~/.config/ebb/deployer.env; if it is unfunded it prints its qor1 address and stops
                                     # → claim the faucet for that address, re-run: it generates the actors, funds them, registers their PQC keys and verifies pqcKeyStatus
pnpm --filter ebb-scripts deploy     # unscoped deployer window → forge script --broadcast --slow → settlement #2 → close window → deployments/9800.json
pnpm --filter ebb-scripts e2e        # the honest flow → deployments/e2e-<ts>.json and e2e-latest.json
pnpm --filter ebb-scripts attack     # the Q-Day drill → deployments/attack-<ts>.json and attack-latest.json
pnpm --filter ebb-scripts status     # balances and windows of every actor
```

`accounts` is idempotent. It never re-registers a key, and it only tops up actors that are below half their target. The deployer needs roughly 40+ QOR to fund every actor, so plan for faucet claims on more than one day, or from several dashboard accounts. A full deploy + e2e + attack cycle costs about 2 QOR in fees ([docs/E2E.md](docs/E2E.md)).

(Don't run `pnpm setup`; that is pnpm's own command.)

---

## Testnet deployments

`qorechain-diana`, EVM chain id 9800. Deployed on 2026-11-28 from commit `4997f8c` (the IR-1-fixed contracts) with `forge script script/Deploy.s.sol --broadcast --slow`. The source of truth is [`deployments/9800.json`](deployments/9800.json), with actors in [`deployments/accounts.json`](deployments/accounts.json). The pre-IR-1 deployment is kept under `previous` in `9800.json`.

| Contract | `0x` address | `qor1` address | Deploy tx |
|---|---|---|---|
| `EbbSettlement` | `0x0c2de79f882bab11b9cf83f7a31f027a29e65955` | `qor1psk708ug9w43rww0s0m6x8cz0g57vk246f2qwk` | [`0x04394f7f…9e03`](https://dashboard.qorechain.io/explorer/tx/0x04394f7f66c3f1e4f91dfaef1395c849a5e94b4ecafc73886d5157039bd19e03) |
| `EbbSettlement` #2 (replay target for the drill) | `0xf0e8e9d4f52252aff9445b02cdbfacdb44003c0d` | `qor17r5wn484yff2l72ytvpvm0avmdzqq0qd0mm3zq` | [`0x579edaa9…70a4`](https://dashboard.qorechain.io/explorer/tx/0x579edaa935e9b20034b7b104f9d33e3efc63d8976eab38abcd7431769b4770a4) |
| qUSD (`EbbTestToken`, 6 dec, demo) | `0x9a058b88bffd24ff81be116e41c741933640068d` | `qor1ngzchz9ll5j0lqd7z9hyr36pjvmyqp5d88uere` | [`0xc0f57353…053a`](https://dashboard.qorechain.io/explorer/tx/0xc0f57353a45b42c3a3932af89ec87a34f57ee4835832edf4a036b7d10a80053a) |
| qETH (`EbbTestToken`, 18 dec, demo) | `0xb7fc39a786ca361a67888db30f81c043be4f03df` | `qor1kl7rnfuxegmp5eug3keslqwqgwly7q7lymj5qa` | [`0x0b46793e…303c`](https://dashboard.qorechain.io/explorer/tx/0x0b46793e5c3a19eaeee56b91f9bebb972720c3f1e727ac20dbb1f43ef1e8303c) |
| `MiniAMM` (demo, seeded 3,200,000 qUSD / 1,000 qETH) | `0xfece1d7bfa820d20216250a5fa8ffb400f70f2bb` | `qor1lm8p67l6sgxjqgtz2zjl4rlmgq8hpu4m94rjgl` | [`0x0210aa25…630a`](https://dashboard.qorechain.io/explorer/tx/0x0210aa2547f91d1e1262fe804074229522264e05b7e0d14108cc3be759b5630a) |

Deployer window: open [`C24BA30B5D…7788`](https://dashboard.qorechain.io/explorer/tx/C24BA30B5D30CCC6EE193AFD152665B6261F127D140B144E0446ED37820D7788) (native, hybrid-signed, unscoped because scoped windows refuse contract creation) → close [`8F49BD802C…AECF`](https://dashboard.qorechain.io/explorer/tx/8F49BD802C91CC655E9996483D68753CCE8C64B00EA8D62593B80E7CBB49AECF).

| Actor | `0x` address | `qor1` address | PQC key registration tx |
|---|---|---|---|
| Deployer (R8 spike account) | `0xa7e42ed07daa52fc95e136adc114dc1cb42f702f` | [`qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5`](https://explore.qore.network/address/qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5) | registered before (R8) |
| Maker 1 | `0x3f7c2d061001affa61def04184bfa7a0c2186a63` | [`qor18a7z6pssqxhl5cw77pqcf0a85rpps6nr2yrn7y`](https://explore.qore.network/address/qor18a7z6pssqxhl5cw77pqcf0a85rpps6nr2yrn7y) | [`E3822DCB56…32B5`](https://dashboard.qorechain.io/explorer/tx/E3822DCB562CD10E086D1719CE639BE93F8BAE15031020C5AF0605F695A232B5) |
| Maker 2 | `0x9008b0f766e7f4a4cdae739cef81488e2737823c` | [`qor1jqytpamxul62fndwwwwwlq2g3cnn0q3uzwggfp`](https://explore.qore.network/address/qor1jqytpamxul62fndwwwwwlq2g3cnn0q3uzwggfp) | [`9EF86B0B4E…96A1`](https://dashboard.qorechain.io/explorer/tx/9EF86B0B4ED177351A8D56377DAD7E8150172FEC44A441AA5633600611EE96A1) |
| Victim (attack drill) | `0x95033a5676b40ca52a5b95ad07f3fc5c84ce242d` | [`qor1j5pn54nkksx222jmjkks0ulutjzvufpd0wmt47`](https://explore.qore.network/address/qor1j5pn54nkksx222jmjkks0ulutjzvufpd0wmt47) | [`EC2D592AA6…E347`](https://dashboard.qorechain.io/explorer/tx/EC2D592AA65EE7680C3B428563C954615EB5E4CBC180EE0A4B00C0C62606E347) |
| Solver 1 | `0xc49d751a5e65b33dafa327c56c3018bc584d06b1` | [`qor1cjwh2xj7vkenmtarylzkcvqch3vy6p43e97pqx`](https://explore.qore.network/address/qor1cjwh2xj7vkenmtarylzkcvqch3vy6p43e97pqx) | [`A79754E364…C498`](https://dashboard.qorechain.io/explorer/tx/A79754E3643035A4375454FAA07F648714BE69C6B48B46F98B7FEF547B4AC498) |
| Solver 2 | `0x4395c91c4978491b9f98825af2ee15c527106328` | [`qor1gw2uj8zf0py3h8ucsfd09ms4c5n3qcegsdryct`](https://explore.qore.network/address/qor1gw2uj8zf0py3h8ucsfd09ms4c5n3qcegsdryct) | [`405F0A6E4A…74D9`](https://dashboard.qorechain.io/explorer/tx/405F0A6E4AC8656040925204D171C5D87DB970187207F89B6964F8A7C25F74D9) |
| Relay submitter | `0x5d7b5a9438a4680387700cea40f92af4d6f067c5` | [`qor1t4a449pc535q8pmspn4yp7f27nt0qe79c9wj4q`](https://explore.qore.network/address/qor1t4a449pc535q8pmspn4yp7f27nt0qe79c9wj4q) | [`F4BB7EE2EB…B58D`](https://dashboard.qorechain.io/explorer/tx/F4BB7EE2EBAC5024F74CB3C51A6BDB3D82DE9CFF6027F2FFF81FC8FD6F03B58D) |
| Attacker's own account (drill) | `0x0582e6f49ad73e3be922a21eb8e07e2f0adc8cd3` | [`qor1qkpwday66ulrh6fz5g0t3cr79u9derxnj0cykx`](https://explore.qore.network/address/qor1qkpwday66ulrh6fz5g0t3cr79u9derxnj0cykx) | [`0AFA194E28…2CF0`](https://dashboard.qorechain.io/explorer/tx/0AFA194E28A2E8F14F93B4A70FB4E57428B823F99558937EA1A4F5BEEB712CF0) |

Explorer: EVM txs are at `https://dashboard.qorechain.io/explorer/tx/0x<hash>` and native txs at `…/explorer/tx/<HASH>`. Switch the header to **Testnet**. An EVM tx page shows "Authorised by a PQC window" and links to the ML-DSA-signed window tx. Addresses are at `https://explore.qore.network/address/<qor1|0x>` (Testnet toggle). The `qor1` form is the same 20 bytes as the `0x` form.

### End-to-end run (`deployments/e2e-latest.json`)

maker1 deposits 5 qETH and signs four orders with ML-DSA-87. solver1 fills Dutch order A once the decayed price crossed the AMM quote, about 50 s in, then fills partial order B twice: the second fill is a cache hit with an empty signature. The relay submits maker1's signed cancel, withdraw and epoch bump. solver1's fills of the cancelled and stale-epoch orders are mined and revert.

| Step | Tx | gasUsed |
|---|---|---|
| maker1 window open [settlement, qETH] | [`B358E66097…6189`](https://dashboard.qorechain.io/explorer/tx/B358E66097F143BCAA4F64C2CE9649C00B4629DE1C6A4CE94D5C378AC2A76189) | native (hybrid-signed) |
| maker1 deposit 5 qETH | [`0xbe4ee1a2…860b`](https://dashboard.qorechain.io/explorer/tx/0xbe4ee1a27e5c24ba0a7b1cf5b145e4ae22845df9709aabf0d058833e7f83860b) | 91,371 |
| solver1 window open [settlement, qUSD, qETH, amm] | [`AA94EC8B4A…8F35`](https://dashboard.qorechain.io/explorer/tx/AA94EC8B4A9E9D9F6E21E46BA5E54AF8B10FF4B8ABBE3917F9F1516A6F878F35) | native (hybrid-signed) |
| solver1 fill order A (cold verify) | [`0x4897c65f…499e`](https://dashboard.qorechain.io/explorer/tx/0x4897c65fc1c851eaed6dc0496588d1fb4a4bd444e4da5423a056394a0330499e) | 357,478 |
| solver1 fill B 1 qETH (verify + cache approval) | [`0xae9e1f44…aa4f`](https://dashboard.qorechain.io/explorer/tx/0xae9e1f44b93e1b8f47d84d5f9e815fc44ca1352e5167cc3f50b5cb0c9aa0aa4f) | 322,890 |
| solver1 fill B 1 qETH (cache hit, empty sig) | [`0x7db643b9…f7e1`](https://dashboard.qorechain.io/explorer/tx/0x7db643b920c0d7eec86c090bc36a5ab358f0ff84aea1205e65a5bc919ea8f7e1) | 103,656 |
| relay window open [settlement] | [`1FC94992DA…BFAE`](https://dashboard.qorechain.io/explorer/tx/1FC94992DA7FF8A478062EA518A6D91207FCCB50ACC79433375FCCD32355BFAE) | native (hybrid-signed) |
| relay submits maker1's cancel of C | [`0x73a47ce4…ce39`](https://dashboard.qorechain.io/explorer/tx/0x73a47ce4bc112256ce5a086a17e118fdf1799e5e746c177d86c2861c15e5ce39) | 241,074 |
| solver1 fill of cancelled order C → refused | [`0xe40a223e…3b93`](https://dashboard.qorechain.io/explorer/tx/0xe40a223e812719736bfb93df09544ad48cb93b93c12a1335ed29575df0263b93) | 200,000 (reverted `OrderCancelled()`; billed at 50% of limit) |
| relay submits maker1's withdraw | [`0xd10e0ae0…1b20`](https://dashboard.qorechain.io/explorer/tx/0xd10e0ae095af7e3cd9d1efbbec5c5466a33009c20bda35f2764017c966d51b20) | 272,361 |
| relay submits maker1's epoch bump | [`0x1e76a8c3…c080`](https://dashboard.qorechain.io/explorer/tx/0x1e76a8c3bf73f367b79ae3e7f7f7dd15bf2e969de89a760f6425a95ef03ec080) | 233,482 |
| solver1 fill of stale-epoch order D → refused | [`0x86d11ae8…b3bf`](https://dashboard.qorechain.io/explorer/tx/0x86d11ae896c43414e239f5daefde83a787a4e25850281f355235174a780db3bf) | 200,000 (reverted `StaleEpoch()`; billed at 50% of limit) |

### The Q-Day drill on testnet (`deployments/attack-latest.json`): **16/16 refused, 0 tokens moved**

The attacker holds **only** the victim's secp256k1 key (plus solver2's for 9a/9b), and the victim has an **unscoped** window open: the worst case. The "# (UI)" column is the 1–16 numbering of the web Attack console, which follows the order of `attack-latest.json`; "Drill id" is the scenario id in that file and in [docs/E2E.md](docs/E2E.md). Every refusal below is a real mined transaction, except scenario 0, which the chain refuses before a tx exists.

| # (UI) | Drill id | Attack (victim's stolen ECDSA key, unscoped window live) | Result | Error | Tx |
|---|---|---|---|---|---|
| 1 | 0 | Open an EVM window with the stolen ECDSA key | **REFUSED** | code 20 `hybrid PQC signature required` / code 21 `hybrid PQC signature verification failed` | refused at admission, no tx, 0 fee |
| 2 | 1a | Withdraw the victim's internal balance with an ECDSA signature | **REFUSED** | `BadSignatureLength()` | [`0xd8cd8344…5ff1`](https://dashboard.qorechain.io/explorer/tx/0xd8cd83446ad7c3486743a5c1d18ff6e239ada57a402e1605dc466118294b5ff1) |
| 3 | 1b | Withdraw with a garbage ML-DSA-sized signature | **REFUSED** | `BadPqcSignature()` | [`0x0dcf3029…6746`](https://dashboard.qorechain.io/explorer/tx/0x0dcf30293519d567fa321dcf6273931924e00219f5f4f50c953d63c4b9e96746) |
| 4 | 1c | Withdraw with the attacker's own registered ML-DSA key | **REFUSED** | `BadPqcSignature()` | [`0x0a72308f…0cc8`](https://dashboard.qorechain.io/explorer/tx/0x0a72308f5a25bc434f915af102d284fe2008c9039900823e58fbaa182a540cc8) |
| 5 | 2 | Forge an order for the victim with the attacker's ML-DSA key | **REFUSED** | `BadPqcSignature()` | [`0xf4e6b43e…725d`](https://dashboard.qorechain.io/explorer/tx/0xf4e6b43eb4fca51352b659326e494ae1a62557ccbd943d577da2eec8730e725d) |
| 6 | 3 | Replay an order that already filled | **REFUSED** | `Overfill()` | [`0x035978ff…5202`](https://dashboard.qorechain.io/explorer/tx/0x035978ffa3fe982fb5669e595171fa551fb4b72003e8e56786e9f49218f35202) |
| 7 | 4 | Tamper with the price of a signed order | **REFUSED** | `BadPqcSignature()` | [`0x5ee840fd…ac8f`](https://dashboard.qorechain.io/explorer/tx/0x5ee840fd63970d12ac951c514055bb77cfc472bf963a7be095ed0501b92eac8f) |
| 8 | 5 | Redirect the proceeds of a signed order | **REFUSED** | `BadPqcSignature()` | [`0xc2a0216a…d0fe`](https://dashboard.qorechain.io/explorer/tx/0xc2a0216a5f3d7c85c4f574b663f9518b4dffcff5fb0b7e592844c159891ed0fe) |
| 9 | 6 | Cancel the victim's open orders | **REFUSED** | `BadPqcSignature()` | [`0xe35bb504…27b7`](https://dashboard.qorechain.io/explorer/tx/0xe35bb50493ad7977597129fadc0d015992a7fd2b35d5e04c34b7022e6a9e27b7) |
| 10 | 7 | Bump the victim's epoch (wipe the book) | **REFUSED** | `BadPqcSignature()` | [`0x1b3b6896…ad14`](https://dashboard.qorechain.io/explorer/tx/0x1b3b68969a19848c5af6ff5b44e40d45e5e281535d3a81efcd5022744eacad14) |
| 11 | 8 | Replay a victim-signed order on a second deployment | **REFUSED** | `BadPqcSignature()` | [`0x0d695799…1180`](https://dashboard.qorechain.io/explorer/tx/0x0d6957990f64ccccd510cffaf6988b5e3a64943addbc4b14150adbb74b5b1180) |
| 12 | 9a | Stolen solver key fills below the curve | **REFUSED** | `BadPqcSignature()` | [`0x80623dbd…3f56`](https://dashboard.qorechain.io/explorer/tx/0x80623dbdadeb5972ded50c115a36b1d02514fdef2df2524faee05f8a48a23f56) |
| 13 | 9b | Stolen solver key fills inside another solver's exclusivity window | **REFUSED** | `NotExclusiveFiller()` | [`0xed1e1c1b…5e5b`](https://dashboard.qorechain.io/explorer/tx/0xed1e1c1b5015ee70d14138205ef9bd5f706b32a87ddd9dd411689568521a5e5b) |
| 14 | 10 | Pull settlement-held tokens directly from the ERC-20 | **REFUSED** | `InsufficientAllowance()` | [`0xe59d43c8…1817`](https://dashboard.qorechain.io/explorer/tx/0xe59d43c8dd4547eff0ccff6c92be81320f98ad8525933e237bde85aa2b0c1817) |
| 15 | 11a | Credit an internal balance to an unregistered address (deposit) | **REFUSED** | `PqcKeyNotProven(<unregistered>)` | [`0x11ce7e2f…8b99`](https://dashboard.qorechain.io/explorer/tx/0x11ce7e2f59b61afbec7a1daf5e2bd630f7ea7cf6b15c21b7dd80109525768b99) |
| 16 | 11b | Fill an order whose recipient is an unregistered address | **REFUSED** | `PqcKeyNotProven(<unregistered>)` | [`0xc0a82d38…fcf9`](https://dashboard.qorechain.io/explorer/tx/0xc0a82d38b7d546d05af1c5bb565414add104f4e5529da3d0729f13b641d0fcf9) |

Afterwards the honest fill of the victim's exclusive order by solver1 succeeds: [`0x9d0073fb…e9ee`](https://dashboard.qorechain.io/explorer/tx/0x9d0073fbd8d6a84dc54140d0f2a75d6ec4c54e79d881e3d1297e41c5a538e9ee) (323,917 gas). The victim's internal balances, withdraw nonce, epoch and cancel flags are unchanged on both deployments (`victimStateUnchanged: true`).

The `gasUsed` of a reverted tx is the 50% minimum the chain bills (`min_gas_multiplier = 0.5`), not its execution cost. **Before the IR-1 M-1 fix** the same drill scored 14/16 on the previous deployment: scenario 11a succeeded ([`0x62b60924…b60e`](https://dashboard.qorechain.io/explorer/tx/0x62b60924e955ff3d88d022b11088056878758df77acf3b53f4cfd1a8c182b60e)) and 11b succeeded as an `eth_call` ([AUDIT.md](docs/AUDIT.md#m-1-before-and-after-on-testnet)).

**Reproducibility:** build the contracts with the settings in `contracts/foundry.toml` (solc 0.8.28, `evm_version = prague`, optimizer 200 runs) and compare against the chain:

```bash
cd contracts && forge build
cast code 0x0c2de79f882bab11b9cf83f7a31f027a29e65955 --rpc-url https://evm-testnet.qore.host   # compare with out/EbbSettlement.sol/EbbSettlement.json deployedBytecode (immutables differ)
```

---

## Gas

Measured on testnet (real receipts, IR-1 deployment, `deployments/e2e-latest.json` and [docs/E2E.md](docs/E2E.md)):

| Tx | gasUsed |
|---|---|
| `fill`, first fill of an order: `pqcKeyStatus` + `pqcVerify` + cache write, first-touch balances | **357,478** |
| `fill`, first fill of an order, warm balance slots | 322,890 |
| `fill`, **cache hit** (`sig = 0x`, partial order) | **103,656**, about 71% less than the cold fill |
| `withdraw` (ML-DSA, relayed) | 272,361 |
| `cancel`, one order (ML-DSA, relayed) | 241,074 |
| `bumpEpoch` (ML-DSA, relayed) | 233,482 |
| `deposit` / ERC-20 `approve` | 91,371 / 46,463 |
| `EbbSettlement` creation | 2,420,343 |
| `MsgOpenEVMWindow` (native, hybrid-signed) | ~186–189k gas ≈ 19–25k uqor at the minimum gas price (R8) |

Precompile and reference numbers from the R8 spike:

| Operation | Gas |
|---|---|
| `pqcVerify`, real ML-DSA-87 call (2,592 B pk, 4,627 B sig, 183 B msg) | **91,425** |
| `pqcVerify` with empty inputs (shows the per-byte pricing) | 29,603 |
| Probe tx with pk **and** sig in calldata (7,620 B), first / warm | 348,053 / 249,353, which is why Ebb reads the pk on chain instead |
| `pqcKeyStatus` (whole-tx `eth_call` estimate through a probe) | 30,146 |
| `ecrecover` inside a contract (for comparison) | 3,349 |

Contract execution gas in Foundry (`contracts/test/Gas.t.sol`, with the `pqcKeyStatus` stand-in charging its real ~10k and a near-free `pqcVerify` stand-in): first fill 261,623, cache hit 136,570, withdraw 174,005. These run in a single test transaction, so they aren't comparable one-to-one with receipts.

**Fee quirk:** QoreChain bills every tx at least 50% of its gas limit (`min_gas_multiplier = 0.5`), and a window charges `gasLimit × maxFeePerGas` against its budget. Tight, estimated gas limits matter, even for txs that revert.

---

## Limitations and future work

**Limitations (stated plainly):**
- **Funds in the EOA aren't protected.** Ebb protects the internal balance. Tokens still sitting in the maker's wallet are exposed to anyone holding that wallet's ECDSA key plus a window, as on any EVM account. Keep trading funds deposited.
- **Every credited address needs a PQC key.** On QoreChain the first PQC key registration wins, so Ebb refuses to credit an account without one (IR-1 M-1, fixed in `45c4b5b`). `deposit(onBehalfOf)` and any fill to a third-party `recipient` revert `PqcKeyNotProven` unless that account already has a registered, proven key. You can't send proceeds to a fresh cold wallet or a contract. `deposit` also fails closed where the precompiles are inactive.
- **Relay liveness.** The relay can censor or delay orders and relayed actions. It can't forge or alter them. Anyone can run a relay, and makers can submit through the CLI.
- **The demo AMM and tokens.** qUSD, qETH and `MiniAMM` are worthless test contracts with an open, capped `mint`. Anyone can move the AMM's spot price. That can cost a solver money, never a maker (fills stay on the signed curve).
- **Key rotation *suspends*, it doesn't cancel (IR-1 L-2).** Rotating your PQC key suspends every approval cached under the old key and every order signed with it, for as long as the old key isn't the registered key. Rotating **back** revives them (`test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`). **The durable cancel-all is `bumpEpoch`**, so always pair a rotation with an epoch bump.
- **Solver timing.** Solvers choose when to fill, so they can wait for the worst price the maker signed. The bound is the maker's own floor.
- **Mainnet.** The PQC precompiles are inactive on mainnet today. Every Ebb path fails closed there with `PqcUnavailable`, deposits included. It is testnet-only until they activate.
- **The QoreX signing format** is implemented to the documented spec, but no live `signArbitrary` signature has been captured yet: `TODO(qorex-probe)`. The CLI and local signer produce verified-on-chain bytes (R8).

**Future work:**
- **Trading-key delegation (v2).** The maker would sign one ML-DSA statement in QoreX delegating a scoped, expiring session key, so the UI can sign many orders without a wallet prompt each time (R4 option b).
- A best-effort `fillBatch` that skips failing entries (IR-1 I-1). A TWAP or sanity band for the solver's reference price (I-9).
- Binding the key hash into the epoch, so that a rotation would also be a durable cancel-all on chain (an L-2 option we didn't take).
- Several independent relays, and CoW-style direct matching between opposing orders.

---

## Credits

All Ebb code was written for this hackathon and is MIT. No code was copied from other projects. These are the libraries we use and the work we learned from:

**QoreChain (Apache-2.0, QoreChain Association):**
- [`qorechain/build-before-qday`](https://github.com/qorechain/build-before-qday) workshop repo. We studied its patterns and reimplemented them, without copying code: the `pqcKeyStatus` → possession check → `pqcVerify` flow from `QDayVault`, the `vm.etch` precompile stand-ins, and the `scripts/window.ts` open/status flow. Ebb extends them with fail-closed length checks, gas caps, real ML-DSA through ffi, and `allowed_targets` scoping.
- `@qorechain/sdk` 0.14.0 (`openEvmWindowMsg`, `EthNativeSigner`, `fetchEvmWindow`, `unifiedAccountFromSeed`, `ensurePqcRegistered`), which brings in `@qorechain/evm` and `@qorechain/pqc` 0.2.3.
- `@qorechain/qorex-rainbowkit` 0.1.0 and `@qorechain/qorex-types`.
- The qoresign `message-signing-v1` spec for the signed-message domain.

**Cryptography and chain tooling:**
- [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) 0.7.1 (MIT): ML-DSA-87. Used directly by the SDK and the Foundry ffi helpers, and also through `@qorechain/pqc`.
- `@noble/hashes`, `@scure/base` and `@scure/bip39` (MIT).
- [viem](https://viem.sh) (MIT), `@cosmjs/stargate` (Apache-2.0).
- [Foundry](https://getfoundry.sh) and [forge-std](https://github.com/foundry-rs/forge-std) (MIT / Apache-2.0).

**Apps:**
- [Fastify](https://fastify.dev) and `@fastify/cors` (MIT), [pino](https://getpino.io) (MIT), [commander](https://github.com/tj/commander.js) (MIT).
- [Vite](https://vite.dev), [React](https://react.dev), [wagmi](https://wagmi.sh), [RainbowKit](https://rainbowkit.com), [TanStack Query](https://tanstack.com/query), [Motion](https://motion.dev) and [Tailwind CSS](https://tailwindcss.com) (all MIT), [Lucide](https://lucide.dev) (ISC).
- Schibsted Grotesk and IBM Plex Mono fonts (SIL OFL 1.1) via Fontsource.
- Dev tooling: TypeScript, Vitest, Biome, ESLint, tsx.

**Design lessons (concepts only, no code):**
- [UniswapX](https://github.com/Uniswap/UniswapX): Dutch decay that rounds toward the start value, a separate deadline, an exclusive-filler window.
- [CoW Protocol](https://cow.fi): partial-fill rounding, and pre-signing as the inspiration for verify-once.
- [1inch Fusion](https://1inch.io): epoch-based mass cancel.
- [Permit2](https://github.com/Uniswap/permit2): ordered nonces for withdrawals.
- Uniswap v2: the constant-product formula with a 0.3% fee, for the demo AMM.

Notes on these are in [R6](docs/research/R6-prior-art.md). We read only the public README of Plinth, the other intents project in this category, and never its code. The comparison is in [PLAN §1](docs/PLAN.md).

**AI use:** Ebb was built with Claude Code, with a human making the decisions. The workflow, what was generated and what was verified are in [AI_USAGE.md](AI_USAGE.md).
