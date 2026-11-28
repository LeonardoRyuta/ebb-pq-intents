import type { EbbConfig, Order, TokenSymbol } from "../data/types";
import { fracFor, ratio } from "./format";

export const DECIMALS: Record<TokenSymbol, number> = { qUSD: 6, qETH: 18 };

export function symOf(addr: string, cfg: EbbConfig | undefined): TokenSymbol {
  if (cfg && cfg.tokens.qUSD.address.toLowerCase() === addr.toLowerCase()) return "qUSD";
  if (cfg && cfg.tokens.qETH.address.toLowerCase() === addr.toLowerCase()) return "qETH";
  return "qETH";
}

/** How to show an order's price: always qUSD per qETH, so the book reads in one unit. */
export function orderView(o: Order, cfg: EbbConfig | undefined) {
  const sell = symOf(o.sellToken, cfg);
  const buy = symOf(o.buyToken, cfg);
  const sd = DECIMALS[sell];
  const bd = DECIMALS[buy];
  /** price in qUSD per qETH for a given buy amount owed on the full sellAmount */
  const priceOf = (buyAmount: bigint) =>
    sell === "qETH" ? ratio(buyAmount, bd, o.sellAmount, sd) : ratio(o.sellAmount, sd, buyAmount, bd);
  return { sell, buy, sd, bd, priceOf, sellFrac: fracFor(sell), buyFrac: fracFor(buy) };
}
