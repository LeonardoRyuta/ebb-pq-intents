import type { AttackScenarioId } from "./types";

export interface AttackScenario {
  id: AttackScenarioId;
  /** Card title */
  title: string;
  /** What the attacker tries, in one line */
  attempt: string;
  /** Why the contract refuses (or, for the honest fill, why it succeeds) */
  why: string;
  /** Revert the contract is expected to raise */
  expect?: string;
}

/** The Q-Day drill: nine attacks with the maker's stolen ECDSA key, then one honest fill. */
export const ATTACK_SCENARIOS: AttackScenario[] = [
  {
    id: "withdraw",
    title: "Withdraw the internal balance",
    attempt: "withdraw(maker, qUSD, 12,000, attacker) signed with the stolen ECDSA key",
    why: "Withdrawals need an ML-DSA-87 signature. A 65-byte ECDSA signature is rejected before pqcVerify even runs.",
    expect: "BadSignatureLength()",
  },
  {
    id: "forge",
    title: "Forge a new order",
    attempt: "Sell all of the maker's qETH for 1 qUSD, signed with an attacker ML-DSA key",
    why: "The contract verifies against the key pqcKeyStatus(maker) reports right now, not a key the caller supplies.",
    expect: "BadPqcSignature()",
  },
  {
    id: "replayFilled",
    title: "Replay a filled order",
    attempt: "Resubmit an order and signature that already settled in full",
    why: "orderState tracks filledSell per orderHash. Nothing is left to fill, whatever the signature says.",
    expect: "Overfill()",
  },
  {
    id: "tamperPrice",
    title: "Tamper with the price",
    attempt: "Lower endBuyAmount on a signed order and reuse the maker's signature",
    why: "Every field is inside orderHash. Change one and the signed message no longer matches.",
    expect: "BadPqcSignature()",
  },
  {
    id: "tamperRecipient",
    title: "Redirect the proceeds",
    attempt: "Set recipient to the attacker on a signed order",
    why: "recipient is part of orderHash, so proceeds can only go where the maker signed.",
    expect: "BadPqcSignature()",
  },
  {
    id: "cancel",
    title: "Cancel the maker's orders",
    attempt: "cancel(maker, [3 open orders]) with an ECDSA-authorised tx",
    why: "Cancelling needs an ML-DSA CANCEL signature. msg.sender is irrelevant.",
    expect: "BadPqcSignature()",
  },
  {
    id: "bumpEpoch",
    title: "Bump the maker's epoch",
    attempt: "bumpEpoch(maker, 7) to wipe the book as griefing",
    why: "Epoch changes need an ML-DSA EPOCH signature over the exact new value.",
    expect: "BadPqcSignature()",
  },
  {
    id: "crossDeployment",
    title: "Replay on a second deployment",
    attempt: "Take a valid order signature from deployment #1 and fill it on deployment #2",
    why: "The signed message binds chain id 9800, the settlement address and qorechain-diana.",
    expect: "BadPqcSignature()",
  },
  {
    id: "solverBelowCurve",
    title: "Stolen solver key fills below the curve",
    attempt: "Fill an open order at 2,900 qUSD/qETH while the curve says 3,385",
    why: "The contract computes buyOwed from the signed curve. A repriced order is a different hash the maker never signed.",
    expect: "BadPqcSignature()",
  },
  {
    id: "honestFill",
    title: "Honest fill on the curve",
    attempt: "A solver fills the same order at the decayed price, through its scoped window",
    why: "Signed by the maker's registered ML-DSA-87 key, paid at or above the curve. Settles.",
  },
];

export const ATTACK_COUNT = ATTACK_SCENARIOS.filter((s) => s.id !== "honestFill").length;
