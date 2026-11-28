// SPDX-License-Identifier: MIT
/** Typed HTTP errors. Every error body is `{ error: string, code: string }`. */

export type RelayErrorCode =
  | "BadRequest"
  | "InvalidOrder"
  | "BadSignature"
  | "BadSignatureLength"
  | "OrderExpired"
  | "StaleEpoch"
  | "FutureEpoch"
  | "OrderCancelled"
  | "OrderFilled"
  | "Duplicate"
  | "NotFound"
  | "PqcKeyNotProven"
  | "PqcUnavailable"
  | "ChainUnavailable"
  | "NotConfigured"
  | "WouldRevert"
  | "SubmitFailed"
  | "Unauthorized"
  | "Forbidden"
  | "RateLimited"
  | "BadNonce"
  | "WithdrawExpired"
  | "InsufficientBalance"
  | "EpochNotIncreasing";

export class RelayError extends Error {
  override readonly name = "RelayError";
  constructor(
    readonly status: number,
    readonly code: RelayErrorCode,
    message: string,
  ) {
    super(message);
  }

  toBody(): { error: string; code: RelayErrorCode } {
    return { error: this.message, code: this.code };
  }
}

export const badRequest = (msg: string, code: RelayErrorCode = "BadRequest"): RelayError =>
  new RelayError(400, code, msg);
