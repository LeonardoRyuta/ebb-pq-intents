# R1 - Hackathon intel: Build Before Q-Day, Post-Quantum dApp (`quantum_safe_dapp`)

All sources accessed 2026-11-28 (UTC). Research only: nothing posted, submitted or signed in.

## 1. Most decision-relevant facts

1. **There is already a PQ intents + solver exchange in our category: Plinth** (build.qorechain.io/p/plinth, repo github.com/antarktier/plinth-qorechain). ML-DSA-87-signed intents, permissionless off-chain TypeScript solver, atomic ring/batch settlement verified with `pqcVerify` + `pqcKeyStatus`, **escrow deposits in a Settlement contract**, signed `maxSolverFee`, scoped EVM window, two-stage QCAI audit (both stages 65/100 "HIGH"), Foundry + TS + Playwright tests, live on Diana (`0x95A8fF5Ba45Ce746e7A865C7d0e4BcDAAfe531dE`), YouTube video, AI-Native verified. Solo dev, 0 votes, 30 commits on 28 Nov. **The "first intents exchange" story is gone. Lattice has to win on the Dutch auction, the solver competition and execution quality.**
2. **The Q-Day Drill is over.** It ran on 18 Nov 2026 (00:00-23:59 UTC), and registration closed on 17 Nov at 23:59 UTC. Lattice cannot enter Q-Day Survivor. The drill model is still a good threat model to demo against, and judges may use the same thinking.
3. **Judging weights are published in the FAQ** (the same for every category): works as described 25%, QoreChain tech usage 25%, PQ correctness/security 20%, originality 15%, clarity/UX/docs 15%. Jurors check category requirements under each criterion. The QCAI audit score is **not** fed into judging automatically.
4. **Category requirements:** scoped EVM window, `pqcVerify`, two-stage QCAI audit (reports in `docs/audit/`, mapping in `docs/AUDIT.md`, linked from the README), and Foundry or Hardhat tests.
5. **Name collision:** a project called **LatticePay** (PQ payroll, @Adityass0925) is already in the same category. Consider a distinct name or tagline.
6. **The Workshop 4 recording exists on X:** https://x.com/QoreChain/status/2126353090349580706 (59:03 video, posted 27 Nov). No transcript is available. The Luma page has the agenda only.

## 2. Official requirements

### Timeline (rules)
- Building 4 Nov to 2 Dec 2026. **Deadline 2 Dec 2026 23:59 UTC.** Checks 3-5 Dec. Judging and People's Choice vote 6-15 Dec. Winners at the live demo show 16 Dec. Payouts 17-22 Dec (stablecoin).
- After the deadline, projects are read-only. Finalists may get a change request with 48 h to respond.
- "Rules, prizes and dates are not final and may change until the end of the event"; changes are announced on the site. No changelog or "last updated" stamp is published. I found **no rule changes after 27 Nov**: the 28 Nov feed.json has no organiser entries.

### Submission package (rules, docs overview, Luma)
- Public GitHub repo under **MIT or Apache-2.0**, with the LICENSE file in the repo. README. Credit any kits or templates used in the README. Only work committed from 4 Nov counts.
- **Featured image.**
- **Video of up to 3 minutes.**
- **The QoreChain testnet addresses the project uses**, as `qor1…` under "Testnet addresses" on the project page, then press "Check again". Transactions from unlisted addresses don't count.
- No keys, seed phrases or `.env` files in the repo.
- The Workshop 4 clinic also stresses explaining architecture and security decisions in the README.
- If you use create-qorechain-dapp, keep it in its own folder (for example `apps/web`) and name the command in the README. Jurors check this by hand.

### Post-Quantum dApp specifics (prizes, FAQ, docs workshop-2)
- Description: "Build an EVM dApp whose sensitive actions receive post-quantum protection." Prizes: 1st $1,500, 2nd $750, 3rd $500. Team of 1-3.
- **pqcVerify** precompile at `0x0000000000000000000000000000000000000a01`, **pqcKeyStatus** at `0x…0a02`. Both are active on the Diana testnet but not yet on mainnet. Write addresses in **lowercase** (Solidity rejects mixed case). Usage: `pqcVerify(pubkey, sig, message) -> bool`. `pqcKeyStatus(addr)` returns `(registered, ?, pubkey, proven)`. ML-DSA-87 pubkey is 2,592 B and the signature is 4,627 B. The "First contract with a PQC check" challenge detects the precompile address in deployed runtime code.
- **Scoped EVM window:** an EVM tx only passes while the account has an open window, which needs the registered ML-DSA-87 key. `allowed_targets` is checked against the **tx recipient only**, so list the settlement contract. Calls from your contract to the precompiles are not checked. A window with `allowed_targets` **refuses contract creation**, so deploy first or use a separate window. A new window replaces the old one: counters reset and the target list is fully replaced. `eth_call` needs no window. Workshop 2 example: 600 blocks (~15 min), 3 txs max, 2 QOR value + fees (`pnpm window:scoped`). Agent accounts (x/abstractaccount) do not need a window.
- **Two-stage QCAI audit** (dashboard Contract Auditor): audit the draft, fix each finding with a test, then re-audit. Zero findings are not required. Use the EVM/Solidity setting. Quantum readiness shows "Not scored" for Solidity, which is expected. Store both reports in `docs/audit/` and map findings in `docs/AUDIT.md`.
- **Tests:** Foundry or Hardhat. The Workshop 2 reference uses `vm.etch` to place mocks at the precompile addresses (8 tests). Strong competitors run against real ML-DSA-87 vectors (PQ Permit uses pqc-forge; Qwakk checked its vectors against live pqcVerify).
- Project page labels: "Declared" is what you claim; "Verified" is what the platform detects from dependency files and on-chain txs from listed addresses. Aim to get the network features (EVM window incl. scoped, hybrid tx, PQC key registration, Solidity PQC sig check) to **Verified**.

### Published rubric (FAQ)
| Criterion | Weight |
|---|---|
| Works as described | 25% |
| QoreChain tech usage | 25% |
| Post-quantum correctness and security | 20% |
| Originality | 15% |
| Clarity, UX and documentation | 15% |

Jurors check category-specific requirements under each criterion. Top-Quality awards need ≥70/100.

### Special awards relevant to us
- **Best AI-Native Build** ($500): tick the AI-native option on the project form and add `AI_USAGE.md` documenting "the workflow, the generated work and the human contribution."
- **Top-Quality** (7 × $250): highest scored with no other prize, ≥70/100, all checks passed.
- **Regional** (5 × $200): country chosen on the project form ("normally where most members live"); proof of residence may be requested.
- **People's Choice** ($500/$300/$200): QoreX mainnet vote 6-15 Dec, 3 votes per wallet.
- Q-Day Survivor: closed (see below).

## 3. Submission form fields (visible without signing in)
- Registration (/register) has 4 steps: GitHub sign-in, "Your details", X, QoreX. Only the GitHub step's fields are visible logged out.
- The project edit form is not visible logged out. Fields inferred from public project pages and the page data keys (`tagline`, `videoUrl`, `demoUrl`, `country`, `region`, `aiNative`): name, category, tagline, description, **featured image**, **video URL** (every competitor uses YouTube), demo URL, repo URL, **testnet addresses**, kits (Declared/Verified), network features (Declared/Verified), special awards (Quantum Campus, Regional plus country, **AI-native checkbox**), team.
- **Featured image specs: not published.** The Plinth cover renders at 3840×2160, so **16:9** is the safe choice (for example 1920×1080 or larger). Images are served via CloudFront and Next/Image.
- Video host: not mandated. YouTube is the de facto choice. Maximum 3 minutes.

## 4. Workshop 4 (27 Nov, 16:30 UTC, "Protocol building and submission clinic")
- Recording: X native video, https://x.com/QoreChain/status/2126353090349580706 (59:03, ~380 views at access). With Liviu Epure (founder). I could not watch or transcribe it.
- Luma (https://luma.com/rli48c3m, host "Phil", 23 attendees): the agenda covers the RDK rollup, IBC/QORel, then the **submission clinic**: "checking category requirements, preparing a public GitHub repo and README, adding testnet addresses, recording a demo of up to three minutes, explaining architecture and security decisions, and avoiding disqualification", then live Q&A.
- The docs page (docs.qorechain.io/build-before-qday/workshop-4) covers only the rollup, IBC and QoreX dev mode. It has no submission checklist. QoreX 1.2.5 adds a manual EVM window (QOR transfers only by default), PQC multisig and key rotation. Extension v0.4.5.
- X posts on 26 and 27 Nov: "5 BUILDING DAYS LEFT", "If your repo, README or demo video isn't ready, this is the hour to fix it". Also 27 Nov: a Space "When Price Feeds Fail". No rule changes were announced.
- Telegram (t.me/s/QorechainCommunity) shows no public message preview. I did not check Discord, which needs a login.

## 5. Q-Day Drill and how judges test
- On **18 Nov 2026**, a bot held each drill account's recovered classical ECDSA private key and tried: **native transfers, opening an EVM window, EVM transfers, token approvals, and drain calls on the team's contracts** (up to 5 registered contracts). Teams had to make ≥1 normal tx during the drill and submit its hash. Ranking: working tx, then fewest successful attacks, then most value kept, with the jury breaking ties on the threat model. The full attack log is to be published. **I did not find the log yet**, and there are no results on /prizes.
- What this tells us about judging: the jury frames PQ security as "a leaked ECDSA key must not move value". Lattice should demo, live or as a test, that with the trader's ECDSA key alone an attacker cannot: open a window, cancel or modify orders, withdraw escrow, sign a fill, or re-approve. Several competitors ship explicit "Q-Day attack suites" (Qrow, Blind's "8 real attacks", Steal This Vault, Keyfall).
- PQ Permit's insight is worth reusing: EVM windows protect **transactions** but not **signatures**. Any `ecrecover`/EIP-2612/EIP-712 path is attackable offline with a leaked key. Lattice must not accept any ECDSA-signed order or permit.

## 6. Competitor map - Post-Quantum dApp category (59 projects listed at access)
Category list from build.qorechain.io/projects (DOM scrape). DEX, intents, swaps and approvals overlap:

| Project | One-liner | Solvers / intents / off-chain signed orders? | Lattice differentiation |
|---|---|---|---|
| **Plinth** | "Intent, resolved." Permissionless intent execution with atomic multilateral (ring) settlement | **Yes to all.** ML-DSA-87 intents, off-chain solver, escrow deposits, fixed limit price (`minBuyAmount`), signed `maxSolverFee`, batch partial fills, no cancel function described | Dutch-auction price decay (time-based price discovery vs static limit), competitive solver fills with surplus to the user, explicit PQ-signed cancel, cleaner audit (Plinth QCAI 65/100), live ECDSA-attack demo |
| **Blind** | Trade without bots seeing your order first | Off-chain ML-DSA-87 orders, commit-reveal, uniform-price **batch auction**; the AI market maker commits a curve; no solvers | Lattice is open solver competition with a Dutch auction, not a single AI MM; continuous fills vs batches |
| **Qwakk DEX + Pond Vault** | Swaps on native x/amm; fee vault unlocks only with ML-DSA-87 | No. Hybrid-signed AMM swaps; PQ only on vault withdrawals and admin. 53 unit + 9 fuzz + 3 invariant tests | Lattice PQ-protects the order itself, not just admin; has price improvement |
| **Qrow** | "Everyday money" super-app: escrow, swaps (native exchange), perps, NFTs | No. Each action has an ML-DSA-87 sig via pqcVerify | Focused exchange with an auction mechanism vs a broad app |
| **PQ Permit** | Gasless ML-DSA-87 token approvals (anyone can relay) | Off-chain signed permits, relayer; no intents | Lattice can position itself as the "PQ permit + execution" end-to-end product; possibly cite or interop with it |
| **REQO** | Token launchpad (MemeFactoryV4) with ML-DSA-87-gated launches; trades via per-token pools | No (relayer removed) | Different product (launchpad) |
| **Darwin** | Crypto basket tokens, oracle-priced router against a reserve; curator ML-DSA-87 rebalances | **User signs plain-text order in QoreX, relayer submits**; no solvers. 110 tests | Lattice has competitive execution, not reserve/oracle pricing |
| **Oraqle** | k-of-n ML-DSA-87-signed price oracle | Off-chain signed price reports | Potential complement (reference price for auction start/floor), not a competitor |
| **QoreFlow** | Payment streaming; cancellation PQ-gated | No | Not overlapping |
| **Countersign** | Planned PQ DvP for tokenized assets (atomic swap or refund) | Bilateral agreed trades; no repo yet | Lattice is many-to-many with solvers |
| **Halte** | "Stolen means unsellable" | Unclear (not inspected) | Low overlap |
| **SWEEFT** | PQ commerce; "seller quotes signed wallet-side" | Signed quotes, marketplace | Commerce, not exchange |

Related outside our category (not competing for our prizes, but judges may compare):
- **BlindIntent** (Post-Quantum AI Agents): ML-KEM-sealed trading intents executed by policy-capped AI agents via IntentVault plus pqcVerify. No solver network.
- **OreVeil** (Protocol Builders): PQ confidential **frequent batch auction** rollup with ML-KEM ingestion.
- **Zeni Wallet** (Cross-VM): PQ smart wallet with EVM accounts and a native AMM. **Vigil** (amm_pools verified). Pool Doctor (Quantum Pass).
- Sealed-bid auctions: Peal Sealed Auction, SealedBid (Encrypted Apps).

**Does an intents/solver exchange exist? Yes: Plinth (our category) and BlindIntent (AI Agents category).** No project uses a **Dutch auction / decaying-price** order, as far as I found. That is Lattice's clearest originality claim.

## 7. Assumptions that changed
| Assumption (as of 27 Nov) | Reality (28 Nov) |
|---|---|
| Lattice would be the only PQ intents/solver exchange | **Plinth** is a direct intents + solver + escrow settlement exchange in the same category; BlindIntent exists in AI Agents |
| Q-Day Drill is a live judging mechanism we can enter | The drill **already ran on 18 Nov**; registration closed on 17 Nov. Only its threat model remains useful |
| No published rubric | Five weighted criteria are published in the FAQ (25/25/20/15/15); the audit score is not auto-fed |
| Category count is 52+ | **59** Post-Quantum dApp projects (240 total) at access |
| Foundry or Hardhat equally fine | Both are allowed, but all official examples and strong competitors use Foundry |
| "Lattice" name is unique | **LatticePay** is in the same category |
| Workshop 4 has no recording | X video recording exists (59 min); Luma lists no recording |
| Featured image spec known | Not published; 16:9 inferred from rendered covers |

## Sources (all accessed 2026-11-28)
- https://build.qorechain.io/ (home, live feed)
- https://build.qorechain.io/prizes (#quantum_safe_dapp, special awards)
- https://build.qorechain.io/rules
- https://build.qorechain.io/faq (rubric, audit, pqcVerify, scoped window)
- https://build.qorechain.io/terms (v1.0, effective 4 Nov 2026)
- https://build.qorechain.io/register
- https://build.qorechain.io/projects (category list, scraped in Chrome)
- https://build.qorechain.io/feed.json
- https://build.qorechain.io/p/plinth, /p/blind, /p/qwakk-dex-pond-vault, /p/pq-permit, /p/qrow, /p/reqo, /p/darwin, /p/countersign, /p/oraqle, /p/qoreflow, /p/latticepay, /p/blindintent
- https://github.com/antarktier/plinth-qorechain (README)
- https://docs.qorechain.io/build-before-qday, /overview, /workshop-2, /workshop-4
- https://luma.com/rli48c3m
- https://x.com/QoreChain and https://x.com/QoreChain/status/2126353090349580706
- https://t.me/s/QorechainCommunity (no preview available)
