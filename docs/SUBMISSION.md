# Submission form text (build.qorechain.io)

Each field below is ready to paste. `TODO` marks live data still to fill in. Go through the checklist at the bottom before pressing Submit.

## Project name

```
Ebb
```

## Tagline (under 80 characters)

Primary:

```
Sixteen tries with a stolen key. Nothing moved.
```
47 characters. The drill result, in the voice of the README. Pair it with the short description, which says what Ebb is.

Alternatives:

```
Dutch-auction intents signed with ML-DSA-87; a stolen ECDSA key moves nothing
```
77 characters. Names the mechanism and the guarantee in one line.

```
Intents where the order is ML-DSA-87 and the funds never sit in your wallet
```
75 characters. States both halves of the design; reads as architecture rather than a security claim.

```
Post-quantum intents: 16 Q-Day attacks on testnet, 16 refused, 0 tokens moved
```
77 characters. Evidence first, with the product named.

## Category

```
quantum_safe_dapp  (Post-Quantum dApp)
```

## Short description (1 to 2 sentences)

```
Ebb is a Dutch-auction intents exchange on QoreChain where the maker's order is signed with ML-DSA-87 and checked on chain by pqcVerify, and funds wait in the settlement contract instead of the wallet. On testnet, an attacker holding a maker's stolen ECDSA key with the maker's EVM window open tried 16 attacks: all 16 were refused and 0 tokens moved.
```

## Long description

```
Drill report, not a real incident. QoreChain testnet qorechain-diana, 2026-11-28, 23:33 UTC. Tokens moved: 0.

What was at stake. Ebb is a Dutch-auction intents exchange. The maker never sends the trade; a solver sends it later, carrying a signature the maker made earlier, so that signature is the maker's whole authority. In Ebb it is ML-DSA-87, checked on chain by the pqcVerify precompile against the key pqcKeyStatus reports at call time. The maker's funds wait in the settlement contract, because in a wallet a stolen ECDSA key would simply call transfer. QoreChain also rules out the classical route: since v3.2.8, ecrecover of a signature from a PQC-registered account returns address(0) unless that account keeps an EVM window open that admits the verifying contract. We confirmed that on testnet.

The attacker. Holds the victim's secp256k1 key and a second stolen solver key; the victim's unscoped EVM window is open. Sixteen attempts, every one after the first a mined, reverted transaction with its hash in the README: withdraw with an ECDSA signature (BadSignatureLength), withdraw or forge an order with the attacker's own registered ML-DSA key (BadPqcSignature: the contract asks the chain for the victim's key), lower the floor or redirect the proceeds of a really signed order (BadPqcSignature: both are inside the signed hash), cancel or wipe the victim's orders, replay on a second deployment, fill below the curve or jump an exclusivity window with the stolen solver key, call transferFrom on the token directly (InsufficientAllowance: the settlement approves nobody). Opening a new window with the stolen key was refused at admission (codes 20 and 21). Result: 16 refused, 0 tokens moved, victim state unchanged, and the honest fill afterwards went through.

What went wrong first. At 23:27 the same drill ran against our first deployment and scored 14 of 16. Ebb would credit a balance to an address with no PQC key, and on QoreChain whoever registers that address first owns it. Our internal review (an agent that had not written the code) found it (M-1); the fix is commit 45c4b5b. The cost: proceeds can no longer go to a fresh cold wallet.

How it trades. The maker deposits once, then signs orders with ML-DSA-87: in the browser through QoreX signArbitrary or a demo key file (the recorded testnet runs signed with local keys through the SDK). The amount owed falls linearly from start to the maker's floor; competing solvers fill when it beats the AMM, paying gas from EVM windows scoped to the settlement and their tokens. In the testnet run, a 1 qETH order falling from 3,400 to 3,000 qUSD over 90 s was filled about 50 s in, when it stood at 3,177.777778 qUSD by the solver's reckoning. Partial fills reuse a verify-once cache bound to keccak256(pubkey): 103,656 gas instead of 357,478 for the cold fill. Cancels, epoch bumps and withdrawals are ML-DSA-signed and anyone can relay them; msg.sender is never an authority. Every signed message binds the EVM chain id, the settlement address and the Cosmos chain id.

QoreChain features used: pqcVerify (0x…0a01) and pqcKeyStatus (0x…0a02) behind gas-capped wrappers that fail closed (mainnet's precompiles are inactive, so Ebb reverts PqcUnavailable there); scoped EVM windows (solver: settlement, AMM, tokens; relay: settlement only) opened by hybrid-signed MsgOpenEVMWindow; QoreX signArbitrary (wired in, not yet checked against a live QoreX signature); QoreX RainbowKit.

Checks: 256 Foundry tests, passing with fixtures and again with real ML-DSA-87 signing and verification through vm.ffi, including a Q-Day attacker suite and invariants; cross-language vectors pin the TypeScript SDK to the Solidity bytes. Internal review: 0 Critical, 0 High, 1 Medium (M-1), 3 Low, all fixed or documented. QCAI AI audit, run twice: 85/100, risk MEDIUM on the draft and again on the deployed code; all 10 findings answered with a test in docs/AUDIT.md, none needed a code change.

Not protected: funds left in the maker's wallet. In the drill the victim's wallet held 7 qETH and 18,000 qUSD that the stolen key could have taken at any time.

Stack: Solidity 0.8.28 and Foundry; a TypeScript SDK and CLI (viem, @qorechain/sdk, @noble/post-quantum); a Fastify relay; a solver bot; a React, wagmi and RainbowKit web app. MIT.
```

Re-check the test count against the final README before pasting.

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
https://github.com/LeonardoRyuta/ebb-pq-intents#run-it
```

## Featured image

`docs/assets/featured.png` (1920×1080). Upload `docs/assets/featured-4k.png` (3840×2160) instead if the form accepts it, since covers render at 3840×2160.

## Testnet addresses

The form takes at most 5 addresses. Entered on 2026-11-30: Solver 1, Relay submitter, Maker 2, Deployer, Solver 2 (between them: hybrid window opening, PQC key registration, scoped windows, and the fills that call pqcVerify / pqcKeyStatus). The full list, for reference:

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

- Kits: `@qorechain/sdk`, `@qorechain/qorex-rainbowkit` (the two in our package.json files; the form verifies kits from them). Ticked on the form.
- Network features: EVM window (including scoped `allowed_targets`), hybrid tx (window opening), PQC key registration, Solidity PQC signature check (`pqcVerify` + `pqcKeyStatus`). Check that each shows Verified after Check again.

## Special awards

- AI-native build: yes. The write-up is [`AI_USAGE.md`](../AI_USAGE.md).
- Regional: country Portugal (region Europe).
- Team: TODO(Leo), solo or the member list.

## License

MIT (`LICENSE` at the repo root).

## Pre-submit checklist

Repository:
- [x] The repo is public at https://github.com/LeonardoRyuta/ebb-pq-intents, `main` is pushed, and CI is green (contracts, typescript, gitleaks).
- [x] `LICENSE` (MIT) is at the root, and the README credits the kits, templates and libraries.
- [x] `gitleaks git` over the full history is clean. No `.env`, recovery codes or mnemonics anywhere.
- [x] The README links to THREAT_MODEL, AUDIT, ARCHITECTURE and AI_USAGE, and every link resolves on GitHub.
- [ ] No `TODO` left in README.md, docs/AUDIT.md or docs/SUBMISSION.md (`grep -rn TODO README.md docs/*.md AI_USAGE.md`).

Chain:
- [x] `deployments/9800.json` is committed, and the README deployments table has qor1 and 0x addresses with explorer links.
- [x] The E2E tx hashes are linked (docs/E2E.md).
- [x] The attack script's refused txs are recorded with hashes (16/16).
- [x] The testnet gas table comes from real receipts.
- [ ] After any redeploy, re-run `pnpm --filter ebb-scripts e2e` and `attack` and refresh the README and E2E tables.
- [ ] All tx-sending addresses are listed on the project page, and Check again shows the network features as Verified.

Audit:
- [x] The stage-1 QCAI PDF (draft `6d41e84`) is in `docs/audit/`, and its findings are mapped in docs/AUDIT.md.
- [x] The stage-2 QCAI PDF (final code `45c4b5b`) is in `docs/audit/`, and every finding from both stages is fixed with a test or explained.
- [x] Both QCAI PDFs are in `docs/audit/` (the dashboard has no public report link; AUDIT.md says so).
- [x] AUDIT.md explains "Quantum readiness: Not scored".

Tests:
- [x] `forge test` passes, and the count in the README matches.
- [x] `EBB_FFI=true FOUNDRY_PROFILE=ffi forge test` passes.
- [x] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` passes.

Media and form:
- [ ] The video is 3:00 or less, uploaded, and plays logged out. The live demo shows testnet, not mock, or is captioned honestly.
- [ ] The featured image (16:9) is uploaded.
- [ ] Tagline under 80 characters, category `quantum_safe_dapp`, country Portugal, AI-native box ticked.
- [x] A fresh-clone dry run following only the README works (2026-11-30, 256 + 256 forge tests, 201 TS tests; README fixes committed after it).
- [ ] Submitted before 2 Dec 2026 23:59 UTC. The repo is read-only after that.
