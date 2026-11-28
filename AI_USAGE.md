# AI usage

Ebb is an AI-native build. This file records honestly how AI was used: the workflow, what the AI generated, what the human decided and checked, and the safeguards we used. Items Leo still has to confirm are marked `TODO(Leo)`.

## Who did what

| | |
|---|---|
| **Human** | Leo (solo team). TODO(Leo): confirm the team list matches the project form |
| **AI** | [Claude Code](https://claude.com/claude-code) running Anthropic's Claude Opus model. TODO(Leo): confirm the exact model version(s) used |
| **Role split** | Claude acted as an **orchestrator**. It planned the work, wrote the spec, and ran parallel sub-agents in isolated git worktrees. Leo made the decisions, did the manual steps, and gives final approval |

## Workflow

1. **Research (tracks R1–R8, run as parallel sub-agents).**
   - R1: hackathon rules, rubric, submission form and competitors.
   - R2: QoreChain's EVM lane, windows and precompiles.
   - R3: the `@qorechain/*` SDKs.
   - R4/R7: the QoreX wallet, the QCAI audit, the faucet and the explorer.
   - R5: the workshop repo, line by line.
   - R6: prior art (UniswapX, CoW, 1inch, Permit2), concepts only.
   - R8: a live testnet spike that measured gas and verified the message format, window scoping and `ecrecover` gating.

   The orchestrator consolidated these into [`docs/RESEARCH.md`](docs/RESEARCH.md), with a table of assumptions that turned out wrong. Raw notes, with sources and access dates, are in [`docs/research/`](docs/research/).
2. **Plan, then human approval.** The AI wrote [`docs/PLAN.md`](docs/PLAN.md): architecture, threat model summary, test plan, workstreams, risks and fallbacks. Leo approved it on 2026-11-28 and chose the name and the demo hosting.
3. **Spec first.** [`docs/SPEC.md`](docs/SPEC.md) is the single source of truth for the order struct, hash, signed bytes and relay API. Every workstream built against it. Changes go through the orchestrator and are logged in [`docs/DECISIONS.md`](docs/DECISIONS.md).
4. **Build workstreams (parallel sub-agents, one git worktree each):**
   - W1: contracts and tests.
   - W2: SDK and CLI.
   - W3: relay and solver.
   - W4: web app.
   - W5: testnet E2E and attack scripts.
   - W6: docs and submission package.
   - W7: an **independent AI security reviewer**, a fresh agent that hadn't written the code.

   The orchestrator merged each workstream into `main` after its tests passed.
5. **Review and audit loop.** W7's findings ([`docs/audit/internal-review-1.md`](docs/audit/internal-review-1.md)) were triaged into SPEC changes and fixes. The two-stage QCAI audit runs on the draft and on the final code ([`docs/AUDIT.md`](docs/AUDIT.md)).

## What the AI generated

- **Most of the code:** Solidity contracts and libraries, the Foundry test suites (unit, fuzz, invariant, attacker, real-signature, cross-language), the ffi helpers, the TypeScript SDK, CLI, relay, solver and web app.
- **Most of the docs:** the research notes and synthesis, PLAN, SPEC, DECISIONS, the READMEs, THREAT_MODEL, ARCHITECTURE, AUDIT, this file, the video script and the submission text.
- **The featured image** (`docs/assets/featured.html`, rendered to PNG).
- **The design decisions it proposed,** each of which Leo accepted or changed:
  - Funds in the settlement contract.
  - The pubkey read from `pqcKeyStatus` rather than passed in calldata.
  - The verify-once cache bound to `keccak256(pubkey)`.
  - Per-maker cancellation.
  - Fail-closed precompile wrappers with gas caps.
  - Scoped windows for the bots.

## What the human decided, did or verified

- **The idea and product spec:** post-quantum Dutch-auction intents with solvers, for the Post-Quantum dApp track.
- **The constraints:** testnet only; secrets never in the repo or in AI context (keys stay in `~/.config/ebb/*.env`, mode 600, and in QoreX); MIT license; **no copied code** (prior art and workshop patterns are reimplemented and credited); commit attribution trailers off.
- **Approvals:** the plan, the name **"Ebb"** (chosen after the "Lattice"/LatticePay clash), and a **local-only demo** instead of public hosting.
- **Manual steps no AI could or should do:**
  - Signing in to the QoreChain dashboard and claiming faucet funds.
  - Installing and setting up the QoreX wallet and its accounts.
  - Running the `signArbitrary` probe. TODO(Leo): confirm it was done, and when.
  - Pasting the flattened contracts into the QCAI AI Audit and exporting the reports (stage 1 and stage 2). TODO(Leo): confirm the dates.
  - Recording the video. TODO(Leo).
  - Submitting the form. TODO(Leo).
- **Final approval** of the code, the docs and the submission package. TODO(Leo): confirm the date.

## Safeguards against AI error

| Safeguard | What it catches | Where |
|---|---|---|
| **Spec first**, one source of truth | Drift between contracts, SDK, relay and UI built in parallel | `docs/SPEC.md`, `docs/DECISIONS.md` |
| **Cross-language test vectors** with real signatures | TS and Solidity disagreeing by one byte on the signed message or hash | `contracts/test/fixtures/sdk-vectors.json`, `CrossLang.t.sol`, `pnpm --filter @ebb/sdk gen-vectors --check` |
| **Real-signature tests** | A mock that would accept anything (the workshop's stand-in accepts `keccak("ok"‖pk‖msg)`) | `RealSignatures.t.sol` (committed real ML-DSA-87 triples), and ffi mode, which re-runs the unit suites with `@noble/post-quantum` |
| **Live testnet verification** of the assumptions | Wrong ABIs or conventions taken from docs | R8: the 4-output `pqcKeyStatus`, the message format accepted by the real `pqcVerify`, window scoping, `ecrecover` returning `address(0)` |
| **An attacker test suite** | Authority leaks to `msg.sender` or the ECDSA key | `QDayAttack.t.sol` |
| **Invariants and fuzzing** | Accounting and rounding bugs | `invariant/`, `Decay.t.sol`, `EbbMessages.t.sol` |
| **An independent AI reviewer** (W7) | Blind spots of the agent that wrote the code | `docs/audit/internal-review-1.md`: 1 Medium, 3 Low, 9 Info |
| **Two-stage QCAI audit** | An outside automated review of draft and final | `docs/AUDIT.md` |
| **gitleaks** pre-commit hook plus a CI job, with QoreChain-specific rules (`QRC1-` recovery codes) | Committed secrets | `.githooks/pre-commit`, `.gitleaks.toml`, `.github/workflows` |
| **"State nothing untrue"** rule for docs | Invented numbers | Every number cites a research file, a test or the contract. Anything unknown is marked `TODO` |

## Limitations and known weaknesses

- **AI-written code was reviewed by AI and by automated tools.** Leo reviewed the decisions and the outputs, but there was no line-by-line human audit of all the code. TODO(Leo): describe what you reviewed by hand. W7 and QCAI are both AI reviewers, so their blind spots may overlap.
- **The research notes rely on public docs and pages as of 2026-11-28.** Where the docs disagreed with the chain, the chain won (R8). Some items stayed unverified when written (for example, the exact QoreX `signArbitrary` result shape: `TODO(qorex-probe)`).
- **The AI made mistakes that the process caught:**
  - The SPEC-as-written allowed cross-maker cancel griefing. W1 caught it and fixed it before stage 2.
  - "Key rotation is an emergency cancel-all" was overstated. W7 caught it (L-2).
  - Credits to accounts without a PQC key (M-1) went unnoticed until W7. It is now fixed and tested.
  
  These were kept as honest findings in AUDIT.md rather than hidden.
- **Commit history doesn't show the AI's role.** Leo disabled the AI attribution trailers (`Co-Authored-By`) on commits and PRs on purpose (`.claude/settings.json`, logged in `docs/DECISIONS.md`). **This file is where AI use is documented instead.**

## Reproducing the workflow

The plan, spec, decisions log, research notes and review report are all committed, so the reasoning behind each design choice can be traced. The prompts and agent transcripts themselves are not in the repo. TODO(Leo): decide whether to publish an excerpt.
