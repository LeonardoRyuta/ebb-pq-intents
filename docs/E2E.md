# Ebb on testnet: deploy, end-to-end flow and the Q-Day drill

Network: QoreChain testnet `qorechain-diana`, EVM chain id 9800. Everything here lives in the `scripts/`
workspace package (`ebb-scripts`). Each script reads `deployments/9800.json`, so after a redeploy every
step re-runs unchanged.

Canonical deployment (IR-1 contracts, merge commit `4997f8c`, 2026-11-28):

| Contract | Address |
|---|---|
| EbbSettlement | `0x0c2de79f882bab11b9cf83f7a31f027a29e65955` |
| EbbSettlement #2 (replay target) | `0xf0e8e9d4f52252aff9445b02cdbfacdb44003c0d` |
| qUSD (6 dec) | `0x9a058b88bffd24ff81be116e41c741933640068d` |
| qETH (18 dec) | `0xb7fc39a786ca361a67888db30f81c043be4f03df` |
| MiniAMM (3,200,000 qUSD / 1,000 qETH) | `0xfece1d7bfa820d20216250a5fa8ffb400f70f2bb` |

Every tx hash, with its dashboard explorer link (`https://dashboard.qorechain.io/explorer/tx/<hash>`), is in
`deployments/9800.json` (`txs`), `deployments/e2e-*.json` and `deployments/attack-*.json`. The pre-IR-1
deployment is kept under `previous` in `9800.json`.

## Reproduce

```bash
pnpm install
pnpm --filter ebb-scripts accounts   # idempotent: deployer, generate, fund, register, verify (--check: read-only)
pnpm --filter ebb-scripts deploy     # forge script + settlement #2 + demo inventory; writes deployments/9800.json
pnpm --filter ebb-scripts e2e        # the honest flow → deployments/e2e-<ts>.json, e2e-latest.json
pnpm --filter ebb-scripts attack     # the Q-Day drill → deployments/attack-<ts>.json, attack-latest.json
pnpm --filter ebb-scripts status     # balances and windows of every actor
```

Do not run `pnpm setup`: that is pnpm's own built-in command (it edits your PATH). The account step is
`accounts`.

Requirements: Foundry in `~/.foundry/bin` with solc 0.8.28 available (forge fetches it into `svm`), and
`git submodule update --init` for `contracts/lib/forge-std`.

### Accounts (`accounts`)
- **deployer.** If `~/.config/ebb/deployer.env` exists, the script uses it, whatever its address. If it
  does not, the script generates one with `generateAccount` (mode 600), prints its `0x` and `qor1`
  addresses, and exits. Claim testnet QOR for the **qor1** address at https://dashboard.qorechain.io/faucet
  (the faucet takes qor1 addresses only), then re-run `accounts`. The deployer needs about 70 QOR: 30 for
  the actors plus a 40 QOR reserve for deploys. The script stops with the same instructions while the
  balance is short. Its ML-DSA key is registered first, because registration is the one classically
  signed message and needs the account to exist on chain.
- **`--check`.** This is a read-only dry run: it creates no files and sends no transactions. It reports
  each account's balance, its REST registration status (and whether the registered key matches the local
  file) and `pqcKeyStatus`. It then prints `all accounts present/registered`, or lists what a real run
  would do.
- **Actors.** `maker1`, `maker2`, `victim`, `relay`, `solver1`, `solver2` and `attacker` come from
  `generateAccount`.
  - Their files are mode 600 (POSIX).
  - `attacker` is the attacker's *own* account. It needs a registered ML-DSA key to show that a valid
    signature from the wrong registered key is worthless.
- **Funding.** One hybrid-signed native tx from the deployer carries one `MsgSend` per actor: 4 QOR each to
  the makers, victim and relay, 6 QOR to each solver and 2 QOR to the attacker. Re-runs only top up accounts
  below half their target, and the script refuses to leave the deployer under 40 QOR.
- **Registration.** `ensureRegistered` reads the status first and never re-registers blindly. After it, the
  script reads `pqcKeyStatus` over `eth_call` and requires `registered && alg == 1 && possessionProven`.
- Public data only goes to `deployments/accounts.json`.

### Deploy (`deploy`)
1. `forge build`. Size a window from `eth_estimateGas`: 23 txs, a worst-case charge of 1.61 QOR, opened with
   `max_value` 1.94 QOR.
2. Open an **unscoped** deployer window. `allowedTargets` forbids contract creation.
3. **`forge script script/Deploy.s.sol --broadcast --slow --with-gas-price 115gwei --priority-gas-price 1gwei`
   worked first time.** That is 12 txs: 4 creates, 5 seed mints, 2 approvals and `addLiquidity`. The script
   passes the key to forge as an argument (never echoed), scrubs it from the captured output, and deletes
   forge's "sensitive values" cache (`contracts/cache/Deploy.s.sol/9800/`). The broadcast log in
   `contracts/broadcast/` holds only public tx data and is not committed. A `--fallback viem` path exists,
   but it was not needed.
4. Deploy EbbSettlement #2 via viem (an explicit gas limit and fee cap), plus 10 demo-inventory mints.
5. Close the window and write `deployments/9800.json`. It is read by the SDK's `loadDeployments(9800)`,
   which `status` checks.

## Window strategy per actor

| Actor | Window | Why |
|---|---|---|
| deployer | **unscoped**, about 27 txs, about 1.9 QOR, closed right after | Contract creation is refused by any scoped window |
| maker1 | `[settlement, qETH]` | `approve` goes to the token, so the token must be listed; `deposit` goes to the settlement. Signing orders needs no window |
| solver1 / solver2 | `[settlement, qUSD, qETH, amm]` | fills (settlement), approvals (tokens), and the closing swap on the MiniAMM |
| relay | `[settlement]` | Relays ML-DSA-signed cancel, withdraw and epoch bumps. Anyone may relay |
| victim | **unscoped** (attack setup) | The realistic worst case: a window is live when the ECDSA key leaks, and the attacker rides it |

All EVM txs use `maxFeePerGas` 115 gwei, a 1 gwei tip and an explicit gas limit. A window charges
`gasLimit × maxFeePerGas` against `max_value` (R8), so loose limits waste budget.

Quirk: the feemarket's `min_gas_multiplier = 0.5` bills a tx for at least **50% of its gas limit**. Refused
txs therefore show `gasUsed` equal to exactly half the limit (200,000 for a 400k limit), not their real
execution cost. Tight limits matter even for reverts.

## Measured gas (real receipts, IR-1 deployment)

| Tx | gasUsed |
|---|---|
| fill, cold (`pqcKeyStatus` + `pqcVerify` + first approval; first-touch balances) | **357,478** |
| fill, cold, warm balance slots (2nd partial-order fill with sig / earlier run) | 322,890 / 323,057 |
| fill, **cache hit** (`sig = 0x`, partial order) | **103,656** |
| withdraw (ML-DSA, relayed) | **272,361** (255,575 with warm slots) |
| cancel (1 order, ML-DSA, relayed) | **241,074** |
| bumpEpoch (ML-DSA, relayed) | 233,482 |
| honest fill in the attack drill | 323,917 |
| deposit / approve | 84,403 / 46,463 |
| EbbSettlement creation | 2,420,343 (pre-IR-1: 2,396,351) |

The cache hit saves about 220k gas (about 68%), because it skips the 4.6 KB of calldata under the
EIP-7623 floor plus the ~91k verify.

## The end-to-end flow (`e2e`)

All steps below completed on the IR-1 deployment (see `deployments/e2e-latest.json`):
1. maker1 approves qETH and deposits 5 qETH.
2. maker1 signs 4 orders with ML-DSA-87.
3. Order A (1 qETH, 3,400 → 3,000 qUSD over 90 s): solver1 polls block time against the MiniAMM quote and
   fills once `decayed ≤ quote × 0.998`, after about 50 s. It then swaps the qETH on the AMM.
4. Partial order B (2 qETH): two fills of 1 qETH. The second is a cache hit with an empty signature.
5. maker1 signs a cancel of C and the relay submits it. solver1's fill of C is mined and reverts with
   `OrderCancelled()`.
6. maker1 signs a withdraw of half its qUSD and the relay submits it. It succeeds.
7. maker1 signs an epoch bump and the relay submits it. solver1's fill of D (old epoch) reverts with
   `StaleEpoch()`.
8. Balances before and after are recorded.

## The Q-Day drill (`attack`)

**Setup.** This happens before the theft. The victim opens an unscoped window, deposits 3 qETH and
2,000 qUSD, and signs 4 orders: one that solver1 fills, one open order, one exclusive to solver1, and one
whose recipient is a fresh unregistered address.

**Theft.** The attacker gets **only the victim's secp256k1 key**, plus solver2's.

**Assertions.** After all the attacks, the script checks that the victim's internal balances on both
deployments, its withdraw nonce, its epoch and its cancel flags are unchanged, and that no tokens left the
settlement. Then the honest fill succeeds.

`scripts/src/attack-lib.ts` exports `runScenario(id, ctx)` for a live `/attack/:id` endpoint.

| # | Scenario | Result (IR-1) | Error |
|---|---|---|---|
| 0 | Open a window with the stolen ECDSA key (classical; hybrid with a self-derived ML-DSA key) | REFUSED (CheckTx, no hash, 0 uqor charged) | code 20 `hybrid PQC signature required`; code 21 `hybrid PQC signature verification failed` |
| 1a | withdraw with a 65-byte ECDSA sig | REFUSED tx | `BadSignatureLength()` |
| 1b | withdraw with 4627 garbage bytes | REFUSED tx | `BadPqcSignature()` |
| 1c | withdraw signed by the attacker's own registered ML-DSA key | REFUSED tx | `BadPqcSignature()` |
| 2 | forge an order, maker = victim, attacker's ML-DSA key | REFUSED tx | `BadPqcSignature()` |
| 3 | replay a filled order | REFUSED tx | `Overfill()` |
| 4 | lower `endBuyAmount` on a signed order | REFUSED tx | `BadPqcSignature()` |
| 5 | change the recipient to the attacker | REFUSED tx | `BadPqcSignature()` |
| 6 | cancel the victim's orders | REFUSED tx | `BadPqcSignature()` |
| 7 | bump the victim's epoch | REFUSED tx | `BadPqcSignature()` |
| 8 | replay a victim order on settlement #2 | REFUSED tx | `BadPqcSignature()` |
| 9a | stolen solver key fills a repriced (cheaper) copy | REFUSED tx | `BadPqcSignature()` |
| 9b | stolen solver key fills inside solver1's exclusivity | REFUSED tx | `NotExclusiveFiller()` |
| 10 | `qETH.transferFrom(settlement, …)` | REFUSED tx | `InsufficientAllowance()` |
| 11a | `deposit(…, freshUnregistered)` | REFUSED tx (**SUCCEEDED** on the pre-IR-1 deployment) | `PqcKeyNotProven(<fresh>)` |
| 11b | fill an order with an unregistered recipient | REFUSED tx (**SUCCEEDED** as an eth_call pre-IR-1, so it was not broadcast) | `PqcKeyNotProven(<recipient>)` |

Result: **16/16 refused, 0 tokens moved** (`deployments/attack-latest.json`). Before the fix it was 14/16
(`deployments/attack-2026-11-28T23-27-57Z.json`). The drill records a scenario that would succeed honestly.
It broadcasts it only when that is harmless (11a); otherwise it keeps it as an eth_call, so the victim's
funds never move.

## Cost summary (2026-11-28, all runs: two deploys, three e2e runs, two attack runs)

| Account | Start | Now | Notes |
|---|---|---|---|
| deployer | 99.216 | 67.395 | 30 QOR moved to the actors. Fees: two deploys at ~0.88 each, plus the funding tx |
| maker1 / maker2 | 4 / 4 | 3.668 / 3.900 | 0.1 registration each, plus windows and deposits |
| victim | 4 | 3.067 | ~0.42 per attack run |
| relay | 4 | 3.377 | |
| solver1 / solver2 | 6 / 6 | 5.043 / 5.590 | |
| attacker | 2 | 1.900 | registration only |

The total in fees is **≈ 5.3 QOR**, against a budget of about 45. A full redeploy, e2e and attack cycle
costs about 2 QOR in fees.
