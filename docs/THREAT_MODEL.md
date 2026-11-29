# Ebb threat model

Scope: `contracts/src/**` (the settlement and its libraries) plus the off-chain relay, solver and web app wherever they affect safety. Network: QoreChain testnet `qorechain-diana` (EVM chain id 9800).

Test names below refer to `contracts/test/**` after the IR-1 fixes (merge `5c54789`: 239 tests, all passing in both the fixture mode and the real-ML-DSA ffi mode).

## 0. The key design insight

**Funds live in the settlement contract.** If a maker's tradable funds sat in their EOA behind an allowance, an attacker with the maker's stolen ECDSA key and an open EVM window could simply call `token.transfer`, however post-quantum the order signatures were. QoreChain's Q-Day Drill (18 Nov 2026) ran exactly that attack with recovered ECDSA keys: native transfers, EVM transfers, approvals and drain calls ([R1 §5](research/R1-hackathon.md)).

In Ebb, every token that leaves `EbbSettlement` leaves through one of two paths. Both need an ML-DSA-87 signature checked by `pqcVerify` against the key that `pqcKeyStatus(maker)` reports **at call time**:

1. **The sell side of `fill` / `fillBatch`.** It needs the maker's ORDER signature, or a verify-once cache entry made under the *same* current key. The amount owed comes from the signed curve.
2. **`withdraw`.** It needs a WITHDRAW signature that binds the token, amount, `to`, nonce and deadline.

`msg.sender` is never an authority anywhere in the contract, and `_pull` only ever pulls from `msg.sender`.

### Live evidence

The Q-Day drill (`pnpm --filter ebb-scripts attack`) runs §3.1 and §3.2 against the deployed contracts on `qorechain-diana`. The attacker holds the victim's stolen secp256k1 key, and the victim's **unscoped** window is live. Result: **16/16 refused, 0 tokens moved** (`deployments/attack-latest.json`). Every row except 0 is a mined, reverted transaction.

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

Afterwards the honest fill of the victim's exclusive order by solver1 succeeds: [`0x9d0073fb…e9ee`](https://dashboard.qorechain.io/explorer/tx/0x9d0073fbd8d6a84dc54140d0f2a75d6ec4c54e79d881e3d1297e41c5a538e9ee) (323,917 gas). The victim's internal balances, withdraw nonce, epoch and cancel flags are unchanged on both deployments (`victimStateUnchanged: true`). Before the IR-1 M-1 fix, the same drill on the previous deployment scored 14/16 (`deployments/attack-2026-11-28T23-27-57Z.json`): 11a and 11b succeeded. See [AUDIT.md](AUDIT.md#m-1-before-and-after-on-testnet).

## 1. Assets

| Asset | Where | Why it matters |
|---|---|---|
| Makers' internal balances | `EbbSettlement.balanceOf[owner][token]` | The value under protection |
| Signed-order integrity: price curve, recipient, times, exclusivity, epoch | `orderHash` → ORDER message | Repricing or redirecting is theft |
| Order liveness: not cancelled, current epoch | `isCancelled[maker][hash]`, `makerEpoch[maker]` | Freezing or killing orders is griefing; reviving them is theft |
| Withdrawal nonces | `withdrawNonce[maker]` | Replay protection for withdrawals |
| Verify-once cache | `orderState[hash].approvedKeyHash` | A poisoned cache would let unsigned fills through |
| Solver and relay inventory and window budget | Bot EOAs, EVM windows | The bots' own money and gas |
| Maker EOA funds | The maker's wallet | **Not protected by Ebb** (see §4) |

## 2. Actors and trust

| Actor | Trust |
|---|---|
| Maker | Holds an ML-DSA-87 key registered on chain, with possession proven, plus a secp256k1 key. We assume the secp256k1 key may be compromised. |
| Solver | Untrusted. Permissionless and competing. |
| Relay | Untrusted for integrity, trusted only for liveness. |
| QoreChain PQC module and precompiles | **Root of trust.** If `pqcVerify` returned `true` for everything, any order would fill (`Pqc.t.sol: test_verify_alwaysTrueStandIn_showsKeyAndMessageAreWhatIsChecked` documents this). |
| Block proposer | Controls `block.timestamp` within consensus bounds. This moves the price only along the signed curve. |
| Token contracts | Untrusted, possibly hostile (§3.11). |

## 3. Attackers

For each attacker: what they **can** do, what they **cannot**, the code that enforces it, and the tests that prove it.

### 3.1 Stolen maker ECDSA key, with an open EVM window (the Q-Day attacker)

This attacker has recovered the maker's secp256k1 key with a quantum computer, and either uses a live window of the maker's or acts while one is open. Every call they make has `msg.sender == maker`.

| Can | Cannot |
|---|---|
| Anything the EOA itself can do to **funds still in the EOA** (transfers, approvals) while a window admits it | Withdraw the internal balance |
| Deposit *more* into Ebb, on the maker's behalf or anyone's | Forge a new order, or reprice or redirect a signed one |
| Send any tx to the settlement | Cancel the maker's orders or bump the maker's epoch |
| Fill the maker's own open orders at the signed price, using the EOA's tokens | Replay a used withdrawal, or replay an order or message on another chain or deployment |
| | **Open a new window, or rotate or register the maker's PQC key.** Both need a hybrid signature with the registered ML-DSA key. On testnet, an ECDSA-only `MsgOpenEVMWindow` and `MsgRotatePQCKey` were refused in CheckTx (code 20, no fee), and an open signed with the attacker's own ML-DSA key was refused with code 21 ([R8 §4](research/R8-spike.md)) |

**Enforced by:**
- `EbbSettlement.withdraw` → `_executeWithdraw` → `PqcLib.authorize`
- `EbbSettlement._approve` (`PqcLib.provenKey` + `PqcLib.verify` over `_orderMessage(orderHash)`)
- `cancel` / `bumpEpoch` → `PqcLib.authorize`
- `PqcLib.verify`: the signature-length check runs before any call

**Tests (`QDayAttack.t.sol`):**
- `test_attack_withdraw_asMakerEOA_noSig`, `test_attack_withdraw_asMakerEOA_forgedSig`
- `test_attack_withdraw_redirectHonestSignature`, `test_attack_withdraw_replayAfterUse`
- `test_attack_cancel_asMakerEOA`, `test_attack_bumpEpoch_asMakerEOA`
- `test_attack_forgeOrder_dumpMakersBalance`
- `test_attack_tamperPrice`, `test_attack_tamperRecipient`, `test_attack_tamperEveryField`
- `test_attack_replayFilledOrder`, `test_attack_replayOnSecondDeployment`, `test_attack_replayOnOtherChain`
- `test_attack_makerEOAOnlyAddsFunds`

**The first-registrant problem (IR-1 M-1, fixed in `45c4b5b`).** All of the above needs the account that holds an internal balance to already have a registered, proven PQC key. On QoreChain the *first* PQC registration for an account wins. If Ebb credited an account that never registered (a fresh cold wallet as `recipient` or as `deposit(onBehalfOf)`), whoever holds that account's ECDSA key could register first and then sign withdrawals. So every credited address must hold a proven key **at credit time**:
- `deposit` calls `PqcLib.provenKey(onBehalfOf)` before pulling any tokens.
- `_settle` calls `PqcLib.provenKey(recipient)` whenever `recipient != maker`, on every fill, cache hits included.
- Crediting `address(this)` reverts `ZeroAddress` (L-3).

Tests (`InternalReview1.t.sol`):
- Recipients: `test_IR1_M1_fillToUnregisteredRecipientReverts`, `test_IR1_M1_fillToContractRecipientReverts`, `test_IR1_M1_fillToUnprovenRecipientReverts`, `test_IR1_M1_recipientKeyCheckedEveryFill_evenOnCacheHit`
- Deposits: `test_IR1_M1_depositOnBehalfOfUnregisteredReverts`, `test_IR1_M1_depositOnBehalfOfContractReverts`
- The attack itself: `test_IR1_M1_firstRegistrantCannotClaimAnything`
- The settlement as owner or recipient: `test_IR1_L3_depositOnBehalfOfSettlementReverts`, `test_IR1_L3_fillWithSettlementRecipientReverts`

### 3.2 Stolen solver ECDSA key

| Can | Cannot |
|---|---|
| Spend that solver's own tokens and its live window's remaining budget, sending only to the window's `allowed_targets` (`settlement, MiniAMM, qUSD, qETH`) | Fill below the signed curve, or rewrite the floor |
| Fill open orders at **signed** prices, at or above the decayed amount owed | Underpay with a fee-on-transfer or lying token (the balance-delta check reverts `TransferShortfall`) |
| | Fill after a cancel, an epoch bump or the deadline, or skip ahead of an exclusivity window |
| | Redirect proceeds (they go to the signed `recipient`, or to the maker) |
| | Open a fresh window once the current one runs out (that needs the solver's ML-DSA key), or reach any contract outside the scope (refused at admission, R8 §5) |

**Enforced by:** `OrderLib.buyOwed` / `OrderLib.decayed`; `EbbSettlement._settle` (`_pull` balance-delta → `TransferShortfall`); `_checkFillable`.

**Tests (`QDayAttack.t.sol`):**
- `test_stolenSolverKey_cannotFillBelowCurve`, `test_stolenSolverKey_cannotRewriteFloor`
- `test_stolenSolverKey_cannotUnderpayWithLyingToken`
- `test_stolenSolverKey_cannotFillAfterCancelEpochOrExpiry`
- `test_stolenSolverKey_cannotRedirectProceeds`, `test_stolenSolverKey_cannotJumpExclusivity`
- Decay fuzzing: `Decay.t.sol: testFuzz_fill_neverBelowCurve`

### 3.3 Malicious solver

| Can | Cannot |
|---|---|
| Wait for the worst price the maker signed, bounded by `endBuyAmount` | Overfill or double-fill |
| Race other solvers, or front-run another solver's fill with the same signed order. The maker still receives at least the curve price | Pay less than `ceil(sellFill · decayed / sellAmount)` |
| Choose not to fill (liveness) | Split one fill into dust fills to pay less. The sum of ceilings is never below the ceiling of the sum, and every extra wei goes to the maker (IR-1 I-2) |

**Enforced by:** `_checkFillable` (`Overfill`, `PartialFillNotAllowed`); `OrderLib.buyOwed` (rounds up).

**Tests:**
- `EbbSettlement.t.sol`: `test_fill_revertsOverfill`, `test_fill_revertsOverfill_singleFill`, `test_fill_revertsOverfill_maxUint128`, `test_fill_fillOrKill_revertsPartial`, `test_fill_fillOrKill_revertsSecondFill`, `test_fill_partialRoundsUpForMaker`, `test_fillBatch_overfillAcrossEntriesReverts`
- `Decay.t.sol`: `testFuzz_buyOwed_ceilsInMakersFavour`, `testFuzz_partialFills_sumBoundedAndPaidAtLeastCurve`
- `invariant/EbbInvariant.t.sol`: `invariant_filledSellBounded`

### 3.4 Malicious relay

| Can | Cannot |
|---|---|
| Censor, delay or reorder orders and relayed cancels and withdrawals | Forge or alter an order. Orders authenticate themselves, and the contract re-verifies ML-DSA at fill time |
| Serve a stale or partial book | Make the solver fill a tampered order. The solver re-parses every row and recomputes its hash, and the contract rejects it anyway |
| Withhold a maker's signed cancel | Spend a maker's funds. Its own window is scoped to `[settlement]`, and the settlement accepts nothing from it without a maker signature |

**Mitigations:** anyone can run a relay, and makers can submit cancels and withdrawals themselves through the CLI. `/relay/*` verifies the signature off chain and simulates with `estimateGas` before spending window budget (`apps/relay/README.md`).

**Tests:** the contract side is covered by the §3.1 tests, where any `msg.sender` may relay. The relay side is `pnpm --filter relay test`: the validation matrix, rotation inside the cache TTL, fail-closed on short precompile returndata.

### 3.5 Replay across chains, contracts and actions

| Can | Cannot |
|---|---|
| — | Reuse a signature on another EVM chain id, another settlement deployment or another Cosmos chain id. Each message binds `block.chainid`, `address(this)` and the constructor-immutable Cosmos chain id |
| — | Pass one action off as another. Each of ORDER / CANCEL / EPOCH / WITHDRAW has its own title line, and fields are labelled and fixed-format |
| — | Replay a withdrawal (sequential `withdrawNonce` plus `deadline`), a cancel (idempotent) or an epoch bump (`newEpoch` must strictly increase) |

**Enforced by:** `EbbMessages.*Message`, `EbbSettlement._prefix`, `withdraw` (`BadNonce`, `WithdrawExpired`), `bumpEpoch` (`EpochNotIncreasing`).

**Tests:**
- `QDayAttack.t.sol`: `test_attack_replayOnSecondDeployment`, `test_attack_replayOnOtherChain`, `test_attack_withdraw_replayAfterUse`
- `EbbMessages.t.sol`: `test_chainIdAndSettlementAreBound`, `test_messageKindsAreDomainSeparated`, `testFuzz_epochMessages_injective`
- `RealSignatures.t.sol`: `test_realSig_cannotBeRepurposed`
- `EbbSettlement.t.sol`: `test_withdraw_replayFails`, `test_cancel_isIdempotent_replayIsHarmless`, `test_bumpEpoch_revertsNotIncreasing_andReplay`
- `invariant_withdrawNoncesUsedOnce`

### 3.6 Signature and encoding malleability

| Can | Cannot |
|---|---|
| Produce a second valid ML-DSA signature for the same message (hedged signing is randomised) | Gain anything from it. Order identity is `orderHash` and cache identity is `keccak256(pubkey)`; signature bytes are never used as a key |
| Send a dirty-upper-bits calldata `uint40` | Get a second hash for the same order. The ABI decoder reverts (IR-1 PoC `test_poc_dirtyCalldata`) |
| Send a 4,626- or 4,628-byte signature | Reach the precompile: `BadSignatureLength` is checked first |

**Enforced by:** `OrderLib.hash` (`abi.encode` over an all-static struct); `PqcLib.verify` (exact length).

**Tests:**
- `Pqc.t.sol`: `test_sig_wrongLengths`, `test_sig_lengthCheckedBeforeVerifyCall`
- `EbbSettlement.t.sol`: `test_hashOrder_equalsFieldByFieldEncoding`, `test_orderTypehash_matchesSpec`
- `CrossLang.t.sol`: `test_typehash`, `test_orders_hashMessageDecayRounding`

### 3.7 Griefing

| Can | Cannot |
|---|---|
| Sign a valid CANCEL with *their own* registered key that names someone else's order hash. It is recorded under the attacker only | Cancel another maker's order. Cancellation is per maker (`isCancelled[maker][hash]`) |
| As a maker, front-run a solver's `fillBatch` with their own signed withdraw, cancel or epoch bump. The whole batch reverts and the solver loses gas (IR-1 I-1). Makers lose nothing | Make a solver pay for a doomed tx without the solver noticing. Solvers `estimateGas` first (free, no window), and on a reverting batch the solver bot estimates each fill alone and parks the culprits |
| Over-commit one balance across many orders. Later fills revert `InsufficientBalance` | — |
| Spam the relay | Exceed per-IP rate limits and the 64 KB body cap (relay) |

**Enforced by:** `EbbSettlement.cancel` and `_checkFillable` (`isCancelled[order.maker][hash]`).

**Tests:**
- `QDayAttack.t.sol`: `test_attack_griefCancelWithOwnRegisteredKey`
- `EbbSettlement.t.sol`: `test_cancel_crossMaker_hasNoEffect`, `test_cancel_ownCancelStillWorksAfterCrossMakerAttempt`, `test_cancel_aliceSigCannotBeRelabelledAsBob`, `test_fillBatch_isAtomic`, `test_fill_revertsInsufficientMakerBalance`

The stage-1 audit draft (`6d41e84`) keyed cancellation by order hash only, which allowed cross-maker cancel griefing. It was fixed in `72bd26c`, before stage 2 (see [AUDIT.md](AUDIT.md)).

### 3.8 Inactive, reverting or misbehaving precompile

| Can | Cannot |
|---|---|
| (Mainnet today) `0x…0a01` / `0x…0a02` return empty `0x` | Get any authorised path to succeed: everything reverts `PqcUnavailable` |
| Return short, oversized, non-canonical or out-of-bounds data | Be misread. The wrapper never uses `abi.decode` on the returndata; it checks lengths, canonical bools, the uint8 range and the offset and length bounds |
| Revert and burn all forwarded gas (R8 saw ~4.9M) | Drain the tx. Calls are capped: `pqcKeyStatus` at 100,000 gas, `pqcVerify` at `75,000 + 8 × input length` |
| Run out of gas inside the call | Turn into a silent `false`. It surfaces as `PqcUnavailable` and the tx reverts |

**Enforced by:** `PqcLib.provenKey` and `PqcLib.verify`.

**Tests (`Pqc.t.sol`):**
- Empty, codeless or reverting precompiles: `test_bothEmpty_mainnetToday_failsClosed`, `test_keyStatus_empty0x_failsClosed`, `test_verify_empty0x_failsClosed`, `test_keyStatus_codeless_failsClosed`, `test_keyStatus_reverting_failsClosed`, `test_verify_codeless_failsClosed`, `test_verify_reverting_failsClosed`
- Malformed returndata: `test_keyStatus_threeOutputSdkAbi_failsClosed`, `test_keyStatus_159Bytes_failsClosed`, `test_keyStatus_nonCanonicalRegistered_failsClosed`, `test_keyStatus_nonCanonicalProven_failsClosed`, `test_keyStatus_algorithmIdOverflow_failsClosed`, `test_keyStatus_offsetIntoHead_failsClosed`, `test_keyStatus_offsetOutOfBounds_failsClosed`, `test_keyStatus_lengthOutOfBounds_failsClosed`, `test_verify_nonCanonicalBool_failsClosed`, `test_verify_wrongReturnLength_failsClosed`
- Gas caps: `test_gasCap_verifyBurnerIsBounded`, `test_gasCap_keyStatusBurnerIsBounded`, `test_gasCap_starvedCallRevertsNeverSilentlyFalse`
- Key-status flags: `test_key_unregistered`, `test_key_registeredButNotProven`, `test_key_provenButNotRegistered`, `test_key_wrongAlgorithm`, `test_key_wrongLength`

**`deposit` fails closed too (IR-1 L-1, fixed in `45c4b5b`).** It reads the `onBehalfOf` key before pulling tokens, so where the precompiles are inactive it reverts `PqcUnavailable` instead of accepting funds that could never leave. Test: `InternalReview1.t.sol: test_IR1_L1_depositFailsClosedOnInactivePrecompiles`.

### 3.9 Key rotation

| Can | Cannot |
|---|---|
| (Maker) rotate the PQC key natively. Every approval cached under the old key, and every order signed with it, is **suspended** while the new key is registered. The cache is bound to `keccak256(pubkey)` | (Anyone) ride a cached approval after the key changed. A fill with an empty `sig` then reverts `BadSignatureLength` |
| (Maker) **rotate back** to an old key. Approvals cached under it, and its still-valid signatures, **come back** (IR-1 L-2) | — |
| (Maker) let a key become unproven or migrate it to another algorithm. Withdraw, cancel and epoch then revert until the key is repaired natively (IR-1 I-7). There is no admin escape hatch, by design | — |

**Rotation suspends orders, it doesn't cancel them. The durable cancel-all is `bumpEpoch`.** Wallets, the UI and the CLI should pair any rotation with an epoch bump. After IR-1, the misleading test names were changed (`test_keyRotation_suspendsOrdersWhileNewKeyIsRegistered`, `test_fill_keyRotation_suspendsCachedApproval`, `test_fill_rotateABA_afterReapprovalUnderB_needsFreshVerifyUnderA`). The revival case is pinned by `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`.

**Enforced by:** `EbbSettlement._approve`; `PqcLib.provenKey` runs on every fill, even on a cache hit.

**Tests:**
- `EbbSettlement.t.sol`: `test_fill_keyRotation_suspendsCachedApproval`, `test_fill_rotateABA_afterReapprovalUnderB_needsFreshVerifyUnderA`, `test_bumpEpoch_killsAllOpenOrders_newEpochOrdersWork`
- `InternalReview1.t.sol`: `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`
- `Pqc.t.sol`: `test_cacheHit_stillNeedsLiveKeyStatus`, `test_key_cachedOrderStopsWhenKeyUnproven`
- `RealSignatures.t.sol`: `test_realSig_fill_thenRotation_thenReSign`
- `QDayAttack.t.sol`: `test_keyRotation_suspendsOrdersWhileNewKeyIsRegistered`

### 3.10 The verify-once cache

| Can | Cannot |
|---|---|
| Fill a partially filled order with an empty `sig` once it is approved under the maker's *current* key (intended) | Poison the cache. `approvedKeyHash` is written only after `pqcVerify` returns exactly 1. A front-runner with a different valid signature produces the same approval, and an invalid one reverts |
| | Make a tampered order ride the cache. A different order is a different `orderHash` with no cache entry |
| | Use the cache after a cancel, an epoch bump or the deadline. Those are checked on every fill, before the cache (`_checkFillable`) |

**Tests:**
- `EbbSettlement.t.sol`: `test_fill_partial_thenCacheHitWithEmptySig`, `test_fill_cacheHit_ignoresGarbageSig`, `test_cancel_partiallyFilledOrderStopsFilling`
- `QDayAttack.t.sol`: `test_attack_tamperedOrderCannotRideTheCache`
- `Pqc.t.sol`: `test_cacheHit_stillNeedsLiveKeyStatus`

### 3.11 Hostile tokens

| Can | Cannot |
|---|---|
| Charge a fee on transfer (as the *sell* token, the filler bears the fee) | Inflate a deposit credit. The credit is the measured balance delta |
| Return `false`, return nothing, return non-canonical or short data, or have no code | Underpay as the *buy* token: `TransferShortfall` |
| Re-enter through a transfer hook | Get a false-returning transfer accepted |
| Rebase (unsupported; IR-1 I-3) | Re-enter any entrypoint. One transient lock covers all of them |

**Enforced by:** `SafeTransfer`, `EbbSettlement._pull`, `TransientReentrancyGuard`.

**Tests (`Tokens.t.sol`, 18 tests):**
- Fee-on-transfer: `test_feeOnTransfer_depositCreditsReceivedAmount`, `test_feeOnTransfer_fullFeeDepositRevertsZero`, `test_feeOnTransfer_asBuyToken_revertsShortfall`, `test_feeOnTransfer_asSellToken_fillerBearsTheFee`
- Short-changing: `test_shortChange_asBuyToken_revertsShortfall`, `test_balanceDecreasingToken_revertsShortfall`
- Return values: `test_falseReturn_*`, `test_noReturnToken_worksEverywhere`, `test_nonCanonicalTrueReturn_rejected`, `test_shortReturn_rejected`, `test_codelessSellToken_cannotBePaidOut`
- Reentrancy: `test_reentrancy_viaSellTokenPayout_everyEntrypointBlocked`, `test_reentrancy_viaBuyTokenPull_blocked`, `test_reentrancy_viaDepositAndWithdraw_blocked`, `test_reentrancy_lockReleasedAfterCall`
- Invariant: `invariant_balancesBackedExactly` (Σ internal balances = tokens held)

### 3.12 Front-running and MEV

| Can | Cannot |
|---|---|
| Take an order before the intended solver, or before a maker's cancel lands. That is a fill at or above the signed curve, which the maker had already agreed to | Fill below the curve, or after a cancel that is already mined |
| Run a proposer that skews `block.timestamp` slightly, moving the price along the signed curve | Push the price below `endBuyAmount`, or fill after `deadline` |
| Move the demo AMM's spot price to bait a solver into an unprofitable fill (IR-1 I-9). The cost falls on the solver | Move the maker's price at all |

**Mitigations:** `exclusiveFiller` / `exclusivityEnd` for makers who want a designated filler first; `test_fill_exclusivity_onlyExclusiveFillerDuringWindow`. Solvers should apply a sanity band or TWAP (future work).

## 4. Residual risks

1. **Funds in the maker's EOA** are not protected by Ebb. A stolen ECDSA key plus an open window can move them. Keep trading funds deposited.
2. **Proceeds can only go to PQC-registered accounts** (the M-1 fix). Fresh cold wallets and contracts can't be recipients or `onBehalfOf`. If a recipient's key later stops qualifying, its balance is frozen until the key is repaired natively (I-7).
3. **Rotation suspends orders but isn't a durable cancel-all (IR-1 L-2).** Rotating back revives them. Use `bumpEpoch`.
4. **Relay liveness and censorship.** Mitigations: alternative relays, and the CLI.
5. **Solver timing.** Makers get the market-clearing point of their own curve, which is not necessarily the best possible fill.
6. **The precompiles are the root of trust.** So is the native PQC module's guarantee that a stolen ECDSA key can't register or rotate a key for an account that already has one (verified on testnet for open and rotate, R8 §4).
7. **Phishing in the shared `qorechain-msg-v1` namespace (IR-1 I-8).** Another dApp could ask a user to sign an "Ebb withdraw v1 …" text. The plain-text format and the QoreX prompt, which shows the whole message, are the mitigation.
8. **Read-only reentrancy on views (IR-1 I-4).** This matters only to third-party integrators that read Ebb state from token hooks.
9. **Demo components:** qUSD, qETH and MiniAMM are test contracts, not production assets.
10. **Mainnet:** the precompiles are inactive, so every PQC path fails closed. Not deployable there until they activate.

## 5. Internal review findings and status

Independent internal review #1 (W7, [`docs/audit/internal-review-1.md`](audit/internal-review-1.md)) found **no Critical and no High**. The full mapping, including the QCAI stages, is in [AUDIT.md](AUDIT.md).

| ID | Severity | Finding | Status |
|---|---|---|---|
| M-1 | Medium | Credits to an account with no PQC key go to its first registrant | **Fixed** (`45c4b5b`): a proven key is required for `onBehalfOf` and for a non-maker `recipient` on every fill. 9 `test_IR1_M1_*` tests |
| L-1 | Low | `deposit` doesn't fail closed with inactive precompiles | **Fixed** by the M-1 change. `test_IR1_L1_depositFailsClosedOnInactivePrecompiles` |
| L-2 | Low | Rotating back to an old key revives orders and cached approvals | **Documented**: rotation suspends; `bumpEpoch` is the durable cancel-all. Tests renamed; `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt` |
| L-3 | Low | Funds credited to `address(this)` are locked | **Fixed**: reverts `ZeroAddress`. `test_IR1_L3_*` |
| I-1 | Info | `fillBatch` all-or-nothing lets a maker grief solvers | Accepted by design. NatSpec tells solvers to simulate first, and the solver splits failing batches. `test_IR1_I1_fillBatchSameOrderTwiceSecondOnCache`. Best-effort batch is future work |
| I-2 | Info | Dust-splitting can't underpay (quantified) | No action |
| I-3 | Info | Rebasing and reflection tokens | Unsupported, documented |
| I-4 | Info | Read-only reentrancy on views | Documented (§4) |
| I-5 | Info | `deposit` writes state after its external call, contrary to a "CEI" comment | **Fixed**: comment corrected (`45c4b5b`) |
| I-6 | Info | Indexer notes for `Cancelled` and `OrderApproved` | The relay indexer keys cancels on `(maker, hash)` and checks `order.maker` (`apps/relay/README.md`) |
| I-7 | Info | No escape hatch if the maker's key stops qualifying | By design, documented (§3.9) |
| I-8 | Info | Shared message namespace, so phishing is possible | Documented (§4). The UI shows the full message |
| I-9 | Info | The demo AMM spot price is manipulable | Solver-side risk only. TWAP or sanity band is future work |
