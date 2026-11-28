import { getWalletClient } from "wagmi/actions";
import { wagmiConfig } from "../wallet/config";
import type { EbbClient } from "./EbbClient";
import { createMockClient } from "./mockClient";
import { createRelayClient } from "./relayClient";

/** VITE_EBB_MOCK=1 (the default) runs the in-memory mock; 0 talks to the relay and the chain. */
export const USE_MOCK = (import.meta.env.VITE_EBB_MOCK ?? "1") !== "0";

export const ebb: EbbClient = USE_MOCK
  ? createMockClient()
  : createRelayClient({
      baseUrl: import.meta.env.VITE_RELAY_URL || "/relay",
      getWalletClient: () => getWalletClient(wagmiConfig).catch(() => undefined),
    });
