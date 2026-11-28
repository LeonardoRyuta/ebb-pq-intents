# R4 / R7: QoreX wallet reality check, QCAI audit, faucet, explorer

Researched 2026-11-28 (deadline 2 Dec 2026). Sources: the user's browser (read-only), docs.qorechain.io
(the `qorechain/qorechain-docs` repo, last commit 27 Nov 2026), npm packages `@qorechain/qorex-types@0.1.0`
and `@qorechain/qoresign@0.2.0`, GitHub `qorechain/qorex-integrations` and `qorechain/qorechain-explorer`,
and the dashboard's public API and JS bundle. Nothing was signed, submitted or requested.

## TL;DR

- **QoreX is NOT installed** in the browser the agent drives (it is actually Microsoft Edge 158; `typeof window.qorex === "undefined"`; the only EIP-6963 announcement is Phantom `app.phantom`).
- **QoreX extension 0.4.5 (Chrome/Firefox, live) does what we need**, per the docs updated 27 Nov 2026:
  EIP-6963 (`rdns network.qore.qorex`), `personal_sign`, `eth_signTypedData_v4`, `eth_sendTransaction`
  on chain 9800/9801, and **`window.qorex.native.signArbitrary` with an ML-DSA-87 half (from 0.4.0)**.
  The approval flow **opens the per-transaction EVM window automatically**.
- **Stale sources to ignore:** `@qorechain/qorex-types@0.1.0` (27 Oct) and `qorex-integrations` (31 Oct, incl. the mock wallet and cosmos-kit adapter) still say "signing methods are not supported yet" and "signArbitrary is refused". They describe extension 0.3.x.
- **Recommended maker-signing path:** QoreX `signArbitrary` over the canonical order bytes. The ML-DSA-87 part is over
  `UTF-8("qorechain-msg-v1|" + chainId + "|") || data`, signed with the account's **registered** key, so the
  contract can verify it with `pqcVerify` (0x…0A01) against `pqcKeyStatus(maker)` (0x…0A02). Fallback for
  scripts/bots/tests: a CLI signer using `@qorechain/qoresign` (`deriveCanonicalPqKey` + `signMessage`), which yields
  the identical format. Do not build the passkey "trading key" option for the hackathon.
- **AI Audit, Faucet:** both need **Dashboard sign-in** (redirect to `/auth/signin`). Not done by the agent.
- **Explorer:** **no EVM contract verification** anywhere (explore.qore.network lists CosmWasm code only; Sourcify does not list 9800/9801). EVM tx hashes open in the **Dashboard** explorer, not explore.qore.network.

---

## Part A (R4): QoreX

### A1. Is QoreX installed here?

Checked on `https://docs.qorechain.io` with `javascript_tool` (no wallet methods called):

| Probe | Result |
|---|---|
| `navigator.userAgent` | `... Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0` (**Edge**, not Chrome) |
| `typeof window.qorex` | `"undefined"` |
| `Object.keys(window.qorex \|\| {})`, `.evm`, `.native` | `[]` |
| `typeof window.ethereum` | `"object"` (from Phantom) |
| EIP-6963 announcements after `eip6963:requestProvider` | only `Phantom \| app.phantom` |

`edge://extensions` was not opened (not needed: the page-level probe is decisive). Note the Chrome Web Store
listing works for Edge too ("Chrome, Brave, Edge and other Chromium browsers").

### A2. Capabilities today (extension 0.4.5)

Store versions per docs (`qorex/browser-extension.md#versions`, checked by QoreChain on 27 Nov 2026):
Chrome Web Store **0.4.5**, Firefox **0.4.5**, Safari app 1.8.1 = extension **0.4.3** (1.8.2/0.4.5 in review),
iOS/Android app **1.2.5**. The QoreX source is not public; the docs say samples "were checked against the wallet's own code".

| Capability | Status (0.4.5) | Source |
|---|---|---|
| EIP-6963 announce | Yes, name `QoreX`, rdns `network.qore.qorex`. Extension never sets `window.ethereum`. Also `window.qorex.evm`. | dapp-integration.md |
| `eth_requestAccounts`, `eth_accounts`, `eth_chainId` | Yes. `eth_accounts` is `[]` until site approved; never opens a window. | same |
| `eth_sendTransaction` | **Yes** on 9800/9801 (and Ethereum after switch to 0x1). Decoded on device; unknown calldata = "high risk", needs a second tap. QoreChain nodes lack `eth_simulateV1`, so contract calls show "what it does to your tokens was not checked" and **always need a second tap**. EIP-7702 refused. | same |
| `personal_sign` | **Yes** (classical secp256k1 only) | same |
| `eth_signTypedData_v4` | **Yes** (Permit/Permit2 decoded) (classical only) | same |
| other EVM methods | `4200`; `wallet_switchEthereumChain`/`wallet_addEthereumChain` to unknown chain `4902`; switching mainnet<->testnet from a site `4100` ("switch the network in QoreX itself") | same |
| Events | `qorex_keystorechange` window event (native lane). EVM `accountsChanged`/`chainChanged`: not documented as emitted; do not rely on them. | same |
| **`native.signArbitrary` / `verifyArbitrary`** | **Yes from 0.4.0** (capability string `signArbitrary`; app 1.2.0 has the method without the capability, so also test `typeof window.qorex?.native?.signArbitrary === "function"`). Classical ADR-36 + **ML-DSA-87**. 1..4096 bytes; must not start with another QoreChain domain prefix; the user sees the whole message. | dapp-integration.md#sign-arbitrary, qoresign/spec/message-signing-v1.md |
| `signDirect` / `getOfflineSigner` | Yes; QoreX adds the ML-DSA layer itself (`signDirectAddsPqcLayer`, 0.4.0) | same |
| `signAndBroadcast` | Yes (0.3.5) | same |
| Locked wallet | From 0.4.5 a signing request opens the unlock screen; closing it = `4001` | same |
| **EVM window opened automatically?** | **Yes.** If no window covers the tx, the same approval opens one for exactly that tx: limit = value + max fee, ~10 minutes, limited to the contracts called "where the network supports it"; it **replaces** any open window. If the chain cannot limit to contracts, QoreX asks a second time before opening an unlimited window. A window the user opened by hand defaults to **QOR transfers only**, so it will not cover a contract call. | dapp-integration.md#evm, security-and-recovery.md#evm-window |
| **Account type** | **Only coin-60 ("Add an Ethereum account (coin 60)") accounts can send on the EVM lane.** The default `qor1` coin-118 account cannot sign for its 0x address. | evm-development.md, browser-extension.md |

ML-DSA message signature format (QoreSign message-signing-v1, stable):

```
{ "signatureType": "ml-dsa-87-hybrid",
  "classical": { "keyType": "secp256k1" | "eth_secp256k1", "publicKey": b64, "signature": b64 },  // ADR-36 amino doc of MsgSignData{signer,data}
  "pq": { "algorithmId": 1, "signature": b64 } }   // 4627 bytes
pq.signature = ML-DSA-87.Sign(sk, UTF-8("qorechain-msg-v1|" + chain_id + "|") || data, ctx = "")
```

Native chain id for the testnet prefix is `qorechain-diana`. KEY POINT FOR LATTICE: `data` is raw bytes, so we can make
`data` = our canonical order encoding (for example the 32-byte EIP-712 digest, or the ABI-encoded order), and the contract
rebuilds `"qorechain-msg-v1|qorechain-diana|" || data` and calls `pqcVerify(pubkey, sig, msg)`.
`signArbitrary` probably takes a string or `Uint8Array`; a hex/ASCII string of the digest is the safest input (what the
user sees in the approval), and the contract then hashes over those ASCII bytes. Confirm the exact encoding QoreX
uses for a `Uint8Array` with one real signature before freezing the format (see "by hand" step 3).

On-chain pieces (testnet only; **none active on mainnet**):

- `pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)` at `0x…0A01`: 25,000 + 8 gas per input byte, about 85-90k gas per verify (+ message length). Calldata per order is ~7.3 KB (pubkey 2592 + sig 4627), so a fill with N maker orders costs N × ~90k gas plus calldata.
- `pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)` at `0x…0A02`: 2,500 gas. **Require `possessionProven`.**
- An inactive precompile returns success with empty data. Use typed interface calls (they revert on empty data).
- For a coin-60 account the `0x` and `qor1` addresses are the same 20 bytes, so `pqcKeyStatus(maker0x)` returns the key QoreX signs with.
- A key is registered on the account's **first transaction**. A fresh account has no key (`KEY_NOT_REGISTERED`), so makers must send one native tx first (a faucet claim does not count, since it is a tx by the faucet).
- **Key rotation** (QoreX "Rotate post-quantum key") changes the registered key. Old orders then fail verification. That is a feature (it works as a mass cancel), but the UI must re-check before showing an order as live.

### A3. How a maker gets an ML-DSA-87 signature over an order, from a browser, today

Constraint: `pqcKeyStatus` returns the ONE registered key per account. So the order must be signed by the
account's registered key (canonical key `SHAKE256("qorechain:pqc:v1|" + qor1addr + "|" + mnemonic)` or a rotated
key), unless we deploy our own key registry.

| Option | Uses registered key? | Security | Effort (3 days) | Verdict |
|---|---|---|---|---|
| **(0) QoreX `signArbitrary`** (not in the original list; new since 0.4.0) | Yes, the wallet's own key, never leaves QoreX | Best: page never sees a secret; user sees the message | Low: one call + parse JSON | **Primary** |
| (a) Memory-only import of the mnemonic into an in-page SDK signer (`@qorechain/qoresign` `deriveCanonicalPqKey` + `signMessage`) | Yes (canonical key only; wrong after a rotation) | **Poor**: the whole account (all lanes, all funds) is exposed to any XSS or supply-chain bug in our page; it trains users to paste seed phrases into websites, which judges will mark down and which QoreChain itself warns against | Low | **Reject** for the UI. OK only inside a local dev tool |
| (b) Dedicated "trading key" (fresh ML-DSA-87 keypair) encrypted in IndexedDB with WebAuthn PRF or password (Argon2id/scrypt + AES-GCM) | **No**: needs our own `LatticeKeyRegistry` contract (maker → tradingPubKey), registered by an EVM tx from the maker (classically signed, but inside a PQC window), or better by a delegation statement signed with QoreX `signArbitrary` and checked on chain with `pqcVerify` against `pqcKeyStatus` | Good (scoped key, revocable, can carry limits/expiry), but adds a registry, delegation and revocation, and PRF support is uneven (Windows Hello and Firefox gaps) | High: 1.5-2 days alone | **Post-hackathon** (a good "session key" story for v2) |
| (c) CLI signer (Node script with `@qorechain/qoresign`, mnemonic from env/file or the OS keychain, never the browser) | Yes | Fine for the operator, bots, market makers, seeding demo liquidity, CI tests | Low: ~0.5 day | **Secondary**: ship it for demo liquidity and e2e tests (the official mock wallet refuses `signArbitrary`, so tests need this) |

**Recommendation:** ship (0) QoreX `signArbitrary` as the maker path in the UI, with (c) a CLI signer producing the
byte-identical `MessageSignature` for seeding orders and tests. The contract verifies
`pqcVerify(pqcKeyStatus(maker).pubkey, sig.pq, "qorechain-msg-v1|qorechain-diana|" || data)` and requires
`registered && algorithmId == 1 && possessionProven`. Do not offer mnemonic import in the browser. Keep option (b) as a
documented roadmap item. Risk to flag: if a judge's QoreX is older than 0.4.0 (Safari 0.4.3 is fine), `signArbitrary`
is refused. Detect it with `capabilities.includes("signArbitrary")` and show "update QoreX".

Takers / settlement txs: `eth_sendTransaction` from a **coin-60** QoreX account; QoreX opens the ~10-minute per-tx window
in the same approval (expect a second "not simulated" tap). Tell the user this in our UI.

---

## Part B (R7): QCAI audit, faucet, explorer

### B1. AI Audit (`https://dashboard.qorechain.io/audit`)

**Needs sign-in.** Signed out, the page shows "Authentication Required. Please sign in to access the AI Smart Contract
Auditor". The details below come from the public API, the page's JS bundle, public reports and the docs, not from the
signed-in form.

- **Blockchain select** (from `GET /api/proxy/ai/audit`, public): "Auto-detect from code" (default) + 17 options:
  `qorechain` = **"QoreChain" (CosmWasm + PQC, Rust)**, `ethereum` = **"Ethereum" (EVM/Solidity)**, cosmos, solana (Anchor),
  avalanche, near, polygon, bsc, ton, cardano, polkadot, tezos, arbitrum, optimism, sui, aptos, tron. **So "QoreChain" means
  CosmWasm Rust, not Solidity. Pick "Ethereum (EVM/Solidity)" for Lattice.**
- **Input:** paste only. One textarea "Contract Source Code" + "Name (Optional)". No file upload, no repo/GitHub import,
  and no client-side length limit (the server times out on very large inputs: "break very large contracts into smaller pieces").
  So **flatten** the contracts (`forge flatten`) or audit them one file at a time.
- **Rate limits / cost:** first audit each UTC day free. On testnet, extra audits cost **150 test QOR** (`/api/proxy/pricing/costs`:
  audit 150 QOR = $3, "auditPremium" 500 QOR); a "Confirm Security Audit" dialog shows the cost. Per-hour and per-IP limits
  exist (`RATE_LIMIT_EXCEEDED`, `IP_RATE_LIMIT_EXCEEDED`). Note the faucet gives 100 QOR/day, so one paid audit needs 2 claims.
- **Report:** risk level, Security Score 0-100, a "Quantum Safe" tile (`QUANTUM-SAFE` / `HYBRID` / `CLASSICAL-ONLY`, or
  **"Not scored"** when the setting has no score; the PDF prints "Quantum Readiness: not scored for this setting"), executive
  summary, findings (Critical/High/Medium/Low/Info, each with title, `File.sol:line`, description, recommendation). The full page
  `/audits/<id>` adds the severity breakdown, Recommendations, Gas optimizations, Best practices and Positive aspects.
  A public EVM/Solidity report (`/audits/QCAIA-...-F849EE62`) showed **no quantum readiness at all**, which is consistent
  with "Not scored" for Solidity.
- **Export:** "Export PDF" (client-side jsPDF). Reports are private by default; the owner can flip them public (`/audits/<id>`, no name/IP shown).
  Public list: `/audits` (its list view currently shows UNKNOWN / N/A for many rows, even ones whose detail page has a score).
- Treat findings as noisy: the sample report flagged "overflow" in Solidity ≥0.8 code. Triage before quoting the score.

### B2. Faucet (`https://dashboard.qorechain.io/faucet`)

- **Needs Dashboard sign-in** (redirects to `/auth/signin?callbackUrl=/faucet`). No wallet connection needed.
- **Amount:** 100 test QOR per claim + (separate tx) 1000 fUSD, 0.5 fETH, 0.02 fBTC as bank coins (`erc20:0x…` denoms).
  If the fest send fails, the QOR still arrives.
- **Cooldown:** once per 24 h **per account AND per address** (failed sends release the slot).
- **Address:** any address, not only your own, but the **form accepts only `qor1…`** and rejects `0x`. A coin-60 `0x` address is the
  same 20 bytes as its `qor1` twin, so convert (bech32 `qor` of the 20 bytes; explore.qore.network `/address/0x…` shows the `qor1` form).
- Always pays on testnet `qorechain-diana` whatever the header says.
- Fest tokens are bank coins; to use them as ERC-20 in Lattice, the maker sends `MsgConvertCoin` (sender `qor1`, receiver `0x`, exact
  mixed-case denom, about 432k gas, set 600k). Testnet ERC-20s: fUSD `0x97143B771D34ddb9130b807b135Ae675A5a963CA` (6 dec),
  fETH `0x02292293c13880a26242690eb70a0e42B8E91c28` (18), fBTC `0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A` (8).

### B3. Explorer

- **explore.qore.network** (opens on Mainnet; toggle **Testnet** in the header; the choice is stored in a cookie). Routes: `/blocks`, `/txs`,
  `/tx/<native id>`, `/block/<h>`, `/address/<qor1|0x>` (shows qor1 / 0x / SVM forms + balances, "as sender" txs),
  `/validators`, `/contracts` (**CosmWasm code only**: "CosmWasm code uploaded on the selected network"), `/tokens`, `/nfts`.
  An EVM contract address page shows no code, ABI or verification. **It does not find EVM `0x` tx hashes.**
- **Contract verification: not supported** on either explorer (no route, no UI; the `qorechain-explorer` repo has no verifier;
  Sourcify does not list 9800/9801; contribution files exist only in `qorechain-sdk/contrib`). Workarounds: publish source +
  the exact `solc` version/settings + the deployed address in the repo README, and give a one-line reproducibility check
  (`forge build` then compare `cast code <addr> --rpc-url https://evm-testnet.qore.host` with the build's deployed bytecode).
  A community tool `@agvswira/hallmark` (HallmarkRegistry recompile-and-compare) exists, unvetted.
- **Viewing EVM txs:** use the **Dashboard explorer** `https://dashboard.qorechain.io/explorer/tx/0x<evmHash>` with the header
  set to **Testnet** (otherwise "Transaction Not Found"). It shows "Authorised by a PQC window" with a **"Window opened by"** link to the
  ML-DSA-signed native tx. Detail pages need no account. Or `eth_getTransactionReceipt` on `https://evm-testnet.qore.host`.
  To get the native id for explore.qore.network:
  `GET https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash='0x<lowercase hash>'` → `tx_responses[0].txhash`.
- **Viewing window txs:** the window open is a native tx `/qorechain.pqc.v1.MsgOpenEVMWindow` (close: `MsgCloseEVMWindow`), shown as
  "PQC Verified" on the Dashboard explorer. Current window state: `GET https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/{address}`
  (or `fetchEvmWindow` in `@qorechain/qoresign/network`). explore.qore.network has not been updated for the window labels; treat the
  Dashboard explorer as the reference for demo screenshots.

---

## What Leo must do by hand

1. **Install QoreX in the browser you will demo with.** Open https://chromewebstore.google.com/detail/qorex/cflpnggbnnifibblifgbeobogdpfjpcg
   (works in Edge and Chrome) and click Add. Confirm the version is **≥ 0.4.0** (0.4.5 expected): popup footer, or check
   `window.qorex.native.capabilities` includes `"signArbitrary"` in the page console.
2. **Create the wallet yourself**: write the 24 words on paper, never paste them anywhere. Then in QoreX: tap the version number 7 times →
   **Switch to testnet (diana)**. Under **Your accounts** choose **Add an Ethereum account (coin 60)** for the maker, and a second coin-60 account
   for the taker. Note both `0x` addresses and their `qor1` forms (explore.qore.network `/address/0x…`, Testnet toggle).
3. **Sign in to the Dashboard** at https://dashboard.qorechain.io (email or identity provider; any 2FA is yours to enter). Then:
   - **Faucet** → paste the maker's `qor1…` → Request Tokens. The 24 h limit is per Dashboard *account* as well as
     per address, so fund the taker from a second Dashboard account, wait 24 h, or send the taker QOR from the maker. Start claiming **today**.
   - **Register each account's ML-DSA key**: send one small native transfer from each account in QoreX (for example 1 QOR maker → taker).
     Then check `cast call 0x0000000000000000000000000000000000000a02 "pqcKeyStatus(address)(bool,uint8,bytes,bool)" <0x> --rpc-url https://evm-testnet.qore.host`
     shows `true, 1, <2592 bytes>, true`. If `possessionProven` is false, use QoreX **Repair** / **Rotate post-quantum key**.
   - **Format probe (5 minutes, unblocks the contract):** on any https page with QoreX connected to testnet, run in the console
     `await window.qorex.native.enable("qorechain-diana"); const k = await window.qorex.native.getKey("qorechain-diana"); const s = await window.qorex.native.signArbitrary("qorechain-diana", k.bech32Address, "lattice-probe:0x" + "ab".repeat(32)); JSON.stringify(s)`,
     approve, and paste the JSON (it contains public signatures only) into `docs/research/` so we can lock the on-chain message encoding.
     Also try one call with a `Uint8Array` to see whether QoreX signs raw bytes or a string.
4. **AI Audit** (signed in): https://dashboard.qorechain.io/audit → Blockchain **"Ethereum (EVM/Solidity)"** → Name `Lattice` → paste the
   `forge flatten` output (or one contract per run) → Run Security Audit → Confirm (first one per UTC day is free; extras 150 test QOR) → **Export PDF**
   → make the report public with the switch on `/audits/<id>` and put the link in the submission. Expect Quantum readiness = "Not scored".
   Plan for 1 free run/day: run today on the current code, and again on 1 Dec on the final code.
5. **Fest tokens as ERC-20 (if the demo trades fUSD/fETH):** in QoreX developer tools or with `qorechaind tx erc20 convert-coin`, convert some
   `erc20:0x97143B771D34ddb9130b807b135Ae675A5a963CA` to the maker's `0x` (gas limit 600000).
6. **Demo links:** use `https://dashboard.qorechain.io/explorer/tx/0x<hash>` (header on Testnet) for EVM fills, which shows the
   "Window opened by" link. Do not use explore.qore.network for EVM hashes.
7. **Contract "verification":** add a README section with source, compiler version/settings and addresses, plus the `cast code` comparison
   command, since no explorer verifies EVM contracts.
