# Submission form text (build.qorechain.io)

Every field is ready to paste. `TODO` marks live data that still has to be filled in. Check the pre-submit checklist at the bottom before you press Submit.

---

### Project name
```
Ebb
```

### Tagline (< 80 chars)
```
Post-quantum Dutch-auction intents: ML-DSA-signed orders that solvers fill
```
(74 characters)

### Category
```
quantum_safe_dapp  (Post-Quantum dApp)
```

### Short description (1–2 sentences)
```
Ebb is a post-quantum intents exchange on QoreChain. Makers sign Dutch-auction orders with ML-DSA-87 in QoreX, the price ebbs toward their floor, and solvers fill on chain through contract-scoped EVM windows — every token that leaves the settlement needs an ML-DSA signature checked by pqcVerify, so a stolen ECDSA key moves nothing.
```

### Long description
```
In an intents exchange the authority is the off-chain signature: whoever can sign the maker's order can trade the maker's funds. With ECDSA/EIP-712 orders, Q-Day hands that power to anyone who recovers the key. On QoreChain the classical route is also broken for honest users: since v3.2.8, ecrecover of a signature from a PQC-registered account returns address(0) unless that account keeps an EVM window open that admits the verifying contract (we verified this on testnet).

Ebb is built around one design insight: funds live in the settlement contract, not the maker's wallet. Makers deposit once, then trade only by signing. Every exit is post-quantum:
• Fills: the maker's ML-DSA-87 order signature, verified by the pqcVerify precompile against the key pqcKeyStatus reports at call time (registered, ML-DSA-87, possession proven). The price comes from the signed curve, every rounding favours the maker, and the recipient is part of the signed hash.
• Withdrawals, cancels and epoch bumps: ML-DSA-87 signatures that bind the chain id, the settlement address and the Cosmos chain id. Anyone may relay them, and msg.sender is never an authority.

Orders are Dutch auctions: the amount the maker receives starts generous and decays linearly to the maker's floor. Competing solvers fill the moment it is profitable against the market. Partial fills use a verify-once cache bound to keccak256(pubkey), so repeat fills skip the ~91k-gas verify and the 4.6 KB signature, and a key rotation suspends every cached approval. One ML-DSA signature cancels a batch of orders, and an epoch bump cancels everything.

QoreChain tech used: pqcVerify (0x…0a01) and pqcKeyStatus (0x…0a02) with strict, gas-capped wrappers that fail closed on mainnet's inactive precompiles; scoped EVM windows (solver: settlement, AMM, tokens; relay: settlement only), opened by hybrid-signed MsgOpenEVMWindow with a pause → drain → reopen → resync renewal loop; QoreX signArbitrary for wallet-native ML-DSA signing; QoreX RainbowKit.

Proof: 239 Foundry tests (unit, fuzz, invariant, a Q-Day attacker suite), all passing both with fixtures and with real ML-DSA-87 signing and verification through vm.ffi; cross-language vectors that pin the TypeScript SDK to the Solidity bytes; an Attack console that runs nine attacks with a stolen ECDSA key against the settlement, all refused; an independent internal security review (no Critical/High; the Medium and Lows fixed with tests); and a two-stage QCAI audit mapped in docs/AUDIT.md.

Stack: Solidity 0.8.28 + Foundry, TypeScript SDK/CLI (viem, @qorechain/sdk, @noble/post-quantum), a Fastify relay, a solver bot, and a React/wagmi/RainbowKit web app. MIT.
```
TODO: re-check this text against the final README numbers (test count, attack count, audit outcome) before pasting.

### Repository URL
```
https://github.com/LeonardoRyuta/ebb-pq-intents
```

### Video URL (≤ 3 min)
```
TODO(Leo): https://youtu.be/…
```

### Demo URL
```
TODO(Leo): the demo is local-only by decision (see README "Quickstart → Local demo"). Use the video link or the repo README link here, unless a hosted build is added.
```

### Featured image
`docs/assets/featured.png` (1920×1080). Upload `docs/assets/featured-4k.png` (3840×2160) if the form accepts it, since covers render at 3840×2160.

### Testnet addresses (`qor1…`, "Testnet addresses" section, then press **Check again**)
```
TODO  EbbSettlement           qor1…   (0x…)
TODO  qUSD (demo token)       qor1…   (0x…)
TODO  qETH (demo token)       qor1…   (0x…)
TODO  MiniAMM (demo)          qor1…   (0x…)
TODO  Deployer                qor1…
TODO  Maker (demo)            qor1…
TODO  Solver 1                qor1…
TODO  Solver 2                qor1…
TODO  Relay submitter         qor1…
```
Source: `deployments/9800.json` plus the account list. Only txs from listed addresses count, so list **every account that sent a tx** (deployer, maker, solvers, relay).

### Kits / network features (Declared)
- Kits: `@qorechain/sdk`, `@qorechain/qorex-rainbowkit`. TODO(Leo): pick from the form's list.
- Network features: EVM window (incl. **scoped** `allowed_targets`), hybrid tx (window opening), PQC key registration, Solidity PQC signature check (`pqcVerify` + `pqcKeyStatus`). Check each one shows **Verified** after "Check again".

### Special awards
- **AI-native build:** ✅ yes. The documentation is [`AI_USAGE.md`](../AI_USAGE.md) (workflow, generated work, human contribution).
- **Regional:** country **Portugal** (region **Europe**).
- Team: TODO(Leo), solo or the member list.

### License
MIT (`LICENSE` at the repo root).

---

## Pre-submit checklist

**Repository**
- [ ] The repo is **public** at https://github.com/LeonardoRyuta/ebb-pq-intents, `main` is pushed, and CI is green (contracts, typescript, gitleaks).
- [ ] `LICENSE` (MIT) is at the root. The README credits the kits, templates and libraries.
- [ ] No secrets: run `gitleaks git` over the full history and get a clean result. No `.env`, recovery codes or mnemonics anywhere.
- [ ] The README links to THREAT_MODEL, AUDIT, ARCHITECTURE and AI_USAGE, and every link resolves on GitHub.
- [ ] No `TODO` left in README.md, docs/AUDIT.md or docs/SUBMISSION.md (`grep -rn TODO README.md docs/*.md AI_USAGE.md`).

**Chain**
- [ ] `deployments/9800.json` is committed, and the README deployments table is filled in with qor1 + 0x addresses and explorer links.
- [ ] The E2E tx hashes (deposit, first fill, cache-hit fill, cancel, withdraw, window open) are linked in the README.
- [ ] The attack script's refused txs are recorded, with hashes. The Attack console in relay mode shows them.
- [ ] The testnet gas table rows are filled in from real receipts.
- [ ] All tx-sending addresses are listed on the project page, and "Check again" shows the network features as Verified.

**Audit**
- [ ] The stage-1 QCAI PDF is in `docs/audit/` (draft `6d41e84`), and its findings are mapped in docs/AUDIT.md.
- [ ] The stage-2 QCAI PDF is in `docs/audit/` (final code). Every stage-1 finding is fixed with a test, or explained.
- [ ] The public audit links are in AUDIT.md.
- [ ] AUDIT.md explains "Quantum readiness: Not scored".

**Tests**
- [ ] `forge test` passes, and the count in the README matches.
- [ ] `EBB_FFI=true FOUNDRY_PROFILE=ffi forge test` passes.
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` passes.

**Media and form**
- [ ] The video is ≤ 3:00, uploaded, and plays logged out. It shows the testnet (not mock) for the live demo, or is captioned honestly.
- [ ] The featured image is uploaded (16:9).
- [ ] The tagline is < 80 chars, the category is `quantum_safe_dapp`, the country is Portugal, and the AI-native box is ticked.
- [ ] A fresh-clone dry run following only the README works.
- [ ] Submitted before **2 Dec 2026 23:59 UTC**. The repo is read-only after that.
