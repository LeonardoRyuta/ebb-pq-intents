import { useSyncExternalStore } from "react";

/**
 * Explain mode: the "?" in the header pins numbered callouts to the meters on the current screen.
 * Elements opt in with `data-explain="<key>"`; the first element in DOM order with a key gets the callout.
 */
let on = false;
const subs = new Set<() => void>();

export function setExplain(v: boolean) {
  if (v === on) return;
  on = v;
  for (const s of subs) s();
}

export function useExplain(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => on,
  );
}

export const EXPLAIN: Record<string, { title: string; body: string }> = {
  // header
  signer: { title: "Signer", body: "The ML-DSA-87 key that signs your orders, cancels and withdrawals. QoreX, or a demo key file for testing." },
  wallet: { title: "Wallet", body: "Your EVM wallet. Only used for deposits, which are ordinary transactions." },
  mock: { title: "Mock data", body: "Simulated in this browser. No relay or chain behind it." },

  // trade card
  vault: { title: "Vault balance", body: "What you've deposited into Ebb. Orders are paid from here, not from your wallet. Top it up on Vault." },
  floor: { title: "You receive at least", body: "Your floor. The order's price never goes below this." },
  start: { title: "Start price", body: "Where your order opens. Over the Duration it falls from here to your floor, then waits there until the order expires." },
  preview: {
    title: "Preview",
    body: "What your price would do if you signed now, on a loop. Lit blocks are the drop still left. The white tick is the AMM's price: solvers usually fill once you cross it. The clock counts down to the floor.",
  },
  sign: { title: "Sign order", body: "One ML-DSA-87 signature over the text shown next. No transaction, no gas. A solver sends the trade later." },

  // order book
  row: { title: "Orders", body: "Each row is a signed order. Price: what it pays right now, falling as it ebbs, or the price it filled at. A lime left edge means it's yours: hover to cancel." },
  tofloor: { title: "To floor", body: "How much of the drop is left. Full: just started. Empty: at the floor." },
  status: {
    title: "Status",
    body: "open: waiting for a solver. filling: part filled, still live. awaiting deposit: your vault can't cover it, so solvers skip it. Then filled, cancelled or expired.",
  },
  window: {
    title: "Solver window",
    body: "Solvers pay gas from a QoreChain window opened with a post-quantum signature and limited to Ebb's contracts. Blocks and QOR left; it renews itself.",
  },
  fills: { title: "Recent fills", body: "The last settled trades, newest first, at the price they filled. Click one for its transaction." },

  // vault
  "vault-tile": { title: "In vault", body: "Big number: deposited in Ebb, available to your orders. Small line: still in your wallet." },
  mint: { title: "Test tokens", body: "Mints test tokens to your wallet. Testnet only." },
  move: {
    title: "Deposit / Withdraw",
    body: "Deposit is two wallet transactions: approve, then deposit. Withdraw is an ML-DSA-87 signature that the relay sends on chain, so you pay no gas.",
  },
  "cancel-all": { title: "Cancel all orders", body: "Signs a new epoch. Every order you signed before stops filling, for good." },

  // drill
  tally: {
    title: "The drill",
    body: "An attacker with the victim's stolen ECDSA key tried 16 ways to take funds, on testnet. How many were refused, and how many tokens actually moved.",
  },
  replay: { title: "Replay", body: "Plays the results back row by row. Sends nothing." },
  attempt: { title: "One attempt", body: "What the attacker tried, and the contract error that stopped it. Open the row for details; the arrow opens the reverted transaction." },
  control: { title: "Control", body: "An honest fill on the same contracts, to show they still work for real users." },
};
