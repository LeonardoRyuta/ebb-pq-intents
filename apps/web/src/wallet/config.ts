import { qorexWallet } from "@qorechain/qorex-rainbowkit";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConfig, http } from "wagmi";
import { ebbChain } from "./chain";

const connectors = connectorsForWallets(
  [
    {
      groupName: "QoreChain",
      // QoreX emits no accountsChanged/chainChanged yet, so re-read accounts when the tab regains focus.
      wallets: [() => qorexWallet({ pollAccountsOnFocus: true }), injectedWallet],
    },
  ],
  {
    appName: "Ebb",
    // No WalletConnect wallets are listed; RainbowKit still requires a string here.
    projectId: import.meta.env.VITE_WC_PROJECT_ID || "ebb-local",
  },
);

export const wagmiConfig = createConfig({
  chains: [ebbChain],
  connectors,
  // EIP-6963 discovery stays on (the default), so any announced wallet shows up as "Installed".
  transports: { [ebbChain.id]: http("https://evm-testnet.qore.host") },
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
