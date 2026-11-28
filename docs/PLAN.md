# Plan — Ebb, post-quantum Dutch-auction intents

Status: **APPROVED by Leo 2026-11-28 (name: Ebb, local-only demo)** · written 2026-11-28 ~23:00 UTC · facts and sources in [RESEARCH.md](RESEARCH.md)

## 1. What we're building (judge paragraph)

> **Ebb is a post-quantum intents exchange for QoreChain.** Makers deposit tokens into a settlement contract and sign Dutch-auction trade intents with **ML-DSA-87**, straight from the QoreX wallet. The price starts generous and decays toward the maker's floor. Competing solvers fill each order the moment it becomes profitable, paying gas from their own contract-scoped EVM windows, so makers never open a window to trade. Every way a token can leave the contract (a fill within the signed price curve, a withdrawal, a cancel) requires an ML-DSA signature checked on chain by `pqcVerify` against the key `pqcKeyStatus` reports *right now*. An attacker holding a maker's stolen ECDSA key can't withdraw, cancel, forge, replay or reprice anything, and a stolen solver key can only fill at prices makers already signed. A one-signature `bumpEpoch` is the emergency cancel-all; rotating your PQC key suspends every order signed under the old key.

**How we differ from Plinth** (the in-category intents exchange; we read only its public README and never its code):
1. **Price discovery.** Dutch-auction decay with an optional exclusive-filler window, not fixed limit prices. Solvers compete on *when* they fill, and the maker gets the best price the market will bear.
2. **Wallet-native ML-DSA signing** via QoreX `signArbitrary` (if the probe in §7 confirms it). No secret ever touches the page.
3. **Partial fills with verify-once caching**, where the cache is bound to `keccak256(pubkey)`, so key rotation invalidates every cached approval. Repeat fills skip the 90k verify and the 185k calldata cost.
4. **Cheap cancellation**: one ML-DSA signature cancels an array of orders; an epoch bump cancels everything; rotation is cancel-all for free.
5. **A live attack console** in the UI that replays the attacker script against the deployed contract and shows each refusal with its tx hash or revert reason.
6. The **ecrecover-gating finding** (v3.2.8) as the explicit argument for why ML-DSA intents are the only intents design that works on QoreChain for PQC-registered makers.

**Name:** "LatticePay" is already in-category. I recommend renaming (options in chat). The repo can be renamed at any point.

## 2. Architecture

```mermaid
flowchart LR
  M[Maker · QoreX] -- "1 deposit (ECDSA tx, own window)" --> S[(Settlement)]
  M -- "2 signArbitrary ML-DSA-87 order" --> R[Relay API<br/>order book]
  R -- "SSE / REST" --> UI[Frontend]
  R -- "orders" --> V[Solver bot]
  V -- "3 fill(order, sig) via scoped window<br/>allowed_targets = Settlement" --> S
  S -- "pqcKeyStatus(maker) → pubkey" --> P2((0x…0a02))
  S -- "pqcVerify(pubkey, sig, msg)" --> P1((0x…0a01))
  V -. reference price .-> A[MiniAMM]
  M -- "withdraw / cancel (ML-DSA-signed, anyone relays)" --> R
```

### 2.1 Contracts (Foundry, solc 0.8.28, MIT, no external deps besides forge-std)

- `EbbSettlement.sol`: the core. Holds internal balances. Has no owner, no admin and no upgradability; the only constructor arguments are the Cosmos chain-id string (`"qorechain-diana"`).
- `PqcLib.sol`: wrappers for the precompiles. They make explicit ABI calls through `staticcall`, check that `success` is true and that the returndata is at least the minimum length, decode, and require `registered && algId == 1 && possessionProven && pubkey.length == 2592`. Anything else reverts with a named error, which **fails closed on mainnet's empty `0x`**.
- `SignedMessage.sol`: builds the exact bytes the wallet signed (see 2.2), using a small hex encoder we write ourselves.
- `MockERC20.sol` (qUSD, qETH, with an open `mint` faucet capped per call) and `MiniAMM.sol` (a constant-product x·y=k pool as the solver's reference price and the source of the "market"). Written from scratch.

**Order struct**

```solidity
struct Order {
  address maker;            // owner of the internal balance; its PQC key signs
  address sellToken;
  address buyToken;
  address recipient;        // credited (internally) with buyToken; 0 => maker
  uint128 sellAmount;
  uint128 startBuyAmount;   // price at startTime (best for maker)
  uint128 endBuyAmount;     // reserve price at/after endTime
  uint40  startTime;
  uint40  endTime;          // decay ends; reserve price until deadline
  uint40  deadline;         // >= endTime; unfillable after
  address exclusiveFiller;  // 0 => open
  uint40  exclusivityEnd;   // before this only exclusiveFiller may fill
  uint32  epoch;            // must equal makerEpoch[maker]
  bool    partiallyFillable;
  uint256 salt;             // uniqueness; no sequential order nonce
}
orderHash = keccak256(abi.encode(ORDER_TYPEHASH, order...))   // abi.encode: fixed-width, no packed-collision risk
```

**Storage:** `balances[owner][token]`; `orders[hash] = {uint128 filledSell; bool cancelled; bytes32 approvedKeyHash}`; `makerEpoch[maker]`; `withdrawNonce[maker]`.

**External surface**

| Function | Auth | Notes |
|---|---|---|
| `deposit(token, amount, onBehalfOf)` | none (any ECDSA tx) | Measures the balance before and after the transfer, so fee-on-transfer tokens can't inflate credit |
| `fill(Order, bytes sig, uint128 sellFill)` / `fillBatch(Fill[])` | ML-DSA (maker's order sig) | Solver pays `buyToken` via `transferFrom` and receives `sellToken` |
| `cancel(address maker, bytes32[] hashes, bytes sig)` | ML-DSA | Anyone may relay. Idempotent, so it needs no nonce |
| `bumpEpoch(address maker, uint32 newEpoch, bytes sig)` | ML-DSA | `newEpoch > current`, which makes replays harmless |
| `withdraw(address maker, token, amount, to, nonce, deadline, sig)` | ML-DSA | Sequential `withdrawNonce` |
| views | — | `requiredBuyAmount(order, t)`, `orderMessage(order)`, `withdrawMessage(...)`, `orderState`, `balanceOf` |

**Fill logic (CEI):**
1. Run `nonReentrant` with a transient-storage guard.
2. Validate the time window, epoch and exclusivity, and the remaining amount (`partiallyFillable` or a full fill).
3. Read the key with `pqcKeyStatus(maker)`. If `approvedKeyHash != keccak(pubkey)`, verify the signature and store the key hash; otherwise skip the verify.
4. Compute `buyOwed = ceil(sellFill × decayed / sellAmount)`, with the decay rounded up in the maker's favour.
5. Update `filledSell`, debit the maker's balance and credit `recipient`'s balance.
6. Emit `Filled`, then pull `buyOwed` from the solver with a balance-delta check. If the delta is short, revert.
7. Transfer `sellFill` to the solver.

**Decay:** `t ≤ start` gives `startBuy`. `t ≥ end` gives `endBuy`. Otherwise `startBuy − floor((startBuy − endBuy)·(t−start)/(end−start))`, which is the maker-favourable direction because what remains is rounded up. We require `startBuy ≥ endBuy`.

**Errors and events:** named errors (`PqcUnavailable`, `PqcKeyNotProven`, `BadPqcSignature`, `OrderExpired`, `NotExclusiveFiller`, `Overfill`, `InsufficientBalance`, `BadEpoch`, `BadNonce`, `TransferFailed`, …) and events (`Deposited`, `Filled`, `Cancelled`, `EpochBumped`, `Withdrawn`) indexed for the relay and UI.

### 2.2 Signed-message format (one format for wallet and CLI)

Following qoresign `message-signing-v1`, the bytes that ML-DSA signs are:

```
"qorechain-msg-v1|qorechain-diana|" || DATA
DATA (ASCII, human-readable in the QoreX prompt):
  "Ebb order v1\nchain:9800\nsettlement:0x<40 lowercase hex>\norder:0x<64 hex orderHash>"
  "Ebb cancel v1\nchain:9800\nsettlement:0x…\nmaker:0x…\norders:0x<keccak(hashes)>"
  "Ebb epoch v1\nchain:9800\nsettlement:0x…\nmaker:0x…\nepoch:<dec>"
  "Ebb withdraw v1\nchain:9800\nsettlement:0x…\nmaker:0x…\ntoken:0x…\namount:<dec>\nto:0x…\nnonce:<dec>\ndeadline:<dec>"
```

- The contract rebuilds these bytes on chain with `block.chainid` and `address(this)`, so they can't be replayed across chains or deployments.
- The `qorechain-msg-v1|<cosmos chain>|` prefix separates our messages from the chain's own sign-bytes.
- Each action has a distinct header line, so one action's message can't be passed off as another's.
- ML-DSA has no malleability in the sense that matters here: we key on `orderHash`, never on the signature bytes.
- **Fallback if the probe shows a different wallet encoding:** adapt `SignedMessage.sol` to it. Only that one library changes.

### 2.3 Off-chain components (TypeScript, pnpm workspace)

- `packages/ebb-sdk`: order types, hashing (viem), message builders that mirror Solidity byte for byte (checked by a cross-language fixture test), a decay calculator, signers (QoreX adapter + a `@qoresign`/`@qorechain/pqc` local signer), local verification, and the window manager (`openEvmWindowMsg` with `allowedTargets`, status polling, and classification of the four rejection kinds).
- `apps/cli`: `ebb deposit | order | cancel | epoch | withdraw | status | window`. Secrets come from `~/.config/ebb/*.env` (chmod 600) only.
- `apps/relay`: a small Fastify service with SQLite.
  - `POST /orders` verifies the ML-DSA signature off chain against the maker's on-chain `pqcKeyStatus` key before accepting.
  - `GET /orders` and `/events` (SSE: orders, fills, cancels, windows, solver log) serve solvers and the UI.
  - It also proxies the LCD paths the UI needs (no CORS upstream).
  - **Why a relay, not on-chain posting:** posting on chain would make every maker open a window and pay ~200k gas of calldata, which defeats the point. Orders are self-authenticating, so a relay can censor but can't forge. Anyone can run one, and fills are verified on chain anyway.
- `apps/solver`:
  - **Main loop:** poll orders, compute the decayed price each block, and compare it with the MiniAMM quote minus gas. Fill when profitable, optionally via `fillBatch`.
  - **Window manager:** opens a window with `allowedTargets=[Settlement, MiniAMM, qUSD, qETH]` (settlement for fills, the rest for approvals and AMM rebalancing) plus an explicit gas cap. It renews when blocks or txs fall below a threshold: pause, drain, reopen, wait, re-read the nonce, resume.
  - It handles nonces and retries, logs a structured feed to the relay, and supports N solvers (stretch: two competing).
- `apps/web`: Vite + React + wagmi/viem + RainbowKit with `qorexWallet`.
  - Screens: connect; faucet-mint test tokens; deposit; a create-order form showing the decay curve; sign via QoreX; a live order book with prices ticking down; a fills feed; balances; cancel and withdraw; an **Attack console**.
  - Dark design with a lattice motif. It talks only to the relay (reads and LCD proxy) and the EVM RPC.

## 3. Threat model (summary; full version → `docs/THREAT_MODEL.md`)

| Attacker | Can | Cannot |
|---|---|---|
| **Holds the maker's ECDSA key** and opens a window with it, or uses an open one | Anything the EOA itself holds (we say so plainly: funds outside Lattice are exposed). Deposit *more* into Lattice. Send any tx to Settlement | Withdraw, cancel, bump the epoch, forge an order, reprice or redirect a signed order. All of these need ML-DSA against the on-chain key. It also **cannot rotate or register a PQC key**: registration is one-shot and rotation needs ML-DSA — *to verify on testnet* |
| Holds a **solver's** ECDSA key | Spend that solver's own tokens and window budget. Fill orders at **signed** prices (at or above the decayed minimum) | Fill below the curve, touch maker balances otherwise, or fill after cancel, epoch bump or expiry |
| Malicious solver | Wait until the price is worst-for-the-maker (bounded by the signed floor). Race other solvers | Overfill, double-fill, or redirect proceeds (they go to the signed `recipient`) |
| Malicious relay | Censor or delay orders | Forge or alter them. Makers can post to another relay or fill via the CLI |
| Replay across chains or deployments | — | The message binds the EVM chain id, `address(this)` and the Cosmos chain id |
| Signature malleability | — | Order identity is `orderHash`; signature bytes are never a key |
| Griefing (cancel, front-run) | Front-run a fill with the same signed order, which only gives the maker an equal or better price | Cancel someone else's order without ML-DSA |
| Inactive precompile (mainnet today) | — | Every path fails closed (`PqcUnavailable`). Proven by test and by an eth_call against the mainnet RPC |
| Key rotation | — | All of a maker's cached approvals are invalidated automatically (`approvedKeyHash` mismatch). Outstanding orders need a re-signature |
| Fee-on-transfer or false-returning tokens | — | Balance-delta accounting and strict return checks |

Residual risks we document honestly: funds still in the EOA; the relay's liveness; the solver's timing advantage; a UI-level phishing prompt (QoreX shows the whole message); and test tokens and the AMM being demo-only.

## 4. Test plan

- **Foundry unit tests:** every function and every revert path, the decay table and rounding, exclusivity, partial fills, caching, key rotation invalidating the cache, `fillBatch`, and deposits of fee-on-transfer tokens.
- **Precompile stand-ins, a step beyond the workshop:**
  1. `MockPqcKeyStatus` holds programmable keys, registered and proven flags, and can rotate keys.
  2. `FfiPqcVerify`, an etched contract that calls `vm.ffi` to a Node verifier (`@noble/post-quantum`). The unit suite therefore checks **real ML-DSA-87 signatures** over bytes the Solidity code built itself.
  3. `FixturePqcVerify`, which accepts only (pk, msg, sig) triples from `test/fixtures/*.json` generated by the SDK. Fuzz and invariant runs use it, because it is fast and needs no ffi in the hot loop.
  4. An "empty" mode that returns `0x` to simulate mainnet.
- **Fuzz tests:** decay monotonicity and bounds; `buyOwed × sellAmount ≥ decayed × sellFill`; no fill below the curve at any `t`; partial-fill sums never exceed `sellAmount`.
- **Invariants:** `Σ internal balances[token] == token.balanceOf(settlement)`; a cancelled order or an order with a stale epoch is never filled again; a withdraw nonce is used at most once; `filledSell ≤ sellAmount`.
- **Cross-language test:** TS-built messages and hashes equal the Solidity views byte for byte.
- **Testnet E2E** (`scripts/e2e.ts`): deploy, mint, deposit, sign, the solver fills, a partial fill, cancel, withdraw. All tx hashes go to `deployments/9800.json`.
- **Attack script** (`scripts/attack.ts`), using the maker's ECDSA key with an open window, shows each of these refused **on chain** with a real tx and a revert reason:
  - withdrawing the internal balance
  - forging an order
  - replaying a filled order
  - tampering with the price or recipient
  - cancelling, and bumping the epoch
  - replaying against deployment #2
  - a stolen solver key trying to fill below the curve

  It then shows an honest fill succeeding.
- **CI** (GitHub Actions): `forge fmt --check`, `forge test` (ffi suite + fixtures), `pnpm typecheck`, `lint`, `build`, gitleaks.

## 5. Workstreams and timeline

Now: Sat 28 Nov, about 23:00 UTC. Feature freeze: **Tue 1 Dec 18:00**. Submission ready: **Wed 2 Dec 18:00**. Hard deadline: Wed 2 Dec 23:59.

| WS | Owner | Depends on | Window | Output |
|---|---|---|---|---|
| W0 | me | approval | Sun 00:00–02:00 | Monorepo skeleton, CI, message-spec fixtures. R8 spike finishes once funded |
| W1 Contracts | agent (worktree) | W0 spec | Sun → Sun 16:00 first complete draft; Mon hardening | Settlement, libs, mocks, AMM, full test suite |
| W2 SDK + CLI | agent (worktree) | W0 spec | Sun → Mon 12:00 | `ebb-sdk`, CLI, window manager, fixture generator |
| Stage-1 audit | Leo pastes, I triage | W1 draft | **Sun ~17:00 (free daily audit)** | `docs/audit/stage1-*.pdf` + findings table |
| W3 Solver + relay | agent | W2 core | Mon 00:00 → Tue 12:00 | Relay, solver, scoped-window loop |
| W4 Frontend | agent | W2 types; relay API stub | Sun 12:00 → Tue 18:00 | Web app + Attack console |
| W5 Attack + E2E | agent | deploy | Mon 18:00 → Tue 18:00 | `e2e.ts`, `attack.ts`, recorded results |
| Deploy | me | W1 green + stage-1 fixes | **Mon ~20:00**; final redeploy Tue after stage 2 | `deployments/9800.json` |
| W7 Reviewer | fresh agent | W1 draft + fixes | Mon 12:00–20:00 | Security review, fed back before stage 2 |
| Stage-2 audit | Leo pastes | final contract | **Tue morning** (a new UTC day = free) | stage-2 report |
| W6 Docs + submission | agent, continuously | all | Mon → Wed 12:00 | README, THREAT_MODEL, AUDIT, AI_USAGE, featured image, video script and shot list |
| Dry run | fresh agent | all | Wed 06:00–12:00 | fresh-clone check that only follows the README |
| **Buffer** | — | — | Wed 12:00–23:59 | ~12 h |

Critical path: spec → contracts → stage-1 → fixes → deploy → E2E/attack → stage-2 → video. Stretch items (CoW-style direct matching, two competing solvers, a leaderboard, a JIT callback) only after the E2E is green on Tue.

## 6. Risks and fallbacks

| Risk | Fallback |
|---|---|
| QoreX `signArbitrary` doesn't do ML-DSA, or encodes the data differently | Adapt `SignedMessage.sol` to the real encoding. If there's no ML-DSA at all: an in-browser **dedicated trading account** (a fresh unified account generated in the page, encrypted in IndexedDB with a password via scrypt + AES-GCM, its PQC key registered on chain, funded by QoreX deposits "on behalf of" it, and withdrawals signed to the main wallet). The user's main mnemonic never touches the page. Plus the CLI |
| `allowedTargets` not enforced, or the chain is too old | Use a tiny budgeted window and document it (the workshop does the same) |
| The window budget drains mid-batch | Pre-check the budget against `gasLimit×maxFee`, use tight gas caps, renew below 20% |
| ffi in CI (Windows/Ubuntu) is flaky | Fixture-only mode in CI; the ffi suite runs locally and its output is attached |
| QCAI audit is down or rate-limited | Pay 150 test QOR for an extra run, or run an earlier UTC day. If it's fully down, keep screenshots plus our own reviewer report and say so in AUDIT.md |
| RPC 403s and Cloudflare | Set a browser UA in every client |
| A 128 KB RPC body limit for `fillBatch` | ≤20 orders per batch (≈5 KB each) |
| Plinth makes judges see us as derivative | Lead with the Dutch auction, wallet-native signing, the caching/rotation design and the attack console. State the comparison openly in the README |
| Running out of time | Cut, in order: JIT callback, competing solvers, `fillBatch`, partial fills (keep full fills only) |

## 7. What Leo must do by hand (batched)

**Tonight or Sunday morning (≈20 min, one sitting):**
1. Confirm you're registered at build.qorechain.io/register (GitHub + X + QoreX testnet address).
2. **In Chrome** (the research agent's browser session was Edge), install **QoreX 0.4.5**, create or import an "Ethereum (coin 60)" testnet account, and send one tiny tx so its ML-DSA key registers.
3. Dashboard → Faucet (sign in) and claim to **`qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5`** (spike/deployer, throwaway). The faucet allows one claim per address per 24 h per account, so the solver and maker test accounts get funded by transfers from this one.
4. **The `signArbitrary` probe:** on any https page, open the console and paste the snippet I'll give you (it calls `window.qorex.native.signArbitrary("qorechain-diana", <your qor1>, "Lattice probe v1")`). Approve it in QoreX, then paste the JSON output back here. This locks the message encoding.

**Sunday ~17:00 UTC:** paste the flattened contract into the AI Audit (stage 1), export the PDF and drop it in `docs/audit/`. **Tuesday morning:** stage 2.
**Wednesday:** record the voice-over (optional), review the package, and give final approval. You submit the form, or I do it in your browser on your word.

## 8. Decisions needed from you now
1. **Go / changes** on this plan.
2. **Name** (see chat).
3. Hosting the demo: a local-only demo for the video (default), or a public relay plus frontend (e.g. Fly.io and Vercel; needs your accounts)?
