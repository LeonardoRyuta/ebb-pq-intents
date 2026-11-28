# @ebb/sdk

TypeScript SDK for **Ebb**, a post-quantum Dutch-auction intents exchange on QoreChain's EVM lane (testnet,
chain 9800 / `qorechain-diana`). The canonical format is [`docs/SPEC.md`](../../docs/SPEC.md). This package
mirrors it byte for byte, and `contracts/test/fixtures/sdk-vectors.json` pins the two sides together.

## Entry points

| Import | Runs in | Contents |
|---|---|---|
| `@ebb/sdk` | browser + Node | types, hashing, decay maths, message builders, signers (`LocalPqcSigner`, `QorexPqcSigner`), verification, viem clients, `readKeyStatus`, settlement wrappers, window budget/classification |
| `@ebb/sdk/node` | Node only | `loadAccount`/`generateAccount` (`~/.config/ebb/<name>.env`), `ensureRegistered`, `WindowManager`, `loadDeployments` |
| `@ebb/sdk/fixtures` | browser + Node | cross-language test vectors (public test key) |

The browser entry never imports Node built-ins or the 2.8 MB `@qorechain/sdk` barrel. ML-DSA-87 comes from
`@noble/post-quantum` directly. `test/browser-safety.test.ts` enforces this.

## Quick tour

```ts
import { newOrder, signOrder, signedOrderToJSON, LocalPqcSigner, decayedBuyAmount } from "@ebb/sdk";

const order = newOrder({ maker, sellToken, buyToken, sellAmount, startBuyAmount, endBuyAmount, startTime, endTime });
const signed = await signOrder(signer, { chainId: 9800, settlement }, order); // ML-DSA-87 over SPEC §2 bytes
await fetch(`${relay}/orders`, { method: "POST", body: JSON.stringify(signedOrderToJSON(signed)) });
decayedBuyAmount(order, now); // what a filler owes for the full order now
```

The format the contract verifies with `pqcVerify` is:

```
UTF8("qorechain-msg-v1|" + cosmosChainId + "|") || DATA       (pure ML-DSA-87, empty FIPS 204 context)
```

`messages.ts` is the only TypeScript file that knows the DATA layout.

## Scripts

- `pnpm build`, `pnpm typecheck`, `pnpm lint` (Biome), `pnpm test` (Vitest; `EBB_LIVE=1` adds a read-only testnet call)
- `pnpm gen-vectors` writes `contracts/test/fixtures/sdk-vectors.json` (`--check` verifies it is current)

## Provisional

`parseQorexSignArbitrary` follows the documented qoresign `message-signing-v1` shape, but no real QoreX
signature has been captured yet. See the `TODO(qorex-probe)` in `src/signer.ts`.

## Credits

All code here is original (MIT). It builds on, and follows the patterns of:

- the QoreChain SDK kits **`@qorechain/sdk`**, **`@qorechain/evm`** and **`@qorechain/pqc`** (Apache-2.0):
  `openEvmWindowMsg`, `EthNativeSigner`, `fetchEvmWindow`, `ensurePqcRegistered`, `unifiedAccountFromSeed`
  and the window rejection texts that `classifyWindowError` mirrors;
- the QoreChain **"Build Before Q-Day" workshop** (`qorechain/build-before-qday`, Apache-2.0): the
  `scripts/window.ts` open/status flow, the native fee, and the account-from-seed + recovery-code setup;
- **qoresign `message-signing-v1`** for the signed-message domain;
- [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) (MIT) for ML-DSA-87, and
  [viem](https://viem.sh) (MIT).
