# Ebb audit: two-stage QCAI plus an independent internal review

This follows the format of the QoreChain workshop vault's `audit/README.md`: audit the draft, fix every finding with a test, then re-audit the final code. Reports live in [`docs/audit/`](audit/).

| Stage | Input | Tool and setting | Report | Score / risk |
|---|---|---|---|---|
| **Stage 1** (first complete draft) | `contracts/src/EbbSettlement.sol` + libs, flattened at commit **`6d41e84`** → [`docs/audit/stage1-EbbSettlement.flat.sol`](audit/stage1-EbbSettlement.flat.sol) | dashboard.qorechain.io → AI Audit → **"Ethereum (EVM/Solidity)"** | TODO(Leo): `docs/audit/stage1-qcai.pdf`, public link TODO | TODO / TODO |
| **Internal review #1** (W7, independent AI reviewer, did not write the code) | `main` after the stage-1 draft (cross-maker cancel fix and gas caps included) | Manual line-by-line read, `forge test` in both modes, 7 PoC tests | [`docs/audit/internal-review-1.md`](audit/internal-review-1.md) | 0 Critical, 0 High, 1 Medium, 3 Low, 9 Info |
| **Stage 2** (final) | Final `EbbSettlement` + libs, flattened at commit TODO → `docs/audit/stage2-EbbSettlement.flat.sol` | Same setting | TODO(Leo): `docs/audit/stage2-qcai.pdf`, public link TODO | TODO / TODO |

To reproduce the audit input:

```bash
cd contracts && forge flatten src/EbbSettlement.sol -o ../docs/audit/stage2-EbbSettlement.flat.sol
```

Paste the output into the AI Audit page. The "QoreChain" setting is for CosmWasm/Rust; Solidity uses "Ethereum (EVM/Solidity)" (R7).

## Findings and fixes

The **Source** column says where each finding came from: QCAI stage 1, the internal review (IR-1), the builder's own review before stage 1, or QCAI stage 2. Zero findings is not required. What matters is that every finding is fixed and tested, or accepted with a reason.

| # | Source | Severity | Finding | Fix (commit) | Test |
|---|---|---|---|---|---|
| B-1 | Builder self-review (W1), present in the stage-1 draft on purpose | Medium (our rating) | Cancellation was keyed by order hash only, so a maker could sign a CANCEL naming *another* maker's order hash and freeze it | Per-maker cancellation `isCancelled[maker][hash]`; a fill checks `isCancelled[order.maker][hash]` (`72bd26c`) | `test_cancel_crossMaker_hasNoEffect`, `test_cancel_ownCancelStillWorksAfterCrossMakerAttempt`, `test_cancel_aliceSigCannotBeRelabelledAsBob`, `test_attack_griefCancelWithOwnRegisteredKey` |
| B-2 | Builder self-review (W1), after R8 | Low (our rating) | A reverting precompile burns all forwarded gas (R8 saw ~4.9M) | Gas caps: `pqcKeyStatus` 100,000; `pqcVerify` `75,000 + 8 × input length`. Out-of-gas surfaces as `PqcUnavailable` (`72bd26c`) | `test_gasCap_verifyBurnerIsBounded`, `test_gasCap_keyStatusBurnerIsBounded`, `test_gasCap_starvedCallRevertsNeverSilentlyFalse` |
| Q1-1 | QCAI stage 1 | TODO | TODO(Leo): paste the stage-1 findings here, one row each | TODO | TODO |
| Q1-… | QCAI stage 1 | TODO | TODO | TODO | TODO |
| M-1 | Internal review | Medium | Credits to an address with no PQC key (`deposit(onBehalfOf)`, or a fill's `recipient`) go to whoever registers that account's first PQC key | Require `PqcLib.provenKey` for `onBehalfOf`, and for `recipient` when it differs from the maker (SPEC §8). TODO(commit) | TODO: unregistered `recipient` reverts `PqcKeyNotProven(recipient)`; unregistered `onBehalfOf` reverts; contract recipient reverts |
| L-1 | Internal review | Low | `deposit` does not fail closed when the precompiles are inactive | Fixed by M-1 (`deposit` reads the `onBehalfOf` key). TODO(commit) | TODO: `deposit` with empty precompiles reverts `PqcUnavailable` |
| L-2 | Internal review | Low | Rotating back to an old key revives its orders and cached approvals; "rotation = cancel-all" was overstated | Docs and SPEC §8 corrected: `bumpEpoch` is the durable cancel-all. Misleading tests renamed and an A→B→A revival test added. TODO(commit) | TODO: A→B→A with no fill under B pins the chosen behaviour |
| L-3 | Internal review | Low | Funds credited to `address(this)` are locked forever | Revert when `onBehalfOf == address(this)` or `recipient == address(this)` (SPEC §8). TODO(commit) | TODO: deposit or fill crediting the settlement reverts |
| I-1 | Internal review | Info | `fillBatch` is all-or-nothing, so a maker can grief a solver's batch | Accepted (SPEC design). The solver estimates first and splits failing batches (`apps/solver`) | Solver unit tests ("splitting a reverting batch") |
| I-2 | Internal review | Info | Dust-splitting a fill can't underpay (sum of ceilings ≥ ceiling of sum) | No change | `testFuzz_partialFills_sumBoundedAndPaidAtLeastCurve`, `testFuzz_buyOwed_ceilsInMakersFavour` |
| I-3 | Internal review | Info | Rebasing and reflection tokens break exact backing | Unsupported, documented (contracts README, THREAT_MODEL §3.11) | `invariant_balancesBackedExactly` (standard tokens) |
| I-4 | Internal review | Info | Read-only reentrancy on views during a fill | Documented (THREAT_MODEL §4) | — |
| I-5 | Internal review | Info | `deposit` writes state after the external call, contrary to a "CEI" comment | Comment corrected. TODO(commit) | `test_reentrancy_viaDepositAndWithdraw_blocked` |
| I-6 | Internal review | Info | `Cancelled` / `OrderApproved` emission semantics for indexers | Relay indexer keys cancels on `(maker, hash)` and checks `order.maker` | Relay tests ("per-maker cancel") |
| I-7 | Internal review | Info | No escape hatch if the maker's key stops qualifying | By design (no admin), documented | `test_key_cachedOrderStopsWhenKeyUnproven` |
| I-8 | Internal review | Info | Shared `qorechain-msg-v1` namespace allows phishing for "Ebb …" texts | Plain-text format; the UI and QoreX show the full message. Documented | `test_messageKindsAreDomainSeparated` |
| I-9 | Internal review | Info | Demo `MiniAMM` spot price is manipulable; LP adds are donations | Demo only; solver-side risk. TWAP is future work | — |
| Q2-1 | QCAI stage 2 | TODO | TODO(Leo): paste the stage-2 findings, and mark each as fixed / accepted / false positive with a reason | TODO | TODO |

**Test-quality items from IR-1** (not vulnerabilities): add a metered precompile mock at the real 25,000 + 8/byte cost, add rotation-without-re-sign and price ghosts to the invariant handler, and rename the misleading rotation tests. Status: TODO(fix commit).

## "Quantum readiness: Not scored", and why

The QCAI report shows **Quantum Readiness: Not scored** for the "Ethereum (EVM/Solidity)" setting. That is how the tool behaves for every Solidity contract (R5, R7), not a judgement on Ebb. Here is the post-quantum design the score would otherwise cover:

1. **No classical authority.** Nothing in the contract calls `ecrecover`, and `msg.sender` grants no authority. Every token-out path, and every state change that can freeze orders, needs an ML-DSA-87 (FIPS 204, security level 5) signature.
2. **On-chain verification through QoreChain's precompile.** Signatures are checked by `pqcVerify` at `0x…0a01` over the exact `qorechain-msg-v1|qorechain-diana|…` bytes the maker signed. The contract rebuilds those bytes itself, binding the EVM chain id, the settlement address and the Cosmos chain id.
3. **Chain-registered keys, read live.** The public key comes from `pqcKeyStatus(maker)` at `0x…0a02` at call time. It must be registered, algorithm 1 (ML-DSA-87), possession-proven and 2,592 bytes long. Nobody can submit their own public key, and key rotation on chain is reflected immediately: the verify-once cache is bound to `keccak256(pubkey)`.
4. **Fail closed.** An inactive (mainnet today), reverting or malformed precompile reverts `PqcUnavailable`. It never succeeds silently.
5. **Quantum-safe transaction admission.** Bot accounts send EVM txs only through windows opened by a hybrid (secp256k1 + ML-DSA-87) native tx and scoped by `allowed_targets`. A stolen ECDSA key alone can't open a window (R8 §4).
6. **Tested with real ML-DSA-87.** `RealSignatures.t.sol` and `CrossLang.t.sol` use real 4,627-byte signatures. ffi mode re-runs the unit suites with real signing and verification through `@noble/post-quantum`. R8 verified the same message format against the live precompile.

The full attacker-by-attacker analysis is in [THREAT_MODEL.md](THREAT_MODEL.md).
