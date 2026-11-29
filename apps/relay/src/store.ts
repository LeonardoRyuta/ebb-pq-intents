// SPDX-License-Identifier: MIT
/**
 * The relay's persistent state in SQLite (`node:sqlite`, no native build step): the order book, the fills seen
 * on chain, the ids of logs already applied (so a restart that re-reads a block range never double-counts) and
 * the indexer's block cursor.
 *
 * uint128/uint256 values are stored as base-10 TEXT and compared in JS as bigints.
 */
import { DatabaseSync } from "node:sqlite";
import { type Address, type Hex, type Order, type OrderJSON, orderFromJSON, orderToJSON } from "@ebb/sdk";

export type OrderStatus = "open" | "filled" | "cancelled" | "expired";
export const ORDER_STATUSES: readonly OrderStatus[] = ["open", "filled", "cancelled", "expired"];

/** The `GET /orders` record (SPEC §5). */
export interface OrderRecord {
  orderHash: Hex;
  order: OrderJSON;
  signature: Hex;
  status: OrderStatus;
  /** Decimal string. */
  filledSell: string;
  /** Unix seconds when the relay accepted the order. */
  createdAt: number;
  /** Unix seconds of the last status or fill change. */
  updatedAt: number;
  /**
   * Derived, advisory: the maker's internal `balanceOf(maker, sellToken)` covers the unfilled remainder.
   * Orders are accepted unfunded (the maker may deposit right after) and solvers skip them until funded.
   */
  funded: boolean;
}

export interface FillRecord {
  txHash: Hex;
  logIndex: number;
  blockNumber: string;
  orderHash: Hex;
  maker: Address;
  filler: Address;
  sellToken: Address;
  buyToken: Address;
  sellFill: string;
  buyAmount: string;
  recipient: Address;
}

interface OrderRow {
  hash: string;
  order_json: string;
  signature: string;
  status: string;
  filled_sell: string;
  created_at: number;
  updated_at: number;
  funded: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  hash        TEXT PRIMARY KEY,
  maker       TEXT NOT NULL,
  epoch       INTEGER NOT NULL,
  deadline    INTEGER NOT NULL,
  sell_amount TEXT NOT NULL,
  order_json  TEXT NOT NULL,
  signature   TEXT NOT NULL,
  status      TEXT NOT NULL,
  filled_sell TEXT NOT NULL DEFAULT '0',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  funded      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS orders_maker ON orders(maker);
CREATE TABLE IF NOT EXISTS fills (
  tx_hash      TEXT NOT NULL,
  log_index    INTEGER NOT NULL,
  block_number TEXT NOT NULL,
  order_hash   TEXT NOT NULL,
  maker        TEXT NOT NULL,
  filler       TEXT NOT NULL,
  sell_token   TEXT NOT NULL,
  buy_token    TEXT NOT NULL,
  sell_fill    TEXT NOT NULL,
  buy_amount   TEXT NOT NULL,
  recipient    TEXT NOT NULL,
  PRIMARY KEY (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS fills_order ON fills(order_hash);
CREATE TABLE IF NOT EXISTS seen_logs (id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export interface ListFilter {
  status?: OrderStatus;
  maker?: Address;
  limit?: number;
}

/** What changed when the indexer applied a `Filled` log. */
export interface FillOutcome {
  fill: FillRecord;
  /** The updated order, if the relay knows it. */
  order?: OrderRecord;
}

export class RelayStore {
  readonly #db: DatabaseSync;

  /** `path` is a file path or `":memory:"`. */
  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
    this.#db.exec(SCHEMA);
    // migration: databases created before the `funded` column
    const cols = this.#db.prepare("PRAGMA table_info(orders)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "funded")) {
      this.#db.exec("ALTER TABLE orders ADD COLUMN funded INTEGER NOT NULL DEFAULT 1");
    }
  }

  close(): void {
    this.#db.close();
  }

  /** Run `fn` in one transaction (rolled back if it throws). */
  tx<T>(fn: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.#db.exec("COMMIT");
      return out;
    } catch (e) {
      this.#db.exec("ROLLBACK");
      throw e;
    }
  }

  // ── orders ────────────────────────────────────────────────────────────────

  hasOrder(hash: Hex): boolean {
    return this.#db.prepare("SELECT 1 FROM orders WHERE hash = ?").get(hash) !== undefined;
  }

  /** Insert a new open order. Returns false if the hash already exists (no overwrite). */
  insertOrder(hash: Hex, order: Order, signature: Hex, now: number, funded = true): boolean {
    const res = this.#db
      .prepare(
        `INSERT OR IGNORE INTO orders
           (hash, maker, epoch, deadline, sell_amount, order_json, signature, status, filled_sell, created_at, updated_at, funded)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', '0', ?, ?, ?)`,
      )
      .run(
        hash,
        order.maker,
        order.epoch,
        order.deadline,
        order.sellAmount.toString(),
        JSON.stringify(orderToJSON(order)),
        signature,
        now,
        now,
        funded ? 1 : 0,
      );
    return Number(res.changes) === 1;
  }

  /** Open orders of `maker` selling `sellToken`, with what is left unfilled (for the funding check). */
  openOrdersSelling(
    maker: Address,
    sellToken: Address,
  ): { orderHash: Hex; remaining: bigint; funded: boolean }[] {
    const rows = this.#db
      .prepare(
        "SELECT hash, order_json, sell_amount, filled_sell, funded FROM orders WHERE maker = ? AND status = 'open'",
      )
      .all(maker) as {
      hash: Hex;
      order_json: string;
      sell_amount: string;
      filled_sell: string;
      funded: number;
    }[];
    return rows
      .filter((r) => (JSON.parse(r.order_json) as OrderJSON).sellToken === sellToken)
      .map((r) => ({
        orderHash: r.hash,
        remaining: BigInt(r.sell_amount) - BigInt(r.filled_sell),
        funded: r.funded === 1,
      }));
  }

  /** Set the derived `funded` flag. Returns the record if it changed. */
  setFunded(hash: Hex, funded: boolean, now: number): OrderRecord | undefined {
    const res = this.#db
      .prepare("UPDATE orders SET funded = ?, updated_at = ? WHERE hash = ? AND funded != ?")
      .run(funded ? 1 : 0, now, hash, funded ? 1 : 0);
    return Number(res.changes) === 1 ? this.getOrder(hash) : undefined;
  }

  getOrder(hash: Hex): OrderRecord | undefined {
    const row = this.#db.prepare("SELECT * FROM orders WHERE hash = ?").get(hash) as OrderRow | undefined;
    return row ? toRecord(row) : undefined;
  }

  /** The parsed order struct (for maths), if known. */
  getOrderStruct(hash: Hex): Order | undefined {
    const row = this.#db.prepare("SELECT order_json FROM orders WHERE hash = ?").get(hash) as
      | { order_json: string }
      | undefined;
    return row ? orderFromJSON(JSON.parse(row.order_json)) : undefined;
  }

  listOrders(f: ListFilter = {}): OrderRecord[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (f.status) {
      where.push("status = ?");
      args.push(f.status);
    }
    if (f.maker) {
      where.push("maker = ?");
      args.push(f.maker);
    }
    const limit = Math.max(1, Math.min(f.limit ?? 500, 1000));
    const sql =
      `SELECT * FROM orders ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ` +
      `ORDER BY created_at DESC, hash LIMIT ${limit}`;
    return (this.#db.prepare(sql).all(...args) as unknown as OrderRow[]).map(toRecord);
  }

  countOrders(): Record<OrderStatus, number> {
    const out: Record<OrderStatus, number> = { open: 0, filled: 0, cancelled: 0, expired: 0 };
    const rows = this.#db.prepare("SELECT status, COUNT(*) AS n FROM orders GROUP BY status").all() as {
      status: OrderStatus;
      n: number;
    }[];
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }

  #setStatus(hash: Hex, status: OrderStatus, now: number): OrderRecord | undefined {
    this.#db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE hash = ?").run(status, now, hash);
    return this.getOrder(hash);
  }

  /** Mark an order cancelled by its own maker. Returns the record if its status changed. */
  markCancelled(maker: Address, hash: Hex, now: number): OrderRecord | undefined {
    const cur = this.getOrder(hash);
    if (!cur || cur.status === "cancelled" || cur.status === "filled") return undefined;
    // Cancellation is keyed per maker on chain: anyone can "cancel" any hash under THEIR OWN address, which
    // does not affect another maker's order. Only the order's maker counts.
    if (cur.order.maker.toLowerCase() !== maker.toLowerCase()) return undefined;
    return this.#setStatus(hash, "cancelled", now);
  }

  /** An epoch bump to `epoch` kills every open order of `maker` signed with an older epoch. */
  markEpochBumped(maker: Address, epoch: number, now: number): OrderRecord[] {
    const rows = this.#db
      .prepare("SELECT hash FROM orders WHERE maker = ? AND epoch < ? AND status IN ('open', 'expired')")
      .all(maker, epoch) as { hash: Hex }[];
    const out: OrderRecord[] = [];
    for (const r of rows) {
      const rec = this.#setStatus(r.hash, "cancelled", now);
      if (rec) out.push(rec);
    }
    return out;
  }

  /** Open orders whose deadline has passed (`now > deadline`: fills need `block.timestamp <= deadline`). */
  expireOrders(now: number): OrderRecord[] {
    const rows = this.#db
      .prepare("SELECT hash FROM orders WHERE status = 'open' AND deadline < ?")
      .all(now) as { hash: Hex }[];
    const out: OrderRecord[] = [];
    for (const r of rows) {
      const rec = this.#setStatus(r.hash, "expired", now);
      if (rec) out.push(rec);
    }
    return out;
  }

  // ── fills ─────────────────────────────────────────────────────────────────

  /** Record a `Filled` log and update the order's `filledSell`/status. Idempotent per (txHash, logIndex). */
  applyFill(fill: FillRecord, now: number): FillOutcome | undefined {
    const ins = this.#db
      .prepare(
        `INSERT OR IGNORE INTO fills
           (tx_hash, log_index, block_number, order_hash, maker, filler, sell_token, buy_token, sell_fill, buy_amount, recipient)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        fill.txHash,
        fill.logIndex,
        fill.blockNumber,
        fill.orderHash,
        fill.maker,
        fill.filler,
        fill.sellToken,
        fill.buyToken,
        fill.sellFill,
        fill.buyAmount,
        fill.recipient,
      );
    if (Number(ins.changes) !== 1) return undefined; // already applied
    const row = this.#db
      .prepare("SELECT sell_amount, filled_sell, status FROM orders WHERE hash = ?")
      .get(fill.orderHash) as { sell_amount: string; filled_sell: string; status: OrderStatus } | undefined;
    if (!row) return { fill };
    const filled = BigInt(row.filled_sell) + BigInt(fill.sellFill);
    const status: OrderStatus = filled >= BigInt(row.sell_amount) ? "filled" : row.status;
    this.#db
      .prepare("UPDATE orders SET filled_sell = ?, status = ?, updated_at = ? WHERE hash = ?")
      .run(filled.toString(), status, now, fill.orderHash);
    const order = this.getOrder(fill.orderHash);
    return order ? { fill, order } : { fill };
  }

  listFills(opts: { orderHash?: Hex; limit?: number } = {}): FillRecord[] {
    const limit = Math.max(1, Math.min(opts.limit ?? 100, 1000));
    const rows = (
      opts.orderHash
        ? this.#db
            .prepare(
              `SELECT * FROM fills WHERE order_hash = ? ORDER BY CAST(block_number AS INTEGER) DESC, log_index DESC LIMIT ${limit}`,
            )
            .all(opts.orderHash)
        : this.#db
            .prepare(
              `SELECT * FROM fills ORDER BY CAST(block_number AS INTEGER) DESC, log_index DESC LIMIT ${limit}`,
            )
            .all()
    ) as Record<string, string | number>[];
    return rows.map((r) => ({
      txHash: r.tx_hash as Hex,
      logIndex: Number(r.log_index),
      blockNumber: String(r.block_number),
      orderHash: r.order_hash as Hex,
      maker: r.maker as Address,
      filler: r.filler as Address,
      sellToken: r.sell_token as Address,
      buyToken: r.buy_token as Address,
      sellFill: String(r.sell_fill),
      buyAmount: String(r.buy_amount),
      recipient: r.recipient as Address,
    }));
  }

  // ── indexer bookkeeping ───────────────────────────────────────────────────

  /** Mark a log id seen; returns false if it already was (idempotent replay). */
  markLogSeen(id: string): boolean {
    return Number(this.#db.prepare("INSERT OR IGNORE INTO seen_logs (id) VALUES (?)").run(id).changes) === 1;
  }

  getMeta(key: string): string | undefined {
    const row = this.#db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.#db
      .prepare(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }
}

function toRecord(row: OrderRow): OrderRecord {
  return {
    orderHash: row.hash as Hex,
    order: JSON.parse(row.order_json) as OrderJSON,
    signature: row.signature as Hex,
    status: row.status as OrderStatus,
    filledSell: row.filled_sell,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    funded: Number(row.funded ?? 1) === 1,
  };
}
