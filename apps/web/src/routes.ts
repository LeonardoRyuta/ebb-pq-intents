import { useSyncExternalStore } from "react";

export type Route = "trade" | "vault" | "drill";

export const ROUTES: { id: Route; label: string; path: string }[] = [
  { id: "trade", label: "Trade", path: "/" },
  { id: "vault", label: "Vault", path: "/vault" },
  { id: "drill", label: "Drill", path: "/drill" },
];

export const README_URL = "https://github.com/LeonardoRyuta/ebb-pq-intents#readme";

/** Old hash links (#/attack, #/book, ...) from the previous app still land somewhere sensible. */
const LEGACY: Record<string, Route> = { trade: "trade", book: "trade", about: "trade", vault: "vault", attack: "drill", drill: "drill" };

export function parseRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  if (hash && LEGACY[hash]) return LEGACY[hash];
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
  return ROUTES.find((r) => r.id === seg)?.id ?? "trade";
}

const subs = new Set<() => void>();
const notify = () => {
  for (const s of subs) s();
};
if (typeof window !== "undefined") {
  window.addEventListener("popstate", notify);
  window.addEventListener("hashchange", notify);
}

export function navigate(path: string) {
  if (window.location.pathname === path && !window.location.hash) return;
  window.history.pushState(null, "", path);
  window.scrollTo({ top: 0 });
  notify();
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    parseRoute,
  );
}
