# Status / resume point — paused 2026-11-28 ~23:50 UTC

## On main (all green: 239 forge tests; sdk 99, solver 29, relay 28, cli 12, web 18)
- Contracts with IR-1 fixes, deployed on testnet (`deployments/9800.json`); e2e + Q-Day drill 16/16 refused.
- SDK/CLI incl. `ebb account export-demo-key`; relay; solver; web (live mode works); docs filled with live data; featured image.

## Unmerged work to pick up
| Branch | State | Next step |
|---|---|---|
| `worktree-agent-aec3d60f3bd07f36e` (W3) | committed `33a7927`: SSE backlog replay, window heartbeat, `idle` log kind | merge main into it (W2 moved helpers into `@ebb/sdk/node`), resolve, merge; web panel must render kind `idle` |
| `worktree-agent-a685ca0aa05e0f66f` (W4) | **uncommitted** edits in worktree (attack card overflow, mock = 16 scenarios, fills tooltip) | resume W4: review diff, finish, commit, merge |

## Open items
- Leo: stage-1 QCAI audit (paste `docs/audit/stage1-EbbSettlement.flat.sol`, EVM/Solidity, export PDF), stage-2 on a later UTC day, QoreX `signArbitrary` probe, build.qorechain.io registration confirm, `TODO(Leo)` in AI_USAGE.md / SUBMISSION.md.
- Then: AUDIT.md QCAI rows, live demo with demo signer (export-demo-key), video recording, fresh-clone dry run, final secret scan.
- Testnet: windows of victim/maker1/relay/solvers may still be open (budget-bounded; harmless). Deployer ≈ 67 QOR.
- Timeline: feature freeze Tue 1 Dec 18:00 UTC; submission ready Wed 2 Dec 18:00 UTC.
