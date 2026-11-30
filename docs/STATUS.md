# Status, updated 2026-11-30

## Done (all on main)
- Contracts (IR-1 fixed) deployed on testnet; e2e + Q-Day drill 16/16; live two-solver race verified (fill 0x54fc34…d084).
- QCAI stage 1 (draft `6d41e84`): 85/100, MEDIUM, 5 findings, all 5 justified with tests in `QCAI1.t.sol`, no source change.
- QCAI stage 2 (deployed source `45c4b5b`, 2026-11-30): 85/100, MEDIUM, 5 findings (3 repeat stage 1, 2 new), all answered in AUDIT.md; 5 new tests in `QCAI2.t.sol`, no source change. 256 Foundry tests, both modes.
- Click-through of the design-C UI on testnet (sign, solver fill, cancel, withdraw); Vault stale-balance bug fixed.
- Web app rebuilt in design C (`apps/web/DESIGN.md`): Trade (`/`, trade card + live order book + recent fills), Vault, Drill. Old hash routes redirect. Screenshots in `apps/web/docs/screenshots/`.
- Relay: SSE backlog replay, heartbeats, `funded` flag. Docs match the current UI; video shot list rewritten for the new screens.
- Fresh-clone README test passed; `scripts/dev/stop.ps1` stops local dev processes.

- Explain mode in the web app (? in the header); demo video published (https://youtu.be/iW8qGYgY2VQ).
- Project page created on build.qorechain.io (https://build.qorechain.io/p/ebb): 2/2 SDKs verified; on chain verified: EVM window, hybrid ML-DSA-87 txs, PQC key registration. Mini-challenge "First contract with a PQC check" earned with the settlement deployment tx. GitHub App installed; commits counted from install onwards.
- AI_USAGE.md signed off; no TODO markers left in the README or docs.

## Open
1. On the project page, "Solidity PQC signature check" and "Solidity PQC key status" are declared but not yet verified. The page reads only the 5 listed addresses; adding the settlement contract (qor1psk708ug9w43rww0s0m6x8cz0g57vk246f2qwk) in place of Solver 2 may fix it.
2. Optional: QoreX `signArbitrary` probe (code TODO in `packages/ebb-sdk/src/signer.ts`; README Limitations says it is unverified).

## Deadlines
- Submissions close Wed 2 Dec 23:59 UTC; the project page is the entry and goes read-only after that. Checks 3 to 5 Dec, judging 6 to 15 Dec.
