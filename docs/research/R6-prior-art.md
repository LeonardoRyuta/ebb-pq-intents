# R6: Prior art for intents settlement (UniswapX, CoW Protocol, 1inch Fusion, Permit2)

Status: research note, 2026-11-28. Author: research agent R6.
Scope: design lessons for the Lattice settlement contract on QoreChain's EVM lane. Lattice uses ML-DSA-87 maker signatures (about 4.6 KB each, verified by a precompile costing about 85-90k gas), internal maker balances, and Dutch-auction orders that solvers fill.

> **Licensing note.** UniswapX is GPL-2.0-or-later, CoW Protocol `contracts` is LGPL-3.0-or-later, the 1inch Limit Order Protocol and settlement code is published under MIT or BUSL depending on the repo and version, and Permit2 is MIT. This note takes **design concepts only**, described in our own words. It contains no code from those repos. Lattice code must be written from this description and from the EIP and FIPS specs, never pasted from them.

---

## 0. TL;DR recommendations

- **Order struct.** Split `endTime` (when decay stops) from `deadline` (when the order expires), and require `deadline >= endTime`. Add an exclusive filler with an exclusivity end time and an override in basis points, a `partiallyFillable` flag plus a `minFillSellAmount`, a per-maker `epoch`, a random `salt` (in place of a sequential nonce), and an optional `appData` hash. Use bounded integer widths (`uint128` for amounts, `uint40` for times) so the decay math cannot overflow.
- **Decay.** Use linear decay of the *required buy amount*, computed as start minus `floor(diff * elapsed / duration)`. This rounds the requirement **up**, in the maker's favour. Check "at or after end" first and "at or before start" next, so `start == end` never divides by zero.
- **Nonces and cancels.** Keep one state slot per order hash, `orderState[orderHash] = {filledSell:uint128, cancelled:bool, sigVerified:bool}`. Keep one monotonic counter per maker, `makerEpoch[maker]`, that is bumped by cancel-all **and automatically by key rotation**. A cancel message signs an **array** of order hashes, so one ML-DSA verify cancels N orders. Cancel and set-epoch messages are idempotent and so need no replay nonce. Withdraw is not idempotent and so carries a sequential withdraw nonce.
- **Signature caching.** Yes, cache. Verify ML-DSA once per order hash, set `sigVerified` in the same slot that the first fill writes anyway, and let later partial fills skip the signature and its 4.6 KB of calldata. This is safe *provided that* the epoch, deadline, cancel and fill checks still run on every fill, and that key rotation bumps the epoch. Also expose a CoW-style `preApprove(order, sig)` that verifies without filling.
- **Callbacks.** Use checks, then effects (debit the maker, record the fill), then an optimistic payout, then a callback **to `msg.sender` only**, then a balance-delta check of what was received. Take one global reentrancy lock over every external entrypoint. Never let a fill make arbitrary external calls from the contract that holds user approvals.

---

## 1. What the prior art does (concept summaries)

### 1.1 UniswapX
- **Reactors.** Each order type (Dutch, exclusive Dutch, V2 cosigned Dutch, V3 block-based Dutch, and priority orders) has its own reactor contract. A reactor (a) resolves a signed order into concrete input and output amounts at the current time, (b) validates it, (c) pulls the swapper's input through Permit2 with the order passed as *witness* data, (d) optionally calls the filler back, and (e) pulls the outputs from the filler to the recipients.
- **Entrypoints.** There are three: single execute, batch execute, and "with callback" variants. The callback always goes to `msg.sender` (the filler's executor contract), never to an address named in calldata.
- **Order info.** It carries the reactor address, swapper, nonce, deadline, and an optional extra validation contract plus its data. Decay fields (`decayStartTime`, `decayEndTime`) are separate from `deadline`. The exclusive Dutch reactor rejects an order whose deadline falls before its decay end time.
- **Exclusivity.** An exclusive filler gets a window that, in the V1 exclusive Dutch order, ends at the decay start time. Other fillers may still fill during the window if the order sets `exclusivityOverrideBps > 0`, but they must pay the swapper that many extra basis points. With `overrideBps == 0` the exclusivity is strict.
- **Decay library.** It is linear. Checks run in this order: equal amounts return immediately; a window with end not after start reverts; at or after the end returns the end amount; at or before the start returns the start amount; otherwise it interpolates. The interpolated delta is rounded **down**, so the result always rounds toward the *start* value. For decaying outputs that means rounding up, in the swapper's favour.
- **Single-sided decay.** The exclusive Dutch reactor forbids input and outputs from decaying at the same time.
- **V2 cosigner.** An off-chain cosigner, chosen by RFQ, signs the exclusivity and timing parameters plus price *overrides*. Overrides may only *improve* the swapper's amounts, so a compromised cosigner can only reshuffle exclusivity and cannot hurt the price.
- **V3 and priority orders.** V3 decays by **block number**, with non-linear piecewise curves and a gas-price adjustment. Priority orders on OP-stack chains scale the price by the priority fee the filler pays.

### 1.2 Permit2
- **SignatureTransfer.** Nonces are *unordered*. A 256-bit nonce splits into a word index (high 248 bits) and a bit position (low 8 bits). Spending a nonce flips one bit, and the owner can invalidate a whole word with an arbitrary mask in one transaction (up to 256 nonces).
- **AllowanceTransfer.** Nonces are *ordered*, one counter per (owner, token, spender). The owner may jump the counter forward to invalidate many pending permits at once.
- **Witness transfers.** The signature covers the permit **and** an extra struct (for example, the UniswapX order) through an EIP-712 type string. One signature then authorizes both the token pull and the business intent, and neither can be replayed without the other.
- **Domain separator.** It is cached but recomputed if `block.chainid` changes (fork safety).

### 1.3 CoW Protocol (GPv2)
- **Order fields.** Sell and buy token, receiver, sell and buy amount, `validTo` (a single uint32 expiry), an `appData` bytes32 (a hash of off-chain metadata, which keeps dynamic data out of the signed struct), a fee amount, a kind (sell or buy), `partiallyFillable`, and the sell-side and buy-side balance source (ERC20, external Vault, or internal Vault).
- **Order UID.** It is 56 bytes: the order's EIP-712 digest, the owner address, and `validTo`. The owner and expiry can be read from the UID without a signature. State is keyed by the UID, **not** by signature bytes.
- **Fill and cancel state.** `filledAmount[uid]` is a running total in the order's "kind" units. On-chain cancellation sets it to the maximum value, and only the owner, decoded from the UID, can do that. There is no nonce at all. Uniqueness comes from the digest, so two identical orders are the same order.
- **Signing schemes.** EIP-712, eth_sign, EIP-1271 (smart contract wallets), and **pre-sign**. In pre-sign, the owner sends an on-chain transaction that marks a UID as approved, after which it can be filled with no signature bytes. This is the direct prior art for Lattice's "verify once, cache approved" idea.
- **Batch settlement.** Uniform clearing prices per token per batch. Trades are checked against each order's limit price. Solver *interactions* run in three phases (pre, intra, post). User allowances sit on a separate **vault relayer**, which only the settlement contract may call, so arbitrary solver interactions can never spend user approvals.
- **Partial-fill rounding.**
  - Sell order: the executed sell amount is given, and the buy amount is computed with **ceiling** division (the user receives at least the pro-rata amount).
  - Buy order: the executed buy amount is given, and the sell amount is computed with **floor** division (the user pays at most the pro-rata amount).
  - The fee is pro-rated with floor division.
  - The new filled total is checked against the order amount before it is stored.
- **Solver competition.** Solvers are whitelisted and bonded. Slashing is off-chain through governance, and an off-chain auction picks the winning solution.

### 1.4 1inch Fusion and the Limit Order Protocol v4
- **Resolvers.** Fills are done by whitelisted, staked resolvers. Each resolver gets a *staggered* start time, so higher-ranked resolvers can fill earlier. This is soft exclusivity that degrades gracefully, with no hard single exclusive filler.
- **Auction curve.** Defined by a start time, a duration, an initial rate bump, and up to several piecewise-linear `(bump, timeDelta)` points that end at zero bump. Before the start the initial bump applies, and after the end the bump is zero.
  - Taking amounts are scaled up and rounded **up**, in the maker's favour.
- **Gas bump.** The auction bump is reduced by an estimate of gas cost: a gas-bump estimate scaled by the current `basefee` relative to a gas-price estimate, floored at zero. When gas is expensive the effective price moves toward the floor sooner, so resolvers stay profitable without the maker having to set a deliberately bad curve.
- **MakerTraits.** One packed word holds the allowed sender (a private order), expiration, a nonce or epoch, a series, and flags: no partial fills, allow multiple fills, pre and post interaction, the epoch manager check, has extension, use Permit2, and unwrap WETH.
- **Extensions.** Pre and post interactions, custom getters for dynamic amounts, and predicates (arbitrary view-call conditions). The extension bytes are bound to the order because the low bits of `salt` must equal a hash of the extension. Dynamic data is committed by hash, never packed raw.
- **Invalidators.**
  - A bit invalidator (a nonce bitmap, Permit2-style) for single-fill orders.
  - A remaining invalidator keyed by order hash for partially fillable orders. It stores remaining plus one, so zero means untouched.
  - A per-(maker, series) **epoch** for mass cancellation. Bumping the epoch kills every order of that series in one transaction.

### 1.5 Adjacent prior art
- **Seaport bulk orders.** A maker signs one EIP-712 digest over a Merkle root of up to 2^24 orders, and each fill supplies a Merkle proof. This is highly relevant when each signature costs about 90k gas and 4.6 KB.
- **Uniswap v4 flash accounting.** Per-transaction deltas are kept in transient storage (EIP-1153), and only net balances must be settled by the end of the lock. This is a good model for multi-order fills over internal balances.

---

## 2. Order struct: fields worth adding

The starting point is `{maker, sellToken, sellAmount, buyToken, startBuyAmount, endBuyAmount, startTime, endTime, nonce, recipient}`.

Recommended v1 struct, in the order we would declare it in the EIP-712 type. The widths are chosen so the math stays safe.

| Field | Type | Why | Prior art |
|---|---|---|---|
| `maker` | address | The Lattice PQ account ID (the registry maps it to an ML-DSA public key). | all |
| `sellToken` | address | | all |
| `buyToken` | address | | all |
| `recipient` | address | `0` means maker. It lets an order pay out to a cold address or to another internal-balance owner. | CoW receiver, UniswapX output recipient |
| `sellAmount` | uint128 | Total sell amount, in sell units. All partial-fill accounting uses these units. | CoW sell orders |
| `startBuyAmount` | uint128 | Best (highest) buy requirement. Must be `>= endBuyAmount`. | UniswapX / 1inch |
| `endBuyAmount` | uint128 | The maker's reserve, the worst acceptable amount. | UniswapX |
| `startTime` | uint40 | Decay begins. Before it, the price is `startBuyAmount`. | UniswapX decayStartTime |
| `endTime` | uint40 | Decay ends. From then on, the price is `endBuyAmount`. | UniswapX decayEndTime |
| `deadline` | uint40 | **Expiry, separate from `endTime`.** Require `deadline >= endTime`. Between the two, the order is fillable at the reserve price. A short deadline is also the cheapest form of cancellation (no ML-DSA signature needed). | UniswapX deadline, CoW validTo |
| `exclusiveFiller` | address | `0` means open. This is the RFQ winner. | UniswapX |
| `exclusivityEndTime` | uint40 | Kept explicit and *independent* of `startTime`, because UniswapX V1 coupling it to decay start turned out to be limiting, and V2 moved it to cosigner data. Require `<= deadline`. | UniswapX V1/V2 |
| `exclusivityOverrideBps` | uint16 | `0` means strict exclusivity. A value `> 0` lets anyone fill during the window by paying the maker that many extra bps. This protects liveness when the exclusive filler fails to show up. | UniswapX |
| `partiallyFillable` | bool | Fill-or-kill versus partial. | CoW, 1inch flags |
| `minFillSellAmount` | uint128 | The smallest fill allowed, except for the final remainder. It prevents dust-griefing and rounding exploitation. Ignored when not partially fillable. | (gap in prior art; 1inch relies on off-chain rules) |
| `epoch` | uint32 | Must equal `makerEpoch[maker]` at fill time. Gives cancel-all and key-rotation invalidation. | 1inch epoch/series, Permit2 ordered-nonce jump |
| `salt` | uint256 | Random uniqueness so identical orders differ. It replaces the sequential `nonce`, because state is keyed by order hash rather than by nonce (see §4). | CoW (none), 1inch salt |
| `appData` | bytes32 | Optional hash of off-chain metadata (referrer, UI, hook config). Commit to dynamic data by hash only. | CoW appData, 1inch extension hash |

**Not in the struct:**
- `chainId` and the settlement address go in the EIP-712 domain (`verifyingContract`). UniswapX needs `reactor` inside the order only because the signature's domain is Permit2's. Lattice signs under its own domain, so the domain covers it.
- There is no `feeAmount`. Protocol fees should be a contract parameter, with a cap the maker can bound through `endBuyAmount`.

**Dropped or deferred:**
- Multi-output orders (UniswapX outputs[]).
- Buy-kind orders. Supporting only "exact-sell" keeps rounding one-directional and simple. Add buy orders later with the CoW rounding rules mirrored.
- Arbitrary pre and post hooks (1inch extensions). Each one is a reentrancy and griefing surface. If we add them later, reach them through an `appData`-committed allowlisted hook.

**Bulk orders.** Add a sibling signed type, `OrderBatch { bytes32 merkleRoot; uint40 deadline; uint32 epoch; }` (Seaport-style). One ML-DSA verify then authorizes up to 2^k orders, and each fill supplies `order + proof`. This is the single biggest gas lever available to market makers.

---

## 3. Decay math

Definitions: `S = startBuyAmount`, `E = endBuyAmount`, `t0 = startTime`, `t1 = endTime`, `t = block.timestamp`. All are unsigned. The struct is validated with `S >= E` and `t1 >= t0`, plus `deadline >= t1`.

The required total buy amount at time `t`:

```
if t >= t1:            req = E                     // also covers t0 == t1 (no division)
elif t <= t0:          req = S
else:                  req = S - floor((S - E) * (t - t0) / (t1 - t0))
```

- **Rounding direction.** `req` is a *minimum the solver must deliver*, so rounding must make it larger. Subtracting a floored delta from `S` rounds `req` **up**, which favours the maker. This matches the UniswapX "round toward the start value" convention and the 1inch convention of rounding taking amounts up. Never compute `E + floor((S-E)*(t1-t)/(t1-t0))`: that rounds the same way mathematically, but it is a second formula that is easy to get subtly wrong, so use one formula only.
- **Order of checks.** Check `t >= t1` *first*. Then `t0 == t1` falls into the first branch for any `t >= t0` and into the second branch for `t < t0`, so the division `(t1 - t0)` only runs when `t0 < t < t1`, which means the divisor is at least 1.
  - UniswapX instead reverts on `end <= start` unless the amounts are equal. Either is fine, but pick one and test it.
  - We recommend allowing `t0 == t1`: it is a valid fixed-price limit order ("step function").
- **Before start.** Filling before `startTime` is allowed at the best price `S`, matching UniswapX and 1inch. If makers want a not-before time, that is a separate field. We do not add it in v1.
- **After end.** The price stays at `E` until `deadline`.
- **Overflow.** With `S, E <= 2^128 - 1` and timestamps of `uint40`, `(S - E) * (t - t0) < 2^128 * 2^40 = 2^168`, which fits easily in uint256. A full-precision `mulDiv` is not needed. Validate `S >= E` at the *start* of resolution, because an unchecked `S - E` with `E > S` would underflow. Solidity 0.8's checked arithmetic reverts, but that revert should be an explicit, named error. Store or validate amounts as `uint128` in the typed struct, so the signed data itself enforces the bound.
- **Partial-fill price.** For a fill of `x` sell units: `buyDue = ceil(x * req / sellAmount)`. Both factors fit in 128 bits, so the product fits in 256. Use ceiling division, `(a + b - 1) / b` with `b >= 1`, or `mulDivUp`. The maker's effective price is then never worse than the curve.
- **Exclusivity override.** `buyDue = ceil(buyDue * (10_000 + overrideBps) / 10_000)` when a non-exclusive filler fills before `exclusivityEndTime`. Rounding up again favours the maker.
- **Gas bump (optional, 1inch-style).** Do not put basefee-dependent pricing in v1. It adds a second input that validators can influence, and it complicates off-chain quoting. Revisit it if QoreChain fees prove volatile. If it is added, it may only move `req` toward `E`, and never below `E`.
- **Granularity.** If QoreChain block times are coarse or proposer-chosen, consider decaying on `block.number` (UniswapX V3 does this on Arbitrum). Decide after we know QoreChain's timestamp rules (see §7, "Decay manipulation").

**Test vectors to write.** Cover `t = t0-1, t0, t0+1, t1-1, t1, t1+1`; `t0 == t1`; `S == E`; `S = 2^128-1, E = 0` with a maximum duration; `S - E = 1` with a long duration (rounding must keep `req = S` until the very end); and partial fills of 1 wei.

---

## 4. Nonce schemes

| Scheme | Per-order cost | Cancel granularity | Works with partial fills | Notes |
|---|---|---|---|---|
| **Bitmap** (Permit2 SignatureTransfer, 1inch BitInvalidator) | One bit. The first use in a word is a cold SSTORE, and later uses in the same word are warm. | One message can flip up to 256 bits in a word. | **No.** A bit is binary, so partial orders still need a per-hash remaining counter (1inch keeps both). | The maker must manage nonce allocation, and collisions across devices are a real UX bug. |
| **Used-hash / filled-amount mapping** (CoW filledAmount, 1inch RemainingInvalidator) | One slot per order. A new slot is about 20k gas. | One order per entry, but one *message* can carry an array of hashes. | **Yes.** It is the natural home of `filledSell`. | No nonce management. State lives where fills already write. |
| **Per-maker counter / epoch** (Permit2 AllowanceTransfer, 1inch epoch) | Zero per order: one SLOAD per fill. | Everything at once. | Yes (orthogonal). | The cheapest mass cancel. Sequential *ordered* nonces would serialize orders and are wrong for a DEX. Use the counter only as a cancel-all epoch. |

### What changes when every cancel needs an ML-DSA signature
- **Cost structure.** The dominant cost of a cancel is now the **signature**, not the storage: about 90k gas to verify, plus about 4.6 KB of calldata (≈ 74k gas at 16 gas per byte, and potentially more under EIP-7623-style floor pricing if QoreChain adopts it). Storage writes (5-20k each) are second-order. So the design goal is **maximum invalidation per signature**, not minimum storage per order. The 256-orders-per-SSTORE advantage of a bitmap matters much less here than it does on Ethereum with cheap ECDSA.
- **Key rotation.** It already invalidates every outstanding order whose signature no longer verifies under the new key. That only holds for the *uncached* path, though. With the signature cache (§8), rotation **must** also bump the epoch, or cached orders survive rotation. The fix is to make rotation bump `makerEpoch` atomically, which gives one unified invalidation mechanism.
- **Idempotent messages need no replay nonce.**
  - `Cancel{maker, orderHashes[], deadline}` only *sets* cancelled flags, so replaying it is a no-op.
  - `SetEpoch{maker, newEpoch}` requires `newEpoch > current`, so a replay is either a no-op or reverts.
  - Neither message needs its own nonce. Both need typed-data domain separation (§7).
  - `Withdraw{maker, token, amount, to, withdrawNonce, deadline}` is **not** idempotent, so it uses a sequential per-maker `withdrawNonce`. Withdrawals are rare and naturally serial, so ordering is acceptable there.
- **Free cancels.** Short deadlines plus re-quoting through the off-chain order book cost no signature on chain. This should be the UI default, with orders living minutes and not days. On-chain cancel becomes the safety net, not the normal path.

### Recommendation
Use a **hash-keyed state slot plus a per-maker epoch. No bitmap.**

```
orderState[orderHash] -> packed { uint128 filledSell; bool cancelled; bool sigVerified; /* spare bits */ }
makerEpoch[maker]     -> uint32   // bumped by setEpoch(sig) and by rotateKey(sig), monotonic
withdrawNonce[maker]  -> uint64
```

- A fill requires `!cancelled`, `order.epoch == makerEpoch[maker]`, `t <= deadline`, `filledSell + x <= sellAmount`, and a valid signature (or `sigVerified`).
- Targeted cancel uses one signature for N hashes: `N × ~5-20k` storage plus one verify.
- Optional cheaper "panic" path: a maker may register, with one ML-DSA signature, a **cancel-only delegate** (for example, a classical EOA or a hot key) that may call `setEpoch` and `cancel` without ML-DSA. A quantum attacker who breaks that delegate can only *cancel* orders, which is griefing and not theft. That trade-off is worth offering as opt-in, and it must never extend to withdraw or fill rights.

**Why not a bitmap.** It only helps fill-or-kill orders. It forces nonce allocation onto every client and device. It still needs a hash mapping for partial fills. And its storage savings are dwarfed by the ML-DSA cost of the cancel message. The epoch covers the "cancel a whole set" use case better.

---

## 5. Filler callbacks and JIT liquidity

### Pitfalls seen in prior art
1. **Arbitrary call targets.** If a fill accepts `(target, calldata)` and calls it from the contract that holds user ERC-20 approvals, an attacker sets `target = token` and calls `transferFrom(victim, attacker, …)`.
   - CoW's answer was the **vault relayer** split.
   - UniswapX's answer was **callback to `msg.sender` only**.
   - Past solver and resolver exploits have come from solver-owned executor contracts that accepted unauthenticated callbacks or arbitrary calldata. Examples are the 2023 CoW solver incident and the 2025 exploit of legacy 1inch Fusion v1 resolver contracts (details from public post-mortems, not re-verified here).
2. **Reentrancy during the callback.** The filler's code runs mid-settlement. It could:
   - re-enter `fill` for the same order before its filled amount is written (overfill);
   - re-enter `withdraw` for a maker or for itself while the accounting is half-applied;
   - exploit *read-only reentrancy*, where other protocols reading Lattice's internal balance view mid-fill see a debited maker without the credited recipient.
3. **Executor griefing.** Solver executor contracts must check both that `msg.sender == Lattice` *and* that the fill was started by the solver's own EOA or allowlist. Otherwise anyone can call `fill` with the solver's executor as the filler, make it pay out using its inventory, and take the difference.
4. **Expensive failure after the signature check.** If cheap checks run *after* the 90k verify, a raced solver wastes about 160k+ gas. Order the checks cheapest first.
5. **Fee-on-transfer or rebasing tokens** in the "pull outputs" step deliver less than the accounted amount (§7).

### Safe ordering (per order, single fill)
1. **Global reentrancy lock** over *all* state-changing entrypoints: deposit, withdraw, fill, batchFill, cancel, setEpoch, rotateKey. Use a transient-storage lock (EIP-1153) if QoreChain's EVM supports it, and a storage lock otherwise.
2. **Cheap checks first:**
   - deadline;
   - epoch;
   - cancelled;
   - remaining amount and `minFillSellAmount`;
   - exclusivity;
   - token sanity;
   - `S >= E` and the time-window validity.
3. **Signature check:** if `!sigVerified`, recompute `orderHash` from the struct, ML-DSA-verify the signature against the registry key, and set `sigVerified` (§8).
4. **Compute amounts:** `req(t)`, then `buyDue = ceil(x * req / sellAmount)`, plus any override bps.
5. **Effects:** `filledSell += x`, debit `balance[maker][sellToken] -= x` (reverting if insufficient), and emit the event.
6. **Optimistic payout of the sell side to the filler.** This is either an internal credit `balance[filler][sellToken] += x` or an external transfer to the filler's chosen address.
7. **Callback, only if requested and only to `msg.sender`:** `ILatticeFiller(msg.sender).latticeCallback(orderHashes, amounts, data)`.
8. **Collect the buy side and *measure*.** Either debit `balance[filler][buyToken] -= buyDue` (the internal-balance route, with no token transfer and no FoT issues), or `transferFrom(filler, …)` and require that the **balance delta** of Lattice is `>= buyDue`. Then credit `balance[recipient][buyToken] += buyDue`, or transfer out.
9. Release the lock.

This order puts every state write before every external call, so it follows checks-effects-interactions. The only external calls are the optional callback and token transfers, and both are protected by the lock and by post-verification of the delta.

### Prefer internal-balance flash accounting over callbacks
Because Lattice already has internal balances, the solver can be settled in **net deltas** (Uniswap v4 style):
- Within one `batchFill`, accumulate per-(account, token) deltas in transient storage.
- Allow the filler's balances to go temporarily negative.
- Require at the end that every non-filler delta is non-negative and that the filler's net position is covered by its internal balance or by tokens pulled in its callback.

Solvers holding inventory inside Lattice then need **no callback at all**, which is the safest path. The callback remains for JIT liquidity from external AMMs.

---

## 6. Partial fills: accounting and rounding pitfalls

1. **One unit of account.** Track `filledSell` in sell units only (CoW tracks in "kind" units). Never track both sell and buy, or the two will drift through rounding.
2. **Rounding direction.** `buyDue = ceil(x * req(t) / sellAmount)`. Flooring would let a solver split a fill into many tiny pieces that each round in its favour. At the extreme, a 1-wei fill could receive 1 wei of sell for 0 buy, and the solver could drain the order through dust fills. CoW rounds the user's received amount up for sell orders for the same reason.
3. **Dust remainder.** After fills, a remainder smaller than anyone's gas break-even sits forever and pins the maker's balance. Enforce `x >= minFillSellAmount || x == remaining`, and let the final fill take the remainder exactly.
4. **Fill-or-kill orders.** `!partiallyFillable` requires `x == sellAmount` and `filledSell == 0`.
5. **Requested versus actual fill.** Under contention (two solvers racing), "fill exactly x, otherwise revert" wastes gas. Offer "fill up to x, at least minX": the contract clamps to `remaining`, and the solver states its own minimum. The price per unit only improves for the solver over time, so the solver needs no price slippage guard, only a size guard.
6. **Decay across partial fills.** Each fill uses `req(t)` at its own timestamp, so later fills pay less per unit. That is correct, and it is the maker's chosen curve. Do *not* "lock in" the price at first fill.
7. **Maker balance shortfall.** The maker can withdraw or overcommit its balance across orders. A fill debits the balance and reverts on shortfall. Do not auto-clamp to the available balance, because doing so silently changes the order's semantics. Solvers simulate before sending.
8. **Overflow.** `x * req` with both at most 2^128 fits in uint256. Validate `filledSell + x <= sellAmount` with checked math before writing.
9. **Exclusivity and partials.** Decide whether exclusivity applies per fill (by time) or per order. Use per fill by time, which is simplest and matches UniswapX.
10. **Events.** Emit `(orderHash, filler, x, buyDue, filledSellAfter)` so indexers can reconstruct state without reading storage.

---

## 7. Known attack classes and mitigations

| Attack | How it works | Mitigation in Lattice |
|---|---|---|
| **Cross-chain and cross-contract replay** | The same signed order is valid on another chain, a fork, or a second deployment. | EIP-712 domain with `name`, `version`, `chainId`, `verifyingContract`. Recompute the domain separator if `block.chainid` changes (Permit2 pattern). Bump `version` on any struct change. |
| **Cross-type replay** | A signature over a `Withdraw` digest is accepted as an `Order` or a `Cancel`. | A distinct EIP-712 typehash per message type, plus a **distinct ML-DSA context string per type** (FIPS 204 `ctx`, for example `"LATTICE/v1/ORDER"`). |
| **Cross-lane and cross-protocol replay (PQ-specific)** | QoreChain users may use the same ML-DSA key on the native (non-EVM) lane, or in other dApps that sign raw 32-byte digests. | A mandatory, Lattice-specific ML-DSA `ctx`. Never sign a bare digest with an empty `ctx`. Confirm that the precompile exposes `ctx`, and if it does not, prepend a fixed domain tag to the message inside the precompile input. Coordinate with QoreChain on their native transaction-signing prefix. |
| **Signature malleability** | ECDSA high-s and low-s give two valid signatures. Anything keyed on signature bytes can be double-used. | Key **all** state on `orderHash`, never on the signature (CoW UID principle). ML-DSA is designed for strong unforgeability, but *hedged* signing produces many valid signatures per message by design, so signature uniqueness can never be assumed. Make sure the precompile enforces FIPS 204 strict decoding (hint-vector canonicality, `z` norm bound, exact lengths). Test with ACVP and Wycheproof-style ML-DSA vectors, including malformed ones. |
| **Order-hash collisions from `abi.encodePacked`** | Packing adjacent dynamic types (`string`, `bytes`, arrays) is ambiguous, so `("ab","c") == ("a","bc")`. | Hash with EIP-712 `abi.encode` of fixed-size fields. The v1 struct is entirely static. Commit any dynamic data by `keccak256` hash (`appData`), and do the same for Merkle-bulk leaves (abi.encode, with leaf and node domain-separated to block second-preimage tricks). |
| **Fee-on-transfer, rebasing, and hook tokens** | A deposit credits `amount` but the contract received less. Rebasing tokens drift away from internal balances. ERC-777 hooks re-enter. | Credit deposits by **balance delta**. Measure the delta on external pulls in fills. Use a token allowlist in v1 (or at least block known rebasing tokens, and recommend wrapped versions). The global reentrancy lock covers hooks. |
| **Fill front-running and solver racing** | A copied or competing fill lands first, and the loser pays for 4.6 KB of calldata plus the verify. | Do cheap checks before the verify. Use exclusivity windows. Use "fill up to x" clamping. Use the signature cache (later fills carry no signature). Use a private or ordered submission lane if QoreChain offers one. Front-running does not hurt the maker: any fill pays at least the curve. |
| **Maker griefing of solvers** | The maker watches the mempool and withdraws, cancels, or bumps the epoch just before a solver's fill lands, so the solver pays for a revert. Internal balances make this cheap to aim. | Note that the attack costs the maker its own ML-DSA verify (≈90k+), so the economics roughly balance. Optionally add a **withdrawal delay** (a request, then a claim after N blocks, with withdrawals pending first excluded from fillable balance) so solvers can trust a balance they simulated. Track maker reputation off-chain. Decide v1 based on product UX. |
| **Solver griefing of makers** | An exclusive filler wins the RFQ and never fills. A solver dust-fills to fragment the order. | Short exclusivity windows plus `exclusivityOverrideBps > 0`. `minFillSellAmount`. Off-chain solver bonding and reputation (CoW / 1inch). |
| **Decay manipulation by timestamp** | The block proposer, or a colluding solver, pushes `block.timestamp` forward, which lowers `req(t)` (worse for the maker). Under CometBFT-style BFT time or proposer-based timestamps, the proposer has bounded influence. | Makers set `endBuyAmount` as a true reserve. Keep decay steps small relative to the allowed timestamp drift. Consider decaying on `block.number` (UniswapX V3). **Open question:** what are QoreChain's timestamp validity rules (the drift bound, and monotonicity)? |
| **Callback and executor abuse** | See §5. | Callback only to `msg.sender`. Never arbitrary targets from the approval-holding contract. Solvers' executors authenticate their initiator. |
| **Cosigner trust (if we copy UniswapX V2)** | An ECDSA cosigner reintroduces classical crypto into the signing path. | Cosigner overrides may only *improve* the maker's terms, so a broken cosigner can steer exclusivity but cannot steal. Better still, avoid a cosigner in v1 and let the maker sign exclusivity directly after RFQ. |
| **Upgrade and verification drift** | A proxy upgrade changes hashing or verification while cached `sigVerified` entries persist. | Changing the struct, hash, or verification rules requires a `version` bump in the domain, which makes old hashes unfillable. Never reuse an `orderState` mapping across semantic versions. |

---

## 8. Batch fills and signature caching

### Can one transaction fill several orders?
Yes, with `batchFill(Fill[] fills, bytes callbackData)`, as in UniswapX's batch execute and CoW's batch `settle`.

**What batching amortizes:**
- the 21k base transaction cost;
- the cold access of token contracts and filler balances;
- one callback, in place of N;
- one lock acquisition.

With internal balances, batching also enables CoW-style **coincidence of wants**: maker A (sells X, wants Y) and maker B (sells Y, wants X) are netted against each other inside Lattice, with no external liquidity, using the delta accounting from §5.

**What batching does *not* amortize:**
- one ML-DSA verify (≈90k) per distinct uncached signature;
- 4.6 KB of calldata per signature.

There is no signature aggregation or batch verification for ML-DSA comparable to BLS or Schnorr. The only ways to amortize the signature itself are (a) **Merkle bulk signing** (one signature covers many orders, as in Seaport bulk orders, recommended in §2) and (b) **caching** (one verify covers many fills of the same order).

**Batch failure semantics.** In the default all-or-nothing mode, a single raced or cancelled order reverts the whole batch, which is a griefing amplifier. Provide a `skipInvalid` flag: invalid fills are skipped and logged, and the final delta check still guarantees solvency for what was filled. Skip only on *pre-signature* checks (expired, cancelled, filled, epoch). A *bad signature* should still revert, so solvers cannot use skipping to probe cheaply.

### Should we verify once per order hash and cache "approved"?
**Yes. The recommendation is to cache, and to make the cache nearly free by packing it into the order's state slot.**

**Gas benefit.** First fill: verify (≈90k) plus signature calldata (≈74k+) plus the slot write (≈20k, which the fill needs anyway for `filledSell`). Every later partial fill: about 0 for signature work. It is just a warm-ish SLOAD of a slot the fill already reads. For an order filled in k pieces, the saving is about `(k-1) × 160k+` gas.

**Pre-approval.** `preApprove(order, sig)` (CoW pre-sign analogue). The maker or a solver submits the signature once, and then any solver can fill using only the order struct. This separates "who pays for the expensive verify" from "who wins the fill". It also removes the race-loser cost of carrying 4.6 KB that ends up reverting.

### Security analysis of the cache

| Concern | Analysis | Required rule |
|---|---|---|
| **Binding** | The cache entry is keyed by `orderHash`, which is **recomputed on chain from the submitted struct**, never taken as an input. Changing any field changes the hash, so a cached approval cannot be applied to a different order. Second-preimage resistance of keccak256 makes forging a matching struct infeasible. | Compute the hash on chain every fill. Never accept `orderHash` as a parameter for fill authorization (accepting it for cancel lookup is fine). |
| **Cancel / expiry / fill status** | These are *state* checks, independent of the signature, and they run on every fill. Caching the signature does not cache authorization. | `sigVerified` only replaces step 3 in §5. Steps 2 and 4-9 always run. |
| **Key rotation** | **This is the main hazard.** Without caching, rotation kills old orders because their signatures no longer verify. With caching, a cached order would survive rotation, and that is exactly the case where the old key is believed compromised. | `rotateKey` **must atomically bump `makerEpoch`**. Every order embeds `epoch` and is checked on every fill, so cached and uncached orders die together. Alternatively, store the key version in the slot, but the epoch already does this for free. |
| **Cache poisoning** | Can `sigVerified` be set without a valid signature? Only through a code bug, for example setting the flag before the precompile result is checked, misreading a precompile failure (an empty returndata or a call that silently succeeds), or a hash mismatch between the verify path and the fill path. | The flag is written in exactly one function, immediately after a successful verify of the *same* in-memory hash. Treat "precompile returned nothing" as failure. Fuzz with invalid signatures. |
| **Precompile semantics** | If the precompile ever accepted a non-canonical signature (§7), the cache would make that acceptance permanent for the order. | Conformance-test the precompile (accept and reject vectors) before mainnet. |
| **Bulk (Merkle) orders** | Cache at the **root** level: `rootVerified[rootHash]`, with the root's own epoch and deadline. Each leaf fill checks its proof (cheap) plus the root's epoch and deadline plus the leaf's own `orderState`. | The leaf `orderState` is keyed by leaf `orderHash`, not by root. A cancel of a root must be possible (as a cancel of its hash), and so must a cancel of a single leaf. |
| **Storage growth and cleanup** | Fully filled or expired slots could be cleared for a refund, but clearing `filledSell` would make the order **fillable again**. | **Never delete** order state. At most, set a "dead" tombstone that keeps the filled and cancelled bits. |
| **Cross-deployment** | The cache is per contract and per chain. The domain separator already scopes hashes. | None extra. |
| **Reorgs** | The cache is ordinary state and reorgs with the chain. | None. |

**Conclusion.** Caching is as secure as the uncached path *if and only if* the following all hold:
- the hash is recomputed on chain;
- every non-signature check still runs on every fill;
- key rotation invalidates through the epoch;
- the flag is set only on a strictly checked precompile success.

All four are cheap to guarantee and test.

---

## What we borrow conceptually

- **From UniswapX:**
  - the reactor pattern of resolve, validate, pay, callback, collect;
  - linear decay that rounds toward the start value;
  - `deadline` separate from the decay end, with `deadline >= endTime`;
  - an exclusive filler with an **override in bps** for liveness;
  - single-sided decay;
  - callbacks only to `msg.sender`;
  - cosigner overrides that can only improve terms (if we ever use a cosigner);
  - block-number decay as a fallback where timestamps are unreliable.
- **From Permit2:**
  - witness-style binding, where one signature covers the token movement and the intent;
  - a chain-ID-aware cached domain separator;
  - the idea that invalidation should be *batched per signature*.
- **From CoW Protocol:**
  - state keyed by order digest and never by signature (UID principle);
  - `filledAmount` per order with "set to max" cancellation;
  - pre-signing, so on-chain approval can stand in for signature bytes;
  - `appData` as a committed hash of dynamic metadata;
  - partial-fill rounding in the user's favour (ceil on what they receive, floor on what they pay);
  - uniform batch settlement and coincidence of wants;
  - keeping arbitrary interactions away from the approval-holding contract (the vault relayer idea).
- **From 1inch Fusion and LOP v4:**
  - staggered, soft exclusivity across resolvers;
  - piecewise-linear curves (a possible v2 extension);
  - gas-bump pricing (deferred);
  - per-maker **epoch** for mass cancel;
  - a per-hash remaining counter for partial fills;
  - binding extensions through a hash in the signed order.
- **From Seaport and Uniswap v4:**
  - Merkle bulk signing;
  - flash accounting over internal balances with transient-storage deltas.

## What we change for post-quantum

1. **Signatures are the dominant cost, so design for per-signature amortization:**
   - cache `sigVerified` per order hash;
   - `preApprove` (pre-sign);
   - Merkle bulk orders (one signature covers many orders);
   - batched cancels (one signature covers an array of hashes);
   - epoch-based cancel-all.

   Storage micro-optimizations such as nonce bitmaps lose their main justification.
2. **No `ecrecover`, so maker identity goes through an on-chain key registry.** The maker is a Lattice account mapped to an ML-DSA-87 public key (2,592 bytes). Whether the key is stored on chain or passed in calldata against a stored hash is a registry decision, but either way the verify path is `registry lookup → precompile`, not signature recovery. Order hashes must not depend on public-key bytes, because rotation changes those.
3. **Key rotation is a first-class invalidation event.** It bumps `makerEpoch` atomically, which also invalidates *cached* approvals. No ECDSA-era protocol has this.
4. **Domain separation needs two layers:** the EIP-712 domain plus typehash, *and* an ML-DSA `ctx` string per message type. This protects against replay into QoreChain's native lane or other protocols that share the user's PQ key.
5. **Malleability is assumed, not excluded.** Hedged ML-DSA yields many valid signatures per message, so nothing is keyed on signature bytes. We additionally require strict FIPS 204 decoding conformance from the precompile.
6. **Idempotent control messages.** Cancel and set-epoch are designed to be replay-harmless, so they need no extra nonce (each nonce would otherwise cost state plus a signature-bearing transaction). Only withdraw carries a sequential nonce.
7. **No classical-crypto shortcuts in value-moving paths.** No ECDSA cosigner can worsen terms, and no ECDSA permit moves funds. An *optional* classical cancel-only delegate is allowed, because its compromise can only cause griefing.
8. **Calldata awareness.** At about 4.6 KB per signature, failed fills are expensive. All cheap checks come before the verify. Batches skip stale orders before signature work. Later fills of a cached order carry no signature. If QoreChain adopts EIP-7623-style calldata floor pricing, these choices matter even more.

---

## Open questions for other workstreams

- **QoreChain block-timestamp rules** (the drift bound, and monotonicity) and block time. These decide timestamp versus block-number decay.
- **Precompile interface:** does it expose the FIPS 204 `ctx` parameter, how does it signal failure, does it pass a conformance (ACVP or Wycheproof-style) suite, and is its gas cost flat?
- **Calldata pricing on the EVM lane** (whether it uses standard 16 gas per byte, or EIP-7623 floor pricing).
- **Support for EIP-1153 transient storage** (needed for the lock and for flash-accounting deltas).
- **Key registry design:** is the public key stored on chain or supplied each time with a hash commitment? This affects first-fill cost.
- **Whether a withdrawal delay is acceptable for maker UX** (solver-griefing protection).

## Sources

- UniswapX docs, overview and filler integration: https://docs.uniswap.org/contracts/uniswapx/overview
- UniswapX whitepaper: https://uniswap.org/whitepaper-uniswapx.pdf
- UniswapX repo (GPL-2.0-or-later), concepts read from `src/lib/DutchDecayLib.sol` and `src/reactors/ExclusiveDutchOrderReactor.sol`: https://github.com/Uniswap/UniswapX
- Permit2 docs (SignatureTransfer, AllowanceTransfer, witness): https://docs.uniswap.org/contracts/permit2/overview ; repo: https://github.com/Uniswap/permit2
- CoW Protocol core contracts reference: https://docs.cow.fi/cow-protocol/reference/contracts/core
- CoW Protocol signing schemes (EIP-712, eth_sign, EIP-1271, pre-sign): https://docs.cow.fi/cow-protocol/reference/core/signing-schemes
- CoW Protocol contracts repo (LGPL-3.0-or-later), concepts read from `GPv2Settlement.sol`: https://github.com/cowprotocol/contracts
- 1inch Fusion docs: https://docs.1inch.io/docs/fusion-swap/introduction
- 1inch Limit Order Protocol (MakerTraits, invalidators, extensions): https://github.com/1inch/limit-order-protocol
- 1inch limit-order-settlement (auction curve, gas bump, resolver whitelist), concepts read from `SimpleSettlement.sol`: https://github.com/1inch/limit-order-settlement
- Seaport bulk order signing: https://github.com/ProjectOpenSea/seaport (docs/SeaportDocumentation.md, "Bulk Order Creation")
- Uniswap v4 flash accounting: https://docs.uniswap.org/contracts/v4/concepts/flash-accounting
- EIP-712 typed structured data: https://eips.ethereum.org/EIPS/eip-712
- EIP-1153 transient storage: https://eips.ethereum.org/EIPS/eip-1153
- EIP-7623 calldata cost floor: https://eips.ethereum.org/EIPS/eip-7623
- NIST FIPS 204 (ML-DSA), including the context string and strict encoding: https://csrc.nist.gov/pubs/fips/204/final

Verification note: we checked the decay check order and rounding (UniswapX), the deadline-after-decay-end rule, CoW partial-fill rounding and invalidation, and the 1inch curve and gas bump against the source files listed above on 2026-11-28. The incident references in §5 come from public post-mortems and were not re-verified in this session.
