import "@fontsource-variable/overpass";
import "@fontsource-variable/source-serif-4/opsz.css";
import "@fontsource-variable/source-serif-4/opsz-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@rainbow-me/rainbowkit/styles.css";
import "./styles/index.css";

import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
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

// The wallet modal follows the chart-table tokens in styles/index.css.
const theme = lightTheme({
  accentColor: "#13283b",
  accentColorForeground: "#f1f4f2",
  borderRadius: "none",
  fontStack: "system",
  overlayBlur: "none",
});
theme.colors.modalBackground = "#fafbfa";
theme.colors.modalBorder = "#13283b";
theme.colors.modalBackdrop = "rgba(19, 40, 59, 0.35)";
theme.shadows.dialog = "none";
theme.fonts.body = '"Overpass Variable", sans-serif';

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
