# R8: Testnet spike (qorechain-diana): PQC precompiles, EVM window, gas

Date: 2026-11-28. Network: `qorechain-diana`, EVM chain id 9800 (`eth_chainId` = `0x2648`).
Throwaway spike code lives outside the repo, in the session scratchpad (`spike/`). Keys exist only in
`~/.config/lattice-spike/.env`, and no secret appears here.
Packages: `@qorechain/sdk` 0.14.0, `@qorechain/evm` 0.14.0, `@qorechain/qoresign` 0.2.0, `@noble/post-quantum` 0.7.1, viem 2, solc-js 0.8.39, Foundry 1.10.1 (cast).

Endpoints, all verified: EVM `https://evm-testnet.qore.host`, REST `https://api-testnet.qore.host`, RPC `https://rpc-testnet.qore.host` (CometBFT 0.38.26).

## 0. Headline findings

| Question | Answer |
|---|---|
| `pqcVerify` message convention | It runs **FIPS 204 pure ML-DSA-87 over the raw `message` bytes with an EMPTY context** (M' = `0x00‖0x00‖M`). It does not hash or prefix anything itself. The `qorechain-msg-v1|<chain>|` prefix is an application-level convention (qoresign). |
| Ebb SIGNED format (SPEC §2) | Verified on chain. `qoresign.messagePqSignBytes("qorechain-diana", DATA)` equals `"qorechain-msg-v1|qorechain-diana|" ‖ DATA`, byte for byte. **qoresign `signMessage().pq.signature` is byte-identical to `pqcSign(sk, SIGNED)`** (both deterministic), and both verify via the precompile. |
| noble `ml_dsa87` | `ml_dsa87.sign(SIGNED, sk)` verifies on chain, both deterministic and hedged. With a context string, or with `internal.sign`, it returns false. |
| pqcVerify gas (inner staticcall) | **91,425** with a 2592 B pk, 4627 B sig and 183 B msg. 29,603 with empty inputs: the cost grows with input size. |
| Real tx gas, `verifyAndStore` (7,620 B calldata) | **348,053** on the first call (cold SSTOREs) and **249,353** on the second (warm slots). |
| Malformed but ABI-valid input | Returns `false` (32-byte word), never reverts. |
| Non-ABI calldata | **Reverts with empty returndata and burns ALL forwarded gas (~4.9M).** |
| Window scoping | **Yes:** `allowedTargets` (≤16 addresses, chain v3.2.3+) and `nativeOnly`. Off-list recipients and contract creation are refused at admission, cost nothing and do not touch the budget. |
| Window rejection classifier | It returns `"exhausted"` for scope refusals too. Read the error text to tell scope refusals apart. |
| ecrecover gating | Confirmed. For a PQC-registered signer, `ecrecover` returns **`address(0)`** (no revert; the `0x01` precompile returns empty `0x`), unless `tx.origin` is the signer, or the signer has a live window that admits the calling contract. Signers without a registered PQC key recover normally. |
| ECDSA key alone | Cannot open a window or rotate the key. Refused in CheckTx with code 20, and no fee is charged. |
| `block.chainid` | 9800, read inside the contract (event and storage). |
| Block time | ~**1.45 s** (1000-block average); timestamps alternate between 1 s and 2 s. |
| Spend | 0.784 QOR in total (100 → 99.215976 QOR). The faucet ERC-20s were not touched. |

## 1. Account

Fresh 24-word BIP-39 mnemonic. The secp256k1 key comes from `m/44'/60'/0'/0/0` (`deriveUnifiedAccount`). The ML-DSA-87 key comes from a separate random `QRC1-…` recovery code via `unifiedAccountFromSeed(privKey, { recoveryCode })`. So the PQC key does not come from the mnemonic, and this is the SDK ≥0.13 model.

- qor: `qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5`
- 0x: `0xa7e42ED07DaA52FC95E136ADC114DC1cB42F702f` (same 20 bytes)

## 2. Funding

The faucet (`dashboard.qorechain.io/faucet`) redirects to `/auth/signin` ("Sign In Required"), and signing in also accepts its ToS. A human claimed 100 QOR plus three faucet ERC-20s.

## 3. PQC key registration

`ensurePqcRegistered` needs a `TxClient`, and the SDK's cosmjs `connectTx` does not drive an eth-native account. I passed a minimal adapter `{ senderAddress, signAndBroadcast(msgs) }` that wraps `EthNativeSigner` in `signMode: "classical"`. The helper checks REST first, adds a proof of possession, and sends `MsgRegisterPQCKeyV2`.

- Registration tx `2AD8AA20CF9061464275CFD1BA192933BB17973315DFFA546FAA1188FE094277`, height 10934889, gasUsed 297,147, fee 100,000 uqor (I set the fee by hand; at the 0.1 uqor/gas minimum it would be ~30,000 uqor).
- REST `/qorechain/pqc/v1/account/{qor1…}` gives: `found:true`, `algorithm_id:1` (`dilithium5`), `key_type:"hybrid"`, `classical_key_source:"auth_account"`, `possession_proven:true`, and a 2592-byte `public_key` (base64).
- An `eth_call` to `pqcKeyStatus(0xa7e4…)` at `0x…0a02` decodes to `(true, 1, <2592 B, equal to our pk>, true)`. Through `Probe.status()`, the same call costs 30,146 gas as a whole-tx estimate.
- Chain params (`/qorechain/pqc/v1/params`): `hybrid_signature_mode:"required"`, `allow_classical_fallback:false`, `min_security_level:5`. Node `minimum_gas_price` = `0.1uqor`.

## 4. ECDSA key alone (addition e)

Both attempts were signed with the secp256k1 key only (`EthNativeSigner` classical mode). Both failed in CheckTx, and **0 uqor was charged**.

- `MsgOpenEVMWindow`, and also `MsgRotatePQCKey` with a new random key and dummy dual signatures:
  `Broadcasting transaction failed with code 20 (codespace: pqc). Log: account qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5 has a registered PQC key and must include the hybrid signature extension (hybrid mode: required): hybrid PQC signature required`
- An attacker with the real ECDSA key who attaches their *own* ML-DSA-87 signature (hybrid mode, wrong PQC key), on `MsgOpenEVMWindow`:
  `Broadcasting transaction failed with code 21 (codespace: pqc). Log: PQC signature verification failed for qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5: hybrid PQC signature verification failed`

## 5. EVM authorisation window

**Fees.** Opening a window is a hybrid-signed Cosmos tx that uses ~186–189k gas. At the minimum price it costs **~19–25k uqor (0.025 QOR with gas 250,000)**; at 800,000 gas I was charged 100,000 uqor. Closing is a similar small tx. Each open, and each close, advances the account sequence, which is also the EVM nonce. Opening a new window replaces the stored one.

**Budget accounting.** Each admitted tx is charged `gasLimit × maxFeePerGas` against `max_value`, rounded up to uqor. This is not the fee it actually pays.
- `verifyAndStore` with gas 450,000 and maxFee 150 gwei consumed **67,500 uqor** of `max_value`. The account actually paid 348,053 × 112.5 gwei = **39,156 uqor** (balance delta measured).
- viem's default (no maxFee set) charges about 255 gwei. Deploying with gas 800,000 consumed 204,000 uqor of the window. cast's default consumed 160,001 uqor at 800,000 gas (≈200 gwei, tip 1 wei).
- Base fee 100 gwei. `eth_gasPrice` returns 112.5 gwei; the default tip of 12.5 gwei is optional, and a 1-wei tip was mined.

**Tx without any window** (viem deploy). `classify` = `no-window`:
`failed to broadcast transaction: account qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5 has no open EVM authorisation window; open one with MsgOpenEVMWindow, signed on the Cosmos lane with the account's post-quantum key: no open EVM authorisation window: no open EVM authorisation window [cosmossdk.io/errors@v1.0.2/errors.go:77]`
viem's `shortMessage` is just `Missing or invalid parameters.` The chain's text is in `err.details`.

**Window 1, unscoped** (600 blocks, 2 txs, 600,000 uqor). Open tx `44FA1BC673D0D70682930702414599625938F8869199211B7917B576B7747991`.
- Probe deployed with viem: `0xe75adcf4f59b093b428c1eea876d60330e5e8f01f61f4875f16c69ab5f4757b9`, giving **Probe `0xb7111ac99b545d785ea4e0b97ec1bc4f6c9bb3e9`**, gasUsed 667,366.
- Second Probe deployed with `cast send --create`: `0x2d39dd41c89469d5918914463393ab21a5bd2986a1a2db04d499070c13808841`, giving `0x0343ed092a0f70addb0724a97a03f10fb9d9120c`, gasUsed 667,366, type 2.
- Third tx, beyond maxTxs. `classify` = `exhausted`:
  `failed to broadcast transaction: the EVM authorisation window for qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5 does not admit this transaction (remaining: 550 blocks, 0 transactions, 235999 uqor; this transaction needs 12750 uqor): EVM authorisation window exhausted: EVM authorisation window exhausted [cosmossdk.io/errors@v1.0.2/errors.go:77]`

**Window 2, scoped with `allowedTargets=[Probe]`** (300 blocks, 2 txs, 200,000 uqor). Open tx `E9E50FF134C2E57F74474385B9C128F3973E837A5F77A653B485A3A0C5080B50`. REST shows `allowedTargets:["0xb7111ac99b545d785ea4e0b97ec1bc4f6c9bb3e9"]`.

| Attempt | Result |
|---|---|
| (1) `Probe.verifyAndStore` (valid sig) | Admitted: `0x4218067b886d2fa463928c02d9ac41cb3e33fd8e5b1834b4b2f27339571a33cb`, gas 348,053, event `result=true, gasUsed=91425, chainId=9800`. |
| (2) `transfer` on faucet ERC-20 `0x97143B77…63CA` | Refused: `…does not admit this transaction: the window does not list 0x97143B771D34ddb9130b807b135Ae675A5a963CA as an allowed recipient: EVM authorisation window exhausted…` |
| (3) Contract creation | Refused: `…does not admit this transaction: the window admits listed recipients only, not contract creation: EVM authorisation window exhausted…` |
| Native transfer to `0x…dEaD` | Refused: `…the window does not list 0x000000000000000000000000000000000000dEaD as an allowed recipient…` |
| Second Probe call (wrong sig) | Admitted: `0x1e198ec031156fdead4d01275da892633d4d83720f4d9fa558f8656e9e9628d7`, gas 249,353, event `result=false` (no revert). |
| Third Probe call (beyond maxTxs) | Refused: `…(remaining: 271 blocks, 0 transactions, 65000 uqor; this transaction needs 67500 uqor): EVM authorisation window exhausted…` |

The refusals in (2) and (3) did not use up the tx count or `max_value` (`usedTxs` stayed 1). `classifyEvmWindowRejection` returned **`"exhausted"` for every refusal**, the scope ones included, so the UI should match on `does not list … as an allowed recipient` and `not contract creation` to show the real reason.

Window closed: `0DE8E11DBB82C3547F9921EC1EB134D5667448F221BB891C927A72774B17F853`. Later small windows used for the ecrecover matrix: `035EB3CF…7BB8` (targets `[0x…dEaD]`), `9729A494…D737` (unscoped), `65E2DBCF…426A` (`nativeOnly`), and final close `1A764991…6B6F86D`.

Limits from the SDK: blocks ≤ 17,280 (≈7 h at 1.45 s), maxTxs ≤ 1,000, targets ≤ 16. `validators`, `stakingValidators` and `ibcReceivers` exist (v3.2.8) but do not restrict recipients.

**Eth_call and estimateGas are NOT gated by the window.** All the measurements below were taken with no live window.

## 6. Probe contract and pqcVerify

`Probe` exposes these functions: `verify(bytes pk, bytes sig, bytes msg)`, `verifyAndStore`, `status(address)`, `rawCall(address,bytes)`, `rec(bytes32,uint8,bytes32,bytes32)`, `recGas`, `chainId()`. `verify` and `verifyAndStore` staticcall `0x…0a01` with `abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)",…)`, check `ok && ret.length >= 32`, measure `gasleft()` around the call and emit `Verified(ok,result,retLen,gasUsed,chainid)`. Compiled with solc-js 0.8.39, optimizer 200, evm `cancun`; PUSH0 is accepted.

Test message: Ebb ORDER `DATA`, 150 bytes. `SIGNED` = 183 bytes.

| Case | off-chain `pqcVerify` | Probe (ok / result / retLen / inner gas) | direct eth_call `0x…0a01` |
|---|---|---|---|
| `pqcSign(sk, SIGNED)` | true | true / **true** / 32 / 91,425 | `…01` |
| qoresign `signMessage` pq sig | true | true / **true** / 32 / 91,425 | `…01` |
| `pqcSign` hedged | true | true / true | `…01` |
| noble `ml_dsa87.sign` (deterministic and hedged) | true | true / true | `…01` |
| noble with `context:"qorechain"` | false | true / false | `…00` |
| noble `internal.sign` (no `0‖ctxlen` prefix) | false | true / false | `…00` |
| Sig over DATA, verified over DATA | true | true / **true** | `…01` |
| Sig over DATA, verified over SIGNED | false | true / false | `…00` |
| Sig over keccak(SIGNED) | false | true / false | `…00` |
| Bit-flipped sig / tampered msg / other key | false | true / false / 32 / 91,425 | `…00` |
| pk 2591 B or 2593 B; sig 4626 B or 4628 B (trailing 0) | false | true / false | `…00` |
| Empty pk/sig/msg | false | true / false / 32 / **29,603** | `…00` |
| All-zero pk | false | true / false | `…00` |
| Non-ABI calldata (empty, selector only, random 100 B) via `rawCall` | n/a | **ok=false, ret `0x`, ~4.9M gas used (all forwarded)** | n/a |

So the precompile verifies the exact bytes you pass it, with an empty ML-DSA context. Ebb contracts must pass the full `SIGNED` (prefix included) as `message`. A signature made off-chain with qoresign, the SDK or noble verifies on chain. Strict lengths match the SDK's exact-length rule: trailing garbage returns false. Always ABI-encode the call, and consider `staticcall{gas: 150_000}` to cap the damage if the input is ever malformed.

**Gas.**
- `pqcVerify` inner staticcall: 91,425. Whole tx via `eth_estimateGas` straight to `0x…0a01`: 318,240 (21k intrinsic plus ~7.4 KB of calldata).
- `verifyAndStore` real tx gas with 7,620 B calldata (2592 pk + 4627 sig + 183 msg + ABI): 348,053 on the first call (5 cold SSTOREs) and 249,353 on the second.
- A settlement that reads the pk from `pqcKeyStatus` instead of taking it in calldata drops ~2.6 KB of calldata and adds a ~10k status call. I did not measure that end to end.

## 7. chainid and block time

`block.chainid` inside Probe is 9800: `chainId()` returns it, it is emitted in `Verified`, and `lastChainId` stores it. Block time averages 1.447 s over 1,000 blocks (head 10,935,313), and per-block deltas alternate 1 s / 2 s.

## 8. ecrecover gating (addition d)

The hash `keccak256("Ebb ecdsa intent probe")` was signed with our (PQC-registered) secp256k1 key, and also with a fresh unregistered key. Calls were `Probe.recGas` and a raw eth_call to `0x01`, with `from` = none / self / other EOA / Probe address.

| Window state of the signer | from none / other EOA (via Probe) | from self | unregistered signer |
|---|---|---|---|
| None, closed, or exhausted | **`address(0)`**; `0x01` returns empty `0x` | recovers | recovers |
| Live, `allowedTargets=[Probe]` | recovers via Probe; a direct `0x01` call from an EOA returns `0x` | recovers | recovers |
| Live, `allowedTargets=[0x…dEaD]` | `address(0)` | recovers | recovers |
| Live, unscoped | recovers everywhere | recovers | recovers |
| Live, `nativeOnly` | `address(0)` | recovers | recovers |

ecrecover gas is the same either way: 3,349 inside the contract (3,000 precompile), and 26,574 for a whole `rec()` eth_call estimate. **It never reverts.** A gated recovery just returns `address(0)`, so a contract must treat `address(0)` as failure, which it should do anyway. The rule I saw: a PQC-registered account's ECDSA signature only resolves when `tx.origin` is that account, or when its live window admits the contract that calls ecrecover. A third party relaying a classical-only intent signed by such an account gets `address(0)`.

**Pitch caveat:** accounts with no registered PQC key are not gated. "ECDSA intents are gated" holds only for PQC-registered makers, so Ebb should require registration (`pqcKeyStatus.registered && possessionProven`).

## 9. Tooling quirks (step 8)

- `cast` 1.10.1 works against the RPC: `cast chain-id` returned 9800, and `cast estimate --create` gave 667,366, the same as the actual gas used. `cast send --create` produced a type-2 tx with a 1-wei tip, which was mined. Notes: `ETH_PRIVATE_KEY` is not read (pass `--private-key`), and `cast estimate` takes no `--from`.
- `forge create` / `forge script --broadcast` were **not tested**. No native solc is installed (`~/.svm` is missing), and fetching one means downloading solc from binaries.soliditylang.org, which I did not do. Because `cast send --create` and `eth_estimateGas` behave normally, I see no RPC-level blocker. For forge, set an explicit `--gas-limit`, or a low `--priority-gas-price`, to keep window consumption small, and open the window just before broadcasting, since it advances the nonce.
- `eth_estimateGas` works with no window and matches receipts exactly.
- All EVM refusals surface as JSON-RPC "Missing or invalid parameters"; the chain's message is in `details`.
- `evmWindowStatus` is not exported from `@qorechain/sdk` 0.14.0's ESM root, despite the docs; import it from `@qorechain/evm/window`. `ensurePqcRegistered` needs a `TxClient` adapter for eth-native accounts.

## 10. Blockers

None for the core design. Open items:
- (a) Verify the forge flow once solc is available.
- (b) `classifyEvmWindowRejection` cannot tell a scope refusal from exhaustion.
- (c) Malformed precompile calldata burns all forwarded gas.
