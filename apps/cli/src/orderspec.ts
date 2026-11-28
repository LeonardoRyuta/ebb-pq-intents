// SPDX-License-Identifier: MIT
/** Turn `ebb order` options into an `Order` (pure; unit-tested). */
import { type Address, newOrder, type Order, ZERO_ADDRESS } from "@ebb/sdk";
import { parseAmount, parseDuration, totalForPrice } from "./util.js";

export interface TokenInfo {
  address: Address;
  decimals: number;
}

export interface OrderSpec {
  maker: Address;
  sell: TokenInfo;
  buy: TokenInfo;
  /** Whole sell tokens, e.g. "1.5". */
  sellAmount: string;
  /** Start price: buy tokens per 1 whole sell token. */
  startPrice: string;
  /** End (reserve) price. */
  endPrice: string;
  /** Auction length, e.g. "120s". */
  duration: string;
  /** Delay before the auction starts (default 0). */
  delay?: string;
  /** How long the reserve price stays fillable after the end (default 5m). */
  grace?: string;
  partial?: boolean;
  exclusive?: Address;
  /** Exclusivity length in seconds from the start. */
  exclusiveSecs?: number;
  recipient?: Address;
  epoch: number;
  /** Unix seconds; injectable for tests. */
  now: number;
  salt?: bigint;
}

export function buildOrder(s: OrderSpec): Order {
  const sellAmount = parseAmount(s.sellAmount, s.sell.decimals);
  if (sellAmount === 0n) throw new Error("sell amount must be positive");
  const startBuyAmount = totalForPrice(s.startPrice, s.buy.decimals, sellAmount, s.sell.decimals);
  const endBuyAmount = totalForPrice(s.endPrice, s.buy.decimals, sellAmount, s.sell.decimals);
  if (endBuyAmount === 0n) throw new Error("end price rounds to zero buy amount");
  if (endBuyAmount > startBuyAmount)
    throw new Error("--end price must not exceed --start price (it is a Dutch auction)");
  const startTime = s.now + parseDuration(s.delay ?? "0");
  const endTime = startTime + parseDuration(s.duration);
  const deadline = endTime + parseDuration(s.grace ?? "5m");
  const exclusive = s.exclusive !== undefined && s.exclusive.toLowerCase() !== ZERO_ADDRESS;
  if (s.exclusiveSecs !== undefined && !exclusive) throw new Error("--excl-secs needs --exclusive");
  return newOrder({
    maker: s.maker,
    sellToken: s.sell.address,
    buyToken: s.buy.address,
    sellAmount,
    startBuyAmount,
    endBuyAmount,
    startTime,
    endTime,
    deadline,
    epoch: s.epoch,
    partiallyFillable: s.partial ?? false,
    ...(s.recipient ? { recipient: s.recipient } : {}),
    ...(exclusive && s.exclusive
      ? { exclusiveFiller: s.exclusive, exclusivityEnd: startTime + (s.exclusiveSecs ?? 30) }
      : {}),
    ...(s.salt !== undefined ? { salt: s.salt } : {}),
  });
}
