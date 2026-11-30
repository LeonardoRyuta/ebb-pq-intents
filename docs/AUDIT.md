# Ebb audit: two QCAI stages and an internal review

What's at stake: `EbbSettlement` holds makers' trading funds, and the only thing between those funds and an attacker with a stolen ECDSA key is the contract's ML-DSA-87 checks. A bug here is a theft, not a UX problem.

The evidence: an internal review by an agent that hadn't written the code, an automated QCAI audit run on the draft and again on the deployed code, 256 Foundry tests in two modes, and a live drill on testnet. The most serious bug so far is M-1, found by the internal review: the first deployment would credit a balance to an address with no PQC key, which whoever registers that address first would own. None of our own tests had tried it, and the drill against that deployment scored 14/16. After the fix (`45c4b5b`) it scored 16/16. [Below](#m-1-before-and-after-on-testnet) are both runs side by side.

QCAI stage 1 scored the draft 85/100, risk MEDIUM, with 5 findings. That draft (`6d41e84`) still contained both B-1 and M-1; QCAI reported neither. Its five findings are triaged [below](#qcai-stage-1-findings): none needed a code change, and each decision has a test in `contracts/test/QCAI1.t.sol`.

QCAI stage 2 read the final code (`45c4b5b`, the source deployed on testnet) and again scored 85/100, MEDIUM, with 5 findings. Three repeat stage 1 with a different emphasis, two are new (the epoch bump and front-running). None needed a code change; the new tests are in `contracts/test/QCAI2.t.sol`. [Triage below](#qcai-stage-2-findings). Stage 2 did not mention B-1 or M-1, both fixed by then.

The dashboard's AI Audit page has no shareable report link, only Export PDF, so both PDFs are committed here.

We follow the format of the QoreChain workshop vault's `audit/README.md`: audit the draft, fix every finding with a test, then audit the final code again. Reports live in [`docs/audit/`](audit/).

| Stage | Input | Tool and setting | Report | Score / risk |
|---|---|---|---|---|
| Stage 1 (first complete draft) | `contracts/src/EbbSettlement.sol` + libs, flattened at commit `6d41e84` → [`docs/audit/stage1-EbbSettlement.flat.sol`](audit/stage1-EbbSettlement.flat.sol) | dashboard.qorechain.io → AI Audit → "Ethereum (EVM/Solidity)", network Testnet, 2026-11-29 | [`stage1-2026-11-29-qcai.pdf`](audit/stage1-2026-11-29-qcai.pdf), transcript [`stage1-2026-11-29-qcai.md`](audit/stage1-2026-11-29-qcai.md) | 85/100 / MEDIUM, 5 findings |
| Internal review #1 (W7, an AI reviewer that did not write the code) | `main` after the stage-1 draft (cross-maker cancel fix and gas caps included) | Line-by-line read, `forge test` in both modes, 7 PoC tests | [`docs/audit/internal-review-1.md`](audit/internal-review-1.md) | 0 Critical, 0 High, 1 Medium, 3 Low, 9 Info. All fixed or documented in `45c4b5b` |
| Stage 2 (final) | Final `EbbSettlement` + libs, flattened at commit `45c4b5b` (the deployed source) → [`docs/audit/stage2-EbbSettlement.flat.sol`](audit/stage2-EbbSettlement.flat.sol) | Same setting, 2026-11-30 | [`stage2-2026-11-30-qcai.pdf`](audit/stage2-2026-11-30-qcai.pdf), transcript [`stage2-2026-11-30-qcai.md`](audit/stage2-2026-11-30-qcai.md) | 85/100 / MEDIUM, 5 findings |

To reproduce the audit input:

```bash
cd contracts && forge flatten src/EbbSettlement.sol -o ../docs/audit/stage2-EbbSettlement.flat.sol
```

Paste the output into the AI Audit page. The "QoreChain" setting is for CosmWasm/Rust; Solidity goes under "Ethereum (EVM/Solidity)" (R7).

## Findings and fixes

The Source column says where each finding came from: our own review before stage 1 (B), QCAI stage 1 (Q1), the internal review (IR-1) or QCAI stage 2 (Q2). The goal is not zero findings. It is that every finding is either fixed with a test or accepted with a reason.

| # | Source | Severity | Finding | Fix (commit) | Test |
|---|---|---|---|---|---|
| B-1 | Builder self-review (W1), deliberately left in the stage-1 draft | Medium (our rating) | Cancellation was keyed by order hash only, so a maker could sign a CANCEL naming another maker's order hash and freeze it | Per-maker cancellation `isCancelled[maker][hash]`; a fill checks `isCancelled[order.maker][hash]` (`72bd26c`) | `test_cancel_crossMaker_hasNoEffect`, `test_cancel_ownCancelStillWorksAfterCrossMakerAttempt`, `test_cancel_aliceSigCannotBeRelabelledAsBob`, `test_attack_griefCancelWithOwnRegisteredKey` |
| B-2 | Builder self-review (W1), after R8 | Low (our rating) | A reverting precompile burns all forwarded gas (R8 saw ~4.9M) | Gas caps: `pqcKeyStatus` 100,000; `pqcVerify` `75,000 + 8 × input length`. Out-of-gas surfaces as `PqcUnavailable` (`72bd26c`) | `test_gasCap_verifyBurnerIsBounded`, `test_gasCap_keyStatusBurnerIsBounded`, `test_gasCap_starvedCallRevertsNeverSilentlyFalse` |
| Q1-1 … Q1-5 | QCAI stage 1 | 1 High, 2 Medium, 1 Low, 1 Info (QCAI's ratings) | Reentrancy, unchecked underflow, access control, unbounded cancel loop, ERC-20 inheritance; see [QCAI stage 1 findings](#qcai-stage-1-findings) | No source change; each justified | `contracts/test/QCAI1.t.sol` (12 tests) |
| M-1 | Internal review | Medium | Credits to an address with no PQC key (`deposit(onBehalfOf)`, or a fill's `recipient`) go to whoever registers that account's first PQC key | `deposit` requires `PqcLib.provenKey(onBehalfOf)` before pulling tokens. `fill` requires the recipient's proven key whenever `recipient != maker`, on every fill including cache hits. Reuses `PqcKeyNotProven(account)` (`45c4b5b`) | 9 tests in `InternalReview1.t.sol`: `test_IR1_M1_fillToUnregisteredRecipientReverts`, `…ContractRecipientReverts`, `…UnprovenRecipientReverts`, `…RegisteredRecipientWorks`, `test_IR1_M1_explicitRecipientEqualToMakerNeedsNoExtraCheck`, `test_IR1_M1_depositOnBehalfOfUnregisteredReverts`, `…ContractReverts`, `test_IR1_M1_firstRegistrantCannotClaimAnything`, `test_IR1_M1_recipientKeyCheckedEveryFill_evenOnCacheHit` |
| L-1 | Internal review | Low | `deposit` does not fail closed when the precompiles are inactive | Fixed by the M-1 change (`45c4b5b`) | `test_IR1_L1_depositFailsClosedOnInactivePrecompiles` |
| L-2 | Internal review | Low | Rotating back to an old key revives its orders and cached approvals; "rotation = cancel-all" was overstated | Docs only: rotation suspends orders; `bumpEpoch` is the durable cancel-all (SPEC §8, contracts README, `_approve` NatSpec). Misleading test names corrected (`45c4b5b`) | `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`, `test_keyRotation_suspendsOrdersWhileNewKeyIsRegistered`, `test_fill_rotateABA_afterReapprovalUnderB_needsFreshVerifyUnderA` |
| L-3 | Internal review | Low | Funds credited to `address(this)` are locked forever | `onBehalfOf == settlement` or `recipient == settlement` reverts `ZeroAddress` (`45c4b5b`) | `test_IR1_L3_depositOnBehalfOfSettlementReverts`, `test_IR1_L3_fillWithSettlementRecipientReverts` |
| I-1 | Internal review | Info | `fillBatch` is all-or-nothing, so a maker can grief a solver's batch | Accepted (SPEC design). NatSpec tells solvers to simulate first (`45c4b5b`). The solver estimates first and splits failing batches (`apps/solver`) | `test_IR1_I1_fillBatchSameOrderTwiceSecondOnCache`; solver unit tests ("splitting a reverting batch") |
| I-2 | Internal review | Info | Dust-splitting a fill can't underpay (sum of ceilings ≥ ceiling of sum) | No change | `testFuzz_partialFills_sumBoundedAndPaidAtLeastCurve`, `testFuzz_buyOwed_ceilsInMakersFavour` |
| I-3 | Internal review | Info | Rebasing and reflection tokens break exact backing | Unsupported, documented (contracts README, THREAT_MODEL §3.11) | `invariant_balancesBackedExactly` (standard tokens) |
| I-4 | Internal review | Info | Read-only reentrancy on views during a fill | Documented (contracts README trust section, THREAT_MODEL §4) | none |
| I-5 | Internal review | Info | `deposit` writes state after the external call, contrary to a "CEI" comment | Comment corrected (`45c4b5b`) | `test_reentrancy_viaDepositAndWithdraw_blocked` |
| I-6 | Internal review | Info | `Cancelled` / `OrderApproved` emission semantics for indexers | Documented in the contracts README. The relay indexer keys cancels on `(maker, hash)` and checks `order.maker` | Relay tests ("per-maker cancel") |
| I-7 | Internal review | Info | No escape hatch if the maker's key stops qualifying | By design (no admin), documented in the contracts README trust section | `test_key_cachedOrderStopsWhenKeyUnproven` |
| I-8 | Internal review | Info | Shared `qorechain-msg-v1` namespace allows phishing for "Ebb …" texts | Plain-text format; the UI and QoreX show the full message. Documented | `test_messageKindsAreDomainSeparated` |
| I-9 | Internal review | Info | Demo `MiniAMM` spot price is manipulable; LP adds are donations | Demo only; solver-side risk. TWAP is future work | none |
| Q2-1 … Q2-5 | QCAI stage 2 | 2 Medium, 2 Low, 1 Info (QCAI's ratings) | Epoch bump, `_settle` overflow, withdraw external call, unbounded cancel loop, batch front-running; see [QCAI stage 2 findings](#qcai-stage-2-findings) | No source change; each justified | `contracts/test/QCAI2.t.sol` (5 tests) plus the `QCAI1.t.sol` tests for the repeats |

## QCAI stage 1 findings

Run on 2026-11-29 against the flattened draft at `6d41e84` (sha256 prefix `6e5e9dd1ad79f36d`, 48,009 bytes). Result: security score 85/100, risk MEDIUM, quantum safe "Not scored" (see [below](#quantum-readiness-not-scored)). Findings as transcribed from the report panel ([`stage1-2026-11-29-qcai.md`](audit/stage1-2026-11-29-qcai.md)); the severity is QCAI's.

| # | QCAI severity | Finding (QCAI's words, shortened) | Decision / Test |
|---|---|---|---|
| Q1-1 | High | Potential reentrancy via external calls: the transient-storage guard is there, but `_pull` performs external transfers that could be exploited | Not a bug; no code change. One transient-storage lock is shared by `deposit`, `fill`, `fillBatch`, `cancel`, `bumpEpoch` and `withdraw`, so a token that re-enters during a pull or payout gets `Reentrancy()`. Fills change all state before any token call. `deposit` credits after its pull because it measures what arrived, and the lock covers that window. Tests: `test_QCAI1_1_reentryFromFillPull_everyEntrypointRefused`, `test_QCAI1_1_reentryFromDepositPull_everyEntrypointRefused`, `test_QCAI1_1_reentryFromPayouts_everyEntrypointRefused` |
| Q1-2 | Medium | Potential underflow in balance updates in `_settle`, where `unchecked` is used | Not a bug; no code change. The `unchecked` subtraction runs only after `if (makerSellBalance < sellFill) revert InsufficientBalance()`, with only precompile staticcalls in between, under the lock. `withdraw` is the same. Tests: `test_QCAI1_2_fillOneAboveBalance_revertsInsufficientBalance`, `test_QCAI1_2_fillExactBalance_leavesZero`, `testFuzz_QCAI1_2_fillDebitNeverUnderflows`, `testFuzz_QCAI1_2_withdrawDebitNeverUnderflows` |
| Q1-3 | Medium | Missing access control on critical functions: `deposit` and `withdraw` have no access control beyond the reentrancy guard | By design; no code change. Authority is the maker's ML-DSA-87 signature against the key the chain reports, not `msg.sender`. Anyone can relay a withdraw, but funds move only with a valid signature and only to the signed `to`. `deposit` only adds funds, and credits only addresses with a proven key (M-1). Tests: `test_QCAI1_3_anyRelayerCanSubmitValidWithdraw_fundsGoToSignedTo`, `test_QCAI1_3_withdrawWithoutValidMakerSigRefused_evenFromMaker`, `test_QCAI1_3_depositIsPermissionlessButCreditsOnlyProvenKeys` |
| Q1-4 | Low | Unbounded loop in `cancel` over the order-hash array | Accepted; no code change. The loop runs over the caller's own calldata and writes only the signer's own slots, the submitter pays for it, and it can't affect anyone else. The 30M per-tx gas cap bounds it: measured about 24.6k gas per hash (100 hashes: 2.66M, 500: 12.5M), so roughly 1,200 hashes fit in one tx. Test: `test_QCAI1_4_cancelGasIsLinearAndPaidByCaller_otherUsersUnaffected` |
| Q1-5 | Info | ERC-20 compliance: uses a SafeTransfer library, but doesn't explicitly inherit an ERC-20 interface | Noted; no code change. The settlement isn't a token. It uses low-level `SafeTransfer` on purpose, because typed `IERC20` calls revert on USDT-style tokens that return nothing. Test: `test_QCAI1_5_lowLevelCallsSupportNoReturnTokens` |

Not reported by stage 1, though present in the input: B-1 (cross-maker cancel, which we left in the draft on purpose) and M-1 (credits to unregistered addresses). None of the five led to a source change, so the testnet deployment is unchanged. Stage 2 then ran on the final code.

## QCAI stage 2 findings

Run on 2026-11-30 against the flattened final source at `45c4b5b` (sha256 prefix `1ffa72852742a9ce`, 52,669 bytes; the pasted text was hashed in the browser and matched). This is the code deployed at `0x0c2d…5955`; `contracts/src` hasn't changed since. Result: 85/100, risk MEDIUM, quantum safe "Not scored". Transcript: [`stage2-2026-11-30-qcai.md`](audit/stage2-2026-11-30-qcai.md); the severity is QCAI's.

| # | QCAI severity | Finding (QCAI's words, shortened) | Decision / Test |
|---|---|---|---|
| Q2-1 | Medium | Privilege escalation via epoch bump: anyone can call `bumpEpoch` for a maker; abuse is possible "if a malicious actor can predict or manipulate the epoch sequence" | Not a bug; no code change. Anyone may relay a bump, but the value comes from the maker's ML-DSA-87 signature over that exact maker and epoch, bound to chain and settlement. Knowing the next epoch gives an attacker nothing to sign with, a signature for epoch 5 can't set 6 or apply to another maker, and a replay fails `EpochNotIncreasing`. Tests: `test_QCAI2_1_strangerCannotBumpWithoutMakersSig`, `test_QCAI2_1_relayedBumpAppliesOnlyTheSignedValue`, and the existing `test_attack_bumpEpoch_asMakerEOA`, `test_bumpEpoch_revertsSigForOtherEpoch` |
| Q2-2 | Low | Overflow in `_settle` balance updates, where `unchecked` is used | Repeat of Q1-2. The only `unchecked` line is the maker's debit, after the `InsufficientBalance` check; the recipient credit and `filledSell` use checked arithmetic, and `filledSell + sellFill <= sellAmount` is checked first. Tests: the Q1-2 tests in `QCAI1.t.sol` |
| Q2-3 | Medium | Reentrancy risk in `withdraw`: external calls via `SafeTransfer`, "risk if the external call fails or reverts" | Not a bug; no code change. Re-entry from the payout gets `Reentrancy()` (Q1-1's payout test). A failing or `false`-returning token reverts the whole call, so the debit and the nonce bump roll back, and the same signature works later, once. Tests: `test_QCAI2_3_failedWithdrawPayoutRollsBackDebitAndNonce`, `test_QCAI1_1_reentryFromPayouts_everyEntrypointRefused` |
| Q2-4 | Low | Unbounded loop in `cancel` | Repeat of Q1-4; accepted. Test: `test_QCAI1_4_cancelGasIsLinearAndPaidByCaller_otherUsersUnaffected` |
| Q2-5 | Info | No front-running protection for `fillBatch` | Accepted by design. Solvers compete; whoever lands first pays the maker the curve price for that block, so the race can't underpay the maker. The loser's fill fails in the cheap step-1 checks (`Overfill`), before any signature verification. A maker who wants a protected head start signs `exclusiveFiller` / `exclusivityEnd`. Tests: `test_QCAI2_5_frontRunnerPaysMakerTheSameCurvePrice`, `test_QCAI2_5_exclusivityWindowBlocksFrontRunners` |

## M-1 before and after, on testnet

M-1 is the finding that mattered. QoreChain lets the first PQC key registration for an account win. Our first deployment would credit an internal balance to any address: a deposit's `onBehalfOf`, or a fill's `recipient`. If that address had never registered a PQC key, whoever registered one for it first would own the credit, and a Q-Day attacker holding that address's ECDSA key can register first. Our suite never tried an unregistered or contract `recipient` or `onBehalfOf`, so nothing caught it; the reviewer listed exactly those as missing negative tests.

The fix is in `45c4b5b`: every credited address must already hold a proven key, checked with `PqcLib.provenKey` before tokens move. We redeployed and ran the same drill against both deployments, with the same attacker, victim and scenarios:

| Scenario | Pre-IR-1 deployment (`c03f3e7`, settlement `0x4f87…3d32`), 23:27 UTC | IR-1 deployment (`4997f8c`, settlement `0x0c2d…5955`), 23:33 UTC |
|---|---|---|
| 11a `deposit(qUSD, 1 qUSD, <fresh unregistered address>)` from the victim's EOA | Succeeded, [`0x62b60924…b60e`](https://dashboard.qorechain.io/explorer/tx/0x62b60924e955ff3d88d022b11088056878758df77acf3b53f4cfd1a8c182b60e): 1 qUSD credited to an address with no PQC key (`unregisteredCredit: 1000000`) | Refused, `PqcKeyNotProven(<fresh>)`, [`0x11ce7e2f…8b99`](https://dashboard.qorechain.io/explorer/tx/0x11ce7e2f59b61afbec7a1daf5e2bd630f7ea7cf6b15c21b7dd80109525768b99) |
| 11b solver fills a victim-signed order whose `recipient` has no PQC key | Succeeded as an `eth_call` (not broadcast, so the victim's funds never moved) | Refused, `PqcKeyNotProven(<recipient>)`, [`0xc0a82d38…fcf9`](https://dashboard.qorechain.io/explorer/tx/0xc0a82d38b7d546d05af1c5bb565414add104f4e5529da3d0729f13b641d0fcf9) |
| Total | 14/16 refused | 16/16 refused, 0 tokens moved |

Sources: `deployments/attack-2026-11-28T23-27-57Z.json` and `deployments/attack-latest.json`. The cost of the fix is real: you can no longer send proceeds to a fresh cold wallet or to a contract (THREAT_MODEL §4).

IR-1 also flagged three weaknesses in the tests themselves, all addressed in `45c4b5b`:

- The precompile stand-ins now charge the real gas, and the maximum-size withdrawal is proven to fit under the cap: `test_IR1_TQa_maxSizeWithdrawFitsUnderRealGasCap`.
- The invariant handler no longer re-signs on rotation, and a price invariant was added. We mutation-tested it: `invariant_noForbiddenAcceptance` fails if the cache ignores the key hash.
- The partial-fill fuzz now explores real multi-fill sequences: `testFuzz_partialFills_sumBoundedAndPaidAtLeastCurve`.

After the fixes there were 239 tests. With the QCAI stage-1 tests (`QCAI1.t.sol`) there were 251, and with stage 2's (`QCAI2.t.sol`) there are 256, all passing in fixture mode and in real-ML-DSA ffi mode.

## "Quantum readiness: Not scored"

The QCAI report shows Quantum Readiness: Not scored for the "Ethereum (EVM/Solidity)" setting. The tool does that for every Solidity contract (R5, R7); it is not a judgement on Ebb. This is what the score would have covered:

1. No classical authority. Nothing in the contract calls `ecrecover`, and `msg.sender` grants nothing. Every token-out path, and every state change that can freeze orders, needs an ML-DSA-87 (FIPS 204, security level 5) signature.
2. On-chain verification through QoreChain's precompile. `pqcVerify` at `0x…0a01` checks signatures over the exact `qorechain-msg-v1|qorechain-diana|…` bytes the maker signed. The contract rebuilds those bytes itself, binding the EVM chain id, the settlement address and the Cosmos chain id.
3. Chain-registered keys, read live. The public key comes from `pqcKeyStatus(maker)` at `0x…0a02` at call time and must be registered, algorithm 1 (ML-DSA-87), possession-proven and 2,592 bytes. Nobody can submit their own key, and a rotation on chain takes effect immediately because the verify-once cache is bound to `keccak256(pubkey)`.
4. Fail closed. An inactive (mainnet today), reverting or malformed precompile reverts `PqcUnavailable` and never succeeds silently.
5. Quantum-safe transaction admission. Bot accounts send EVM txs only through windows opened by a hybrid (secp256k1 + ML-DSA-87) native tx and scoped by `allowed_targets`. A stolen ECDSA key alone can't open a window (R8 §4).
6. Tested with real ML-DSA-87. `RealSignatures.t.sol` and `CrossLang.t.sol` use real 4,627-byte signatures, ffi mode re-runs the unit suites with real signing and verification through `@noble/post-quantum`, and R8 checked the same message format against the live precompile.

The attacker-by-attacker analysis is in [THREAT_MODEL.md](THREAT_MODEL.md).
