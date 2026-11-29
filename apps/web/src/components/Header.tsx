import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState } from "react";
import { POPOVER, useDismiss } from "../lib/useDismiss";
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
    <header className="neatline sticky top-0 z-30 bg-paper">
      <div className="mx-auto flex h-16 max-w-[1520px] items-center gap-6 px-4 sm:px-6 lg:px-8">
        <a href="#/trade" className="shrink-0" aria-label="Ebb, go to Trade">
          <Wordmark />
        </a>
        <nav aria-label="Main" className="hidden h-full min-w-0 lg:block">
          <ul className="flex h-full items-stretch gap-5">
            {ROUTES.map((r) => (
              <li key={r.id} className="flex">
                <a
                  href={`#/${r.id}`}
                  aria-current={route === r.id ? "page" : undefined}
                  className="relative inline-flex items-center whitespace-nowrap pt-1 text-[14.5px] font-semibold text-ink-2 hover:text-ink aria-[current=page]:text-ink aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-[3px] aria-[current=page]:after:bg-ink"
                >
                  {r.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <SourceMark />
          <Network />
          <SignerMenu />
          <KeyBadge />
          <Connect />
        </div>
      </div>
      <nav aria-label="Main" className="border-t border-rule lg:hidden">
        <ul className="flex gap-4 overflow-x-auto px-4">
          {ROUTES.map((r) => (
            <li key={r.id}>
              <a
                href={`#/${r.id}`}
                aria-current={route === r.id ? "page" : undefined}
                className="inline-flex h-11 items-center whitespace-nowrap pt-0.5 text-[14px] font-semibold text-ink-2 aria-[current=page]:text-ink aria-[current=page]:underline aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-[6px]"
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
function SourceMark() {
  const sourceMock = useIsMock();
  const simulated = useEbb((s) => !!s.simulatedOnScreen);
  if (sourceMock === null) return null;
  const mock = sourceMock || simulated;
  return mock ? (
    <span
      className="inline-flex h-8 items-center whitespace-nowrap border border-ochre bg-amber px-2.5 pt-0.5 text-[13px] font-bold text-ochre"
      title="Simulated in your browser. No relay or chain is behind this data."
    >
      Mock data
    </span>
  ) : (
    <span className="hidden items-center gap-1.5 whitespace-nowrap text-[13px] font-bold text-fix sm:inline-flex" title="Data from the relay and QoreChain testnet">
      <span className="size-2 bg-fix" aria-hidden />
      Live
    </span>
  );
}

function Network() {
  const cfg = useEbb((s) => s.config);
  const block = useEbb((s) => s.market?.block ?? s.window?.currentBlock ?? null);
  return (
    <div
      className="hidden border-l border-rule pl-3 text-[12px] leading-[1.35] text-ink-2 md:block"
      title={`Cosmos chain ${cfg?.cosmosChainId ?? "qorechain-diana"}, EVM chain id ${cfg?.chainId ?? 9800}`}
    >
      <p className="font-semibold text-ink">{cfg?.cosmosChainId ?? "qorechain-diana"}</p>
      <p className="whitespace-nowrap">
        chain <span className="fig">{cfg?.chainId ?? 9800}</span>
        {block !== null && (
          <span className="hidden xl:inline">
            , block <span className="fig">{block.toLocaleString("en-US")}</span>
          </span>
        )}
      </p>
    </div>
  );
}

const proven = (s: PqcKeyStatus | null) => !!s && s.registered && s.algorithmId === 1 && s.possessionProven && s.pubkeyLength === 2592;

function KeyBadge() {
  const { address } = useMaker();
  const { status, loading } = useKeyStatus(address);
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, setOpen);

  if (!address) return null;
  if (loading && !status)
    return (
      <span className="inline-flex h-9 items-center gap-2 text-[13px] text-ink-2">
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
        className={`btn h-9 min-h-9 px-3 text-[13px] ${ok ? "btn-quiet" : "border-ochre bg-amber text-ochre"}`}
      >
        {ok && (
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
            <path d="M2 6.5 L5 9 L10 3" fill="none" stroke="var(--color-fix)" strokeWidth="2" />
          </svg>
        )}
        {ok ? "ML-DSA-87 key" : status?.registered ? "Key not proven" : "No PQC key"}
      </button>
      {open && (
        <div className={`${POPOVER} w-[360px]`}>
          {ok ? (
            <>
              <p className="sub">Post-quantum key registered</p>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-y border-rule py-2 text-ink-2">
                <dt>Algorithm</dt>
                <dd className="text-ink">ML-DSA-87 (id 1)</dd>
                <dt>Public key</dt>
                <dd className="text-ink">
                  <span className="fig">{status?.pubkeyLength?.toLocaleString("en-US")}</span> bytes
                </dd>
                <dt>Possession</dt>
                <dd className="font-semibold text-fix">Proven on chain</dd>
                {status?.keyHash && (
                  <>
                    <dt>Key hash</dt>
                    <dd className="hash text-ink">{shortHex(status.keyHash, 8, 6)}</dd>
                  </>
                )}
              </dl>
              <p className="mt-2 text-ink-2">
                The contract checks every order, cancel and withdrawal you sign against this key, read from <span className="hash text-ink">pqcKeyStatus</span> in
                the same block. Raising your epoch on the Vault page cancels all your open orders for good.
              </p>
            </>
          ) : (
            <>
              <p className="sub">{status?.registered ? "Your key isn't proven yet" : "This account has no ML-DSA-87 key"}</p>
              <p className="mt-1 text-ink-2">
                The contract would refuse its orders with <span className="hash text-red">PqcKeyNotProven</span>. To fix it:
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-2 marker:font-serif marker:text-ink-3">
                <li>
                  In QoreX, use a <span className="text-ink">coin-60 (Ethereum)</span> account on testnet.
                </li>
                <li>Send one small native transfer from it. Its first transaction registers the key.</li>
                <li>
                  If it still says unproven, choose <span className="text-ink">Repair</span> or <span className="text-ink">Rotate post-quantum key</span> in QoreX.
                </li>
              </ol>
            </>
          )}
        </div>
      )}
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
              Switch to QoreChain testnet
            </button>
          );
        if (account)
          return (
            <button type="button" onClick={openAccountModal} className="btn btn-quiet h-9 min-h-9 px-3">
              <span className="hash">{shortHex(account.address, 6, 4)}</span>
            </button>
          );
        return (
          <div className="flex items-center gap-3">
            {isDemo && address && (
              <span className="hidden whitespace-nowrap text-[12.5px] text-ink-2 2xl:inline" title="Mock mode acts as this demo maker until you connect a wallet">
                Demo maker <span className="hash text-ink">{shortHex(address, 6, 4)}</span>
              </span>
            )}
            <button type="button" onClick={openConnectModal} className="btn btn-primary h-9 min-h-9 px-3.5">
              Connect wallet
            </button>
          </div>
        );
      }}
    </ConnectButton.Custom>
  );
}
