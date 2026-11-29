import { useId, useState } from "react";
import { isAddress } from "viem";
import { Blank, SwapWord } from "../components/controls";
import { useFeedback } from "../components/feedback";
import { SheetHead, Skeleton, Spinner } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useBalances, useMaker } from "../data/hooks";
import { useEbb } from "../data/store";
import type { Address, DepositStep, TokenSymbol } from "../data/types";
import { fmtAmount, safeParseUnits, shortHex } from "../lib/format";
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
      <div className="mx-auto mt-12 max-w-xl">
        <h1 className="title text-[34px]">Vault</h1>
        <p className="mt-2 text-ink-2">Connect a wallet to see your balances. Use a coin-60 QoreX account on QoreChain testnet.</p>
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

  const bump = async () => {
    setBumping(true);
    try {
      const r = await ebb.bumpEpoch(address, confirmSign);
      toast({ tone: "ok", title: "Every open order cancelled", body: `Your epoch is now ${r.epoch}. Orders signed under an older epoch can't fill.`, txHash: r.txHash });
      refresh();
    } catch (err) {
      if (!(err instanceof UserRejected)) toast({ tone: "bad", title: "Orders not cancelled", body: errMsg(err) });
    } finally {
      setBumping(false);
    }
  };

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] xl:gap-14">
      <div className="flex min-w-0 flex-col gap-10">
        <section aria-labelledby="bal-h">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h1 id="bal-h" className="title text-[34px]">
                Vault
              </h1>
              <p className="mt-2 max-w-[60ch] text-[14.5px] text-ink-2">Orders sell from your vault balance. Only a signature from your ML-DSA-87 key can move it out.</p>
            </div>
            <button type="button" onClick={refresh} className="btn btn-quiet h-9 min-h-9 px-3 text-[13px]">
              Refresh
            </button>
          </div>
          {error && <p className="mt-3 text-[14px] font-semibold text-red">Couldn't read balances: {error}</p>}
          <table className="ledger mt-5 w-full border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col">Token</th>
                <th scope="col" className="!text-right">
                  In wallet
                </th>
                <th scope="col" className="!text-right">
                  In vault
                </th>
                <th scope="col" className="w-[170px]">
                  <span className="sr-only">Test tokens</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {TOKENS.map((t) => (
                <tr key={t} className="border-b border-rule">
                  <td className="py-3">
                    <p className="font-bold text-ink">{t}</p>
                    <p className="text-[12px] text-ink-3">{t === "qUSD" ? "6 decimals" : "18 decimals"}</p>
                  </td>
                  <td className="text-right">
                    {data ? <span className="fig text-[17px] text-ink-2">{fmtAmount(data.tokens[t].wallet, DECIMALS[t], frac(t))}</span> : <Skeleton className="ml-auto h-5 w-24" />}
                  </td>
                  <td className="text-right">
                    {data ? (
                      <span className="fig text-[22px] font-semibold text-ink">{fmtAmount(data.tokens[t].internal, DECIMALS[t], frac(t))}</span>
                    ) : (
                      <Skeleton className="ml-auto h-6 w-28" />
                    )}
                  </td>
                  <td className="pl-6 text-right">
                    <button type="button" className="btn btn-quiet h-9 min-h-9 w-full whitespace-nowrap px-3 text-[13px]" disabled={minting !== null} onClick={() => mint(t)}>
                      {minting === t && <Spinner />}
                      Mint test {t}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && (
            <p className="mt-2 text-[13px] text-ink-2">
              Epoch <span className="fig text-ink">{data.epoch}</span>, withdraw nonce <span className="fig text-ink">{data.withdrawNonce.toString()}</span>,{" "}
              <span className="fig text-ink">{myOpen}</span> open order{myOpen === 1 ? "" : "s"}.
            </p>
          )}
        </section>

        <div className="grid gap-10 md:grid-cols-2 md:gap-0 md:divide-x md:divide-rule">
          <div className="md:pr-8">
            <DepositForm owner={address} wallet={data?.tokens} onDone={refresh} />
          </div>
          <div className="md:pl-8">
            <WithdrawForm owner={address} vault={data?.tokens} onDone={refresh} />
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-10">
        <section aria-labelledby="em-h" className="border-2 border-red bg-sheet p-5">
          <h2 id="em-h" className="title text-[24px] text-ink">
            Cancel all your orders
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-ink">
            One signature raises your epoch. Every order signed under the old epoch stops filling in that block, including copies you shared outside this relay. An
            epoch never goes back down.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-4">
            <p className="text-[13.5px] text-ink-2">
              {myOpen > 0 ? (
                <>
                  Cancels <span className="fig font-semibold text-ink">{myOpen}</span> open order{myOpen === 1 ? "" : "s"}.
                </>
              ) : (
                "No open orders right now. It still voids any signed order you've shared elsewhere."
              )}
            </p>
            <button type="button" className="btn btn-danger shrink-0" onClick={bump} disabled={bumping}>
              {bumping && <Spinner />}
              Cancel all orders
            </button>
          </div>
        </section>

        <section aria-labelledby="rot-h">
          <SheetHead id="rot-h" title="What rotating your key does to your orders" />
          <div className="mt-3 space-y-3 text-[14px] leading-relaxed text-ink-2">
            <p>
              The first fill of an order verifies your ML-DSA-87 signature and caches <span className="hash text-ink">keccak256(pubkey)</span> next to it. Later
              partial fills compare that hash with the key <span className="hash text-ink">pqcKeyStatus</span> reports in their block.
            </p>
            <p>
              Rotate your post-quantum key in QoreX and the hash stops matching, so cached approvals and unfilled signatures stop working. That holds only while the
              old key stays unregistered: rotating back to it revives them.
            </p>
            <p className="border-l-[3px] border-ink pl-3 text-ink">To cancel for good, use Cancel all orders. It raises your epoch, which never goes back down.</p>
          </div>
        </section>
      </div>
    </div>
  );
}

/** "Deposit [1,000.00] qUSD from your wallet into the vault." Written, like an order on Trade. */
function AmountSentence({
  verb,
  tail,
  token,
  onToken,
  amount,
  onAmount,
  error,
  bal,
  source,
}: {
  verb: string;
  tail: string;
  token: TokenSymbol;
  onToken: (t: TokenSymbol) => void;
  amount: string;
  onAmount: (v: string) => void;
  error: string | null | "" | 0n | undefined;
  bal: bigint;
  source: string;
}) {
  const id = useId();
  const other: TokenSymbol = token === "qUSD" ? "qETH" : "qUSD";
  return (
    <div>
      <p className="title text-[24px] font-medium leading-[1.7] text-ink-2">
        {verb} <Blank label={`Amount to ${verb.toLowerCase()}`} value={amount} onChange={onAmount} invalid={!!error} describedBy={`${id}-d`} />{" "}
        <SwapWord value={token} other={other} onSwap={() => onToken(other)} label="Token" /> {tail}
      </p>
      <p id={`${id}-d`} className={`mt-1 text-[13px] ${error ? "font-semibold text-red" : "text-ink-2"}`}>
        {error || (
          <>
            {source} <span className="fig text-ink">{fmtAmount(bal, DECIMALS[token], frac(token))}</span> {token}.{" "}
            <button type="button" className="link text-ink-2" onClick={() => onAmount(fmtAmount(bal, DECIMALS[token], frac(token)).replace(/,/g, ""))}>
              Use all of it
            </button>
          </>
        )}
      </p>
    </div>
  );
}

function StepMark({ done, active, n }: { done: boolean; active: boolean; n: number }) {
  return (
    <span className={`fig grid size-5 shrink-0 place-items-center border text-[12px] ${done ? "border-fix bg-fix text-paper" : active ? "border-magenta text-magenta" : "border-ink-3 text-ink-2"}`}>
      {done ? (
        <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
          <path d="M2 6.5 L5 9 L10 3" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      ) : active ? (
        <Spinner className="size-3" />
      ) : (
        n
      )}
    </span>
  );
}

function DepositForm({ owner, wallet, onDone }: { owner: Address; wallet?: Record<TokenSymbol, { wallet: bigint; allowance: bigint }>; onDone: () => void }) {
  const [token, setToken] = useState<TokenSymbol>("qUSD");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<null | "approving" | "depositing">(null);
  const [done, setDone] = useState<DepositStep[]>([]);
  const { toast } = useFeedback();
  const amt = safeParseUnits(amount, DECIMALS[token]);
  const bal = wallet?.[token].wallet ?? 0n;
  const needsApprove = (wallet?.[token].allowance ?? 0n) < (amt || 1n);
  const err = amount && (!amt || amt === 0n) ? "Enter an amount above zero" : amt && amt > bal ? `Your wallet holds ${fmtAmount(bal, DECIMALS[token], frac(token))} ${token}` : null;
  const verb = "Deposit";
  const tail = "from your wallet into the vault.";
  const source = "Your wallet holds";

  const go = async () => {
    if (!amt || err) return;
    setDone([]);
    setStep(needsApprove ? "approving" : "depositing");
    try {
      const r = await ebb.deposit(owner, token, amt, (s) => {
        setDone((d) => [...d, s]);
        if (s === "approve") setStep("depositing");
      });
      toast({ tone: "ok", title: `Deposited ${amount} ${token}`, body: "Your orders can sell from it now.", txHash: r.txHash });
      setAmount("");
      onDone();
    } catch (e) {
      toast({ tone: "bad", title: "Deposit failed", body: errMsg(e) });
    } finally {
      setStep(null);
    }
  };

  return (
    <section aria-labelledby="dep-h">
      <SheetHead id="dep-h" title="Deposit" sub="Two ECDSA transactions from your own window" />
      <div className="mt-4 space-y-4">
        <AmountSentence verb={verb} tail={tail} token={token} onToken={setToken} amount={amount} onAmount={setAmount} error={err} bal={bal} source={source} />
        <ol className="space-y-1.5 text-[13.5px]">
          {(["approve", "deposit"] as const).map((s, i) => {
            const isDone = done.includes(s);
            const active = (s === "approve" && step === "approving") || (s === "deposit" && step === "depositing");
            const skipped = s === "approve" && !needsApprove && !isDone;
            return (
              <li key={s} className={`flex items-center gap-2 ${skipped ? "text-ink-3" : "text-ink-2"}`}>
                <StepMark done={isDone} active={active} n={i + 1} />
                {s === "approve" ? (skipped ? "Approve: already done" : `Approve ${token} for the settlement`) : "Deposit into your vault"}
              </li>
            );
          })}
        </ol>
        <button type="button" className="btn btn-primary w-full" disabled={!amt || !!err || !!step} onClick={go}>
          {step && <Spinner />}
          {step === "approving" ? "Approving" : step === "depositing" ? "Depositing" : needsApprove ? "Approve and deposit" : "Deposit"}
        </button>
        <p className="text-[12.5px] leading-relaxed text-ink-2">
          Paid from your connected wallet and credited to {shortHex(owner)}, which needs a proven ML-DSA-87 key. QoreX opens a ten-minute window for each transaction
          and asks for a second tap, because QoreChain can't simulate contract calls yet.
        </p>
      </div>
    </section>
  );
}

function WithdrawForm({ owner, vault, onDone }: { owner: Address; vault?: Record<TokenSymbol, { internal: bigint }>; onDone: () => void }) {
  const [token, setToken] = useState<TokenSymbol>("qUSD");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast, confirmSign } = useFeedback();
  const amt = safeParseUnits(amount, DECIMALS[token]);
  const bal = vault?.[token].internal ?? 0n;
  const dest = (to || owner) as Address;
  const err = amount && (!amt || amt === 0n) ? "Enter an amount above zero" : amt && amt > bal ? `Your vault holds ${fmtAmount(bal, DECIMALS[token], frac(token))} ${token}` : null;
  const verb = "Withdraw";
  const tail = "from the vault.";
  const source = "Your vault holds";
  const toErr = to && !isAddress(to) ? "Enter a 0x address" : null;

  const go = async () => {
    if (!amt || err || toErr) return;
    setBusy(true);
    try {
      const r = await ebb.withdraw(owner, token, amt, dest.toLowerCase() as Address, confirmSign);
      toast({ tone: "ok", title: `Withdrew ${amount} ${token}`, body: "Signed with ML-DSA-87 and relayed on chain.", txHash: r.txHash });
      setAmount("");
      onDone();
    } catch (err2) {
      if (!(err2 instanceof UserRejected)) toast({ tone: "bad", title: "Withdrawal failed", body: errMsg(err2) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="wd-h">
      <SheetHead id="wd-h" title="Withdraw" sub="One ML-DSA-87 signature, relayed for you" />
      <div className="mt-4 space-y-4">
        <AmountSentence verb={verb} tail={tail} token={token} onToken={setToken} amount={amount} onAmount={setAmount} error={err} bal={bal} source={source} />
        <label className="block">
          <span className="label mb-1.5 block">To</span>
          <span className="field flex h-11 items-center px-3" data-invalid={!!toErr}>
            <input
              value={to}
              onChange={(e) => setTo(e.target.value.trim())}
              placeholder={`${owner.slice(0, 10)}… (you)`}
              autoComplete="off"
              spellCheck={false}
              className="hash min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
            />
          </span>
          {toErr && <span className="mt-1 block text-[12.5px] font-semibold text-red">{toErr}</span>}
        </label>
        <button type="button" className="btn btn-primary w-full" disabled={!amt || !!err || !!toErr || busy} onClick={go}>
          {busy && <Spinner />}
          Sign withdrawal
        </button>
        <p className="text-[12.5px] leading-relaxed text-ink-2">A stolen ECDSA key can't do this. The contract accepts only a signature from your registered post-quantum key.</p>
      </div>
    </section>
  );
}
