import { useCallback, useRef, useState } from "react";
import { createPublicClient, http } from "viem";
import { useIsMock } from "../data/hooks";
import { connectQorexSigner, forgetSigner, loadDemoSigner, qorexCanSign, useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import { shortHex } from "../lib/format";
import { openSignerModal, setSignerModal, useSignerModal } from "../lib/signerModal";
import { ebbChain } from "../wallet/chain";
import { Modal, Spinner } from "./ui";

/** Header chip: who signs with ML-DSA-87 (relay mode only). */
export function SignerChip() {
  const mock = useIsMock();
  const cfg = useEbb((s) => s.config);
  const info = useSignerInfo();
  if (mock !== false || !cfg) return null;
  const demo = info?.kind === "demo";
  return (
    <button
      type="button"
      onClick={openSignerModal}
      data-explain="signer"
      className={`chip ${demo ? "!bg-warn-bg !text-warn" : info ? "" : "!text-fg"}`}
      data-tip={info ? `${info.label}\n${shortHex(info.address, 8, 6)}` : "Signs orders, cancels and withdrawals"}
      data-tip-pos="right"
    >
      <span className={`dot ${info ? (demo ? "!bg-warn" : "") : "!bg-transparent ring-[1.5px] ring-mut ring-inset"}`} aria-hidden />
      {info ? (demo ? "Demo key" : "QoreX") : "No signer"}
    </button>
  );
}

/** Choose the ML-DSA-87 signer: QoreX, or a throwaway testnet demo key loaded from a file. */
export function SignerModal() {
  const open = useSignerModal();
  const cfg = useEbb((s) => s.config);
  const info = useSignerInfo();
  const [busy, setBusy] = useState<null | "qorex" | "demo">(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const close = useCallback(() => {
    setSignerModal(false);
    setError(null);
  }, []);

  if (!cfg) return null;

  const run = async (kind: "qorex" | "demo", fn: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    void run("demo", async () => {
      const text = await f.text();
      const publicClient = createPublicClient({ chain: ebbChain, transport: http(cfg.rpc || ebbChain.rpcUrls.default.http[0]) });
      await loadDemoSigner(text, { cosmosChainId: cfg.cosmosChainId, chainId: cfg.chainId, publicClient });
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  const qorex = qorexCanSign();

  return (
    <Modal open={open} onClose={close} title="Signer" width={420}>
      {info && (
        <div className="well mb-3 flex items-center justify-between gap-3 px-4 py-3">
          <span className="min-w-0">
            <span className="block font-bold">{info.kind === "demo" ? "Demo key" : "QoreX"}</span>
            <span className="mono text-[12px] text-mut">{shortHex(info.address, 8, 6)}</span>
          </span>
          <button type="button" className="btn h-9" onClick={() => forgetSigner()}>
            Forget
          </button>
        </div>
      )}
      <div className="space-y-2">
        <button
          type="button"
          data-autofocus
          className="btn btn-lime h-[52px] w-full text-[16px]"
          disabled={!qorex || !!busy}
          onClick={() => run("qorex", () => connectQorexSigner(cfg.cosmosChainId))}
        >
          {busy === "qorex" && <Spinner />}
          QoreX
        </button>
        {!qorex && <p className="mono px-1 text-[12px] text-dim">QoreX 0.4.0+ not found</p>}
        <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" id="demo-key-file" onChange={(e) => onFile(e.target.files?.[0])} />
        <button type="button" disabled={!!busy} onClick={() => fileRef.current?.click()} className="btn h-[52px] w-full text-[16px]">
          {busy === "demo" && <Spinner />}
          Demo key file
        </button>
        <p
          className="mono px-1 text-[12px] text-warn"
          data-tip={"From `ebb account export-demo-key`.\nMemory only, wiped on Forget or close.\nRefused unless it matches the on-chain key.\nNever a key that guards real funds."}
          data-tip-pos="left"
        >
          Testnet only · throwaway key
        </p>
      </div>
      {error && (
        <p className="mono mt-3 rounded-xl bg-bad-bg px-3 py-2 text-[12px] text-bad [overflow-wrap:anywhere]" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
