import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConfirmSign } from "../data/EbbClient";
import { useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import { signedPrefix } from "../lib/ebb";
import { MessageBlock, TxLink } from "./ui";

// ------------------------------------------------------------------ toasts

interface Toast {
  id: number;
  tone: "ok" | "bad" | "info";
  title: string;
  body?: string;
  txHash?: string;
}

interface FeedbackCtx {
  toast: (t: Omit<Toast, "id">) => void;
  confirmSign: ConfirmSign;
}

const Ctx = createContext<FeedbackCtx | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useFeedback(): FeedbackCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useFeedback outside FeedbackProvider");
  return c;
}

interface Pending {
  data: string;
  title: string;
  resolve: (ok: boolean) => void;
}

const TOAST_RULE: Record<Toast["tone"], string> = {
  ok: "shadow-[inset_3px_0_0_var(--color-lime)]",
  bad: "shadow-[inset_3px_0_0_var(--color-bad)]",
  info: "shadow-[inset_3px_0_0_var(--color-mut)]",
};

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const seq = useRef(0);
  const mock = useEbb((s) => s.config?.mock ?? true);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++seq.current;
    setToasts((xs) => [...xs.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), 6500);
  }, []);

  const confirmSign = useCallback<ConfirmSign>(
    (data, title) => new Promise<boolean>((resolve) => setPending({ data, title, resolve })),
    [],
  );

  const value = useMemo(() => ({ toast, confirmSign }), [toast, confirmSign]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <SignDialog
        pending={pending}
        onClose={(ok) => {
          pending?.resolve(ok);
          setPending(null);
        }}
      />
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className={`pointer-events-auto flex items-start gap-3 rounded-2xl bg-s2 py-3 pl-4 pr-2 ${TOAST_RULE[t.tone]}`}
            >
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold">{t.title}</p>
                {t.body && <p className="mono mt-0.5 text-[12px] text-mut [overflow-wrap:anywhere]">{t.body}</p>}
                {t.txHash && !mock && <TxLink hash={t.txHash} className="mt-1 text-[12px]" />}
              </div>
              <button
                type="button"
                onClick={() => setToasts((xs) => xs.filter((x) => x.id !== t.id))}
                className="-my-1 grid size-9 shrink-0 place-items-center rounded-[10px] text-dim hover:text-fg"
                aria-label="Dismiss"
              >
                <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
                  <path d="M2 2 L10 10 M10 2 L2 10" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}

// ------------------------------------------------------------------ sign dialog

function SignDialog({ pending, onClose }: { pending: Pending | null; onClose: (ok: boolean) => void }) {
  const cosmos = useEbb((s) => s.config?.cosmosChainId ?? "qorechain-diana");
  const signer = useSignerInfo();
  const demo = signer?.kind === "demo";
  const mockSrc = useEbb((s) => s.config?.mock ?? false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pending) return;
    const prev = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [pending, onClose]);

  return (
    <AnimatePresence>
      {pending && (
        <motion.div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="sign-title" className="w-full max-w-[520px] rounded-[24px] bg-s1 p-6">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="sign-title" className="text-[22px] font-extrabold tracking-[-0.03em]">
                {pending.title}
              </h2>
              <span className="mono text-[12px] text-dim" data-tip={"The exact bytes signed. The contract rebuilds them\nand checks the 4,627-byte signature with pqcVerify."} data-tip-pos="right">
                ML-DSA-87 · {mockSrc ? "mock signer" : demo ? "demo key" : "QoreX"}
              </span>
            </div>
            <MessageBlock className="mt-4" prefix={signedPrefix(cosmos)} data={pending.data} />
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" className="btn h-[52px] text-[16px]" onClick={() => onClose(false)}>
                Cancel
              </button>
              <button ref={confirmRef} type="button" className="btn btn-lime h-[52px] text-[16px]" onClick={() => onClose(true)}>
                Sign
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
