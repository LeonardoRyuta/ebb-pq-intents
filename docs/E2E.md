# Ebb on testnet: deploy, end-to-end flow and the Q-Day drill

Everything here ran on QoreChain testnet `qorechain-diana` (EVM chain id 9800) on 2026-11-28, driven by the `ebb-scripts` workspace package in `scripts/`. Each script reads `deployments/9800.json`, so after a redeploy every step re-runs unchanged.

The canonical deployment is the IR-1-fixed build from merge commit `4997f8c`:

| Contract | Address |
|---|---|
| EbbSettlement | `0x0c2de79f882bab11b9cf83f7a31f027a29e65955` |
| EbbSettlement #2 (replay target) | `0xf0e8e9d4f52252aff9445b02cdbfacdb44003c0d` |
| qUSD (6 dec) | `0x9a058b88bffd24ff81be116e41c741933640068d` |
| qETH (18 dec) | `0xb7fc39a786ca361a67888db30f81c043be4f03df` |
| MiniAMM (3,200,000 qUSD / 1,000 qETH) | `0xfece1d7bfa820d20216250a5fa8ffb400f70f2bb` |

Every tx hash, with its explorer link (`https://dashboard.qorechain.io/explorer/tx/<hash>`), is in `deployments/9800.json` (`txs`), `deployments/e2e-*.json` and `deployments/attack-*.json`. The pre-IR-1 deployment is kept under `previous` in `9800.json`.

## Reproduce

```bash
pnpm install
pnpm --filter ebb-scripts accounts   # idempotent: deployer, generate, fund, register, verify (--check: read-only)
pnpm --filter ebb-scripts deploy     # forge script + settlement #2 + demo inventory; writes deployments/9800.json
pnpm --filter ebb-scripts e2e        # the honest flow → deployments/e2e-<ts>.json, e2e-latest.json
pnpm --filter ebb-scripts attack     # the Q-Day drill → deployments/attack-<ts>.json, attack-latest.json
pnpm --filter ebb-scripts status     # balances and windows of every actor
```

You need Foundry in `~/.foundry/bin` with solc 0.8.28 available (forge fetches it into `svm`), and `git submodule update --init` for `contracts/lib/forge-std`. Don't run `pnpm setup`: that is pnpm's own command and it edits your PATH. The account step is `accounts`.

## Accounts

`accounts` uses `~/.config/ebb/deployer.env` if it exists, whatever its address. If it doesn't, the script generates one with `generateAccount` (mode 600), prints its `0x` and `qor1` addresses and exits. Claim testnet QOR for the `qor1` address at https://dashboard.qorechain.io/faucet (it accepts `qor1` only) and re-run. The deployer needs about 70 QOR: 30 for the actors plus a 40 QOR reserve for deploys, and the script stops with the same instructions while the balance is short. Its ML-DSA key is registered first, because registration is the one classically signed message and the account has to exist on chain for it.

`--check` is a read-only dry run that creates no files and sends no transactions. It reports each account's balance, its REST registration status (and whether the registered key matches the local file) and `pqcKeyStatus`, then prints `all accounts present/registered` or lists what a real run would do.

The actors `maker1`, `maker2`, `victim`, `relay`, `solver1`, `solver2` and `attacker` come from `generateAccount`, with mode-600 files on POSIX. `attacker` is the attacker's own account; it needs a registered ML-DSA key to show that a valid signature from the wrong registered key is worthless.

Funding is one hybrid-signed native tx from the deployer with one `MsgSend` per actor: 4 QOR each to the makers, victim and relay, 6 QOR to each solver and 2 QOR to the attacker. Re-runs only top up accounts below half their target, and the script refuses to leave the deployer under 40 QOR. `ensureRegistered` reads the status before registering and never re-registers blindly; afterwards the script reads `pqcKeyStatus` over `eth_call` and requires `registered && alg == 1 && possessionProven`. Only public data goes to `deployments/accounts.json`:

| Actor | `0x` address | `qor1` address | PQC key registration tx |
|---|---|---|---|
| Deployer (R8 spike account) | `0xa7e42ed07daa52fc95e136adc114dc1cb42f702f` | [`qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5`](https://explore.qore.network/address/qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5) | registered before (R8) |
| Maker 1 | `0x3f7c2d061001affa61def04184bfa7a0c2186a63` | [`qor18a7z6pssqxhl5cw77pqcf0a85rpps6nr2yrn7y`](https://explore.qore.network/address/qor18a7z6pssqxhl5cw77pqcf0a85rpps6nr2yrn7y) | [`E3822DCB56…32B5`](https://dashboard.qorechain.io/explorer/tx/E3822DCB562CD10E086D1719CE639BE93F8BAE15031020C5AF0605F695A232B5) |
| Maker 2 | `0x9008b0f766e7f4a4cdae739cef81488e2737823c` | [`qor1jqytpamxul62fndwwwwwlq2g3cnn0q3uzwggfp`](https://explore.qore.network/address/qor1jqytpamxul62fndwwwwwlq2g3cnn0q3uzwggfp) | [`9EF86B0B4E…96A1`](https://dashboard.qorechain.io/explorer/tx/9EF86B0B4ED177351A8D56377DAD7E8150172FEC44A441AA5633600611EE96A1) |
| Victim (attack drill) | `0x95033a5676b40ca52a5b95ad07f3fc5c84ce242d` | [`qor1j5pn54nkksx222jmjkks0ulutjzvufpd0wmt47`](https://explore.qore.network/address/qor1j5pn54nkksx222jmjkks0ulutjzvufpd0wmt47) | [`EC2D592AA6…E347`](https://dashboard.qorechain.io/explorer/tx/EC2D592AA65EE7680C3B428563C954615EB5E4CBC180EE0A4B00C0C62606E347) |
| Solver 1 | `0xc49d751a5e65b33dafa327c56c3018bc584d06b1` | [`qor1cjwh2xj7vkenmtarylzkcvqch3vy6p43e97pqx`](https://explore.qore.network/address/qor1cjwh2xj7vkenmtarylzkcvqch3vy6p43e97pqx) | [`A79754E364…C498`](https://dashboard.qorechain.io/explorer/tx/A79754E3643035A4375454FAA07F648714BE69C6B48B46F98B7FEF547B4AC498) |
| Solver 2 | `0x4395c91c4978491b9f98825af2ee15c527106328` | [`qor1gw2uj8zf0py3h8ucsfd09ms4c5n3qcegsdryct`](https://explore.qore.network/address/qor1gw2uj8zf0py3h8ucsfd09ms4c5n3qcegsdryct) | [`405F0A6E4A…74D9`](https://dashboard.qorechain.io/explorer/tx/405F0A6E4AC8656040925204D171C5D87DB970187207F89B6964F8A7C25F74D9) |
| Relay submitter | `0x5d7b5a9438a4680387700cea40f92af4d6f067c5` | [`qor1t4a449pc535q8pmspn4yp7f27nt0qe79c9wj4q`](https://explore.qore.network/address/qor1t4a449pc535q8pmspn4yp7f27nt0qe79c9wj4q) | [`F4BB7EE2EB…B58D`](https://dashboard.qorechain.io/explorer/tx/F4BB7EE2EBAC5024F74CB3C51A6BDB3D82DE9CFF6027F2FFF81FC8FD6F03B58D) |
| Attacker's own account (drill) | `0x0582e6f49ad73e3be922a21eb8e07e2f0adc8cd3` | [`qor1qkpwday66ulrh6fz5g0t3cr79u9derxnj0cykx`](https://explore.qore.network/address/qor1qkpwday66ulrh6fz5g0t3cr79u9derxnj0cykx) | [`0AFA194E28…2CF0`](https://dashboard.qorechain.io/explorer/tx/0AFA194E28A2E8F14F93B4A70FB4E57428B823F99558937EA1A4F5BEEB712CF0) |

## Deploy

`deploy` runs `forge build`, then sizes a window from `eth_estimateGas` (23 txs, a worst-case charge of 1.61 QOR, opened with `max_value` 1.94 QOR). The deployer window is unscoped, because `allowedTargets` forbids contract creation.

`forge script script/Deploy.s.sol --broadcast --slow --with-gas-price 115gwei --priority-gas-price 1gwei` worked first time: 12 txs, which are 4 creates, 5 seed mints, 2 approvals and `addLiquidity`. The script passes the key to forge as an argument (never echoed), scrubs it from the captured output, and deletes forge's "sensitive values" cache (`contracts/cache/Deploy.s.sol/9800/`). The broadcast log in `contracts/broadcast/` holds only public tx data and is not committed. A `--fallback viem` path exists but wasn't needed.

EbbSettlement #2 is deployed via viem (explicit gas limit and fee cap), plus 10 demo-inventory mints. Then the window is closed and `deployments/9800.json` written; the SDK's `loadDeployments(9800)` reads it, and `status` checks it.

## Window strategy per actor

| Actor | Window | Why |
|---|---|---|
| deployer | unscoped, about 27 txs, about 1.9 QOR, closed right after | Any scoped window refuses contract creation |
| maker1 | `[settlement, qETH]` | `approve` goes to the token and `deposit` to the settlement. Signing orders needs no window |
| solver1 / solver2 | `[settlement, qUSD, qETH, amm]` | Fills (settlement), approvals (tokens) and the closing swap on the MiniAMM |
| relay | `[settlement]` | Relays ML-DSA-signed cancels, withdrawals and epoch bumps. Anyone may relay |
| victim | unscoped (attack setup) | The realistic worst case: a window is live when the ECDSA key leaks, and the attacker rides it |

All EVM txs use `maxFeePerGas` 115 gwei, a 1 gwei tip and an explicit gas limit. A window charges `gasLimit × maxFeePerGas` against `max_value` (R8), so loose limits waste budget.

The feemarket's `min_gas_multiplier = 0.5` bills a tx for at least half its gas limit. Refused txs therefore show `gasUsed` of exactly half the limit (200,000 for a 400k limit), not their execution cost, and tight limits matter even for reverts.

## Measured gas

Receipts from the IR-1 deployment (`deployments/e2e-latest.json` and `attack-latest.json`), with two figures from the earlier pre-IR-1 e2e run (`deployments/e2e-2026-11-28T23-22-22Z.json`) where marked:

| Tx | gasUsed |
|---|---|
| fill, cold (`pqcKeyStatus` + `pqcVerify` + first approval; first-touch balances) | 357,478 |
| fill, cold, warm balance slots (first fill of partial order B, with sig) | 322,890 (323,057 in the pre-IR-1 run) |
| fill, cache hit (`sig = 0x`, partial order) | 103,656 |
| withdraw (ML-DSA, relayed) | 272,361 (255,575 in the pre-IR-1 run, warm slots) |
| cancel (1 order, ML-DSA, relayed) | 241,074 |
| bumpEpoch (ML-DSA, relayed) | 233,482 |
| honest fill in the attack drill | 323,917 |
| deposit / approve | 91,371 / 46,463 |
| EbbSettlement creation | 2,420,343 (pre-IR-1: 2,396,351, TODO(verify): not in the committed deployment files) |

The cache hit saves about 220k gas against the warm cold fill (about 68%), because it skips the 4.6 KB of calldata under the EIP-7623 floor and the ~91k verify.

Precompile and reference numbers from the R8 spike ([R8](research/R8-spike.md)):

| Operation | Gas |
|---|---|
| `pqcVerify`, real ML-DSA-87 call (2,592 B pk, 4,627 B sig, 183 B msg) | 91,425 |
| `pqcVerify` with empty inputs (shows the per-byte pricing) | 29,603 |
| Probe tx with pk and sig in calldata (7,620 B), first / warm | 348,053 / 249,353, which is why Ebb reads the pk on chain |
| `pqcKeyStatus` (whole-tx `eth_call` estimate through a probe) | 30,146 |
| `ecrecover` inside a contract, for comparison | 3,349 |

## The end-to-end flow (`e2e`)

All steps completed on the IR-1 deployment (`deployments/e2e-latest.json`):

1. maker1 approves qETH and deposits 5 qETH.
2. maker1 signs 4 orders with ML-DSA-87.
3. Order A sells 1 qETH, decaying from 3,400 to 3,000 qUSD over 90 s. solver1 polls block time against the MiniAMM quote and fills once `decayed ≤ quote × 0.998`, after about 50 s, then swaps the qETH on the AMM.
4. Partial order B (2 qETH) is filled 1 qETH at a time. The second fill is a cache hit with an empty signature.
5. maker1 signs a cancel of C and the relay submits it. solver1's fill of C is mined and reverts with `OrderCancelled()`.
6. maker1 signs a withdraw of half its qUSD and the relay submits it.
7. maker1 signs an epoch bump and the relay submits it. solver1's fill of D (old epoch) reverts with `StaleEpoch()`.
8. Balances before and after are recorded.

| Step | Tx | gasUsed |
|---|---|---|
| maker1 window open [settlement, qETH] | [`B358E66097…6189`](https://dashboard.qorechain.io/explorer/tx/B358E66097F143BCAA4F64C2CE9649C00B4629DE1C6A4CE94D5C378AC2A76189) | native (hybrid-signed) |
| maker1 deposit 5 qETH | [`0xbe4ee1a2…860b`](https://dashboard.qorechain.io/explorer/tx/0xbe4ee1a27e5c24ba0a7b1cf5b145e4ae22845df9709aabf0d058833e7f83860b) | 91,371 |
| solver1 window open [settlement, qUSD, qETH, amm] | [`AA94EC8B4A…8F35`](https://dashboard.qorechain.io/explorer/tx/AA94EC8B4A9E9D9F6E21E46BA5E54AF8B10FF4B8ABBE3917F9F1516A6F878F35) | native (hybrid-signed) |
| solver1 fill order A (cold verify) | [`0x4897c65f…499e`](https://dashboard.qorechain.io/explorer/tx/0x4897c65fc1c851eaed6dc0496588d1fb4a4bd444e4da5423a056394a0330499e) | 357,478 |
| solver1 fill B 1 qETH (verify + cache approval) | [`0xae9e1f44…aa4f`](https://dashboard.qorechain.io/explorer/tx/0xae9e1f44b93e1b8f47d84d5f9e815fc44ca1352e5167cc3f50b5cb0c9aa0aa4f) | 322,890 |
| solver1 fill B 1 qETH (cache hit, empty sig) | [`0x7db643b9…f7e1`](https://dashboard.qorechain.io/explorer/tx/0x7db643b920c0d7eec86c090bc36a5ab358f0ff84aea1205e65a5bc919ea8f7e1) | 103,656 |
| relay window open [settlement] | [`1FC94992DA…BFAE`](https://dashboard.qorechain.io/explorer/tx/1FC94992DA7FF8A478062EA518A6D91207FCCB50ACC79433375FCCD32355BFAE) | native (hybrid-signed) |
| relay submits maker1's cancel of C | [`0x73a47ce4…ce39`](https://dashboard.qorechain.io/explorer/tx/0x73a47ce4bc112256ce5a086a17e118fdf1799e5e746c177d86c2861c15e5ce39) | 241,074 |
| solver1 fill of cancelled order C, refused | [`0xe40a223e…3b93`](https://dashboard.qorechain.io/explorer/tx/0xe40a223e812719736bfb93df09544ad48cb93b93c12a1335ed29575df0263b93) | 200,000 (reverted `OrderCancelled()`; billed at 50% of limit) |
| relay submits maker1's withdraw | [`0xd10e0ae0…1b20`](https://dashboard.qorechain.io/explorer/tx/0xd10e0ae095af7e3cd9d1efbbec5c5466a33009c20bda35f2764017c966d51b20) | 272,361 |
| relay submits maker1's epoch bump | [`0x1e76a8c3…c080`](https://dashboard.qorechain.io/explorer/tx/0x1e76a8c3bf73f367b79ae3e7f7f7dd15bf2e969de89a760f6425a95ef03ec080) | 233,482 |
| solver1 fill of stale-epoch order D, refused | [`0x86d11ae8…b3bf`](https://dashboard.qorechain.io/explorer/tx/0x86d11ae896c43414e239f5daefde83a787a4e25850281f355235174a780db3bf) | 200,000 (reverted `StaleEpoch()`; billed at 50% of limit) |

## The Q-Day drill (`attack`)

Before the theft, the victim opens an unscoped window, deposits 3 qETH and 2,000 qUSD, and signs 4 orders: one that solver1 fills, one left open, one exclusive to solver1, and one whose recipient is a fresh unregistered address. Then the attacker gets the victim's secp256k1 key, and solver2's, and nothing else.

After all the attacks, the script checks that the victim's internal balances on both deployments, its withdraw nonce, its epoch and its cancel flags are unchanged, and that no tokens left the settlement. Then the honest fill runs and succeeds. `scripts/src/attack-lib.ts` exports `runScenario(id, ctx)` for a live `/attack/:id` endpoint.

| # | Scenario | Result (IR-1) | Error |
|---|---|---|---|
| 0 | Open a window with the stolen ECDSA key (classical; hybrid with a self-derived ML-DSA key) | refused in CheckTx, no hash, 0 uqor charged | code 20 `hybrid PQC signature required`; code 21 `hybrid PQC signature verification failed` |
| 1a | withdraw with a 65-byte ECDSA sig | refused tx | `BadSignatureLength()` |
| 1b | withdraw with 4627 garbage bytes | refused tx | `BadPqcSignature()` |
| 1c | withdraw signed by the attacker's own registered ML-DSA key | refused tx | `BadPqcSignature()` |
| 2 | forge an order, maker = victim, attacker's ML-DSA key | refused tx | `BadPqcSignature()` |
| 3 | replay a filled order | refused tx | `Overfill()` |
| 4 | lower `endBuyAmount` on a signed order | refused tx | `BadPqcSignature()` |
| 5 | change the recipient to the attacker | refused tx | `BadPqcSignature()` |
| 6 | cancel the victim's orders | refused tx | `BadPqcSignature()` |
| 7 | bump the victim's epoch | refused tx | `BadPqcSignature()` |
| 8 | replay a victim order on settlement #2 | refused tx | `BadPqcSignature()` |
| 9a | stolen solver key fills a repriced (cheaper) copy | refused tx | `BadPqcSignature()` |
| 9b | stolen solver key fills inside solver1's exclusivity | refused tx | `NotExclusiveFiller()` |
| 10 | `qETH.transferFrom(settlement, …)` | refused tx | `InsufficientAllowance()` |
| 11a | `deposit(…, freshUnregistered)` | refused tx (succeeded on the pre-IR-1 deployment) | `PqcKeyNotProven(<fresh>)` |
| 11b | fill an order with an unregistered recipient | refused tx (succeeded as an `eth_call` pre-IR-1, not broadcast) | `PqcKeyNotProven(<recipient>)` |

Result: 16/16 refused, 0 tokens moved (`deployments/attack-latest.json`); 14/16 before the fix (`deployments/attack-2026-11-28T23-27-57Z.json`). When a scenario would succeed, the drill broadcasts it only if that is harmless (11a); otherwise it keeps it as an `eth_call`, so the victim's funds never move. The tx hash of every refusal is linked in the [README](../README.md#evidence-the-q-day-drill-on-testnet).

## Cost

All runs on 2026-11-28 (two deploys, the e2e runs (two are recorded in `deployments/`), two attack runs), in QOR:

| Account | Start | Now | Notes |
|---|---|---|---|
| deployer | 99.216 | 67.395 | 30 QOR moved to the actors. Fees: two deploys at ~0.88 each, plus the funding tx |
| maker1 / maker2 | 4 / 4 | 3.668 / 3.900 | 0.1 registration each, plus windows and deposits |
| victim | 4 | 3.067 | ~0.42 per attack run |
| relay | 4 | 3.377 | |
| solver1 / solver2 | 6 / 6 | 5.043 / 5.590 | |
| attacker | 2 | 1.900 | registration only |

About 5.3 QOR went on fees in total, against a budget of about 45. A full redeploy, e2e and attack cycle costs about 2 QOR.
