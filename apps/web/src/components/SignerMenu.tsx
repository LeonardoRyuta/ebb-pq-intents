import { useRef, useState } from "react";
import { createPublicClient, http } from "viem";
import { useIsMock } from "../data/hooks";
import { connectQorexSigner, forgetSigner, loadDemoSigner, qorexCanSign, useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import { shortHex } from "../lib/format";
import { POPOVER, useDismiss } from "../lib/useDismiss";
import { ebbChain } from "../wallet/chain";
import { Spinner } from "./ui";

/** Relay mode only: choose who produces ML-DSA-87 signatures (QoreX, or a throwaway testnet demo key). */
export function SignerMenu() {
  const mock = useIsMock();
  const cfg = useEbb((s) => s.config);
  const info = useSignerInfo();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useDismiss(open, setOpen);
  const fileRef = useRef<HTMLInputElement>(null);

  if (mock !== false || !cfg) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    void run(async () => {
      const text = await f.text();
      const publicClient = createPublicClient({ chain: ebbChain, transport: http(cfg.rpc || ebbChain.rpcUrls.default.http[0]) });
      await loadDemoSigner(text, { cosmosChainId: cfg.cosmosChainId, chainId: cfg.chainId, publicClient });
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  const qorex = qorexCanSign();
  const demo = info?.kind === "demo";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`btn h-9 min-h-9 whitespace-nowrap px-3 text-[13px] ${
          demo ? "border-ochre bg-amber text-ochre" : info ? "btn-quiet" : "border-magenta bg-magenta-wash text-magenta"
        }`}
      >
        {info ? (demo ? "Signer: demo key" : "Signer: QoreX") : "Choose a signer"}
      </button>
      {open && (
        <div className={`${POPOVER} w-[390px]`}>
          <p className="sub">Who signs your orders</p>
          <p className="mt-1 text-ink-2">Orders, cancels and withdrawals each need an ML-DSA-87 signature from the maker's registered key.</p>

          {info && (
            <div className="mt-3 flex items-center justify-between gap-2 border-y border-rule py-2">
              <span>
                <span className="block font-semibold text-ink">{info.label}</span>
                <span className="hash text-ink-2">{shortHex(info.address, 8, 6)}</span>
              </span>
              <button type="button" className="btn btn-quiet h-9 min-h-9 px-3" onClick={() => forgetSigner()}>
                Forget
              </button>
            </div>
          )}

          <button type="button" className="btn btn-primary mt-3 w-full" disabled={!qorex || busy} onClick={() => run(() => connectQorexSigner(cfg.cosmosChainId))}>
            {busy && <Spinner />}
            Sign with QoreX
          </button>
          {!qorex && <p className="mt-1.5 text-[12.5px] text-ink-2">No QoreX 0.4.0 or later with ML-DSA message signing in this browser.</p>}

          <div className="mt-4 border-l-[3px] border-ochre bg-amber/60 py-2.5 pl-3 pr-3">
            <p className="font-bold text-ochre">Testnet demo only</p>
            <p className="mt-1 text-ink">
              The demo signer loads a throwaway testnet ML-DSA-87 key from the file <span className="hash">ebb account export-demo-key</span> writes. Never load a key that
              guards real funds, or your wallet's key.
            </p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-ink-2">
              <li>Kept in memory only. Wiped when you forget it or close the page.</li>
              <li>Refused unless it matches the key registered on chain for its address.</li>
            </ul>
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" id="demo-key-file" onChange={(e) => onFile(e.target.files?.[0])} />
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="btn btn-quiet mt-2.5 w-full border-ochre bg-sheet">
              Demo signer (local test key)
            </button>
          </div>
          {error && (
            <p className="mt-3 text-[12.5px] font-semibold text-red" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
