import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { USE_MOCK, ebb } from "./client";
import { DEMO_MAKER } from "./mockClient";
import type { Address, Balances, PqcKeyStatus, TokenSymbol } from "./types";
import { useEbb } from "./store";

/** The account the UI acts for: the connected wallet, or the demo maker in mock mode. */
export function useMaker(): { address: Address | undefined; isDemo: boolean; isConnected: boolean } {
  const { address, isConnected } = useAccount();
  if (address) return { address: address.toLowerCase() as Address, isDemo: false, isConnected };
  if (USE_MOCK) return { address: DEMO_MAKER, isDemo: true, isConnected: false };
  return { address: undefined, isDemo: false, isConnected: false };
}

export function useKeyStatus(addr: Address | undefined) {
  const [result, setResult] = useState<{ addr: Address; status: PqcKeyStatus | null } | null>(null);
  useEffect(() => {
    if (!addr) return;
    let live = true;
    ebb
      .keyStatus(addr)
      .then((s) => live && setResult({ addr, status: s }))
      .catch(() => live && setResult({ addr, status: null }));
    return () => {
      live = false;
    };
  }, [addr]);
  const current = result && result.addr === addr ? result : null;
  return { status: current?.status ?? null, loading: !!addr && !current };
}

/** Balances, refreshed on demand and after fills that involve the owner. */
export function useBalances(owner: Address | undefined) {
  const [data, setData] = useState<Balances | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastFill = useEbb((s) => s.lastFill);
  const refresh = useCallback(() => {
    if (!owner) return;
    ebb
      .balances(owner)
      .then((b) => {
        setData(b);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [owner]);
  useEffect(() => {
    refresh();
  }, [refresh, lastFill]);
  return { data: owner ? data : null, error, refresh };
}

export function useTokenInfo(sym: TokenSymbol) {
  const cfg = useEbb((s) => s.config);
  return cfg?.tokens[sym] ?? { symbol: sym, address: "0x" as Address, decimals: sym === "qUSD" ? 6 : 18 };
}

export const DECIMALS: Record<TokenSymbol, number> = { qUSD: 6, qETH: 18 };
