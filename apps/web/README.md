# Ebb web app

The maker UI for Ebb, post-quantum Dutch-auction intents on QoreChain: **Trade** (`/`, the order card beside the live order book), **Vault** (`/vault`) and **Drill** (`/drill`, the recorded Q-Day drill). Design notes: [DESIGN.md](DESIGN.md); screenshots in [`docs/screenshots/`](docs/screenshots).

```bash
pnpm install
pnpm --filter relay start      # optional: the real relay on :8787 (see apps/relay/README.md)
pnpm --filter web dev          # http://localhost:5173
pnpm --filter web typecheck && pnpm --filter web lint && pnpm --filter web test && pnpm --filter web build
```

## Data source

| Variable | Default | Meaning |
|---|---|---|
| `VITE_EBB_MOCK` | unset | Unset: use the relay if `GET /config` answers with a settlement address, otherwise the mock. `1` forces the mock, `0` forces the relay. |
| `VITE_RELAY_URL` | `/relay` | Relay base URL. The dev server proxies `/relay/*` to `http://localhost:8787/*`. |
| `VITE_WC_PROJECT_ID` | empty | Only needed if WalletConnect wallets are added later. |

Whenever the mock is in use, the header shows an amber **Mock data** chip at every screen width, and the Drill page says
its results are simulated (their hashes are shown as "(sim)" and are never linked; mock fills are never linked either). Mock-only URL switches: `?key=missing`
or `?key=unproven` show the PQC key warning badge.

Addresses come from the relay's `GET /config`, falling back to `deployments/9800.json`. That file and
`deployments/attack-latest.json` are read at build/dev-server start by the `virtual:ebb-deployments` plugin in
`vite.config.ts`; either may be missing.

## Signing

ECDSA transactions (approve, deposit, test-token mint) go through the connected wallet with wagmi. QoreX opens a per-tx EVM
window scoped to the called contract and asks for a second tap.

Every ML-DSA-87 signature (order, cancel, epoch, withdraw) comes from the signer chosen in the header:

- **QoreX** (`QorexPqcSigner`, `window.qorex.native.signArbitrary`, QoreX 0.4.0+). The key never leaves the wallet. The SDK's
  parsing of the QoreX answer is provisional until the format probe is done, so the app verifies each order signature
  against the on-chain key before posting it and says so clearly if it doesn't match.
- **Demo key** ("Demo key file" in the signer dialog), for recording the demo. It loads a throwaway testnet key from the JSON file written by
  `ebb account export-demo-key <name>`:
  `{ "address": "0x…", "secretKey": "0x<4896-byte ML-DSA-87 secret key>", "cosmosChainId": "qorechain-diana" }`.
  It is refused off testnet (9800 / qorechain-diana) and refused unless a probe signature verifies against the key
  `pqcKeyStatus` reports for that address. It lives in memory only and is wiped on "Forget" and when the page closes.
  It is file-only (no paste box). Never load a key that guards real funds.

## Drill

In relay mode the Drill page replays `deployments/attack-latest.json`, written by `scripts/attack.ts` against the
deployment. It sends nothing itself. Each attempt, expanded, shows how the result was produced ("mined+reverted",
"eth_call" or "refused at admission"), and real tx hashes link to `https://dashboard.qorechain.io/explorer/tx/<hash>`. If an attack in
the file was not refused, its row and the hero tally turn red. Without the file, the page falls back to the mock drill and
labels it as simulated.

## Architecture

All data access goes through `src/data/EbbClient.ts`:

- `src/data/types.ts`: `Order`/`OrderJSON` from `@ebb/sdk`, plus the UI-side shapes of relay rows and events.
- `src/data/mockClient.ts`: the in-memory mock. Prices decay with the SDK's `decayedBuyAmount`/`buyOwed`.
- `src/data/relayClient.ts`: the relay's HTTP/SSE API (`/orders`, `/fills`, `/events`, `/relay/*`, `/config`), SDK chain
  reads (`EbbSettlementClient`, `readKeyStatus`, token helpers) and the SDK signing helpers.
- `src/data/signer.ts`: the active ML-DSA signer (QoreX or demo).
- `src/data/client.ts`: picks the data source; `src/data/store.ts` keeps one live view of the book.
- `src/lib/ebb.ts`: display helpers on top of the SDK (millisecond decay interpolation, DATA as text).

The app imports only the browser-safe `@ebb/sdk` entry (aliased to the package source); `@ebb/sdk/node`,
`@qorechain/sdk` and cosmjs are not in the bundle.

## Credits

Built with [Vite](https://vite.dev) (MIT), [React](https://react.dev) (MIT), [wagmi](https://wagmi.sh) (MIT), [viem](https://viem.sh) (MIT),
[RainbowKit](https://rainbowkit.com) (MIT), [`@qorechain/qorex-rainbowkit`](https://www.npmjs.com/package/@qorechain/qorex-rainbowkit) and
`@qorechain/qorex-types` (Apache-2.0, QoreChain Association), [TanStack Query](https://tanstack.com/query) (MIT),
[Motion](https://motion.dev) (MIT), [Tailwind CSS](https://tailwindcss.com) (MIT), [Lucide](https://lucide.dev) icons (ISC),
[Vitest](https://vitest.dev) (MIT) and, through `@ebb/sdk`, [noble-post-quantum](https://github.com/paulmillr/noble-post-quantum) (MIT).

Fonts: [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (SIL OFL 1.1, Mathieu Triay) and
[IBM Plex Mono](https://github.com/IBM/plex) (SIL OFL 1.1, IBM), self-hosted through [Fontsource](https://fontsource.org) (MIT).

The app code is MIT, like the rest of the repository.
