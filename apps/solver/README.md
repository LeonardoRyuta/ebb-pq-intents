# solver

The Ebb solver is a long-running bot. It watches the relay's order book and fills Dutch-auction orders the
moment they become profitable against the MiniAMM. It pays gas from its own **contract-scoped EVM window**,
so makers never need one to trade.

## Run

```sh
pnpm install
ebb account new solver1          # writes ~/.config/ebb/solver1.env (mode 600); fund it, register its PQC key
pnpm --filter solver start --account solver1
pnpm --filter solver start --account solver2 --min-profit-bps 60   # a second, less eager competitor
pnpm --filter solver start --account solver1 --dry-run              # quote and log only, never sends
```

`--help` lists every flag. The main ones are:

- `--min-profit-bps` (defaults: solver1 20, solver2 60, others 30)
- `--inclusion-delay 3`
- `--interval-ms 1500`
- `--qor-price 1` (QOR in qUSD, used to price gas)
- `--max-batch 10`
- `--bad-blocks 20`
- `--window-blocks 3600`, `--window-txs 200` and `--max-fee-gwei 150`
- `--no-rebalance`
- `--dry-run`

| Env var | Meaning |
|---|---|
| `EBB_RELAY` | relay URL (default `http://localhost:8787`) |
| `EBB_RPC` / `EBB_REST` | EVM RPC and Cosmos LCD (testnet defaults) |
| `EBB_SOLVER_TOKEN` | the same secret as the relay's. Lets the bot push its log lines to `POST /solver/log` for the UI panel |
| `EBB_SETTLEMENT`, `EBB_AMM`, `EBB_TOKEN_QUSD`, `EBB_TOKEN_QETH` | override `deployments/9800.json` |
| `EBB_CONFIG_DIR` | account directory (default `~/.config/ebb`; files `<account>.env`) |
| `EBB_LOG_LEVEL` | pino level |

The account needs QOR for gas, a registered ML-DSA-87 key with proof of possession (the window is opened
with a hybrid-signed native tx), and an inventory of qUSD/qETH. On startup the bot approves the settlement
contract (to pay the buy token) and the AMM (for rebalancing). Both approvals are max allowances and are sent
once, through the window.

## The loop

Each block (~1.45 s), and immediately when SSE pushes an `order`/`fill`/`cancel`/`epoch` event:

1. **Read.** It reads the head block, the open book (each row is re-parsed and its hash recomputed: the relay
   is not trusted), and the inventory: `min(balance, allowance to settlement)` per buy token.
2. **Check each order on chain.** It reads the authoritative `orderState` and `isCancelled(maker, hash)`,
   then applies these rules:
   - **Exclusivity:** skip if another filler is exclusive at the earliest possible inclusion time
     (`head.timestamp + 1`).
   - **Expiry.**
   - **Maker funding:** it reads the maker's internal `balanceOf(maker, sellToken)`; a fill above it would
     revert `InsufficientBalance`. A fill-or-kill order the balance doesn't cover is skipped with
     `skip / unfunded`; a partial fill is capped at the balance. The balance is shared across one maker's
     orders within a tick.
   - **Partial-fill policy:** take the whole remainder if affordable; for a `partiallyFillable` order take
     the max affordable, `floor(available × sellAmount / decayed)`; a fill-or-kill order is taken only in
     full.
3. **Price.** Two clocks are used:
   - `owedMax` = `buyOwed` at `head + 1 s`. The price only decays, so this is the most we can owe, and the
     inventory must cover it. The tx never fails for lack of funds.
   - `owedExpected` = `buyOwed` at `head + inclusionDelay` (≈ 2 blocks). Profit is judged on this.

   `profit = AMM.getAmountOut(sellToken, sellFill) − owedExpected − gas`. Gas is the modelled gas × (base fee
   + tip), converted QOR → qUSD at `--qor-price`, then qUSD → qETH through the AMM if the buy token is qETH.
   The bot fills only if `profit > minProfitBps × owed / 10⁴`.
4. **Allocate** the inventory, most profitable first, and re-plan partial fills against what is left.
5. **Batch.** All profitable fills of one tick go into `fillBatch`, at most 10 per tx, under a 20M modelled
   gas budget (the cap is 30M) and **≤ 110 KB of JSON-RPC body**. A fill carrying a 4627-byte signature is
   5,248 calldata bytes, and the public RPC refuses bodies over ~128 KB. A single fill uses `fill`.
   `fillBatch` is atomic, so if a batch's estimate reverts the bot estimates each fill alone, parks the
   culprits and resends the rest.
6. **Cache awareness.** If `orderState.approvedKeyHash == keccak256(current pubkey)`, the order was already
   approved for the maker's current key, and the fill goes out with an **empty signature**. That saves
   ~4.6 KB of calldata and the ~91k-gas `pqcVerify`. After a key rotation the hashes differ, and the
   signature is sent again.
7. **Rebalance** (default on). After a confirmed fill the bot swaps the received sell token back on the AMM
   (`minOut` = quote − 1%), which realises the profit and keeps the demo self-sustaining.

**Competition.** Run solver1 and solver2 with different thresholds: the less demanding one fills earlier on
the decay curve. The loser's tx reverts (`Overfill` at estimate, or a reverted receipt). This is logged as
`skip / lost-race`, and the order is parked for `--bad-blocks` blocks. Any other revert is logged as `error`
and parked the same way.

**Logs.** Each event is a pino line on stdout and is also pushed to the relay:
`{ts, solver, kind: quote|fill|skip|idle|window|error, orderHash?, details}`. Quotes are throttled per order.
Nothing secret is ever logged.

Two periodic lines keep the UI panels alive:
- **Window heartbeat** (`window`, `details.event = "heartbeat"`). It is sent at startup and every 30 s, and
  reports the window's live state, remaining blocks, txs and budget (uqor), the expiry height and the
  allowed targets, from the read-only `WindowManager.status()`.
- **Idle line** (`idle`). It is sent at most every 30 s while nothing is profitable, e.g.
  `watching 2 open orders · AMM 3,177.70`.

The relay replays the latest of both to browsers that connect later.

**Shutdown.** SIGINT/SIGTERM stops the loop and the SSE stream, waits for pending fills (their receipts and
rebalances) and drains the sender queue, then exits.

## Window strategy

QoreChain admits an EVM tx from a PQC-registered account only through a live **EVM authorisation window**
(`MsgOpenEVMWindow`, hybrid-signed with ML-DSA-87). The window bounds blocks, tx count and value, where value
is **`gasLimit × maxFeePerGas` of every admitted tx, charged at admission even if the tx reverts**. It can
also bound recipients via `allowed_targets`, which matches the top-level `tx.to`, takes at most 16 entries and
has no selector filter. Ebb uses this as a security boundary, not just a fee wallet:

- **Scope.** `allowed_targets = [settlement, MiniAMM, qUSD, qETH]`, the only contracts the bot ever calls: fills,
  swaps, and the token approvals (`tx.to` is the token). A stolen solver key with a live window can
  therefore reach nothing else, and the settlement only lets it fill at prices makers signed.
- **Budget.** The default window lasts 3,600 blocks (~87 min) and 200 txs. `max_value` = 200 ×
  `budgetFor(1.5M gas, 150 gwei)` = 45 QOR. The real spend is far lower, because each tx's actual gas is
  well under its limit.
- **Tight per-tx limits.** Every send uses an explicit `gas = estimateGas × 1.2` and
  `maxFeePerGas = baseFee × 1.25 + tip`, because the window charges the cap, not what is paid (the spike saw
  67,500 uqor charged against 39,156 paid). The estimate is free and needs no window, so a fill that would
  revert is caught before it costs a slot.
- **Proactive check before every send** (`WindowedSender`). The live window must have
  `≥ 200 blocks`, `≥ 5 txs`, `≥ 3 × budgetFor(gas, maxFee)` of value, and every target. If not, it renews.
- **Renewal protocol.** Re-opening *replaces* the window and consumes one EVM nonce. So the bot pauses the
  send queue, awaits the receipts of every tx in flight, opens the window and waits for it to appear (in the
  `WindowManager`), calls `resyncNonce`, then resumes. Opening costs ~25k uqor.
- **Failure classification on every send:**
  - **Window exhausted (code 27, "… exhausted … remaining: …") or no window (26):** renew, retry once.
  - **Scope refusal (also code 27, but "does not list 0x… as an allowed recipient" or "admits listed
    recipients only, not contract creation"):** a configuration bug. The bot does **not** renew in a loop;
    it logs an error and skips.
  - **`nonce too low`** (e.g. a tx signed before an open): resync, retry (twice at most).
  - **Revert:** the custom error is decoded, and the order is parked for N blocks.
  - **After any failure** the local nonce is resynced, because a refused tx consumes no nonce and no budget.
- **One serial queue per account** (with ≤ 4 txs awaiting receipts), so a nonce is never reused or skipped.
  The `WindowManager`'s mutex also stops an open and a nonce reservation from interleaving.

## Tests

`pnpm --filter solver test` covers:
- a profitability table (start, mid-decay, reserve, gas eating the edge, ceil rounding, threshold
  strictness);
- `planFill` (both clocks, fill-or-kill vs. partial max-affordable, expiry);
- exclusivity at the boundary;
- the batching decision (10 per tx, the body limit with signed vs. cached fills, the gas cap);
- the window state machine against a mocked WindowManager: **exhausted mid-batch → pause / await receipts /
  renew / resync / resume**; `nonce too low` → resync; **scope vs. exhausted**; proactive renewal; no
  infinite renew;
- full ticks against a fake market: `fill` vs `fillBatch`, the empty signature on a cache hit, inventory
  limits, a lost race, splitting a reverting batch, rebalancing, and per-maker cancellation.
