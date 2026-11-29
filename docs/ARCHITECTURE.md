# Ebb architecture

The canonical formats (the order struct, hashing, message bytes and relay API) are in [SPEC.md](SPEC.md). This document covers how the parts fit together.

## 1. Components

```mermaid
flowchart TB
  subgraph Client["Maker side"]
    QX["QoreX wallet<br/>secp256k1 + ML-DSA-87"]
    WEB["apps/web<br/>Vite · React · wagmi · RainbowKit"]
    CLI["apps/cli (ebb)<br/>local signer, keys in ~/.config/ebb"]
  end
  subgraph Off["Off-chain services (anyone can run them)"]
    REL["apps/relay<br/>Fastify · SQLite · SSE · LCD proxy"]
    SOL["apps/solver<br/>quote · batch · window manager"]
  end
  subgraph Chain["QoreChain testnet (qorechain-diana, EVM 9800)"]
    S[("EbbSettlement")]
    P1(("pqcVerify<br/>0x…0a01"))
    P2(("pqcKeyStatus<br/>0x…0a02"))
    AMM["MiniAMM (demo)"]
    T["qUSD / qETH (demo)"]
    PQC["Native PQC module<br/>keys · EVM windows"]
  end
  SDK["packages/ebb-sdk<br/>(used by web, cli, relay, solver)"]

  WEB -- "signArbitrary" --> QX
  WEB -- "ECDSA txs: mint, approve, deposit" --> QX --> S
  WEB <-- "REST + SSE" --> REL
  CLI -- "POST /orders, /relay/*" --> REL
  REL -- "eth_call: pqcKeyStatus, hashOrder, state" --> S
  REL -- "relayed cancel / epoch / withdraw<br/>(window: [settlement])" --> S
  SOL <-- "orders, SSE" --> REL
  SOL -- "fill / fillBatch (window: settlement, AMM, qUSD, qETH)" --> S
  SOL -- "rebalance swaps" --> AMM
  S --> P1
  S --> P2
  P2 -. reads .-> PQC
  SOL -- "MsgOpenEVMWindow (hybrid)" --> PQC
  REL -- "MsgOpenEVMWindow (hybrid)" --> PQC
```

| Component | Responsibility | Trust |
|---|---|---|
| `EbbSettlement` | Internal balances, the fill algorithm, ML-DSA-authorised maker actions. No owner, admin, upgradability or ETH | Trustless: all authority comes from signatures |
| `PqcLib` | Strict, gas-capped `staticcall` wrappers for the two precompiles | Fails closed |
| `EbbMessages` | The only Solidity code that knows the signed-byte layout | Pinned to the SDK by vectors |
| `OrderLib` | Type hash, order hash, validity, decay, `buyOwed` | Pure |
| `@ebb/sdk` | The TS mirror of the formats; signers (`QorexPqcSigner`, `LocalPqcSigner`); `WindowManager`; ABIs generated from Foundry artifacts | Its browser entry never imports the full `@qorechain/sdk` |
| Relay | Verifies orders off chain against the live key before accepting them; derives a `funded` flag per order; indexes settlement events; streams over SSE; relays signed actions; proxies an LCD allow-list | Liveness only; can censor, can't forge |
| Solver | Prices orders against the AMM, fills profitable ones, batches, uses the cache, rebalances, renews its window | Untrusted; can't fill below the curve |
| Web | Trade, order book, vault, Attack console, how-it-works. Mock mode or relay mode | Shows the exact bytes before signing |

## 2. Data flows

### 2.1 Create an order, then fill it

```mermaid
sequenceDiagram
  autonumber
  actor M as Maker (QoreX)
  participant W as Web app
  participant R as Relay
  participant V as Solver
  participant S as EbbSettlement
  participant K as pqcKeyStatus 0x…0a02
  participant P as pqcVerify 0x…0a01

  Note over M,S: One-time: approve + deposit(token, amount, maker), as ECDSA txs through QoreX's per-tx window
  M->>W: fill in the order form (sell, start price, floor, decay, deadline, partial?)
  W->>W: orderHash = keccak256(abi.encode(TYPEHASH, …))<br/>DATA = "Ebb order v1\nchain:9800\nsettlement:…\norder:0x…"
  W->>M: qorex.native.signArbitrary("qorechain-diana", qor1, DATA)
  M-->>W: ML-DSA-87 signature over "qorechain-msg-v1|qorechain-diana|" ‖ DATA
  W->>R: POST /orders {order, signature}
  R->>S: eth_call makerEpoch, isCancelled, orderState
  R->>K: eth_call pqcKeyStatus(maker) (re-read fresh before accepting)
  R->>R: ML-DSA verify off chain, check SPEC §1 rules
  R-->>W: 201 {orderHash}
  R-->>V: SSE "order"
  loop every block (~1.45 s)
    V->>V: owed = buyOwed(t), profit = AMM quote − owed − gas
  end
  V->>S: estimateGas(fill) (free, no window)
  V->>S: fill(order, sig, sellFill) through the scoped window
  S->>S: _checkFillable: validity, deadline, epoch, cancelled, exclusivity, amounts
  S->>K: staticcall pqcKeyStatus(maker) (gas ≤ 100k)
  K-->>S: (registered, 1, pubkey[2592], possessionProven)
  alt approvedKeyHash != keccak256(pubkey)
    S->>P: staticcall pqcVerify(pubkey, sig, orderMessage) (gas ≤ 75k + 8/byte)
    P-->>S: true
    S->>S: approvedKeyHash = keccak256(pubkey), emit OrderApproved
  else cache hit (a later partial fill)
    S->>S: skip verify (sig may be empty)
  end
  opt recipient != maker
    S->>K: pqcKeyStatus(recipient) must be proven (IR-1 M-1, every fill)
  end
  S->>S: effects: filledSell += sellFill, debit maker, credit recipient, emit Filled
  S->>V: transferFrom(solver → settlement, owed): balance-delta checked
  S->>V: transfer(sellFill of sellToken → solver)
  S-->>R: Filled event → indexer → SSE "fill"
  V->>V: rebalance: swap the received sellToken on the MiniAMM
```

### 2.2 Cancel (and the epoch cancel-all)

```mermaid
sequenceDiagram
  autonumber
  actor M as Maker (QoreX)
  participant W as Web app
  participant R as Relay
  participant S as EbbSettlement
  participant K as 0x…0a02
  participant P as 0x…0a01

  M->>W: select orders → "Cancel"
  W->>W: DATA = "Ebb cancel v1\n…\nmaker:0x…\norders:keccak256(packed hashes)"
  W->>M: signArbitrary(DATA)
  M-->>W: ML-DSA-87 signature
  W->>R: POST /relay/cancel {maker, orderHashes, signature}
  R->>R: verify off chain against the fresh key; estimateGas
  R->>S: cancel(maker, hashes, sig) via the relay window [settlement]
  S->>K: pqcKeyStatus(maker)
  S->>P: pqcVerify(pubkey, sig, cancelMessage)
  S->>S: isCancelled[maker][h] = true; emit Cancelled (idempotent)
  Note over M,S: Cancel-all: bumpEpoch(maker, newEpoch, sig) with an EPOCH message.<br/>newEpoch > makerEpoch, so every older-epoch order fails with StaleEpoch.
```

The maker opens no window. Anyone, the maker included, may submit the same signed cancel directly.

### 2.3 Withdraw

```mermaid
sequenceDiagram
  autonumber
  actor M as Maker (QoreX)
  participant W as Web app
  participant R as Relay
  participant S as EbbSettlement
  participant T as Token

  W->>S: eth_call withdrawNonce(maker), balanceOf(maker, token)
  W->>W: DATA = "Ebb withdraw v1\n…\ntoken:…\namount:…\nto:…\nnonce:n\ndeadline:…"
  W->>M: signArbitrary(DATA)
  M-->>W: ML-DSA-87 signature
  W->>R: POST /relay/withdraw {maker, token, amount, to, nonce, deadline, signature}
  R->>R: off-chain verify + nonce, deadline, balance, to ≠ 0; estimateGas
  R->>S: withdraw(maker, token, amount, to, nonce, deadline, sig)
  S->>S: checks: to ∉ {0, this}, amount > 0, deadline, nonce == withdrawNonce, balance
  S->>S: PqcLib.authorize(maker, sig, withdrawMessage)
  S->>S: withdrawNonce = n + 1; debit; emit Withdrawn
  S->>T: transfer(to, amount)
```

### 2.4 Solver window renewal

```mermaid
sequenceDiagram
  autonumber
  participant Q as Send queue (WindowedSender)
  participant WM as WindowManager (@ebb/sdk/node)
  participant L as LCD /qorechain/pqc/v1/evm_window/{qor1}
  participant N as Native PQC module
  participant E as EVM RPC

  Q->>WM: before each send: ensure(blocks ≥ 200, txs ≥ 5, value ≥ 3 × gas·maxFee, targets ⊆ allowed)
  WM->>L: fetch the window
  alt the window is fine
    WM-->>Q: ok → estimateGas → send (gas = est × 1.2, maxFee = base × 1.25 + tip)
  else low, missing or wrong targets
    Q->>Q: pause new sends
    Q->>E: await receipts of in-flight txs (≤ 4)
    WM->>N: MsgOpenEVMWindow{blocks 3600, maxTxs 200, maxValue, allowedTargets} hybrid-signed (secp256k1 + ML-DSA-87)
    N-->>WM: replaces any old window, consumes one sequence (= EVM nonce)
    WM->>L: poll until the new window is visible
    Q->>E: resync the nonce (eth_getTransactionCount)
    Q->>Q: resume
  end
  Note over Q,E: On a send error:<br/>exhausted (27) / no window (26) → renew, retry once<br/>scope refusal ("does not list … as an allowed recipient") → config error, no renew loop<br/>"nonce too low" → resync, retry (≤ 2)
```

The relay uses the same `WindowedSender`, with `allowedTargets = [settlement]`, 100 txs, and thresholds of 100 blocks / 2 txs / 2×.

### 2.5 Unfunded orders ("Awaiting deposit")

The relay accepts a correctly signed order even if the maker hasn't deposited yet, because the maker may deposit right after posting. For each order it derives `funded = balanceOf(maker, sellToken) ≥ unfilled remainder`, comparing each order on its own rather than summing across the maker's orders. It re-evaluates the flag on every `Deposited`, `Withdrawn` and `Filled` log that touches that maker and token, and broadcasts each change as SSE `event: order` with `type: "funding"`. `GET /orders` returns `funded`. Solvers skip unfunded orders, so they never waste a tx on a fill that would revert `InsufficientBalance`. The web order book shows them with an **"Awaiting deposit"** chip. The contract enforces the balance at fill time regardless, so the flag is an optimisation, not a security check.

## 3. Storage

`EbbSettlement` has no owner and no upgradability. Its state:

| Variable | Type | Meaning |
|---|---|---|
| `balanceOf[owner][token]` | `uint256` | Internal balance. Credited by `deposit` (measured delta) and by fills (to `recipient` or the maker). Every credited owner must hold a proven PQC key at credit time, and the settlement itself can never be an owner. Debited by fills and `withdraw` |
| `orderState[orderHash]` | `{uint128 filledSell; bytes32 approvedKeyHash}` | Cumulative fill, plus the key hash the order was verified under (the verify-once cache) |
| `isCancelled[maker][orderHash]` | `bool` | Per-maker cancellation, so one maker can't touch another's order |
| `makerEpoch[maker]` | `uint32` | Orders must carry the current epoch. `bumpEpoch` only increases it |
| `withdrawNonce[maker]` | `uint256` | Sequential withdrawal nonce |
| `_PREFIX_WORD0/1`, `_PREFIX_LENGTH` | immutables | `"qorechain-msg-v1|" + cosmosChainId + "|"`, packed so building a message costs no SLOAD |
| (transient) reentrancy lock | EIP-1153 | One lock shared by every state-changing entrypoint |

## 4. Events

| Event | Emitted by | Indexed fields | Consumers |
|---|---|---|---|
| `Deposited(from, owner, token, amount)` | `deposit` | from, owner, token | Relay (SSE `deposit`), UI balances |
| `OrderApproved(orderHash, maker, keyHash)` | first verified fill of an order under a key (again after each rotation) | orderHash, maker | Relay (SSE `approved`); tells solvers they can send empty-sig fills |
| `Filled(orderHash, maker, filler, sellToken, buyToken, sellFill, buyAmount, recipient)` | `fill`, `fillBatch` | orderHash, maker, filler | Relay indexer (`filledSell`, status), UI fills feed |
| `Cancelled(maker, orderHash)` | `cancel` (one per hash; duplicates and other makers' hashes are no-ops on those orders) | maker, orderHash | Relay: cancels only if `maker == order.maker` |
| `EpochBumped(maker, epoch)` | `bumpEpoch` | maker | Relay: cancels the maker's open orders with `epoch < e` |
| `Withdrawn(maker, token, to, amount, nonce)` | `withdraw` | maker, token, to | Relay, UI |

Errors are all named, with no revert strings. The list is in [SPEC §4](SPEC.md), plus `InvalidCosmosChainId` from the constructor.

## 5. Off-chain state

- **Relay** (SQLite): orders with `status ∈ {open, filled, cancelled, expired}`, `filledSell` and a derived `funded` flag; fills keyed by `(txHash, logIndex)`; a `seen_logs` table; an indexer cursor. Each chunk of logs and its cursor are written in one transaction, so a crash can't double-count. QoreChain has instant finality, so no confirmation depth is needed.
- **Solver**: in memory only. Parked orders (`--bad-blocks`), the local nonce, the window snapshot.
- **Keys**: `~/.config/ebb/<name>.env` (mode 600) for CLI, relay and solver accounts. Makers using the web app keep keys in QoreX only. No secrets are in the repo; the gitleaks pre-commit hook and CI job enforce this.
