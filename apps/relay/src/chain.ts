// SPDX-License-Identifier: MIT
/**
 * Everything the relay reads from the chain, behind one interface so tests can inject a fake (the PQC
 * precompiles do not exist on anvil). {@link ViemRelayChain} is the real implementation.
 */
import {
  type Address,
  canonicalAddress,
  EBB_SETTLEMENT_ABI,
  EbbSettlementClient,
  type Hex,
  type KeyStatus,
  type OrderState,
  readKeyStatus,
} from "@ebb/sdk";
import type { Chain, PublicClient, Transport } from "viem";

/** Decoded settlement events (SPEC §4), plus their position for idempotent replay. */
export type SettlementEvent =
  | {
      kind: "Filled";
      orderHash: Hex;
      maker: Address;
      filler: Address;
      sellToken: Address;
      buyToken: Address;
      sellFill: bigint;
      buyAmount: bigint;
      recipient: Address;
    }
  | { kind: "Cancelled"; maker: Address; orderHash: Hex }
  | { kind: "EpochBumped"; maker: Address; epoch: number }
  | { kind: "OrderApproved"; orderHash: Hex; maker: Address; keyHash: Hex }
  | { kind: "Deposited"; from: Address; owner: Address; token: Address; amount: bigint }
  | { kind: "Withdrawn"; maker: Address; token: Address; to: Address; amount: bigint; nonce: bigint };

export type SettlementLog = SettlementEvent & { blockNumber: bigint; txHash: Hex; logIndex: number };

/** Reads the maker's on-chain PQC key (`pqcKeyStatus`). Throws `PqcUnavailableError` if the precompile is down. */
export type KeyStatusProvider = (maker: Address) => Promise<KeyStatus>;

export interface RelayChain {
  readonly keyStatus: KeyStatusProvider;
  makerEpoch(maker: Address): Promise<number>;
  orderState(orderHash: Hex): Promise<OrderState>;
  /** Cancellation is per maker: `isCancelled(maker, orderHash)`. */
  isCancelled(maker: Address, orderHash: Hex): Promise<boolean>;
  withdrawNonce(maker: Address): Promise<bigint>;
  balanceOf(owner: Address, token: Address): Promise<bigint>;
  latestBlock(): Promise<bigint>;
  /** Settlement logs in `[fromBlock, toBlock]`, ordered by (block, logIndex). */
  settlementLogs(fromBlock: bigint, toBlock: bigint): Promise<SettlementLog[]>;
}

const a = (v: unknown): Address => canonicalAddress(String(v));

/** The real chain over viem + the SDK. */
export class ViemRelayChain implements RelayChain {
  readonly #client: PublicClient<Transport, Chain>;
  readonly #settlement: EbbSettlementClient;
  readonly keyStatus: KeyStatusProvider;

  constructor(client: PublicClient<Transport, Chain>, settlement: Address) {
    this.#client = client;
    this.#settlement = new EbbSettlementClient({ address: settlement, publicClient: client });
    this.keyStatus = (maker) => readKeyStatus(client, maker);
  }

  makerEpoch(maker: Address): Promise<number> {
    return this.#settlement.makerEpoch(maker);
  }

  orderState(orderHash: Hex): Promise<OrderState> {
    return this.#settlement.orderState(orderHash);
  }

  isCancelled(maker: Address, orderHash: Hex): Promise<boolean> {
    return this.#settlement.isCancelled(maker, orderHash);
  }

  withdrawNonce(maker: Address): Promise<bigint> {
    return this.#settlement.withdrawNonce(maker);
  }

  balanceOf(owner: Address, token: Address): Promise<bigint> {
    return this.#settlement.balanceOf(owner, token);
  }

  latestBlock(): Promise<bigint> {
    return this.#client.getBlockNumber({ cacheTime: 0 });
  }

  async settlementLogs(fromBlock: bigint, toBlock: bigint): Promise<SettlementLog[]> {
    const logs = await this.#client.getContractEvents({
      address: this.#settlement.address,
      abi: EBB_SETTLEMENT_ABI,
      fromBlock,
      toBlock,
      strict: true,
    });
    const out: SettlementLog[] = [];
    for (const log of logs) {
      if (log.blockNumber === null || log.transactionHash === null || log.logIndex === null) continue;
      const pos = { blockNumber: log.blockNumber, txHash: log.transactionHash, logIndex: log.logIndex };
      const ev = decodeEvent(log.eventName, log.args as Record<string, unknown>);
      if (ev) out.push({ ...ev, ...pos });
    }
    out.sort((x, y) =>
      x.blockNumber === y.blockNumber ? x.logIndex - y.logIndex : x.blockNumber < y.blockNumber ? -1 : 1,
    );
    return out;
  }
}

/** Map viem's decoded `(eventName, args)` to {@link SettlementEvent}. Unknown events are ignored. */
export function decodeEvent(name: string, args: Record<string, unknown>): SettlementEvent | undefined {
  switch (name) {
    case "Filled":
      return {
        kind: "Filled",
        orderHash: String(args.orderHash).toLowerCase() as Hex,
        maker: a(args.maker),
        filler: a(args.filler),
        sellToken: a(args.sellToken),
        buyToken: a(args.buyToken),
        sellFill: BigInt(args.sellFill as bigint),
        buyAmount: BigInt(args.buyAmount as bigint),
        recipient: a(args.recipient),
      };
    case "Cancelled":
      return {
        kind: "Cancelled",
        maker: a(args.maker),
        orderHash: String(args.orderHash).toLowerCase() as Hex,
      };
    case "EpochBumped":
      return { kind: "EpochBumped", maker: a(args.maker), epoch: Number(args.epoch) };
    case "OrderApproved":
      return {
        kind: "OrderApproved",
        orderHash: String(args.orderHash).toLowerCase() as Hex,
        maker: a(args.maker),
        keyHash: String(args.keyHash).toLowerCase() as Hex,
      };
    case "Deposited":
      return {
        kind: "Deposited",
        from: a(args.from),
        owner: a(args.owner),
        token: a(args.token),
        amount: BigInt(args.amount as bigint),
      };
    case "Withdrawn":
      return {
        kind: "Withdrawn",
        maker: a(args.maker),
        token: a(args.token),
        to: a(args.to),
        amount: BigInt(args.amount as bigint),
        nonce: BigInt(args.nonce as bigint),
      };
    default:
      return undefined;
  }
}
