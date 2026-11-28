import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Header } from "./components/Header";
import { ROUTES, type Route } from "./routes";
import { LatticeField } from "./components/LatticeField";
import { retryEbb, useEbb } from "./data/store";
import { AboutScreen } from "./screens/About";
import { AttackScreen } from "./screens/Attack";
import { BookScreen } from "./screens/Book";
import { TradeScreen } from "./screens/Trade";
import { VaultScreen } from "./screens/Vault";

const parse = (): Route => {
  const r = window.location.hash.replace(/^#\/?/, "").split("?")[0] as Route;
  return ROUTES.some((x) => x.id === r) ? r : "trade";
};

export function App() {
  const [route, setRoute] = useState<Route>(parse);
  const status = useEbb((s) => s.status);
  const error = useEbb((s) => s.error);

  useEffect(() => {
    const on = () => {
      setRoute(parse());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => {
    const label = ROUTES.find((r) => r.id === route)?.label ?? "";
    document.title = `${label} · Ebb`;
  }, [route]);

  return (
    <div className="relative isolate min-h-dvh">
      <LatticeField />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-moon focus:px-3 focus:py-2 focus:text-moon-ink">
        Skip to content
      </a>
      <Header route={route} />
      <main id="main" className="mx-auto max-w-[1520px] px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-8">
        {status === "error" ? (
          <div className="panel mx-auto mt-16 max-w-lg p-8 text-center">
            <h1 className="text-lg font-semibold">Can't reach the relay</h1>
            <p className="mt-2 text-sm text-mist">{error}. Check that the relay is running on port 8787, or set VITE_EBB_MOCK=1 to use the demo data.</p>
            <button type="button" className="btn btn-primary mt-5" onClick={retryEbb}>
              Try again
            </button>
          </div>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={route}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {route === "trade" && <TradeScreen />}
              {route === "book" && <BookScreen />}
              {route === "vault" && <VaultScreen />}
              {route === "attack" && <AttackScreen />}
              {route === "about" && <AboutScreen />}
            </motion.div>
          </AnimatePresence>
        )}
      </main>
    </div>
  );
}
