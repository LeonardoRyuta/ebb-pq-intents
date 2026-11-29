import "@fontsource-variable/bricolage-grotesque/opsz.css";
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

// The wallet modal follows the C tokens in styles/index.css.
const theme = darkTheme({
  accentColor: "#d4ff3a",
  accentColorForeground: "#141a00",
  borderRadius: "large",
  fontStack: "system",
  overlayBlur: "none",
});
theme.colors.modalBackground = "#191919";
theme.colors.modalBorder = "#262626";
theme.colors.modalBackdrop = "rgba(0, 0, 0, 0.6)";
theme.fonts.body = '"Bricolage Grotesque Variable", system-ui, sans-serif';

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
