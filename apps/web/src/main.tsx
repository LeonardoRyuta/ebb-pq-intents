import "@fontsource-variable/schibsted-grotesk";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "@rainbow-me/rainbowkit/styles.css";
import "./styles/index.css";

import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WagmiProvider } from "wagmi";
import { App } from "./App";
import { FeedbackProvider } from "./components/feedback";
import { startEbb } from "./data/store";
import { wagmiConfig } from "./wallet/config";

const queryClient = new QueryClient();

const theme = darkTheme({
  accentColor: "#f2c660",
  accentColorForeground: "#1b1505",
  borderRadius: "medium",
  fontStack: "system",
  overlayBlur: "small",
});
theme.colors.modalBackground = "#0a1320";
theme.colors.modalBorder = "#1c2b42";
theme.fonts.body = '"Schibsted Grotesk Variable", system-ui, sans-serif';

startEbb();

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

createRoot(root).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={theme} modalSize="compact" appInfo={{ appName: "Ebb" }}>
          <MotionConfig reducedMotion="user">
            <FeedbackProvider>
              <App />
            </FeedbackProvider>
          </MotionConfig>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
