import { useConnectModal } from "@rainbow-me/rainbowkit";
import { ArrowDown, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatUnits, isAddress } from "viem";
import { EbbBar } from "../components/EbbBar";
import { useFeedback } from "../components/feedback";
import { OrderBook } from "../components/OrderBook";
import { Chips, Link, MessageBlock, Spinner, TokenPill, Toggle } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { MOCK_ATTACK_COUNT } from "../data/attacks";
import { ebb } from "../data/client";
import { RECORDED_ATTACK } from "../data/deployments";
import { useBalances, useIsMock, useMaker } from "../data/hooks";
import { useSignerInfo } from "../data/signer";
import { useEbb } from "../data/store";
import type { Address, OrderDraft, PreparedOrder, TokenSymbol } from "../data/types";
import { fmtAmount, safeParseUnits } from "../lib/format";
import { openSignerModal } from "../lib/signerModal";
import { navigate } from "../routes";
import { DECIMALS } from "../lib/tokens";
import { useNow } from "../lib/useNow";

const DURATIONS = [
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
];
const GRACE = [
  { value: 0, label: "0" },
  { value: 120, label: "+2m" },
  { value: 600, label: "+10m" },
];

const E18 = 10n ** 18n;

/** qUSD-per-qETH price (6 dp) -> buy amount for the full sellAmount. */
function buyFor(sell: TokenSymbol, sellAmount: bigint, price: bigint): bigint {
  if (price <= 0n) return 0n;
  return sell === "qETH" ? (sellAmount * price) / E18 : (sellAmount * E18) / price;
}

/** The inverse: the price (6 dp) at which sellAmount buys `total`. */
function priceFor(sell: TokenSymbol, sellAmount: bigint, total: bigint): bigint {
  if (total <= 0n || sellAmount <= 0n) return 0n;
  return sell === "qETH" ? (total * E18) / sellAmount : (sellAmount * E18) / total;
}

const priceStr = (p: bigint | undefined, f: number) => (p ? Math.round((Number(p) / 1e6) * f).toLocaleString("en-US") + ".00" : "");
const px = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const bigSize = (s: string) => (s.length > 10 ? "text-[44px]" : s.length > 8 ? "text-[56px]" : "text-[56px] sm:text-[68px]");

export function TradeScreen() {
  return (
    <div className="mx-auto grid max-w-[1336px] items-start gap-10 pt-4 lg:grid-cols-[minmax(0,460px)_minmax(0,760px)] 2xl:grid-cols-[minmax(0,520px)_minmax(0,760px)] lg:justify-center lg:pt-10 xl:gap-14 2xl:pt-[72px]">
      <section aria-label="New order" className="min-w-0">
        <TradeCard />
        <TrustLine />
      </section>
      <OrderBook />
    </div>
  );
}

function TrustLine() {
  const mock = useIsMock();
  const run = RECORDED_ATTACK;
  const tally = mock || !run ? `${MOCK_ATTACK_COUNT}/${MOCK_ATTACK_COUNT}` : `${run.summary.refused}/${run.summary.total}`;
  return (
    <p className="mt-[18px] text-center text-[13px] text-dim">
      Signed with ML-DSA-87 ·{" "}
      <Link to="/drill" className="font-semibold text-fg hover:text-lime">
        Q-Day drill: {tally} refused →
      </Link>
    </p>
  );
}

function TradeCard() {
  const market = useEbb((s) => s.market?.price);
  const { address } = useMaker();
  const { data: balances, error: balanceError } = useBalances(address);
  const mock = useIsMock();
  const signer = useSignerInfo();
  const { confirmSign, toast } = useFeedback();
  const { openConnectModal } = useConnectModal();

  const [sell, setSell] = useState<TokenSymbol>("qETH");
  const buy: TokenSymbol = sell === "qETH" ? "qUSD" : "qETH";
  const [amount, setAmount] = useState("1.50");
  const [startP, setStartP] = useState("");
  const [floorP, setFloorP] = useState("");
  const [minOverride, setMinOverride] = useState<bigint | null>(null);
  const [recvText, setRecvText] = useState<string | null>(null);
  const [decay, setDecay] = useState(120);
  const [ext, setExt] = useState(120);
  const [partial, setPartial] = useState(true);
  const [details, setDetails] = useState(false);
  const [exclusive, setExclusive] = useState("");
  const [exclusiveSecs, setExclusiveSecs] = useState("15");
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState(false);
  const [prepared, setPrepared] = useState<PreparedOrder | null>(null);

  // Seed prices from the market once it arrives: start 3.5% better than the AMM, floor 1.5% worse.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !market) return;
    seeded.current = true;
    setStartP(priceStr(market, sell === "qETH" ? 1.035 : 0.965));
    setFloorP(priceStr(market, sell === "qETH" ? 0.985 : 1.015));
  }, [market, sell]);

  const flip = () => {
    const next: TokenSymbol = sell === "qETH" ? "qUSD" : "qETH";
    setSell(next);
    setAmount(next === "qETH" ? "1.50" : "5000");
    setMinOverride(null);
    if (market) {
      setStartP(priceStr(market, next === "qETH" ? 1.035 : 0.965));
      setFloorP(priceStr(market, next === "qETH" ? 0.985 : 1.015));
    }
  };

  const sellAmount = safeParseUnits(amount, DECIMALS[sell]);
  const pStart = safeParseUnits(startP, 6);
  const pFloor = safeParseUnits(floorP, 6);
  const startBuy = sellAmount && pStart ? buyFor(sell, sellAmount, pStart) : 0n;
  const endBuy = minOverride ?? (sellAmount && pFloor ? buyFor(sell, sellAmount, pFloor) : 0n);
  const exclusiveValid = exclusive === "" || isAddress(exclusive);
  const recipientValid = recipient === "" || isAddress(recipient);
  const vault = balances?.tokens[sell].internal ?? 0n;
  const short = !!balances && !!sellAmount && sellAmount > vault;

  const problem =
    !sellAmount || sellAmount === 0n
      ? "Enter an amount"
      : !pStart || pStart === 0n
        ? "Enter a start price"
        : endBuy === 0n
          ? "Enter a minimum"
          : endBuy > startBuy
            ? sell === "qETH"
              ? "Floor above start"
              : "Ceiling below start"
            : !exclusiveValid
              ? "Check exclusive solver"
              : !recipientValid
                ? "Check recipient"
                : null;

  const draft: OrderDraft | null = !problem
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

  // Live preview of the signed message (re-stamped on every edit; the final stamp happens at signing).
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
      setBusy(true);
      const p = await ebb.prepareOrder(address, draft);
      setPrepared(p);
      const ok = await confirmSign(p.data, "Sign order");
      if (!ok) throw new UserRejected();
      await ebb.signAndPostOrder(address, p);
      toast({ tone: "ok", title: "Order posted", body: "ML-DSA-87 · in the book" });
      setPosted(true);
      setTimeout(() => setPosted(false), 2600);
    } catch (err) {
      if (!(err instanceof UserRejected)) toast({ tone: "bad", title: "Not posted", body: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const needSigner = mock === false && !signer;
  // Orders are paid from the vault, so signing is gated on it: an unfunded order would sit in the book unfillable.
  const vaultGate = !needSigner && !!address && !problem ? (!balances ? (balanceError ? "Vault unreadable" : "Reading vault…") : short ? `Deposit ${sell}` : null) : null;
  const toVault = () => navigate(`/vault?deposit=${sell}`);
  const label = busy ? "Signing…" : posted ? "Posted" : needSigner ? "Choose signer" : !address ? "Connect" : (problem ?? vaultGate ?? "Sign order");
  const onGo = needSigner ? openSignerModal : !address ? openConnectModal : short ? toVault : onSign;
  const disabled = busy || posted || (!needSigner && !!address && (!!problem || (!!vaultGate && !short)));

  // Receive field: the floor total. Typing in it sets the floor price for this amount.
  const buyFrac = buy === "qETH" ? 4 : 2;
  const recvShown = recvText ?? (endBuy > 0n ? fmtAmount(endBuy, DECIMALS[buy], buyFrac) : "");
  const onRecv = (v: string) => {
    const clean = v.replace(/[^\d.,]/g, "");
    setRecvText(clean);
    const total = safeParseUnits(clean, DECIMALS[buy]);
    if (total && sellAmount) {
      setMinOverride(total);
      const p = priceFor(sell, sellAmount, total);
      if (p > 0n) setFloorP(formatUnits(p, 6));
    } else setMinOverride(0n);
  };

  const perQeth = (buyTotal: bigint) => {
    if (!sellAmount || buyTotal === 0n) return 0;
    const b = Number(formatUnits(buyTotal, DECIMALS[buy]));
    const s = Number(formatUnits(sellAmount, DECIMALS[sell]));
    return sell === "qETH" ? b / s : s / b;
  };
  const ready = !!sellAmount && startBuy > 0n && endBuy > 0n && endBuy <= startBuy;

  return (
    <div className="card">
      <div className="lab flex items-center justify-between">
        <label htmlFor="sell-amt">You sell</label>
        {balances && (
          <button
            type="button"
            className={`mono text-[13px] font-normal ${short ? "text-warn" : "text-dim hover:text-mut"}`}
            data-explain="vault"
            onClick={() => setAmount(fmtAmount(vault, DECIMALS[sell], sell === "qETH" ? 4 : 2).replace(/,/g, ""))}
            data-tip={short ? "Vault short: deposit on Vault" : "Vault balance"}
            data-tip-pos="right"
          >
            Vault {fmtAmount(vault, DECIMALS[sell], sell === "qETH" ? 3 : 2)} {sell}
          </button>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <input
          id="sell-amt"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={amount}
          placeholder="0"
          onChange={(e) => {
            setAmount(e.target.value.replace(/[^\d.,]/g, ""));
            setMinOverride(null);
            setRecvText(null);
          }}
          className={`big min-w-0 flex-1 bg-transparent outline-none ${bigSize(amount)}`}
        />
        <TokenPill token={sell} onSwitch={flip} />
      </div>

      <div className="relative my-1.5 h-7">
        <div className="absolute inset-x-0 top-[13px] h-[2px] bg-line" />
        <button
          type="button"
          onClick={flip}
          className="absolute left-1/2 top-0 grid h-7 w-11 -translate-x-1/2 place-items-center rounded-[10px] bg-s3 hover:bg-s4"
          aria-label={`Flip: sell ${buy}`}
        >
          <ArrowDown className="size-4" strokeWidth={2.5} />
        </button>
      </div>

      <label htmlFor="recv-amt" className="lab block">
        You receive at least
      </label>
      <div className="mt-2 flex items-center justify-between gap-3">
        <input
          id="recv-amt"
          data-explain="floor"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={recvShown}
          placeholder="0"
          onChange={(e) => onRecv(e.target.value)}
          onBlur={() => setRecvText(null)}
          className={`big min-w-0 flex-1 bg-transparent outline-none ${bigSize(recvShown)}`}
        />
        <TokenPill token={buy} onSwitch={flip} />
      </div>

      <div className="mt-[22px] grid grid-cols-2 gap-2.5">
        <label className="well block px-4 py-3.5" data-explain="start">
          <span className="text-[13px] font-semibold text-mut">Start price</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={startP}
            placeholder="0.00"
            onChange={(e) => setStartP(e.target.value.replace(/[^\d.,]/g, ""))}
            className="mt-1.5 block w-full bg-transparent text-[24px] font-bold tracking-[-0.03em] outline-none"
          />
        </label>
        <div className="well px-4 py-3.5">
          <span className="text-[13px] font-semibold text-mut">Duration</span>
          <Chips label="Duration" value={decay} options={DURATIONS} onChange={setDecay} className="mt-2" />
        </div>
      </div>

      <EbbPreview
        key={`${decay}`}
        ready={ready}
        start={perQeth(startBuy)}
        floor={perQeth(endBuy)}
        amm={market !== undefined ? Number(market) / 1e6 : undefined}
        decay={decay}
        unit="qUSD"
      />

      <button
        type="button"
        onClick={() => setDetails((v) => !v)}
        aria-expanded={details}
        className="mt-4 flex w-full items-center justify-between px-1 font-semibold text-mut hover:text-fg"
      >
        Details
        <span className="flex items-center gap-2.5 font-medium text-dim">
          <span className="mono text-[13px]">ML-DSA-87</span>
          <ChevronDown className={`size-3.5 transition-transform ${details ? "rotate-180" : ""}`} strokeWidth={2.5} />
        </span>
      </button>
      {details && (
        <div className="well rise mt-3 space-y-3 p-4 text-[14px]">
          <Row k="Partial fills">
            <Toggle checked={partial} onChange={setPartial} label="Partial fills" />
          </Row>
          <Row k="+ grace" tip="Stays fillable at the floor after the ebb">
            <Chips label="Grace" size="sm" value={ext} options={GRACE} onChange={setExt} className="w-[180px]" />
          </Row>
          <Row k="Exclusive solver">
            <div className="flex w-[240px] gap-1.5">
              <AddrField value={exclusive} onChange={setExclusive} placeholder="anyone" invalid={!exclusiveValid} label="Exclusive solver" />
              {exclusive && (
                <span className="field w-[64px] shrink-0 !px-2">
                  <input
                    aria-label="Exclusive for seconds"
                    value={exclusiveSecs}
                    onChange={(e) => setExclusiveSecs(e.target.value.replace(/\D/g, ""))}
                    className="mono w-full bg-transparent text-[12px] outline-none"
                  />
                  <span className="mono text-[12px] text-dim">s</span>
                </span>
              )}
            </div>
          </Row>
          <Row k="Recipient">
            <div className="w-[240px]">
              <AddrField value={recipient} onChange={setRecipient} placeholder="you" invalid={!recipientValid} label="Recipient" />
            </div>
          </Row>
          {prepared && draft && <MessageBlock prefix={prepared.prefix} data={prepared.data} />}
          <Row k="Signature">
            <span className="mono text-[13px]" data-tip="4,627 bytes · checked on chain by pqcVerify" data-tip-pos="right">
              ML-DSA-87
            </span>
          </Row>
        </div>
      )}

      <button type="button" className="btn-go mt-4" data-explain="sign" disabled={disabled} data-done={posted} onClick={() => onGo?.()}>
        {busy && <Spinner className="size-5" />}
        {label}
      </button>
    </div>
  );
}

function Row({ k, tip, children }: { k: string; tip?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <span className="font-semibold text-mut" data-tip={tip} data-tip-pos="left">
        {k}
      </span>
      {children}
    </div>
  );
}

function AddrField({ value, onChange, placeholder, invalid, label }: { value: string; onChange: (v: string) => void; placeholder: string; invalid: boolean; label: string }) {
  return (
    <span className="field h-8 min-w-0 flex-1 !rounded-[8px]" data-invalid={invalid}>
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
        placeholder={`0x… ${placeholder}`}
        autoComplete="off"
        spellCheck={false}
        className="mono min-w-0 flex-1 bg-transparent text-[12px] outline-none"
      />
    </span>
  );
}

/**
 * The live ebb preview: the order's price stepping from start to floor in real time, the countdown to the
 * floor, and the segmented bar with the AMM level marked. Preview only; nothing is posted until you sign.
 */
function EbbPreview({ ready, start, floor, amm, decay, unit }: { ready: boolean; start: number; floor: number; amm?: number; decay: number; unit: string }) {
  const now = useNow(100);
  const [t0] = useState(() => Date.now());
  const cycle = (decay + 4) * 1000;
  const el = (((now - t0) % cycle) + cycle) % cycle;
  const p = Math.min(1, el / 1000 / decay);
  const v = start + (floor - start) * p;
  const left = Math.max(0, Math.ceil(decay - el / 1000));
  const ammK = ready && amm !== undefined && start !== floor ? (amm - floor) / (start - floor) : undefined;
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <div className="well mt-2.5 p-4" aria-label="Ebb preview" data-explain="preview">
      <p className="mono mb-2 text-[11px] uppercase tracking-[0.1em] text-dim">Preview · if you sign now</p>
      <div className="flex items-end justify-between">
        <span className={`text-[40px] font-bold leading-none tracking-[-0.04em] ${ready ? "text-lime" : "text-dim"}`}>
          {ready ? px(v) : "–"}
          <small className="ml-1.5 text-[15px] font-semibold tracking-normal text-mut">{unit}</small>
        </span>
        <span className="mono rounded-[10px] bg-s3 px-2.5 py-1.5 text-[16px] font-semibold" data-tip="To the floor" data-tip-pos="right">
          {ready ? clock : "–:––"}
        </span>
      </div>
      <div className="mt-3.5">
        <EbbBar remaining={ready ? 1 - p : 0} amm={ammK} />
      </div>
      <div className="mono relative mt-2 flex justify-between text-[12px] text-dim">
        <span>{ready ? px(floor, 0) : "floor"}</span>
        {ammK !== undefined && ammK >= 0 && ammK <= 1 && (
          <span className="absolute -translate-x-1/2 text-mut" style={{ left: `${ammK * 100}%` }} data-tip={`AMM ${px(amm ?? 0)}`}>
            AMM
          </span>
        )}
        <span>{ready ? px(start, 0) : "start"}</span>
      </div>
    </div>
  );
}
