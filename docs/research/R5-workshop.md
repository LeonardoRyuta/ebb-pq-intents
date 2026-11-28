# R5: QoreChain "Build Before Q-Day" workshop repo study

- Source: https://github.com/qorechain/build-before-qday, shallow clone at commit `e8e7b93` (2026-11-27).
- Local copy (scratch, not durable): `C:\Users\leona\AppData\Local\Temp\claude\5d4705f791b2dba3\2b28fd57-623e-4975-892e-5b88b3bd047c\scratchpad\repos\build-before-qday`
- Also inspected: the published typings of `@qorechain/sdk@0.14.0` and `@qorechain/evm@0.14.0` (via `npm pack`, nothing installed).
- **License: Apache-2.0** (the repo LICENSE, the SPDX headers in `QDayVault.sol` and its test, and both npm packages). Some files carry `SPDX: MIT` (`QDayGuestbook.sol`, `CrossVmCheckout.sol` and its test). Under our rule (code reuse only for MIT or Apache) **we may reuse code**. Apache-2.0 still requires us to keep the license and copyright notice, mark modified files, and carry over any NOTICE file (the repo has none). Plan: credit the repo in `README` / `NOTICE` and keep the SPDX headers on any file we derive.

---

## 1. The convention on-chain and off-chain code must agree on

### 1.1 Message encoding (QDayVault)

```solidity
// src/QDayVault.sol:51-53
function withdrawalMessage(address to, uint256 amount, uint256 nonce_) public view returns (bytes memory) {
    return abi.encodePacked("QDayVault:withdraw:v1", block.chainid, address(this), to, amount, nonce_);
}
```

- **`abi.encodePacked`, not `abi.encode`.** Layout: `tag (21 raw ASCII bytes, no length prefix) ‖ chainid (uint256, 32 B) ‖ address(this) (20 B) ‖ to (20 B) ‖ amount (uint256, 32 B) ‖ nonce (uint256, 32 B)`, which is **157 bytes** (the README confirms: "the message is 157 bytes").
- **It is not hashed.** The raw 157 bytes go to `pqcVerify` as `message`. ML-DSA hashes internally, so there is no keccak and no EIP-191 prefix.
- Packed encoding is safe here only because there is a single dynamic field (the tag literal, first) and everything else is fixed width. For Lattice intents with more than one dynamic field, use `abi.encode`, or length-prefix the fields, or hash the dynamic parts first.
- The tag carries a version (`:v1`). It is a domain separator: each message type or version gets its own tag.

### 1.2 The TS side does NOT rebuild the bytes: it asks the contract

```ts
// scripts/vault.ts:56-61
async function prepare(to: string, qor: string) {
  const amount = parseEther(qor);
  const n = await pub.readContract({ address: vault, abi, functionName: "nonce" });
  const message = await pub.readContract({ address: vault, abi, functionName: "withdrawalMessage", args: [to as Hex, amount, n] });
  return { amount, n, message: Uint8Array.from(Buffer.from(message.slice(2), "hex")) };
}
// scripts/vault.ts:95 (withdraw)
const signature = pqcSign(g.pqc.secretKey, message);
```

- The contract exposes a public view, `withdrawalMessage(...)`, that returns the exact bytes to sign. The client `eth_call`s it and signs whatever comes back, so the two sides cannot drift apart. **Recommended for Lattice:** expose `intentMessage(...)` as a view. Also write an off-chain encoder (viem `encodePacked(['string','uint256','address','address','uint256','uint256'], [...])`) and test it against the view in CI, so the solver and relayer can sign without a round trip.
- Signing: `pqcSign(secretKey, message, opts?)` from `@qorechain/sdk`. It is **pure ML-DSA-87 with no context-string parameter** (it calls `mldsa87.sign(secretKey, message, opts)` from `@qorechain/pqc`, which wraps `@noble/post-quantum`, so the FIPS 204 context is empty). It is **deterministic by default** (rnd = 32 zero bytes). `{ hedged: true }` gives randomized signing, and the chain accepts both. The secret key must be exactly 4896 bytes or it throws.
- Key source: `g.pqc` from `deriveUnifiedAccount(mnemonic, 0)` or `unifiedAccountFromSeed(privKeyBytes, { recoveryCode })`. The ML-DSA key comes from a QRC1 recovery code that is separate from the ECDSA key.
- Sizes: public key 2592 B, signature 4627 B, secret key 4896 B. The SDK's off-chain `pqcVerify(pk, msg, sig)` returns false on any wrong length (exact-length rule, "consensus hazard" comment). **Note the argument order:** off-chain it is `(publicKey, message, signature)`, on-chain it is `(pubkey, signature, message)`.

### 1.3 Precompile call pattern

```solidity
// src/QDayVault.sol:5-13, 25-26
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external view returns (bool valid);
    function pqcKeyStatus(address account)
        external view returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}
IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
IQorePQC internal constant PQC_KEYS   = IQorePQC(0x0000000000000000000000000000000000000a02);
```

```solidity
// src/QDayVault.sol:55-67
function withdraw(address payable to, uint256 amount, bytes calldata mldsaSignature) external {
    (bool registered,, bytes memory pubkey, bool proven) = PQC_KEYS.pqcKeyStatus(guardian);
    if (!registered || pubkey.length == 0) revert GuardianKeyNotRegistered();
    if (!proven) revert GuardianKeyNotProven();
    uint256 n = nonce;
    if (!PQC_VERIFY.pqcVerify(pubkey, mldsaSignature, withdrawalMessage(to, amount, n))) revert BadPqcSignature();
    nonce = n + 1;
    emit Withdrawn(to, amount, n);
    (bool ok,) = to.call{value: amount}("");
    if (!ok) revert TransferFailed();
}
```

- **It uses a high-level interface call, not a raw `staticcall`.** It is one shared interface at two addresses: `pqcVerify` lives at `0x…0a01`, `pqcKeyStatus` at `0x…0a02`. Because both functions are `view`, solc emits a `STATICCALL`, and the ABI decoder decodes the return.
- Return data is **not length-checked explicitly**, but it fails closed implicitly. With solc ≥0.8.10, a call to a function that returns values skips the `extcodesize` check (which is why calls to a codeless precompile work). The ABI decoder then reverts, with empty revert data, if the return data is shorter than the static head, and ABI coder v2 reverts on a non-0/1 `bool`. An inactive precompile returns success with empty data, so the call reverts. The workshop-3 bridge code makes this explicit (`if (ret.length == 0) revert BridgeNotActive();`), and **Lattice should do the same**: use a raw `staticcall` plus explicit `ret.length == 32` and a decode, or keep the interface but wrap it so the error has a name.
- **The key is not stored. It is read from the chain registry on every call**, so rotation on the chain is followed automatically. `pqcKeyStatus` takes the **20-byte EVM address**: a unified account has the same 20 bytes as `0x…` and `qor1…`.
- **Possession check:** refuse `!registered || pubkey.length == 0`, and refuse `!possessionProven` (chain v3.2.4+ field). Without the second check, anyone could register a public key they do not own.
- **⚠ ABI discrepancy to verify on the testnet before we build on it.** The vault decodes **4** return values (`…, bool possessionProven`). The published `IQORE_PQC_ABI` in `@qorechain/evm@0.14.0`, and the SDK doc comment, list only **3** (`registered, algorithmId, pubkey`). The vault works on diana according to the README, which suggests the chain now returns 4. But a 3-value response decoded as 4 would revert, because word 3 would be the bytes offset read as a bool. Action: run `cast call 0x…0a02 "pqcKeyStatus(address)" <addr> --rpc-url https://evm-testnet.qore.host` and count the head words, then pin the interface we use. Also: do not use `@qorechain/evm`'s `pqcKeyStatus()` helper if we need `possessionProven`.
- Gas: the precompile read costs gas, and the 2592-byte key is copied to memory (the audit's Low finding was "accepted"). Each withdraw call in `vault.ts` sets `gas: 1_000_000n` explicitly.

### 1.4 Nonce, CEI order, errors

- It uses a single global `uint256 public nonce`, not one per user. The nonce is read into `n`, bound into the message, and incremented **after verification and before the transfer**. So each signature works once, and a second use fails as `BadPqcSignature`, because the message now carries `n+1`. For Lattice: use per-maker nonces, or a nonce bitmap, so that intents from different makers do not invalidate each other. Also consider an `expiry` field.
- Checks, Effects, Interactions: key checks, then verify, then `nonce = n + 1`, then `emit Withdrawn(to, amount, n)`, then `to.call{value}`, then `if (!ok) revert TransferFailed()`. **The event is emitted before the external call.**
- Custom errors: `GuardianKeyNotRegistered()`, `GuardianKeyNotProven()`, `BadPqcSignature()`, `TransferFailed()`. Events: `Deposited(address indexed from, uint256 amount)` (in both the constructor and `receive`), and `Withdrawn(address indexed to, uint256 amount, uint256 nonce)`.
- `guardian` is `immutable`, so there is no setter (that was audit finding #2). Anyone may submit: the signature is the authorization, not `msg.sender`. This is exactly the relayer/solver model Lattice needs.
- There is no explicit balance check: an over-withdraw fails at the transfer and reverts the transaction (audit finding #5).

---

## 2. Foundry setup and the `vm.etch` stand-ins

`foundry.toml` (the same in workshop-3):

```toml
solc_version = "0.8.28"
optimizer = true
optimizer_runs = 200
remappings = ["forge-std/=lib/forge-std/src/"]
[rpc_endpoints]
qorechain = "https://evm.qore.host"
qorechain_testnet = "https://evm-testnet.qore.host"
```

- There is **no `evm_version`** (forge default), **no `via_ir`**, and **no `ffi`**. Sources use `pragma ^0.8.24`. forge-std is installed with `forge install foundry-rs/forge-std --no-git` (the `pnpm forge-std` script). Deployment: `forge script script/QDayVault.s.sol --rpc-url qorechain_testnet --broadcast` (env `PRIVATE_KEY`, optional `GUARDIAN`, `VAULT_DEPOSIT_WEI`). "ETH" in forge output means QOR. EVM chain id is 9800.

**The stand-in is a mock. It does no real ML-DSA verification.** A signature is "valid" when `sig == keccak256("ok" ‖ pubkey ‖ message)`.

```solidity
// test/QDayVault.t.sol:20-28, 40-48
function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external pure returns (bool) {
    return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encodePacked("ok", pubkey, message))));
}
function pqcKeyStatus(address) external view returns (bool, uint8, bytes memory, bool) {
    return (registered, 1, registered ? key : bytes(""), proven);
}
...
MockPqc impl = new MockPqc();
vm.etch(PQC_VERIFY, address(impl).code);
vm.etch(PQC_KEYS, address(impl).code);
keys = MockPqc(PQC_KEYS);
vm.store(PQC_KEYS, bytes32(uint256(0)), bytes32(uint256(0x0101))); // registered = proven = true
vm.store(PQC_KEYS, bytes32(uint256(1)), bytes32(hex"c0ffee00…0006")); // key = hex"c0ffee" (short-bytes layout)
```

- `vm.etch` copies **only runtime code, not storage**, so the constructor and initializers never run at the etched address. The test therefore hand-writes the storage with `vm.store`. Slot 0 packs `registered` (byte 0) and `proven` (byte 1). Slot 1 holds the short-`bytes` encoding (data left-aligned, `len*2` in the last byte). Tests flip the flags with `vm.store(slot0, 0x0100)` (registered=false) or `0x0001` (proven=false).
- Gotcha noted in the test comments: **sign before `vm.expectRevert`**, because `expectRevert` applies to the next external call, and `sign()` calls `vault.withdrawalMessage()`.
- There are 8 tests: good signature pays, a relayer may submit, bad signature, binding to amount and recipient, signature works once, no key, key not proven, deposits. **There is no real ML-DSA vector test and no test for an inactive precompile or empty return.** Lattice should add both: (a) an ML-DSA-87 KAT. Since `ffi` is off, the option is a fixture generated by `pqcSign` and checked against the real precompile in a fork test on the testnet, or an off-chain check with `pqcVerify` in TS. (b) `vm.etch(addr, "")` returning empty data, which must revert.
- Workshop-3 uses the same pattern for the bridge (`FakeBridge`, which records the last call, so the test can assert the exact payload bytes). **Lattice can reuse that "recording mock" to assert that the exact intent message reaches `pqcVerify`.**

---

## 3. Opening the EVM window: `scripts/window.ts`

On QoreChain **every EVM transaction (deploys included) needs (1) a registered ML-DSA-87 key and (2) a live EVM window**. The window is opened by `MsgOpenEVMWindow` on the native lane, **signed hybrid** (secp256k1 plus ML-DSA-87).

```ts
// scripts/window.ts:150-161 (open) and 117-129 (broadcast)
const blocks = BigInt(process.env.QORE_WINDOW_BLOCKS ?? "600");
const maxTxs = BigInt(process.env.QORE_WINDOW_TXS ?? "5");
const perTx = evmWindowCost({ gas: 3_000_000n, maxFeePerGas: 250_000_000_000n });
const maxValue = BigInt(process.env.QORE_WINDOW_MAX_UQOR ?? (perTx * maxTxs).toString());
const msg = openEvmWindowMsg({ sender: acc.cosmos, blocks, maxTxs, maxValue });
console.log(`opened: ${await broadcast(acc, "hybrid", [msg])}`);
...
const signer = new EthNativeSigner(acc, { signMode: mode, rest: net.rest });
const transport = await StargateClient.connect(net.rpc);
const res = await signer.signAndBroadcast(transport, { chainId: net.chainId, accountNumber, sequence, fee: FEE, messages });
```

- SDK calls: `openEvmWindowMsg` (from `@qorechain/sdk`), `EthNativeSigner(acc, {signMode:"hybrid"})`, `.signAndBroadcast` over `@cosmjs/stargate` `StargateClient`, and `evmWindowCost` / `evmWindowStatus` from `@qorechain/evm`. `accountNumber` and `sequence` are fetched from REST `/cosmos/auth/v1beta1/accounts/{qor1…}` (a 404 means the account is unfunded). The fee is fixed at `100000uqor` with gas `800000`, because hybrid transactions are large.
- Registration (once): `signProofOfPossession({chainId, account, keypair})`, then `buildRegisterPqcKeyMsg(acc.cosmos, {pqcKeypair, proofOfPossession})`, broadcast with **`signMode: "classical"`**. This is the only message the chain accepts signed classical-only.
- Env: `QORE_WINDOW_BLOCKS` (default 600), `QORE_WINDOW_TXS` (default 5), `QORE_WINDOW_MAX_UQOR` (default `evmWindowCost(3M gas, 250 gwei) × txs`). Also `QORE_NETWORK` (testnet|mainnet), `QORE_REST_URL`, `QORE_RPC_URL`, `PRIVATE_KEY` + `QORE_PQC_RECOVERY_CODE` (or `QORE_MNEMONIC`). The `window:scoped` script uses 600 blocks / 3 txs / 2,000,000 uqor (2 QOR). Workshop-3 uses 1200 / 6 / 3,000,000.
- **"Scoped" here only means a small budget. The window is NOT restricted to a contract address.** The workshop passes no `allowedTargets`. The SDK supports it, though: `OpenEvmWindowParams.allowedTargets?: string[]` (≤16 addresses, chain v3.2.3+; **contract creation is then refused**, so deploy first and scope afterwards) and `nativeOnly?: boolean`. On top of those come the v3.2.8 `OpenEvmWindowScope` fields (`validators`, `stakingValidators`, `ibcReceivers`). Limits: `MAX_EVM_WINDOW_BLOCKS = 17280`, `MAX_EVM_WINDOW_TXS = 1000`. `closeEvmWindowMsg(sender)` revokes the window in the same block. **Rotating or re-registering the PQC key closes the window.**
- **Gotchas documented in the SDK and READMEs:**
  1. Opening the window **advances the EVM nonce** (the native sequence and the EVM nonce are one value). Wait about 10 s or one block, then read the nonce, then send.
  2. `maxValue` is in **uqor** and covers value **plus** `gasLimit × maxFeePerGas` of every admitted transaction (1 uqor = 10¹² wei, rounded up). Tools often set the fee cap at about 2× the 100 gwei base fee.
  3. `blocks` is a block count, not a duration (600 blocks ≈ 15 min).
  4. With no window, the EVM RPC refuses with **`Missing or invalid parameters`**. `classifyEvmWindowRejection(err)` maps this to `"no-pqc-key" | "no-window" | "exhausted" | "invalid"`. "exhausted" also covers "scoped to another contract".
  5. The SDK deliberately has no auto-open helper: the window must be authorized on purpose.
  6. EVM transactions themselves carry **no ML-DSA signature**. `qore-cli pq status <evm tx>` reports `tier: classical, reason: evm_lane`. That is why the vault verifies ML-DSA itself. It is also our pitch: Lattice's PQ guarantee comes from the contract calling `pqcVerify`.
  7. **Windows gotcha for us:** `window:scoped` uses POSIX inline env (`QORE_WINDOW_BLOCKS=600 … tsx …`), which fails in PowerShell or cmd. Use `cross-env` or set the values in `.env`.
- Sending EVM transactions in `vault.ts`: **viem** (`createWalletClient` + `privateKeyToAccount(PRIVATE_KEY)`, `defineChain({id: 9800, rpc: https://evm-testnet.qore.host})`), `writeContract(... gas: 1_000_000n)`, `waitForTransactionReceipt`. The revert name is decoded by walking `BaseError` to `ContractFunctionRevertedError.data.errorName`. The vault address is read from `broadcast/QDayVault.s.sol/9800/run-latest.json` or from `VAULT_ADDRESS`.
- **`attack` simulation:** it signs the real message with a fresh key, `pqcSign(generatePqcKeypair().secretKey, message)`, then calls `pub.simulateContract({account: sender(), ..., functionName: "withdraw", args:[to, amount, toHex(forged)], gas: 1_000_000n})`. The expected result is `BadPqcSignature`. It is an `eth_call`, so it costs nothing, uses no window, and works without a window open. **This is a good demo pattern for Lattice: a "forged intent" button.**

---

## 4. audit/README.md: the two-stage QCAI audit

- **Stage 1:** dashboard.qorechain.io → **AI Audit** → paste the *draft* (`QDayVault_v0_buggy.sol`) → choose **"Ethereum (EVM/Solidity)"**, not the QoreChain setting, which is for CosmWasm → run. Result: **score 45/100, risk HIGH, 6 findings.**
- **Fix every finding, with a test.** The findings table format is `| # | Severity | Finding | Fix in <file> | Test |`:

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| 1 | Critical | Reentrancy: money sent before the state changes | nonce and event before the transfer | `test_signatureWorksOnce` |
| 2 | High | Anyone can call `setGuardian` | no setter, `immutable` | (none) |
| 3 | High | Transfer result ignored | `if (!ok) revert TransferFailed()` | |
| 4 | Medium | `abi.encodePacked(to, amount)` replayable | tag + chainid + this + to + amount + nonce | `…BoundToAmountAndRecipient`, `…WorksOnce` |
| 5 | Medium | Amount not checked against balance | the transfer fails, the transaction reverts | |
| 6 | Low | Key status call costs gas | accepted (precompile read) | |

  Plus one issue the auditor missed and the team fixed anyway: key-exists and possession-proven checks.
- **Stage 2:** re-audit the fixed contract with the same setting before submission. **No Stage-2 score is published.** "Zero findings is not required". What matters is that every Stage-1 finding is fixed, tested, or explained.
- Deliverables they recommend for a submission: `docs/audit/` (both reports, dated), `docs/AUDIT.md` (a table like the one above), and one README line pointing to it. For Solidity, **"quantum readiness: Not scored" is expected**, so explain the PQ design (precompile verification) in `docs/AUDIT.md`.
- Lattice should keep an intentionally buggy v0 next to the final contract, as they did, so the before/after audit is easy to reproduce.

---

## 5. Other apps: reusable patterns and gotchas

**Guestbook (workshop-1/02), React + wagmi + RainbowKit + QoreX**
- `connectorsForWallets([{groupName:"Recommended", wallets:[() => qorexWallet({pollAccountsOnFocus:true}), injectedWallet]}], {appName, projectId: env ?? "unused"})`. The WalletConnect project id is a placeholder unless a WalletConnect wallet is added. Chains come from `@qorechain/evm` (`qorechainTestnet, qorechain`), with the testnet listed first so new connections land there.
- **Vite `/lcd` proxy:** the public REST endpoint (`api-testnet.qore.host`) **sends no CORS headers**, so browser REST reads go through `"/lcd": {target, changeOrigin:true, rewrite: p => p.replace(/^\/lcd/,"")}` for both `server` and `preview`. **Production deploys need an equivalent reverse proxy** (Vercel rewrite or similar) or our own node. EVM JSON-RPC is read directly.
- The window pill uses `useQuery(() => evmWindowStatus({rest: `${origin}/lcd`, address}), refetch 5 s)`. Errors from `useWriteContract` go through `classifyEvmWindowRejection(write.error)` and a REMEDY map. This is a good UX pattern to copy.
- QoreX offers to open the EVM window inside its approval. **QoreX 1.2.5 (workshop-4): manual EVM windows default to QOR transfers only**, so a dApp that calls contracts must ask for more. Expect a "nativeOnly" default to trip up Lattice users.
- Signing from QoreX requires a coin-type-60 account with a registered ML-DSA key.

**Hybrid inspector (workshop-1/03)**
- `getQorexNative()` → `enable(chainId)` / `getKey(chainId)` → `qorexSignAndBroadcast({chainId, messages:[{typeUrl, value: protobufBytes}], memo})` (`@qorechain/qorex-types`). It needs hand-rolled protobuf for `MsgSend`.
- Verification reads `/cosmos/tx/v1beta1/txs/{hash}` (polled up to 15×2 s), finds the `PQCHybridSignature` extension (`algorithm_id`, `pqc_signature` 4627 B) and the `pqc_hybrid_verify` event with `status === "verified"`. It reads PQC key status from `/qorechain/pqc/v1/account/{addr}` (`found`, `account.public_key`).

**02-pq-agent**
- On-chain-enforced agent limits: an ed25519 agent key is linked with `signAuthenticatorLinkEd25519` + `linkAuthenticatorMsgs({permissions:["send"], spendingRule:{perTxLimit, dailyLimit, allowedDenoms}, expiryUnix})`. The agent pays with `buildPhantomExecuteCosmos` and `fetchAuthNonce`, submitted by a separate gas wallet. Revoke with `revokeAuthenticatorMsg`.
- **Gotcha: a refused payment is still `code 0`** (the transaction was included, the inner execution failed). Decode with `decodeAuthenticatorExecutions`. Relevant if Lattice solvers use authenticators.
- It writes key files with mode 0600 under `~/.config/qday` and never prints key material. Fees: simulate ×1.4, gas price 0.15 uqor.

**03-mcp**
- `npx -y @qorechain/mcp` (14 read-only tools: `get_pq_status`, `read_contract`, `simulate_tx`, `prepare_transfer`, …). It never signs. `npx -y @qorechain/qore-cli pq status <hash|addr>` is useful for demo evidence (native tx: `tier: pqc`; EVM tx: `tier: classical, reason: evm_lane`; account: `registered`, `possession_proven`, and the remaining window).

**Workshop-3**
- *Cross-VM checkout:* bridge precompile `0x…0901`, `executeCrossVMCall(uint8 targetVM, string target, bytes payload)` through **`call`, not `staticcall`** (the bridge refuses static calls). Code comments document three things: empty return means the precompile is inactive, which they treat as an error; replies are ABI-encoded `bytes`, while older nodes returned raw bytes, so they decode both; and the JSON-injection guard on user strings. Only governance-allowlisted Native contracts can be called. Cross-VM is paused on mainnet. `qday-receipts` (`qor1xjayq5…gltw8`) can be used by anyone.
- *QoreSeal:* ML-KEM-1024 plus X25519 hybrid encryption to a `qor1` address via keys registered on chain and a "recipient card" signed with both keys (`@qorechain/qoreseal`, `@qorechain/qoresign`). This could be useful for sealed-bid or private intents later. It is not needed for the MVP.

No TODO/FIXME markers appear anywhere in the repo.

---

## 6. Takeaways for Lattice

1. Copy (Apache-2.0, credited) the `IQorePQC` interface and the "read key from registry + proven check + verify the raw message" pattern. Add an explicit empty-return or length guard, and confirm the 4-value `pqcKeyStatus` ABI on diana first.
2. Define `intentMessage(...)` as a public view: `abi.encodePacked("Lattice:intent:v1", block.chainid, address(this), …fixed-width fields…, nonce, expiry)`. Sign its raw output with `pqcSign(sk, msg)` (no context, deterministic). Mirror it with viem `encodePacked` and add a parity test.
3. Use per-maker nonces, CEI ordering, and custom errors. Submission should be permissionless (solver or relayer).
4. Tests: a `vm.etch` mock plus `vm.store` for state (etch copies no storage), a recording mock to assert the exact bytes, and an inactive-precompile test. Real ML-DSA is only exercised on the testnet.
5. Windows: deploy with an unscoped window first, then use `allowedTargets: [lattice]` for user and solver windows (it refuses creation). Budget `maxValue` with `evmWindowCost`. Wait one block after opening. Show `classifyEvmWindowRejection` remedies in the UI.
6. Frontend: wagmi + RainbowKit + `qorexWallet`, and a `/lcd` proxy in dev **and** in production.
7. Audit: two-stage QCAI (EVM/Solidity setting), `docs/audit/` + `docs/AUDIT.md` with the findings table, and a PQ design explanation, since "Not scored" is expected.
