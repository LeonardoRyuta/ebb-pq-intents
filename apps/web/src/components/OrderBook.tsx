import { memo, useMemo, useState } from "react";
import { formatUnits } from "viem";
import { UserRejected } from "../data/EbbClient";
import { ebb } from "../data/client";
import { useIsMock, useMaker } from "../data/hooks";
import { useEbb } from "../data/store";
import type { EbbConfig, FillEvent, Hex, OrderRow, WindowEvent } from "../data/types";
import { decayProgress } from "../lib/ebb";
import { EXPLORER_TX, shortHex } from "../lib/format";
import { bookStatus, fillPrice, fmtSize, orderNumbers } from "../lib/orderLive";
import { orderView, symOf } from "../lib/tokens";
import { useNow } from "../lib/useNow";
import { MiniBar } from "./EbbBar";
import { useFeedback } from "./feedback";
import { Skeleton, Spinner, StatusPill } from "./ui";

const isLive = (r: OrderRow) => r.status === "open" || r.status === "partial";
const px = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MAX_LIVE = 8;
const MAX_CLOSED = 1;

const ROW = "grid grid-cols-[minmax(112px,1.25fr)_minmax(56px,0.7fr)_minmax(92px,1fr)_minmax(96px,1.15fr)_minmax(84px,auto)] items-center gap-x-3";

export function OrderBook() {
  const status = useEbb((s) => s.status);
  const orders = useEbb((s) => s.orders);
  const fills = useEbb((s) => s.fills);
  const cfg = useEbb((s) => s.config);
  const mock = useIsMock();
  const { address } = useMaker();
  const { confirmSign, toast } = useFeedback();
  const [cancelling, setCancelling] = useState<Hex | null>(null);

  const { rows, more } = useMemo(() => {
    const all = [...orders.values()];
    const mine = (r: OrderRow) => !!address && r.order.maker === address;
    const live = all.filter(isLive).sort((a, b) => Number(mine(b)) - Number(mine(a)) || b.createdAt - a.createdAt);
    const closed = all.filter((r) => !isLive(r)).sort((a, b) => b.createdAt - a.createdAt);
    const shownLive = live.slice(0, MAX_LIVE);
    return { rows: [...shownLive, ...closed.slice(0, Math.max(MAX_CLOSED, 7 - shownLive.length))], more: Math.max(0, live.length - MAX_LIVE) };
  }, [orders, address]);

  const cancel = async (h: Hex) => {
    if (!address) return;
    setCancelling(h);
    try {
      const r = await ebb.cancel(address, [h], confirmSign);
      toast({ tone: "ok", title: "Order cancelled", body: shortHex(h, 10, 6), txHash: r.txHash });
    } catch (e) {
      if (!(e instanceof UserRejected)) toast({ tone: "bad", title: "Not cancelled", body: e instanceof Error ? e.message : String(e) });
    } finally {
      setCancelling(null);
    }
  };

  return (
    <section aria-labelledby="book-h" className="min-w-0">
      <div className="mb-4 mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="book-h" className="text-[30px] font-extrabold tracking-[-0.04em]">
          Order book
        </h2>
        <div className="flex items-center gap-4">
          <WindowChip />
          <span data-explain={mock ? "mock" : undefined} className={`flex items-center gap-2 text-[14px] font-semibold ${mock ? "text-warn" : "text-lime"}`}>
            <i className={`dot blink-slow ${mock ? "!bg-warn" : ""}`} aria-hidden />
            {mock ? "Mock" : "Live"}
          </span>
        </div>
      </div>
      <div className={`${ROW} mb-1 h-6 px-[18px] text-[13px] font-semibold text-dim`} aria-hidden>
        <span>Pair</span>
        <span className="text-right">Size</span>
        <span className="text-right">Price</span>
        <span className="pl-3 2xl:pl-9">To floor</span>
        <span className="text-right">Status</span>
      </div>
      {status === "loading" ? (
        <div className="space-y-1.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[60px]" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="grid h-[60px] place-items-center rounded-2xl bg-s1 text-[15px] font-semibold text-dim">No orders yet</div>
      ) : (
        <ul className="space-y-1.5" aria-label="Orders">
          {rows.map((r) => (
            <BookRow
              key={r.orderHash}
              row={r}
              cfg={cfg}
              mine={!!address && r.order.maker === address}
              fill={fills.find((f) => f.orderHash === r.orderHash)}
              cancelling={cancelling === r.orderHash}
              onCancel={cancel}
            />
          ))}
        </ul>
      )}
      {more > 0 && <p className="mono mt-2 px-[18px] text-[12px] text-dim">+{more} more open</p>}
      <RecentFills />
    </section>
  );
}

const BookRow = memo(function BookRow({
  row,
  cfg,
  mine,
  fill,
  cancelling,
  onCancel,
}: {
  row: OrderRow;
  cfg: EbbConfig | undefined;
  mine: boolean;
  fill?: FillEvent;
  cancelling: boolean;
  onCancel: (h: Hex) => void;
}) {
  const now = useNow(50);
  const o = row.order;
  const v = orderView(o, cfg);
  const live = isLive(row);
  const st = bookStatus(row);
  const { owed } = orderNumbers(row, now);
  const remaining = live ? 1 - decayProgress(o, now) : 0;
  const price = live ? px(v.priceOf(owed)) : fill ? px(fillPrice(fill, cfg)) : "–";
  const filling = st === "filling";
  const done = !live;
  const tip = `${shortHex(row.orderHash, 10, 6)}\nstart ${px(v.priceOf(o.startBuyAmount))} · ${v.sell === "qETH" ? "floor" : "ceiling"} ${px(v.priceOf(o.endBuyAmount))}${
    o.partiallyFillable ? "\npartial fills" : ""
  }`;

  return (
    <li
      data-explain="row"
      className={`group ${ROW} relative h-[60px] rounded-2xl px-[18px] ${done ? "shadow-[inset_0_0_0_2px_var(--color-s1)]" : "bg-s1"} ${
        mine ? "!shadow-[inset_3px_0_0_var(--color-lime)]" : ""
      }`}
    >
      <span className={`flex items-center gap-2 whitespace-nowrap text-[16px] font-bold ${done ? "text-dim" : ""}`} data-tip={tip} data-tip-pos="left">
        {v.sell} <span className="font-medium text-dim">→</span> {v.buy}
      </span>
      <span className={`mono text-right text-[15px] ${done ? "text-dim" : "text-mut"}`}>{fmtSize(o.sellAmount, v.sell)}</span>
      <span className={`text-right text-[20px] font-bold tracking-[-0.03em] ${done ? "text-dim" : filling ? "text-lime" : ""}`}>{price}</span>
      <span className="pl-3 2xl:pl-9" data-explain="tofloor">
        <MiniBar remaining={remaining} tone={done ? "dim" : filling ? "lime" : "mut"} />
      </span>
      <span className="relative flex justify-end" data-explain="status">
        <span className={mine && live ? "transition-opacity group-focus-within:opacity-0 group-hover:opacity-0" : ""}>
          <StatusPill status={st} />
        </span>
        {mine && live && (
          <button
            type="button"
            onClick={() => onCancel(row.orderHash)}
            disabled={cancelling}
            className={`pill absolute right-0 top-1/2 -translate-y-1/2 gap-1.5 !bg-bad-bg !text-bad hover:brightness-125 ${
              cancelling ? "opacity-100" : "opacity-0 focus:opacity-100 group-hover:opacity-100"
            }`}
            aria-label={`Cancel order ${shortHex(row.orderHash)}`}
          >
            {cancelling && <Spinner className="size-3" />}
            Cancel
          </button>
        )}
      </span>
    </li>
  );
});

function WindowChip() {
  const w = useEbb((s) => s.window);
  const logs = useEbb((s) => s.logs);
  const last = logs.at(-1);
  if (!w) {
    return (
      <span data-explain="window" className="mono rounded-[10px] bg-s1 px-3 py-1.5 text-[12px] text-dim" data-tip={last ? `${last.solver}: ${last.msg}` : "No solver heartbeat yet"} data-tip-pos="right" tabIndex={0}>
        solver window · –
      </span>
    );
  }
  return (
    <span data-explain="window" className={`mono rounded-[10px] bg-s1 px-3 py-1.5 text-[12px] ${TONE[w.status]}`} data-tip={windowTip(w, last?.msg)} data-tip-pos="right" tabIndex={0}>
      {windowLine(w)}
    </span>
  );
}

// A closed window is normal: solvers open a fresh one on their next fill.
const TONE: Record<WindowEvent["status"], string> = { open: "text-mut", renewing: "text-warn", closed: "text-dim" };

function windowLine(w: WindowEvent) {
  const parts = ["solver window"];
  if (w.status === "closed") return "solver window · opens on next fill";
  if (w.status !== "open") parts.push(w.status);
  if (w.blocksRemaining !== null) parts.push(`${w.blocksRemaining.toLocaleString("en-US")} blocks`);
  if (w.budgetRemaining !== null) parts.push(`${Number(formatUnits(w.budgetRemaining, 18)).toFixed(1)} QOR`);
  if (parts.length === 1) parts.push(w.status);
  return parts.join(" · ");
}

function windowTip(w: WindowEvent, lastLog?: string) {
  const lines = [`${w.solver} · ${w.status}`];
  if (w.txsRemaining !== null && w.txsTotal !== null) lines.push(`txs ${w.txsRemaining}/${w.txsTotal}`);
  if (w.blocksRemaining !== null && w.blocksTotal !== null) lines.push(`blocks ${w.blocksRemaining.toLocaleString("en-US")}/${w.blocksTotal.toLocaleString("en-US")}`);
  lines.push(`renewals ${w.renewals}`);
  if (w.allowedTargets.length) lines.push(`scoped to ${w.allowedTargets.length} contract${w.allowedTargets.length === 1 ? "" : "s"}`);
  const msg = w.message ?? lastLog;
  if (msg) lines.push(msg);
  return lines.join("\n");
}

// ------------------------------------------------------------------ recent fills

const age = (s: number) => (s < 60 ? `${Math.max(0, Math.floor(s))}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`);

function RecentFills() {
  const fills = useEbb((s) => s.fills);
  const cfg = useEbb((s) => s.config);
  const mock = useIsMock();
  const now = useNow(1000);
  const [seen] = useState(() => new Set(fills.map((f) => f.txHash)));
  const shown = fills.slice(0, 4);
  return (
    <div className="mt-7" data-explain="fills">
      <h3 className="mb-3 text-[15px] font-bold">Recent fills</h3>
      {shown.length === 0 ? (
        <div className="grid h-[86px] place-items-center rounded-[14px] bg-s1 text-[14px] font-semibold text-dim">No fills yet</div>
      ) : (
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          {shown.map((f) => {
            const sell = symOf(f.sellToken, cfg);
            const buy = symOf(f.buyToken, cfg);
            const body = (
              <>
                <div className="flex justify-between gap-2 text-[12px] font-semibold text-dim">
                  <span className="truncate">
                    {sell} → {buy}
                  </span>
                  <span className="mono">{age(now / 1000 - f.timestamp)}</span>
                </div>
                <div className="mt-1.5 text-[20px] font-bold tracking-[-0.03em]">{px(fillPrice(f, cfg))}</div>
                <div className="mono mt-0.5 text-[12px] text-mut">
                  {fmtSize(f.sellFill, sell)} {sell}
                </div>
              </>
            );
            const cls = `block rounded-[14px] bg-s1 px-3.5 py-3 ${seen.has(f.txHash) ? "" : "flash"}`;
            return mock ? (
              <div key={f.txHash} className={cls} data-tip="Simulated fill, no tx">
                {body}
              </div>
            ) : (
              <a
                key={f.txHash}
                href={EXPLORER_TX(f.txHash)}
                target="_blank"
                rel="noreferrer"
                className={`${cls} hover:bg-s2`}
                data-tip={`${f.solverName ?? shortHex(f.filler)} · ${shortHex(f.txHash, 8, 6)}${f.cachedApproval ? "\ncached key approval" : ""}`}
              >
                {body}
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
