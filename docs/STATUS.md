# Status — updated 2026-11-29 ~11:35 UTC

## Done (all on main, CI green)
- Contracts (IR-1 fixed) deployed on testnet; e2e + Q-Day drill 16/16; live two-solver race verified (fill 0x54fc34…d084).
- Relay: SSE backlog replay, heartbeats, `funded` flag; web: 'Awaiting deposit' chip, heartbeat/idle panels, 16-scenario mock.
- Fresh-clone README test passed; README defects fixed; `accounts` script generic (`--check`); personal paths scrubbed.
- `scripts/dev/stop.ps1` stops local dev processes (Windows leaves node children alive otherwise).

## Waiting on Leo
1. Stage-1 QCAI audit (`docs/audit/stage1-EbbSettlement.flat.sol`, Ethereum (EVM/Solidity), export PDF) — one free audit per UTC day.
2. QoreX `signArbitrary` probe.
3. Registration confirmation on build.qorechain.io.
4. `TODO(Leo)` in AI_USAGE.md / docs/SUBMISSION.md.
5. Video recording (script: docs/VIDEO.md; demo key: `~/.config/ebb/maker2.demo.json`, delete after).

## Next (orchestrator)
- Triage stage-1 findings → fixes + tests → redeploy → stage-2 flatten (next UTC day) → AUDIT.md rows.
- Feature freeze Tue 1 Dec 18:00 UTC; submission ready Wed 2 Dec 18:00 UTC.
