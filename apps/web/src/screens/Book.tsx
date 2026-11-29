import { AnimatePresence, motion } from "motion/react";
import { memo, useMemo, useState } from "react";
import { formatUnits } from "viem";
import { Segmented } from "../components/controls";
import { useFeedback } from "../components/feedback";
import { TideBar } from "../components/OrderLive";
import { orderNumbers, timeLeftLabel } from "../lib/orderLive";
import { TideChart } from "../components/TideChart";
import { SheetHead, Skeleton, StatusChip, TxLink } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useMaker } from "../data/hooks";
import { useEbb } from "../data/store";
import type { EbbConfig, FillEvent, Hex, OrderRow, SolverLogEvent, WindowEvent } from "../data/types";
import { decayedBuyAmountAtMs, decayProgress } from "../lib/ebb";
import { fmtAmount, fmtClock, shortHex } from "../lib/format";
import { ZERO_ADDRESS } from "../lib/ebb";
import { orderView, symOf } from "../lib/tokens";
import { useNow } from "../lib/useNow";

type Filter = "open" | "mine" | "history";

const isLive = (r: OrderRow) => r.status === "open" || r.status === "partial";

export function BookScreen() {
  const status = useEbb((s) => s.status);
  const orders = useEbb((s) => s.orders);
  const cfg = useEbb((s) => s.config);
  const { address } = useMaker();
  const [filter, setFilter] = useState<Filter>("open");
  const [view, setView] = useState<"table" | "plates">("table");
  const [selected, setSelected] = useState<Set<Hex>>(new Set());
  const [focus, setFocus] = useState<Hex | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const { confirmSign, toast } = useFeedback();

  const rows = useMemo(() => {
    const all = [...orders.values()];
    const mine = (r: OrderRow) => !!address && r.order.maker === address;
    const list = filter === "open" ? all.filter(isLive) : filter === "mine" ? all.filter(mine) : all.filter((r) => !isLive(r));
    return list.sort((a, b) => {
      if (filter !== "history" && isLive(a) !== isLive(b)) return isLive(a) ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
  }, [orders, filter, address]);

  const focusRow = (focus && orders.get(focus)) || rows.find((r) => isLive(r) && r.order.maker === address) || rows.find(isLive) || rows[0] || latest(orders);

  const mySelectable = rows.filter((r) => isLive(r) && r.order.maker === address);
  const sel = [...selected].filter((h) => {
    const r = orders.get(h);
    return r && isLive(r);
  });

  const toggle = (h: Hex) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(h)) n.delete(h);
      else n.add(h);
      return n;
    });

  const cancel = async (hashes: Hex[]) => {
    if (!address || !hashes.length) return;
    setCancelling(true);
    try {
      const r = await ebb.cancel(address, hashes, confirmSign);
      toast({
        tone: "ok",
        title: `Cancelled ${hashes.length} order${hashes.length > 1 ? "s" : ""}`,
        body: "One ML-DSA-87 signature, relayed on chain.",
        txHash: r.txHash,
      });
      setSelected(new Set());
    } catch (e) {
      if (!(e instanceof UserRejected)) toast({ tone: "bad", title: "Orders not cancelled", body: e instanceof Error ? e.message : String(e) });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-12">
      <div className="flex min-w-0 flex-col gap-8">
        <div>
          <h1 id="book-h" className="title text-[34px]">
            Order book
          </h1>
          <MarketLine />
        </div>

        {focusRow && <FocusChart row={focusRow} cfg={cfg} mine={focusRow.order.maker === address} />}

        <section className="min-w-0" aria-labelledby="book-h">
          <div className="flex flex-wrap items-end gap-3 border-b border-ink pb-2">
            <h2 className="sub mr-auto">Tide table</h2>
            <div className="w-[270px]">
              <Segmented
                hideLabel
                label="Show"
                value={filter}
                onChange={(v) => setFilter(v)}
                options={[
                  { value: "open", label: "Open" },
                  { value: "mine", label: "Mine" },
                  { value: "history", label: "History" },
                ]}
              />
            </div>
            <div className="w-[160px]">
              <Segmented
                hideLabel
                label="Layout"
                value={view}
                onChange={(v) => setView(v)}
                options={[
                  { value: "table", label: "Table" },
                  { value: "plates", label: "Curves" },
                ]}
              />
            </div>
          </div>

          <AnimatePresence>
            {sel.length > 0 && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden border-b border-rule bg-buff"
              >
                <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-[14px]">
                  <span className="font-bold text-ink">{sel.length} selected</span>
                  <span className="text-ink-2">One ML-DSA-87 signature cancels them all.</span>
                  <button type="button" className="btn btn-quiet ml-auto h-9 min-h-9 bg-sheet" onClick={() => setSelected(new Set())}>
                    Clear
                  </button>
                  <button type="button" className="btn btn-danger h-9 min-h-9" disabled={cancelling} onClick={() => cancel(sel)}>
                    Cancel {sel.length} order{sel.length > 1 ? "s" : ""}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {status === "loading" ? (
            <div className="space-y-px pt-2">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-11" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="py-10">
              <p className="text-[16px] font-bold text-ink">
                {filter === "mine" ? "You have no orders yet." : filter === "open" ? "No open orders." : "No settled orders yet."}
              </p>
              <p className="note mt-1">Sign one on the Trade page. It appears here within a block.</p>
              <a href="#/trade" className="btn btn-primary mt-4">
                New order
              </a>
            </div>
          ) : view === "table" ? (
            <OrderTable
              rows={rows}
              cfg={cfg}
              me={address}
              selected={selected}
              onToggle={toggle}
              onFocus={setFocus}
              focus={focusRow?.orderHash}
              onCancel={(h) => cancel([h])}
              allSelectable={mySelectable.length}
              onSelectAll={() => setSelected(new Set(mySelectable.map((r) => r.orderHash)))}
            />
          ) : (
            <div className="grid border-l border-rule sm:grid-cols-2 2xl:grid-cols-3">
              {rows.map((r) => (
                <OrderPlate
                  key={r.orderHash}
                  row={r}
                  cfg={cfg}
                  mine={r.order.maker === address}
                  focused={focusRow?.orderHash === r.orderHash}
                  selected={selected.has(r.orderHash)}
                  onToggle={() => toggle(r.orderHash)}
                  onFocus={() => setFocus(r.orderHash)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <aside className="flex min-w-0 flex-col gap-9 xl:border-l xl:border-rule xl:pl-10" aria-label="Settlement activity">
        <WindowSection />
        <FillsFeed />
        <SolverLog />
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ market line

function MarketLine() {
  const market = useEbb((s) => s.market);
  const hist = useEbb((s) => s.marketHistory);
  const orders = useEbb((s) => s.orders);
  const fills = useEbb((s) => s.fills);
  const open = [...orders.values()].filter(isLive).length;
  const since = (market?.ts ?? 0) / 1000 - 300;
  const recent = fills.filter((f) => f.timestamp >= since);
  const withFloor = recent.filter((f) => f.floorBuyAmount > 0n);
  const improve = withFloor.reduce((acc, f) => acc + Number(((f.buyAmount - f.floorBuyAmount) * 10000n) / f.floorBuyAmount) / 100, 0);
  const avgImprove = withFloor.length ? improve / withFloor.length : 0;
  const solvers = new Set(recent.map((f) => f.solverName)).size || 0;

  const pts = hist.slice(-60).map((h) => Number(h.price) / 1e6);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${(i / Math.max(1, pts.length - 1)) * 80} ${15 - ((p - min) / Math.max(1e-9, max - min)) * 12}`).join(" ");

  return (
    <p className="mt-2 max-w-[92ch] text-[15px] leading-relaxed text-ink-2">
      The AMM pays <span className="fig text-[17px] font-semibold text-ink">{market ? fmtAmount(market.price, 6, 2) : "…"}</span> qUSD per qETH
      {pts.length > 2 && max - min > max * 1e-5 && (
        <svg viewBox="0 0 80 18" className="mx-1.5 inline-block h-[14px] w-[64px] align-[-1px]" aria-hidden>
          <path d={path} fill="none" stroke="var(--color-ink-2)" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      )}
      . <span className="fig text-ink">{open}</span> order{open === 1 ? "" : "s"} open, every one signed with ML-DSA-87.{" "}
      {recent.length > 0 ? (
        <>
          <span className="fig text-ink">{recent.length}</span> fill{recent.length === 1 ? "" : "s"} in the last 5 minutes from{" "}
          <span className="fig text-ink">{solvers}</span> solver{solvers === 1 ? "" : "s"}
          {withFloor.length > 0 && (
            <>
              , paying on average <span className="fig font-semibold text-fix">{avgImprove.toFixed(2)}%</span> above the floor
            </>
          )}
          .
        </>
      ) : (
        "No fills in the last 5 minutes."
      )}
    </p>
  );
}

// ------------------------------------------------------------------ focus chart

function FocusChart({ row, cfg, mine }: { row: OrderRow; cfg: EbbConfig | undefined; mine: boolean }) {
  const now = useNow(40);
  const market = useEbb((s) => s.market?.price);
  const fills = useEbb((s) => s.fills);
  const o = row.order;
  const v = orderView(o, cfg);
  // Everything on the plot is qUSD per qETH; the total owed is the secondary line in the header.
  const mkt = market !== undefined ? Number(market) / 1e6 : undefined;
  const orderFills = fills
    .filter((f) => f.orderHash === row.orderHash && f.sellFill > 0n)
    .map((f) => ({ t: f.timestamp, price: v.priceOf((f.buyAmount * o.sellAmount) / f.sellFill) }));
  const { owed, phase, toFloor, left } = orderNumbers(row, now);
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const chartNow = isLive(row) ? now : Math.min(now, (orderFills[0]?.t ?? o.deadline) * 1000);
  const live = isLive(row);
  const ceiling = v.sell === "qUSD";

  return (
    <section aria-label="Selected order">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-1 border-b border-ink pb-2">
        <div className="min-w-0">
          <p className="sub">
            <span className="fig text-[16px]">{fmtAmount(o.sellAmount, v.sd, v.sellFrac)}</span> {v.sell} for {v.buy}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] text-ink-2">
            <StatusChip status={row.status} funded={row.funded} />
            {mine && <span className="bg-buff px-1.5 pt-0.5 font-semibold text-ink">Your order</span>}
            <span className="hash">{shortHex(row.orderHash, 10, 6)}</span>
          </p>
        </div>
        <div className="ml-auto text-right">
          {live ? (
            <>
              <p className="fig live text-[30px] font-semibold leading-none text-ink">
                {fmt(v.priceOf(owed))} <span className="font-sans text-[14px] font-semibold not-italic text-ink-2">qUSD per qETH now</span>
              </p>
              <p className="mt-1 text-[13px] text-ink-2">
                <span className="fig">{fmtAmount(o.sellAmount, v.sd, v.sellFrac)}</span> {v.sell} for <span className="fig text-ink">{fmtAmount(owed, v.bd, v.buyFrac)}</span>{" "}
                {v.buy} if filled now
              </p>
            </>
          ) : (
            <p className="text-[13px] font-semibold text-ink-2">Closed</p>
          )}
        </div>
      </div>
      <div className="mt-3">
        <TideChart
          start={v.priceOf(o.startBuyAmount)}
          floor={v.priceOf(o.endBuyAmount)}
          valueAt={(t) => v.priceOf(decayedBuyAmountAtMs(o, t * 1000))}
          reversed={ceiling}
          axisLabel="qUSD per qETH"
          startTime={o.startTime}
          endTime={o.endTime}
          deadline={o.deadline}
          nowMs={chartNow}
          market={live ? mkt : undefined}
          unit="qUSD"
          fills={orderFills}
          nowLabel={live ? (phase === "floor" ? (ceiling ? "at ceiling" : "at floor") : phase === "pending" ? "not started" : "now") : "closed"}
          format={fmt}
          height={205}
        />
      </div>
      <p className="note mt-2">
        {live
          ? `${cap(timeLeftLabel(phase, toFloor, left, v.sell === "qETH" ? "floor" : "ceiling"))}. A solver fills once the AMM pays more than the curve plus gas.`
          : row.status === "filled"
            ? "Filled. The fix marks where and at what price."
            : row.status === "cancelled"
              ? "Cancelled by the maker's ML-DSA-87 signature."
              : "Expired at the deadline without a fill."}
        {o.exclusiveFiller !== ZERO_ADDRESS && now / 1000 < o.exclusivityEnd && (
          <span className="font-semibold text-magenta">
            {" "}
            Only {shortHex(o.exclusiveFiller)} may fill it for {Math.ceil(o.exclusivityEnd - now / 1000)}s more.
          </span>
        )}
      </p>
    </section>
  );
}

// ------------------------------------------------------------------ table

interface TableProps {
  rows: OrderRow[];
  cfg: EbbConfig | undefined;
  me: string | undefined;
  selected: Set<Hex>;
  focus?: Hex;
  onToggle: (h: Hex) => void;
  onFocus: (h: Hex) => void;
  onCancel: (h: Hex) => void;
  allSelectable: number;
  onSelectAll: () => void;
}

function OrderTable({ rows, cfg, me, selected, focus, onToggle, onFocus, onCancel, allSelectable, onSelectAll }: TableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="ledger w-full min-w-[760px] border-collapse text-[14px]">
        <thead>
          <tr className="border-b border-ink-3">
            <th scope="col" className="w-9 pl-1 pr-3">
              {allSelectable > 0 ? (
                <input type="checkbox" aria-label="Select all my open orders" className="size-4 accent-[var(--color-ink)]" onChange={(e) => (e.target.checked ? onSelectAll() : null)} />
              ) : (
                <span className="sr-only">Select</span>
              )}
            </th>
            <th scope="col" className="pr-4">
              Signed
            </th>
            <th scope="col" className="pr-4">
              Order
            </th>
            <th scope="col" className="pr-4 !text-right">
              Owed now
            </th>
            <th scope="col" className="pr-4 !text-right">
              qUSD per qETH
            </th>
            <th scope="col" className="w-[160px] pr-4">
              Start to datum
            </th>
            <th scope="col" className="pr-3">
              Status
            </th>
            <th scope="col" className="pr-1 text-right">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <OrderTr
              key={r.orderHash}
              row={r}
              cfg={cfg}
              mine={!!me && r.order.maker === me}
              selected={selected.has(r.orderHash)}
              focused={focus === r.orderHash}
              heavy={i % 5 === 4 && i !== rows.length - 1}
              onToggle={onToggle}
              onFocus={onFocus}
              onCancel={onCancel}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const OrderTr = memo(function OrderTr({
  row,
  cfg,
  mine,
  selected,
  focused,
  heavy,
  onToggle,
  onFocus,
  onCancel,
}: {
  row: OrderRow;
  cfg: EbbConfig | undefined;
  mine: boolean;
  selected: boolean;
  focused: boolean;
  heavy: boolean;
  onToggle: (h: Hex) => void;
  onFocus: (h: Hex) => void;
  onCancel: (h: Hex) => void;
}) {
  const now = useNow(50);
  const o = row.order;
  const v = orderView(o, cfg);
  const live = isLive(row);
  const { owed, phase, toFloor, left } = orderNumbers(row, now);
  const filledPct = o.sellAmount ? Number((row.filledSell * 100n) / o.sellAmount) : 0;
  return (
    <tr
      onClick={() => onFocus(row.orderHash)}
      className={`cursor-pointer align-top ${heavy ? "border-b border-ink-3" : "border-b border-rule"} last:border-b-0 ${
        mine ? "bg-buff/60" : ""
      } ${focused ? "shadow-[inset_3px_0_0_var(--color-magenta)]" : "hover:bg-paper-2"} ${live ? "text-ink" : "text-ink-2"}`}
      aria-selected={focused}
    >
      <td className="pl-1" onClick={(e) => e.stopPropagation()}>
        {mine && live ? (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(row.orderHash)}
            aria-label={`Select order ${shortHex(row.orderHash)}`}
            className="mt-0.5 size-4 accent-[var(--color-ink)]"
          />
        ) : null}
      </td>
      <td className="fig whitespace-nowrap pr-4 text-[14px]">{fmtClock(row.createdAt * 1000)}</td>
      <td className="pr-4">
        <div className="whitespace-nowrap">
          <span className="fig font-semibold">{fmtAmount(o.sellAmount, v.sd, v.sellFrac)}</span> {v.sell} <span className="text-ink-2">for {v.buy}</span>
          {mine && <span className="ml-2 text-[12px] font-bold text-ink">yours</span>}
        </div>
        <div className="mt-0.5 whitespace-nowrap text-[12px] text-ink-3">
          <span className="hash">{shortHex(row.orderHash, 8, 4)}</span>
          {o.partiallyFillable && <span className="ml-2">partial fills</span>}
          {filledPct > 0 && filledPct < 100 && <span className="ml-2 font-semibold text-fix">{filledPct}% filled</span>}
        </div>
      </td>
      <td className="whitespace-nowrap pr-4 text-right">
        {live ? (
          <>
            <span className="fig live text-[16px] font-semibold">{fmtAmount(owed, v.bd, v.buyFrac)}</span>
            <span className="ml-1 text-[12px] text-ink-2">{v.buy}</span>
          </>
        ) : (
          "–"
        )}
      </td>
      <td className="whitespace-nowrap pr-4 text-right">
        <span className={`fig text-[15px] ${live ? "live" : ""}`}>
          {live ? v.priceOf(owed).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–"}
        </span>
        <div className="text-[12px] text-ink-3">
          {v.sell === "qETH" ? "floor" : "ceiling"} <span className="fig">{v.priceOf(o.endBuyAmount).toLocaleString("en-US", { maximumFractionDigits: 0 })}</span>
        </div>
      </td>
      <td className="pr-4 pt-[11px]">
        <TideBar row={row} nowMs={now} className="min-w-[120px]" />
        <div className="fig mt-0.5 whitespace-nowrap text-[13px] text-ink-2">{timeLeftLabel(phase, toFloor, left, v.sell === "qETH" ? "floor" : "ceiling")}</div>
      </td>
      <td className="pr-3">
        <StatusChip status={row.status} funded={row.funded} />
      </td>
      <td className="pr-1 text-right" onClick={(e) => e.stopPropagation()}>
        {mine && live && (
          <button
            type="button"
            onClick={() => onCancel(row.orderHash)}
            className="-my-1 h-8 px-2 text-[13px] font-semibold text-red underline decoration-red/40 underline-offset-[3px] hover:decoration-red"
            aria-label={`Cancel order ${shortHex(row.orderHash)}`}
            title="Cancel with one ML-DSA-87 signature"
          >
            Cancel
          </button>
        )}
      </td>
    </tr>
  );
});

/** One order as a small multiple: its own curve, water and sounding at a common size. */
function OrderPlate({
  row,
  cfg,
  mine,
  focused,
  selected,
  onToggle,
  onFocus,
}: {
  row: OrderRow;
  cfg: EbbConfig | undefined;
  mine: boolean;
  focused: boolean;
  selected: boolean;
  onToggle: () => void;
  onFocus: () => void;
}) {
  const now = useNow(50);
  const o = row.order;
  const v = orderView(o, cfg);
  const live = isLive(row);
  const { owed, phase, toFloor, left } = orderNumbers(row, now);
  const start = decayedBuyAmountAtMs(o, o.startTime * 1000);
  const p = live ? decayProgress(o, now) : row.status === "filled" ? 1 : decayProgress(o, now);

  // Plot: x is time from start to deadline, y spans start (top) to floor (bottom) with room for water below.
  const W = 240;
  const H = 64;
  const span = Math.max(1, o.deadline - o.startTime);
  const xEnd = ((o.endTime - o.startTime) / span) * W;
  const yTop = 8;
  const yDatum = 46;
  const nowX = Math.min(W, Math.max(0, (now / 1000 - o.startTime) / span) * W);
  const yLevel = yTop + p * (yDatum - yTop);

  return (
    <article className={`relative border-b border-r border-rule p-4 ${mine ? "bg-buff/60" : "bg-sheet"} ${focused ? "shadow-[inset_3px_0_0_var(--color-magenta)]" : ""}`}>
      <div className="flex items-baseline gap-2 text-[14px]">
        <span className="fig font-semibold">{fmtAmount(o.sellAmount, v.sd, v.sellFrac)}</span> {v.sell}
        <span className="text-ink-2">for {v.buy}</span>
        <span className="ml-auto">
          <StatusChip status={row.status} funded={row.funded} />
        </span>
      </div>
      <button type="button" onClick={onFocus} className="mt-2 block w-full text-left" aria-label={`Show order ${shortHex(row.orderHash)} on the main chart`}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden>
          <rect x="0" y={yLevel} width={W} height={Math.max(0, yDatum - yLevel)} fill="var(--color-shoal)" />
          <rect x="0" y={yDatum} width={W} height={H - yDatum} fill="var(--color-shoal-deep)" opacity="0.7" />
          <line x1="0" x2={W} y1={yDatum} y2={yDatum} stroke="var(--color-ink)" strokeWidth="1.2" />
          <path d={`M 0 ${yTop} L ${xEnd} ${yDatum} L ${W} ${yDatum}`} fill="none" stroke="var(--color-ink)" strokeWidth="1.8" />
          {live && (
            <>
              <line x1={nowX} x2={nowX} y1="0" y2={yLevel} stroke="var(--color-magenta)" strokeWidth="1.4" />
              <rect x={nowX - 2.5} y={yLevel - 6} width="5" height="6" fill="var(--color-magenta)" />
            </>
          )}
          <rect x="0.5" y="0.5" width={W - 1} height={H - 1} fill="none" stroke="var(--color-ink-3)" />
        </svg>
      </button>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-[12px] text-ink-2" aria-label="Price, qUSD per qETH">
        <div>
          <dt>Start</dt>
          <dd className="fig text-[14px] text-ink">{px(v.priceOf(start))}</dd>
        </div>
        <div>
          <dt>{live ? "Now" : "Closed"}</dt>
          <dd className="fig live text-[14px] font-semibold text-magenta">{live ? px(v.priceOf(owed)) : "–"}</dd>
        </div>
        <div className="text-right">
          <dt>{v.sell === "qETH" ? "Floor" : "Ceiling"}</dt>
          <dd className="fig text-[14px] text-ink">{px(v.priceOf(o.endBuyAmount))}</dd>
        </div>
      </dl>
      <div className="mt-2 flex items-center justify-between text-[12.5px] text-ink-2">
        <span className="fig text-[13px]">{timeLeftLabel(phase, toFloor, left, v.sell === "qETH" ? "floor" : "ceiling")}</span>
        {mine && live && (
          <label className="inline-flex items-center gap-2 font-semibold text-ink">
            <input type="checkbox" checked={selected} onChange={onToggle} className="size-4 accent-[var(--color-ink)]" />
            Select
          </label>
        )}
      </div>
    </article>
  );
}

// ------------------------------------------------------------------ right rail

function WindowSection() {
  const w = useEbb((s) => s.window);
  const ready = useEbb((s) => s.status === "ready");
  if (!w)
    return (
      <section aria-labelledby="win-h">
        <SheetHead id="win-h" title="Solver window" sub="The contract-scoped EVM window solvers pay gas from" />
        {ready ? <p className="note py-3">No window activity yet. It shows up when a solver opens or renews its window.</p> : <Skeleton className="mt-3 h-16" />}
      </section>
    );
  return <WindowView w={w} />;
}

/** A graduated gauge: ten divisions, ink for what's left, ochre once under a fifth. */
function Meter({ label, value, total, fmt }: { label: string; value: number; total: number; fmt: (n: number) => string }) {
  const pct = total ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
  const low = pct < 20;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="text-ink-2">{label}</span>
        <span className={`fig ${low ? "font-semibold text-ochre" : "text-ink"}`}>
          {fmt(value)} <span className="text-ink-3">of {fmt(total)}</span>
        </span>
      </div>
      <div className="relative mt-1 h-[7px] border border-ink-3 bg-sheet">
        <div className={`h-full transition-[width] duration-700 ${low ? "bg-ochre" : "bg-ink"}`} style={{ width: `${pct}%` }} />
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="absolute -bottom-[4px] h-[3px] w-px bg-ink-3" style={{ left: `${(i + 1) * 10}%` }} />
        ))}
      </div>
    </div>
  );
}

function WindowView({ w }: { w: WindowEvent }) {
  const tone = w.status === "open" ? "text-fix" : w.status === "renewing" ? "text-ochre" : "text-red";
  return (
    <section aria-labelledby="win-h">
      <SheetHead
        id="win-h"
        title="Solver window"
        sub={`${w.solver}, ${w.allowedTargets.length ? `scoped to ${w.allowedTargets.length} contract${w.allowedTargets.length === 1 ? "" : "s"}` : "contract-scoped"}`}
        aside={<span className={`text-[13px] font-bold ${tone}`}>{w.status === "open" ? "Open" : w.status === "renewing" ? "Renewing" : "Closed"}</span>}
      />
      <div className="space-y-4 pt-3">
        {w.blocksRemaining !== null && w.blocksTotal !== null && (
          <Meter label="Blocks left" value={w.blocksRemaining} total={w.blocksTotal} fmt={(n) => n.toLocaleString("en-US")} />
        )}
        {w.txsRemaining !== null && w.txsTotal !== null && <Meter label="Txs left" value={w.txsRemaining} total={w.txsTotal} fmt={(n) => String(n)} />}
        {w.budgetRemaining !== null && w.budgetTotal !== null && (
          <Meter
            label="Gas budget, QOR"
            value={Number(formatUnits(w.budgetRemaining, 18))}
            total={Number(formatUnits(w.budgetTotal, 18))}
            fmt={(n) => n.toFixed(2)}
          />
        )}
        {w.message && <p className="hash border-l-2 border-rule pl-2 text-[12px] text-ink-2">{w.message}</p>}
        <p className="note">
          Renewed <span className="fig text-ink">{w.renewals}</span> time{w.renewals === 1 ? "" : "s"}. Makers never open a window. Solvers pay gas from their own, and it can
          only call the contracts it lists.
        </p>
      </div>
    </section>
  );
}

/** Keys present at first render don't get the "just entered" highlight; later ones do. */
function useArrivals<T>(items: readonly T[], key: (t: T) => string) {
  const [seen] = useState(() => new Set(items.map(key)));
  return (t: T) => !seen.has(key(t));
}

function FillsFeed() {
  const fills = useEbb((s) => s.fills);
  const cfg = useEbb((s) => s.config);
  const isNew = useArrivals(fills, (f) => f.txHash);
  return (
    <section aria-labelledby="fills-h">
      <SheetHead id="fills-h" title="Fills" sub="Each paid at or above the signed curve. Percent is over the floor." />
      {fills.length === 0 ? (
        <p className="note py-3">No fills yet. A solver fills an order once its price falls below what the AMM pays.</p>
      ) : (
        <ul className="max-h-[360px] overflow-y-auto">
          {fills.slice(0, 14).map((f) => (
            <li key={f.txHash} className={`border-b border-rule py-2 last:border-0 ${isNew(f) ? "settle" : ""}`}>
              <FillRow f={f} cfg={cfg} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FillRow({ f, cfg }: { f: FillEvent; cfg: EbbConfig | undefined }) {
  const sell = symOf(f.sellToken, cfg);
  const buy = symOf(f.buyToken, cfg);
  const sd = sell === "qETH" ? 18 : 6;
  const bd = buy === "qETH" ? 18 : 6;
  // Both come from the on-chain Filled event: buyAmount is what the solver actually paid for sellFill.
  const bps = f.floorBuyAmount > 0n ? Number(((f.buyAmount - f.floorBuyAmount) * 10000n) / f.floorBuyAmount) / 100 : null;
  const price =
    sell === "qETH"
      ? Number(formatUnits(f.buyAmount, bd)) / Number(formatUnits(f.sellFill, sd))
      : Number(formatUnits(f.sellFill, sd)) / Number(formatUnits(f.buyAmount, bd));
  return (
    <div className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 gap-y-0.5 text-[13.5px]">
      <span className="fig text-ink-2">{fmtClock(f.timestamp * 1000)}</span>
      <span className="text-ink">
        <span className="fig">{fmtAmount(f.sellFill, sd, sell === "qETH" ? 3 : 0)}</span> {sell} for <span className="fig">{fmtAmount(f.buyAmount, bd, buy === "qETH" ? 4 : 2)}</span>{" "}
        {buy}
      </span>
      <span className="fig text-right font-semibold text-fix" title="Above the floor price for this fill">
        {bps === null ? "–" : `+${bps.toFixed(2)}%`}
      </span>
      <span />
      <span className="text-[12px] text-ink-2">
        {f.solverName ?? shortHex(f.filler)} at{" "}
        <span className="fig" title="Price paid, at the block the fill was mined. The curve keeps falling while the tx is in flight.">
          {price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
        {f.cachedApproval && <span className="text-ink-3">, cached key</span>}
      </span>
      <span className="text-right text-[12px]">
        <TxLink hash={f.txHash} label={shortHex(f.txHash, 6, 4)} />
      </span>
    </div>
  );
}

const LEVEL_TONE: Record<SolverLogEvent["level"], string> = {
  info: "text-ink",
  quote: "text-ink-2",
  idle: "text-ink-3 italic",
  fill: "text-fix font-medium",
  warn: "text-ochre",
  window: "text-ink",
  error: "text-red font-medium",
};

function SolverLog() {
  const logs = useEbb((s) => s.logs);
  return (
    <section aria-labelledby="log-h">
      <SheetHead id="log-h" title="Solver log" sub="Streamed from the relay, newest first" />
      <ol className="hash mt-1 max-h-[300px] overflow-y-auto text-[11.5px] leading-[1.6]" aria-live="off">
        {logs.length === 0 && <li className="py-2 font-sans text-[13px] text-ink-2">Waiting for a solver to connect.</li>}
        {[...logs]
          .reverse()
          .slice(0, 60)
          .map((l) => (
            <li key={l.id} className="grid grid-cols-[56px_60px_1fr] gap-2 border-b border-grid py-0.5">
              <span className="text-ink-3">{fmtClock(l.ts)}</span>
              <span className={l.solver === "attacker" ? "font-medium text-red" : "text-ink-2"}>{l.solver}</span>
              <span className={`${LEVEL_TONE[l.level]} break-words`}>{l.msg}</span>
            </li>
          ))}
      </ol>
    </section>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const px = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The most recent order of any status, so the chart has something to show when the filter is empty. */
const latest = (orders: ReadonlyMap<Hex, OrderRow>): OrderRow | undefined => [...orders.values()].sort((a, b) => b.createdAt - a.createdAt)[0];
