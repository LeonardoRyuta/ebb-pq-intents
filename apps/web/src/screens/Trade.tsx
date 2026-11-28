import { ArrowDownUp, ChevronDown, Pause, Play, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatUnits, isAddress } from "viem";
import { AmountField, Segmented, Switch } from "../components/controls";
import { useFeedback } from "../components/feedback";
import { TideChart } from "../components/TideChart";
import { MessageBlock, PanelHead, Spinner, TokenDot } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useBalances, useIsMock, useKeyStatus, useMaker } from "../data/hooks";
import { useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import type { Address, OrderDraft, PreparedOrder, TokenSymbol } from "../data/types";
import { fmtAmount, fmtDuration, safeParseUnits } from "../lib/format";
import { pulseFrom } from "../lib/pulse";
import { DECIMALS } from "../lib/tokens";

const DECAY_OPTIONS = [
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
  { value: 900, label: "15m" },
];
const EXT_OPTIONS = [
  { value: 0, label: "None" },
  { value: 120, label: "+2m" },
  { value: 600, label: "+10m" },
  { value: 3600, label: "+1h" },
];

const E18 = 10n ** 18n;

/** qUSD-per-qETH price (6 dp) -> buy amount for the full sellAmount. */
function buyFor(sell: TokenSymbol, sellAmount: bigint, price: bigint): bigint {
  if (price <= 0n) return 0n;
  return sell === "qETH" ? (sellAmount * price) / E18 : (sellAmount * E18) / price;
}

const priceStr = (p: bigint | undefined, f: number) => (p ? (Number(p) / 1e6 * f).toFixed(2) : "");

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
    exclusive: exclusiveValid ? null : "Enter a 0x address or leave empty",
    recipient: recipientValid ? null : "Enter a 0x address or leave empty",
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

  const onSign = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!draft || !address) return;
    const btn = e.currentTarget;
    try {
      setBusy("preparing");
      const p = await ebb.prepareOrder(address, draft);
      setPrepared(p);
      const ok = await confirmSign(p.data, "Sign this order");
      if (!ok) throw new UserRejected();
      setBusy("signing");
      const res = await ebb.signAndPostOrder(address, p);
      pulseFrom(btn, "sign");
      toast({ tone: "ok", title: "Order signed and posted", body: `It's live in the book. Price starts ebbing now.`, txHash: undefined });
      void res;
      setTimeout(() => (window.location.hash = "#/book"), 900);
    } catch (err) {
      if (!(err instanceof UserRejected)) toast({ tone: "bad", title: "Order not posted", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(380px,440px)_1fr] xl:gap-6">
      <section className="panel" aria-labelledby="new-order">
        <div className="border-b border-line px-5 py-4">
          <h1 id="new-order" className="text-[22px] font-bold tracking-[-0.025em]">
            New order
          </h1>
          <p className="mt-0.5 text-[13.5px] text-mist">Your price starts high and ebbs toward your floor until a solver fills it.</p>
        </div>
        <form
          className="space-y-4 px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <AmountField
              label={`Sell`}
              value={amount}
              onChange={setAmount}
              error={amount && errors.amount}
              hint={
                balances
                  ? sellAmount && sellAmount > vault
                    ? `Vault holds ${fmtAmount(vault, DECIMALS[sell], sell === "qETH" ? 4 : 2)} ${sell}. Deposit more or it can't fill.`
                    : `Vault balance ${fmtAmount(vault, DECIMALS[sell], sell === "qETH" ? 4 : 2)} ${sell}`
                  : undefined
              }
              suffix={
                <span className="inline-flex items-center gap-1.5 font-medium text-foam">
                  <TokenDot sym={sell} /> {sell}
                </span>
              }
            />
            <button type="button" onClick={flip} className="btn btn-ghost mb-[1px] h-11 w-11 px-0" aria-label={`Sell ${buy} instead`} title="Swap sides">
              <ArrowDownUp className="size-4" aria-hidden />
            </button>
          </div>
          <p className="-mt-1 flex items-center gap-1.5 text-[13px] text-mist">
            for <TokenDot sym={buy} className="size-3.5" /> <span className="font-medium text-foam">{buy}</span>
            {market && (
              <span className="ml-auto num text-haze">
                AMM {fmtAmount(market, 6, 2)} qUSD/qETH
              </span>
            )}
          </p>

          <div className="grid grid-cols-2 gap-3">
            <AmountField label="Start price" value={startP} onChange={setStartP} suffix="qUSD" error={startP && errors.start} />
            <AmountField
              label={sell === "qETH" ? "Floor price" : "Ceiling price"}
              value={floorP}
              onChange={setFloorP}
              suffix="qUSD"
              error={floorP && errors.floor}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Segmented label="Decay to floor" value={decay} options={DECAY_OPTIONS} onChange={setDecay} />
            <Segmented label="Floor stays open" value={ext} options={EXT_OPTIONS} onChange={setExt} />
          </div>
          <Switch
            checked={partial}
            onChange={setPartial}
            label="Allow partial fills"
            description="Solvers can take part now and the rest later. Repeat fills skip the signature check."
          />

          <div className="rounded-[var(--radius-control)] border border-line">
            <button
              type="button"
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
              className="flex h-10 w-full items-center justify-between px-3 text-sm font-medium text-mist hover:text-foam"
            >
              Advanced: exclusive filler, recipient
              <ChevronDown className={`size-4 transition-transform ${advanced ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {advanced && (
              <div className="space-y-3 border-t border-line px-3 py-3">
                <div className="grid grid-cols-[1fr_96px] gap-2">
                  <TextField label="Exclusive filler" value={exclusive} onChange={setExclusive} placeholder="0x… (anyone if empty)" error={errors.exclusive} />
                  <TextField label="For (s)" value={exclusiveSecs} onChange={(v) => setExclusiveSecs(v.replace(/\D/g, ""))} placeholder="15" inputMode="numeric" />
                </div>
                <TextField label="Recipient" value={recipient} onChange={setRecipient} placeholder="0x… (you if empty)" error={errors.recipient} />
              </div>
            )}
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={!valid || !!busy || !address || (mock === false && !signer)}
              onClick={onSign}
              className="btn btn-primary h-12 w-full text-[15px]"
            >
              {busy ? <Spinner /> : <ShieldCheck className="size-4.5" aria-hidden />}
              {busy === "signing"
                ? signer?.kind === "demo"
                  ? "Signing with the demo key…"
                  : "Waiting for QoreX…"
                : busy === "preparing"
                  ? "Preparing…"
                  : signer?.kind === "demo"
                    ? "Sign with demo key (ML-DSA-87)"
                    : "Sign with QoreX (ML-DSA-87)"}
            </button>
            {mock === false && !signer && (
              <p className="text-[12.5px] text-mist">Choose a signer in the header first: QoreX, or the demo signer for a testnet key.</p>
            )}
            {!keyOk && key && (
              <p className="text-[12.5px] text-warn">This account has no proven ML-DSA-87 key, so the relay will refuse the order. See the key badge above.</p>
            )}
          </div>
        </form>
      </section>

      <div className="flex min-w-0 flex-col gap-5 xl:gap-6">
        <CurvePreview sell={sell} buy={buy} startBuy={startBuy} endBuy={endBuy} decay={decay} ext={ext} sellAmount={sellAmount ?? 0n} market={market} />
        <section className="panel" aria-labelledby="msg-h">
          <PanelHead
            title={<span id="msg-h">What QoreX will show you</span>}
            sub="The order hash commits to every field. Times are stamped when you press sign."
          />
          <div className="px-5 py-4">
            {prepared && draft ? (
              <MessageBlock prefix={prepared.prefix} data={prepared.data} />
            ) : (
              <p className="text-sm text-mist">Fill in the order to see the message.</p>
            )}
          </div>
        </section>
      </div>
    </div>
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
          className="hash min-w-0 flex-1 bg-transparent text-[13px] text-foam outline-none placeholder:text-haze"
        />
      </span>
      {error && <span className="mt-1 block text-[12.5px] text-bad">{error}</span>}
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
}: {
  sell: TokenSymbol;
  buy: TokenSymbol;
  startBuy: bigint;
  endBuy: bigint;
  decay: number;
  ext: number;
  sellAmount: bigint;
  market?: bigint;
}) {
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [playing, setPlaying] = useState(!reduced);
  const [t0] = useState(() => Math.floor(Date.now() / 1000));
  const [phase, setPhase] = useState(0);
  const total = decay + ext;
  const lead = Math.max(4, total * 0.06);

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

  const bd = DECIMALS[buy];
  const sNum = Number(formatUnits(startBuy, bd));
  const eNum = Number(formatUnits(endBuy, bd));
  const mkt =
    market && sellAmount > 0n
      ? Number(formatUnits(sell === "qETH" ? (sellAmount * market) / E18 : (sellAmount * E18) / market, bd))
      : undefined;
  const nowMs = (t0 - lead + phase * (total + lead)) * 1000;
  const frac = buy === "qETH" ? 4 : 2;
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: frac, maximumFractionDigits: frac });
  const perSec = decay > 0 ? (sNum - eNum) / decay : 0;
  const ready = startBuy > 0n && endBuy > 0n;

  return (
    <section className="panel overflow-hidden" aria-labelledby="curve-h">
      <PanelHead
        title={<span id="curve-h">The ebb</span>}
        sub={`What you receive for the full ${sell} amount, from signing to deadline`}
        aside={
          <button
            type="button"
            className="btn btn-ghost h-9 min-h-9 px-3 text-[13px]"
            onClick={() => setPlaying((v) => !v)}
            aria-pressed={playing}
          >
            {playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
            {playing ? "Pause" : "Play the ebb"}
          </button>
        }
      />
      <div className="px-3 pt-3 sm:px-5">
        {ready ? (
          <TideChart
            start={sNum}
            floor={eNum}
            startTime={t0}
            endTime={t0 + decay}
            deadline={t0 + total}
            nowMs={nowMs}
            market={mkt}
            unit={buy}
            nowLabel={phase <= 0.001 ? "now" : `+${fmtDuration(Math.max(0, nowMs / 1000 - t0))}`}
            format={fmt}
            height={288}
          />
        ) : (
          <div className="grid h-[240px] place-items-center text-sm text-mist">Enter amounts and prices to draw the curve.</div>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4">
        {[
          { k: "At the start", v: ready ? `${fmt(sNum)} ${buy}` : "–" },
          { k: sell === "qETH" ? "At the floor" : "At the ceiling", v: ready ? `${fmt(eNum)} ${buy}` : "–" },
          { k: "Ebbs by", v: ready ? `${perSec.toLocaleString("en-US", { maximumFractionDigits: buy === "qETH" ? 6 : 3 })} ${buy}/s` : "–" },
          { k: "Fillable for", v: fmtDuration(total) },
        ].map((x) => (
          <div key={x.k} className="bg-deep px-5 py-3">
            <dt className="text-[12.5px] text-mist">{x.k}</dt>
            <dd className="num mt-0.5 text-[15px] font-semibold text-foam">{x.v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
