# R2: QoreChain EVM lane, chain facts for Lattice

Researched 2026-11-28 by agent R2. Read-only: no transactions sent, nothing committed.

Sources, all read on 2026-11-28:
- **[DOCS]** `qorechain/qorechain-docs` (the source of docs.qorechain.io), shallow clone. Key pages: `docs/developer-guide/evm-window-reference.md` (published at `/developer-guide/evm-window-reference`, "v3.2.8"), `evm-development.md`, `evm-precompiles.md`, `cross-vm-interoperability.md`, `appendix/version-history.md`.
- **[SDK]** `qorechain/qorechain-sdk`, shallow clone: `docs/docs/guides/{evm-differences,evm,evm-quickstarts,gas-fees-errors,quantum-safe,unified-wallet,wallets,authenticators,react}.md`, `proto/qorechain/pqc/v1/{tx,query}.proto`, `packages/evm/src/{abi,precompiles}.ts`, `packages/ts/src/accounts/pqc.ts`.
- **[WS]** `build-before-qday` workshop repo (already cloned by another agent), `workshop-2/01-qday-vault` (Foundry + pqcVerify example).
- **[LIVE]** My own JSON-RPC and REST calls against `https://evm-testnet.qore.host`, `https://api-testnet.qore.host` and `https://evm.qore.host` (mainnet), 2026-11-28 around 21:55 UTC. The testnet head was block ~10,933,246.

Note on the endpoints: the EVM RPC sits behind Cloudflare. A request with a Python-urllib User-Agent gets **HTTP 403, error 1010**. Send a normal User-Agent from bots and scripts.

---

## 0. Most decision-relevant facts (TL;DR)

1. **pqcVerify is an ABI-encoded selector call, not raw input.** `pqcVerify(bytes pubkey, bytes signature, bytes message)` has selector **`0xf52bde0a`**. `pqcKeyStatus(address)` has selector **`0x850dfe51`**. Its input is an **address**, not a pubkey. An unknown selector or raw input **reverts**, with `unknown method selector xxxxxxxx` or `unknown method (no selector)`. A junk signature with a valid encoding returns ABI `false` and does not revert. [LIVE]
2. **A window can be scoped by recipient address only, not by selector.** `allowed_targets` takes at most 16 `0x` addresses and matches the top-level `tx.to`. A scoped window refuses contract creation. Nothing filters by function selector. Inner calls made by a listed contract are not restricted, except the standard precompiles and the `0x0901` bridge, which are deny-by-default. [DOCS evm-window-reference, SDK proto]
3. **This is the big one: ecrecover-based EIP-712 orders are gated.** From v3.2.8 (both networks), an `ecrecover` check of a signature by an account **that has a usable PQC key** succeeds only while **that account's own live window admits the verifying contract**. The verifying contract is the contract that calls ecrecover, not the router. Without such a window, "the signature is treated as invalid". So if Lattice uses classic EIP-712 intents, every *user* must hold a live window listing the settlement contract when the solver settles. Using ML-DSA intents verified by `pqcVerify` avoids this gate, and it is also the point of the hackathon. [DOCS evm-window-reference#permits]
4. **Calldata uses the Prague (EIP-7623) floor.** A direct call with a 2592-byte pubkey, a 4627-byte signature and a 5-byte message (7,460 bytes of calldata) **estimates 312,740 gas**. That equals exactly `21000 + 10*(zero + 4*nonzero)`. The docs claim "85-90k". That figure is the precompile's own cost (25,000 + 8 per input byte = 84,680). [LIVE]
5. **Window limits:** blocks 1 to 17,280 (about 7 h at the measured 1.45 s/block), max_txs 1 to 1,000, max_value > 0 in uqor. **max_value counts transferred value plus gasLimit × maxFeePerGas** of every admitted tx, rounded up, even if the tx reverts. There is no extend message. Re-opening **replaces** the window, resets the counters and **consumes one nonce**. [DOCS, proto]
6. **Testnet block gas limit is 500,000,000.** The docs say 0xffffffff, which is now true only on mainnet. The per-tx cap is **30,000,000** (`evm_limits`). Forks: Shanghai, Cancun and Prague are active. Osaka is not (CLZ is an invalid opcode). PUSH0, TSTORE/TLOAD and MCOPY work. [LIVE]

---

## 1. EVM version, gas and fees

| Item | Value | Source |
|---|---|---|
| EVM chain id | 9800 (`0x2648`) testnet, 9801 (`0x2649`) mainnet | [LIVE] eth_chainId |
| Client | `web3_clientVersion` = `Version dev () Compiled at using Go go1.26.11`. Not useful for detection | [LIVE] |
| Cosmos stack | CometBFT 0.38.26, app `qorechaind`, network `qorechain-diana` | [LIVE] `/cosmos/base/tendermint/v1beta1/node_info` |
| Forks | homestead through gray_glacier at block 0; `shanghai_time 0`, `cancun_time 0`, `prague_time 0`, `osaka_time null`, `extra_eips: []` | [LIVE] `/cosmos/evm/vm/v1/config` and `/params` |
| Opcodes verified | An eth_call creation probe ran PUSH0, TSTORE/TLOAD (returned 0x2a), MCOPY, CHAINID (=0x2648), PREVRANDAO (=0xff..ff), BASEFEE (=100 gwei) and TIMESTAMP. All worked. CLZ (Osaka) gave `invalid opcode: CLZ` | [LIVE] |
| Solidity | Any 0.8.x works, with evm_version up to `prague`. Do not use `osaka`. The workshop pins `solc_version = "0.8.28"`. Docs examples use `^0.8.24` | [LIVE], [WS] foundry.toml |
| Tx types | 0, 1, 2 and 4 (EIP-7702, which needs PQC consent). **Type 3 (blobs) is refused**. Unprotected (non-EIP-155) txs are refused | [SDK evm-differences], [DOCS errors table] |
| PREVRANDAO | Constant `0xff…ff`. Never use it for randomness | [LIVE], [SDK] |
| Block gas limit | **Testnet 500,000,000 (`0x1dcd6500`)**. Mainnet 4,294,967,295 (`0xffffffff`) | [LIVE] latest blocks |
| Per-tx gas cap | **30,000,000** (`tx_max_gas`). A tx above it is refused before it runs. `precompile_input_max_bytes` = 16,384 | [LIVE] `GET /qorechain/pqc/v1/evm_limits` |
| Block time | **Testnet 1.451 s** (average of the last 1,000 blocks). 100 blocks took 146 s, and consecutive blocks were 1 to 2 s apart. **Mainnet 4.78 s** over the last 1,000 blocks (the docs say about 3.1 s) | [LIVE] block timestamps |
| Finality | Instant: `latest` = `safe` = `finalized`, no reorgs | [SDK evm-differences] |
| Base fee / min gas price | base fee **100 gwei** (= 0.1 uqor/gas), the floor. `feemarket` params: `min_gas_price 0.1`, `min_gas_multiplier 0.5`, `elasticity 2`, `change_denominator 8` | [LIVE] `/cosmos/evm/feemarket/v1/params`, block header |
| eth_gasPrice | 112.5 gwei (`0x1a3185c500`). `eth_maxPriorityFeePerGas` = 12.5 gwei. `eth_feeHistory` rewards were 0 in the last 5 blocks | [LIVE] |
| Fee denom | `evm_denom: uqor` (6 decimals). The extended denom `aqor` covers the sub-uqor part. In the EVM, QOR has **18 decimals**: 1 uqor = 10^12 wei | [LIVE] vm params, [DOCS evm-development] |
| Calldata pricing | Standard 16/4 per byte, **plus the EIP-7623 floor (10 per token, token = zero + 4 × nonzero)**, because Prague is active. Confirmed: the estimate equals the floor formula exactly (312,740) | [LIVE] eth_estimateGas |
| Max tx / body size | No documented chain limit on tx bytes. The public RPC proxy accepted a JSON body of ~128 KB (a 64,000-byte data field) and refused 140 KB or more with HTTP 403 (Cloudflare). A 7.5 KB ML-DSA payload is far below this. geth-style txpool limits (128 KiB) are probably the practical ceiling | [LIVE] |
| eth_getLogs | At most 10,000 blocks per query | [SDK evm-differences] |
| Missing RPC | `debug_*`, `trace_*`, `eth_sendTransaction` and `eth_sign` (no unlocked accounts), `eth_simulateV1`, `txpool_content`. `eth_subscribe` only over WSS `wss://evm-ws-testnet.qore.host` | [SDK evm-differences] |
| **web3_sha3 quirk** | `web3_sha3("0x7472…")` returns keccak of the **ASCII hex string**, not of the decoded bytes (`transfer(address,uint256)` gave `0x129350fa…`, not `a9059cbb`). Do not use it to compute selectors | [LIVE] |

### Gas cost of an ML-DSA intent (computed)
- Precompile execution: 25,000 + 8 × input length. With pubkey (2592) + signature (4627) + a short message, the ABI input is ~7.46 KB, so ~84.7k gas.
- Calldata: the 4627-byte signature alone is ~74k gas at 16/byte, or ~185k under the 7623 floor if the tx is execution-light. The 2592-byte pubkey adds ~41k (standard) or ~104k (floor) more **if it is passed in calldata**.
- **Optimisation:** do not pass the pubkey in calldata. Read it in the contract from `pqcKeyStatus(user)` (2,500 gas plus a memory copy) and also check `possessionProven`. Only the 4.6 KB signature then goes in calldata.
- Rough budget: about 200 to 320k gas per intent. A 30M tx cap means about 90 intents per settlement tx, at most. At 112.5 gwei, 300k gas costs about 0.034 QOR.

## 2. Foundry

- **`forge script --broadcast` works as-is.** The workshop deploy is `forge script script/QDayVault.s.sol --rpc-url qorechain_testnet --broadcast` with no `--legacy` and no `--slow`. [WS workshop-2/01-qday-vault/package.json]. The docs also show plain `forge create` and `cast send`. [DOCS evm-development#foundry]
- **Prerequisite:** the sender must hold a registered ML-DSA-87 key and a **live, unscoped** window. A scoped window refuses contract creation. Open the window **before** forge reads the nonce. Opening consumes a nonce, so a tx signed earlier fails with `nonce too low`. The workshop advises waiting ~10 s after opening.
- **Type 2 and legacy both work.** Quirk: Foundry sets maxFeePerGas to about 2 × base, ~200 gwei. The window charges **gasLimit × maxFeePerGas** against `max_value`, so Foundry uses up about 1.8 × more window budget than it pays. One 30M-gas tx at 100 gwei costs 3 QOR of window. Set `--with-gas-price`/`--priority-gas-price` or `--legacy --gas-price 112500000000`, plus explicit `--gas-limit`, to keep the window cost predictable. [SDK evm-differences#fees, DOCS evm-window-reference#limits]
- **eth_estimateGas works without a key or window.** On precompiles it behaves normally: pqcVerify with full-size junk gave 312,740, and pqcKeyStatus gave 23,810. An **unknown selector makes eth_estimateGas and eth_call fail** with `rpc error: code = Unknown/Internal desc = 0x…0a01: unknown method selector …`. [LIVE]
- Each forge-script tx uses **one window tx slot**. Size `max_txs` for the number of txs in the script, and check that `blocks` covers its run time.
- No Sourcify or Etherscan verification for 9800/9801 yet. viem chains: import `qorechainTestnet` from `@qorechain/evm`. [SDK evm-differences]
- Error surface: a refused tx arrives over JSON-RPC as a broadcast error **with text only, no codespace**. In viem the workshop surfaced it as `Missing or invalid parameters`. Match on the strings in section 3. [DOCS errors, WS README]

## 3. EVM authorisation window

### Message (proto `qorechain/pqc/v1/tx.proto`)
`/qorechain.pqc.v1.MsgOpenEVMWindow` (signer `sender`):

| # | Field | Type | Limit / meaning |
|---|---|---|---|
| 1 | `sender` | string (qor1…) | Must be an `eth_secp256k1` (coin 60) account with a registered ML-DSA-87 key |
| 2 | `blocks` | uint64 | 1 to **17,280**. The window expires at opening height + blocks (≈ 7.0 h at 1.45 s/block on testnet) |
| 3 | `max_txs` | uint64 | 1 to **1,000**. Zero is rejected |
| 4 | `max_value` | cosmos.Int (uqor) | > 0. Total of value **plus maximum fee (gasLimit × maxFeePerGas)** per admitted tx, wei→uqor rounded up. Also covers native QOR that a precompile moves for the account |
| 5 | `native_only` | bool | Plain QOR transfers only: no calldata, no creation, no recipient that has code, no 7702 |
| 6 | `allowed_targets` | repeated string | At most 16 `0x` addresses, no duplicates. Only txs **whose recipient** is listed are admitted. Contract creation is refused |
| 7 | `validators` | repeated string | At most 16 `0x`: contracts whose check of the account's signature counts (validator module, 4337 entry point). Does not narrow targets. v3.2.8 |
| 8 | `staking_validators` | repeated string | At most 16 `qorvaloper…` (only matters once the staking precompile is active, and it is not) |
| 9 | `ibc_receivers` | repeated string | At most 16 `<channel>/<receiver>` |

Also `/qorechain.pqc.v1.MsgCloseEVMWindow{sender}`, which takes effect from the next block and withdraws any pending 7702 consent. All of these must be the account's **own top-level hybrid-signed** message: they cannot go through authz or MsgExec. Measured cost on the testnet: about 187k to 195k gas to open and ~170k to close, at 0.1 to 0.15 uqor/gas, so ~0.03 QOR each. [DOCS evm-window-reference#tested]

CLI: `qorechaind tx pqc open-evm-window <blocks> <max-txs> <max-value> [--native-only] [--allowed-targets 0xA,0xB] [--validators …] … --generate-only`, then `qorechaind tx pqc cosign`. The default with no arguments is 3600 / 10 / 25 QOR. TS SDK: `openEvmWindowMsg`, `closeEvmWindowMsg`, `fetchEvmWindow`, `classifyEvmWindowRejection`, `MAX_EVM_WINDOW_BLOCKS`, `MAX_EVM_WINDOW_TXS`, and `fetchEvmLimits`. SDK 0.14.0 is needed for fields 7 to 9.

### Scoping: what exists and what does not
- **Recipient-address allowlist only**, at most 16 entries. **No selector or method allowlist, and no per-target value caps.** Token amounts are not priced at all: ERC-20 transfers and approves count value 0 and only their max fee is counted.
- A listed contract can do whatever its code does with the account's assets and approvals. The docs warn not to list generic routers or forwarders.
- Standard precompiles (staking, distribution, ICS-20, gov, bank/ERC-20 precompiles) are deny-by-default through a window, even when listed, except a short safe list. None of them is active on testnet or mainnet anyway. pqcVerify and pqcKeyStatus are read-only and not part of that list.
- **Signature gating (v3.2.8):** see TL;DR 3. List the *verifying* contract (the token for EIP-2612, Permit2, or the Lattice settlement contract for EIP-712 orders). The signer's window must be live **before** the signature is used (the doc says "before the user signs"). The signature itself is not charged to the window. Accounts **with no PQC record** recover normally. The sender's own signature in an unscoped window also recovers normally. eth_call and estimates are unaffected. The docs do not say what `ecrecover` returns when gated: "treated as invalid", probably address(0). **Test this on testnet** before relying on it.

### Counting, exhaustion and renewal
- Charged **at admission (ante), before execution**: +1 tx and +(value + gasLimit × feeCap). A reverted tx still uses its share. After execution, native QOR that a precompile moves is also charged (`source=settlement`). eth_call and estimateGas are not counted. [DOCS #counting]
- **Exhausted mid-sequence:** any bound that runs out (blocks, txs or value) ends the window. The next tx is refused with code 27 `EVM authorisation window exhausted`, and the message names the bound. Expiry or no window gives code 26. The docs do not cover txs already in the mempool when the window expires. Assume the later nonces can fail at delivery and leave a nonce gap. Do not let a window run dry with txs in flight.
- **Renewal:** there is **no extend or top-up**. Opening again replaces the window, resets `used_txs`/`used_value` to 0 and takes all bounds and scope from the new message. It **advances the nonce by 1**, because the native sequence is the EVM nonce. **Rotating, migrating or re-registering the PQC key closes the window.**
- **Status:** `GET https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/{qor1-address}` (bech32 of the same 20 bytes). This is safe to poll: with no window it returns HTTP 200 `found:false`. Live response fields: `found, live, opened_height, expiry_height, max_txs, used_txs, max_value, used_value, remaining_blocks, remaining_txs, remaining_value, native_only, allowed_targets, validators, staking_validators, ibc_receivers` (the last three only on v3.2.9, which is testnet only). All numbers come back as strings, in uqor. `live` means it admits at least one more zero-value tx. Events: `pqc_evm_window_opened`, `pqc_evm_window_used` (`used_txs, used_value, tx_value, source=ante|settlement`), `pqc_evm_window_closed`. [LIVE, DOCS]
- **Errors** (codespace `pqc`; over JSON-RPC as message text only):
  - 26 `no open EVM authorisation window` (also the case with no PQC key; the SDK also matches "has no registered post-quantum key")
  - 27 `EVM authorisation window exhausted` (a bound is used up, or the tx is out of scope: "does not admit this transaction")
  - 28 `invalid EVM authorisation window` (bad open params)
  - 62 `delegated account has no window covering this action`
  - also `nonce too low` (signed before opening) and `only replay-protected (EIP-155) Ethereum transactions are accepted`
  - for a precompile reached through code: revert `<method>: account ... has no open EVM authorisation window that lists 0x...`

### Design guidance for a long-running solver bot
1. **Dedicated hot account** (coin-60 eth_secp256k1) with a registered ML-DSA-87 key that has a proof of possession. Keep the ML-DSA secret key in the bot, because it must re-open windows on its own.
2. **Deploy session separate from the run session:** open an unscoped window to deploy, then close it. For operation, open `allowed_targets=[Settlement, …tokens the bot approves directly]` with max blocks 17,280 and max_txs 1,000.
3. **Size max_value from the fee cap the bot actually signs.** Sign with a fixed `maxFeePerGas` (or a legacy `gasPrice`) of about 112.5 to 125 gwei and a tight explicit gasLimit. Example: 1,000 txs × 2M gas × 125 gwei = 250 QOR of window. The bot's balance must cover the real spend, not the window figure.
4. **Rotate before exhaustion.** Poll `evm_window` every N blocks. When `remaining_txs < K`, `remaining_blocks < ~600` (about 15 min) or `remaining_value` drops below K × the worst-case tx cost, do this: **pause submission → wait for pending txs to confirm → send MsgOpenEVMWindow → wait for inclusion (1 to 2 blocks) → re-read the nonce (`eth_getTransactionCount pending`) → resume.** Keep the nonce manager local, because the native tx consumes a nonce.
5. **Batch intents** in one settlement tx, since every tx uses a slot. 1,000 txs per window and ~7 h per window gives ~2.4 txs/minute on average, which is enough when batched.
6. Handle the refusal strings in section 3. On 26/27, run the rotation in step 4 instead of retrying blindly. Treat any key rotation as "window closed".
7. **Alternative on testnet only:** a hybrid-signed native `MsgCrossVMCall` into an EVM target "runs as the signer's own 0x address" and is *not* charged to the window. That gives each tx its own PQ signature, with no budget to manage. MsgCrossVMCall is enabled on testnet and switched off by the circuit breaker on mainnet. Abstract-account `MsgExecuteEVM` via a relayer is another path outside the window, also testnet only. These are worth considering only if window management becomes a problem. [DOCS cross-vm-interoperability, evm-window-reference#outside, SDK authenticators]

## 4. PQC precompiles: ABI and behaviour (verified live)

| Probe (testnet, eth_call) | Result |
|---|---|
| `0x…0a02` + `0x850dfe51` + abi(address 0x01) | `(false, 0, 0x, false)`: ABI-encoded 4-tuple (bool, uint8, bytes, bool). The account has no key |
| `0x…0a01` + `0xf52bde0a` + abi(bytes 3B, bytes 2B, bytes 2B) | `0x…00` = **false**, no revert |
| `0x…0a01` + `0xf52bde0a` + abi(2592B junk, 4627B junk, "hello") | **false**, no revert. estimateGas 312,740 |
| `0x…0a01` / `0a02` with raw bytes such as `0xdeadbeef` or no selector | **error/revert**: `0x…0a01: unknown method selector deadbeef`, or `unknown method (no selector)` for empty input |
| `0x…0c01` `rlConsensusParams()` `0x0266319d` | `(5000, 100, 4, 1)` |
| Inactive `0x…0b01`, `0x…0800` (testnet), and `0a01`/`0a02` on **mainnet** | `0x` (empty, success) |

- Interface (`IQorePQC`, [DOCS evm-precompiles], [SDK packages/evm/src/abi.ts]):
  - `function pqcVerify(bytes pubkey, bytes signature, bytes message) external view returns (bool)`, with a 2592-byte pubkey and a 4627-byte signature
  - `function pqcKeyStatus(address account) external view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)`, where algorithmId 1 = ML-DSA-87
  - Gas is 25,000 + 8 per input byte for pqcVerify and 2,500 flat for pqcKeyStatus.
- The message is the **raw bytes** signed with ML-DSA-87 (FIPS 204, empty context). The SDK `pqcSign` is deterministic by default, and the chain accepts hedged signatures too. The workshop vault signs `abi.encodePacked("QDayVault:withdraw:v1", block.chainid, address(this), to, amount, nonce)`, a 157-byte message. Use the same pattern: domain-separate with the chain id, the contract address and a nonce. [WS src/QDayVault.sol, SDK pqc.ts]
- Inputs must be exact-length (SDK bindings return false otherwise). The guarded-precompile input cap is 16,384 bytes, so the message must stay under about 8.9 KB.
- **Gotcha:** the off-chain SDK `pqcVerify(publicKey, message, signature)` takes **message before signature**. The precompile order is (pubkey, signature, message).
- Active precompiles on testnet: `0x0901` (CrossVM, allowlisted), `0x0A01`, `0x0A02`, `0x0C01`. Mainnet: **none**. [LIVE vm params]
- Guard: `abi.decode` or a typed interface call reverts on empty return data, which is the safe outcome on mainnet. A low-level call must check `ret.length` (≥ 32 for verify, ≥ 128 for keyStatus). Never send value to these addresses.

## 5. Other EVM behaviour

| Topic | Finding |
|---|---|
| block.chainid | 9800 on testnet (CHAINID probe = 0x2648) [LIVE]. Use it in the EIP-712 domain. |
| block.timestamp | Normal unix seconds and monotonic. 1 to 2 s steps on testnet [LIVE] |
| ecrecover (0x01) | The standard precompile answers (empty for zero input) [LIVE]. **Gated for PQC-key holders by the window rule (§3)** |
| EIP-712 | Works as standard (chainid 9800). The settlement-time signature check is gated as above |
| ERC-20 | Standard contracts behave normally. Testnet Fest tokens: fUSD `0x97143B771D34ddb9130b807b135Ae675A5a963CA` (6 dec), fETH `0x02292293c13880a26242690eb70a0e42B8E91c28` (18), fBTC `0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A` (8). They are bank coins first, so convert with `MsgConvertCoin` to get the ERC-20 form [DOCS evm-development#fest-tokens] |
| QOR decimals | **18 in the EVM (wei)** and 6 natively (uqor). 1 uqor = 1e12 wei, and precisebank keeps the remainder in `aqor`. Window `max_value`/`remaining_value` are in **uqor**. Active Cosmos precompile amounts would be in uqor too |
| SELFDESTRUCT / refunds | Not documented as different. With Cancun active, assume EIP-6780 (SELFDESTRUCT only deletes in the same tx as creation) and EIP-3529 refunds (London). Not tested |
| PREVRANDAO | Constant `0xff…ff` |
| Blobs | Type 3 is refused. BLOBHASH and the blob fee read 0. The point-evaluation precompile `0x0a` errors |
| EIP-7702 | Allowed, but each authority needs PQC consent `MsgAuthorizeEVMDelegation` (single use), with at most 8 authorizations per tx |
| Address identity | For an eth-native account, `0x` and `qor1` are the same 20 bytes (bech32 hrp `qor`) |
| Finality/reorgs | None. Committed blocks are final |

---

## Assumptions that changed

| Brief assumption | Actual (2026-11-28) |
|---|---|
| `pqcKeyStatus` returns `(bool, uint8, bytes, bool)` and the input was unspecified | Correct output, but the **input is `address account`** (selector `0x850dfe51`). It takes an address, not a pubkey |
| pqcVerify input format unknown | **ABI-encoded with a 4-byte selector `0xf52bde0a`**. Raw input reverts with `unknown method selector` |
| "Inactive precompiles return empty 0x without reverting" | True for **inactive addresses**. But an **active** precompile **reverts/errors** on a wrong selector or raw input. It does not return 0x |
| Gas 25,000 + 8/byte is the cost of a verification | That is only the precompile part. With the signature and pubkey in calldata, the **Prague EIP-7623 floor** dominates: ~312k gas total for a direct call (docs say 85 to 90k) |
| Window: blocks/txs/value budget | Correct, plus **recipient scoping (`allowed_targets`, ≤16, no selectors)**, `native_only`, and 3 more lists. **Fees count as gasLimit × maxFeePerGas.** No extension: re-open replaces and consumes a nonce |
| (implicit) EIP-712/ecrecover behave normally | **Not for PQC-key holders.** ecrecover succeeds only if the signer's own live window admits the verifying contract (v3.2.8) |
| Docs: block gasLimit 0xffffffff | **Testnet now 500,000,000.** Mainnet is still 0xffffffff |
| Docs: testnet ~1.3 s, mainnet ~3.1 s blocks | Measured **1.45 s testnet** and **4.78 s mainnet** (1,000-block averages). 17,280 blocks ≈ 7 h on testnet |
| `web3_sha3` usable for selectors | It hashes the hex *string*. Do not use it |
| Plain HTTP clients can hit the RPC | Cloudflare blocks some User-Agents (403/1010), and bodies over ~128 KB get 403 |
| Testnet runs v3.2.8 | The testnet runs **v3.2.9** (since 20 Nov). Mainnet runs v3.2.8. The window query returns the extra lists only on testnet |

## Open questions / to test on testnet before relying on them
- The exact `ecrecover` result when gated (address(0) or a revert?). Does the gate apply to OpenZeppelin `ECDSA.recover` (yes, if it goes through 0x01) and to `SignatureChecker`?
- What happens to mempool txs whose window expires before inclusion: are they dropped, or included as failed, and is the nonce consumed?
- Whether pqcVerify is subject to `precompile_input_max_bytes` (16,384). Assumed yes, so keep the message small.
