import { AnimatePresence, motion } from "motion/react";
import { LayoutGrid, Rows3, X } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { formatUnits } from "viem";
import { Segmented } from "../components/controls";
import { useFeedback } from "../components/feedback";
import { TideBar } from "../components/OrderLive";
import { orderNumbers, timeLeftLabel } from "../lib/orderLive";
import { TideChart } from "../components/TideChart";
import { PanelHead, Skeleton, StatusChip, TokenDot, TxLink } from "../components/ui";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useMaker } from "../data/hooks";
import { useEbb } from "../data/store";
import type { EbbConfig, FillEvent, Hex, OrderRow, SolverLogEvent, WindowEvent } from "../data/types";
import { decayedBuyAmountAtMs } from "../lib/ebb";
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
  const [view, setView] = useState<"table" | "cards">("table");
  const [selected, setSelected] = useState<Set<Hex>>(new Set());
  const [focus, setFocus] = useState<Hex | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const { confirmSign, toast } = useFeedback();

  const rows = useMemo(() => {
    const all = [...orders.values()];
    const mine = (r: OrderRow) => !!address && r.order.maker === address;
    const list =
      filter === "open" ? all.filter(isLive) : filter === "mine" ? all.filter(mine) : all.filter((r) => !isLive(r));
    return list.sort((a, b) => {
      if (filter !== "history" && isLive(a) !== isLive(b)) return isLive(a) ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
  }, [orders, filter, address]);

  const focusRow =
    (focus && orders.get(focus)) || rows.find((r) => isLive(r) && r.order.maker === address) || rows.find(isLive) || rows[0];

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
      toast({ tone: "ok", title: `Cancelled ${hashes.length} order${hashes.length > 1 ? "s" : ""}`, body: "One ML-DSA signature, relayed on chain.", txHash: r.txHash });
      setSelected(new Set());
    } catch (e) {
      if (!(e instanceof UserRejected)) toast({ tone: "bad", title: "Cancel failed", body: e instanceof Error ? e.message : String(e) });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-6">
      <div className="flex min-w-0 flex-col gap-5">
        <MarketStrip />
        {focusRow && <FocusChart row={focusRow} cfg={cfg} mine={focusRow.order.maker === address} />}

        <section className="panel min-w-0" aria-labelledby="book-h">
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
            <h1 id="book-h" className="mr-auto text-[15px] font-semibold">
              Order book
            </h1>
            <div className="w-[300px]">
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
            <div className="flex rounded-[var(--radius-control)] border border-line bg-shoal p-0.5" role="group" aria-label="Layout">
              {(["table", "cards"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  aria-pressed={view === v}
                  aria-label={v === "table" ? "Table view" : "Card view"}
                  className={`grid h-9 w-9 place-items-center rounded-[6px] ${view === v ? "bg-reef text-foam" : "text-mist hover:text-foam"}`}
                >
                  {v === "table" ? <Rows3 className="size-4" aria-hidden /> : <LayoutGrid className="size-4" aria-hidden />}
                </button>
              ))}
            </div>
          </div>

          <AnimatePresence>
            {sel.length > 0 && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden border-b border-moon/25 bg-moon-soft"
              >
                <div className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="font-medium text-foam">
                    {sel.length} selected
                  </span>
                  <span className="text-mist">One ML-DSA signature cancels them all.</span>
                  <button type="button" className="btn btn-ghost ml-auto h-9 min-h-9" onClick={() => setSelected(new Set())}>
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
            <div className="space-y-2 p-5">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="font-medium text-foam">{filter === "mine" ? "You have no orders yet" : filter === "open" ? "The book is empty" : "No settled orders yet"}</p>
              <p className="mt-1 text-sm text-mist">Sign one on the Trade tab and it shows up here within a block.</p>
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
            <div className="grid gap-3 p-4 sm:grid-cols-2 2xl:grid-cols-3">
              {rows.map((r) => (
                <OrderCard
                  key={r.orderHash}
                  row={r}
                  cfg={cfg}
                  mine={r.order.maker === address}
                  selected={selected.has(r.orderHash)}
                  onToggle={() => toggle(r.orderHash)}
                  onFocus={() => setFocus(r.orderHash)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <aside className="flex min-w-0 flex-col gap-5" aria-label="Settlement activity">
        <WindowCard />
        <FillsFeed />
        <SolverLog />
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ market strip

function MarketStrip() {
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

  const pts = hist.slice(-60).map((h) => Number(h.price) / 1e6);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${(i / Math.max(1, pts.length - 1)) * 120} ${26 - ((p - min) / Math.max(1e-9, max - min)) * 22}`).join(" ");

  return (
    <div className="panel grid grid-cols-2 gap-px overflow-hidden bg-line md:grid-cols-4">
      <div className="flex items-center gap-4 bg-deep px-5 py-2.5">
        <div>
          <p className="text-[12.5px] text-mist">AMM price</p>
          <p className="num text-[19px] font-semibold tracking-[-0.01em]">{market ? fmtAmount(market.price, 6, 2) : "–"}</p>
          <p className="text-[12px] text-haze">qUSD per qETH</p>
        </div>
        {pts.length > 2 && (
          <svg viewBox="0 0 120 30" className="hidden h-8 w-28 sm:block" aria-hidden>
            <path d={path} fill="none" stroke="var(--color-tide-bright)" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      <Stat k="Open orders" v={String(open)} sub="all signed with ML-DSA-87" />
      <Stat k="Fills, last 5 min" v={String(recent.length)} sub={`${new Set(recent.map((f) => f.solverName)).size || 0} solvers competing`} />
      <Stat k="Avg. above floor" v={withFloor.length ? `+${avgImprove.toFixed(2)}%` : "–"} sub="what the ebb earned makers" tone="ok" />
    </div>
  );
}

function Stat({ k, v, sub, tone }: { k: string; v: string; sub: string; tone?: "ok" }) {
  return (
    <div className="bg-deep px-5 py-2.5">
      <p className="text-[12.5px] text-mist">{k}</p>
      <p className={`num text-[19px] font-semibold tracking-[-0.01em] ${tone === "ok" ? "text-ok" : ""}`}>{v}</p>
      <p className="text-[12px] text-haze">{sub}</p>
    </div>
  );
}

// ------------------------------------------------------------------ focus chart

function FocusChart({ row, cfg, mine }: { row: OrderRow; cfg: EbbConfig | undefined; mine: boolean }) {
  const now = useNow(40);
  const market = useEbb((s) => s.market?.price);
  const fills = useEbb((s) => s.fills);
  const o = row.order;
  const v = orderView(o, cfg);
  const num = (x: bigint) => Number(formatUnits(x, v.bd));
  const mkt =
    market !== undefined
      ? num(v.sell === "qETH" ? (o.sellAmount * market) / 10n ** 18n : (o.sellAmount * 10n ** 18n) / market)
      : undefined;
  const orderFills = fills
    .filter((f) => f.orderHash === row.orderHash)
    .map((f) => ({ t: f.timestamp, price: num((f.buyAmount * o.sellAmount) / (f.sellFill || 1n)) }));
  const { owed, phase, toFloor, left } = orderNumbers(row, now);
  const frac = v.buyFrac;
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: frac, maximumFractionDigits: frac });
  const chartNow = isLive(row) ? now : Math.min(now, (orderFills[0]?.t ?? o.deadline) * 1000);

  return (
    <section className="panel overflow-hidden" aria-label="Selected order">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3">
        <div className="flex items-center gap-2">
          <TokenDot sym={v.sell} />
          <span className="num font-semibold">
            {fmtAmount(o.sellAmount, v.sd, v.sellFrac)} {v.sell}
          </span>
          <span className="text-mist">for</span>
          <TokenDot sym={v.buy} />
          <span className="font-semibold">{v.buy}</span>
        </div>
        <StatusChip status={row.status} funded={row.funded} />
        {mine && <span className="rounded-full bg-moon-soft px-2 py-0.5 text-xs font-medium text-moon">Your order</span>}
        <span className="hash hidden text-[12.5px] text-haze 2xl:inline">{shortHex(row.orderHash, 10, 6)}</span>
        <div className="ml-auto text-right">
          <p className="text-[12px] text-mist">{isLive(row) ? "Owed if filled now" : "Final"}</p>
          <p className="num text-[22px] font-bold leading-tight tracking-[-0.02em] text-foam">
            {fmtAmount(owed, v.bd, frac)} <span className="text-[14px] font-medium text-mist">{v.buy}</span>
          </p>
        </div>
      </div>
      <div className="px-3 pt-2 sm:px-5">
        <TideChart
          start={num(o.startBuyAmount)}
          floor={num(o.endBuyAmount)}
          startTime={o.startTime}
          endTime={o.endTime}
          deadline={o.deadline}
          nowMs={chartNow}
          market={isLive(row) ? mkt : undefined}
          unit={v.buy}
          fills={orderFills}
          nowLabel={isLive(row) ? (phase === "floor" ? "at floor" : "now") : "closed"}
          format={fmt}
          height={184}
        />
      </div>
      <p className="border-t border-line px-5 py-2 text-[12.5px] text-mist">
        {isLive(row) ? `${cap(timeLeftLabel(phase, toFloor, left))}.` : "Settled or closed."} Solvers fill when the AMM pays more than the curve plus gas.
        {o.exclusiveFiller !== ZERO_ADDRESS && now / 1000 < o.exclusivityEnd && (
          <span className="text-moon"> Exclusive to {shortHex(o.exclusiveFiller)} for {Math.ceil(o.exclusivityEnd - now / 1000)}s.</span>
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
      <table className="w-full min-w-[680px] border-collapse text-left text-[13.5px]">
        <thead>
          <tr className="border-b border-line text-[12.5px] text-mist">
            <th scope="col" className="w-11 py-2.5 pl-5 font-medium">
              {allSelectable > 0 ? (
                <input type="checkbox" aria-label="Select all my open orders" className="size-4 accent-[var(--color-moon)]" onChange={(e) => (e.target.checked ? onSelectAll() : null)} />
              ) : (
                <span className="sr-only">Select</span>
              )}
            </th>
            <th scope="col" className="py-2.5 pr-3 font-medium">Sells</th>
            <th scope="col" className="py-2.5 pr-3 text-right font-medium">Owed now</th>
            <th scope="col" className="whitespace-nowrap py-2.5 pr-3 text-right font-medium">qUSD/qETH</th>
            <th scope="col" className="w-[150px] py-2.5 pr-3 font-medium">Ebb</th>
            <th scope="col" className="py-2.5 pr-3 font-medium">Status</th>
            <th scope="col" className="py-2.5 pr-5 text-right font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <OrderTr
              key={r.orderHash}
              row={r}
              cfg={cfg}
              mine={!!me && r.order.maker === me}
              selected={selected.has(r.orderHash)}
              focused={focus === r.orderHash}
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
  onToggle,
  onFocus,
  onCancel,
}: {
  row: OrderRow;
  cfg: EbbConfig | undefined;
  mine: boolean;
  selected: boolean;
  focused: boolean;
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
      className={`group cursor-pointer border-b border-line/70 transition-colors last:border-0 ${
        focused ? "bg-reef/55" : "hover:bg-shoal/70"
      } ${mine ? "shadow-[inset_3px_0_0_var(--color-moon)]" : ""} ${live ? "" : "text-mist"}`}
    >
      <td className="py-2.5 pl-5" onClick={(e) => e.stopPropagation()}>
        {mine && live ? (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(row.orderHash)}
            aria-label={`Select order ${shortHex(row.orderHash)}`}
            className="size-4 accent-[var(--color-moon)]"
          />
        ) : null}
      </td>
      <td className="py-2.5 pr-3">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <TokenDot sym={v.sell} />
          <span className="num font-medium text-foam">
            {fmtAmount(o.sellAmount, v.sd, v.sellFrac)} {v.sell}
          </span>
          <span className="text-haze">→</span>
          <span className="text-mist">{v.buy}</span>
          {mine && <span className="rounded bg-moon-soft px-1.5 py-px text-[11px] font-semibold text-moon">you</span>}
        </div>
        <div className="hash mt-0.5 text-[11.5px] text-haze">
          {shortHex(row.orderHash, 8, 4)}
          {o.partiallyFillable && <span className="ml-2 font-sans">partial ok</span>}
          {filledPct > 0 && filledPct < 100 && <span className="ml-2 font-sans text-ok">{filledPct}% filled</span>}
        </div>
      </td>
      <td className="num py-2.5 pr-3 text-right text-[14.5px] font-semibold text-foam">
        {live ? fmtAmount(owed, v.bd, v.buyFrac) : "–"}
        {live && <span className="ml-1 text-[12px] font-normal text-mist">{v.buy}</span>}
      </td>
      <td className="num py-2.5 pr-3 text-right">
        {live ? v.priceOf(owed).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–"}
        <div className="text-[11.5px] text-haze">{v.sell === "qETH" ? "floor" : "cap"} {v.priceOf(o.endBuyAmount).toLocaleString("en-US", { maximumFractionDigits: 0 })}</div>
      </td>
      <td className="py-2.5 pr-3">
        <TideBar row={row} nowMs={now} className="min-w-[110px]" />
        <div className="num mt-1 whitespace-nowrap text-[11.5px] text-mist">{timeLeftLabel(phase, toFloor, left)}</div>
      </td>
      <td className="py-2.5 pr-3">
        <StatusChip status={row.status} funded={row.funded} />
      </td>
      <td className="py-2.5 pr-5 text-right" onClick={(e) => e.stopPropagation()}>
        {mine && live && (
          <button
            type="button"
            onClick={() => onCancel(row.orderHash)}
            className="inline-grid size-9 place-items-center rounded-md text-mist opacity-70 transition hover:bg-bad-soft hover:text-bad group-hover:opacity-100"
            aria-label={`Cancel order ${shortHex(row.orderHash)}`}
            title="Cancel (one ML-DSA signature)"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </td>
    </tr>
  );
});

function OrderCard({
  row,
  cfg,
  mine,
  selected,
  onToggle,
  onFocus,
}: {
  row: OrderRow;
  cfg: EbbConfig | undefined;
  mine: boolean;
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
  return (
    <article
      className={`relative rounded-xl border bg-shoal/60 p-4 transition-colors ${
        mine ? "border-moon/35" : "border-line"
      } ${selected ? "ring-2 ring-moon/60" : ""}`}
    >
      <div className="flex items-center gap-2">
        <TokenDot sym={v.sell} />
        <span className="num text-[14px] font-semibold">
          {fmtAmount(o.sellAmount, v.sd, v.sellFrac)} {v.sell}
        </span>
        <span className="text-mist">→ {v.buy}</span>
        <span className="ml-auto">
          <StatusChip status={row.status} funded={row.funded} />
        </span>
      </div>
      <button type="button" onClick={onFocus} className="mt-3 block w-full text-left">
        <p className="text-[12px] text-mist">{live ? "Owed now" : "Closed"}</p>
        <p className="num text-[22px] font-bold tracking-[-0.02em]">
          {live ? fmtAmount(owed, v.bd, v.buyFrac) : "–"} <span className="text-[13px] font-medium text-mist">{v.buy}</span>
        </p>
      </button>
      <TideBar row={row} nowMs={now} className="mt-3" />
      <div className="num mt-2 flex justify-between text-[12px] text-haze">
        <span>start {fmtAmount(start, v.bd, v.buyFrac)}</span>
        <span>floor {fmtAmount(o.endBuyAmount, v.bd, v.buyFrac)}</span>
      </div>
      <div className="mt-3 flex items-center justify-between text-[12.5px] text-mist">
        <span className="num">{timeLeftLabel(phase, toFloor, left)}</span>
        {mine && live && (
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={selected} onChange={onToggle} className="size-4 accent-[var(--color-moon)]" />
            Select
          </label>
        )}
      </div>
    </article>
  );
}

// ------------------------------------------------------------------ right rail

function WindowCard() {
  const w = useEbb((s) => s.window);
  const ready = useEbb((s) => s.status === "ready");
  if (!w)
    return (
      <section className="panel" aria-labelledby="win-h">
        <PanelHead title={<span id="win-h">Solver window</span>} sub="The contract-scoped EVM window solvers pay gas from" />
        {ready ? (
          <p className="px-5 py-4 text-[13px] text-mist">No window activity yet. It appears when a solver opens or renews its window.</p>
        ) : (
          <div className="p-5">
            <Skeleton className="h-16" />
          </div>
        )}
      </section>
    );
  return <WindowView w={w} />;
}

function Meter({ label, value, total, fmt }: { label: string; value: number; total: number; fmt: (n: number) => string }) {
  const pct = total ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
  const low = pct < 20;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="text-mist">{label}</span>
        <span className={`num font-medium ${low ? "text-warn" : "text-foam"}`}>
          {fmt(value)} <span className="text-haze">/ {fmt(total)}</span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-reef">
        <div className={`h-full rounded-full transition-[width] duration-700 ${low ? "bg-warn" : "bg-tide"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function WindowView({ w }: { w: WindowEvent }) {
  const tone = w.status === "open" ? "text-ok" : w.status === "renewing" ? "text-warn" : "text-bad";
  return (
    <section className="panel" aria-labelledby="win-h">
      <PanelHead
        title={<span id="win-h">Solver window</span>}
        sub={
          <>
            {w.solver} · {w.allowedTargets.length ? `scoped to ${w.allowedTargets.length} contract${w.allowedTargets.length === 1 ? "" : "s"}` : "contract-scoped"}
          </>
        }
        aside={
          <span className={`inline-flex items-center gap-1.5 text-[13px] font-semibold ${tone}`}>
            <span className={`size-2 rounded-full ${w.status === "open" ? "bg-ok" : w.status === "renewing" ? "animate-pulse bg-warn motion-reduce:animate-none" : "bg-bad"}`} />
            {w.status === "open" ? "Open" : w.status === "renewing" ? "Renewing" : "Closed"}
          </span>
        }
      />
      <div className="space-y-3 px-5 py-4">
        {w.blocksRemaining !== null && w.blocksTotal !== null && (
          <Meter label="Blocks left" value={w.blocksRemaining} total={w.blocksTotal} fmt={(n) => n.toLocaleString("en-US")} />
        )}
        {w.txsRemaining !== null && w.txsTotal !== null && (
          <Meter label="Txs left" value={w.txsRemaining} total={w.txsTotal} fmt={(n) => String(n)} />
        )}
        {w.budgetRemaining !== null && w.budgetTotal !== null && (
          <Meter
            label="Gas budget (QOR)"
            value={Number(formatUnits(w.budgetRemaining, 18))}
            total={Number(formatUnits(w.budgetTotal, 18))}
            fmt={(n) => n.toFixed(2)}
          />
        )}
        {w.message && <p className="hash rounded-md bg-shoal/70 px-3 py-2 text-[12px] text-mist">{w.message}</p>}
        <p className="text-[12.5px] text-mist">
          Renewed <span className="num text-foam">{w.renewals}×</span>. Makers never open a window: solvers pay gas from their own, which can only call the contracts it lists.
        </p>
      </div>
    </section>
  );
}

function FillsFeed() {
  const fills = useEbb((s) => s.fills);
  const cfg = useEbb((s) => s.config);
  return (
    <section className="panel" aria-labelledby="fills-h">
      <PanelHead title={<span id="fills-h">Fills</span>} sub="Every one paid at or above the signed curve" />
      {fills.length === 0 ? (
        <p className="px-5 py-6 text-sm text-mist">No fills yet. The first one lands when an order's price crosses the AMM.</p>
      ) : (
        <ul className="max-h-[360px] divide-y divide-line/70 overflow-y-auto">
          <AnimatePresence initial={false}>
            {fills.slice(0, 14).map((f) => (
              <motion.li
                key={f.txHash}
                layout
                initial={{ opacity: 0, backgroundColor: "rgba(61,214,154,0.14)" }}
                animate={{ opacity: 1, backgroundColor: "rgba(61,214,154,0)" }}
                transition={{ duration: 1.4, ease: "easeOut" }}
                className="px-5 py-2.5"
              >
                <FillRow f={f} cfg={cfg} />
              </motion.li>
            ))}
          </AnimatePresence>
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
  const price = sell === "qETH" ? Number(formatUnits(f.buyAmount, bd)) / Number(formatUnits(f.sellFill, sd)) : Number(formatUnits(f.sellFill, sd)) / Number(formatUnits(f.buyAmount, bd));
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[13px]">
      <span className="num font-medium text-foam">
        {fmtAmount(f.sellFill, sd, sell === "qETH" ? 3 : 0)} {sell} → {fmtAmount(f.buyAmount, bd, buy === "qETH" ? 4 : 2)} {buy}
      </span>
      <span className="num text-right font-semibold text-ok" title="Above the floor price for this fill">
        {bps === null ? "–" : `+${bps.toFixed(2)}%`}
      </span>
      <span className="text-[12px] text-mist">
        {f.solverName ?? shortHex(f.filler)} ·{" "}
        <span className="num" title="Price paid, at the block the fill was mined. The curve keeps ebbing while the tx is in flight.">
          {price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} qUSD/qETH
        </span>
        {f.cachedApproval && <span className="text-haze"> · cached</span>}
      </span>
      <span className="text-right text-[12px]">
        <TxLink hash={f.txHash} label={shortHex(f.txHash, 6, 4)} />
      </span>
    </div>
  );
}

const LEVEL_TONE: Record<SolverLogEvent["level"], string> = {
  info: "text-mist",
  quote: "text-haze",
  idle: "text-haze italic",
  fill: "text-ok",
  warn: "text-warn",
  window: "text-tide-bright",
  error: "text-bad",
};

function SolverLog() {
  const logs = useEbb((s) => s.logs);
  return (
    <section className="panel" aria-labelledby="log-h">
      <PanelHead title={<span id="log-h">Solver log</span>} sub="Streamed from the relay" />
      <ol className="hash max-h-[280px] overflow-y-auto px-4 py-3 text-[11.5px] leading-[1.65]" aria-live="off">
        {logs.length === 0 && <li className="text-mist">Waiting for the solver to connect…</li>}
        {[...logs].reverse().slice(0, 60).map((l) => (
          <li key={l.id} className="grid grid-cols-[58px_62px_1fr] gap-2">
            <span className="text-haze">{fmtClock(l.ts)}</span>
            <span className={l.solver === "attacker" ? "text-bad" : "text-mist"}>{l.solver}</span>
            <span className={`${LEVEL_TONE[l.level]} break-words`}>{l.msg}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
