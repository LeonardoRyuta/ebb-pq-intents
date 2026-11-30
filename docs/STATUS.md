# Status, updated 2026-11-30

## Done (all on main)
- Contracts (IR-1 fixed) deployed on testnet; e2e + Q-Day drill 16/16; live two-solver race verified (fill 0x54fc34…d084).
- QCAI stage 1 (draft `6d41e84`): 85/100, MEDIUM, 5 findings, all 5 justified with tests in `QCAI1.t.sol`, no source change.
- QCAI stage 2 (deployed source `45c4b5b`, 2026-11-30): 85/100, MEDIUM, 5 findings (3 repeat stage 1, 2 new), all answered in AUDIT.md; 5 new tests in `QCAI2.t.sol`, no source change. 256 Foundry tests, both modes.
- Click-through of the design-C UI on testnet (sign, solver fill, cancel, withdraw); Vault stale-balance bug fixed.
- Web app rebuilt in design C (`apps/web/DESIGN.md`): Trade (`/`, trade card + live order book + recent fills), Vault, Drill. Old hash routes redirect. Screenshots in `apps/web/docs/screenshots/`.
- Relay: SSE backlog replay, heartbeats, `funded` flag. Docs match the current UI; video shot list rewritten for the new screens.
- Fresh-clone README test passed; `scripts/dev/stop.ps1` stops local dev processes.

## Waiting on Leo
1. Public links for the two QCAI reports, if the dashboard offers them (AUDIT.md TODOs).
2. QoreX `signArbitrary` probe (`TODO(qorex-probe)`).
3. Video: footage recorded (`video-out/ebb-demo-full.webm`, 2:48, silent; timings in docs/VIDEO.md). Leo records the voice-over and uploads; delete `~/.config/ebb/maker2.demo.json` after.
4. Voice check: the `TODO(Leo: voice check)` lines in AI_USAGE.md and docs/VIDEO.md.
5. Registration confirmation on build.qorechain.io.
6. Submission: the `TODO(Leo)` fields in docs/SUBMISSION.md and AI_USAGE.md, then the form.

## Deadlines
- Feature freeze Tue 1 Dec 18:00 UTC; submission ready Wed 2 Dec 18:00 UTC.
