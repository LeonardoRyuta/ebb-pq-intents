import { AnimatePresence, motion } from "motion/react";
import { FileKey2, KeyRound, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPublicClient, http } from "viem";
import { useIsMock } from "../data/hooks";
import { connectQorexSigner, forgetSigner, loadDemoSigner, qorexCanSign, useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import { shortHex } from "../lib/format";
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
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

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
        className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold transition-colors ${
          demo
            ? "border-warn/50 bg-warn-soft text-warn"
            : info
              ? "border-line-strong bg-deep/80 text-foam hover:border-haze"
              : "border-moon/50 bg-moon-soft text-moon hover:border-moon"
        }`}
      >
        {demo ? <TriangleAlert className="size-4" aria-hidden /> : <KeyRound className="size-4" aria-hidden />}
        {info ? (demo ? "Demo signer" : "QoreX signer") : "Choose signer"}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
            className="panel absolute right-0 top-11 z-40 w-[380px] origin-top-right bg-deep p-4 text-[13px] shadow-[0_20px_50px_-20px_rgb(0_0_0/0.8)]"
          >
            <p className="font-semibold text-foam">Who signs your orders</p>
            <p className="mt-1 text-mist">Orders, cancels and withdrawals need an ML-DSA-87 signature from the maker's registered key.</p>

            {info && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-line bg-shoal/70 px-3 py-2">
                <span>
                  <span className="block font-medium text-foam">{info.label}</span>
                  <span className="hash text-mist">{shortHex(info.address, 8, 6)}</span>
                </span>
                <button type="button" className="btn btn-ghost h-9 min-h-9 px-3" onClick={() => forgetSigner()}>
                  <X className="size-4" aria-hidden /> Forget
                </button>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary mt-3 w-full"
              disabled={!qorex || busy}
              onClick={() => run(() => connectQorexSigner(cfg.cosmosChainId))}
            >
              {busy ? <Spinner /> : <ShieldCheck className="size-4" aria-hidden />}
              Sign with QoreX
            </button>
            {!qorex && <p className="mt-1.5 text-[12.5px] text-mist">QoreX 0.4.0+ with ML-DSA message signing wasn't found in this browser.</p>}

            <div className="mt-4 rounded-[var(--radius-control)] border border-warn/45 bg-warn-soft p-3">
              <p className="flex items-center gap-2 font-semibold text-warn">
                <TriangleAlert className="size-4" aria-hidden /> Testnet demo only
              </p>
              <p className="mt-1 text-foam/90">
                The demo signer loads a throwaway testnet ML-DSA-87 key from a file written by <span className="hash">ebb account export-demo-key</span>. Never use a key that guards real funds,
                and never your wallet's key.
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-mist">
                <li>Kept in memory only and wiped when you forget it or leave the page.</li>
                <li>Refused unless it matches the key registered on chain for its address.</li>
              </ul>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                id="demo-key-file"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="btn btn-ghost mt-2.5 w-full border-warn/50"
              >
                <FileKey2 className="size-4" aria-hidden />
                Demo signer (local test key)
              </button>
            </div>
            {error && <p className="mt-3 text-[12.5px] text-bad" role="alert">{error}</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
