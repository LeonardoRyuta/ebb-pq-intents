import { useConnectModal } from "@rainbow-me/rainbowkit";
import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import { isAddress } from "viem";
import { useFeedback } from "../components/feedback";
import { Chips, Skeleton, Spinner, TokenIcon, TokenPill } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useBalances, useIsMock, useMaker } from "../data/hooks";
import { useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import type { Address, Balances, TokenSymbol } from "../data/types";
import { fmtAmount, safeParseUnits, shortHex } from "../lib/format";
import { openSignerModal } from "../lib/signerModal";
import { DECIMALS } from "../lib/tokens";

const TOKENS: TokenSymbol[] = ["qUSD", "qETH"];
const FAUCET: Record<TokenSymbol, bigint> = { qUSD: 10_000n * 10n ** 6n, qETH: 5n * 10n ** 18n };
const frac = (t: TokenSymbol) => (t === "qETH" ? 4 : 2);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const bigSize = (s: string) => (s.length > 10 ? "text-[44px]" : s.length > 8 ? "text-[56px]" : "text-[56px] sm:text-[68px]");

export function VaultScreen() {
  const { address } = useMaker();
  const { data, error, refresh } = useBalances(address);
  const mock = useIsMock();
  const signer = useSignerInfo();
  const { openConnectModal } = useConnectModal();

  if (!address)
    return (
      <div className="mx-auto w-full max-w-[520px] pt-10 2xl:pt-[72px]">
        <h1 className="mb-4 text-[30px] font-extrabold tracking-[-0.04em]">Vault</h1>
        <div className="card">
          <button type="button" className="btn-go" onClick={() => (mock === false && !signer ? openSignerModal() : openConnectModal?.())}>
            {mock === false && !signer ? "Choose signer" : "Connect"}
          </button>
        </div>
      </div>
    );

  return (
    <div className="mx-auto w-full max-w-[520px] pt-10 2xl:pt-[72px]">
      <h1 className="mb-4 text-[30px] font-extrabold tracking-[-0.04em]">Vault</h1>
      <div className="grid grid-cols-2 gap-2.5">
        {TOKENS.map((t) => (
          <BalanceTile key={t} token={t} owner={address} data={data} onMinted={refresh} />
        ))}
      </div>
      {error && <p className="mono mt-3 rounded-xl bg-bad-bg px-3 py-2 text-[12px] text-bad">{error}</p>}
      <MoveCard owner={address} data={data} onDone={refresh} />
      <CancelAll owner={address} data={data} onDone={refresh} />
    </div>
  );
}

function BalanceTile({ token, owner, data, onMinted }: { token: TokenSymbol; owner: Address; data: Balances | null; onMinted: () => void }) {
  const { toast } = useFeedback();
  const [minting, setMinting] = useState(false);
  const mint = async () => {
    setMinting(true);
    try {
      const r = await ebb.mint(owner, token, FAUCET[token]);
      toast({ tone: "ok", title: `+${fmtAmount(FAUCET[token], DECIMALS[token], 0)} ${token}`, body: "Test tokens in wallet", txHash: r.txHash });
      onMinted();
    } catch (e) {
      toast({ tone: "bad", title: "Mint failed", body: errMsg(e) });
    } finally {
      setMinting(false);
    }
  };
  const b = data?.tokens[token];
  return (
    <div className="rounded-[22px] bg-s1 p-5" data-explain="vault-tile">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-[16px] font-bold">
          <TokenIcon token={token} size={26} />
          {token}
        </span>
        <button
          type="button"
          onClick={mint}
          disabled={minting}
          className="grid size-8 place-items-center rounded-[10px] bg-s3 text-mut hover:bg-s4 hover:text-fg disabled:opacity-50"
          aria-label={`Mint test ${token}`}
          data-explain="mint"
          data-tip={`Mint ${fmtAmount(FAUCET[token], DECIMALS[token], 0)} test ${token}`}
          data-tip-pos="right"
        >
          {minting ? <Spinner className="size-3.5" /> : <Plus className="size-4" strokeWidth={2.5} />}
        </button>
      </div>
      {b ? (
        <>
          <p className="big mt-4 truncate text-[40px]" title={`In vault: ${fmtAmount(b.internal, DECIMALS[token], frac(token))} ${token}`}>
            {fmtAmount(b.internal, DECIMALS[token], token === "qETH" ? 3 : 2)}
          </p>
          <p className="mono mt-1.5 text-[12px] text-dim">wallet {fmtAmount(b.wallet, DECIMALS[token], token === "qETH" ? 3 : 2)}</p>
        </>
      ) : (
        <>
          <Skeleton className="mt-4 h-10 w-32 !bg-s2" />
          <Skeleton className="mt-2 h-4 w-24 !bg-s2" />
        </>
      )}
    </div>
  );
}

function MoveCard({ owner, data, onDone }: { owner: Address; data: Balances | null; onDone: () => void }) {
  const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
  const [token, setToken] = useState<TokenSymbol>(() => {
    const q = new URLSearchParams(window.location.search).get("deposit");
    return q === "qETH" || q === "qUSD" ? q : "qUSD";
  });
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [toOpen, setToOpen] = useState(false);
  const [step, setStep] = useState<null | "approving" | "depositing" | "signing">(null);
  const { toast, confirmSign } = useFeedback();

  const dep = tab === "deposit";
  const amt = safeParseUnits(amount, DECIMALS[token]);
  const t = data?.tokens[token];
  const bal = (dep ? t?.wallet : t?.internal) ?? 0n;
  const needsApprove = dep && (t?.allowance ?? 0n) < (amt || 1n);
  const toErr = !dep && to !== "" && !isAddress(to);
  const problem = !amt || amt === 0n ? "Enter an amount" : amt > bal ? `Max ${fmtAmount(bal, DECIMALS[token], frac(token))}` : toErr ? "Check address" : null;

  const go = async () => {
    if (!amt || problem) return;
    try {
      if (dep) {
        setStep(needsApprove ? "approving" : "depositing");
        const r = await ebb.deposit(owner, token, amt, (s) => {
          if (s === "approve") setStep("depositing");
        });
        toast({ tone: "ok", title: `Deposited ${amount} ${token}`, txHash: r.txHash });
      } else {
        setStep("signing");
        const dest = ((to || owner) as string).toLowerCase() as Address;
        const r = await ebb.withdraw(owner, token, amt, dest, confirmSign);
        toast({ tone: "ok", title: `Withdrew ${amount} ${token}`, body: "ML-DSA-87 · relayed", txHash: r.txHash });
      }
      setAmount("");
      onDone();
    } catch (e) {
      if (!(e instanceof UserRejected)) toast({ tone: "bad", title: dep ? "Deposit failed" : "Withdrawal failed", body: errMsg(e) });
    } finally {
      setStep(null);
    }
  };

  const label =
    step === "approving" ? "Approving…" : step === "depositing" ? "Depositing…" : step === "signing" ? "Signing…" : amount === "" ? (dep ? "Deposit" : "Withdraw") : (problem ?? (dep ? (needsApprove ? "Approve and deposit" : "Deposit") : "Sign withdrawal"));

  return (
    <div className="card mt-2.5" data-explain="move">
      <Chips
        label="Action"
        value={tab}
        onChange={(v) => {
          setTab(v);
          setAmount("");
        }}
        options={[
          { value: "deposit", label: "Deposit" },
          { value: "withdraw", label: "Withdraw" },
        ]}
        className="rounded-[14px] bg-bg p-[5px] [&>button:not([aria-checked=true])]:!bg-transparent"
      />
      <div className="lab mt-6 flex items-center justify-between">
        <label htmlFor="vault-amt">{dep ? "From wallet" : "From vault"}</label>
        <button
          type="button"
          className="mono text-[13px] font-normal text-dim hover:text-mut"
          onClick={() => setAmount(fmtAmount(bal, DECIMALS[token], frac(token)).replace(/,/g, ""))}
          data-tip="Use max"
          data-tip-pos="right"
        >
          {fmtAmount(bal, DECIMALS[token], token === "qETH" ? 3 : 2)} {token}
        </button>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <input
          id="vault-amt"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={amount}
          placeholder="0"
          onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
          className={`big min-w-0 flex-1 bg-transparent outline-none ${bigSize(amount)}`}
        />
        <TokenPill token={token} onSwitch={() => setToken(token === "qUSD" ? "qETH" : "qUSD")} />
      </div>
      {!dep && (
        <>
          <button
            type="button"
            onClick={() => setToOpen((v) => !v)}
            aria-expanded={toOpen}
            className="mt-5 flex w-full items-center justify-between px-1 font-semibold text-mut hover:text-fg"
          >
            To
            <span className="flex items-center gap-2.5 font-medium text-dim">
              <span className="mono text-[13px]">{to && isAddress(to) ? shortHex(to, 6, 4) : "you"}</span>
              <ChevronDown className={`size-3.5 transition-transform ${toOpen ? "rotate-180" : ""}`} strokeWidth={2.5} />
            </span>
          </button>
          {toOpen && (
            <span className="field rise mt-2.5" data-invalid={toErr}>
              <input
                aria-label="Withdraw to"
                value={to}
                onChange={(e) => setTo(e.target.value.trim())}
                placeholder={shortHex(owner, 10, 6)}
                autoComplete="off"
                spellCheck={false}
                className="mono min-w-0 flex-1 bg-transparent text-[13px] outline-none"
              />
            </span>
          )}
        </>
      )}
      <button type="button" className="btn-go mt-5" disabled={!!step || !!problem} onClick={go}>
        {step && <Spinner className="size-5" />}
        {label}
      </button>
      <p className="mono mt-3 text-center text-[12px] text-dim">{dep ? "ECDSA · approve + deposit" : "ML-DSA-87 · relayed"}</p>
    </div>
  );
}

/** Raise the epoch: every order signed under the old one stops filling. Quiet, with a one-line confirm. */
function CancelAll({ owner, data, onDone }: { owner: Address; data: Balances | null; onDone: () => void }) {
  const orders = useEbb((s) => s.orders);
  const { toast, confirmSign } = useFeedback();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const open = [...orders.values()].filter((r) => r.order.maker === owner && (r.status === "open" || r.status === "partial")).length;

  const bump = async () => {
    setBusy(true);
    try {
      const r = await ebb.bumpEpoch(owner, confirmSign);
      toast({ tone: "ok", title: "All orders cancelled", body: `epoch ${r.epoch}`, txHash: r.txHash });
      setConfirm(false);
      onDone();
    } catch (err) {
      if (!(err instanceof UserRejected)) toast({ tone: "bad", title: "Not cancelled", body: errMsg(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-5 flex min-h-10 items-center justify-center gap-3 text-[14px]" data-explain="cancel-all">
      {confirm ? (
        <>
          <span className="font-semibold text-mut">
            Cancel {open} open order{open === 1 ? "" : "s"}, and any signed copies?
          </span>
          <button type="button" className="btn h-9 !bg-bad-bg !text-bad" onClick={bump} disabled={busy}>
            {busy && <Spinner className="size-3.5" />}
            Confirm
          </button>
          <button type="button" className="btn h-9 bg-transparent text-mut" onClick={() => setConfirm(false)} disabled={busy}>
            Back
          </button>
        </>
      ) : (
        <button
          type="button"
          className="font-semibold text-dim hover:text-fg"
          onClick={() => setConfirm(true)}
          data-tip={`Raises your epoch${data ? ` (now ${data.epoch})` : ""}.\nEvery order signed before stops filling.\nNever goes back down.`}
        >
          Cancel all orders
        </button>
      )}
    </div>
  );
}
