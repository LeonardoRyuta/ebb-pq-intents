import { AnimatePresence, motion } from "motion/react";
import { CircleAlert, CircleCheck, ShieldCheck, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConfirmSign } from "../data/EbbClient";
import { useEbb } from "../data/store";
import { signedPrefix } from "../lib/messages";
import { pulseFrom } from "../lib/pulse";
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

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const seq = useRef(0);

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
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="pointer-events-auto flex items-start gap-3 rounded-xl border border-line-strong bg-deep/95 px-4 py-3 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.7)] backdrop-blur"
            >
              {t.tone === "ok" ? (
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
              ) : t.tone === "bad" ? (
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
              ) : (
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-moon" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foam">{t.title}</p>
                {t.body && <p className="mt-0.5 text-[13px] text-mist">{t.body}</p>}
                {t.txHash && <TxLink hash={t.txHash} className="mt-1 text-xs" />}
              </div>
              <button
                type="button"
                onClick={() => setToasts((xs) => xs.filter((x) => x.id !== t.id))}
                className="-m-2 grid size-9 place-items-center rounded-md text-haze hover:text-foam"
                aria-label="Dismiss"
              >
                <X className="size-4" aria-hidden />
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
          className="fixed inset-0 z-40 grid place-items-center bg-abyss/70 p-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose(false);
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sign-title"
            className="panel w-full max-w-[680px] overflow-hidden"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
          >
            <div className="border-b border-line px-6 py-4">
              <h2 id="sign-title" className="text-lg font-semibold tracking-[-0.015em]">
                {pending.title}
              </h2>
              <p className="mt-1 text-sm text-mist">
                QoreX will show this exact text and sign it with your ML-DSA-87 key. Nothing else is signed.
              </p>
            </div>
            <div className="px-6 py-5">
              <MessageBlock prefix={signedPrefix(cosmos)} data={pending.data} />
              <p className="mt-3 text-[13px] text-mist">
                The grey line is the domain prefix QoreX adds. The contract rebuilds the same bytes on chain and checks them
                with <span className="hash text-foam">pqcVerify</span> against your registered key.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-line bg-abyss/40 px-6 py-4">
              <button type="button" className="btn btn-ghost" onClick={() => onClose(false)}>
                Not now
              </button>
              <button
                ref={confirmRef}
                type="button"
                className="btn btn-primary"
                onClick={(e) => {
                  pulseFrom(e.currentTarget, "sign");
                  onClose(true);
                }}
              >
                <ShieldCheck className="size-4" aria-hidden />
                Sign with QoreX
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
