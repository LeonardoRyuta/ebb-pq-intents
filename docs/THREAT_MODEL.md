# Ebb threat model

What's at stake: the makers' internal balances in `EbbSettlement`, and the integrity of their signed orders. The attacker we design for has the maker's secp256k1 key, which is what Q-Day hands out.

The evidence: the attacker-by-attacker analysis below, each with the contract code that enforces it and the tests that prove it, and a live drill on testnet in which an attacker with the victim's stolen key and open window was refused 16 times out of 16. The drill against our first deployment scored 14/16. That gap is M-1, the first-registrant problem in [§3.1](#the-first-registrant-problem-ir-1-m-1-fixed-in-45c4b5b): our model had assumed every credited address already held a PQC key, and nothing enforced it. Read that subsection first if you read only one.

Scope: `contracts/src/**` (the settlement and its libraries), plus the relay, solver and web app wherever they affect safety. Network: QoreChain testnet `qorechain-diana`, EVM chain id 9800. Test names refer to `contracts/test/**` after the IR-1 fixes (merge `5c54789`) and the QCAI tests (`QCAI1.t.sol`, `QCAI2.t.sol`): 256 tests, all passing in fixture mode and in the real-ML-DSA ffi mode.

## The premise

If a maker's tradable funds sat in their EOA behind an allowance, post-quantum order signatures would not save them. An attacker with the maker's recovered ECDSA key and an open EVM window would call `token.transfer`. QoreChain's own Q-Day Drill (18 Nov 2026) ran exactly that: native transfers, EVM transfers, approvals and drain calls with recovered keys ([R1 §5](research/R1-hackathon.md)).

So Ebb holds the funds. Every token that leaves `EbbSettlement` leaves by one of two paths, and both need an ML-DSA-87 signature checked by `pqcVerify` against the key that `pqcKeyStatus(maker)` reports at call time:

1. the sell side of `fill` / `fillBatch`, which needs the maker's ORDER signature, or a verify-once cache entry made under the same current key, and pays at the amount the signed curve gives;
2. `withdraw`, which needs a WITHDRAW signature binding token, amount, `to`, nonce and deadline.

`msg.sender` is never an authority, and `_pull` only ever pulls from `msg.sender`.

The live drill (`pnpm --filter ebb-scripts attack`) runs the attacks in §3.1 and §3.2 against the deployed contracts, with the victim's stolen secp256k1 key and the victim's unscoped window live. It refused 16 of 16 and moved 0 tokens (`deployments/attack-latest.json`); every scenario except 0 is a mined, reverted tx. The per-scenario table with tx links is in the [README](../README.md#the-drill-all-16-attempts), and the scenario definitions are in [E2E.md](E2E.md#the-q-day-drill-attack). Afterwards the honest fill of the victim's exclusive order succeeded ([`0x9d0073fb…e9ee`](https://dashboard.qorechain.io/explorer/tx/0x9d0073fbd8d6a84dc54140d0f2a75d6ec4c54e79d881e3d1297e41c5a538e9ee), 323,917 gas), and the victim's balances, withdraw nonce, epoch and cancel flags were unchanged on both deployments (`victimStateUnchanged: true`). Before the M-1 fix the same drill scored 14/16 (`deployments/attack-2026-11-28T23-27-57Z.json`); see [AUDIT.md](AUDIT.md#m-1-before-and-after-on-testnet).

## 1. Assets

| Asset | Where | What losing it means |
|---|---|---|
| Makers' internal balances | `EbbSettlement.balanceOf[owner][token]` | The value under protection |
| Signed-order integrity: curve, recipient, times, exclusivity, epoch | `orderHash`, ORDER message | Repricing or redirecting is theft |
| Order liveness: not cancelled, current epoch | `isCancelled[maker][hash]`, `makerEpoch[maker]` | Freezing or killing orders is griefing; reviving them is theft |
| Withdrawal nonces | `withdrawNonce[maker]` | Withdrawal replay |
| Verify-once cache | `orderState[hash].approvedKeyHash` | A poisoned entry would let unsigned fills through |
| Solver and relay inventory and window budget | Bot EOAs, EVM windows | The bots' own money and gas |
| Maker EOA funds | The maker's wallet | Not protected by Ebb (§4) |

## 2. Actors and trust

The maker holds an ML-DSA-87 key registered on chain with possession proven, plus a secp256k1 key that we assume may be compromised. Solvers are permissionless, competing and untrusted. The relay is untrusted for integrity and trusted only for liveness. Token contracts are untrusted and possibly hostile (§3.11). The block proposer controls `block.timestamp` within consensus bounds, which moves the price only along the signed curve.

The QoreChain PQC module and its precompiles are the root of trust. If `pqcVerify` returned `true` for everything, any order would fill; `Pqc.t.sol: test_verify_alwaysTrueStandIn_showsKeyAndMessageAreWhatIsChecked` documents exactly that.

## 3. Attackers

Each subsection says what the attacker can do, what they can't, where the contract enforces it, and which tests prove it.

### 3.1 Stolen maker ECDSA key with an open window (the Q-Day attacker)

The attacker has recovered the maker's secp256k1 key and rides a live window of the maker's, so every call they make has `msg.sender == maker`.

They can do anything the EOA can do to funds still in the EOA while a window admits it. They can send any tx to the settlement, deposit more into Ebb on anyone's behalf, and fill the maker's own open orders at the signed price with the EOA's tokens. None of that takes anything out of the internal balance.

They can't withdraw the internal balance, forge an order, reprice or redirect a signed one, cancel the maker's orders, bump the maker's epoch, replay a used withdrawal, or replay an order or message on another chain or deployment. They also can't open a new window or rotate or register the maker's PQC key, because both need a hybrid signature with the registered ML-DSA key. On testnet an ECDSA-only `MsgOpenEVMWindow` and `MsgRotatePQCKey` were refused in CheckTx (code 20, no fee), and an open signed with the attacker's own ML-DSA key was refused with code 21 ([R8 §4](research/R8-spike.md)).

Enforced by `EbbSettlement.withdraw` → `_executeWithdraw` → `PqcLib.authorize`; `EbbSettlement._approve` (`PqcLib.provenKey` + `PqcLib.verify` over `_orderMessage(orderHash)`); `cancel` / `bumpEpoch` → `PqcLib.authorize`; and `PqcLib.verify`, which checks the signature length before any call.

Tests (`QDayAttack.t.sol`): `test_attack_withdraw_asMakerEOA_noSig`, `test_attack_withdraw_asMakerEOA_forgedSig`, `test_attack_withdraw_redirectHonestSignature`, `test_attack_withdraw_replayAfterUse`, `test_attack_cancel_asMakerEOA`, `test_attack_bumpEpoch_asMakerEOA`, `test_attack_forgeOrder_dumpMakersBalance`, `test_attack_tamperPrice`, `test_attack_tamperRecipient`, `test_attack_tamperEveryField`, `test_attack_replayFilledOrder`, `test_attack_replayOnSecondDeployment`, `test_attack_replayOnOtherChain`, `test_attack_makerEOAOnlyAddsFunds`.

#### The first-registrant problem (IR-1 M-1, fixed in `45c4b5b`)

All of the above assumes the account holding an internal balance already has a registered, proven PQC key. On QoreChain the first PQC registration for an account wins. Our first deployment would credit an account that had never registered, such as a fresh cold wallet named as `recipient` or as `deposit(onBehalfOf)`. Whoever held that account's ECDSA key could then register first and sign withdrawals, which turns a Q-Day attacker into the owner of the credit.

The fix requires every credited address to hold a proven key at credit time. `deposit` calls `PqcLib.provenKey(onBehalfOf)` before pulling tokens. `_settle` calls `PqcLib.provenKey(recipient)` whenever `recipient != maker`, on every fill, cache hits included. Crediting `address(this)` reverts `ZeroAddress` (L-3).

Tests (`InternalReview1.t.sol`): for recipients, `test_IR1_M1_fillToUnregisteredRecipientReverts`, `test_IR1_M1_fillToContractRecipientReverts`, `test_IR1_M1_fillToUnprovenRecipientReverts` and `test_IR1_M1_recipientKeyCheckedEveryFill_evenOnCacheHit`; for deposits, `test_IR1_M1_depositOnBehalfOfUnregisteredReverts` and `test_IR1_M1_depositOnBehalfOfContractReverts`; for the attack itself, `test_IR1_M1_firstRegistrantCannotClaimAnything`; for the settlement as owner or recipient, `test_IR1_L3_depositOnBehalfOfSettlementReverts` and `test_IR1_L3_fillWithSettlementRecipientReverts`.

### 3.2 Stolen solver ECDSA key

The attacker can spend that solver's own tokens and what is left of its live window's budget, but only towards the window's `allowed_targets` (`settlement, MiniAMM, qUSD, qETH`). They can fill open orders at signed prices, at or above the decayed amount owed.

They can't fill below the signed curve or rewrite the floor. They can't underpay with a fee-on-transfer or lying token, because the balance-delta check reverts `TransferShortfall`. They can't fill after a cancel, an epoch bump or the deadline, skip ahead of an exclusivity window, or redirect proceeds, which go to the signed `recipient` or to the maker. Once the window runs out they can't open a fresh one without the solver's ML-DSA key, and they can't reach any contract outside the scope (refused at admission, R8 §5).

Enforced by `OrderLib.buyOwed` / `OrderLib.decayed`, `EbbSettlement._settle` (`_pull` balance delta → `TransferShortfall`) and `_checkFillable`.

Tests (`QDayAttack.t.sol`): `test_stolenSolverKey_cannotFillBelowCurve`, `test_stolenSolverKey_cannotRewriteFloor`, `test_stolenSolverKey_cannotUnderpayWithLyingToken`, `test_stolenSolverKey_cannotFillAfterCancelEpochOrExpiry`, `test_stolenSolverKey_cannotRedirectProceeds`, `test_stolenSolverKey_cannotJumpExclusivity`; plus decay fuzzing in `Decay.t.sol: testFuzz_fill_neverBelowCurve`.

### 3.3 Malicious solver

A solver can wait for the worst price the maker signed, bounded by `endBuyAmount`. It can race other solvers, or front-run another solver's fill of the same signed order, and the maker still receives at least the curve price. It can decline to fill.

It can't overfill or double-fill, and it can't pay less than `ceil(sellFill · decayed / sellAmount)`. Splitting one fill into dust fills doesn't help either: the sum of ceilings is never below the ceiling of the sum, and every extra wei goes to the maker (IR-1 I-2).

Enforced by `_checkFillable` (`Overfill`, `PartialFillNotAllowed`) and `OrderLib.buyOwed`, which rounds up.

Tests: in `EbbSettlement.t.sol`, `test_fill_revertsOverfill`, `test_fill_revertsOverfill_singleFill`, `test_fill_revertsOverfill_maxUint128`, `test_fill_fillOrKill_revertsPartial`, `test_fill_fillOrKill_revertsSecondFill`, `test_fill_partialRoundsUpForMaker`, `test_fillBatch_overfillAcrossEntriesReverts`; in `Decay.t.sol`, `testFuzz_buyOwed_ceilsInMakersFavour` and `testFuzz_partialFills_sumBoundedAndPaidAtLeastCurve`; in `invariant/EbbInvariant.t.sol`, `invariant_filledSellBounded`.

### 3.4 Malicious relay

A relay can censor, delay or reorder orders and relayed cancels and withdrawals, serve a stale or partial book, or sit on a maker's signed cancel.

It can't forge or alter an order, because orders authenticate themselves and the contract re-verifies ML-DSA at fill time. It can't get a solver to fill a tampered order: the solver re-parses every row and recomputes its hash, and the contract would reject the order anyway. It can't spend a maker's funds. Its own window is scoped to `[settlement]`, and the settlement accepts nothing from it without a maker signature.

Mitigations: anyone can run a relay, and makers can submit cancels and withdrawals themselves through the CLI. `/relay/*` verifies the signature off chain and simulates with `estimateGas` before spending window budget (`apps/relay/README.md`).

Tests: the contract side is the §3.1 suite, in which any `msg.sender` may relay. The relay side is `pnpm --filter relay test`: the validation matrix, a rotation inside the key-cache TTL, and fail-closed on short precompile returndata.

### 3.5 Replay across chains, contracts and actions

There is nothing to gain here. A signature can't be reused on another EVM chain id, another settlement deployment or another Cosmos chain id, because each message binds `block.chainid`, `address(this)` and the constructor-immutable Cosmos chain id. One action can't pass for another: ORDER, CANCEL, EPOCH and WITHDRAW each have their own title line, with labelled, fixed-format fields. A withdrawal can't be replayed (sequential `withdrawNonce` plus `deadline`), a replayed cancel is idempotent, and an epoch bump must strictly increase `newEpoch`.

Enforced by `EbbMessages.*Message`, `EbbSettlement._prefix`, `withdraw` (`BadNonce`, `WithdrawExpired`) and `bumpEpoch` (`EpochNotIncreasing`).

Tests: `QDayAttack.t.sol`: `test_attack_replayOnSecondDeployment`, `test_attack_replayOnOtherChain`, `test_attack_withdraw_replayAfterUse`. `EbbMessages.t.sol`: `test_chainIdAndSettlementAreBound`, `test_messageKindsAreDomainSeparated`, `testFuzz_epochMessages_injective`. `RealSignatures.t.sol`: `test_realSig_cannotBeRepurposed`. `EbbSettlement.t.sol`: `test_withdraw_replayFails`, `test_cancel_isIdempotent_replayIsHarmless`, `test_bumpEpoch_revertsNotIncreasing_andReplay`. Invariant: `invariant_withdrawNoncesUsedOnce`.

### 3.6 Signature and encoding malleability

Hedged ML-DSA signing is randomised, so a second valid signature for the same message can exist. That gains nothing: order identity is `orderHash` and cache identity is `keccak256(pubkey)`, and signature bytes are never used as a key. A calldata `uint40` with dirty upper bits doesn't yield a second hash for the same order, because the ABI decoder reverts (shown by the IR-1 reviewer's PoC `test_poc_dirtyCalldata`, which is in the review report but not committed to `contracts/test`). A 4,626- or 4,628-byte signature never reaches the precompile: `BadSignatureLength` is checked first.

Enforced by `OrderLib.hash` (`abi.encode` over an all-static struct) and `PqcLib.verify` (exact length).

Tests: `Pqc.t.sol`: `test_sig_wrongLengths`, `test_sig_lengthCheckedBeforeVerifyCall`. `EbbSettlement.t.sol`: `test_hashOrder_equalsFieldByFieldEncoding`, `test_orderTypehash_matchesSpec`. `CrossLang.t.sol`: `test_typehash`, `test_orders_hashMessageDecayRounding`.

### 3.7 Griefing

A maker with their own registered key can sign a valid CANCEL that names someone else's order hash. It is recorded under the attacker and has no effect on the other maker's order, because cancellation is per maker (`isCancelled[maker][hash]`). The stage-1 audit draft (`6d41e84`) keyed cancellation by order hash only, which did allow this; it was fixed in `72bd26c` before stage 2 ([AUDIT.md](AUDIT.md), B-1).

A maker can front-run a solver's `fillBatch` with their own signed withdraw, cancel or epoch bump, so the whole batch reverts and the solver loses gas (IR-1 I-1). Makers lose nothing. Solvers see this coming: they `estimateGas` first (free, no window), and on a reverting batch the solver bot estimates each fill alone and parks the culprits. A maker can also over-commit one balance across many orders, in which case later fills revert `InsufficientBalance`. Relay spam is capped by per-IP rate limits and a 64 KB body limit.

Enforced by `EbbSettlement.cancel` and `_checkFillable` (`isCancelled[order.maker][hash]`).

Tests: `QDayAttack.t.sol`: `test_attack_griefCancelWithOwnRegisteredKey`. `EbbSettlement.t.sol`: `test_cancel_crossMaker_hasNoEffect`, `test_cancel_ownCancelStillWorksAfterCrossMakerAttempt`, `test_cancel_aliceSigCannotBeRelabelledAsBob`, `test_fillBatch_isAtomic`, `test_fill_revertsInsufficientMakerBalance`.

### 3.8 Inactive, reverting or misbehaving precompile

On mainnet today, `0x…0a01` and `0x…0a02` return an empty `0x`. Every authorised path then reverts `PqcUnavailable`. A precompile that returns short, oversized, non-canonical or out-of-bounds data isn't misread, because the wrapper never runs `abi.decode` on returndata; it checks lengths, canonical bools, the uint8 range, and offset and length bounds. A precompile that reverts and burns all forwarded gas (R8 saw ~4.9M) can't drain the tx, because the calls are capped: `pqcKeyStatus` at 100,000 gas, `pqcVerify` at `75,000 + 8 × input length`. Running out of gas inside the call surfaces as `PqcUnavailable` and reverts the tx; it never turns into a silent `false`.

`deposit` fails closed too (IR-1 L-1, fixed in `45c4b5b`). It reads the `onBehalfOf` key before pulling tokens, so with inactive precompiles it reverts `PqcUnavailable` instead of accepting funds that could never leave. Test: `InternalReview1.t.sol: test_IR1_L1_depositFailsClosedOnInactivePrecompiles`.

Enforced by `PqcLib.provenKey` and `PqcLib.verify`.

Tests (`Pqc.t.sol`):
- empty, codeless or reverting precompiles: `test_bothEmpty_mainnetToday_failsClosed`, `test_keyStatus_empty0x_failsClosed`, `test_verify_empty0x_failsClosed`, `test_keyStatus_codeless_failsClosed`, `test_keyStatus_reverting_failsClosed`, `test_verify_codeless_failsClosed`, `test_verify_reverting_failsClosed`;
- malformed returndata: `test_keyStatus_threeOutputSdkAbi_failsClosed`, `test_keyStatus_159Bytes_failsClosed`, `test_keyStatus_nonCanonicalRegistered_failsClosed`, `test_keyStatus_nonCanonicalProven_failsClosed`, `test_keyStatus_algorithmIdOverflow_failsClosed`, `test_keyStatus_offsetIntoHead_failsClosed`, `test_keyStatus_offsetOutOfBounds_failsClosed`, `test_keyStatus_lengthOutOfBounds_failsClosed`, `test_verify_nonCanonicalBool_failsClosed`, `test_verify_wrongReturnLength_failsClosed`;
- gas caps: `test_gasCap_verifyBurnerIsBounded`, `test_gasCap_keyStatusBurnerIsBounded`, `test_gasCap_starvedCallRevertsNeverSilentlyFalse`;
- key-status flags: `test_key_unregistered`, `test_key_registeredButNotProven`, `test_key_provenButNotRegistered`, `test_key_wrongAlgorithm`, `test_key_wrongLength`.

### 3.9 Key rotation

The verify-once cache is bound to `keccak256(pubkey)`. When a maker rotates their PQC key natively, every approval cached under the old key and every order signed with it is suspended while the new key is registered; a fill with an empty `sig` then reverts `BadSignatureLength`. Nobody can ride a cached approval after the key changes.

Suspended is not cancelled. If the maker rotates back to the old key, approvals cached under it and its still-valid signatures come back (IR-1 L-2). That can happen without intent, for example when a wallet restore re-derives the canonical key. The durable cancel-all is `bumpEpoch`, and wallets, the UI and the CLI should pair any rotation with an epoch bump. After IR-1 we renamed the tests whose names had claimed otherwise (`test_keyRotation_suspendsOrdersWhileNewKeyIsRegistered`, `test_fill_keyRotation_suspendsCachedApproval`, `test_fill_rotateABA_afterReapprovalUnderB_needsFreshVerifyUnderA`), and `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt` pins the revival case.

If a maker's key becomes unproven or moves to another algorithm, withdraw, cancel and epoch revert until the key is repaired natively (IR-1 I-7). There is no admin escape hatch, on purpose.

Enforced by `EbbSettlement._approve`; `PqcLib.provenKey` runs on every fill, cache hits included.

Tests: `EbbSettlement.t.sol`: `test_fill_keyRotation_suspendsCachedApproval`, `test_fill_rotateABA_afterReapprovalUnderB_needsFreshVerifyUnderA`, `test_bumpEpoch_killsAllOpenOrders_newEpochOrdersWork`. `InternalReview1.t.sol`: `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`. `Pqc.t.sol`: `test_cacheHit_stillNeedsLiveKeyStatus`, `test_key_cachedOrderStopsWhenKeyUnproven`. `RealSignatures.t.sol`: `test_realSig_fill_thenRotation_thenReSign`. `QDayAttack.t.sol`: `test_keyRotation_suspendsOrdersWhileNewKeyIsRegistered`.

### 3.10 The verify-once cache

By design, once an order is approved under the maker's current key, later partial fills may pass an empty `sig`. The cache can't be poisoned: `approvedKeyHash` is written only after `pqcVerify` returns exactly 1. A front-runner with a different valid signature produces the same approval, and an invalid one reverts. A tampered order can't ride the cache, because it has a different `orderHash` and so no entry. Cancels, epoch bumps and the deadline are checked on every fill before the cache is consulted (`_checkFillable`).

Tests: `EbbSettlement.t.sol`: `test_fill_partial_thenCacheHitWithEmptySig`, `test_fill_cacheHit_ignoresGarbageSig`, `test_cancel_partiallyFilledOrderStopsFilling`. `QDayAttack.t.sol`: `test_attack_tamperedOrderCannotRideTheCache`. `Pqc.t.sol`: `test_cacheHit_stillNeedsLiveKeyStatus`.

### 3.11 Hostile tokens

A token can charge a fee on transfer; as the sell token, the filler bears it. It can return `false`, return nothing, return short or non-canonical data, have no code, try to re-enter through a transfer hook, or rebase (unsupported, IR-1 I-3).

None of that inflates a deposit credit, which is the measured balance delta. As the buy token it can't underpay (`TransferShortfall`). A false-returning transfer is never accepted, and one transient lock covers every entrypoint, so re-entry fails.

Enforced by `SafeTransfer`, `EbbSettlement._pull` and `TransientReentrancyGuard`.

Tests (`Tokens.t.sol`, 18 tests):
- fee-on-transfer: `test_feeOnTransfer_depositCreditsReceivedAmount`, `test_feeOnTransfer_fullFeeDepositRevertsZero`, `test_feeOnTransfer_asBuyToken_revertsShortfall`, `test_feeOnTransfer_asSellToken_fillerBearsTheFee`;
- short-changing: `test_shortChange_asBuyToken_revertsShortfall`, `test_balanceDecreasingToken_revertsShortfall`;
- return values: `test_falseReturn_*`, `test_noReturnToken_worksEverywhere`, `test_nonCanonicalTrueReturn_rejected`, `test_shortReturn_rejected`, `test_codelessSellToken_cannotBePaidOut`;
- reentrancy: `test_reentrancy_viaSellTokenPayout_everyEntrypointBlocked`, `test_reentrancy_viaBuyTokenPull_blocked`, `test_reentrancy_viaDepositAndWithdraw_blocked`, `test_reentrancy_lockReleasedAfterCall`;
- invariant: `invariant_balancesBackedExactly` (Σ internal balances = tokens held).

### 3.12 Front-running and MEV

Someone can take an order before the intended solver, or before a maker's cancel lands. That is a fill at or above the signed curve, which the maker already agreed to. A proposer can skew `block.timestamp` slightly and move the price along the curve. Anyone can move the demo AMM's spot price to bait a solver into an unprofitable fill (IR-1 I-9), at the solver's cost.

Nobody can fill below the curve or after a cancel that is already mined, push the price below `endBuyAmount`, fill after `deadline`, or move the maker's price at all.

Makers who want a designated filler first can set `exclusiveFiller` / `exclusivityEnd` (`test_fill_exclusivity_onlyExclusiveFillerDuringWindow`). Solvers should apply a sanity band or TWAP to their reference price; that is future work.

## 4. Residual risks

These are the things Ebb does not protect against, roughly in order of how much they matter to a real user.

Funds in the maker's EOA are outside Ebb. A stolen ECDSA key plus an open window can move them, as on any EVM account. The whole design depends on the maker keeping trading funds deposited, and nothing in the contract can enforce that.

Rotation is not a cancel-all (IR-1 L-2). A maker who rotates their PQC key after a scare and believes their old orders are dead is wrong: rotating back, deliberately or through a wallet restore, revives them, cached approvals included. Only `bumpEpoch` kills them for good. This is documented and tested, but a user who never reads the docs will not know it, which is why the UI and CLI should pair rotation with an epoch bump.

Proceeds can go only to PQC-registered accounts (the M-1 fix). Fresh cold wallets and contracts can't be recipients or `onBehalfOf`. If a recipient's key later stops qualifying, its balance is frozen until the key is repaired natively, and there is no admin to help (I-7). We chose a frozen balance over a stealable one.

Phishing in the shared `qorechain-msg-v1` namespace (IR-1 I-8). Any dApp can ask a user to sign text that begins "Ebb withdraw v1 …", and QoreX will sign it. The plain-text format and a QoreX prompt that shows the whole message are the only mitigation, and they depend on the user reading the prompt.

The precompiles are the root of trust, and so is the native PQC module's guarantee that a stolen ECDSA key can't register or rotate a key for an account that already has one. We verified that on testnet for window open and key rotation (R8 §4); we can't verify it in general.

The relay can censor. Alternative relays and the CLI are the mitigation, and they only help a maker who notices.

Solver timing: makers get the market-clearing point of their own curve, which is not necessarily the best possible fill.

Read-only reentrancy on views (IR-1 I-4) matters only to third-party integrators that read Ebb state from token hooks.

qUSD, qETH and MiniAMM are test contracts, not production assets. On mainnet the precompiles are inactive, so every PQC path fails closed and Ebb is not deployable there until they activate.

## 5. Internal review findings

Independent internal review #1 (W7, [`docs/audit/internal-review-1.md`](audit/internal-review-1.md)) found no Critical and no High issues. [AUDIT.md](AUDIT.md) has the full mapping, including the QCAI stages.

| ID | Severity | Finding | Status |
|---|---|---|---|
| M-1 | Medium | Credits to an account with no PQC key go to its first registrant | Fixed (`45c4b5b`): a proven key is required for `onBehalfOf` and for a non-maker `recipient` on every fill. 9 `test_IR1_M1_*` tests |
| L-1 | Low | `deposit` doesn't fail closed with inactive precompiles | Fixed by the M-1 change. `test_IR1_L1_depositFailsClosedOnInactivePrecompiles` |
| L-2 | Low | Rotating back to an old key revives orders and cached approvals | Documented: rotation suspends; `bumpEpoch` is the durable cancel-all. Tests renamed; `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt` |
| L-3 | Low | Funds credited to `address(this)` are locked | Fixed: reverts `ZeroAddress`. `test_IR1_L3_*` |
| I-1 | Info | `fillBatch` all-or-nothing lets a maker grief solvers | Accepted by design. NatSpec tells solvers to simulate first, and the solver splits failing batches. `test_IR1_I1_fillBatchSameOrderTwiceSecondOnCache`. Best-effort batch is future work |
| I-2 | Info | Dust-splitting can't underpay (quantified) | No action |
| I-3 | Info | Rebasing and reflection tokens | Unsupported, documented |
| I-4 | Info | Read-only reentrancy on views | Documented (§4) |
| I-5 | Info | `deposit` writes state after its external call, contrary to a "CEI" comment | Fixed: comment corrected (`45c4b5b`) |
| I-6 | Info | Indexer notes for `Cancelled` and `OrderApproved` | The relay indexer keys cancels on `(maker, hash)` and checks `order.maker` (`apps/relay/README.md`) |
| I-7 | Info | No escape hatch if the maker's key stops qualifying | By design, documented (§3.9) |
| I-8 | Info | Shared message namespace, so phishing is possible | Documented (§4). The UI shows the full message |
| I-9 | Info | The demo AMM spot price is manipulable | Solver-side risk only. TWAP or sanity band is future work |
