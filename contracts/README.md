# Ebb contracts

The on-chain half of **Ebb**, a post-quantum Dutch-auction intents exchange on QoreChain's EVM lane. The canonical spec is [`docs/SPEC.md`](../docs/SPEC.md). This file covers the design, the trust assumptions and how to run things.

> **Testnet only.** The demo tokens and the AMM are worthless test contracts. All keys in `test/fixtures/` are TEST-ONLY keys derived from fixed public seeds.

## Layout

| Path | What |
|---|---|
| `src/EbbSettlement.sol` | The settlement: internal balances, ML-DSA-authorised fill / cancel / epoch / withdraw. No owner, no admin, no upgradability, no ETH |
| `src/interfaces/IEbbSettlement.sol` | Structs, events, errors and the external surface, with NatSpec |
| `src/lib/PqcLib.sol` | Strict, gas-capped `staticcall` wrappers for `pqcKeyStatus` (0x…0a02) and `pqcVerify` (0x…0a01) |
| `src/lib/EbbMessages.sol` | Builds the exact SIGNED bytes (SPEC §2), with a hand-written lowercase hex encoder and decimal encoder |
| `src/lib/OrderLib.sol` | Type hash, order hash, validity rules, decay, `buyOwed` rounding |
| `src/lib/SafeTransfer.sol` | Minimal ERC-20 helpers: tolerates no-return tokens, rejects `false`, short returns and codeless tokens |
| `src/lib/TransientReentrancyGuard.sol` | One EIP-1153 transient lock shared by every state-changing entrypoint |
| `src/demo/EbbTestToken.sol`, `src/demo/MiniAMM.sol` | Demo qUSD/qETH faucet tokens and an x·y=k pool (0.3% fee) that serves as the solver's reference price |
| `script/Deploy.s.sol` | Deploys everything, seeds the AMM and writes `../deployments/<chainid>.json` |
| `script/GenFixtures.s.sol` | Regenerates `test/fixtures/mldsa87.json` (real ML-DSA-87 through ffi) |
| `ffi/` | Node ESM helpers (`@noble/post-quantum@0.7.1`, pinned, with a lockfile): `keygen.mjs`, `sign.mjs`, `verify.mjs` |
| `test/` | Unit, fuzz, invariant, attacker, real-signature and cross-language suites |

## Design

**Orders** are signed off chain and posted to a relay. A solver fills one by calling `fill(order, sig, sellFill)`. The filler pays `ceil(sellFill × decayed(t) / sellAmount)` of `buyToken`, which is credited **internally** to the recipient, and receives `sellFill` of `sellToken` out of the maker's internal balance. Decay is linear from `startBuyAmount` to `endBuyAmount` over `[startTime, endTime]`. Only the subtracted part is floored, so every rounding is in the maker's favour. The order's validity rules, exclusivity window, epoch and partial-fill rules are exactly as in SPEC §1 and §4.

**Every authority is ML-DSA-87.** Fills, cancels, epoch bumps and withdrawals all verify an ML-DSA-87 signature through the `pqcVerify` precompile, against the key that `pqcKeyStatus(maker)` reports *at call time*. That key must be registered, have algorithm id 1, be possession-proven and be 2592 bytes long. `msg.sender` is never an authority, so anyone may relay. A maker's ECDSA key can only *add* funds.

**Only accounts that can withdraw can be credited.** Every address that receives an internal credit must hold a registered, possession-proven ML-DSA-87 key at credit time: a deposit's `onBehalfOf`, and a fill's recipient when it differs from the maker (the maker's key is checked anyway). Otherwise the first party to register a key for a fresh account would own its credits (IR1 M-1). The check reuses `PqcKeyNotProven(account)`, whose argument names the offending account. Crediting the settlement itself reverts `ZeroAddress` (IR1 L-3). A side effect is that `deposit` also fails closed with `PqcUnavailable` where the precompiles are inactive (IR1 L-1).

**Verify once, cached per key.** The first fill of an order verifies the signature and stores `approvedKeyHash = keccak256(pubkey)`. Later partial fills skip the ~91k verify and the 4.6 KB of calldata, and may pass an empty `sig`. The cache is keyed by the *current* key hash, so rotating the PQC key on chain **suspends** every cached approval and every order signed under the old key, for as long as the old key is not the registered key. It is **not** a durable cancel-all: if the old key is ever registered again (for example, a wallet restore re-derives the canonical key), those orders revive, including cached ones that need no signature (IR1 L-2, `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`). **The durable cancel-all is `bumpEpoch`**, so wallets and the CLI should always pair a rotation with an epoch bump.

**Cancellation is per maker.** `cancel(maker, hashes, sig)` sets `isCancelled[maker][hash]`, and a fill checks `isCancelled[order.maker][hash]`. A CANCEL signed by one maker that names another maker's order hash is therefore recorded under the signer only and has no effect on that order. `bumpEpoch` kills every order from an older epoch, and replays of it are harmless (`newEpoch` must increase). Withdrawals use a sequential per-maker nonce plus a deadline.

**Checks, effects, interactions** (for fills, cancels, epoch bumps and withdrawals; `deposit` necessarily credits after its pull, because the credit is the measured delta, and the global lock makes that safe, IR1 I-5). Cheap checks run first (validity, deadline, epoch, cancel, exclusivity, amounts), then the key read, then the verify, then the balance check. Effects come next: `filledSell`, the maker's debit, the recipient's credit and the event. Last are the interactions: the `buyToken` pull is measured by balance delta (`TransferShortfall` if short, so fee-on-transfer and lying tokens can't underpay), then the `sellToken` payout. Deposits credit the measured delta. `fillBatch` is all-or-nothing, so a single entry that became unfillable reverts the batch and costs the solver its gas; solvers should simulate against the pending state first (IR1 I-1).

**Fail closed.** Every entrypoint, deposits included, touches the precompiles. An inactive precompile (mainnet today returns an empty `0x`), a reverting one, a codeless one, or returndata that is short or non-canonical all revert `PqcUnavailable`. The checks cover bools that aren't 0/1, a uint8 out of range, a pubkey offset or length out of bounds, and the SDK's wrong 3-output ABI. A wrong signature length reverts `BadSignatureLength` before any call is made.

**Gas caps on the precompiles.** R8 found that a reverting precompile burns all the gas it is forwarded. So `pqcKeyStatus` gets 100,000 gas (~10k measured), and `pqcVerify` gets `75,000 + 8 × calldata length` (the precompile charges 25,000 + 8/byte; 91,425 was measured for a real call, and the cap is ~136k). An out-of-gas inside the precompile surfaces as `PqcUnavailable`, which reverts the whole transaction. It never shows up as a silent `false`.

### Signed message format (SPEC §2)

```
SIGNED = "qorechain-msg-v1|" || COSMOS_CHAIN_ID || "|" || DATA          (COSMOS_CHAIN_ID is an immutable)
ORDER    Ebb order v1\nchain:<block.chainid>\nsettlement:<this>\norder:<orderHash>
CANCEL   Ebb cancel v1\nchain:..\nsettlement:..\nmaker:<maker>\norders:<keccak256(abi.encodePacked(hashes))>
EPOCH    Ebb epoch v1\nchain:..\nsettlement:..\nmaker:<maker>\nepoch:<newEpoch>
WITHDRAW Ebb withdraw v1\nchain:..\nsettlement:..\nmaker:..\ntoken:..\namount:..\nto:..\nnonce:..\ndeadline:..
```

The format follows these rules:
- Addresses and hashes are `0x` followed by lowercase hex. Integers are decimal without leading zeros.
- There is no trailing newline.
- The views `orderMessage`, `cancelMessage`, `epochMessage` and `withdrawMessage` return the exact bytes, prefix included.
- The testnet spike (R8) confirmed that `pqcVerify` checks pure ML-DSA-87 with an empty context over exactly these bytes.
- `test/CrossLang.t.sol` pins them to the TypeScript SDK through `test/fixtures/sdk-vectors.json`: 8 orders plus cancel, epoch and withdraw vectors, with real signatures.

## Trust assumptions

- **The PQC precompiles are the root of trust.** If `pqcVerify` returned `true` for everything, any order would fill (`test_verify_alwaysTrueStandIn_…` documents this). If `pqcKeyStatus` lied about a key, it could authorise that key.
- **Key registration and rotation** happen in QoreChain's native PQC module. The contract only *reads* the current key. It assumes a stolen ECDSA key can't rotate or register the PQC key (registration is one-shot, and rotation needs ML-DSA).
- **Block time** drives the price curve and the deadlines. A proposer's small timestamp skew can move the price within the curve the maker signed, and never below `endBuyAmount`.
- **Solvers** choose *when* to fill, so they can wait for the worst price the maker signed. They can't fill below the curve, overfill, redirect proceeds, or fill after a cancel, an epoch bump or the deadline.
- **Relays** can censor or delay orders, but they can't forge or alter them.
- **Tokens.** The contract supports standard tokens, no-return tokens and fee-on-transfer tokens (it credits what arrives and rejects short pulls). Rebasing tokens aren't supported: internal balances don't rebase. Tokens sent to the contract directly, without `deposit`, are stranded.
- **The settlement never credits itself:** withdrawing to it, depositing on its behalf, or naming it as a recipient reverts `ZeroAddress`.
- **Recipients and `onBehalfOf` need a proven key at credit time.** If that key is later rotated away or stops qualifying (algorithm change, `possessionProven` false), the owner can't withdraw until it is repaired natively. With no admin there is no escape hatch, by design (IR1 I-7).
- **Indexers** must key cancellations on `(maker, orderHash)` and ignore `Cancelled` events whose maker is not `order.maker`. `OrderApproved` repeats after a rotation (IR1 I-6). Views are not locked during a fill (read-only reentrancy, IR1 I-4).

## Running the tests

```bash
git submodule update --init --recursive
cd contracts
forge build
forge fmt --check
forge test                                         # default / CI mode: FixturePqcVerify, no ffi
(cd ffi && npm ci)                                 # once, for the real ML-DSA mode
EBB_FFI=true FOUNDRY_PROFILE=ffi forge test        # real ML-DSA-87 verification and signing through vm.ffi
forge test --mc GasTest -vv                        # execution-gas numbers
forge coverage --report summary --no-match-coverage "(test|script)/"
```

**Two signing modes**, chosen per test contract in `test/utils/EbbBase.sol`:
- **Fixture mode** (the default). `FixturePqcVerify` is etched at 0x…0a01 and accepts only the exact (pk, message, sig) triples the test signed. The keys are the real 2592-byte ML-DSA-87 public keys from `test/fixtures/mldsa87.json`, and the signatures are 4627 bytes, so all sizes match production.
- **ffi mode** (`EBB_FFI=true`). `FfiPqcVerify` is etched at 0x…0a01 and runs `node ffi/verify.mjs`, a real noble ML-DSA-87 verification. It works from the etched address and through `STATICCALL`. `_sign` calls `node ffi/sign.mjs` (pure FIPS 204, empty context, deterministic). The whole unit suite then runs on real signatures over bytes that Solidity built.
- Both pqcVerify stand-ins **charge the real price**, 25,000 + 8 gas per input byte. So the tests prove that the gas caps are sufficient as well as bounded; `test_IR1_TQa_maxSizeWithdrawFitsUnderRealGasCap` does this at the maximum message size.
- Fuzz, invariant and gas suites always use fixture mode, because ffi would be far too slow in a hot loop.

`MockPqcKeyStatus` is etched at 0x…0a02. Since `vm.etch` copies code and not storage, it is configured through setter calls after etching. It keeps pubkeys as data-contract code, and burns ~2,500 + 3 gas per pubkey byte (~10k, as measured on testnet). It supports the registered and proven flags, the algorithm id, arbitrary pubkeys, rotation and clearing.

**Suites:**
- `EbbSettlement.t.sol`: every function and revert path, partial fills, the cache, rotation, exclusivity, `fillBatch` atomicity, cancel / epoch / withdraw replay, and cross-maker cancels.
- `Pqc.t.sol`: every precompile failure mode, the gas caps, and the exact precompile calldata.
- `Tokens.t.sol`: fee-on-transfer, false-returning, no-return, malformed-return, short-changing and balance-decreasing tokens, plus reentrancy through a malicious token into every entrypoint.
- `Decay.t.sol`: the decay table, the rounding direction, and fuzzing of monotonicity, bounds, `buyOwed × sellAmount ≥ decayed × sellFill`, and partial-fill sums.
- `EbbMessages.t.sol`: literal byte vectors, and encoders fuzzed against forge's own encoders.
- `RealSignatures.t.sol`: the committed real ML-DSA-87 triples, including rotation and re-signing.
- `CrossLang.t.sol`: the SDK vectors.
- `QDayAttack.t.sol`: an attacker who holds the maker's ECDSA key or a solver's key.
- `invariant/`:
  - Σ internal balances = tokens held, and `filledSell ≤ sellAmount`.
  - Cancellation is exactly the maker's own, and nothing is filled after a cancel or a stale epoch.
  - Every fill is authorised by a signature or a cache entry under the *current* key. The handler never re-signs on rotation, so a cache bug is caught; a mutation test confirmed this.
  - Every fill pays at least the curve: `paid × sellAmount ≥ decayed(t) × sellFill`.
  - No withdraw nonce is reused.
- `InternalReview1.t.sol`: regression tests for each finding of `docs/audit/internal-review-1.md`.

Regenerate the real-signature fixtures (deterministic, so no diff is expected): `FOUNDRY_PROFILE=ffi forge script script/GenFixtures.s.sol`.

## Gas

Execution gas, from `test/Gas.t.sol`. The `pqcVerify` stand-in there is near-free, and the `pqcKeyStatus` stand-in charges its real ~10k:

| Call | Contract exec gas (incl. key status) | Add for the real chain |
|---|---|---|
| `fill`, first fill of an order (verify + approve) | ~262k | `pqcVerify` 91,425 + tx intrinsic + calldata (EIP-7623 floor ~185k for the 4.6 KB signature) |
| `fill`, cache hit (empty `sig`) | ~137k | intrinsic (small calldata); +~10k if the recipient is a third party |
| `withdraw` | ~174k | `pqcVerify` 91,425 + calldata floor ~185k |

These numbers run in one test transaction and include first-touch (cold) SSTOREs: a new order slot, a new recipient balance and the token balances. Use `eth_estimateGas` on testnet for exact per-tx numbers.

## Deploying (testnet)

```bash
mkdir -p ../deployments            # forge only writes into an existing directory
cd contracts
COSMOS_CHAIN_ID=qorechain-diana forge script script/Deploy.s.sol \
  --rpc-url qore_testnet --broadcast --account <keystore> --sender <address>
```

The signer comes from forge's flags and is never read from the environment by the script. Open an EVM window first, with enough `maxTxs` (about 11 with the defaults) and **no** `allowedTargets`, because scoped windows refuse contract creation. Optional env: `QUSD_MINT_CAP`, `QETH_MINT_CAP`, `AMM_SEED_QUSD`, `AMM_SEED_QETH`.

## Flattened source for the QCAI audit

```bash
cd contracts
forge flatten src/EbbSettlement.sol -o ../docs/audit/EbbSettlement.flat.sol
```

Paste the output into dashboard.qorechain.io → AI Audit → "Ethereum (EVM/Solidity)". The flattened file contains the settlement and its libraries, and has no external dependencies.

## Static analysis

The `[lint]` section in `foundry.toml` excludes four lints, each reviewed:
- `block-timestamp`: the price curve is defined in block time.
- `require-revert-in-loop` and `calls-loop`: `fillBatch` and `cancel` are atomic on purpose.
- `encode-packed-collision`: the signed text uses labelled, fixed-format fields. The rationale is in `EbbMessages.sol`.

The remaining inline suppressions sit next to a one-line justification: events after a precompile `STATICCALL` or a guarded pull, and return data from the fixed precompile addresses.

## Credits (patterns studied, no code copied)

All code here was written from scratch for Ebb. Design patterns were learned from public prior art, and no code was taken from any of it:
- UniswapX: Dutch decay that rounds toward the start value, and a separate deadline.
- CoW Protocol: partial-fill rounding, and pre-sign as the inspiration for verify-once.
- 1inch: epoch-based mass cancel.
- Permit2: ordered nonces for withdrawals.
- Uniswap v2: the constant-product formula with a 0.3% fee.
- The QoreChain "Build Before Q-Day" workshop: the precompile call pattern and the `vm.etch` stand-ins, extended here with fail-closed length checks, real ML-DSA through ffi, and gas caps.
- OpenZeppelin and Solmate: the general shapes of reentrancy guards and safe transfers.
