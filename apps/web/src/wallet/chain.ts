import { defineChain } from "viem";

/** QoreChain testnet EVM lane (Cosmos chain id qorechain-diana). */
export const ebbChain = defineChain({
  id: 9800,
  name: "QoreChain Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
  blockExplorers: {
    default: { name: "QoreChain Dashboard", url: "https://dashboard.qorechain.io/explorer" },
  },
  testnet: true,
});

export const COSMOS_CHAIN_ID = "qorechain-diana";
