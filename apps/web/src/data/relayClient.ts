/**
 * The real EbbClient: relay HTTP/SSE (SPEC §5) for the book, viem for chain reads,
 * wagmi's wallet client for ECDSA txs (approve/deposit/mint), and QoreX `signArbitrary`
 * for every ML-DSA-87 signature. Spots where `@ebb/sdk` plugs in are marked INTEGRATE(@ebb/sdk).
 */
import { createPublicClient, http, keccak256, parseAbi, type PublicClient, type WalletClient } from "viem";
import { ebbChain } from "../wallet/chain";
import { UserRejected, type ConfirmSign, type EbbClient, type ListOrdersQuery } from "./EbbClient";
import type {
  Address,
  AttackResult,
  Balances,
  EbbConfig,
  EbbEvent,
  Hex,
  Order,
  OrderJSON,
  OrderRow,
  OrderStatus,
  PqcKeyStatus,
  TokenSymbol,
} from "./types";
import {
  ZERO_ADDRESS,
  cancelData,
  epochData,
  hashOrder,
  lc,
  orderData,
  orderFromJSON,
  orderToJSON,
  randomSalt,
  signedPrefix,
  withdrawData,
} from "../lib/messages";

const PQC_KEY_STATUS: Address = "0x0000000000000000000000000000000000000a02";

const pqcAbi = parseAbi([
  "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)",
]);

// INTEGRATE(@ebb/sdk): import the settlement / token ABIs from the SDK instead of these fragments.
const settlementAbi = parseAbi([
  "function balanceOf(address owner, address token) view returns (uint256)",
  "function makerEpoch(address maker) view returns (uint32)",
  "function withdrawNonce(address maker) view returns (uint256)",
  "function deposit(address token, uint256 amount, address onBehalfOf)",
]);
const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);

interface RawConfig {
  chainId: number;
  cosmosChainId: string;
  settlement: Address;
  tokens: { qUSD: Address; qETH: Address };
  amm: Address;
  rpc: string;
}

interface RawOrderRow {
  orderHash: Hex;
  order: OrderJSON;
  signature: Hex;
  status: Exclude<OrderStatus, "partial">;
  filledSell: string;
  createdAt: number;
}

/** Shape of `window.qorex.native` that we rely on (QoreX ≥ 0.4.0). */
interface QorexNative {
  capabilities?: string[];
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string }>;
  signArbitrary(chainId: string, signer: string, data: string | Uint8Array): Promise<unknown>;
}

// `@qorechain/qorex-types@0.1.0` types window.qorex for extension 0.3.x (no signArbitrary yet), so read it loosely.
const qorexNative = () => (window as unknown as { qorex?: { native?: QorexNative } }).qorex?.native;

export interface RelayClientDeps {
  baseUrl: string;
  /** Resolves the connected wallet client (wagmi `getWalletClient`). */
  getWalletClient: () => Promise<WalletClient | undefined>;
}

function rowFromRaw(r: RawOrderRow): OrderRow {
  const filledSell = BigInt(r.filledSell);
  const status: OrderStatus = r.status === "open" && filledSell > 0n ? "partial" : r.status;
  return { orderHash: r.orderHash, order: orderFromJSON(r.order), signature: r.signature, status, filledSell, createdAt: r.createdAt };
}

const b64ToHex = (b64: string): Hex => {
  const bin = atob(b64);
  let out = "0x";
  for (let i = 0; i < bin.length; i++) out += bin.charCodeAt(i).toString(16).padStart(2, "0");
  return out as Hex;
};

/**
 * Ask QoreX for an ML-DSA-87 signature over DATA. QoreX prepends "qorechain-msg-v1|<chain>|" itself.
 * INTEGRATE(@ebb/sdk): use the SDK's QoreX signer adapter (it owns the exact encoding the probe confirmed).
 */
async function qorexSign(cosmosChainId: string, data: string): Promise<Hex> {
  const native = qorexNative();
  if (!native || typeof native.signArbitrary !== "function") {
    throw new Error("QoreX 0.4.0 or newer is needed to sign with ML-DSA-87. Update QoreX and reload.");
  }
  await native.enable(cosmosChainId);
  const key = await native.getKey(cosmosChainId);
  let res: unknown;
  try {
    res = await native.signArbitrary(cosmosChainId, key.bech32Address, data);
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && (e as { code: unknown }).code === 4001) throw new UserRejected();
    throw e;
  }
  const parsed = (typeof res === "string" ? JSON.parse(res) : res) as { pq?: { algorithmId?: number; signature?: string } };
  const sig = parsed.pq?.signature;
  if (parsed.pq?.algorithmId !== 1 || !sig) throw new Error("QoreX returned no ML-DSA-87 signature");
  const hex = b64ToHex(sig);
  if ((hex.length - 2) / 2 !== 4627) throw new Error(`Unexpected ML-DSA signature length ${(hex.length - 2) / 2}`);
  return hex;
}

export function createRelayClient(deps: RelayClientDeps): EbbClient {
  const base = deps.baseUrl.replace(/\/$/, "");
  let cfgP: Promise<EbbConfig> | null = null;
  let pub: PublicClient | null = null;

  const j = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(body.error ?? `Relay ${res.status} on ${path}`);
    return body;
  };

  const getConfig = () => {
    cfgP ??= j<RawConfig>("/config").then((c) => ({
      chainId: c.chainId,
      cosmosChainId: c.cosmosChainId,
      settlement: lc(c.settlement),
      amm: lc(c.amm),
      rpc: c.rpc,
      tokens: {
        qUSD: { symbol: "qUSD", address: lc(c.tokens.qUSD), decimals: 6 },
        qETH: { symbol: "qETH", address: lc(c.tokens.qETH), decimals: 18 },
      },
      mock: false,
    }));
    return cfgP;
  };

  const publicClient = async () => {
    const cfg = await getConfig();
    pub ??= createPublicClient({ chain: ebbChain, transport: http(cfg.rpc || ebbChain.rpcUrls.default.http[0]) });
    return pub;
  };

  const wallet = async () => {
    const w = await deps.getWalletClient();
    if (!w?.account) throw new Error("Connect a coin-60 QoreX account first");
    return w as WalletClient & { account: NonNullable<WalletClient["account"]> };
  };

  const ctx = async () => {
    const c = await getConfig();
    return { chainId: c.chainId, settlement: c.settlement, cosmos: c.cosmosChainId };
  };

  const confirmOrThrow = async (confirm: ConfirmSign | undefined, data: string, title: string) => {
    if (confirm && !(await confirm(data, title))) throw new UserRejected();
  };

  const relaySigned = (path: string, body: unknown) =>
    j<{ txHash: Hex }>(path, { method: "POST", body: JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) });

  return {
    kind: "relay",
    getConfig,

    async listOrders(q?: ListOrdersQuery) {
      const p = new URLSearchParams();
      if (q?.status) p.set("status", q.status);
      if (q?.maker) p.set("maker", lc(q.maker));
      const rows = await j<RawOrderRow[]>(`/orders${p.size ? `?${p}` : ""}`);
      return rows.map(rowFromRaw);
    },

    subscribe(onEvent) {
      const es = new EventSource(`${base}/events`);
      const on = (type: EbbEvent["type"]) => (msg: MessageEvent<string>) => {
        try {
          const raw = JSON.parse(msg.data) as Record<string, unknown>;
          // INTEGRATE(@ebb/sdk): use the SDK's event decoders; this revives the bigint fields we know about.
          const data = type === "order" ? rowFromRaw(raw as unknown as RawOrderRow) : reviveBigints(raw);
          onEvent({ type, data } as EbbEvent);
        } catch {
          /* ignore malformed frames */
        }
      };
      const types: EbbEvent["type"][] = ["order", "fill", "cancel", "epoch", "withdraw", "solver", "window"];
      for (const t of types) es.addEventListener(t, on(t) as EventListener);
      return () => es.close();
    },

    async balances(owner): Promise<Balances> {
      const [c, pc] = await Promise.all([getConfig(), publicClient()]);
      const read = async (sym: TokenSymbol) => {
        const token = c.tokens[sym].address;
        const [w, i, a] = await Promise.all([
          pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
          pc.readContract({ address: c.settlement, abi: settlementAbi, functionName: "balanceOf", args: [owner, token] }),
          pc.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, c.settlement] }),
        ]);
        return { wallet: w, internal: i, allowance: a };
      };
      const [qUSD, qETH, epoch, nonce] = await Promise.all([
        read("qUSD"),
        read("qETH"),
        pc.readContract({ address: c.settlement, abi: settlementAbi, functionName: "makerEpoch", args: [owner] }),
        pc.readContract({ address: c.settlement, abi: settlementAbi, functionName: "withdrawNonce", args: [owner] }),
      ]);
      return { owner: lc(owner), tokens: { qUSD, qETH }, epoch: Number(epoch), withdrawNonce: nonce };
    },

    async keyStatus(addr): Promise<PqcKeyStatus> {
      const pc = await publicClient();
      try {
        const [registered, algorithmId, pubkey, possessionProven] = await pc.readContract({
          address: PQC_KEY_STATUS,
          abi: pqcAbi,
          functionName: "pqcKeyStatus",
          args: [addr],
        });
        const len = (pubkey.length - 2) / 2;
        return { address: lc(addr), registered, algorithmId, pubkeyLength: len, possessionProven, keyHash: len ? keccak256(pubkey) : undefined };
      } catch {
        // Inactive precompile (empty 0x) or RPC failure: treat as not proven, the contract fails closed too.
        return { address: lc(addr), registered: false, algorithmId: 0, pubkeyLength: 0, possessionProven: false };
      }
    },

    async prepareOrder(maker, d) {
      const c = await ctx();
      const cfg = await getConfig();
      const pc = await publicClient();
      const epoch = Number(
        await pc.readContract({ address: c.settlement, abi: settlementAbi, functionName: "makerEpoch", args: [maker] }),
      );
      const start = Math.floor(Date.now() / 1000);
      const endTime = start + d.decaySeconds;
      const order: Order = {
        maker: lc(maker),
        sellToken: cfg.tokens[d.sell].address,
        buyToken: cfg.tokens[d.buy].address,
        recipient: d.recipient ? lc(d.recipient) : ZERO_ADDRESS,
        sellAmount: d.sellAmount,
        startBuyAmount: d.startBuyAmount,
        endBuyAmount: d.endBuyAmount,
        startTime: start,
        endTime,
        deadline: endTime + d.deadlineExtensionSeconds,
        exclusiveFiller: d.exclusiveFiller ? lc(d.exclusiveFiller) : ZERO_ADDRESS,
        exclusivityEnd: d.exclusiveFiller ? start + (d.exclusivitySeconds ?? 0) : 0,
        epoch,
        partiallyFillable: d.partiallyFillable,
        salt: randomSalt(),
      };
      // INTEGRATE(@ebb/sdk): hashOrder/orderData from the SDK (checked against the Solidity vectors).
      const orderHash = hashOrder(order);
      return { order, orderHash, data: orderData(c, orderHash), prefix: signedPrefix(c.cosmos) };
    },

    async signAndPostOrder(_maker, p) {
      const c = await ctx();
      const signature = await qorexSign(c.cosmos, p.data);
      const res = await j<{ orderHash: Hex }>("/orders", {
        method: "POST",
        body: JSON.stringify({ order: orderToJSON(p.order), signature }),
      });
      return { orderHash: res.orderHash, signature, data: p.data };
    },

    async deposit(owner, token, amount, onStep) {
      const [cfg, pc, w] = await Promise.all([getConfig(), publicClient(), wallet()]);
      const t = cfg.tokens[token].address;
      const allowance = await pc.readContract({ address: t, abi: erc20Abi, functionName: "allowance", args: [owner, cfg.settlement] });
      if (allowance < amount) {
        const h = await w.writeContract({ chain: ebbChain, account: w.account, address: t, abi: erc20Abi, functionName: "approve", args: [cfg.settlement, amount] });
        await pc.waitForTransactionReceipt({ hash: h });
        onStep?.("approve", h);
      }
      const txHash = await w.writeContract({
        chain: ebbChain,
        account: w.account,
        address: cfg.settlement,
        abi: settlementAbi,
        functionName: "deposit",
        args: [t, amount, owner],
      });
      await pc.waitForTransactionReceipt({ hash: txHash });
      onStep?.("deposit", txHash);
      return { data: "", txHash };
    },

    async mint(owner, token, amount) {
      const [cfg, pc, w] = await Promise.all([getConfig(), publicClient(), wallet()]);
      const txHash = await w.writeContract({
        chain: ebbChain,
        account: w.account,
        address: cfg.tokens[token].address,
        abi: erc20Abi,
        functionName: "mint",
        args: [owner, amount],
      });
      await pc.waitForTransactionReceipt({ hash: txHash });
      return { data: "", txHash };
    },

    async cancel(maker, orderHashes, confirm) {
      const c = await ctx();
      const data = cancelData(c, maker, orderHashes);
      await confirmOrThrow(confirm, data, `Cancel ${orderHashes.length} order${orderHashes.length === 1 ? "" : "s"}`);
      const sig = await qorexSign(c.cosmos, data);
      // INTEGRATE(@ebb/sdk): payload shape per the relay implementation.
      const { txHash } = await relaySigned("/relay/cancel", { maker: lc(maker), orderHashes, sig });
      return { data, txHash };
    },

    async bumpEpoch(maker, confirm) {
      const c = await ctx();
      const pc = await publicClient();
      const cur = Number(await pc.readContract({ address: c.settlement, abi: settlementAbi, functionName: "makerEpoch", args: [maker] }));
      const epoch = cur + 1;
      const data = epochData(c, maker, epoch);
      await confirmOrThrow(confirm, data, "Cancel all orders");
      const sig = await qorexSign(c.cosmos, data);
      const { txHash } = await relaySigned("/relay/epoch", { maker: lc(maker), newEpoch: epoch, sig });
      return { data, txHash, epoch };
    },

    async withdraw(maker, token, amount, to, confirm) {
      const c = await ctx();
      const cfg = await getConfig();
      const pc = await publicClient();
      const nonce = await pc.readContract({ address: c.settlement, abi: settlementAbi, functionName: "withdrawNonce", args: [maker] });
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 900);
      const t = cfg.tokens[token].address;
      const data = withdrawData(c, { maker, token: t, amount, to, nonce, deadline });
      await confirmOrThrow(confirm, data, `Withdraw ${token}`);
      const sig = await qorexSign(c.cosmos, data);
      const { txHash } = await relaySigned("/relay/withdraw", { maker: lc(maker), token: t, amount, to: lc(to), nonce, deadline, sig });
      return { data, txHash };
    },

    async runAttack(scenario): Promise<AttackResult> {
      // INTEGRATE(@ebb/sdk): the relay (or a local attack runner) replays scripts/attack.ts and returns
      // the recorded result. Until that endpoint exists, read the recorded run from the relay.
      return j<AttackResult>(`/attack/${scenario}`, { method: "POST" }).then((r) => ({
        ...r,
        tokensMoved: BigInt(r.tokensMoved ?? 0),
      }));
    },
  };
}

/** Turn decimal-string fields that are bigints in our types back into bigint. */
function reviveBigints(o: Record<string, unknown>): Record<string, unknown> {
  const big = new Set(["sellFill", "buyAmount", "floorBuyAmount", "amount", "nonce", "budgetRemaining", "budgetTotal", "price"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = big.has(k) && (typeof v === "string" || typeof v === "number") ? BigInt(v) : v;
  return out;
}
