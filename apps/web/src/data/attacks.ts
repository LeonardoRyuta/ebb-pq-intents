import type { AttackScenarioInfo } from "./types";

/**
 * The mock Q-Day drill. It mirrors the ids, titles and expected refusals of the real recorded run
 * (`deployments/attack-latest.json`, written by scripts/attack.ts), so mock and live tell the same story.
 * The mock never claims a real tx: its hashes are random and shown as simulated.
 */
export const MOCK_SCENARIOS: (AttackScenarioInfo & { expect?: string; admission?: boolean })[] = [
  {
    id: "ecdsaWindow",
    title: "Open an EVM window with the stolen ECDSA key",
    attempt: "MsgOpenEVMWindow for the victim, signed classically, then hybrid with an ML-DSA key the attacker made up",
    why: "A PQC-registered account's native txs need a hybrid signature by its registered ML-DSA-87 key. Refused at admission: no tx, no fee. The rest of the drill assumes the victim already had a window open.",
    expect: "code 20 / code 21 (pqc)",
    admission: true,
  },
  {
    id: "withdraw",
    title: "Withdraw the victim's internal balance with an ECDSA signature",
    attempt: "withdraw(victim, qETH, 2.5, attacker, …, 65-byte secp256k1 signature)",
    why: "Withdrawals need a 4627-byte ML-DSA-87 signature. An ECDSA signature is rejected on length before any precompile call.",
    expect: "BadSignatureLength()",
  },
  {
    id: "withdrawGarbage",
    title: "Withdraw with a garbage ML-DSA-sized signature",
    attempt: "withdraw(victim, qETH, 2.5, attacker, …, 4627 bytes of 0xab)",
    why: "The right length gets as far as pqcVerify, which returns false against the victim's registered key.",
    expect: "BadPqcSignature()",
  },
  {
    id: "withdrawAttackerKey",
    title: "Withdraw with the attacker's own registered ML-DSA key",
    attempt: "withdraw(victim, …) with a valid ML-DSA-87 signature by the attacker's registered key",
    why: "The contract verifies against pqcKeyStatus(maker), never a key the caller chooses.",
    expect: "BadPqcSignature()",
  },
  {
    id: "forge",
    title: "Forge an order for the victim with the attacker's ML-DSA key",
    attempt: "fill(order{maker: victim, all qETH for 1 qUSD}, attacker's signature, all)",
    why: "An order is authorised only by the maker's registered ML-DSA-87 key.",
    expect: "BadPqcSignature()",
  },
  {
    id: "replayFilled",
    title: "Replay an order that already filled",
    attempt: "fill(victim order already filled in full, its real signature, sellAmount)",
    why: "orderState.filledSell is already sellAmount. Nothing is left to fill, whatever the signature says.",
    expect: "Overfill()",
  },
  {
    id: "tamperPrice",
    title: "Tamper with the price of a signed order",
    attempt: "fill(victim order with endBuyAmount lowered, the victim's real signature, sellAmount)",
    why: "Every field is inside orderHash. A lower floor is a new hash the victim never signed.",
    expect: "BadPqcSignature()",
  },
  {
    id: "tamperRecipient",
    title: "Redirect the proceeds of a signed order",
    attempt: "fill(victim order with recipient = attacker, the victim's real signature, sellAmount)",
    why: "recipient is part of orderHash, so proceeds can only be credited where the maker signed.",
    expect: "BadPqcSignature()",
  },
  {
    id: "cancel",
    title: "Cancel the victim's open orders",
    attempt: "cancel(victim, [2 open orders], attacker's signature over the CANCEL message)",
    why: "Cancelling needs the victim's ML-DSA CANCEL signature; msg.sender is irrelevant.",
    expect: "BadPqcSignature()",
  },
  {
    id: "bumpEpoch",
    title: "Bump the victim's epoch (wipe the book)",
    attempt: "bumpEpoch(victim, 7, attacker's signature)",
    why: "Epoch changes need the victim's ML-DSA EPOCH signature over the exact new value.",
    expect: "BadPqcSignature()",
  },
  {
    id: "crossDeployment",
    title: "Replay a victim-signed order on a second deployment",
    attempt: "fill on settlement #2 (order signed for settlement #1, its real signature, sellAmount)",
    why: "The signed message binds chain id 9800, the settlement address and qorechain-diana.",
    expect: "BadPqcSignature()",
  },
  {
    id: "solverBelowCurve",
    title: "Stolen solver key fills below the curve",
    attempt: "solver2 fill(victim order repriced to 2,900 qUSD flat, the victim's real signature)",
    why: "The contract computes buyOwed from the signed curve. Paying less needs a different hash the maker never signed.",
    expect: "BadPqcSignature()",
  },
  {
    id: "solverExclusivity",
    title: "Stolen solver key fills inside another solver's exclusivity window",
    attempt: "solver2 fill(victim order with exclusiveFiller = solver1, real signature)",
    why: "Until exclusivityEnd only the named filler may fill, and that check runs before the verify.",
    expect: "NotExclusiveFiller()",
  },
  {
    id: "directTransferFrom",
    title: "Pull settlement-held tokens directly from the ERC-20",
    attempt: "qETH.transferFrom(settlement, attacker, 4.5) from the victim's address",
    why: "The settlement never approves anyone. Tokens leave it only through fill or withdraw, both ML-DSA-gated.",
    expect: "InsufficientAllowance()",
  },
  {
    id: "creditUnregisteredDeposit",
    title: "Credit an internal balance to an unregistered address (deposit)",
    attempt: "deposit(qUSD, 1, fresh address with no PQC key) from the victim's EOA",
    why: "A balance no proven key can withdraw would be stranded, so the contract refuses the credit.",
    expect: "PqcKeyNotProven(<fresh>)",
  },
  {
    id: "creditUnregisteredRecipient",
    title: "Fill an order whose recipient is an unregistered address",
    attempt: "solver1 fill(victim-signed order, recipient = address with no PQC key)",
    why: "A non-maker recipient must hold a proven PQC key, or the proceeds would sit where nobody can withdraw them.",
    expect: "PqcKeyNotProven(<recipient>)",
  },
  {
    id: "honestFill",
    title: "Honest fill on the curve",
    attempt: "A solver fills a signed order at the decayed price, through its scoped window",
    why: "Signed by the maker's registered ML-DSA-87 key and paid at or above the curve, so it settles.",
    honest: true,
  },
];

export const MOCK_ATTACK_COUNT = MOCK_SCENARIOS.filter((s) => !s.honest).length;
