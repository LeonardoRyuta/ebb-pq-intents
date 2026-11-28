import { Check, Droplets, KeyRound, OctagonX, RefreshCw } from "lucide-react";
import { useState } from "react";
import { isAddress } from "viem";
import { AmountField, Segmented } from "../components/controls";
import { useFeedback } from "../components/feedback";
import { PanelHead, Skeleton, Spinner, TokenDot } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useBalances, useMaker } from "../data/hooks";
import { useEbb } from "../data/store";
import type { Address, DepositStep, TokenSymbol } from "../data/types";
import { fmtAmount, safeParseUnits, shortHex } from "../lib/format";
import { pulseFrom } from "../lib/pulse";
import { DECIMALS } from "../lib/tokens";

const TOKENS: TokenSymbol[] = ["qUSD", "qETH"];
const FAUCET: Record<TokenSymbol, bigint> = { qUSD: 10_000n * 10n ** 6n, qETH: 5n * 10n ** 18n };
const frac = (t: TokenSymbol) => (t === "qETH" ? 4 : 2);

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function VaultScreen() {
  const { address } = useMaker();
  const { data, error, refresh } = useBalances(address);
  const orders = useEbb((s) => s.orders);
  const { toast, confirmSign } = useFeedback();
  const [minting, setMinting] = useState<TokenSymbol | null>(null);
  const [bumping, setBumping] = useState(false);

  const myOpen = address ? [...orders.values()].filter((r) => r.order.maker === address && (r.status === "open" || r.status === "partial")).length : 0;

  if (!address)
    return (
      <div className="panel mx-auto mt-10 max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Connect to see your vault</h1>
        <p className="mt-2 text-sm text-mist">Use a coin-60 QoreX account on QoreChain testnet.</p>
      </div>
    );

  const mint = async (t: TokenSymbol) => {
    setMinting(t);
    try {
      const r = await ebb.mint(address, t, FAUCET[t]);
      toast({ tone: "ok", title: `Minted ${fmtAmount(FAUCET[t], DECIMALS[t], 0)} ${t}`, body: "Test tokens are in your wallet.", txHash: r.txHash });
      refresh();
    } catch (e) {
      toast({ tone: "bad", title: "Mint failed", body: errMsg(e) });
    } finally {
      setMinting(null);
    }
  };

  const bump = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    setBumping(true);
    try {
      const r = await ebb.bumpEpoch(address, confirmSign);
      pulseFrom(btn, "refuse");
      toast({ tone: "ok", title: "Every open order cancelled", body: `Epoch is now ${r.epoch}. Older signatures can't fill.`, txHash: r.txHash });
      refresh();
    } catch (err) {
      if (!(err instanceof UserRejected)) toast({ tone: "bad", title: "Cancel all failed", body: errMsg(err) });
    } finally {
      setBumping(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:gap-6">
      <div className="flex min-w-0 flex-col gap-5">
        <section className="panel" aria-labelledby="bal-h">
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div>
              <h1 id="bal-h" className="text-[22px] font-bold tracking-[-0.025em]">
                Vault
              </h1>
              <p className="mt-0.5 text-[13.5px] text-mist">Orders sell from your vault balance. Only your ML-DSA-87 key can move it out.</p>
            </div>
            <button type="button" onClick={refresh} className="btn btn-ghost h-9 min-h-9 w-9 px-0" aria-label="Refresh balances">
              <RefreshCw className="size-4" aria-hidden />
            </button>
          </div>
          {error && <p className="px-5 pt-3 text-sm text-bad">Couldn't read balances: {error}</p>}
          <div className="divide-y divide-line">
            <div className="hidden grid-cols-[1.2fr_1fr_1fr_auto] gap-4 px-5 py-2 text-[12.5px] text-mist sm:grid">
              <span>Token</span>
              <span className="text-right">In wallet</span>
              <span className="text-right">In vault</span>
              <span className="w-[150px]" />
            </div>
            {TOKENS.map((t) => (
              <div key={t} className="grid grid-cols-2 items-center gap-x-4 gap-y-2 px-5 py-3.5 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
                <div className="col-span-2 flex items-center gap-2.5 sm:col-span-1">
                  <TokenDot sym={t} className="size-6 text-[12px]" />
                  <div>
                    <p className="font-semibold">{t}</p>
                    <p className="text-[12px] text-haze">{t === "qUSD" ? "6 decimals" : "18 decimals"}</p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <p className="text-[12px] text-mist sm:hidden">In wallet</p>
                  {data ? <p className="num text-[15px]">{fmtAmount(data.tokens[t].wallet, DECIMALS[t], frac(t))}</p> : <Skeleton className="ml-auto h-5 w-24" />}
                </div>
                <div className="sm:text-right">
                  <p className="text-[12px] text-mist sm:hidden">In vault</p>
                  {data ? (
                    <p className="num text-[17px] font-semibold text-foam">{fmtAmount(data.tokens[t].internal, DECIMALS[t], frac(t))}</p>
                  ) : (
                    <Skeleton className="ml-auto h-5 w-24" />
                  )}
                </div>
                <button type="button" className="btn btn-ghost col-span-2 h-9 min-h-9 w-full whitespace-nowrap px-3 sm:col-span-1 sm:w-[150px]" disabled={minting !== null} onClick={() => mint(t)}>
                  {minting === t ? <Spinner /> : <Droplets className="size-4" aria-hidden />}
                  Get test {t}
                </button>
              </div>
            ))}
          </div>
          {data && (
            <p className="num border-t border-line px-5 py-2.5 text-[12.5px] text-mist">
              Epoch <span className="text-foam">{data.epoch}</span> · withdraw nonce <span className="text-foam">{data.withdrawNonce.toString()}</span> ·{" "}
              {myOpen} open order{myOpen === 1 ? "" : "s"}
            </p>
          )}
        </section>

        <div className="grid gap-5 md:grid-cols-2">
          <DepositCard owner={address} wallet={data?.tokens} onDone={refresh} />
          <WithdrawCard owner={address} vault={data?.tokens} onDone={refresh} />
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        <section className="panel overflow-hidden border-bad/30" aria-labelledby="em-h">
          <div className="border-b border-bad/20 bg-bad-soft px-5 py-4">
            <h2 id="em-h" className="flex items-center gap-2 text-[16px] font-semibold text-foam">
              <OctagonX className="size-4.5 text-bad" aria-hidden />
              Emergency: cancel all
            </h2>
            <p className="mt-1 text-[13.5px] text-mist">
              One signature raises your epoch. Every order signed under the old epoch stops filling in the same block, including ones you
              can't see in this relay.
            </p>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <p className="text-[13px] text-mist">
              {myOpen > 0 ? (
                <>
                  <span className="num font-semibold text-foam">{myOpen}</span> open order{myOpen === 1 ? "" : "s"} would be cancelled.
                </>
              ) : (
                "No open orders right now. It still invalidates any signed order you've shared elsewhere."
              )}
            </p>
            <button type="button" className="btn btn-danger shrink-0" onClick={bump} disabled={bumping}>
              {bumping ? <Spinner /> : null}
              Cancel all orders
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="rot-h">
          <PanelHead title={<span id="rot-h">What a key rotation does to your orders</span>} />
          <div className="space-y-3 px-5 py-4 text-[13.5px] leading-relaxed text-mist">
            <p>
              The first fill of each order verifies your ML-DSA-87 signature and caches <span className="hash text-foam">keccak256(pubkey)</span> next to
              it. Later partial fills compare that hash with the key <span className="hash text-foam">pqcKeyStatus</span> reports in that block.
            </p>
            <p>
              Rotate your post-quantum key in QoreX and the hash no longer matches, so cached approvals and unfilled signatures stop working. That
              holds only while the old key stays unregistered: rotating back to it revives them.
            </p>
            <div className="flex items-start gap-3 rounded-[var(--radius-control)] border border-line bg-shoal/70 px-4 py-3">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-moon" aria-hidden />
              <p>
                For a permanent cancel-all, use <span className="text-foam">Cancel all orders</span> above: it raises your epoch, and an epoch never goes
                back down.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function DepositCard({ owner, wallet, onDone }: { owner: Address; wallet?: Record<TokenSymbol, { wallet: bigint; allowance: bigint }>; onDone: () => void }) {
  const [token, setToken] = useState<TokenSymbol>("qUSD");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<null | "approving" | "depositing">(null);
  const [done, setDone] = useState<DepositStep[]>([]);
  const { toast } = useFeedback();
  const amt = safeParseUnits(amount, DECIMALS[token]);
  const bal = wallet?.[token].wallet ?? 0n;
  const needsApprove = (wallet?.[token].allowance ?? 0n) < (amt || 1n);
  const err = amount && (!amt || amt === 0n) ? "Enter an amount above zero" : amt && amt > bal ? `Wallet holds ${fmtAmount(bal, DECIMALS[token], frac(token))} ${token}` : null;

  const go = async () => {
    if (!amt || err) return;
    setDone([]);
    setStep(needsApprove ? "approving" : "depositing");
    try {
      const r = await ebb.deposit(owner, token, amt, (s) => {
        setDone((d) => [...d, s]);
        if (s === "approve") setStep("depositing");
      });
      toast({ tone: "ok", title: `Deposited ${amount} ${token}`, body: "Ready to sell from the vault.", txHash: r.txHash });
      setAmount("");
      onDone();
    } catch (e) {
      toast({ tone: "bad", title: "Deposit failed", body: errMsg(e) });
    } finally {
      setStep(null);
    }
  };

  return (
    <section className="panel" aria-labelledby="dep-h">
      <PanelHead title={<span id="dep-h">Deposit</span>} sub="Two ECDSA txs from your own window" />
      <div className="space-y-3.5 px-5 py-4">
        <Segmented label="Token" hideLabel value={token} onChange={setToken} options={TOKENS.map((t) => ({ value: t, label: t }))} />
        <AmountField
          label="Amount"
          value={amount}
          onChange={setAmount}
          suffix={token}
          error={err}
          hint={
            <button type="button" className="text-mist underline decoration-line-strong underline-offset-4 hover:text-foam" onClick={() => setAmount(fmtAmount(bal, DECIMALS[token], frac(token)).replace(/,/g, ""))}>
              Max {fmtAmount(bal, DECIMALS[token], frac(token))}
            </button>
          }
        />
        <ol className="space-y-1.5 text-[13px]">
          {(["approve", "deposit"] as const).map((s, i) => {
            const isDone = done.includes(s);
            const active = (s === "approve" && step === "approving") || (s === "deposit" && step === "depositing");
            const skipped = s === "approve" && !needsApprove && !isDone;
            return (
              <li key={s} className={`flex items-center gap-2 ${skipped ? "text-haze" : "text-mist"}`}>
                <span className={`grid size-5 place-items-center rounded-full border text-[11px] ${isDone ? "border-ok/50 bg-ok-soft text-ok" : active ? "border-moon/60 text-moon" : "border-line-strong"}`}>
                  {isDone ? <Check className="size-3" aria-hidden /> : active ? <Spinner className="size-3" /> : i + 1}
                </span>
                {s === "approve" ? (skipped ? "Approve (already approved)" : `Approve ${token} for the settlement`) : "Deposit into your vault"}
              </li>
            );
          })}
        </ol>
        <button type="button" className="btn btn-primary w-full" disabled={!amt || !!err || !!step} onClick={go}>
          {step ? <Spinner /> : null}
          {step === "approving" ? "Approving…" : step === "depositing" ? "Depositing…" : needsApprove ? "Approve and deposit" : "Deposit"}
        </button>
        <p className="text-[12px] text-haze">
          Paid from your connected wallet and credited to {shortHex(owner)}, which needs a proven ML-DSA-87 key. QoreX opens a ten-minute window for each
          tx and asks for a second tap, because contract calls can't be simulated on QoreChain yet.
        </p>
      </div>
    </section>
  );
}

function WithdrawCard({ owner, vault, onDone }: { owner: Address; vault?: Record<TokenSymbol, { internal: bigint }>; onDone: () => void }) {
  const [token, setToken] = useState<TokenSymbol>("qUSD");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast, confirmSign } = useFeedback();
  const amt = safeParseUnits(amount, DECIMALS[token]);
  const bal = vault?.[token].internal ?? 0n;
  const dest = (to || owner) as Address;
  const err = amount && (!amt || amt === 0n) ? "Enter an amount above zero" : amt && amt > bal ? `Vault holds ${fmtAmount(bal, DECIMALS[token], frac(token))} ${token}` : null;
  const toErr = to && !isAddress(to) ? "Enter a 0x address" : null;

  const go = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!amt || err || toErr) return;
    const btn = e.currentTarget;
    setBusy(true);
    try {
      const r = await ebb.withdraw(owner, token, amt, dest.toLowerCase() as Address, confirmSign);
      pulseFrom(btn, "sign");
      toast({ tone: "ok", title: `Withdrew ${amount} ${token}`, body: "Signed with ML-DSA-87, relayed on chain.", txHash: r.txHash });
      setAmount("");
      onDone();
    } catch (err2) {
      if (!(err2 instanceof UserRejected)) toast({ tone: "bad", title: "Withdrawal failed", body: errMsg(err2) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="wd-h">
      <PanelHead title={<span id="wd-h">Withdraw</span>} sub="An ML-DSA-87 signature, relayed for you" />
      <div className="space-y-3.5 px-5 py-4">
        <Segmented label="Token" hideLabel value={token} onChange={setToken} options={TOKENS.map((t) => ({ value: t, label: t }))} />
        <AmountField
          label="Amount"
          value={amount}
          onChange={setAmount}
          suffix={token}
          error={err}
          hint={
            <button type="button" className="text-mist underline decoration-line-strong underline-offset-4 hover:text-foam" onClick={() => setAmount(fmtAmount(bal, DECIMALS[token], frac(token)).replace(/,/g, ""))}>
              Max {fmtAmount(bal, DECIMALS[token], frac(token))}
            </button>
          }
        />
        <label className="block">
          <span className="label mb-1.5 block">To</span>
          <span className="field flex h-11 items-center px-3" data-invalid={!!toErr}>
            <input
              value={to}
              onChange={(e) => setTo(e.target.value.trim())}
              placeholder={`${owner.slice(0, 10)}… (you)`}
              autoComplete="off"
              spellCheck={false}
              className="hash min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-haze"
            />
          </span>
          {toErr && <span className="mt-1 block text-[12.5px] text-bad">{toErr}</span>}
        </label>
        <button type="button" className="btn btn-primary w-full" disabled={!amt || !!err || !!toErr || busy} onClick={go}>
          {busy ? <Spinner /> : null}
          Sign withdrawal
        </button>
        <p className="text-[12px] text-haze">A stolen ECDSA key can't do this. The contract only accepts your registered post-quantum signature.</p>
      </div>
    </section>
  );
}
