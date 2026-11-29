# relay

The Ebb relay is an off-chain order book for ML-DSA-87-signed Dutch-auction orders. It also runs a settlement
indexer, serves a server-sent-events feed for the UI and solvers, relays signed maker actions, and proxies
the QoreChain LCD. It implements [`docs/SPEC.md` §5](../../docs/SPEC.md).

The relay **cannot forge or alter anything**. Orders authenticate themselves: the contract re-verifies every
ML-DSA signature against the key `pqcKeyStatus` reports at fill time. The worst a malicious relay can do is
censor or delay, and makers can post to another relay or fill via the CLI.

## Run

```sh
pnpm install
pnpm --filter relay start            # tsx, no build needed
# or: pnpm -r build && pnpm --filter relay start:dist
```

Needs Node ≥ 22.13 (it uses the built-in `node:sqlite`, so there is no native build step).

| Env var | Default | Meaning |
|---|---|---|
| `EBB_RELAY_PORT` | `8787` | HTTP port |
| `EBB_RELAY_HOST` | `127.0.0.1` | bind address |
| `EBB_RPC` | `https://evm-testnet.qore.host` | EVM JSON-RPC (reads, and txs for `/relay/*`) |
| `EBB_REST` | `https://api-testnet.qore.host` | Cosmos LCD (window status, `/lcd/*` upstream) |
| `EBB_SOLVER_TOKEN` | unset | shared secret (≥ 16 chars) for `POST /solver/log`. If unset, that endpoint is disabled |
| `EBB_RELAY_ACCOUNT` | `relay` | the submitter account, `~/.config/ebb/<name>.env` (`ebb account new relay`). If it is missing, `/relay/*` answers 503 |
| `EBB_SETTLEMENT`, `EBB_AMM`, `EBB_TOKEN_QUSD`, `EBB_TOKEN_QETH` | from `deployments/9800.json` | contract addresses |
| `EBB_DEPLOYMENTS` | found by walking up from cwd | path to the deployments JSON |
| `EBB_RELAY_DB` | `apps/relay/data/relay.sqlite` | SQLite file (`:memory:` for throwaway runs) |
| `EBB_START_BLOCK` | the head at first start | the first block to index when there is no stored cursor |
| `EBB_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | allowed browser origins (the Vite dev server) |
| `EBB_RELAY_WINDOW_BLOCKS` / `EBB_RELAY_WINDOW_TXS` / `EBB_MAX_FEE_GWEI` | `3600` / `100` / `150` | how the relay's own EVM window is sized |
| `EBB_LOG_LEVEL` | `info` | pino level |

Without a settlement address the relay still starts. It then serves `/config`, `/health`, `/events` and
`/lcd/*`, and answers `POST /orders` with 503 `NotConfigured`.

## API

Every error body is `{ error, code }`.

| Endpoint | Notes |
|---|---|
| `POST /orders` | `{order, signature}` → `201 {orderHash}`. The pipeline is: strict parse (`orderFromJSON`, no unknown fields) → SPEC §1 rules → `hashOrder` → duplicate (409) → deadline ≥ now + 3 s (`OrderExpired`) → `order.epoch == makerEpoch` (`StaleEpoch`/`FutureEpoch`) → not `isCancelled(maker, hash)` and not filled on chain → the key from `pqcKeyStatus` (a 30 s cache, then **always re-read fresh before accepting**, so a rotation inside the TTL is caught) → ML-DSA verify. A key that is not proven gives 400 `PqcKeyNotProven`. An empty or short precompile return gives **503 `PqcUnavailable`** (fail closed). Other chain-read failures give 503 `ChainUnavailable` |
| `GET /orders?status=&maker=&limit=` | `[{orderHash, order, signature, status, filledSell, createdAt, updatedAt, funded}]`, newest first. `createdAt` is unix seconds. `funded` (boolean) is derived: it says whether the maker's internal `balanceOf(maker, sellToken)` covers this order's unfilled remainder. An unfunded order is still accepted, because the maker may deposit right after posting, but solvers skip it. The indexer re-evaluates the flag on every `Deposited`, `Withdrawn` and `Filled` log touching that maker and token, and broadcasts each change as `event: order` with `type: "funding"`. Each order is compared on its own against the balance, not summed across the maker's orders |
| `GET /orders/:hash` | one order plus its `fills` |
| `GET /fills?orderHash=&limit=` | the fills the indexer has seen (extra, for the UI's feed) |
| `POST /relay/cancel` · `/relay/epoch` · `/relay/withdraw` | SPEC §5 bodies → `{txHash}`. The relay verifies off chain first: the signature against the fresh on-chain key, plus the epoch increase, the nonce, the deadline, `to ≠ 0` and the internal balance. It then estimates gas (a would-revert gives 400 `WouldRevert` with the decoded error name) and only then submits from its own window |
| `GET /events` | SSE. Events: `order` (`type: new\|status`), `fill`, `cancel`, `epoch`, `withdraw`, `deposit`, `approved`, `solver`, `window`. Each frame has an `id`; reconnecting with `Last-Event-ID` replays the last 500. A **fresh** client first gets the solver backlog, in id order and before any live event: the last 200 `solver`/`window` events plus the latest `window` status of every solver (and of the relay). The solver panels are therefore populated even if the window opened before the browser connected. A `: ping` is sent every 15 s |
| `POST /solver/log` | `Authorization: Bearer $EBB_SOLVER_TOKEN`, body `{ts, solver, kind: quote\|fill\|skip\|idle\|window\|error, orderHash?, details?}` → 202. It is rebroadcast as `solver` (or `window`) |
| `GET /config` | `{chainId, cosmosChainId, settlement, tokens:{qUSD,qETH}, amm, rpc}` (`null` until deployed) |
| `GET /health` | uptime, order counts, the indexer cursor and head, the SSE client count |
| `GET /lcd/*` | a GET-only proxy to `EBB_REST` for `/qorechain/pqc/v1/*`, `/cosmos/bank/v1beta1/balances/*` and `/cosmos/auth/v1beta1/accounts/*`. Everything else gets 403. Paths with `..`, `//` or `%` are refused, the query is rebuilt from safe keys, and a browser-like User-Agent is sent (Cloudflare quirk) |

Hardening: request bodies are capped at 64 KB. Each client IP gets an in-memory rate limit (POST /orders
30/min, `/relay/*` 10/min, `/lcd` 120/min, reads 600/min). CORS is limited to the configured origins. Logs
are structured (pino) and the `authorization` header is redacted. Secrets are never logged, and account
objects redact themselves.

## Status tracking

The `Indexer` polls `eth_getLogs` over `[cursor+1, head]` in chunks of 2,000 blocks (the RPC allows at most
10,000 per query). It applies each chunk and the new cursor in **one SQLite transaction**. Each log is applied
at most once (`fills` is keyed by `(txHash, logIndex)`, the other events by `seen_logs`), so a crash can never
double-count a fill. QoreChain has instant finality, so no confirmation depth is needed.

- `Filled` adds to `filledSell`. When `filledSell` reaches `sellAmount` the status becomes `filled`.
- `Cancelled(maker, hash)` cancels an order **only if `maker` is the order's maker**. Cancellation is keyed
  per maker on chain, so anyone can "cancel" any hash under their own address without touching someone
  else's order.
- `EpochBumped(maker, e)` cancels the maker's open orders that have `epoch < e`.
- `OrderApproved`, `Deposited` and `Withdrawn` are broadcast.
- Open orders with `deadline < now` become `expired` on every tick.

## The relay's EVM window

`/relay/*` txs are sent from the relay's own account through `WindowedSender` (shared with the solver; see
[`apps/solver/README.md`](../solver/README.md#window-strategy) for the full protocol). The window is
**scoped to `allowed_targets = [settlement]`**. A leaked relay key can therefore only send txs to the
settlement contract, which accepts nothing from the relay without a maker's ML-DSA signature. Its spend is
capped by the window's `max_txs` (100) and `max_value` (100 × `budgetFor(1.5M gas, 150 gwei)` = 22.5 QOR).
Every relayed tx is estimated first, so a tx that would revert never burns window budget. Gas limits are
`estimate × 1.2`, and `maxFeePerGas = baseFee × 1.25 + tip`.

## Tests

`pnpm --filter relay test` covers:
- the validation matrix: a bad signature, a wrong signature length, a tampered order, stale and future
  epochs, an expired order, a duplicate, the wrong key, an unproven or unregistered key, short returndata
  (→ `PqcUnavailable`), a rotation inside the cache TTL, on-chain cancelled or filled orders, strict parsing
  and the 64 KB limit;
- an SSE broadcast over a real socket, and replay;
- the solver-log auth;
- the indexer: chunking, the cursor, idempotent replay, per-maker cancel, epoch and expiry;
- the `/relay/*` off-chain checks;
- the LCD allowlist, CORS and the rate limit.

The PQC precompiles do not exist off testnet, so the chain is a `RelayChain` fake (`test/helpers.ts`), and
signatures are real ML-DSA-87 from the SDK's public test key.
