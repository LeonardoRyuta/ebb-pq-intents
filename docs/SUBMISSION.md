# Submission form text (build.qorechain.io)

Each field below is ready to paste. `TODO` marks live data still to fill in. Go through the checklist at the bottom before pressing Submit.

## Project name

```
Ebb
```

## Tagline (under 80 characters)

Pick one:

```
Dutch-auction intents signed with ML-DSA-87; a stolen ECDSA key moves nothing
```
77 characters. Names the mechanism and the guarantee in one line, and the guarantee is the thing the drill tested.

```
Intents where the order is ML-DSA-87 and the funds never sit in your wallet
```
75 characters. States both halves of the design, which is the actual insight; it reads less like a security claim and more like an architecture.

```
Post-quantum intents: 16 Q-Day attacks on testnet, 16 refused, 0 tokens moved
```
77 characters. Leads with evidence instead of description. Strongest for a judge skimming a list; weakest at saying what the product does.

## Category

```
quantum_safe_dapp  (Post-Quantum dApp)
```

## Short description (1 to 2 sentences)

```
Ebb is an intents exchange on QoreChain where makers sign Dutch-auction orders with ML-DSA-87 in QoreX and solvers fill them through contract-scoped EVM windows. Funds stay in the settlement contract and leave only against an ML-DSA signature checked by pqcVerify, so a maker's stolen ECDSA key moves nothing.
```

## Long description

```
In an intents exchange the maker never sends the trade. A solver does, carrying the maker's signed order, so the signature is the authority over the maker's funds. With ECDSA or EIP-712 orders, Q-Day hands that authority to whoever recovers the key. On QoreChain the classical route also fails honest users: since v3.2.8, ecrecover of a signature from a PQC-registered account returns address(0) unless that account keeps an EVM window open that admits the verifying contract. We confirmed this on testnet.

Ebb signs orders with ML-DSA-87 and keeps funds in the settlement contract instead of the maker's wallet. That second part matters: if funds sat in the wallet, a stolen ECDSA key could skip the order book and call transfer. Makers deposit once and then trade only by signing. Tokens leave the contract two ways:
- Fills, against the maker's ML-DSA-87 order signature, verified by the pqcVerify precompile against the key pqcKeyStatus reports at call time (registered, ML-DSA-87, possession proven). The price comes from the signed curve, every rounding favours the maker, and the recipient is part of the signed hash.
- Withdrawals, against an ML-DSA-87 signature binding token, amount, recipient, nonce and deadline. Cancels and epoch bumps are ML-DSA-signed the same way. Every message binds the EVM chain id, the settlement address and the Cosmos chain id; anyone may relay, and msg.sender is never an authority.

Orders are Dutch auctions: what the maker receives starts generous and decays linearly to the maker's floor, and competing solvers fill as soon as it is profitable against the market. Partial fills use a verify-once cache bound to keccak256(pubkey), so repeat fills skip the ~91k-gas verify and the 4.6 KB signature, and a key rotation suspends every cached approval. One ML-DSA signature cancels a batch of orders; an epoch bump cancels all of them.

QoreChain features used: pqcVerify (0x…0a01) and pqcKeyStatus (0x…0a02) behind strict, gas-capped wrappers that fail closed on mainnet's inactive precompiles; scoped EVM windows (solver: settlement, AMM, tokens; relay: settlement only), opened by hybrid-signed MsgOpenEVMWindow and renewed by a pause, drain, reopen, resync loop; QoreX signArbitrary for wallet-native ML-DSA signing; QoreX RainbowKit.

Evidence: a live Q-Day drill on testnet in which an attacker holding a maker's stolen ECDSA key, with the maker's window open, tried 16 attacks. All 16 were refused and 0 tokens moved, each refusal a real transaction. 239 Foundry tests (unit, fuzz, invariant, a Q-Day attacker suite) pass both with fixtures and with real ML-DSA-87 signing and verification through vm.ffi, and cross-language vectors pin the TypeScript SDK to the Solidity bytes. An independent internal review found no Critical or High issues; its Medium (credits to accounts with no PQC key) and Lows were fixed with tests, and the drill went from 14/16 to 16/16. The two-stage QCAI audit is mapped in docs/AUDIT.md.

Stack: Solidity 0.8.28 and Foundry; a TypeScript SDK and CLI (viem, @qorechain/sdk, @noble/post-quantum); a Fastify relay; a solver bot; a React, wagmi and RainbowKit web app. MIT.
```

Re-check the test count and the QCAI outcome against the final README before pasting.

## Repository URL

```
https://github.com/LeonardoRyuta/ebb-pq-intents
```

## Video URL (3 minutes max)

```
TODO(Leo): https://youtu.be/…
```

## Demo URL

```
TODO(Leo): the demo is local-only by decision (see README "Run it"). Use the video link or the repo README link here, unless a hosted build is added.
```

## Featured image

`docs/assets/featured.png` (1920×1080). Upload `docs/assets/featured-4k.png` (3840×2160) instead if the form accepts it, since covers render at 3840×2160.

## Testnet addresses

Paste into the "Testnet addresses" section, then press Check again.

```
qor1psk708ug9w43rww0s0m6x8cz0g57vk246f2qwk   EbbSettlement   (0x0c2de79f882bab11b9cf83f7a31f027a29e65955)
qor17r5wn484yff2l72ytvpvm0avmdzqq0qd0mm3zq   EbbSettlement #2 (replay target for the drill)   (0xf0e8e9d4f52252aff9445b02cdbfacdb44003c0d)
qor1ngzchz9ll5j0lqd7z9hyr36pjvmyqp5d88uere   qUSD (EbbTestToken, 6 dec, demo)   (0x9a058b88bffd24ff81be116e41c741933640068d)
qor1kl7rnfuxegmp5eug3keslqwqgwly7q7lymj5qa   qETH (EbbTestToken, 18 dec, demo)   (0xb7fc39a786ca361a67888db30f81c043be4f03df)
qor1lm8p67l6sgxjqgtz2zjl4rlmgq8hpu4m94rjgl   MiniAMM (demo, seeded 3,200,000 qUSD / 1,000 qETH)   (0xfece1d7bfa820d20216250a5fa8ffb400f70f2bb)
qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5   Deployer (R8 spike account)   (0xa7e42ed07daa52fc95e136adc114dc1cb42f702f)
qor18a7z6pssqxhl5cw77pqcf0a85rpps6nr2yrn7y   Maker 1   (0x3f7c2d061001affa61def04184bfa7a0c2186a63)
qor1jqytpamxul62fndwwwwwlq2g3cnn0q3uzwggfp   Maker 2   (0x9008b0f766e7f4a4cdae739cef81488e2737823c)
qor1j5pn54nkksx222jmjkks0ulutjzvufpd0wmt47   Victim (attack drill)   (0x95033a5676b40ca52a5b95ad07f3fc5c84ce242d)
qor1cjwh2xj7vkenmtarylzkcvqch3vy6p43e97pqx   Solver 1   (0xc49d751a5e65b33dafa327c56c3018bc584d06b1)
qor1gw2uj8zf0py3h8ucsfd09ms4c5n3qcegsdryct   Solver 2   (0x4395c91c4978491b9f98825af2ee15c527106328)
qor1t4a449pc535q8pmspn4yp7f27nt0qe79c9wj4q   Relay submitter   (0x5d7b5a9438a4680387700cea40f92af4d6f067c5)
qor1qkpwday66ulrh6fz5g0t3cr79u9derxnj0cykx   Attacker's own account (drill)   (0x0582e6f49ad73e3be922a21eb8e07e2f0adc8cd3)
```

Source: `deployments/9800.json` and `deployments/accounts.json`. Only txs from listed addresses count, so this lists every account that sent a tx: deployer, makers, victim, solvers, relay and the drill's attacker. Add the contracts too if the form accepts them.

## Kits and network features (declared)

- Kits: `@qorechain/sdk`, `@qorechain/qorex-rainbowkit`. TODO(Leo): pick from the form's list.
- Network features: EVM window (including scoped `allowed_targets`), hybrid tx (window opening), PQC key registration, Solidity PQC signature check (`pqcVerify` + `pqcKeyStatus`). Check that each shows Verified after Check again.

## Special awards

- AI-native build: yes. The write-up is [`AI_USAGE.md`](../AI_USAGE.md).
- Regional: country Portugal (region Europe).
- Team: TODO(Leo), solo or the member list.

## License

MIT (`LICENSE` at the repo root).

## Pre-submit checklist

Repository:
- [ ] The repo is public at https://github.com/LeonardoRyuta/ebb-pq-intents, `main` is pushed, and CI is green (contracts, typescript, gitleaks).
- [ ] `LICENSE` (MIT) is at the root, and the README credits the kits, templates and libraries.
- [ ] `gitleaks git` over the full history is clean. No `.env`, recovery codes or mnemonics anywhere.
- [ ] The README links to THREAT_MODEL, AUDIT, ARCHITECTURE and AI_USAGE, and every link resolves on GitHub.
- [ ] No `TODO` left in README.md, docs/AUDIT.md or docs/SUBMISSION.md (`grep -rn TODO README.md docs/*.md AI_USAGE.md`).

Chain:
- [x] `deployments/9800.json` is committed, and the README deployments table has qor1 and 0x addresses with explorer links.
- [x] The E2E tx hashes are linked (docs/E2E.md).
- [x] The attack script's refused txs are recorded with hashes (16/16).
- [x] The testnet gas table comes from real receipts.
- [ ] After any redeploy, re-run `pnpm --filter ebb-scripts e2e` and `attack` and refresh the README and E2E tables.
- [ ] All tx-sending addresses are listed on the project page, and Check again shows the network features as Verified.

Audit:
- [ ] The stage-1 QCAI PDF (draft `6d41e84`) is in `docs/audit/`, and its findings are mapped in docs/AUDIT.md.
- [ ] The stage-2 QCAI PDF (final code) is in `docs/audit/`, and every stage-1 finding is fixed with a test or explained.
- [ ] The public audit links are in AUDIT.md.
- [ ] AUDIT.md explains "Quantum readiness: Not scored".

Tests:
- [ ] `forge test` passes, and the count in the README matches.
- [ ] `EBB_FFI=true FOUNDRY_PROFILE=ffi forge test` passes.
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` passes.

Media and form:
- [ ] The video is 3:00 or less, uploaded, and plays logged out. The live demo shows testnet, not mock, or is captioned honestly.
- [ ] The featured image (16:9) is uploaded.
- [ ] Tagline under 80 characters, category `quantum_safe_dapp`, country Portugal, AI-native box ticked.
- [ ] A fresh-clone dry run following only the README works.
- [ ] Submitted before 2 Dec 2026 23:59 UTC. The repo is read-only after that.
