import { useEffect } from "react";
import { ExplainLayer } from "./components/ExplainLayer";
import { Header } from "./components/Header";
import { SignerModal } from "./components/SignerMenu";
import { retryEbb, useEbb } from "./data/store";
import { README_URL, ROUTES, useRoute } from "./routes";
import { DrillScreen } from "./screens/Drill";
import { TradeScreen } from "./screens/Trade";
import { VaultScreen } from "./screens/Vault";

export function App() {
  const route = useRoute();
  const status = useEbb((s) => s.status);
  const error = useEbb((s) => s.error);

  useEffect(() => {
    const label = ROUTES.find((r) => r.id === route)?.label ?? "";
    document.title = `${label} · Ebb`;
  }, [route]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-fg focus:px-3 focus:py-2 focus:text-bg">
        Skip to content
      </a>
      <Header route={route} />
      <main id="main" className="w-full flex-1 px-4 pb-16 sm:px-8">
        {status === "error" ? (
          <div className="mx-auto mt-20 max-w-[440px] card text-center">
            <p className="text-[30px] font-extrabold tracking-[-0.04em]">Relay offline</p>
            <p className="mono mt-2 text-[12px] text-dim [overflow-wrap:anywhere]">{error}</p>
            <button type="button" className="btn-go mt-6" onClick={retryEbb}>
              Retry
            </button>
            <p className="mono mt-3 text-[12px] text-dim">or VITE_EBB_MOCK=1</p>
          </div>
        ) : (
          <>
            {route === "trade" && <TradeScreen />}
            {route === "vault" && <VaultScreen />}
            {route === "drill" && <DrillScreen />}
          </>
        )}
      </main>
      <footer className="flex justify-center px-4 pb-8 text-[13px] text-dim">
        <a href={README_URL} target="_blank" rel="noreferrer" className="hover:text-fg">
          README on GitHub ↗
        </a>
      </footer>
      <SignerModal />
      <ExplainLayer />
    </div>
  );
}
