import type { Account, Chain, Transport, WalletClient } from "viem";
import { getWalletClient } from "wagmi/actions";
import { wagmiConfig } from "../wallet/config";
import type { EbbClient } from "./EbbClient";
import { createMockClient } from "./mockClient";
import { createRelayClient } from "./relayClient";

export const RELAY_URL = import.meta.env.VITE_RELAY_URL || "/relay";

/**
 * Which data source to use:
 * - `VITE_EBB_MOCK=1` forces the in-memory mock, `VITE_EBB_MOCK=0` forces the relay.
 * - Unset (the default): use the relay if `GET /config` answers with a deployment, otherwise the mock.
 * Whenever the mock is used the header shows a "mock" pill.
 */
const FORCED = import.meta.env.VITE_EBB_MOCK;

let impl: EbbClient | null = null;

async function relayReachable(): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1800);
    const res = await fetch(`${RELAY_URL.replace(/\/$/, "")}/config`, { signal: ctl.signal, cache: "no-store" });
    clearTimeout(t);
    if (!res.ok) return false;
    const c = (await res.json()) as { settlement?: string | null };
    return typeof c.settlement === "string";
  } catch {
    return false;
  }
}

const makeRelay = () =>
  createRelayClient({
    baseUrl: RELAY_URL,
    getWalletClient: () =>
      getWalletClient(wagmiConfig)
        .then((w) => w as unknown as WalletClient<Transport, Chain, Account>)
        .catch(() => undefined),
  });

/** Resolve the data source once. Everything else goes through `ebb`. */
export async function selectClient(): Promise<EbbClient> {
  if (impl) return impl;
  if (FORCED === "1") impl = createMockClient();
  else if (FORCED === "0") impl = makeRelay();
  else impl = (await relayReachable()) ? makeRelay() : createMockClient();
  return impl;
}

function current(): EbbClient {
  if (!impl) throw new Error("EbbClient used before selectClient() resolved");
  return impl;
}

/** Delegates to the selected client. Call `selectClient()` first (the store does). */
export const ebb: EbbClient = {
  get kind() {
    return current().kind;
  },
  getConfig: () => current().getConfig(),
  listOrders: (q) => current().listOrders(q),
  subscribe: (f) => current().subscribe(f),
  balances: (a) => current().balances(a),
  keyStatus: (a) => current().keyStatus(a),
  prepareOrder: (m, d) => current().prepareOrder(m, d),
  signAndPostOrder: (m, p) => current().signAndPostOrder(m, p),
  deposit: (o, t, a, s) => current().deposit(o, t, a, s),
  mint: (o, t, a) => current().mint(o, t, a),
  cancel: (m, h, c) => current().cancel(m, h, c),
  bumpEpoch: (m, c) => current().bumpEpoch(m, c),
  withdraw: (m, t, a, to, c) => current().withdraw(m, t, a, to, c),
  attackPlan: () => current().attackPlan(),
  runAttack: (id) => current().runAttack(id),
};
