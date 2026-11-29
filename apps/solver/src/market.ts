// SPDX-License-Identifier: MIT
/** Chain reads the solver needs, behind an interface (tests use a fake; the precompiles exist only on testnet). */
import {
  type Address,
  EBB_TEST_TOKEN_ABI,
  EbbSettlementClient,
  type Hex,
  MINI_AMM_ABI,
  type OrderState,
  readKeyStatus,
} from "@ebb/sdk";
import { DEFAULT_TIP_WEI, FLOOR_BASE_FEE_WEI } from "@ebb/sdk/node";
import type { Chain, PublicClient, Transport } from "viem";

export interface Head {
  number: bigint;
  timestamp: number;
}

export interface Market {
  head(): Promise<Head>;
  orderState(orderHash: Hex): Promise<OrderState>;
  /** Per-maker cancellation flag. */
  isCancelled(maker: Address, orderHash: Hex): Promise<boolean>;
  /** `keccak256(pubkey)` of the maker's usable key, or undefined (not registered / not proven). */
  keyHash(maker: Address): Promise<Hex | undefined>;
  tokenBalance(token: Address, owner: Address): Promise<bigint>;
  /** The maker's internal settlement balance `balanceOf(maker, token)`: what a fill can debit. */
  makerBalance(maker: Address, token: Address): Promise<bigint>;
  allowance(token: Address, owner: Address, spender: Address): Promise<bigint>;
  /** MiniAMM `getAmountOut(tokenIn, amountIn)`. */
  ammOut(tokenIn: Address, amountIn: bigint): Promise<bigint>;
  /** Expected effective gas price (base fee + tip), wei. */
  gasPrice(): Promise<bigint>;
}

export class ViemMarket implements Market {
  readonly #c: PublicClient<Transport, Chain>;
  readonly #settlement: EbbSettlementClient;
  readonly #amm: Address | undefined;

  constructor(client: PublicClient<Transport, Chain>, settlement: Address, amm: Address | undefined) {
    this.#c = client;
    this.#settlement = new EbbSettlementClient({ address: settlement, publicClient: client });
    this.#amm = amm;
  }

  async head(): Promise<Head> {
    const b = await this.#c.getBlock({ blockTag: "latest" });
    return { number: b.number, timestamp: Number(b.timestamp) };
  }

  orderState(orderHash: Hex): Promise<OrderState> {
    return this.#settlement.orderState(orderHash);
  }

  isCancelled(maker: Address, orderHash: Hex): Promise<boolean> {
    return this.#settlement.isCancelled(maker, orderHash);
  }

  async keyHash(maker: Address): Promise<Hex | undefined> {
    const st = await readKeyStatus(this.#c, maker);
    return st.usable ? st.keyHash : undefined;
  }

  makerBalance(maker: Address, token: Address): Promise<bigint> {
    return this.#settlement.balanceOf(maker, token);
  }

  tokenBalance(token: Address, owner: Address): Promise<bigint> {
    return this.#c.readContract({
      address: token,
      abi: EBB_TEST_TOKEN_ABI,
      functionName: "balanceOf",
      args: [owner],
    });
  }

  allowance(token: Address, owner: Address, spender: Address): Promise<bigint> {
    return this.#c.readContract({
      address: token,
      abi: EBB_TEST_TOKEN_ABI,
      functionName: "allowance",
      args: [owner, spender],
    });
  }

  ammOut(tokenIn: Address, amountIn: bigint): Promise<bigint> {
    if (!this.#amm) return Promise.reject(new Error("no AMM configured"));
    return this.#c.readContract({
      address: this.#amm,
      abi: MINI_AMM_ABI,
      functionName: "getAmountOut",
      args: [tokenIn, amountIn],
    });
  }

  async gasPrice(): Promise<bigint> {
    const b = await this.#c.getBlock({ blockTag: "latest" });
    return (b.baseFeePerGas ?? FLOOR_BASE_FEE_WEI) + DEFAULT_TIP_WEI;
  }
}
