# Research — consolidated findings

Compiled 2026-11-28 from seven parallel research tracks plus orchestrator probes on `qorechain-diana`.
Full per-track notes (with sources and access dates) live in [`docs/research/`](research/):

| Track | File | Scope |
|---|---|---|
| R1 | [R1-hackathon.md](research/R1-hackathon.md) | Rules, rubric, submission form, competitor map, Q-Day Drill |
| R2 | [R2-chain-evm.md](research/R2-chain-evm.md) | EVM lane, windows, precompile ABI, gas, forks |
| R3 | [R3-sdk.md](research/R3-sdk.md) | `@qorechain/*` package versions, exact APIs, ML-DSA format, browser bench |
| R4/R7 | [R4-R7-wallet-audit.md](research/R4-R7-wallet-audit.md) | QoreX capabilities, maker signing options, QCAI audit, faucet, explorer |
| R5 | [R5-workshop.md](research/R5-workshop.md) | Workshop vault line-by-line, tests, window script, audit format |
| R6 | [R6-prior-art.md](research/R6-prior-art.md) | UniswapX / CoW / 1inch Fusion / Permit2 design lessons (concepts only) |
| R8 | R8-spike.md (pending: blocked on faucet sign-in) | On-chain gas, message convention, window rejection behaviour |

## 1. Decision-critical facts

### Hackathon
- **Rubric is published** (FAQ): works as described **25%**, QoreChain tech usage **25%**, PQ correctness **20%**, originality **15%**, clarity/UX/docs **15%**. The QCAI score is *not* fed in automatically. The audit reports are still mandatory.
- Category requirements: scoped EVM window (`allowed_targets`), `pqcVerify` at `0x…0a01`, two-stage QCAI audit (`docs/audit/` and `docs/AUDIT.md`), Foundry/Hardhat tests.
- Submission: public MIT/Apache repo, README with credits, featured image (unpublished spec, so use **16:9**; covers render at 3840×2160), video ≤3 min (everyone uses YouTube), **testnet `qor1…` addresses** on the project page, demo URL, AI-native checkbox, country.
- **The Q-Day Drill already ran (18 Nov).** Its attacker model still frames judging. The bot held each account's ECDSA key and tried native and EVM transfers, window opening, approvals, and drain calls on up to 5 registered contracts.
- **Competition:** 59 projects in the category. **Plinth** is a direct intents, solver and escrow-settlement exchange with ML-DSA-87 intents, a fixed limit price, ring/batch settlement, a signed solver-fee cap, and a 65/100 audit at both stages. No entry uses Dutch-auction or decaying-price intents, partial fills, or wallet-native ML-DSA order signing. **LatticePay** is in the same category (name clash).

### Chain / EVM lane (`qorechain-diana`, EVM chain id 9800)
- Forks: Shanghai, Cancun and Prague are active (PUSH0, TSTORE, MCOPY OK); Osaka is not. Solidity 0.8.28+ is fine. Block time is **~1.45 s**. Block gas limit is 500M, with a 30M per-tx cap. Base fee is ~100 gwei. The RPC body limit is ~128 KB.
- **EIP-7623 calldata floor applies.** A 4.6 KB signature in calldata costs ~185k gas, and a direct verify with both pubkey and signature in calldata costs ~313k. **Read the pubkey on chain via `pqcKeyStatus`, never pass it in calldata.**
- **Precompiles use ABI-encoded selector calls.** `pqcVerify(bytes pubkey, bytes signature, bytes message)` has selector `0xf52bde0a` and returns an ABI bool; junk returns `false`, a wrong selector reverts. `pqcKeyStatus(address)` has selector `0x850dfe51` and returns **4 values** `(bool registered, uint8 algId, bytes pubkey, bool possessionProven)`. I verified this by eth_call: the `0x80` offset means a 4-word head. The `@qorechain/evm@0.14` ABI lists only 3 values, so we ship our own ABI.
- **Inactive precompile returns empty `0x`** with no revert (verified on `0x…0b01`). That is the mainnet state for `0a01`/`0a02`, so we **fail closed on short returndata**.
- **Windows:** `MsgOpenEVMWindow{sender, blocks ≤17280, max_txs ≤1000, max_value (uqor), native_only, allowed_targets ≤16, …}`.
  - `allowed_targets` matches the **top-level `tx.to` only** (no selector filter) and refuses contract creation.
  - `max_value` is charged value + gasLimit × maxFeePerGas **at admission**, even if the tx reverts.
  - There is no extend: re-opening replaces the window and resets its counters. Each open consumes a Cosmos nonce. Key rotation closes the window.
  - Status: `GET /qorechain/pqc/v1/evm_window/{qor1}`. Errors: 26 = no window, 27 = exhausted/out of scope, 28 = invalid, plus `nonce too low` when a tx was signed before the window landed.
- **Since v3.2.8, `ecrecover` of a signature from a PQC-registered account succeeds only while that signer's own window admits the verifying contract.** Classical EIP-712 intents therefore need every maker to keep a live window. This is the strongest technical argument for ML-DSA intents on QoreChain.
- Foundry `forge create` / `forge script --broadcast` work as-is inside an open window. Foundry's ~2× fee cap inflates the window budget charge. The Cloudflare-fronted RPC 403s non-browser User-Agents (Python), so bots set a UA.
- QOR has 18 decimals in the EVM and 6 natively (uqor). Tx types 0/1/2/4 are accepted; type 3 is refused.

### SDK / signing
- npm latest is **0.14.0** (12 Nov) across `@qorechain/*`. GitHub has v0.15.0 tagged, but it isn't published.
- `pqcSign(sk, msg)` / `pqcVerify(pk, msg, sig)` (note the off-chain arg order differs from the precompile's) produce raw FIPS 204 pure ML-DSA-87: pk 2592 B, sk 4896 B, sig 4627 B, deterministic by default. **The context string is always empty**, so domain separation must live in the message bytes.
- Stack: `@qorechain/sdk` → `@qorechain/pqc@0.2.3` → `@noble/post-quantum@0.7.1`, pure TS with no WASM. Node timings: keygen 3.7 ms, **sign ~10 ms**, verify 3.4 ms. In the browser, import `@qorechain/pqc` or noble directly (≈10 KB gzip); the full SDK is 544 KB gzip because it doesn't tree-shake.
- The window is opened with `openEvmWindowMsg({...allowedTargets})`, signed by `EthNativeSigner({signMode:"hybrid", rest})` and broadcast with `StargateClient`. `unifiedAccountFromSeed` needs `{recoveryCode}`/`{pqcSecret}` (≥0.13). Use `ensurePqcRegistered`, never a blind re-register.

### Wallet (QoreX)
- **QoreX extension 0.4.5** (Chrome/Firefox, docs updated 27 Nov) supports EIP-6963, `eth_sendTransaction`, `personal_sign`, typed data, **`native.signArbitrary` with an ML-DSA-87 half (≥0.4.0)**, and opens per-tx EVM windows inside its approval flow.
  - The ML-DSA part signs `UTF-8("qorechain-msg-v1|" + chainId + "|") || data` (1–4096 bytes) with the account's **registered** key, which `pqcKeyStatus` returns. The user sees the whole message.
  - **Conflict:** `@qorechain/qorex-types@0.1.0` and the mock wallet still say "refused"; they describe extension 0.3.x. **A live probe is required** (Leo, step in PLAN §7).
- `@qorechain/qoresign` implements the same message-signing-v1 spec for Node, so the **CLI signer and the wallet produce identical bytes.**

### Workshop patterns (Apache-2.0; we credit them and reimplement)
- The vault reads the guardian key via `pqcKeyStatus` on every action and reverts unless registered and `possessionProven`. It verifies `abi.encodePacked(tag, chainid, this, to, amount, nonce)` raw (unhashed), then bumps the nonce, emits, transfers and checks the result.
- Tests use `vm.etch` **mock** precompiles: a signature is "valid" iff it equals `keccak("ok"‖pk‖msg)`, so no real ML-DSA is checked. **We will do better** (PLAN §4).
- Audit: stage 1 scored 45/100 with 6 findings; the table format is `# | Severity | Finding | Fix | Test`.
- The frontend needs a REST proxy (no CORS on the LCD).

### Audit / faucet / explorer
- QCAI AI Audit (dashboard, sign-in) is a **paste box only** (flatten first). Use "Ethereum (EVM/Solidity)". The first audit each UTC day is free, and extra ones cost 150 test QOR. Export is PDF. Quantum readiness shows "Not scored" for Solidity.
- Faucet: sign-in, once per 24 h per account and address. **`qor1…` only.** 100 QOR + 1000 fUSD + 0.5 fETH + 0.02 fBTC.
- **No EVM contract verification on either explorer.** EVM txs are viewed at `dashboard.qorechain.io/explorer/tx/0x…` (Testnet), which links to the window tx.

## 2. Assumptions from the brief that turned out wrong

| Brief said | Reality |
|---|---|
| No intents/solver exchange listed | **Plinth** (intents + solver + escrow + batch) exists in-category |
| Q-Day Drill is the judging mechanism | Already ran 18 Nov; the rubric is the FAQ's 25/25/20/15/15 |
| `pqcVerify` ≈ 85–90k gas typical | Only the precompile part. The calldata floor makes a full fill ~300k+ |
| `signArbitrary` refused, so no wallet ML-DSA signing | Docs say supported since QoreX 0.4.0 (**probe pending**) |
| `@qorechain/sdk` 0.11–0.13 | 0.14.0 on npm (0.15.0 tagged on GitHub, unpublished) |
| `pqcKeyStatus` ABI in the SDK is complete | The SDK ABI omits `possessionProven`; the chain returns 4 values |
| Block gas limit 0xffffffff | 500M on testnet (30M per tx) |
| Explorer may verify contracts | No EVM verification anywhere |
| "Lattice" is unique | LatticePay in-category |
| Faucet takes any address | `qor1…` only |
| Workshop window is contract-scoped | Workshop `window:scoped` only uses a small budget; real scoping = `allowedTargets` |
