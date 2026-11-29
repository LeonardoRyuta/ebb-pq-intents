import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { formatUnits, isAddress } from "viem";
import { Switch } from "../components/controls";
import { useFeedback } from "../components/feedback";
import { TideChart } from "../components/TideChart";
import { MessageBlock, SheetHead, Spinner } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useBalances, useIsMock, useKeyStatus, useMaker } from "../data/hooks";
import { useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import type { Address, OrderDraft, PreparedOrder, TokenSymbol } from "../data/types";
import { fmtAmount, fmtDuration, safeParseUnits } from "../lib/format";
import { DECIMALS } from "../lib/tokens";

const DECAY_OPTIONS = [
  { value: 60, label: "1 minute" },
  { value: 120, label: "2 minutes" },
  { value: 300, label: "5 minutes" },
  { value: 900, label: "15 minutes" },
];
const EXT_OPTIONS = [
  { value: 0, label: "then closes" },
  { value: 120, label: "then stays open 2 more minutes" },
  { value: 600, label: "then stays open 10 more minutes" },
  { value: 3600, label: "then stays open an hour more" },
];

const E18 = 10n ** 18n;

/** qUSD-per-qETH price (6 dp) -> buy amount for the full sellAmount. */
function buyFor(sell: TokenSymbol, sellAmount: bigint, price: bigint): bigint {
  if (price <= 0n) return 0n;
  return sell === "qETH" ? (sellAmount * price) / E18 : (sellAmount * E18) / price;
}

const priceStr = (p: bigint | undefined, f: number) => (p ? ((Number(p) / 1e6) * f).toFixed(2) : "");

/**
 * The order is written, not filled in: one sentence with blanks, the way an instruction is entered in a
 * harbour-master's book. Under it, the tide plot of exactly that sentence.
 */
export function TradeScreen() {
  const market = useEbb((s) => s.market?.price);
  const { address } = useMaker();
  const { data: balances } = useBalances(address);
  const { status: key } = useKeyStatus(address);
  const mock = useIsMock();
  const signer = useSignerInfo();
  const { confirmSign, toast } = useFeedback();

  const [sell, setSell] = useState<TokenSymbol>("qETH");
  const buy: TokenSymbol = sell === "qETH" ? "qUSD" : "qETH";
  const [amount, setAmount] = useState("1.50");
  const [startP, setStartP] = useState("");
  const [floorP, setFloorP] = useState("");
  const [decay, setDecay] = useState(120);
  const [ext, setExt] = useState(120);
  const [partial, setPartial] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [exclusive, setExclusive] = useState("");
  const [exclusiveSecs, setExclusiveSecs] = useState("15");
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState<null | "preparing" | "signing">(null);
  const [prepared, setPrepared] = useState<PreparedOrder | null>(null);

  // Seed prices from the market once it arrives.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !market) return;
    seeded.current = true;
    setStartP(priceStr(market, sell === "qETH" ? 1.035 : 0.965).replace(/\.\d+$/, ".00"));
    setFloorP(priceStr(market, sell === "qETH" ? 0.985 : 1.015).replace(/\.\d+$/, ".00"));
  }, [market, sell]);

  const flip = () => {
    const next: TokenSymbol = sell === "qETH" ? "qUSD" : "qETH";
    setSell(next);
    setAmount(next === "qETH" ? "1.50" : "5000");
    if (market) {
      setStartP(priceStr(market, next === "qETH" ? 1.035 : 0.965).replace(/\.\d+$/, ".00"));
      setFloorP(priceStr(market, next === "qETH" ? 0.985 : 1.015).replace(/\.\d+$/, ".00"));
    }
  };

  const sellAmount = safeParseUnits(amount, DECIMALS[sell]);
  const pStart = safeParseUnits(startP, 6);
  const pFloor = safeParseUnits(floorP, 6);
  const startBuy = sellAmount && pStart ? buyFor(sell, sellAmount, pStart) : 0n;
  const endBuy = sellAmount && pFloor ? buyFor(sell, sellAmount, pFloor) : 0n;
  const exclusiveValid = exclusive === "" || isAddress(exclusive);
  const recipientValid = recipient === "" || isAddress(recipient);
  const vault = balances?.tokens[sell].internal ?? 0n;

  const errors = {
    amount: !sellAmount || sellAmount === 0n ? "Enter an amount above zero" : null,
    floor:
      !pFloor || pFloor === 0n
        ? "Enter a floor price"
        : startBuy && endBuy > startBuy
          ? sell === "qETH"
            ? "The floor must be at or below the start price"
            : "The ceiling must be at or above the start price"
          : null,
    start: !pStart || pStart === 0n ? "Enter a start price" : null,
    exclusive: exclusiveValid ? null : "Enter a 0x address, or leave it empty",
    recipient: recipientValid ? null : "Enter a 0x address, or leave it empty",
  };
  const valid = Object.values(errors).every((e) => !e) && endBuy > 0n;
  const keyOk = !!key && key.registered && key.possessionProven && key.algorithmId === 1;

  const draft: OrderDraft | null = valid
    ? {
        sell,
        buy,
        sellAmount: sellAmount!,
        startBuyAmount: startBuy,
        endBuyAmount: endBuy,
        decaySeconds: decay,
        deadlineExtensionSeconds: ext,
        partiallyFillable: partial,
        exclusiveFiller: exclusive ? (exclusive.toLowerCase() as Address) : undefined,
        exclusivitySeconds: exclusive ? Math.max(0, Number(exclusiveSecs) || 0) : undefined,
        recipient: recipient ? (recipient.toLowerCase() as Address) : undefined,
      }
    : null;

  // Live preview of the message (re-stamped on every edit; final stamp happens at signing).
  const draftKey = draft ? JSON.stringify(draft, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) : "";
  useEffect(() => {
    if (!draft || !address) return;
    let live = true;
    const t = setTimeout(() => {
      ebb.prepareOrder(address, draft).then((p) => live && setPrepared(p));
    }, 220);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, address]);

  const onSign = async () => {
    if (!draft || !address) return;
    try {
      setBusy("preparing");
      const p = await ebb.prepareOrder(address, draft);
      setPrepared(p);
      const ok = await confirmSign(p.data, "Sign this order");
      if (!ok) throw new UserRejected();
      setBusy("signing");
      await ebb.signAndPostOrder(address, p);
      toast({ tone: "ok", title: "Order posted", body: "Signed with ML-DSA-87 and in the book. Its price is falling from now." });
      setTimeout(() => (window.location.hash = "#/book"), 900);
    } catch (err) {
      if (!(err instanceof UserRejected)) toast({ tone: "bad", title: "Order not posted", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const demo = signer?.kind === "demo";
  const sellFrac = sell === "qETH" ? 4 : 2;
  const short = !!balances && !!sellAmount && sellAmount > vault;
  const shownErrors = [amount && errors.amount, startP && errors.start, floorP && errors.floor].filter(Boolean) as string[];

  return (
    <div className="flex flex-col gap-9">
      <section aria-labelledby="new-order">
        <h1 id="new-order" className="label">
          New order
        </h1>
        <p className="title mt-2 max-w-[38em] text-[30px] font-medium leading-[1.75] text-ink-2 xl:text-[34px]">
          Sell <Blank label="Amount to sell" value={amount} onChange={setAmount} invalid={!!(amount && errors.amount)} />{" "}
          <button
            type="button"
            onClick={flip}
            className="text-ink underline decoration-ink-3 decoration-dotted decoration-2 underline-offset-[6px] hover:decoration-ink"
            title={`Sell ${buy} instead`}
            aria-label={`Selling ${sell}. Sell ${buy} instead`}
          >
            {sell}
          </button>{" "}
          for <span className="text-ink">{buy}</span>, starting at <Blank label="Start price, qUSD per qETH" value={startP} onChange={setStartP} invalid={!!(startP && errors.start)} />{" "}
          and {sell === "qETH" ? "falling to a floor of" : "rising to a ceiling of"}{" "}
          <Blank label={sell === "qETH" ? "Floor price, qUSD per qETH" : "Ceiling price, qUSD per qETH"} value={floorP} onChange={setFloorP} invalid={!!(floorP && errors.floor)} />{" "}
          qUSD per qETH over <Choice label="Time to reach the floor" value={decay} options={DECAY_OPTIONS} onChange={setDecay} />,{" "}
          <Choice label="Time open at the floor" value={ext} options={EXT_OPTIONS} onChange={setExt} />.
        </p>
        {shownErrors.length > 0 && (
          <p className="mt-2 text-[14px] font-semibold text-red" role="alert">
            {shownErrors.join(". ")}.
          </p>
        )}
        <p className="mt-2 text-[14.5px] text-ink-2">
          {balances && (
            <span className={short ? "font-semibold text-ochre" : ""}>
              Your vault has {short ? "only " : ""}
              <span className="fig">{fmtAmount(vault, DECIMALS[sell], sellFrac)}</span> {sell}
              {short ? ", so it can't fill until you deposit more. " : ". "}
            </span>
          )}
          {market && (
            <>
              The AMM pays <span className="fig text-ink">{fmtAmount(market, 6, 2)}</span> qUSD per qETH right now.
            </>
          )}
        </p>
      </section>

      <CurvePreview sell={sell} buy={buy} startBuy={startBuy} endBuy={endBuy} decay={decay} ext={ext} sellAmount={sellAmount ?? 0n} market={market} amount={amount} />

      <div className="grid gap-10 border-t border-ink pt-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(260px,320px)] xl:gap-12">
        <div className="space-y-4">
          <Switch
            checked={partial}
            onChange={setPartial}
            label="Allow partial fills"
            description="Solvers can fill part now and the rest later. Only the first fill verifies the signature."
          />
          <div className="border-y border-rule">
            <button
              type="button"
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
              className="flex h-10 w-full items-center justify-between pt-0.5 text-[13.5px] font-semibold text-ink-2 hover:text-ink"
            >
              Exclusive filler and recipient
              <ChevronDown className={`size-4 transition-transform ${advanced ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {advanced && (
              <div className="space-y-3 pb-4 pt-1">
                <div className="grid grid-cols-[1fr_96px] gap-2">
                  <TextField label="Exclusive filler" value={exclusive} onChange={setExclusive} placeholder="0x… (anyone if empty)" error={errors.exclusive} />
                  <TextField label="For seconds" value={exclusiveSecs} onChange={(v) => setExclusiveSecs(v.replace(/\D/g, ""))} placeholder="15" inputMode="numeric" />
                </div>
                <TextField label="Recipient" value={recipient} onChange={setRecipient} placeholder="0x… (you if empty)" error={errors.recipient} />
              </div>
            )}
          </div>
        </div>

        <section aria-labelledby="msg-h" className="min-w-0">
          <SheetHead id="msg-h" title="What you'll sign" sub="The order hash commits to every field. Times are stamped when you press sign." />
          <div className="mt-3">
            {prepared && draft ? <MessageBlock prefix={prepared.prefix} data={prepared.data} /> : <p className="note py-3">Complete the sentence above to see the message.</p>}
          </div>
        </section>

        <div className="space-y-2">
          <button
            type="button"
            disabled={!valid || !!busy || !address || (mock === false && !signer)}
            onClick={onSign}
            className="btn btn-primary h-12 w-full text-[15px]"
          >
            {busy && <Spinner />}
            {busy === "signing"
              ? demo
                ? "Signing with the demo key"
                : "Waiting for QoreX"
              : busy === "preparing"
                ? "Preparing the order"
                : demo
                  ? "Sign with the demo key"
                  : "Sign with QoreX"}
          </button>
          <p className="text-[12.5px] text-ink-2">Signed with ML-DSA-87. The 4,627-byte signature is checked on chain by pqcVerify.</p>
          {mock === false && !signer && <p className="text-[12.5px] font-semibold text-magenta">Choose a signer in the header first: QoreX, or the demo key on testnet.</p>}
          {!keyOk && key && (
            <p className="text-[12.5px] font-semibold text-ochre">
              This account has no proven ML-DSA-87 key, so the relay would refuse the order. The key menu in the header says how to fix it.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** A blank in the order sentence: an underlined figure that grows with what's written in it. */
function Blank({ label, value, onChange, invalid }: { label: string; value: string; onChange: (v: string) => void; invalid?: boolean }) {
  return (
    <input
      aria-label={label}
      aria-invalid={invalid}
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={value}
      placeholder="0.00"
      onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
      style={{ width: `${Math.max(3, value.length) + 0.6}ch` }}
      className={`fig -mb-1 inline-block border-b-2 bg-transparent px-0.5 text-center font-semibold text-ink outline-none placeholder:text-ink-3 focus:bg-sheet ${
        invalid ? "border-red" : "border-ink-3 focus:border-ink"
      }`}
    />
  );
}

/** A choice in the order sentence, written as a native select so it works with every input method. */
function Choice<T extends number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const id = useId();
  const current = options.find((o) => o.value === value)?.label ?? "";
  return (
    <span className="relative inline-block">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) as T)}
        style={{ width: `${current.length * 0.47 + 1.2}em` }}
        className="cursor-pointer appearance-none border-b-2 border-ink-3 bg-transparent pr-[0.9em] text-ink outline-none hover:border-ink focus:border-ink focus:bg-sheet"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-0 top-1/2 size-[0.5em] -translate-y-1/2 text-ink-3" aria-hidden />
    </span>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  error,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string | null;
  inputMode?: "numeric" | "text";
}) {
  return (
    <label className="block min-w-0">
      <span className="label mb-1.5 block">{label}</span>
      <span className="field flex h-10 items-center px-3" data-invalid={!!error}>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value.trim())}
          placeholder={placeholder}
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          className="hash min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
        />
      </span>
      {error && <span className="mt-1 block text-[12.5px] font-semibold text-red">{error}</span>}
    </label>
  );
}

function CurvePreview({
  sell,
  buy,
  startBuy,
  endBuy,
  decay,
  ext,
  sellAmount,
  market,
  amount,
}: {
  sell: TokenSymbol;
  buy: TokenSymbol;
  startBuy: bigint;
  endBuy: bigint;
  decay: number;
  ext: number;
  sellAmount: bigint;
  market?: bigint;
  amount: string;
}) {
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [playing, setPlaying] = useState(!reduced);
  const [t0] = useState(() => Math.floor(Date.now() / 1000));
  const [phase, setPhase] = useState(0);
  const total = decay + ext;
  const lead = Math.max(3, total * 0.05);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const began = performance.now() - phase * 7000;
    const loop = () => {
      const p = ((performance.now() - began) % 8200) / 7000;
      setPhase(Math.min(1, p));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // Totals of the buy token for the whole order (secondary line), and the plotted unit: qUSD per qETH.
  const bd = DECIMALS[buy];
  const sNum = Number(formatUnits(startBuy, bd));
  const eNum = Number(formatUnits(endBuy, bd));
  const sellNum = Number(formatUnits(sellAmount, DECIMALS[sell]));
  const perQeth = (buyTotal: number) => (sell === "qETH" ? buyTotal / sellNum : sellNum / buyTotal);
  const buyAt = (t: number) => sNum + (eNum - sNum) * Math.min(1, Math.max(0, (t - t0) / decay));
  const mkt = market ? Number(market) / 1e6 : undefined;
  const nowMs = (t0 - lead + phase * (total + lead)) * 1000;
  const totFrac = buy === "qETH" ? 4 : 2;
  const fmtTotal = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: totFrac, maximumFractionDigits: totFrac });
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ready = startBuy > 0n && endBuy > 0n && sellNum > 0;

  return (
    <section aria-labelledby="curve-h">
      <SheetHead
        id="curve-h"
        title="The ebb"
        sub={
          ready ? (
            <>
              Price in qUSD per qETH. In total, {amount || "0"} {sell} buys <span className="fig text-ink">{fmtTotal(sNum)}</span> {buy} at the start and{" "}
              <span className="fig font-semibold text-ink">{fmtTotal(eNum)}</span> {buy} at the {sell === "qETH" ? "floor" : "ceiling"}. Fillable for{" "}
              {fmtDuration(total)}. Preview only; nothing is posted until you sign.
            </>
          ) : (
            "Preview only; nothing is posted until you sign."
          )
        }
        aside={
          <button type="button" className="btn btn-quiet h-9 min-h-9 px-3 text-[13px]" onClick={() => setPlaying((v) => !v)} aria-pressed={playing}>
            {playing ? "Pause" : "Play"}
          </button>
        }
      />
      <div className="mt-4">
        {ready ? (
          <TideChart
            start={perQeth(sNum)}
            floor={perQeth(eNum)}
            valueAt={(t) => perQeth(buyAt(t))}
            reversed={sell === "qUSD"}
            axisLabel="qUSD per qETH"
            startTime={t0}
            endTime={t0 + decay}
            deadline={t0 + total}
            nowMs={nowMs}
            market={mkt}
            unit="qUSD"
            nowLabel={phase <= 0.001 ? "signed" : `at +${fmtDuration(Math.max(0, nowMs / 1000 - t0))}`}
            format={fmt}
            viewWidth={1060}
            height={300}
          />
        ) : (
          <div className="grid h-[300px] place-items-center border border-dashed border-ink-3 bg-sheet text-[14px] text-ink-2">
            Write an amount and both prices in the sentence above to plot the curve.
          </div>
        )}
      </div>
    </section>
  );
}
