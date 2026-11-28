# Ebb web app

The maker UI and Attack console for Ebb, post-quantum Dutch-auction intents on QoreChain.

```bash
pnpm install
pnpm --filter web dev          # http://localhost:5173, mock data by default
pnpm --filter web typecheck
pnpm --filter web lint
pnpm --filter web build
```

## Modes

| Variable | Default | Meaning |
|---|---|---|
| `VITE_EBB_MOCK` | `1` | `1` runs a self-contained in-memory mock (orders decay with the real SPEC §1 math, a solver fills when the simulated AMM crosses, windows drain and renew, attacks are refused). `0` uses the relay and the chain. |
| `VITE_RELAY_URL` | `/relay` | Relay base URL. The dev server proxies `/relay/*` to `http://localhost:8787/*`. |
| `VITE_WC_PROJECT_ID` | empty | Only needed if WalletConnect wallets are added later. |

Mock-only URL switches: `?key=missing` or `?key=unproven` shows the PQC key warning badge.

## Screens

- **Trade**: create an order and preview its decay curve as a tide. The message QoreX will sign (SPEC §2 DATA) is shown before signing.
- **Order book**: live prices ticking down, a tide bar per order, your own orders highlighted with single and batch cancel (one ML-DSA signature), a fills feed, the solver's window and log.
- **Vault**: balances, test-token mint, approve and deposit, signed withdrawal, emergency cancel-all (epoch bump), and the key-rotation explainer.
- **Attack console**: the Q-Day drill. Nine attacks with a stolen ECDSA key, each refused with its revert, then an honest fill.
- **How it works**: the flow and why post-quantum intents.

## Architecture

All data access goes through one interface, `src/data/EbbClient.ts`:

- `src/data/types.ts` mirrors `docs/SPEC.md` (Order, OrderJSON, OrderRow, FillEvent, SolverLogEvent, WindowEvent, Balances).
- `src/data/mockClient.ts` is the mock. `src/data/relayClient.ts` is the real client (relay HTTP/SSE, viem reads, wagmi wallet client for ECDSA txs, QoreX `window.qorex.native.signArbitrary` for ML-DSA-87).
- `src/data/store.ts` keeps one live view of the book from `listOrders` and `subscribe`.
- `src/lib/decay.ts` implements SPEC §1 decay and `buyOwed` with bigint. `src/lib/messages.ts` builds the order hash and the SPEC §2 DATA strings.

Places where `@ebb/sdk` should replace local code are marked `// INTEGRATE(@ebb/sdk)`.

## Credits

Built with [Vite](https://vite.dev) (MIT), [React](https://react.dev) (MIT), [wagmi](https://wagmi.sh) (MIT), [viem](https://viem.sh) (MIT),
[RainbowKit](https://rainbowkit.com) (MIT), [`@qorechain/qorex-rainbowkit`](https://www.npmjs.com/package/@qorechain/qorex-rainbowkit) and
`@qorechain/qorex-types` (Apache-2.0, QoreChain Association), [TanStack Query](https://tanstack.com/query) (MIT),
[Motion](https://motion.dev) (MIT), [Tailwind CSS](https://tailwindcss.com) (MIT) and [Lucide](https://lucide.dev) icons (ISC).

Fonts: [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk) (SIL OFL 1.1) and
[IBM Plex Mono](https://github.com/IBM/plex) (SIL OFL 1.1), bundled through [Fontsource](https://fontsource.org) (MIT).

The app code is MIT, like the rest of the repository.
