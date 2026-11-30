import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState } from "react";
import { useIsMock, useKeyStatus, useMaker } from "../data/hooks";
import { useEbb } from "../data/store";
import type { PqcKeyStatus } from "../data/types";
import { shortHex } from "../lib/format";
import { POPOVER, useDismiss } from "../lib/useDismiss";
import { ROUTES, type Route } from "../routes";
import { ExplainButton } from "./ExplainLayer";
import { SignerChip } from "./SignerMenu";
import { Link } from "./ui";
import { Wordmark } from "./Wordmark";

export function Header({ route }: { route: Route }) {
  return (
    <header className="relative z-30 flex min-h-[72px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-8 lg:gap-x-10">
      <Link to="/" aria-label="Ebb, Trade" className="shrink-0">
        <Wordmark />
      </Link>
      <nav aria-label="Main" className="flex gap-1.5 rounded-[14px] bg-s1 p-[5px]">
        {ROUTES.map((r) => (
          <Link
            key={r.id}
            to={r.path}
            aria-current={route === r.id ? "page" : undefined}
            className="rounded-[10px] px-3.5 py-2 font-semibold text-mut hover:text-fg aria-[current=page]:bg-s3 aria-[current=page]:text-fg sm:px-[18px]"
          >
            {r.label}
          </Link>
        ))}
      </nav>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 sm:gap-3">
        <ExplainButton />
        <MockChip />
        <KeyChip />
        <NetworkChip />
        <SignerChip />
        <Connect />
      </div>
    </header>
  );
}

/** Always visible while mock data is on screen: mock data must never pass for real. */
function MockChip() {
  const sourceMock = useIsMock();
  const simulated = useEbb((s) => !!s.simulatedOnScreen);
  if (sourceMock === null || !(sourceMock || simulated)) return null;
  return (
    <span data-explain="mock" className="chip !bg-warn-bg font-bold !text-warn" data-tip={"Simulated in this browser.\nNo relay or chain behind it."}>
      <span className="dot !bg-warn" aria-hidden />
      Mock data
    </span>
  );
}

function NetworkChip() {
  const cfg = useEbb((s) => s.config);
  const mock = useIsMock();
  const block = useEbb((s) => s.market?.block ?? s.window?.currentBlock ?? null);
  const tip = [
    `${cfg?.cosmosChainId ?? "qorechain-diana"} · chain ${cfg?.chainId ?? 9800}`,
    block !== null ? `block ${block.toLocaleString("en-US")}${mock ? " (simulated)" : ""}` : "block …",
  ].join("\n");
  return (
    <span className="chip" data-tip={tip} tabIndex={0}>
      <span className={`dot ${mock ? "!bg-dim" : "blink-slow"}`} aria-hidden />
      <span className="hidden sm:inline">QoreChain testnet</span>
      <span className="sm:hidden">Testnet</span>
    </span>
  );
}

const proven = (s: PqcKeyStatus | null) => !!s && s.registered && s.algorithmId === 1 && s.possessionProven && s.pubkeyLength === 2592;

/** Shown only when the acting account has no proven ML-DSA-87 key: the contract would refuse its orders. */
function KeyChip() {
  const { address } = useMaker();
  const { status } = useKeyStatus(address);
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, setOpen);
  if (!address || !status || proven(status)) return null;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="chip !bg-warn-bg font-bold !text-warn">
        {status.registered ? "Key not proven" : "No PQC key"}
      </button>
      {open && (
        <div className={`${POPOVER} w-[320px]`}>
          <p className="font-bold">Fix in QoreX</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-mut marker:text-dim">
            <li>Coin-60 account on testnet</li>
            <li>Send one small native transfer</li>
            <li>Still unproven: Repair or Rotate key</li>
          </ol>
          <p className="mono mt-3 text-[12px] text-dim">PqcKeyNotProven</p>
        </div>
      )}
    </div>
  );
}

function Connect() {
  const { isDemo, address } = useMaker();
  const mock = useIsMock();
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
        if (!mounted) return <div className="h-10 w-28" aria-hidden />;
        if (account && chain?.unsupported)
          return (
            <button type="button" onClick={openChainModal} data-explain="wallet" className="chip !bg-bad-bg font-bold !text-bad">
              Wrong network
            </button>
          );
        if (account)
          return (
            <button type="button" onClick={openAccountModal} data-explain="wallet" className="chip mono !text-fg">
              {shortHex(account.address, 6, 4)}
            </button>
          );
        return (
          <button
            type="button"
            onClick={openConnectModal}
            data-explain="wallet"
            className="btn btn-light h-10 rounded-[12px] px-[22px] text-[15px]"
            data-tip={mock && isDemo && address ? `Acting as demo maker\n${shortHex(address, 6, 4)}` : undefined}
            data-tip-pos="right"
          >
            Connect
          </button>
        );
      }}
    </ConnectButton.Custom>
  );
}
