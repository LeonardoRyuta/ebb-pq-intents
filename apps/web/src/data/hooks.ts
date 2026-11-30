import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { ebb } from "./client";
import { DEMO_MAKER } from "./mockClient";
import { useSignerInfo } from "./signer";
import type { Address, Balances, PqcKeyStatus } from "./types";
import { useEbb } from "./store";

/** True once the data source is chosen and serving; null while loading. */
export function useIsMock(): boolean | null {
  return useEbb((s) => (s.config ? s.config.mock : null));
}

/**
 * The maker the UI acts for:
 * - in relay mode, the active ML-DSA signer's address (QoreX or the demo signer), else the connected wallet;
 * - in mock mode, the connected wallet, else the demo maker.
 */
export function useMaker(): { address: Address | undefined; isDemo: boolean; isConnected: boolean; wallet: Address | undefined } {
  const { address, isConnected } = useAccount();
  const signer = useSignerInfo();
  const mock = useIsMock();
  const wallet = address ? (address.toLowerCase() as Address) : undefined;
  if (mock === false && signer) return { address: signer.address, isDemo: signer.kind === "demo", isConnected, wallet };
  if (wallet) return { address: wallet, isDemo: false, isConnected, wallet };
  if (mock) return { address: DEMO_MAKER, isDemo: true, isConnected: false, wallet };
  return { address: undefined, isDemo: false, isConnected: false, wallet };
}

export function useKeyStatus(addr: Address | undefined) {
  const ready = useEbb((s) => s.status === "ready");
  const [result, setResult] = useState<{ addr: Address; status: PqcKeyStatus | null } | null>(null);
  useEffect(() => {
    if (!addr || !ready) return;
    let live = true;
    ebb
      .keyStatus(addr)
      .then((s) => live && setResult({ addr, status: s }))
      .catch(() => live && setResult({ addr, status: null }));
    return () => {
      live = false;
    };
  }, [addr, ready]);
  const current = result && result.addr === addr ? result : null;
  return { status: current?.status ?? null, loading: !!addr && !current };
}

/** Balances, refreshed on demand and after each fill. */
export function useBalances(owner: Address | undefined) {
  const ready = useEbb((s) => s.status === "ready");
  const [data, setData] = useState<Balances | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastFill = useEbb((s) => s.lastFill);
  const balanceTick = useEbb((s) => s.balanceTick);
  const read = useCallback(() => {
    if (!owner || !ready) return;
    ebb
      .balances(owner)
      .then((b) => {
        setData(b);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [owner, ready]);
  useEffect(() => {
    read();
  }, [read, lastFill, balanceTick]);
  // After an action, the relay answers once the tx is sent, not mined (~1.5 s blocks): read again a few times.
  const refresh = useCallback(() => {
    read();
    for (const ms of [2500, 6000]) setTimeout(read, ms);
  }, [read]);
  return { data: owner && data?.owner === owner ? data : null, error, refresh };
}
