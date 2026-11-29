# AI usage

Ebb was built by one human, Leo, working with [Claude Code](https://claude.com/claude-code) running Anthropic's Claude Opus model. TODO(Leo): confirm the team list matches the project form. TODO(Leo): confirm the exact model version(s) used.

Most of the code and most of the docs were written by AI agents. The human chose the idea, set the constraints, approved the plan, did every step that needed an account, a wallet or a judgement call, and has final say. This file describes how that worked, including what went wrong. Items Leo still has to confirm are marked `TODO(Leo)`.

## How the work was organised

One Claude session acted as orchestrator. It planned, wrote the spec, launched sub-agents, merged their work into `main` after their tests passed, and kept the decision log. The sub-agents ran in parallel, each in its own git worktree, so they couldn't step on each other's files.

Research came first, as eight parallel tracks. R1 covered the hackathon rules, rubric, submission form and competitors; R2 QoreChain's EVM lane, windows and precompiles; R3 the `@qorechain/*` SDKs; R4/R7 the QoreX wallet, the QCAI audit, the faucet and the explorer; R5 the workshop repo, line by line; R6 prior art (UniswapX, CoW, 1inch, Permit2), concepts only. R8 was a live testnet spike: it measured gas and checked the message format, window scoping and `ecrecover` gating against the real chain. The orchestrator consolidated them into [`docs/RESEARCH.md`](docs/RESEARCH.md), including a table of assumptions that turned out wrong. Raw notes, with sources and access dates, are in [`docs/research/`](docs/research/).

R8 mattered most. The docs and the chain disagreed in several places, and where they did, we went with the chain: `pqcKeyStatus` returns four outputs, not the three in `@qorechain/evm@0.14`'s ABI; `ecrecover` from a PQC-registered account returns `address(0)` without a live window; a reverting precompile burns all forwarded gas. Each of those became a design decision or a test.

Then the plan. The orchestrator wrote [`docs/PLAN.md`](docs/PLAN.md) (architecture, threat model summary, test plan, workstreams, risks, fallbacks). Leo approved it on 2026-11-28, chose the name, and chose a local-only demo.

Then the spec. [`docs/SPEC.md`](docs/SPEC.md) defines the order struct, the hash, the signed bytes and the relay API, and every workstream built against it. Changes went through the orchestrator and into [`docs/DECISIONS.md`](docs/DECISIONS.md). Writing the spec first is what let four agents build the contracts, SDK, relay and UI at the same time without drifting apart.

The build workstreams were W1 contracts and tests, W2 SDK and CLI, W3 relay and solver, W4 web app, W5 testnet E2E and attack scripts, and W6 docs and the submission package. W7 was an independent security reviewer: a fresh agent that had not written any of the code. Near the end, another fresh agent cloned the repo and followed only the README, to find out whether a stranger could run it.

## Checks on the AI's work

Agents write plausible code with confident comments, so the process was built to catch an agent being wrong.

Cross-language vectors. The SDK generates `contracts/test/fixtures/sdk-vectors.json` with real signatures, and `CrossLang.t.sol` checks the Solidity side against it; `pnpm --filter @ebb/sdk gen-vectors --check` fails if the file is stale. If TypeScript and Solidity disagree by one byte on a signed message or hash, a test fails.

Real signatures. The workshop's precompile stand-in accepts `keccak("ok"‖pk‖msg)`, which would let a test pass against code that checks nothing. `RealSignatures.t.sol` carries committed real ML-DSA-87 triples, and ffi mode re-runs the unit suites with `@noble/post-quantum` signing and verifying for real.

An attacker suite. `QDayAttack.t.sol` gives the attacker the maker's ECDSA key or a solver's key and tries to move funds, so any authority that leaks to `msg.sender` fails a test. Invariants and fuzzing (`invariant/`, `Decay.t.sol`, `EbbMessages.t.sol`) cover accounting and rounding.

An independent reviewer. W7 read the contracts line by line, ran both test modes and wrote 7 PoC tests ([`docs/audit/internal-review-1.md`](docs/audit/internal-review-1.md)). It found 1 Medium, 3 Low and 9 Info. The two-stage QCAI audit adds an outside automated review of the draft and the final code ([`docs/AUDIT.md`](docs/AUDIT.md)).

A live drill. The attack script runs the Q-Day scenarios against the deployed contracts and records every tx hash.

Secrets. Keys stay in `~/.config/ebb/*.env` (mode 600) and in QoreX, never in the repo or in an agent's context. A gitleaks pre-commit hook and CI job, with QoreChain-specific rules for `QRC1-` recovery codes, block accidental commits (`.githooks/pre-commit`, `.gitleaks.toml`, `.github/workflows`).

A docs rule: state nothing untrue. Every number cites a research file, a test, the contract or a file in `deployments/`, and anything unknown is marked `TODO`.

## What went wrong

The SPEC as first written keyed cancellation by order hash alone, so any maker could sign a CANCEL naming someone else's order and freeze it. W1 caught this in its own review, fixed it with per-maker cancellation (`72bd26c`), and kept the original in the stage-1 audit draft so it would show up as an honest finding (B-1 in AUDIT.md). The fix changed the contract's ABI, and the relay, built in parallel against the old shape, had to follow (`4cd129c`).

W7 found M-1, the most serious bug in the project. The contract would credit an internal balance to an address with no PQC key, and on QoreChain whoever registers that address's first key owns it. No test written by the builder agents tried an unregistered or contract recipient; W7 listed those as missing negative tests. The fix is in `45c4b5b`, and the live drill shows the difference: 14/16 refused on the old deployment, 16/16 on the new one. W7 also showed that "key rotation is an emergency cancel-all", a claim the agents had written into the docs and test names, was false (L-2).

Agents started the relay, solvers and Vite dev server for testing and left them running overnight. On Windows, stopping the parent shell leaves the `node.exe` children alive, still holding the relay and web ports. We added `scripts/dev/stop.ps1` (`d13804d`), which finds the processes by command line.

The fresh-clone tester found that the README didn't work for a stranger: the `register` command, faucet instructions, port overrides, the mock/live auto-switch, the requirements list, the reproduction path, the Attack console numbering and the unfunded-order behaviour were all missing or wrong (`edcdec3`).

Leo looked at the first version of the web UI and the docs and called them "AI slop". He was right. The UI went back to a design agent for a redo, and the docs were rewritten into the version you are reading: shorter, with the repetition and the marketing tone taken out. That was a human judgement no check in the pipeline would have made.

## What the human decided and did

Leo chose the idea (post-quantum Dutch-auction intents with solvers, for the Post-Quantum dApp track) and set the constraints: testnet only; secrets never in the repo or in AI context; MIT; no copied code, with prior art and workshop patterns reimplemented and credited; commit attribution trailers off. He approved the plan, the name "Ebb" (after "Lattice" clashed with LatticePay) and the local-only demo instead of public hosting. Each design proposal from the agents was accepted or changed by him: funds in the settlement contract, the pubkey read from `pqcKeyStatus` instead of calldata, the verify-once cache bound to `keccak256(pubkey)`, per-maker cancellation, fail-closed precompile wrappers with gas caps, scoped windows for the bots.

He did the steps no AI could or should do:
- signing in to the QoreChain dashboard and claiming faucet funds;
- installing QoreX and setting up its accounts;
- running the `signArbitrary` probe. TODO(Leo): confirm it was done, and when;
- pasting the flattened contracts into the QCAI AI Audit and exporting the stage-1 and stage-2 reports. TODO(Leo): confirm the dates;
- recording the video. TODO(Leo);
- submitting the form. TODO(Leo);
- final approval of the code, the docs and the submission package. TODO(Leo): confirm the date.

## Limits of this process

AI-written code was reviewed by AI and by automated tools. Leo reviewed the decisions and the outputs, but nobody audited all of the code line by line by hand. TODO(Leo): describe what you reviewed by hand. W7 and QCAI are both AI reviewers, so their blind spots may overlap.

The research relies on public docs and pages as of 2026-11-28. Some items were still unverified when written, for example the exact shape of a QoreX `signArbitrary` result (`TODO(qorex-probe)`).

Commit history doesn't show the AI's role. Leo turned off the `Co-Authored-By` attribution trailers on commits and PRs on purpose (`.claude/settings.json`, logged in `docs/DECISIONS.md`), so this file is the record instead. The plan, spec, decision log, research notes and review report are all committed, so the reasoning behind each choice can be traced. The prompts and agent transcripts are not in the repo. TODO(Leo): decide whether to publish an excerpt.
