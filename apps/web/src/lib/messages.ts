/**
 * Order hashing and SPEC §2 message builders.
 * INTEGRATE(@ebb/sdk): replace this whole module with `packages/ebb-sdk/src/messages.ts`
 * (the cross-language vectors in contracts/test/fixtures/sdk-vectors.json are the source of truth).
 */
import { encodeAbiParameters, encodePacked, keccak256, toHex } from "viem";
import type { Address, Hex, Order, OrderJSON } from "../data/types";

export const ORDER_TYPE_STRING =
  "EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount,uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline,address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)";

export const ORDER_TYPEHASH: Hex = keccak256(toHex(ORDER_TYPE_STRING));

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

export function hashOrder(o: Order): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "uint128" },
        { type: "uint128" },
        { type: "uint128" },
        { type: "uint40" },
        { type: "uint40" },
        { type: "uint40" },
        { type: "address" },
        { type: "uint40" },
        { type: "uint32" },
        { type: "bool" },
        { type: "uint256" },
      ],
      [
        ORDER_TYPEHASH,
        o.maker,
        o.sellToken,
        o.buyToken,
        o.recipient,
        o.sellAmount,
        o.startBuyAmount,
        o.endBuyAmount,
        o.startTime,
        o.endTime,
        o.deadline,
        o.exclusiveFiller,
        o.exclusivityEnd,
        o.epoch,
        o.partiallyFillable,
        o.salt,
      ],
    ),
  );
}

export const lc = (a: string): Address => a.toLowerCase() as Address;

/** "qorechain-msg-v1|<cosmos chain id>|" — QoreX prepends this itself; shown for transparency. */
export const signedPrefix = (cosmosChainId: string) => `qorechain-msg-v1|${cosmosChainId}|`;

interface Ctx {
  chainId: number;
  settlement: Address;
}

const head = (kind: string, c: Ctx) => [`Ebb ${kind} v1`, `chain:${c.chainId}`, `settlement:${lc(c.settlement)}`];

export function orderData(c: Ctx, orderHash: Hex): string {
  return [...head("order", c), `order:${orderHash.toLowerCase()}`].join("\n");
}

export function cancelData(c: Ctx, maker: Address, orderHashes: Hex[]): string {
  const packed = keccak256(encodePacked(["bytes32[]"], [orderHashes]));
  return [...head("cancel", c), `maker:${lc(maker)}`, `orders:${packed}`].join("\n");
}

export function epochData(c: Ctx, maker: Address, newEpoch: number): string {
  return [...head("epoch", c), `maker:${lc(maker)}`, `epoch:${newEpoch}`].join("\n");
}

export function withdrawData(
  c: Ctx,
  p: { maker: Address; token: Address; amount: bigint; to: Address; nonce: bigint; deadline: bigint },
): string {
  return [
    ...head("withdraw", c),
    `maker:${lc(p.maker)}`,
    `token:${lc(p.token)}`,
    `amount:${p.amount.toString()}`,
    `to:${lc(p.to)}`,
    `nonce:${p.nonce.toString()}`,
    `deadline:${p.deadline.toString()}`,
  ].join("\n");
}

export function orderToJSON(o: Order): OrderJSON {
  return {
    maker: lc(o.maker),
    sellToken: lc(o.sellToken),
    buyToken: lc(o.buyToken),
    recipient: lc(o.recipient),
    sellAmount: o.sellAmount.toString(),
    startBuyAmount: o.startBuyAmount.toString(),
    endBuyAmount: o.endBuyAmount.toString(),
    startTime: o.startTime,
    endTime: o.endTime,
    deadline: o.deadline,
    exclusiveFiller: lc(o.exclusiveFiller),
    exclusivityEnd: o.exclusivityEnd,
    epoch: o.epoch,
    partiallyFillable: o.partiallyFillable,
    salt: o.salt.toString(),
  };
}

export function orderFromJSON(j: OrderJSON): Order {
  return {
    ...j,
    sellAmount: BigInt(j.sellAmount),
    startBuyAmount: BigInt(j.startBuyAmount),
    endBuyAmount: BigInt(j.endBuyAmount),
    salt: BigInt(j.salt),
  };
}

export function randomSalt(): bigint {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return BigInt(toHex(b));
}

export function randomHash(): Hex {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
}
