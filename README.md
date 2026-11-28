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
- **Proof.** 239 Foundry tests, 0 failing, in both modes: the default fixture mode, and an ffi mode that signs and verifies **real ML-DSA-87** through `vm.ffi` (merge `5c54789`). They include a Q-Day attacker suite and invariants. Cross-language vectors pin the TypeScript SDK to the Solidity bytes. The project went through an independent internal security review and a two-stage QCAI audit ([AUDIT.md](docs/AUDIT.md)).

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
| **Maker** | Only to *add* funds: mint (demo), approve, deposit | Set by QoreX's per-tx approval flow | QoreX-managed | Trading, cancelling and withdrawing are signatures; someone else submits them |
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

Requirements: Foundry, Node ≥ 22.13 (the relay uses `node:sqlite`), pnpm 10.

```bash
git clone https://github.com/LeonardoRyuta/ebb-pq-intents && cd ebb-pq-intents
git submodule update --init --recursive
git config core.hooksPath .githooks       # gitleaks pre-commit hook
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

**UI only (no chain, no wallet):** `pnpm --filter web dev` → http://localhost:5173. This is mock mode: orders decay with the real SPEC maths, a simulated solver fills them, and the Attack console refuses each attack.

**Against testnet** (needs `deployments/9800.json` and funded accounts with a registered PQC key; keys live only in `~/.config/ebb/<name>.env`, mode 600):

```bash
pnpm --filter @ebb/cli ebb account new relay      # likewise: solver1, maker. Fund each with testnet QOR, then:
pnpm --filter @ebb/cli ebb account register solver1

pnpm --filter relay start                                   # :8787, verifies orders, indexes the settlement
pnpm --filter solver start --account solver1                # fills through its scoped window
pnpm --filter solver start --account solver2 --min-profit-bps 60   # optional second, less eager competitor
VITE_EBB_MOCK=0 pnpm --filter web dev                       # connect QoreX (≥ 0.4.0) on qorechain-diana
```

Set `EBB_SOLVER_TOKEN` (≥ 16 chars, the same value for relay and solver) to stream the solver's log into the UI.

### 4. Testnet E2E and attack scripts

> TODO(W5): fill in once `scripts/e2e.ts` and `scripts/attack.ts` land.
> The plan ([PLAN §4](docs/PLAN.md)) has two scripts. The E2E script runs deploy → mint → deposit → sign → solver fill → partial fill → cancel → withdraw. The attack script uses the maker's ECDSA key with an open window. Both write every tx hash to the deployments file.

```bash
# TODO(W5): exact commands
```

---

## Testnet deployments

`qorechain-diana`, EVM chain id 9800. The source of truth is [`deployments/9800.json`](deployments/), which `contracts/script/Deploy.s.sol` writes. No EVM explorer verifies contracts (R7), so see the reproducibility check below.

| Contract / account | `0x` address | `qor1` address | Explorer |
|---|---|---|---|
| `EbbSettlement` | TODO | TODO | TODO |
| qUSD (`EbbTestToken`, 6 dec, demo) | TODO | TODO | TODO |
| qETH (`EbbTestToken`, 18 dec, demo) | TODO | TODO | TODO |
| `MiniAMM` (demo) | TODO | TODO | TODO |
| Deployer | TODO | TODO | TODO |
| Maker (demo) | TODO | TODO | TODO |
| Solver 1 | TODO | TODO | TODO |
| Solver 2 | TODO | TODO | TODO |
| Relay submitter | TODO | TODO | TODO |

Explorer links: EVM txs are at `https://dashboard.qorechain.io/explorer/tx/0x<hash>` (switch the header to **Testnet**). That page shows "Authorised by a PQC window" and links to the ML-DSA-signed window tx. Addresses are at `https://explore.qore.network/address/<qor1|0x>` (Testnet toggle).

Example transactions: first fill TODO · cache-hit fill TODO · cancel TODO · withdraw TODO · solver window open (native, hybrid) TODO.

**Reproducibility:** build the contracts with the settings in `contracts/foundry.toml` (solc 0.8.28, `evm_version = prague`, optimizer 200 runs) and compare against the chain:

```bash
cd contracts && forge build
cast code <settlement> --rpc-url https://evm-testnet.qore.host   # compare with out/EbbSettlement.sol/EbbSettlement.json deployedBytecode (immutables differ)
```

---

## Gas

| Operation | Gas | Source |
|---|---|---|
| `pqcVerify` precompile, real ML-DSA-87 call (2,592 B pk, 4,627 B sig, 183 B msg) | **91,425** | R8, measured on testnet |
| `pqcVerify` with empty inputs (shows the per-byte pricing) | 29,603 | R8 |
| Probe tx with pk **and** sig in calldata (7,620 B), first / warm | 348,053 / 249,353 | R8: why Ebb reads the pk on chain instead |
| `pqcKeyStatus` (whole-tx `eth_call` estimate through a probe) | 30,146 | R8 |
| `ecrecover` inside a contract (for comparison) | 3,349 | R8 |
| `MsgOpenEVMWindow` (native, hybrid-signed) | ~186–189k gas ≈ 19–25k uqor at the minimum gas price | R8 |
| `EbbSettlement.fill`, first fill of an order (verify + approve) | 261,623 exec* | `contracts/test/Gas.t.sol` |
| `EbbSettlement.fill`, cache hit (empty `sig`) | 136,570 exec* | `contracts/test/Gas.t.sol` |
| `EbbSettlement.withdraw` | 174,005 exec* | `contracts/test/Gas.t.sol` |
| Testnet receipts: first fill / cache-hit fill / `fillBatch` / cancel / withdraw / deposit | TODO(E2E) | `deployments/9800.json` |

\* Contract execution gas, measured in one test transaction (cold slots included). The `pqcKeyStatus` stand-in charges its real ~10k, and the `pqcVerify` stand-in is near-free. On chain, add `pqcVerify` (91,425 when a signature is checked), the 21k intrinsic cost and calldata. Add ~10k more for a fill to a third-party recipient, whose key is read too. The EIP-7623 floor prices a 4.6 KB signature at roughly 185k gas, which is why the verify-once cache matters for partial fills.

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
