// SPDX-License-Identifier: MIT
/**
 * Off-chain validation of everything the relay accepts: orders (`POST /orders`) and the signed maker actions
 * it relays (`/relay/cancel|epoch|withdraw`). Each check mirrors one the contract makes, so the relay never
 * stores an order the contract would refuse at fill time, and never spends its own window budget on a tx that
 * would revert.
 *
 * Signatures are always checked against the key registered ON CHAIN for the maker (`pqcKeyStatus`).
 */
import {
  type Address,
  canonicalAddress,
  canonicalHash,
  EbbEncodingError,
  type Hex,
  hashOrder,
  type KeyStatus,
  MAX_UINT32,
  MAX_UINT256,
  type MessageDomain,
  ML_DSA_87_SIGNATURE_LENGTH,
  type Order,
  orderFromJSON,
  orderIssues,
  PqcUnavailableError,
  parseDecimal,
  type VerifyContext,
  verifyCancelSignature,
  verifyEpochSignature,
  verifyOrderSignature,
  verifyWithdrawSignature,
  type WithdrawParams,
  ZERO_ADDRESS,
} from "@ebb/sdk";
import { isHex, size } from "viem";
import type { RelayChain } from "./chain.js";
import { badRequest, RelayError } from "./errors.js";
import { asObject, onlyKeys } from "./json.js";
import type { KeyCache } from "./keys.js";

/** An order must stay fillable for at least this long after it is posted (≈ 2 blocks). */
export const DEFAULT_MIN_REMAINING_SECONDS = 3;
/** Upper bound on hashes in one relayed cancel (keeps the tx far below the body and gas limits). */
export const MAX_CANCEL_HASHES = 100;

export interface ValidatorDeps {
  chain: RelayChain;
  keys: KeyCache;
  domain: MessageDomain;
  cosmosChainId: string;
  /** Unix seconds. */
  now: () => number;
  /** Is this order hash already in the book? */
  isDuplicate: (orderHash: Hex) => boolean;
  minRemainingSeconds?: number;
}

export interface AcceptedOrder {
  orderHash: Hex;
  order: Order;
  signature: Hex;
  /** The maker's internal sell-token balance covers the unfilled remainder (advisory; not a rejection). */
  funded: boolean;
}

export interface CancelRequest {
  maker: Address;
  orderHashes: Hex[];
  signature: Hex;
}

export interface EpochRequest {
  maker: Address;
  newEpoch: number;
  signature: Hex;
}

export type WithdrawRequest = WithdrawParams & { signature: Hex };

/** Wrap a chain read: PQC outage → 503 PqcUnavailable, anything else → 503 ChainUnavailable. */
async function chainRead<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RelayError) throw e;
    if (e instanceof PqcUnavailableError) {
      throw new RelayError(503, "PqcUnavailable", `PqcUnavailable: ${e.message}`);
    }
    throw new RelayError(503, "ChainUnavailable", `could not read ${what} from the chain`);
  }
}

function parseSignature(v: unknown): Hex {
  if (typeof v !== "string" || !isHex(v, { strict: true })) {
    throw badRequest("signature: expected 0x-prefixed hex", "BadSignature");
  }
  if (size(v) !== ML_DSA_87_SIGNATURE_LENGTH) {
    throw badRequest(`signature: expected ${ML_DSA_87_SIGNATURE_LENGTH} bytes`, "BadSignatureLength");
  }
  return v.toLowerCase() as Hex;
}

function requireUsable(maker: Address, st: KeyStatus): void {
  if (!st.usable) {
    const why = !st.registered
      ? "no key registered"
      : st.algorithmId !== 1
        ? `algorithm ${st.algorithmId} is not ML-DSA-87`
        : !st.possessionProven
          ? "possession not proven"
          : "bad public key length";
    throw badRequest(`PqcKeyNotProven(${maker}): ${why}`, "PqcKeyNotProven");
  }
}

function encodingError(e: unknown): never {
  if (e instanceof EbbEncodingError || e instanceof TypeError) throw badRequest(e.message);
  throw e;
}

export class Validator {
  readonly #d: ValidatorDeps;

  constructor(deps: ValidatorDeps) {
    this.#d = deps;
  }

  get domain(): MessageDomain {
    return this.#d.domain;
  }

  #ctx(publicKey: Hex): VerifyContext {
    return { publicKey, cosmosChainId: this.#d.cosmosChainId, domain: this.#d.domain };
  }

  /**
   * Verify `check(publicKey)` against the maker's registered key. The 30 s cached key is tried first; then
   * the key is re-read fresh (it may have rotated) and, if it changed, the check is repeated against it. The
   * fresh answer is the one that counts.
   */
  async #verifyWithKey(
    maker: Address,
    check: (pk: Hex) => boolean,
    opts: { cached: boolean },
  ): Promise<void> {
    let ok = false;
    let first: KeyStatus | undefined;
    if (opts.cached) {
      first = await chainRead("pqcKeyStatus", () => this.#d.keys.get(maker));
      if (first.usable) ok = check(first.publicKey);
    }
    const fresh = await chainRead("pqcKeyStatus", () => this.#d.keys.fresh(maker));
    requireUsable(maker, fresh);
    if (!first || first.keyHash !== fresh.keyHash) ok = check(fresh.publicKey);
    if (!ok)
      throw badRequest(
        "signature does not verify against the maker's registered ML-DSA-87 key",
        "BadSignature",
      );
  }

  /** `POST /orders`: parse strictly, check the rules, hash, de-duplicate, check time/epoch/state, verify. */
  async validateOrder(body: unknown): Promise<AcceptedOrder> {
    let order: Order;
    let signature: Hex;
    try {
      const b = asObject(body, "body");
      onlyKeys(b, ["order", "signature"], "body");
      order = orderFromJSON(b.order);
      signature = parseSignature(b.signature);
    } catch (e) {
      if (e instanceof RelayError) throw e;
      encodingError(e);
    }
    const issues = orderIssues(order);
    if (issues.length > 0) throw badRequest(`invalid order: ${issues.join("; ")}`, "InvalidOrder");

    const orderHash = hashOrder(order);
    if (this.#d.isDuplicate(orderHash))
      throw new RelayError(409, "Duplicate", `order ${orderHash} already posted`);

    const now = this.#d.now();
    const minRemaining = this.#d.minRemainingSeconds ?? DEFAULT_MIN_REMAINING_SECONDS;
    if (order.deadline < now + minRemaining) {
      throw badRequest(`order expired (deadline ${order.deadline}, now ${now})`, "OrderExpired");
    }

    const epoch = await chainRead("makerEpoch", () => this.#d.chain.makerEpoch(order.maker));
    if (order.epoch < epoch)
      throw badRequest(`stale epoch ${order.epoch} (maker is at ${epoch})`, "StaleEpoch");
    if (order.epoch > epoch) {
      throw badRequest(`epoch ${order.epoch} is ahead of the maker's on-chain epoch ${epoch}`, "FutureEpoch");
    }

    const [state, cancelled, balance] = await Promise.all([
      chainRead("orderState", () => this.#d.chain.orderState(orderHash)),
      chainRead("isCancelled", () => this.#d.chain.isCancelled(order.maker, orderHash)),
      chainRead("balanceOf", () => this.#d.chain.balanceOf(order.maker, order.sellToken)),
    ]);
    if (cancelled) throw badRequest("order is cancelled on chain", "OrderCancelled");
    if (state.filledSell >= order.sellAmount || (!order.partiallyFillable && state.filledSell > 0n)) {
      throw badRequest("order is already filled on chain", "OrderFilled");
    }

    await this.#verifyWithKey(order.maker, (pk) => verifyOrderSignature(this.#ctx(pk), order, signature), {
      cached: true,
    });
    // Accepted even if unfunded: the maker may deposit right after posting. The indexer keeps it current.
    const funded = balance >= order.sellAmount - state.filledSell;
    return { orderHash, order, signature, funded };
  }

  /** `POST /relay/cancel`. */
  async validateCancel(body: unknown): Promise<CancelRequest> {
    let req: CancelRequest;
    try {
      const b = asObject(body, "body");
      onlyKeys(b, ["maker", "orderHashes", "signature"], "body");
      if (!Array.isArray(b.orderHashes) || b.orderHashes.length === 0) {
        throw badRequest("orderHashes: expected a non-empty array");
      }
      if (b.orderHashes.length > MAX_CANCEL_HASHES) {
        throw badRequest(`orderHashes: at most ${MAX_CANCEL_HASHES} per request`);
      }
      req = {
        maker: canonicalAddress(String(b.maker ?? ""), "maker"),
        orderHashes: b.orderHashes.map((h, i) => canonicalHash(String(h), `orderHashes[${i}]`)),
        signature: parseSignature(b.signature),
      };
    } catch (e) {
      if (e instanceof RelayError) throw e;
      encodingError(e);
    }
    await this.#verifyWithKey(
      req.maker,
      (pk) => verifyCancelSignature(this.#ctx(pk), req.maker, req.orderHashes, req.signature),
      { cached: false },
    );
    return req;
  }

  /** `POST /relay/epoch`. */
  async validateEpoch(body: unknown): Promise<EpochRequest> {
    let req: EpochRequest;
    try {
      const b = asObject(body, "body");
      onlyKeys(b, ["maker", "newEpoch", "signature"], "body");
      const e = b.newEpoch;
      if (typeof e !== "number" || !Number.isSafeInteger(e) || e < 0 || e > MAX_UINT32) {
        throw badRequest("newEpoch: expected an integer in uint32 range");
      }
      req = {
        maker: canonicalAddress(String(b.maker ?? ""), "maker"),
        newEpoch: e,
        signature: parseSignature(b.signature),
      };
    } catch (e) {
      if (e instanceof RelayError) throw e;
      encodingError(e);
    }
    const current = await chainRead("makerEpoch", () => this.#d.chain.makerEpoch(req.maker));
    if (req.newEpoch <= current) {
      throw badRequest(`newEpoch must exceed the current epoch ${current}`, "EpochNotIncreasing");
    }
    await this.#verifyWithKey(
      req.maker,
      (pk) => verifyEpochSignature(this.#ctx(pk), req.maker, req.newEpoch, req.signature),
      { cached: false },
    );
    return req;
  }

  /** `POST /relay/withdraw`. */
  async validateWithdraw(body: unknown): Promise<WithdrawRequest> {
    let req: WithdrawRequest;
    try {
      const b = asObject(body, "body");
      onlyKeys(b, ["maker", "token", "amount", "to", "nonce", "deadline", "signature"], "body");
      req = {
        maker: canonicalAddress(String(b.maker ?? ""), "maker"),
        token: canonicalAddress(String(b.token ?? ""), "token"),
        amount: parseDecimal(b.amount, MAX_UINT256, "amount"),
        to: canonicalAddress(String(b.to ?? ""), "to"),
        nonce: parseDecimal(b.nonce, MAX_UINT256, "nonce"),
        deadline: parseDecimal(b.deadline, MAX_UINT256, "deadline"),
        signature: parseSignature(b.signature),
      };
    } catch (e) {
      if (e instanceof RelayError) throw e;
      encodingError(e);
    }
    if (req.to === ZERO_ADDRESS) throw badRequest("to: must not be the zero address");
    if (req.amount === 0n) throw badRequest("amount: must be positive");
    const now = BigInt(this.#d.now());
    if (req.deadline < now + BigInt(this.#d.minRemainingSeconds ?? DEFAULT_MIN_REMAINING_SECONDS)) {
      throw badRequest("withdrawal deadline has passed (or is too close)", "WithdrawExpired");
    }
    const nonce = await chainRead("withdrawNonce", () => this.#d.chain.withdrawNonce(req.maker));
    if (req.nonce !== nonce)
      throw badRequest(`nonce ${req.nonce} != on-chain withdrawNonce ${nonce}`, "BadNonce");
    const bal = await chainRead("balanceOf", () => this.#d.chain.balanceOf(req.maker, req.token));
    if (bal < req.amount)
      throw badRequest(`internal balance ${bal} < amount ${req.amount}`, "InsufficientBalance");
    await this.#verifyWithKey(req.maker, (pk) => verifyWithdrawSignature(this.#ctx(pk), req, req.signature), {
      cached: false,
    });
    return req;
  }
}
