// SPDX-License-Identifier: MIT
/** Test doubles: a fake chain (the PQC precompiles do not exist off testnet) and signed test orders. */
import {
  type Address,
  type Hex,
  type KeyStatus,
  LocalPqcSigner,
  mlDsaKeygen,
  newOrder,
  type Order,
  type OrderState,
  signedOrderToJSON,
  signOrder,
} from "@ebb/sdk";
import { VECTOR_COSMOS_CHAIN_ID, VECTOR_DOMAIN, vectorTestKeypair } from "@ebb/sdk/fixtures";
import { bytesToHex, keccak256 } from "viem";
import type { ActionSubmitter } from "../src/actions.js";
import { buildApp } from "../src/app.js";
import type { KeyStatusProvider, RelayChain, SettlementLog } from "../src/chain.js";
import { KeyCache } from "../src/keys.js";
import { SseHub } from "../src/sse.js";
import { RelayStore } from "../src/store.js";
import { Validator } from "../src/validate.js";

export const MAKER: Address = "0x1000000000000000000000000000000000000001";
export const QETH: Address = "0x2000000000000000000000000000000000000002";
export const QUSD: Address = "0x3000000000000000000000000000000000000003";
export const SOLVER_TOKEN = "test-solver-token-0123456789";
export const NOW = 1_800_000_000;
export const DOMAIN = VECTOR_DOMAIN;
export const COSMOS = VECTOR_COSMOS_CHAIN_ID;

export const testKey = vectorTestKeypair();
export const otherKey = mlDsaKeygen(new Uint8Array(32).fill(7));

export const signer = new LocalPqcSigner({
  address: MAKER,
  secretKey: testKey.secretKey,
  publicKey: testKey.publicKey,
  cosmosChainId: COSMOS,
});

export function usable(pk: Uint8Array): KeyStatus {
  const publicKey = bytesToHex(pk);
  return {
    registered: true,
    algorithmId: 1,
    publicKey,
    possessionProven: true,
    usable: true,
    keyHash: keccak256(publicKey),
  };
}

export class FakeChain implements RelayChain {
  keyStatus: KeyStatusProvider = async () => usable(testKey.publicKey);
  epochs = new Map<Address, number>();
  states = new Map<Hex, OrderState>();
  nonces = new Map<Address, bigint>();
  cancelled = new Set<string>();
  balances = new Map<string, bigint>();
  logs: SettlementLog[] = [];
  head = 100n;
  calls = { keyStatus: 0, logs: [] as [bigint, bigint][] };

  constructor() {
    const inner = (m: Address) => this.keyStatusImpl(m);
    this.keyStatus = async (m) => {
      this.calls.keyStatus++;
      return inner(m);
    };
  }

  keyStatusImpl: KeyStatusProvider = async () => usable(testKey.publicKey);

  async makerEpoch(maker: Address): Promise<number> {
    return this.epochs.get(maker) ?? 0;
  }
  async orderState(hash: Hex): Promise<OrderState> {
    return this.states.get(hash) ?? { filledSell: 0n, approvedKeyHash: `0x${"00".repeat(32)}` };
  }
  async isCancelled(maker: Address, hash: Hex): Promise<boolean> {
    return this.cancelled.has(`${maker}:${hash}`);
  }
  async withdrawNonce(maker: Address): Promise<bigint> {
    return this.nonces.get(maker) ?? 0n;
  }
  async balanceOf(owner: Address, token: Address): Promise<bigint> {
    return this.balances.get(`${owner}:${token}`) ?? 0n;
  }
  async latestBlock(): Promise<bigint> {
    return this.head;
  }
  async settlementLogs(from: bigint, to: bigint): Promise<SettlementLog[]> {
    this.calls.logs.push([from, to]);
    return this.logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to);
  }
}

export function makeOrder(over: Partial<Order> = {}): Order {
  return {
    ...newOrder({
      maker: MAKER,
      sellToken: QETH,
      buyToken: QUSD,
      sellAmount: 10n ** 18n,
      startBuyAmount: 3_300_000_000n,
      endBuyAmount: 3_000_000_000n,
      startTime: NOW,
      endTime: NOW + 120,
      deadline: NOW + 180,
      partiallyFillable: true,
    }),
    ...over,
  };
}

export async function signedBody(order: Order = makeOrder()): Promise<{ order: unknown; signature: Hex }> {
  return signedOrderToJSON(await signOrder(signer, DOMAIN, order));
}

export class FakeActions implements ActionSubmitter {
  sent: string[] = [];
  async cancel(): Promise<Hex> {
    this.sent.push("cancel");
    return `0x${"aa".repeat(32)}`;
  }
  async epoch(): Promise<Hex> {
    this.sent.push("epoch");
    return `0x${"bb".repeat(32)}`;
  }
  async withdraw(): Promise<Hex> {
    this.sent.push("withdraw");
    return `0x${"cc".repeat(32)}`;
  }
}

export async function setup(opts: { fetch?: (u: string) => Promise<Response> } = {}) {
  const chain = new FakeChain();
  const store = new RelayStore(":memory:");
  const hub = new SseHub({ heartbeatMs: 0 });
  const keys = new KeyCache(chain.keyStatus);
  const now = () => NOW;
  const validator = new Validator({
    chain,
    keys,
    domain: DOMAIN,
    cosmosChainId: COSMOS,
    now,
    isDuplicate: (h) => store.hasOrder(h),
  });
  const actions = new FakeActions();
  const app = await buildApp({
    store,
    hub,
    validator,
    actions,
    solverToken: SOLVER_TOKEN,
    config: {
      chainId: 9800,
      cosmosChainId: COSMOS,
      settlement: DOMAIN.settlement,
      tokens: { qUSD: QUSD, qETH: QETH },
      amm: null,
      rpc: "http://rpc.invalid",
    },
    lcdUpstream: "https://lcd.invalid",
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    corsOrigins: ["http://localhost:5173"],
    now,
  });
  return { app, chain, store, hub, keys, actions, validator };
}
