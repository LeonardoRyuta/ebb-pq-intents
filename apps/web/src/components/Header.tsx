import { ConnectButton } from "@rainbow-me/rainbowkit";
import { AnimatePresence, motion } from "motion/react";
import { ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useIsMock, useKeyStatus, useMaker } from "../data/hooks";
import { SignerMenu } from "./SignerMenu";
import { useEbb } from "../data/store";
import type { PqcKeyStatus } from "../data/types";
import { shortHex } from "../lib/format";
import { Spinner } from "./ui";
import { Wordmark } from "./Wordmark";
import { ROUTES, type Route } from "../routes";


export function Header({ route }: { route: Route }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line/80 bg-abyss/75 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1520px] items-center gap-5 px-4 sm:px-6 lg:px-8">
        <a href="#/trade" className="shrink-0 rounded-md" aria-label="Ebb home">
          <Wordmark />
        </a>
        <nav aria-label="Main" className="hidden min-w-0 lg:block">
          <ul className="flex items-center gap-1">
            {ROUTES.map((r) => (
              <li key={r.id}>
                <a
                  href={`#/${r.id}`}
                  aria-current={route === r.id ? "page" : undefined}
                  className="relative inline-flex h-10 items-center whitespace-nowrap rounded-md px-2.5 text-[14px] font-medium text-mist transition-colors hover:text-foam aria-[current=page]:text-foam"
                >
                  {r.label}
                  {route === r.id && (
                    <motion.span
                      layoutId="nav-underline"
                      className="absolute inset-x-2.5 -bottom-[13px] h-[2px] rounded-full bg-moon"
                      transition={{ type: "spring", stiffness: 500, damping: 40 }}
                    />
                  )}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <SourcePill />
          <NetworkPill />
          <SignerMenu />
          <KeyBadge />
          <Connect />
        </div>
      </div>
      <nav aria-label="Main" className="border-t border-line/60 lg:hidden">
        <ul className="flex gap-1 overflow-x-auto px-3">
          {ROUTES.map((r) => (
            <li key={r.id}>
              <a
                href={`#/${r.id}`}
                aria-current={route === r.id ? "page" : undefined}
                className="inline-flex h-11 items-center whitespace-nowrap px-3 text-sm font-medium text-mist aria-[current=page]:text-moon"
              >
                {r.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

/** Always visible while mock data is on screen, at every width: mock data must never pass for real. */
function SourcePill() {
  const sourceMock = useIsMock();
  const simulated = useEbb((s) => !!s.simulatedOnScreen);
  if (sourceMock === null) return null;
  const mock = sourceMock || simulated;
  return mock ? (
    <span
      className="inline-flex h-7 items-center rounded-full border border-warn/45 bg-warn-soft px-2.5 text-[12px] font-semibold text-warn"
      title="Simulated in your browser. No relay or chain is behind this data."
    >
      mock data
    </span>
  ) : (
    <span
      className="hidden h-7 items-center rounded-full border border-ok/35 bg-ok-soft px-2.5 text-[12px] font-semibold text-ok sm:inline-flex"
      title="Live: relay and QoreChain testnet"
    >
      live
    </span>
  );
}

function NetworkPill() {
  const cfg = useEbb((s) => s.config);
  const block = useEbb((s) => s.market?.block ?? s.window?.currentBlock ?? null);
  return (
    <div
      className="hidden h-9 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-deep/80 px-3 text-[13px] text-mist md:inline-flex"
      title={`Cosmos chain ${cfg?.cosmosChainId ?? "qorechain-diana"}, EVM chain id ${cfg?.chainId ?? 9800}`}
    >
      <span className="relative flex size-2">
        <span className="absolute inset-0 animate-ping rounded-full bg-ok/60 motion-reduce:animate-none" />
        <span className="relative size-2 rounded-full bg-ok" />
      </span>
      <span className="hash text-foam">{cfg?.cosmosChainId ?? "qorechain-diana"}</span>
      <span className="text-haze">·</span>
      <span className="hash">{cfg?.chainId ?? 9800}</span>
      {block !== null && <span className="hash hidden text-haze 2xl:inline">#{block.toLocaleString("en-US")}</span>}
    </div>
  );
}

const proven = (s: PqcKeyStatus | null) => !!s && s.registered && s.algorithmId === 1 && s.possessionProven && s.pubkeyLength === 2592;

function KeyBadge() {
  const { address } = useMaker();
  const { status, loading } = useKeyStatus(address);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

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

  if (!address) return null;
  if (loading && !status)
    return (
      <span className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-3 text-[13px] text-mist">
        <Spinner className="size-3.5" /> Checking key
      </span>
    );

  const ok = proven(status);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors ${
          ok ? "border-ok/35 bg-ok-soft text-ok hover:border-ok/60" : "border-warn/40 bg-warn-soft text-warn hover:border-warn/70"
        }`}
      >
        {ok ? <ShieldCheck className="size-4" aria-hidden /> : <ShieldAlert className="size-4" aria-hidden />}
        <span className="hash">{ok ? "ML-DSA-87 ✓" : status?.registered ? "Key not proven" : "No PQC key"}</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
            className="panel absolute right-0 top-11 z-40 w-[340px] origin-top-right bg-deep p-4 text-[13px] shadow-[0_20px_50px_-20px_rgb(0_0_0/0.8)]"
          >
            {ok ? (
              <>
                <p className="font-semibold text-foam">Post-quantum key registered</p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-mist">
                  <dt>Algorithm</dt>
                  <dd className="hash text-foam">ML-DSA-87 (id 1)</dd>
                  <dt>Public key</dt>
                  <dd className="hash text-foam">{status?.pubkeyLength} bytes</dd>
                  <dt>Possession</dt>
                  <dd className="text-ok">proven on chain</dd>
                  {status?.keyHash && (
                    <>
                      <dt>Key hash</dt>
                      <dd className="hash text-foam">{shortHex(status.keyHash, 8, 6)}</dd>
                    </>
                  )}
                </dl>
                <p className="mt-3 text-mist">
                  Every order, cancel and withdrawal you sign is checked against this key by <span className="hash">pqcKeyStatus</span>.
                  Raising your epoch on the Vault tab cancels every open order for good.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold text-foam">
                  {status?.registered ? "Your key isn't proven yet" : "This account has no ML-DSA-87 key yet"}
                </p>
                <p className="mt-1 text-mist">Orders from this account would be refused with <span className="hash text-warn">PqcKeyNotProven</span>. To fix it:</p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-mist marker:text-haze">
                  <li>Use a <span className="text-foam">coin-60 (Ethereum)</span> account in QoreX on testnet.</li>
                  <li>Send one small native transfer from it. Its first transaction registers the key.</li>
                  <li>If it still shows unproven, open QoreX and choose <span className="text-foam">Repair</span> or <span className="text-foam">Rotate post-quantum key</span>.</li>
                </ol>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Connect() {
  const { isDemo, address } = useMaker();
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
        if (!mounted) return <div className="h-9 w-32" aria-hidden />;
        if (account && chain?.unsupported)
          return (
            <button type="button" onClick={openChainModal} className="btn btn-danger h-9 min-h-9">
              Switch to QoreChain Testnet
            </button>
          );
        if (account)
          return (
            <button type="button" onClick={openAccountModal} className="btn btn-ghost h-9 min-h-9 px-3">
              <span className="size-2 rounded-full bg-ok" aria-hidden />
              <span className="hash">{shortHex(account.address, 6, 4)}</span>
            </button>
          );
        return (
          <div className="flex items-center gap-2">
            {isDemo && address && (
              <span
                className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-line-strong px-3 text-[13px] text-mist 2xl:inline-flex"
                title="Mock mode acts as this demo maker until you connect a wallet"
              >
                demo maker <span className="hash text-foam">{shortHex(address, 6, 4)}</span>
              </span>
            )}
            <button type="button" onClick={openConnectModal} className="btn btn-primary h-9 min-h-9 px-3.5">
              <Wallet className="size-4" aria-hidden />
              Connect
            </button>
          </div>
        );
      }}
    </ConnectButton.Custom>
  );
}
