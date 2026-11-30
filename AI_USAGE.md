# AI usage: who did what, and what went wrong

I'm Leo. I built Ebb by directing [Claude Code](https://claude.com/claude-code) agents running Anthropic's Claude Opus model. The agents wrote most of the code, the tests and the docs. I chose the idea, set the constraints, approved the plan, named it, made the design calls and did every step that needed an account, a wallet or a judgement. These are my notes on how that worked, with the wrong turns left in. TODO(Leo): confirm the team list matches the project form. TODO(Leo): confirm the exact model version(s) used.

Items I still have to confirm are marked `TODO(Leo)`. Lines I want to re-read for whether they sound like me are marked `TODO(Leo: voice check)`.

## The idea, and the spike that settled it

Intents, where you sign an order and a solver sends it, are the cleanest way to trade without holding gas. They're also the worst case on Q-Day, because the signature is your entire authority over the funds. So the order signature had to be ML-DSA-87, checked on chain by QoreChain's `pqcVerify`.

The live testnet spike (R8) settled it. Since chain v3.2.8, `ecrecover` on a signature from a PQC-registered account returns `address(0)`, without reverting, unless that account's own EVM window is open and admits the contract. A relayed EIP-712 order from a post-quantum maker recovers to nobody. So there is no ECDSA anywhere in the order path. TODO(Leo: voice check)

R8 also found three places where the docs and the chain disagreed, and each time we went with the chain: `pqcKeyStatus` returns four outputs, not the three in `@qorechain/evm@0.14`'s ABI; `ecrecover` behaves as above; a reverting precompile burns all forwarded gas (~4.9M). Each became a design decision or a test ([R8](docs/research/R8-spike.md)).

## How the work was organised

One Claude session was the orchestrator. It planned, wrote the spec, launched sub-agents, merged their work into `main` once their tests passed, and kept the decision log. The sub-agents ran in parallel, each in its own git worktree.

Research came first, as eight parallel tracks: R1 the hackathon rules, rubric, form and competitors; R2 QoreChain's EVM lane, windows and precompiles; R3 the `@qorechain/*` SDKs; R4/R7 QoreX, the QCAI audit, the faucet and the explorer; R5 the workshop repo, line by line; R6 prior art (UniswapX, CoW, 1inch, Permit2), concepts only; R8 the live spike. The orchestrator merged them into [`docs/RESEARCH.md`](docs/RESEARCH.md), including a table of assumptions that turned out wrong. Raw notes, with sources and access dates, are in [`docs/research/`](docs/research/).

Then the plan, [`docs/PLAN.md`](docs/PLAN.md). I approved it on 2026-11-28, picked the name Ebb after "Lattice" clashed with LatticePay, and chose a local-only demo over public hosting.

Then the spec, before any code. [`docs/SPEC.md`](docs/SPEC.md) fixes the order struct, the hash, the signed bytes and the relay API. Every change went through the orchestrator into [`docs/DECISIONS.md`](docs/DECISIONS.md). That is what let four agents build the contracts, the SDK, the relay and the UI at the same time without drifting apart.

The build workstreams were W1 contracts and tests, W2 SDK and CLI, W3 relay and solver, W4 web app, W5 testnet E2E and attack scripts, and W6 docs. W7 was an independent security reviewer: a fresh agent that hadn't written any of the code. Near the end another fresh agent cloned the repo and followed only the README, to see whether a stranger could run it.

## Checks on the agents' work

Agents write plausible code with confident comments, so most of the process exists to catch one being wrong.

- Cross-language vectors. The SDK generates `contracts/test/fixtures/sdk-vectors.json` with real signatures, and `CrossLang.t.sol` checks Solidity against it; `pnpm --filter @ebb/sdk gen-vectors --check` fails if the file is stale. One byte of disagreement between TypeScript and Solidity on a signed message fails a test.
- Real signatures. The workshop's precompile stand-in accepts `keccak("ok"‖pk‖msg)`, so a test could pass against code that checks nothing. `RealSignatures.t.sol` carries committed real ML-DSA-87 triples, and ffi mode re-runs the unit suites with `@noble/post-quantum` signing and verifying for real.
- An attacker suite. `QDayAttack.t.sol` gives the attacker the maker's ECDSA key or a solver's key and tries to move funds. Invariants and fuzzing (`invariant/`, `Decay.t.sol`, `EbbMessages.t.sol`) cover accounting and rounding. 256 tests pass in both modes.
- The independent reviewer (W7). It read the contracts line by line, ran both test modes and wrote 7 PoC tests ([`docs/audit/internal-review-1.md`](docs/audit/internal-review-1.md)): 1 Medium, 3 Low, 9 Info.
- The fresh-clone tester. It found the README didn't work for a stranger (below).
- The QCAI audit. Stage 1 on the draft: 85/100, risk MEDIUM, 5 findings. Each now has a decision and a test in `QCAI1.t.sol`; none needed a source change. Stage 2 on the deployed code scored the same, with 5 findings (three repeats); the two new ones have tests in `QCAI2.t.sol`, again with no source change ([`docs/AUDIT.md`](docs/AUDIT.md)).
- The live drill. The attack script runs the Q-Day scenarios against the deployed contracts and records every tx hash.
- Secrets. Keys stay in `~/.config/ebb/*.env` (mode 600) and in QoreX, never in the repo or in an agent's context. A gitleaks pre-commit hook and CI job, with QoreChain-specific rules for `QRC1-` recovery codes, block accidental commits (`.githooks/pre-commit`, `.gitleaks.toml`, `.github/workflows`).

## What went wrong

The cancel bug. The SPEC as first written keyed cancellation by order hash alone, so any maker could sign a CANCEL naming someone else's order and freeze it. W1, the contracts agent, caught it in its own review and fixed it with per-maker cancellation (`72bd26c`). We kept the original in the stage-1 audit draft on purpose, so the audit would have a real bug to find (B-1 in AUDIT.md). QCAI didn't report it. The fix changed the ABI, and the relay, built in parallel against the old shape, had to follow (`4cd129c`).

M-1, the worst one. The contract would credit a balance to an address with no PQC key, and on QoreChain whoever registers that address's first key owns it. None of the tests the builder agents wrote tried an unregistered or contract recipient. W7 did, and listed exactly those as missing negative tests. The fix is `45c4b5b`. The drill shows the difference: 14/16 refused on the old deployment at 23:27 UTC, 16/16 on the new one at 23:33. QCAI stage 1 read a draft that still had M-1 and didn't report it either. TODO(Leo: voice check)

The false claim. We had written, in the docs and in test names, that rotating your key is an emergency cancel-all. It isn't: rotate back and the old orders and cached approvals revive. W7 showed it (L-2, `test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt`). `bumpEpoch` is the real cancel-all, and the docs and test names now say so.

The processes that didn't stop. I asked for a pause one evening. The agents had started the relay, solvers and the Vite dev server for testing, and those kept running overnight. On Windows, stopping the parent shell leaves the `node.exe` children alive, still holding the relay and web ports. We added `scripts/dev/stop.ps1` (`d13804d`), which finds them by command line. TODO(Leo: voice check)

The README that only worked for us. The fresh-clone tester found the `register` command, the faucet instructions, the port overrides, the mock/live auto-switch, the requirements, the reproduction path, the numbering on the attack page (now the Drill) and the unfunded-order behaviour all missing or wrong (`edcdec3`).

"AI slop", twice. I looked at the first web UI and the first docs and called them AI slop. The UI went back for a redesign and the docs were rewritten: shorter, plainer, no marketing. I read the rewrite and said it was AI slop trying not to be AI slop. That one was harder to fix, because the words were fine; it was the shape. So an agent went and researched why, and wrote up three directions ([`docs/voice/VOICE_OPTIONS.md`](docs/voice/VOICE_OPTIONS.md)). I picked the drill-report README, a tide-table for the auction, and these first-person notes. No check in the pipeline would have caught that. TODO(Leo: voice check)

## What I decided and did

The idea (post-quantum Dutch-auction intents with solvers, for the Post-Quantum dApp track) and the constraints: testnet only; secrets never in the repo or in an agent's context; MIT; no copied code, with prior art and workshop patterns reimplemented and credited; commit attribution trailers off. The plan, the name and the local-only demo. Each design proposal from the agents I accepted or changed: funds held in the settlement contract, the pubkey read from `pqcKeyStatus` instead of calldata, the verify-once cache bound to `keccak256(pubkey)`, per-maker cancellation, fail-closed precompile wrappers with gas caps, scoped windows for the bots, and the docs' voice.

The steps no agent could or should do:
- signing in to the QoreChain dashboard and claiming faucet funds;
- installing QoreX and setting up its accounts;
- running the `signArbitrary` probe. TODO(Leo): confirm it was done, and when;
- the QCAI AI Audit account: I signed in and set up the dashboard wallet that paid for both runs. The agent pasted the flattened contracts and exported the reports in my browser. Stage 1 ran on 2026-11-29 (`docs/audit/stage1-2026-11-29-qcai.pdf`), stage 2 on 2026-11-30 (`docs/audit/stage2-2026-11-30-qcai.pdf`);
- the video: the agent recorded the silent footage with a scripted browser (`docs/VIDEO.md`); I recorded the voice-over and uploaded it on 2026-11-30;
- the project page on build.qorechain.io: the agent filled in the fields from `docs/SUBMISSION.md`; I checked them and created the project on 2026-11-30;
- final approval of the code, the docs and the submission package. TODO(Leo): confirm the date.

## Limits of this process

AI-written code was reviewed by AI and by automated tools. I reviewed the decisions and the outputs, but nobody read all of the code line by line by hand. TODO(Leo): describe what you reviewed by hand. W7 and QCAI are both AI reviewers, so their blind spots may overlap; the one comparison we have is that W7 found M-1 and QCAI stage 1 didn't.

The research relies on public docs and pages as of 2026-11-28. Some items were still unverified when written, for example the exact shape of a QoreX `signArbitrary` result, which is still unverified (README, Limitations).

Commit history doesn't show the AI's role. I turned off the `Co-Authored-By` trailers on commits and PRs on purpose (`.claude/settings.json`, logged in `docs/DECISIONS.md`), so this file is the record instead. The plan, spec, decision log, research notes and review report are committed, so the reasoning behind each choice can be traced. The prompts and agent transcripts are not in the repo. TODO(Leo): decide whether to publish an excerpt.
