# Ebb — canonical specification (v1)

This file is the **single source of truth** shared by the contracts (W1), the SDK and CLI (W2), the relay and solver (W3) and the frontend (W4). Change it only through the orchestrator, and log every change in `docs/DECISIONS.md`.

Network: QoreChain testnet. Cosmos chain id `qorechain-diana`, EVM chain id `9800`. ML-DSA-87 (FIPS 204, pure, empty context): pk 2592 B, sig 4627 B.

## 1. Order

```solidity
struct Order {
    address maker;            // owner of the internal sell balance; its registered PQC key signs
    address sellToken;
    address buyToken;
    address recipient;        // credited INTERNALLY with buyToken; address(0) => maker
    uint128 sellAmount;       // > 0
    uint128 startBuyAmount;   // buy amount owed for the full sellAmount at/before startTime
    uint128 endBuyAmount;     // reserve: owed at/after endTime; 0 < endBuyAmount <= startBuyAmount
    uint40  startTime;
    uint40  endTime;          // startTime <= endTime
    uint40  deadline;         // endTime <= deadline; fills require block.timestamp <= deadline
    address exclusiveFiller;  // address(0) => anyone
    uint40  exclusivityEnd;   // if exclusiveFiller != 0 and block.timestamp < exclusivityEnd, only it may fill
    uint32  epoch;            // must equal makerEpoch[maker] at fill time
    bool    partiallyFillable;
    uint256 salt;             // random 256-bit; uniqueness
}
```

`ORDER_TYPEHASH = keccak256("EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount,uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline,address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)")`

`orderHash = keccak256(abi.encode(ORDER_TYPEHASH, maker, sellToken, buyToken, recipient, sellAmount, startBuyAmount, endBuyAmount, startTime, endTime, deadline, exclusiveFiller, exclusivityEnd, epoch, partiallyFillable, salt))`
(standard `abi.encode`: every field is padded to 32 bytes.)

Validity rules (checked at fill time): `maker != 0`, `sellToken != buyToken`, `sellAmount > 0`, `0 < endBuyAmount <= startBuyAmount`, `startTime <= endTime <= deadline`.

### Decay (the buy amount owed for the FULL sellAmount at time t)

```
t <= startTime              -> startBuyAmount
t >= endTime                -> endBuyAmount
else                        -> startBuyAmount - floor((startBuyAmount - endBuyAmount) * (t - startTime) / (endTime - startTime))
```

The `t >= endTime` branch is checked first, so `startTime == endTime` is safe. The result is rounded **up** in the maker's favour (only the subtracted part is floored).

A fill of `sellFill` owes `buyOwed = ceil(sellFill * decayed / sellAmount)` (rounded up, maker-favourable). If `!partiallyFillable`, then `sellFill` must equal `sellAmount` and the order must be unfilled.

## 2. Signed messages (one format for the QoreX wallet and the CLI)

These follow qoresign `message-signing-v1`. The ML-DSA-87 signature is over the bytes

```
SIGNED = UTF8("qorechain-msg-v1|" + COSMOS_CHAIN_ID + "|") || DATA
```

`COSMOS_CHAIN_ID` is a constructor immutable (`"qorechain-diana"` on testnet). `DATA` is ASCII. Lines are joined with `\n` (0x0a) and there is **no trailing newline**. Addresses are `0x` followed by 40 **lowercase** hex digits. Hashes are `0x` followed by 64 lowercase hex digits. Integers are base-10 with no leading zeros (`0` for zero). `CHAIN` = `block.chainid` in decimal. `SETTLEMENT` = `address(this)`.

```
ORDER:     "Ebb order v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\norder:<orderHash>"
CANCEL:    "Ebb cancel v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\nmaker:<maker>\norders:<keccak256(abi.encodePacked(bytes32[] orderHashes))>"
EPOCH:     "Ebb epoch v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\nmaker:<maker>\nepoch:<newEpoch>"
WITHDRAW:  "Ebb withdraw v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\nmaker:<maker>\ntoken:<token>\namount:<amount>\nto:<to>\nnonce:<nonce>\ndeadline:<deadline>"
```

The contract exposes view builders that return `SIGNED` (prefix included): `orderMessage(Order)`, `cancelMessage(maker, bytes32[])`, `epochMessage(maker, uint32)`, `withdrawMessage(maker, token, amount, to, nonce, deadline)`. Off-chain code must produce identical bytes; the cross-language vectors in `contracts/test/fixtures/sdk-vectors.json` enforce this.

> ⚠️ The wallet encoding is **pending the QoreX `signArbitrary` probe**. All message construction lives in ONE Solidity library (`src/lib/EbbMessages.sol`) and ONE TS module (`packages/ebb-sdk/src/messages.ts`), so a format change touches only those two files and the vectors.

## 3. Precompiles (testnet only; inactive addresses return empty `0x`)

| | Address | ABI | Notes |
|---|---|---|---|
| pqcVerify | `0x0000000000000000000000000000000000000a01` | `pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)`, selector `0xf52bde0a` | Junk input returns `false`; a wrong selector reverts |
| pqcKeyStatus | `0x0000000000000000000000000000000000000a02` | `pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)`, selector `0x850dfe51` | **4 outputs** (the SDK ABI wrongly lists 3) |

Contract rules: use `staticcall`. Revert `PqcUnavailable()` if the call fails or the returndata is too short to decode (`pqcKeyStatus` needs ≥ 160 bytes, `pqcVerify` exactly 32). Require `registered && algorithmId == 1 && possessionProven && pubkey.length == 2592`, else revert `PqcKeyNotProven(maker)`. Require `sig.length == 4627` before calling verify. A `false` result reverts `BadPqcSignature()`.

## 4. Contract: `EbbSettlement`

No owner, no admin, no upgradability, no ETH handling. Reentrancy guard uses transient storage.

Storage: `balanceOf[owner][token]`, `orderState[orderHash] = {uint128 filledSell; bytes32 approvedKeyHash}`, `cancelled[maker][orderHash]` (**per maker** — a maker can only cancel under its own address; fill checks `cancelled[order.maker][hash]`), `makerEpoch[maker]` (uint32), `withdrawNonce[maker]` (uint256).

| Function | Auth | Behaviour |
|---|---|---|
| `deposit(address token, uint256 amount, address onBehalfOf)` | none | `onBehalfOf` must hold a proven PQC key (`PqcKeyNotProven`) and != settlement (`ZeroAddress`). `transferFrom(msg.sender)`. Credits the measured balance delta to `onBehalfOf` |
| `fill(Order order, bytes sig, uint128 sellFill)` | ML-DSA order sig | See below; `msg.sender` is the filler |
| `fillBatch(FillParams[] fills)` | per order | `struct FillParams { Order order; bytes sig; uint128 sellFill; }`. Atomic: all fills or none |
| `cancel(address maker, bytes32[] orderHashes, bytes sig)` | ML-DSA CANCEL | `orderHashes.length > 0` (else `ZeroAmount`). Sets `cancelled[maker][h]` for each (idempotent; only affects orders whose `order.maker == maker`). Anyone may relay |
| `bumpEpoch(address maker, uint32 newEpoch, bytes sig)` | ML-DSA EPOCH | Requires `newEpoch > makerEpoch[maker]` |
| `hashOrder(Order) view returns (bytes32)` | — | Canonical hash (§1) |
| `withdraw(address maker, address token, uint256 amount, address to, uint256 nonce, uint256 deadline, bytes sig)` | ML-DSA WITHDRAW | `nonce == withdrawNonce[maker]`, `block.timestamp <= deadline`, `to != 0`. Bump the nonce, debit, emit, transfer |

**Fill algorithm** (checks, effects, interactions):
1. Validate the order (§1 rules), `block.timestamp <= deadline`, `order.epoch == makerEpoch[maker]`, not cancelled, exclusivity, `sellFill > 0`, `filledSell + sellFill <= sellAmount`, and the partial-fill rule.
2. Read `(pubkey)` via `pqcKeyStatus(maker)` with the strict checks, and compute `keyHash = keccak256(pubkey)`.
3. If `orderState.approvedKeyHash != keyHash`: verify `sig` over `orderMessage(order)`, set `approvedKeyHash = keyHash` and emit `OrderApproved`. Otherwise (the cache hit) `sig` may be empty and is ignored. **Key rotation changes `keyHash`, so cached approvals stop working while a different key is registered** (rotating back revives them — see §8 IR-1 L-2; `bumpEpoch` is the durable cancel-all).
4. Compute `buyOwed` (§1). Check `balanceOf[maker][sellToken] >= sellFill`.
5. Effects: `filledSell += sellFill`, `balanceOf[maker][sellToken] -= sellFill`, `balanceOf[recipientOrMaker][buyToken] += buyOwed`, emit `Filled`.
6. Interactions: pull `buyOwed` of `buyToken` from `msg.sender` and require that the contract's balance delta is at least `buyOwed`, else revert `TransferShortfall()`. Then transfer `sellFill` of `sellToken` to `msg.sender`. Use a safe-transfer helper that tolerates tokens returning no bool and reverts on a `false` return.

Events:
```solidity
event Deposited(address indexed from, address indexed owner, address indexed token, uint256 amount);
event OrderApproved(bytes32 indexed orderHash, address indexed maker, bytes32 keyHash);
event Filled(bytes32 indexed orderHash, address indexed maker, address indexed filler, address sellToken, address buyToken, uint256 sellFill, uint256 buyAmount, address recipient);
event Cancelled(address indexed maker, bytes32 indexed orderHash);
event EpochBumped(address indexed maker, uint32 epoch);
event Withdrawn(address indexed maker, address indexed token, address indexed to, uint256 amount, uint256 nonce);
```

Errors (named, no strings): `PqcUnavailable`, `PqcKeyNotProven(address)`, `BadSignatureLength`, `BadPqcSignature`, `InvalidOrder`, `OrderExpired`, `OrderCancelled`, `StaleEpoch`, `NotExclusiveFiller`, `Overfill`, `PartialFillNotAllowed`, `ZeroAmount`, `InsufficientBalance`, `BadNonce`, `WithdrawExpired`, `EpochNotIncreasing`, `ZeroAddress`, `TransferFailed`, `TransferShortfall`, `Reentrancy`.

Demo-only contracts: `EbbTestToken` (an ERC-20 with `mint(to, amount)` capped per call, for qUSD (6 decimals) and qETH (18 decimals)) and `MiniAMM` (constant-product x·y=k, 0.3% fee, `getAmountOut`, `swap`, `addLiquidity`). These are a reference price for the solver only. Settlement never calls them.

## 5. Relay HTTP API (`apps/relay`, default `http://localhost:8787`)

| Method / path | Body / response |
|---|---|
| `POST /orders` | `{ order: OrderJSON, signature: "0x…" }` → `201 {orderHash}`. The relay recomputes `orderHash`, fetches the maker's key with `pqcKeyStatus`, verifies ML-DSA off chain and checks the validity rules; otherwise `400 {error}` |
| `GET /orders?status=open\|filled\|cancelled\|expired&maker=0x…` | `[{ orderHash, order, signature, status, filledSell, createdAt }]` |
| `GET /orders/:hash` | single order |
| `POST /relay/cancel` | `{ maker, orderHashes: ["0x…"], signature }` (orderHashes non-empty) → `{txHash}` |
| `POST /relay/epoch` | `{ maker, newEpoch: number, signature }` → `{txHash}` |
| `POST /relay/withdraw` | `{ maker, token, amount: "dec", to, nonce: "dec", deadline: "dec", signature }` → `{txHash}` |
| (all `/relay/*`) | The relay verifies off chain first, then submits on chain from its own scoped window (anyone may relay) |
| `GET /events` (SSE) | `event: order\|fill\|cancel\|epoch\|withdraw\|solver\|window`, with `data:` JSON |
| `GET /config` | `{ chainId, cosmosChainId, settlement, tokens:{qUSD,qETH}, amm, rpc }` |
| `GET /lcd/*` | Proxy to `https://api-testnet.qore.host/*` (the upstream sends no CORS headers) |

`OrderJSON`: the same field names as the struct. uint128/uint256 values are **decimal strings**, uint40/uint32 values are numbers, and addresses are lowercase `0x` strings.

## 6. Conventions
- Solidity 0.8.28, `evm_version = prague`, MIT SPDX headers, NatSpec on every external item.
- TypeScript: Node ≥ 20, pnpm workspace, ESM, `viem` for EVM, `@qorechain/pqc` or `@noble/post-quantum` for ML-DSA in the browser (never the full `@qorechain/sdk` in the web bundle).
- Never commit secrets. Keys live in `~/.config/ebb/*.env` (chmod 600). Testnet only.

## 7. Cross-language vectors
`contracts/test/fixtures/sdk-vectors.json` is generated by `pnpm --filter @ebb/sdk gen-vectors`. It uses the synthetic settlement address `0xebb0000000000000000000000000000000000001` and chain id 9800, so Solidity tests must deploy or etch `EbbSettlement` at that address with `block.chainid = 9800`. Each order carries `orderEncoded` (abi-encoded struct) for `abi.decode`. The signatures come from a PUBLIC test key: test-only.

## 8. Implementation notes (from W1, 2026-11-28)
- `orderState(hash)` returns `(uint128 filledSell, bytes32 approvedKeyHash)`; cancellation is read with `isCancelled(maker, hash)`.
- Precompile calls are gas-capped: `pqcKeyStatus` 100,000; `pqcVerify` 75,000 + 8 × calldata length (≈136k). Out-of-gas inside a precompile → `PqcUnavailable`.
- Cosmos chain id stored as immutables (1–32 printable ASCII, no `|`), else constructor reverts `InvalidCosmosChainId`.
- `withdraw(..., to = address(this))` reverts `ZeroAddress`; empty `fillBatch` reverts `ZeroAmount`; views `decayedBuyAmount`/`quoteFill` revert `InvalidOrder` on invalid orders.
- SDK ABIs are generated from Foundry artifacts: `forge build && pnpm --filter @ebb/sdk gen-abi`.
- **IR-1 M-1 / L-1 / L-3 (2026-11-28):** every internally-credited address must hold a proven PQC key at credit time: `deposit` checks `onBehalfOf`; `fill` checks `recipient` when it differs from `maker`. Crediting `address(this)` reverts. Consequently `deposit` fails closed when precompiles are inactive.
- **IR-1 L-2:** key rotation invalidates cached approvals/orders only while the old key is not registered; rotating back revives them. Permanent cancel-all = `bumpEpoch`.
