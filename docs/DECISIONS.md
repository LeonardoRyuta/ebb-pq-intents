# Decisions log

| Date (UTC) | Decision | Why |
|---|---|---|
| 2026-11-28 | Repo `lattice-pq-intents`, MIT, commit/PR attribution disabled via `.claude/settings.json` | Hackathon rules; Leo's instruction (AI use documented in AI_USAGE.md instead) |
| 2026-11-28 | Read pubkey on chain via `pqcKeyStatus`, never in calldata | EIP-7623 calldata floor makes a 2.6 KB pubkey cost ~100k gas |
| 2026-11-28 | Ship our own 4-output `pqcKeyStatus` ABI | `@qorechain/evm@0.14` ABI omits `possessionProven`; chain returns 4 values (probed) |
| 2026-11-28 | One signed-message format = qoresign `message-signing-v1` (`qorechain-msg-v1|<chain>|` ‖ ASCII data) | Same bytes from QoreX `signArbitrary` and the CLI; human-readable in wallet prompt (pending probe) |
| 2026-11-28 | Verify-once cache bound to `keccak256(pubkey)` instead of "rotation bumps epoch" | Rotation happens in the native PQC module; we can't hook it, but can detect it |
| 2026-11-28 | Off-chain relay for the order book (not on-chain posting) | On-chain posting would force makers to open windows and pay ~200k calldata gas; orders are self-authenticating |
| 2026-11-28 | Differentiate from Plinth on Dutch-auction decay, wallet-native signing, partial-fill caching, cheap cancel, attack console | Plinth is an in-category intents exchange; originality is 15% of the score |
| 2026-11-28 | Plan approved; name **Ebb** (LatticePay clash); local-only demo; repo renamed to ebb-pq-intents | Leo |
| 2026-11-28 | docs/SPEC.md is the single source of truth for struct, hash, message bytes, relay API | Lets W1/W2/W4 build in parallel without drift |
| 2026-11-29 | SPEC: relay /relay/* bodies, hashOrder view, cancel requires non-empty array, vectors at synthetic 0xebb0…0001 | W2 report |
| 2026-11-28 | Cancellation keyed per maker (`cancelled[maker][hash]`) | W1 found cross-maker cancel griefing in the SPEC-as-written draft; fixed before stage 2, kept in stage-1 draft as an honest finding |
| 2026-11-28 | Adopt IR-1 fixes: PQC-proven key required for every credited address; no credit to settlement; rotation claim corrected (bumpEpoch is the permanent cancel-all) | Internal review #1 (M-1, L-1..3) |
| 2026-11-28 | Canonical testnet deployment = post-IR-1 build (`deployments/9800.json`); pre-fix set kept under `previous` for the honest M-1 before/after | W5 |
| 2026-11-28 | Live dry run passed: CLI ML-DSA order → relay verify → solver1 fill on testnet (tx 0xdfca1706…a3e5, 323,338 gas, paid 1,585 qUSD = decayed price at inclusion block) | Orchestrator |
