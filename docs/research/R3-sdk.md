# R3: QoreChain SDK APIs (exact, as published)

Researched 2026-11-28 from the npm tarballs (`npm pack`, extracted, nothing executed from them except the benchmark below, installed with `--ignore-scripts`). The source is the shipped `dist/*.d.ts` and `dist/*.js`, plus the GitHub release notes of `qorechain/qorechain-sdk` and the workshop `qorechain/build-before-qday/workshop-2/01-qday-vault`.

Scratch artefacts (not in the repo): `C:\Users\leona\AppData\Local\Temp\claude\5d4705f791b2dba3\2b28fd57-623e-4975-892e-5b88b3bd047c\scratchpad\r3\` (`pkgs\` holds the extracted tarballs, `workshop\` the workshop files, `scripts\bench.mjs` and `scripts\bench-output.txt` the benchmark, and `scripts\out\` the esbuild bundles).

## TL;DR

- **Opening a window.** `openEvmWindowMsg({ sender, blocks, maxTxs, maxValue, nativeOnly?, allowedTargets?, validators?, stakingValidators?, ibcReceivers? })` comes from `@qorechain/sdk`. You broadcast it **hybrid-signed** on the Cosmos lane with `new EthNativeSigner(acc, { signMode: "hybrid", rest }).signAndBroadcast(stargateClient, {...})`.
  - **Can a window be scoped to contracts? Yes.** `allowedTargets` takes up to 16 `0x` addresses and limits the window to txs whose recipient (`tx.to`) is in the list. With a target list, contract creation is refused. Chain v3.2.3+ and the `evm-pqc-window-targets` feature are required.
  - **There is no "extend" helper.** A new `MsgOpenEVMWindow` *replaces* the existing window.
  - Opening a window **advances the EVM nonce**.
- **Signatures.** `pqcSign(sk, msg)` and `pqcVerify(pk, msg, sig)` are raw FIPS 204 **pure ML-DSA-87**:
  - pk is 2592 B, sk 4896 B and sig 4627 B. No prefix, no algorithm byte, no encoding.
  - **The FIPS 204 context string is empty.** It is never set and the SDK offers no way to set one.
  - Signing is **deterministic by default** (rnd = 0). `{ hedged: true }` makes it randomized, and the chain accepts both.
  - The on-chain precompile `0x…0A01 pqcVerify(bytes pubkey, bytes signature, bytes message)` has **no ctx parameter**. So domain separation has to go **in the message bytes**, the way QoreChain does it itself (`"qorechain-msg-v1|"`, `"qorechain-pqc-hybrid-v2"`, …).
- **Crypto implementation.** `@qorechain/sdk` → `@qorechain/pqc@0.2.3` → **`@noble/post-quantum@0.7.1`**. That is pure TypeScript: no WASM and no native code.
- **Browser.** The signing path is browser-safe: no `fs`, no `node:crypto`, and `Buffer` only behind a `globalThis.Buffer` check with an `atob` fallback. esbuild `--platform=browser` bundles it with no warnings. **But** importing `pqcSign` from the `@qorechain/sdk` barrel does not tree-shake: it pulls in about 2.8 MB minified (about 544 KB gzip; cosmjs-types alone is about 1 MB). `@qorechain/pqc` alone is 31.6 KB minified (12 KB gzip), and `@noble/post-quantum/ml-dsa` alone is 23.6 KB (9 KB gzip).
- **Timings** (Node 22.17, Windows, 20-run average after one warm-up):

  | Operation | Average |
  | --- | --- |
  | keygen | 3.7 ms |
  | sign | about 10 ms (p50 8 ms, max 27 ms; rejection sampling) |
  | verify | 3.4 ms |

  Raw noble is the same within noise: 3.0 / 9.5 / 3.0 ms.

## 1. Package inventory (npm `latest`, 2026-11-28)

| Package | Latest | Published (UTC) | deps | peer deps |
|---|---|---|---|---|
| `@qorechain/sdk` | **0.14.0** | 2026-11-12 08:57 | bech32 ^2, @scure/base ^1.2, @scure/bip32 ^1.7, @scure/bip39 ^1.6, cosmjs-types ^0.11, @cosmjs/{amino,stargate,proto-signing,tendermint-rpc,cosmwasm-stargate} ^0.39, @noble/curves ^1.9, @noble/hashes ^1.8, @qorechain/evm ^0.14.0, **@qorechain/pqc ^0.2.1**, @bufbuild/protobuf ^2.2, micro-key-producer ^0.9 | viem ^2 |
| `@qorechain/evm` | 0.14.0 | 2026-11-12 08:52 | none | viem ^2 |
| `@qorechain/react` | 0.14.0 | 2026-11-12 08:53 | @qorechain/sdk ^0.14.0 | react ^18 \|\| ^19 |
| `@qorechain/qorex-rainbowkit` | 0.1.0 | 2026-10-27 18:35 | @qorechain/qorex-types 0.1.0 | viem ^2, wagmi ^2.9, @rainbow-me/rainbowkit ^2.2.11 |
| `@qorechain/qorex-types` | 0.1.0 | 2026-10-27 18:37 | none | none |
| `@qorechain/mcp` | 0.1.1 | 2026-11-15 22:50 | zod 4.6.7, @scure/bip39 2.4.0, @noble/hashes 2.4.0, @qorechain/qoresign 0.1.0, @modelcontextprotocol/sdk 1.32.1 | none |
| `@qorechain/qore-cli` | 0.1.1 | 2026-11-15 22:50 | zod 4.6.7, @scure/bip39 2.4.0, @noble/hashes 2.4.0, @qorechain/qoresign 0.1.0 | none |
| `create-qorechain-dapp` | 0.14.0 | 2026-11-12 08:54 | picocolors ^1.1, @clack/prompts ^0.7 | none |
| `@qorechain/qoreseal` | 0.1.0 | 2026-10-29 12:20 | @noble/{curves,hashes,ciphers} 2.4.0, @noble/post-quantum 0.7.1, @scure/{base,bip39} 2.4.0, @qorechain/pqc 0.2.3, @qorechain/qoresign 0.1.0 | none |
| `@qorechain/qoresign` | **0.2.0** | 2026-11-11 19:41 | @noble/{curves,hashes} 2.4.0, @scure/{base,bip32,bip39} 2.4.0, @qorechain/pqc 0.2.3 | none |
| `@qorechain/pqc` (transitive) | 0.2.3 | 2026-10-20 21:30 | @noble/post-quantum ^0.7.1, @noble/hashes ^2.0 | none |

No package ships a CHANGELOG file, and none has an install script (`preinstall`/`install`/`postinstall`); their scripts are build/test only.

What each package is for:
- `@qorechain/qoresign` does hybrid signing, message signing and SIWQ.
- `@qorechain/qoreseal` encrypts with ML-KEM-1024 (+ X25519).
- `@qorechain/mcp` and `@qorechain/qore-cli` are read-only tools and never sign.
- `@qorechain/qorex-types` and `@qorechain/qorex-rainbowkit` are the QoreX wallet integration.

**Version note.** GitHub has tagged **v0.15.0 (2026-11-19)** and v0.15.1 (2026-11-24, Go/Java only), but **npm `latest` is still 0.14.0**: 0.15 is not on npm. Some 0.15.0 fixes therefore are *not* in what we install (see §8).

### Changelog highlights (GitHub releases)

- **0.11.0 (2026-10-29)** and **0.12.0 (2026-10-30)** add chain v3.2.5 support:
  - a KEM key registry (`MsgRegisterKEMKey`, ML-KEM-1024, 1568 B);
  - **the `mainnet`/`testnet` presets now default to the public endpoints** (`https://api(-testnet).qore.host`, `https://rpc(-testnet).qore.host`, EVM chain IDs 9801 mainnet / 9800 testnet);
  - `exactHybridGas`.
- **0.13.0 (2026-11-11)** has one breaking change: `unifiedAccountFromSeed(seed32)` now **requires a second secret** (`{ recoveryCode }` or `{ pqcSecret }`). It also:
  - adds QRC1 recovery codes;
  - makes the sign-bytes `"auto"` choice read `/qorechain/pqc/v1/protocol_features` first;
  - makes `getPqcStatus` throw on an answer that has no `registered` flag.
- **0.14.0 (2026-11-12)** adds chain v3.2.8 support (testnet `qorechain-diana` runs v3.2.8 from 2026-11-12):
  - EVM window scope fields `validators`, `stakingValidators`, `ibcReceivers`;
  - authenticator links need a possession proof;
  - keys that move value need spending rules;
  - an EVM gas cap of 30,000,000, checked before signing;
  - execution-result decoding for `MsgExecuteEVM`/`MsgExecuteCosmos`.
- **0.15.0 (GitHub only, not on npm)**:
  - protocol-feature switches come first for the sign-bytes version and proof of possession, and network errors become errors instead of a fallback;
  - `derivePqcCanonical` normalises the mnemonic (NFKD, lower case, single spaces);
  - `@qorechain/evm` `pqcKeyStatus` decodes the 4th output `possessionProven`;
  - `addQoreChainNetwork` takes the chain ID from configuration;
  - subscription clients close cleanly.

## 2. PQC primitives (`@qorechain/sdk`, wrapping `@qorechain/pqc`)

```ts
// @qorechain/sdk 0.14.0 – dist/index.d.ts
declare const ML_DSA_87_PUBLIC_KEY_LENGTH = 2592;
declare const ML_DSA_87_SECRET_KEY_LENGTH = 4896;
declare const ML_DSA_87_SIGNATURE_LENGTH = 4627;
declare const ML_DSA_87_SEED_LENGTH = 32;
interface PqcKeypair { publicKey: Uint8Array; secretKey: Uint8Array; }

declare function generatePqcKeypair(seed?: Uint8Array): PqcKeypair;          // seed = 32-byte FIPS 204 xi; random if omitted
declare function pqcSign(secretKey: Uint8Array, message: Uint8Array, opts?: { hedged?: boolean }): Uint8Array;
declare function pqcVerify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean;
```

The implementation is in `dist/index.js` around line 18418, with `@qorechain/pqc/src/index.js`:

```js
// sdk
function generatePqcKeypair(seed) { /* len check */ const xi = seed ?? randomBytes(32); return mldsa87.keygen(xi); }
function pqcSign(secretKey, message, opts) { /* sk len === 4896 or throw */ return mldsa87.sign(secretKey, message, opts); }
function pqcVerify(pk, msg, sig) { if (pk.length !== 2592) return false; if (sig.length !== 4627) return false; return mldsa87.verify(pk, msg, sig); }
// @qorechain/pqc
sign: (sk, msg, opts = {}) => opts.hedged === true
   ? ml_dsa87.sign(msg, sk)                          // noble default: hedged
   : ml_dsa87.sign(msg, sk, { extraEntropy: false }) // deterministic (rnd = 32 zero bytes)
verify: (pk, msg, sig) => /* exact lengths, else false */ ml_dsa87.verify(sig, msg, pk) // never throws
```

Behaviour I verified by running it (`bench-output.txt`):

| Property | Result |
|---|---|
| Sizes | pk **2592**, sk **4896**, sig **4627**: raw FIPS 204 encodings. pk starts with ρ and sig starts with c̃; there is **no prefix, algorithm tag or length byte** |
| Deterministic by default | `pqcSign` twice gives identical bytes: **true** |
| Hedged | `{hedged:true}` twice gives different bytes, and both verify |
| Seeded keygen | reproducible from the 32-byte seed |
| FIPS 204 ctx | **empty**. An SDK signature verifies under noble `verify(sig,msg,pk)` with no context, and **fails** with `context: "x"`. A noble signature made with `context:"lattice"` **fails** `sdk.pqcVerify` |
| Pure vs pre-hash | pure ML-DSA, *not* HashML-DSA. `sdk.pqcSign` = `noble.ml_dsa87.sign(msg, sk, {extraEntropy:false})` byte for byte |
| Trailing garbage | a 4628-byte signature gives `false`. Exact-length checks are a deliberate cross-binding consensus rule |
| `pqcVerify` on malformed input | returns `false` and never throws. `pqcSign` **throws** on a wrong-length sk |

Argument order differs between the SDK and the precompile:
- SDK and `@qorechain/pqc`: `(publicKey, message, signature)`.
- noble: `verify(signature, message, publicKey)`.
- Precompile `IQorePQC.pqcVerify(bytes pubkey, bytes signature, bytes message)`.

### The on-chain counterpart (what the contract must verify)

From the workshop `QDayVault.sol` and the `@qorechain/evm` ABI:

```solidity
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external view returns (bool valid); // 0x…0A01
    function pqcKeyStatus(address account) external view returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven); // 0x…0A02
}
// workshop: message = abi.encodePacked("QDayVault:withdraw:v1", block.chainid, address(this), to, amount, nonce)
// off-chain: pqcSign(guardian.pqc.secretKey, messageBytes)   (deterministic, empty ctx)
```

There is no ctx argument, so the precompile verifies pure ML-DSA-87 with an empty context over `message`, and the workshop vault depends on exactly that pairing. I have **not** called the precompile myself; this is research only. The 4-output `pqcKeyStatus` is the chain's (it is in the workshop Solidity). The **npm 0.14.0 `@qorechain/evm` ABI declares only 3 outputs**, and this is fixed only in the unpublished 0.15.0. If we read `possessionProven` from TypeScript, we need a hand-written ABI.

### Domain separation: our job

The registered ML-DSA key also signs Cosmos transactions. Their sign bytes are `"qorechain-pqc-hybrid-v2" ‖ BE64(len chainId) ‖ chainId ‖ BE32(len body) ‖ body ‖ BE32(len authInfo) ‖ authInfo` (v1 on legacy networks has no domain). Because the precompile signs raw bytes with an empty ctx, **any off-chain intent the user signs with the registered key must start with our own fixed domain**. It must also never let a user-controlled prefix start with one of QoreChain's reserved domains. `@qorechain/qoresign` lists them as `RESERVED_PQ_DOMAINS`:

```
"qorechain-pqc-hybrid-v2", "qorechain-pqc-pop-v1|", "qorechain:pqc:recovery:v1",
"qorechain-svm-auth-v2", "qorechain-siwq-v1|", "qorechain-msg-v1|"
```

Suggested shape, mirroring the workshop: `abi.encodePacked("Lattice:intent:v1", block.chainid, address(settlement), <fixed-width fields>)`. A fixed ASCII prefix that is not a reserved domain, followed by fixed-width fields, cannot collide with a hybrid-v2 tx sign-byte string.

## 3. Accounts and key derivation

```ts
interface UnifiedAccount {
  addressBytes: Uint8Array; cosmos: string /* qor1… */; evm: string /* EIP-55 0x… */; svm: string /* base58(addr20‖12 zero) */;
  mnemonic?: string; privateKey: string /* 0x 32B */; publicKey: string /* 0x 33B compressed */; pqc: PqcKeypair;
}
declare function deriveUnifiedAccount(mnemonic: string, index?: number /* 0 */): Promise<UnifiedAccount>;
interface SeedPqcOptions { recoveryCode?: string; pqcSecret?: Uint8Array; legacySeedDerivation?: boolean; }
declare function unifiedAccountFromSeed(seed32: Uint8Array, opts?: SeedPqcOptions): UnifiedAccount; // sync
declare function derivePqcCanonical(account: string /* qor1… or 0x… */, mnemonic: string): PqcKeypair;
declare function generatePqcRecoveryCode(): string;            // "QRC1-XXXX-…" 14 groups of 4, Crockford base32
declare function isValidRecoveryCode(code: string): boolean;   // never throws
declare function normalizeRecoveryCode(code: string): string;
declare function pqcRecoveryCodeFromSecret(secret32: Uint8Array): string;
declare function pqcKeyFromRecoveryCode(code: string, address: string /* qor1… */): PqcKeypair;
```

How each function behaves (checked in source and by running it):

- **`deriveUnifiedAccount(mnemonic, i)`**
  - The secp256k1 key comes from BIP-32 `m/44'/60'/0'/0/i`.
  - The address is `keccak256(uncompressed[1:])[12:]`, so the same 20 bytes serve as `qor1…` and `0x…`.
  - The PQC key is `ML-DSA-87.keygen(shake256("qorechain:pqc:v1|" + qor1 + "|" + mnemonic, 32))`.
  - This **equals `derivePqcCanonical(qor1, mnemonic)`** (verified), and the `0x` form of the account gives the same key.
  - It validates the mnemonic. In 0.14.0, `derivePqcCanonical` does **not** normalise case or whitespace (0.15 does).
- **`unifiedAccountFromSeed(seed32, opts)`**
  - `seed32` is used *directly* as the secp256k1 private key.
  - It needs **exactly one** of the following, or it throws:
    - `{ recoveryCode }`;
    - `{ pqcSecret: 32 B }`;
    - `{ legacySeedDerivation: true }` (only to recover pre-0.13 keys).
  - Recovery code and `pqcSecret` both derive `keygen(shake256("qorechain:pqc:recovery:v1|" + qor1 + "|" ‖ secret32, 32))`.
  - It refuses a secret equal to `seed32`, and the result is deterministic (verified).
  - It uses `Buffer` nowhere. The workshop's `Buffer.from(hex)` is in the *caller*.
- **`generatePqcRecoveryCode()`** draws 32 random bytes (`@noble/hashes` `randomBytes`, i.e. `crypto.getRandomValues`), adds a 24-bit checksum and encodes `QRC1-` + 56 Crockford base32 characters.

## 4. Registration and status

```ts
interface PqcStatus { registered: boolean; algorithmId?: number; pubkey?: string | Uint8Array; possessionProven?: boolean; }
type PqcStatusSource = QorClient | { qor?: QorClient; rest?: { getPqcAccount<T>(address: string): Promise<T> } };

declare function getPqcStatus(source: PqcStatusSource, address: string): Promise<PqcStatus>;          // qor_getPQCKeyStatus JSON-RPC (not public) or .rest
declare function fetchPqcStatus(opts: { rest: string; address: string; fetch?: FetchLike }): Promise<PqcStatus>;
//   GET {rest}/qorechain/pqc/v1/account/{address}; {found:false} → registered:false; anything unreadable → retried once, then THROWS (never "not registered")
declare function isRegisteredPqcKey(status: PqcStatus, publicKey: Uint8Array): boolean | undefined;   // REST returns base64 pubkey, qor_ returns hex
declare function pqcStatusPublicKey(status: PqcStatus): Uint8Array | undefined;
declare function clearPqcStatusCache(): void;

declare function buildRegisterPqcKeyMsg(sender: string, opts: { pqcKeypair; ecdsaPubkey?; keyType?; proofOfPossession? }): EncodeObject; // /qorechain.pqc.v1.MsgRegisterPQCKeyV2
declare function signProofOfPossession(input: { chainId: string; account: string; keypair: PqcKeypair; algorithmId?: number }): Uint8Array;
//   signs utf8("qorechain-pqc-pop-v1|" + chainId + "|" + algId + "|" + account + "|" + hex(pk))
declare function ensurePqcRegistered(tx: TxClient, opts: EnsurePqcRegisteredOptions): Promise<EnsurePqcRegisteredResult>;
//   opts: { pqcKeypair, ecdsaPubkey?, keyType? ("hybrid" default; "classical_only" refused), proofOfPossession?, chainId?,
//           fee? ("auto" default), memo?, autoFee?, status?, statusSource?, rest? (recommended), fetch?, force? }
//   result: { alreadyRegistered: boolean; keyVerified?: boolean; txHash?: string; result?: BroadcastResult }
//   throws PqcKeyMismatchError (kind "pqc_key_mismatch") when a DIFFERENT key is registered; refuses to register blind without status/statusSource/rest/force
```

`ensurePqcRegistered` takes a `TxClient` (from `client.connectTx(signer)`). The workshop and template do **not** use it. They register manually, and **registration is the one message the chain accepts classically signed**:

```ts
const pop = signProofOfPossession({ chainId: net.chainId, account: acc.cosmos, keypair: acc.pqc });
const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop });
await new EthNativeSigner(acc, { signMode: "classical", rest }).signAndBroadcast(stargate, { chainId, accountNumber, sequence, fee: FEE, messages: [msg] });
```

React has `usePqcStatus` in `@qorechain/react`, alongside `useAccount`, `useBalance`, `useConnect`, `useQoreClient`, `useQoreContext` and `useTx`.

## 5. The EVM authorisation window

### Message and helpers

`@qorechain/evm/window` is a viem-free subpath. The SDK re-exports part of it.

```ts
// @qorechain/evm/window (also @qorechain/evm root)
declare const OPEN_EVM_WINDOW_TYPE_URL = "/qorechain.pqc.v1.MsgOpenEVMWindow";
declare const CLOSE_EVM_WINDOW_TYPE_URL = "/qorechain.pqc.v1.MsgCloseEVMWindow";
declare const MAX_EVM_WINDOW_BLOCKS = 17280n;  // ~5 h testnet, ~15 h mainnet
declare const MAX_EVM_WINDOW_TXS = 1000n;
declare const MAX_EVM_WINDOW_TARGETS = 16;
interface OpenEvmWindowParams {
  sender: string;                       // qor1…, also the signer
  blocks: number | bigint;              // 1..17280
  maxTxs: number | bigint;              // 1..1000
  maxValue: number | bigint | string;   // uqor, > 0; bounds value + gasLimit*maxFeePerGas of every admitted tx
  nativeOnly?: boolean;                 // plain QOR transfers only (chain v3.2.3)
  allowedTargets?: readonly string[];   // ≤16 unique 0x addrs; recipient must be one of them; contract creation refused (chain v3.2.3)
}
declare function checkOpenEvmWindowParams(p: OpenEvmWindowParams): OpenEvmWindowValue;
declare function openEvmWindowMessage(p: OpenEvmWindowParams): { typeUrl: "/qorechain.pqc.v1.MsgOpenEVMWindow"; value: OpenEvmWindowValue };
declare function weiToUqorCeil(wei: bigint): bigint;                              // 1 uqor = 1e12 wei, rounds up
declare function evmWindowCost(tx: { value?: bigint; gas: bigint; maxFeePerGas: bigint }): bigint;
interface EvmWindow { found; live; openedHeight; expiryHeight; maxTxs; usedTxs; maxValue; usedValue;
                      remainingBlocks; remainingTxs; remainingValue; nativeOnly: boolean; allowedTargets: string[] } // bigints
declare function evmWindowStatus(opts: { rest: string; address: string /* qor1 or 0x */; fetch?: WindowFetchLike }): Promise<EvmWindow>;
//   GET {rest}/qorechain/pqc/v1/evm_window/{qor1}; {found:false} when none; throws on HTTP error
type EvmWindowRejection = "no-window" | "exhausted" | "invalid" | "no-pqc-key";
declare function classifyEvmWindowRejection(x: unknown): EvmWindowRejection | undefined;
declare function isEvmWindowRejection(x: unknown): boolean;
declare function toQorAddress(evm: string, prefix?: string): string;
declare function toEvmAddress(qor: string): `0x${string}`;

// @qorechain/sdk adds (protobuf EncodeObject builders):
interface OpenEvmWindowScope { validators?: readonly string[]; stakingValidators?: readonly string[]; ibcReceivers?: readonly string[] } // chain v3.2.8
declare function openEvmWindowMsg(params: OpenEvmWindowParams & OpenEvmWindowScope): EncodeObject;
declare function closeEvmWindowMsg(sender: string): EncodeObject;   // revocation takes effect in the same block
declare function fetchEvmWindow(opts: { rest: string; address: string; fetch?: FetchLike }): Promise<EvmWindow>; // == evmWindowStatus
declare function checkOpenEvmWindowScope(scope: OpenEvmWindowScope): { validators: string[]; stakingValidators: string[]; ibcReceivers: string[] };
```

**`evmWindowStatus` is *not* exported from `@qorechain/sdk`.** Import it from `@qorechain/evm`, or use `fetchEvmWindow` from the SDK. The SDK re-exports `classifyEvmWindowRejection`, `isEvmWindowRejection`, the `MAX_*` constants and the types.

`classifyEvmWindowRejection` works as follows:
- It regex-matches the text in `.log`, `.rawLog`, `.message`, `.details` and `.shortMessage`, walking `.cause` up to 5 levels deep:

  | Text matched | Result |
  | --- | --- |
  | `has no registered post-quantum key` | `no-pqc-key` |
  | `does not admit this transaction` | `exhausted` |
  | `EVM authorisation window exhausted` | `exhausted` |
  | `no open EVM authorisation window` | `no-window` |
  | `invalid EVM authorisation window` | `invalid` |
  | `EVM sender is not established` | `invalid` |

- If no text matches, it falls back to `codespace:"pqc"` with codes 26 = `no-window`, 27 = `exhausted` and 28 = `invalid`.
- Both paths were verified.

Example message produced (run in `bench.mjs`):

```json
{"typeUrl":"/qorechain.pqc.v1.MsgOpenEVMWindow","value":{"sender":"qor1npvwllfr9dqr8erajqqr6s0vxnk2ak55am9g2c","blocks":"600","maxTxs":"5","maxValue":"2000000","nativeOnly":false,"allowedTargets":["0x1111111111111111111111111111111111111111"],"validators":[],"stakingValidators":[],"ibcReceivers":[]}}
```

### Scope semantics (from the protobuf doc comments in the SDK)

- **`allowedTargets`** limits the window to EVM txs whose **recipient** is listed. This is the "scoped to contracts" field. Contract creation is refused, so a deploy needs a separate unscoped window. The field is honoured from the `evm-pqc-window-targets` feature on, and a node below v3.2.3 rejects the whole tx if it is set.
  - **I infer, but have not verified, that this checks only the top-level `tx.to`.** Nothing in the docs says internal calls are restricted. A target list of `[settlement]` therefore still lets the settlement contract call tokens.
- **`validators`** (v3.2.8) names contracts whose check of the account's signature counts for the account's own actions (ERC-4337 entry point, validator module). It explicitly **does not narrow where transactions may go**.
- **`stakingValidators` / `ibcReceivers`** apply to precompiles and are deny-by-default through a window. Undelegate, gov votes and withdraw-address changes are always refused through a window.
- **Opening replaces** any existing window ("rather than adding to it"). Rotating, migrating or re-registering the PQC key closes the window.
- **Nonce:** the Cosmos sequence *is* the EVM nonce. Open the window, then read the nonce, then sign the EVM tx.
- **`maxValue`** is in uqor and covers value plus `gasLimit × maxFeePerGas`. Example: a 1,000 uqor transfer at 21k gas and 112.5 gwei uses 3,363 uqor of the window.
- **No "extend" API and no "auto-open" helper, by design.** The SDK docs say a wallet that opens a window on every send "turns that into a click nobody reads".

### What the workshop `scripts/window.ts` calls

`01-qday-vault/scripts/window.ts` is byte-identical to `create-qorechain-dapp`'s `templates/foundry/scripts/window.ts`. The Hardhat template differs only in hardcoding the endpoints. It calls the following:

```ts
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, getNetwork, buildRegisterPqcKeyMsg, deriveUnifiedAccount, fetchPqcStatus,
         generatePqcRecoveryCode, isRegisteredPqcKey, isValidRecoveryCode, openEvmWindowMsg,
         signProofOfPossession, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";

const acc = mnemonic ? await deriveUnifiedAccount(mnemonic, 0)
                     : unifiedAccountFromSeed(hexToBytes(PRIVATE_KEY), { recoveryCode: QORE_PQC_RECOVERY_CODE });
// account_number / sequence: GET {rest}/cosmos/auth/v1beta1/accounts/{qor1}  (base_account.{account_number,sequence})
const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };   // "hybrid transactions are large"

// open:
const perTx = evmWindowCost({ gas: 3_000_000n, maxFeePerGas: 250_000_000_000n });  // = 750,000 uqor
const msg = openEvmWindowMsg({ sender: acc.cosmos, blocks: 600n, maxTxs: 5n, maxValue: perTx * 5n });
const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: net.rest });  // signBytesVersion "auto" via rest
const stargate = await StargateClient.connect(net.rpc);
const { transactionHash } = await signer.signAndBroadcast(stargate, { chainId, accountNumber, sequence, fee: FEE, messages: [msg] });
// status: fetchPqcStatus({ rest, address: acc.cosmos }) + evmWindowStatus({ rest, address: acc.cosmos })
```

Things to know about the workshop setup:

- **The workshop's `window:scoped` npm script is *not* target-scoped.** It is just `QORE_WINDOW_BLOCKS=600 QORE_WINDOW_TXS=3 QORE_WINDOW_MAX_UQOR=2000000 … window.ts open`, a small window. No workshop code passes `allowedTargets`. To scope a window we add `allowedTargets: [settlementAddr]` ourselves.
- The network presets come from `getNetwork("testnet")`:
  - chain ID `qorechain-diana`;
  - REST `https://api-testnet.qore.host`;
  - RPC `https://rpc-testnet.qore.host`;
  - EVM `https://evm-testnet.qore.host`, chain ID 9800.

  Mainnet is `qorechain-vladi`, `api.qore.host` and `rpc.qore.host`, EVM 9801.

`EthNativeSigner` (exact):

```ts
new EthNativeSigner(account: UnifiedAccount, opts?: { registry?; signMode?: "hybrid" | "classical"; signBytesVersion?: "auto" | "v1" | "v2"; rest?: string; fetch?: FetchLike });
signer.sign(params: EthTxParams): SignedEthTx;   // offline
signer.signAndBroadcast(transport: { broadcastTx(tx: Uint8Array, ...): Promise<{code, transactionHash, ...}> },
                        params: { chainId; accountNumber; sequence; messages: EncodeObject[]; fee: StdFee; memo?; timeoutHeight?; signBytesVersion? }):
  Promise<{ transactionHash; code; height?; gasUsed?; gasWanted?; rawLog? }>;
```

### Wallet path (QoreX)

`@qorechain/qorex-types` covers the QoreX wallet's native provider:
- `signAndBroadcast({ chainId, messages })` adds the hybrid ML-DSA layer **inside the wallet**. QoreX alone holds the key, and messages that manage the ML-DSA key are refused. So a QoreX user can open a window from our page, if QoreX can display `MsgOpenEVMWindow`. I have not verified that.
- **`signArbitrary` exists but always rejects** ("QoreX: signArbitrary not yet supported"). `signDirect` signs only secp256k1.

**So with QoreX there is currently no way to get an ML-DSA signature over arbitrary bytes (an intent) from the wallet.** An intent signer has to hold the ML-DSA secret key in the dApp: from a mnemonic, or seed + QRC1 code, in the browser, or in a backend/agent.

## 6. Browser feasibility and bundle size

The ML-DSA path is pure TypeScript `@noble/post-quantum@0.7.1`, with no WASM. I bundled each entry with esbuild 0.24.2, `--bundle --minify --platform=browser --format=esm`. There were **no unresolved Node built-ins and no warnings**.

| Entry | Minified | gzip -9 |
|---|---|---|
| `@noble/post-quantum/ml-dsa.js` `ml_dsa87` | 23.6 KB | 9.1 KB |
| `@qorechain/pqc` `mldsa87` | 31.6 KB | 12.0 KB |
| `@qorechain/evm/window` (status / open message / classify) | 4.2 KB | 1.9 KB |
| `@qorechain/sdk` `{pqcSign, pqcVerify, generatePqcKeypair}` | **2.79 MB** | **544 KB** |
| `@qorechain/sdk` with accounts, status, window and `EthNativeSigner` | 2.93 MB | 592 KB |

The SDK barrel does not tree-shake, even though it declares `sideEffects: false`. Its single `dist/index.js` (1.38 MB unminified) has top-level registries and codecs. Breakdown of the pqcSign-only bundle:

| Package | Size |
| --- | --- |
| cosmjs-types | 1015 KB |
| sdk itself | 562 KB |
| @cosmjs/cosmwasm | 396 KB |
| hash-wasm (via cosmjs) | 212 KB |
| @noble/curves | 89 KB |
| others | the rest |

Node-only usage I found:
- `Buffer` appears only in generated protobuf base64 helpers, guarded by `if (globalThis.Buffer) … else atob/btoa`.
- `randomBytes` comes from `@noble/hashes/utils` (WebCrypto `getRandomValues`).
- There are **no `fs`, `path` or `node:crypto` imports** in sdk, evm or pqc.
- The SDK pulls in two `@noble/hashes` majors (1.8 for itself, 2.4 for pqc and noble-pq). That is harmless, but there are duplicates in the bundle.

Recommendations for the browser:
- Import ML-DSA from **`@qorechain/pqc`** (`mldsa87.sign/verify/keygen`, byte-identical to `pqcSign`) or straight from `@noble/post-quantum`.
- Import window status from **`@qorechain/evm/window`**.
- Load the full SDK only where we have to build and broadcast Cosmos txs (window opening, registration). We could also do that from a script or backend.
- Account derivation with the SDK's formulas needs secp256k1 + keccak + bech32 + shake256. `@qorechain/qoresign`'s `deriveCanonicalPqKey` / `pqKeyFromSeed` is the lighter alternative (its dist is about 41 KB), but I have not size-tested it.

## 7. Timings (ML-DSA-87, Node 22.17.0, Windows 10, 20-run average after one warm-up)

```
sdk generatePqcKeypair(seed)          avg  3.71 ms  min 2.97  p50 3.50  max  5.63
sdk pqcSign (deterministic)           avg 10.41 ms  min 4.93  p50 8.02  max 27.18
sdk pqcSign {hedged:true}             avg 10.17 ms  min 4.58  p50 8.87  max 16.78
sdk pqcVerify                         avg  3.40 ms  min 3.01  p50 3.43  max  4.06
noble ml_dsa87.keygen(seed)           avg  3.04 ms  min 2.72  p50 2.98  max  3.76
noble ml_dsa87.sign (hedged default)  avg 10.19 ms  min 4.58  p50 7.31  max 33.48
noble ml_dsa87.sign extraEntropy:false avg 9.50 ms  min 4.46  p50 8.46  max 24.30
noble ml_dsa87.verify                 avg  3.01 ms  min 2.89  p50 3.01  max  3.28
```

- The SDK wrapper adds about 0.3–0.7 ms, which is length checks and noise.
- Signing time varies a lot (5–33 ms) because of ML-DSA rejection sampling.
- A browser on the same V8 engine should land in the same range, with 1–3× slower on mobile as a rough estimate. Either way it is well under a frame budget for "sign an intent".

To reproduce:

```
node scratchpad/r3/scripts/bench.mjs <scratchpad>/r3/bench
```

The `bench` directory holds `@qorechain/sdk@0.14.0` + `@noble/post-quantum@0.7.1` + `viem@2`, installed with `--ignore-scripts`.

## 8. Assumptions that changed

1. **SDK version.** The README talks about 0.11–0.13. **npm `latest` = 0.14.0** (2026-11-12), and the whole family (`evm`, `react`, `create-qorechain-dapp`) is at 0.14.0. GitHub has **v0.15.0 tagged but not published to npm**. Pin `^0.14.0` and do not count on 0.15 fixes.
2. **"Scoped window" means `allowedTargets`.**
   - It holds recipient addresses, at most 16. With it, contract creation is refused.
   - The v3.2.8 field named `validators` sounds like a scope but **does not** restrict destinations.
   - The workshop's `window:scoped` script only uses small bounds, not targets.
3. **There is no window-extend API.** Re-opening *replaces* the window, and every open bumps the nonce. Key rotation or re-registration closes the window.
4. **There is no ML-DSA context string anywhere.** The FIPS 204 ctx is empty in the SDK, and the precompile has no ctx parameter. Domain separation has to be a message prefix, and it must avoid QoreChain's reserved prefixes (`qorechain-pqc-hybrid-v2`, `qorechain-msg-v1|`, …), because the same registered key signs Cosmos txs.
5. **Sizes are confirmed raw:** pk 2592 / sk 4896 / sig 4627 with no prefix. Lengths are strict, so a sig with a trailing byte fails. Signing is **deterministic by default**, and hedged signing is optional and accepted on chain.
6. **`evmWindowStatus` is not exported by `@qorechain/sdk`.** Import it from `@qorechain/evm`, or use the SDK's `fetchEvmWindow`.
7. **`unifiedAccountFromSeed(seed32)` alone throws** since 0.13.0. It needs `{ recoveryCode }` (QRC1) or `{ pqcSecret }`.
8. **`@qorechain/evm@0.14.0` `pqcKeyStatus` ABI has only 3 outputs.** The chain returns 4, including `possessionProven`, which the workshop vault requires. We need our own ABI to read it from TypeScript.
9. **The SDK is not browser-light.** Importing `pqcSign` from the barrel adds about 544 KB gzip. Use `@qorechain/pqc` / noble directly (about 12 KB gzip) in the frontend.
10. **The QoreX wallet cannot sign arbitrary bytes with ML-DSA** (`signArbitrary` is refused). A wallet-held key cannot sign an intent today. The dApp, agent or backend must hold the ML-DSA secret, or the flow must be an on-chain tx through `signAndBroadcast`.
11. **Registration must be classical.** `MsgRegisterPQCKeyV2` is the one message signed `signMode:"classical"`, with a proof of possession over `"qorechain-pqc-pop-v1|chainId|1|qor1…|hex(pk)"`. Every other native message, `MsgOpenEVMWindow` included, must be hybrid.
