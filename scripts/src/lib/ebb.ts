// SPDX-License-Identifier: MIT
/** Calldata encoders and small reads for the settlement, demo tokens and MiniAMM. */
import {
  type Address,
  EBB_SETTLEMENT_ABI,
  EBB_TEST_TOKEN_ABI,
  EbbSettlementClient,
  type Hex,
  MINI_AMM_ABI,
  normalizeOrder,
  type Order,
  readTokenBalance,
} from "@ebb/sdk";
import { encodeFunctionData, maxUint256 } from "viem";
import { type DeploymentFile, publicClient } from "./common.js";

export const QUSD = 10n ** 6n;
export const QETH = 10n ** 18n;

export const enc = {
  fill: (order: Order, sig: Hex, sellFill: bigint) =>
    encodeFunctionData({ abi: EBB_SETTLEMENT_ABI, functionName: "fill", args: [normalizeOrder(order), sig, sellFill] }),
  deposit: (token: Address, amount: bigint, onBehalfOf: Address) =>
    encodeFunctionData({ abi: EBB_SETTLEMENT_ABI, functionName: "deposit", args: [token, amount, onBehalfOf] }),
  cancel: (maker: Address, hashes: readonly Hex[], sig: Hex) =>
    encodeFunctionData({ abi: EBB_SETTLEMENT_ABI, functionName: "cancel", args: [maker, hashes, sig] }),
  bumpEpoch: (maker: Address, epoch: number, sig: Hex) =>
    encodeFunctionData({ abi: EBB_SETTLEMENT_ABI, functionName: "bumpEpoch", args: [maker, epoch, sig] }),
  withdraw: (p: { maker: Address; token: Address; amount: bigint; to: Address; nonce: bigint; deadline: bigint; signature: Hex }) =>
    encodeFunctionData({
      abi: EBB_SETTLEMENT_ABI,
      functionName: "withdraw",
      args: [p.maker, p.token, p.amount, p.to, p.nonce, p.deadline, p.signature],
    }),
  approve: (spender: Address, amount: bigint = maxUint256) =>
    encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "approve", args: [spender, amount] }),
  transfer: (to: Address, amount: bigint) =>
    encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "transfer", args: [to, amount] }),
  transferFrom: (from: Address, to: Address, amount: bigint) =>
    encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "transferFrom", args: [from, to, amount] }),
  swap: (tokenIn: Address, amountIn: bigint, minOut: bigint, to: Address) =>
    encodeFunctionData({ abi: MINI_AMM_ABI, functionName: "swap", args: [tokenIn, amountIn, minOut, to] }),
};

export function settlementReader(address: Address): EbbSettlementClient {
  return new EbbSettlementClient({ address, publicClient: publicClient() });
}

export async function ammQuote(amm: Address, tokenIn: Address, amountIn: bigint): Promise<bigint> {
  return publicClient().readContract({ address: amm, abi: MINI_AMM_ABI, functionName: "getAmountOut", args: [tokenIn, amountIn] });
}

export async function allowance(token: Address, owner: Address, spender: Address): Promise<bigint> {
  return publicClient().readContract({ address: token, abi: EBB_TEST_TOKEN_ABI, functionName: "allowance", args: [owner, spender] });
}

export async function latestTimestamp(): Promise<number> {
  const b = await publicClient().getBlock({ blockTag: "latest" });
  return Number(b.timestamp);
}

export interface Balances {
  eoa: { qUSD: string; qETH: string };
  internal: { qUSD: string; qETH: string };
}

export async function balancesOf(d: DeploymentFile, who: Address, settlement = d.settlement): Promise<Balances> {
  const pc = publicClient();
  const s = settlementReader(settlement);
  return {
    eoa: {
      qUSD: (await readTokenBalance(pc, d.qUSD, who)).toString(),
      qETH: (await readTokenBalance(pc, d.qETH, who)).toString(),
    },
    internal: {
      qUSD: (await s.balanceOf(who, d.qUSD)).toString(),
      qETH: (await s.balanceOf(who, d.qETH)).toString(),
    },
  };
}
