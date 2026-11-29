import { useEffect, useState } from "react";
import { Header } from "./components/Header";
import { ROUTES, type Route } from "./routes";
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
    document.title = `${label}, Ebb`;
  }, [route]);

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-ink focus:px-3 focus:py-2 focus:text-paper">
        Skip to content
      </a>
      <Header route={route} />
      <main id="main" className="mx-auto max-w-[1520px] px-4 pb-20 pt-7 sm:px-6 lg:px-8 lg:pt-9">
        {status === "error" ? (
          <div className="mx-auto mt-12 max-w-xl border-l-[4px] border-red pl-5">
            <h1 className="title text-[28px]">The relay isn't answering</h1>
            <p className="mt-2 text-ink-2">
              {error}. Start the relay on port 8787 and try again, or run the app with <span className="hash text-ink">VITE_EBB_MOCK=1</span> to use mock data.
            </p>
            <button type="button" className="btn btn-primary mt-5" onClick={retryEbb}>
              Try again
            </button>
          </div>
        ) : (
          <>
            {route === "trade" && <TradeScreen />}
            {route === "book" && <BookScreen />}
            {route === "vault" && <VaultScreen />}
            {route === "attack" && <AttackScreen />}
            {route === "about" && <AboutScreen />}
          </>
        )}
      </main>
    </div>
  );
}
