// SPDX-License-Identifier: MIT
/** The Fastify app (SPEC §5). All dependencies are injected, so tests run it with fakes via `app.inject`. */
import { timingSafeEqual } from "node:crypto";
import { canonicalAddress, canonicalHash, EbbEncodingError, type Hex } from "@ebb/sdk";
import cors from "@fastify/cors";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { ActionSubmitter } from "./actions.js";
import { RelayError } from "./errors.js";
import type { IndexerStatus } from "./indexer.js";
import { asObject } from "./json.js";
import { type FetchFn, isAllowedLcdPath, proxyLcd } from "./lcd.js";
import { DEFAULT_RATE_RULES, RateLimiter, type RateRule } from "./ratelimit.js";
import type { SseHub } from "./sse.js";
import { ORDER_STATUSES, type OrderStatus, type RelayStore } from "./store.js";
import type { Validator } from "./validate.js";

/** `GET /config` (SPEC §5). Unknown addresses are `null` until the contracts are deployed. */
export interface PublicConfig {
  chainId: number;
  cosmosChainId: string;
  settlement: string | null;
  tokens: { qUSD: string | null; qETH: string | null };
  amm: string | null;
  rpc: string;
}

export interface AppDeps {
  store: RelayStore;
  hub: SseHub;
  config: PublicConfig;
  /** Absent when no settlement address is configured: `POST /orders` answers 503. */
  validator?: Validator;
  /** Absent when the relay has no submitter account: `/relay/*` answers 503. */
  actions?: ActionSubmitter;
  /** Shared secret for `POST /solver/log`; absent disables the endpoint. */
  solverToken?: string;
  lcdUpstream: string;
  fetch?: FetchFn;
  corsOrigins: readonly string[];
  /** Unix seconds. */
  now?: () => number;
  indexerStatus?: () => IndexerStatus;
  rateRules?: Partial<Record<keyof typeof DEFAULT_RATE_RULES, RateRule>>;
  logger?: FastifyServerOptions["logger"];
}

export const BODY_LIMIT_BYTES = 64 * 1024;

const SOLVER_KINDS = ["quote", "fill", "skip", "idle", "window", "error"] as const;
const SOLVER_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;

function bucketOf(method: string, url: string): keyof typeof DEFAULT_RATE_RULES | undefined {
  const path = url.split("?")[0] ?? url;
  if (path === "/events" || path === "/health") return undefined;
  if (method === "POST" && path === "/orders") return "orders_post";
  if (path.startsWith("/relay/")) return "relay";
  if (path.startsWith("/lcd/")) return "lcd";
  if (path === "/solver/log") return "solver_log";
  return "read";
}

function tokenMatches(expected: string, header: string | undefined): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice("Bearer ".length));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const rules: Record<string, RateRule> = { ...DEFAULT_RATE_RULES, ...deps.rateRules } as Record<
    string,
    RateRule
  >;
  const limiter = new RateLimiter();
  const startedAt = Date.now();

  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES,
    logger: deps.logger ?? false,
  });

  await app.register(cors, {
    origin: [...deps.corsOrigins],
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["content-type", "authorization", "last-event-id"],
    maxAge: 600,
  });

  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS") return;
    const bucket = bucketOf(req.method, req.url);
    if (!bucket) return;
    const rule = rules[bucket] ?? DEFAULT_RATE_RULES.read;
    if (!rule) return;
    const retry = limiter.hit(bucket, req.ip, rule);
    if (retry !== undefined) {
      reply.header("retry-after", String(retry));
      return reply.code(429).send({ error: "rate limit exceeded", code: "RateLimited" });
    }
  });

  app.setErrorHandler((err: FastifyError | RelayError | Error, req, reply) => {
    if (err instanceof RelayError) return reply.code(err.status).send(err.toBody());
    if (err instanceof EbbEncodingError)
      return reply.code(400).send({ error: err.message, code: "BadRequest" });
    const status = (err as FastifyError).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err.message, code: "BadRequest" });
    }
    req.log.error({ err: { name: err.name, message: err.message } }, "unhandled error");
    return reply.code(500).send({ error: "internal error", code: "Internal" });
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "not found", code: "NotFound" }));

  // ── meta ──────────────────────────────────────────────────────────────────

  app.get("/health", async () => ({
    ok: true,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    orders: deps.store.countOrders(),
    sseClients: deps.hub.size,
    indexer: deps.indexerStatus?.() ?? null,
    acceptingOrders: deps.validator !== undefined,
    relayingActions: deps.actions !== undefined,
  }));

  app.get("/config", async () => deps.config);

  // ── orders ────────────────────────────────────────────────────────────────

  app.post("/orders", async (req, reply) => {
    const v = deps.validator;
    if (!v)
      throw new RelayError(
        503,
        "NotConfigured",
        "no settlement address configured: orders cannot be verified",
      );
    const accepted = await v.validateOrder(req.body);
    if (
      !deps.store.insertOrder(accepted.orderHash, accepted.order, accepted.signature, now(), accepted.funded)
    ) {
      throw new RelayError(409, "Duplicate", `order ${accepted.orderHash} already posted`);
    }
    const rec = deps.store.getOrder(accepted.orderHash);
    deps.hub.broadcast("order", { type: "new", ...rec });
    req.log.info({ orderHash: accepted.orderHash, maker: accepted.order.maker }, "order accepted");
    return reply.code(201).send({ orderHash: accepted.orderHash });
  });

  app.get("/orders", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    let status: OrderStatus | undefined;
    if (q.status !== undefined) {
      if (!(ORDER_STATUSES as readonly string[]).includes(q.status)) {
        throw new RelayError(400, "BadRequest", `status must be one of ${ORDER_STATUSES.join("|")}`);
      }
      status = q.status as OrderStatus;
    }
    const maker = q.maker !== undefined ? canonicalAddress(q.maker, "maker") : undefined;
    const limit = q.limit !== undefined ? Number.parseInt(q.limit, 10) : undefined;
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
      throw new RelayError(400, "BadRequest", "limit must be a positive integer");
    }
    return deps.store.listOrders({
      ...(status ? { status } : {}),
      ...(maker ? { maker } : {}),
      ...(limit ? { limit } : {}),
    });
  });

  app.get("/orders/:hash", async (req) => {
    const hash = canonicalHash((req.params as { hash: string }).hash, "hash");
    const rec = deps.store.getOrder(hash);
    if (!rec) throw new RelayError(404, "NotFound", `no order ${hash}`);
    return { ...rec, fills: deps.store.listFills({ orderHash: hash }) };
  });

  app.get("/fills", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = q.limit !== undefined ? Number.parseInt(q.limit, 10) : undefined;
    const orderHash =
      q.orderHash !== undefined ? (canonicalHash(q.orderHash, "orderHash") as Hex) : undefined;
    return deps.store.listFills({
      ...(orderHash ? { orderHash } : {}),
      ...(limit && Number.isSafeInteger(limit) ? { limit } : {}),
    });
  });

  // ── relayed maker actions ─────────────────────────────────────────────────

  const needActions = (): { v: Validator; a: ActionSubmitter } => {
    if (!deps.validator || !deps.actions) {
      throw new RelayError(
        503,
        "NotConfigured",
        "this relay does not submit transactions (no account or settlement)",
      );
    }
    return { v: deps.validator, a: deps.actions };
  };

  app.post("/relay/cancel", async (req) => {
    const { v, a } = needActions();
    const r = await v.validateCancel(req.body);
    const txHash = await a.cancel(r);
    req.log.info({ maker: r.maker, n: r.orderHashes.length, txHash }, "relayed cancel");
    return { txHash };
  });

  app.post("/relay/epoch", async (req) => {
    const { v, a } = needActions();
    const r = await v.validateEpoch(req.body);
    const txHash = await a.epoch(r);
    req.log.info({ maker: r.maker, newEpoch: r.newEpoch, txHash }, "relayed epoch bump");
    return { txHash };
  });

  app.post("/relay/withdraw", async (req) => {
    const { v, a } = needActions();
    const r = await v.validateWithdraw(req.body);
    const txHash = await a.withdraw(r);
    req.log.info({ maker: r.maker, token: r.token, txHash }, "relayed withdraw");
    return { txHash };
  });

  // ── events ────────────────────────────────────────────────────────────────

  app.get("/events", (req, reply) => {
    if (deps.hub.full) {
      void reply.code(503).send({ error: "too many event subscribers", code: "RateLimited" });
      return;
    }
    const lastId = Number.parseInt(String(req.headers["last-event-id"] ?? ""), 10);
    const headers: Record<string, string> = {};
    for (const [k, val] of Object.entries(reply.getHeaders()))
      if (val !== undefined) headers[k] = String(val);
    reply.hijack();
    reply.raw.writeHead(200, {
      ...headers,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    deps.hub.attach(reply.raw, Number.isSafeInteger(lastId) ? lastId : undefined);
  });

  app.post("/solver/log", async (req, reply) => {
    if (!deps.solverToken)
      throw new RelayError(503, "NotConfigured", "solver log disabled (EBB_SOLVER_TOKEN unset)");
    if (!tokenMatches(deps.solverToken, req.headers.authorization)) {
      throw new RelayError(401, "Unauthorized", "bad or missing bearer token");
    }
    const b = asObjectOr400(req.body);
    const kind = b.kind;
    if (typeof kind !== "string" || !(SOLVER_KINDS as readonly string[]).includes(kind)) {
      throw new RelayError(400, "BadRequest", `kind must be one of ${SOLVER_KINDS.join("|")}`);
    }
    if (typeof b.solver !== "string" || !SOLVER_NAME_RE.test(b.solver)) {
      throw new RelayError(400, "BadRequest", "solver: 1-32 chars of [A-Za-z0-9_-]");
    }
    const ts = typeof b.ts === "number" && Number.isFinite(b.ts) ? b.ts : Date.now();
    const entry: Record<string, unknown> = { ts, solver: b.solver, kind };
    if (b.orderHash !== undefined) entry.orderHash = canonicalHash(String(b.orderHash), "orderHash");
    if (b.details !== undefined) {
      if (typeof b.details !== "object" || b.details === null || Array.isArray(b.details)) {
        throw new RelayError(400, "BadRequest", "details: expected an object");
      }
      entry.details = b.details;
    }
    deps.hub.broadcast(kind === "window" ? "window" : "solver", { source: "solver", ...entry });
    return reply.code(202).send({ ok: true });
  });

  // ── LCD proxy ─────────────────────────────────────────────────────────────

  app.get("/lcd/*", async (req, reply) => {
    const raw = req.url;
    const q = raw.indexOf("?");
    const path = (q >= 0 ? raw.slice(0, q) : raw).slice("/lcd".length);
    if (!isAllowedLcdPath(path)) throw new RelayError(403, "Forbidden", "path not in the LCD allowlist");
    let res: Awaited<ReturnType<typeof proxyLcd>>;
    try {
      res = await proxyLcd(deps.lcdUpstream, path, q >= 0 ? raw.slice(q) : "", deps.fetch);
    } catch {
      throw new RelayError(502, "ChainUnavailable", "LCD upstream unreachable");
    }
    return reply.code(res.status).header("content-type", res.contentType).send(res.body);
  });

  return app;
}

function asObjectOr400(v: unknown): Record<string, unknown> {
  try {
    return asObject(v, "body");
  } catch (e) {
    throw new RelayError(400, "BadRequest", (e as Error).message);
  }
}
