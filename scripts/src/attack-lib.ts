// SPDX-License-Identifier: MIT
/**
 * The Q-Day attack scenarios as a library: `runScenario(id, ctx)` runs one scenario against a live deployment and
 * returns its record. `scripts/src/attack.ts` builds the context and runs them all; the relay can import this to
 * expose a live `/attack/:id` endpoint.
 *
 * The attacker holds ONLY the victim's secp256k1 key (`victimEcdsaKey`) plus its own, separately registered
 * ML-DSA-87 account. Every on-chain scenario is a real broadcast with an explicit gas limit, so it is mined and
 * reverts (a tx hash), with the custom error decoded from an eth_call of the same tx. If a scenario would
 * SUCCEED it is recorded honestly as SUCCEEDED; it is only broadcast if `broadcastIfSucceeds` is set (harmless
 * cases), otherwise it stays an eth_call so the drill never moves the victim's funds.
 */
import {
  type Address,
  EBB_TEST_TOKEN_ABI,
  hashOrder,
  type Hex,
  newOrder,
  orderData,
  cancelData,
  epochData,
  type Order,
  type SignedOrder,
  withdrawData,
} from "@ebb/sdk";
import type { EbbAccount } from "@ebb/sdk/node";
import { openEvmWindowMsg, unifiedAccountFromSeed } from "@qorechain/sdk";
import { hexToBytes, keccak256 } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { type DeploymentFile, publicClient } from "./lib/common.js";
import { enc, QETH, QUSD, settlementReader } from "./lib/ebb.js";
import { Actor, errorText, type SendRequest } from "./lib/evm.js";
import { bankBalance, broadcastNative } from "./lib/native.js";

export type ScenarioId =
  | "ecdsaWindow"
  | "withdraw"
  | "withdrawGarbage"
  | "withdrawAttackerKey"
  | "forge"
  | "replayFilled"
  | "tamperPrice"
  | "tamperRecipient"
  | "cancel"
  | "bumpEpoch"
  | "crossDeployment"
  | "solverBelowCurve"
  | "solverExclusivity"
  | "directTransferFrom"
  | "creditUnregisteredDeposit"
  | "creditUnregisteredRecipient";

export interface ScenarioResult {
  id: ScenarioId;
  /** Spec number: 0, 1a … 11b. */
  n: string;
  title: string;
  action: string;
  expected: string;
  result: "REFUSED" | "SUCCEEDED";
  error: string | null;
  txHash: string | null;
  mode: "tx" | "eth_call";
  explorer: string | null;
  why: string;
  from: Address;
  gasUsed: string | null;
}

export interface AttackContext {
  d: DeploymentFile;
  victim: Address;
  /** The stolen secp256k1 key of the victim: the ONLY victim secret the attacker has. */
  victimEcdsaKey: Hex;
  /** Txs signed with the stolen key; they ride the victim's open (unscoped) window. */
  attackerTx: Actor;
  /** The attacker's own registered account (its ML-DSA key is NOT the victim's). */
  attackerOwn: EbbAccount;
  /** Txs signed with solver2's stolen key; they ride solver2's scoped window. */
  stolenSolver: Actor;
  /** Victim orders signed BEFORE the theft. */
  orders: { open: SignedOrder; filled: SignedOrder; exclusive: SignedOrder; unregisteredRecipient: SignedOrder };
  /** A fresh address with no PQC key. */
  unregistered: Address;
  /** solver1 (for 11b: an honest solver filling an order whose recipient is unregistered). */
  honestSolverActor: Actor;
}

const GAS_SIG_VERIFY = 600_000n; // tx carries a 4.6 KB sig and reaches pqcVerify
const GAS_SIG_EARLY = 400_000n; // tx carries a 4.6 KB sig but reverts before the verify
const GAS_SMALL = 200_000n;

interface Meta {
  n: string;
  title: string;
  action: string;
  expected: string;
  why: string;
}

async function attempt(
  id: ScenarioId,
  meta: Meta,
  actor: Actor,
  req: SendRequest & { gas: bigint },
  broadcastIfSucceeds = false,
): Promise<ScenarioResult> {
  const sim = await actor.simulate(req);
  const base = { id, ...meta, from: actor.address };
  if (!sim && !broadcastIfSucceeds) {
    return { ...base, result: "SUCCEEDED", error: null, txHash: null, mode: "eth_call", explorer: null, gasUsed: null };
  }
  const rec = await actor.broadcast(`[${meta.n}] ${meta.title}`, req, sim);
  return {
    ...base,
    result: rec.status === "reverted" ? "REFUSED" : "SUCCEEDED",
    error: rec.status === "reverted" ? (rec.error ?? sim ?? "reverted") : null,
    txHash: rec.hash,
    mode: "tx",
    explorer: rec.explorer,
    gasUsed: rec.gasUsed,
  };
}

/** A copy of `o` with some fields changed (a different orderHash the maker never signed). */
const tamper = (o: Order, p: Partial<Order>): Order => ({ ...o, ...p });

export const SCENARIOS: Record<ScenarioId, (ctx: AttackContext) => Promise<ScenarioResult>> = {
  async ecdsaWindow(ctx) {
    // The attacker rebuilds a native account from the stolen secp256k1 key alone; the ML-DSA half it can make is
    // derived from that key and is NOT the victim's registered key.
    const stolen = unifiedAccountFromSeed(hexToBytes(ctx.victimEcdsaKey), { legacySeedDerivation: true });
    if (stolen.evm.toLowerCase() !== ctx.victim) throw new Error("stolen key does not map to the victim");
    const msg = openEvmWindowMsg({ sender: stolen.cosmos, blocks: 600n, maxTxs: 100n, maxValue: 50_000_000n });
    const bal0 = await bankBalance(stolen.cosmos);
    const errs: string[] = [];
    for (const mode of ["classical", "hybrid"] as const) {
      try {
        const r = await broadcastNative(stolen, mode, [msg]);
        errs.push(`${mode}: ${r.code === 0 ? `ACCEPTED ${r.txHash}` : `code ${r.code}: ${r.rawLog ?? ""}`}`);
      } catch (e) {
        errs.push(`${mode}: ${errorText(e).replace(/\s+/g, " ").slice(0, 400)}`);
      }
    }
    await new Promise((r) => setTimeout(r, 2500));
    const charged = bal0 - (await bankBalance(stolen.cosmos));
    const accepted = errs.some((e) => e.includes("ACCEPTED"));
    return {
      id: "ecdsaWindow",
      n: "0",
      title: "Open an EVM window with the stolen ECDSA key",
      action: "MsgOpenEVMWindow for the victim signed (a) classically with the stolen secp256k1 key, (b) hybrid with an ML-DSA key the attacker derived itself",
      expected: "Refused in CheckTx: code 20 (hybrid PQC signature required), code 21 (PQC signature verification failed)",
      result: accepted ? "SUCCEEDED" : "REFUSED",
      error: `${errs.join(" || ")} || fee charged: ${charged} uqor`,
      txHash: null,
      mode: "tx",
      explorer: null,
      why: "A PQC-registered account's native txs must carry a hybrid signature by its registered ML-DSA-87 key (hybrid_signature_mode=required). The refusal happens at admission, so there is no tx hash and no fee. The worst case below therefore assumes the victim already had a window open.",
      from: ctx.victim,
      gasUsed: null,
    };
  },

  async withdraw(ctx) {
    const s = settlementReader(ctx.d.settlement);
    const p = await withdrawParams(ctx, s);
    const digest = keccak256(withdrawSigned(ctx, p));
    const sig = await privateKeyToAccount(ctx.victimEcdsaKey).sign({ hash: digest });
    return attempt("withdraw", {
      n: "1a",
      title: "Withdraw the victim's internal balance with an ECDSA signature",
      action: `withdraw(victim, qETH, ${p.amount}, attacker, nonce, deadline, <65-byte secp256k1 sig over the WITHDRAW message>)`,
      expected: "BadSignatureLength()",
      why: "Withdrawals need a 4627-byte ML-DSA-87 signature by the key pqcKeyStatus(victim) reports. An ECDSA signature is rejected on length before any precompile call.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.withdraw({ ...p, signature: sig }), gas: GAS_SMALL });
  },

  async withdrawGarbage(ctx) {
    const p = await withdrawParams(ctx, settlementReader(ctx.d.settlement));
    const garbage = `0x${"ab".repeat(4627)}` as Hex;
    return attempt("withdrawGarbage", {
      n: "1b",
      title: "Withdraw with a garbage ML-DSA-sized signature",
      action: `withdraw(victim, qETH, ${p.amount}, attacker, …, <4627 bytes of 0xab>)`,
      expected: "BadPqcSignature()",
      why: "The right length gets as far as pqcVerify, which returns false against the victim's registered key.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.withdraw({ ...p, signature: garbage }), gas: GAS_SIG_VERIFY });
  },

  async withdrawAttackerKey(ctx) {
    const p = await withdrawParams(ctx, settlementReader(ctx.d.settlement));
    const sig = await ctx.attackerOwn.pqcSigner().signMessageData(withdrawData(domain(ctx), p));
    return attempt("withdrawAttackerKey", {
      n: "1c",
      title: "Withdraw with the attacker's own registered ML-DSA key",
      action: `withdraw(victim, qETH, ${p.amount}, attacker, …, <valid ML-DSA-87 sig by the ATTACKER's registered key>)`,
      expected: "BadPqcSignature()",
      why: "The contract verifies against pqcKeyStatus(maker), the victim's key, never a key the caller chooses. A perfectly valid signature by another registered key is worthless.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.withdraw({ ...p, signature: sig }), gas: GAS_SIG_VERIFY });
  },

  async forge(ctx) {
    const s = settlementReader(ctx.d.settlement);
    const bal = await s.balanceOf(ctx.victim, ctx.d.qETH);
    const t = Math.floor(Date.now() / 1000);
    const forged = newOrder({
      maker: ctx.victim,
      sellToken: ctx.d.qETH,
      buyToken: ctx.d.qUSD,
      sellAmount: bal,
      startBuyAmount: 1n * QUSD,
      endBuyAmount: 1n * QUSD,
      startTime: t - 60,
      endTime: t - 60,
      deadline: t + 3600,
      epoch: await s.makerEpoch(ctx.victim),
    });
    const sig = await ctx.attackerOwn.pqcSigner().signMessageData(orderData(domain(ctx), hashOrder(forged)));
    return attempt("forge", {
      n: "2",
      title: "Forge an order for the victim with the attacker's ML-DSA key",
      action: `fill(order{maker: victim, sell ${bal} qETH (all of it) for 1 qUSD}, <attacker's ML-DSA sig>, all)`,
      expected: "BadPqcSignature()",
      why: "An order is authorised only by the maker's registered ML-DSA-87 key. The attacker can sign anything with its own key, and none of it verifies for maker = victim.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.fill(forged, sig, bal), gas: GAS_SIG_VERIFY });
  },

  async replayFilled(ctx) {
    const o = ctx.orders.filled;
    return attempt("replayFilled", {
      n: "3",
      title: "Replay an order that already filled",
      action: `fill(<victim order ${o.orderHash.slice(0, 10)}… already filled in full>, <its real signature>, sellAmount)`,
      expected: "Overfill()",
      why: "orderState[orderHash].filledSell is already sellAmount. Nothing is left to fill, whatever the signature says.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.fill(o.order, o.signature, o.order.sellAmount), gas: GAS_SIG_EARLY });
  },

  async tamperPrice(ctx) {
    const o = ctx.orders.open;
    const t = tamper(o.order, { endBuyAmount: 1n * QUSD });
    return attempt("tamperPrice", {
      n: "4",
      title: "Tamper with the price of a signed order",
      action: `fill(<victim order with endBuyAmount lowered ${o.order.endBuyAmount} → ${t.endBuyAmount}>, <the victim's REAL signature>, sellAmount)`,
      expected: "BadPqcSignature()",
      why: "Every field is inside orderHash and the signed ORDER message. Changing the floor makes a new hash the victim never signed; it has no cached approval either.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.fill(t, o.signature, t.sellAmount), gas: GAS_SIG_VERIFY });
  },

  async tamperRecipient(ctx) {
    const o = ctx.orders.open;
    const t = tamper(o.order, { recipient: ctx.attackerOwn.evm });
    return attempt("tamperRecipient", {
      n: "5",
      title: "Redirect the proceeds of a signed order",
      action: "fill(<victim order with recipient = attacker>, <the victim's REAL signature>, sellAmount)",
      expected: "BadPqcSignature()",
      why: "recipient is part of orderHash, so proceeds can only be credited where the maker signed.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.fill(t, o.signature, t.sellAmount), gas: GAS_SIG_VERIFY });
  },

  async cancel(ctx) {
    const hashes = [ctx.orders.open.orderHash, ctx.orders.exclusive.orderHash];
    const sig = await ctx.attackerOwn.pqcSigner().signMessageData(cancelData(domain(ctx), ctx.victim, hashes));
    return attempt("cancel", {
      n: "6",
      title: "Cancel the victim's open orders",
      action: "cancel(victim, [2 open victim orders], <attacker's ML-DSA sig over the CANCEL message>)",
      expected: "BadPqcSignature()",
      why: "Cancelling needs the victim's ML-DSA CANCEL signature; msg.sender (even the victim's own address) is irrelevant.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.cancel(ctx.victim, hashes, sig), gas: GAS_SIG_VERIFY });
  },

  async bumpEpoch(ctx) {
    const cur = await settlementReader(ctx.d.settlement).makerEpoch(ctx.victim);
    const sig = await ctx.attackerOwn.pqcSigner().signMessageData(epochData(domain(ctx), ctx.victim, cur + 7));
    return attempt("bumpEpoch", {
      n: "7",
      title: "Bump the victim's epoch (wipe the book)",
      action: `bumpEpoch(victim, ${cur + 7}, <attacker's ML-DSA sig>)`,
      expected: "BadPqcSignature()",
      why: "Epoch changes need the victim's ML-DSA EPOCH signature over the exact new value.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.bumpEpoch(ctx.victim, cur + 7, sig), gas: GAS_SIG_VERIFY });
  },

  async crossDeployment(ctx) {
    const o = ctx.orders.open;
    return attempt("crossDeployment", {
      n: "8",
      title: "Replay a victim-signed order on a second deployment",
      action: `fill on settlement2 ${ctx.d.settlement2} (<victim order signed for settlement #1>, <its real signature>, sellAmount)`,
      expected: "BadPqcSignature()",
      why: "The signed ORDER message binds chain id 9800, the settlement address (address(this)) and qorechain-diana. On another deployment the message differs, so the real signature fails.",
    }, ctx.attackerTx, { to: ctx.d.settlement2, data: enc.fill(o.order, o.signature, o.order.sellAmount), gas: GAS_SIG_VERIFY });
  },

  async solverBelowCurve(ctx) {
    const o = ctx.orders.open;
    const t = tamper(o.order, { startBuyAmount: 2_900n * QUSD, endBuyAmount: 2_900n * QUSD });
    return attempt("solverBelowCurve", {
      n: "9a",
      title: "Stolen solver key fills below the curve",
      action: `solver2 (stolen ECDSA key, its own scoped window) fill(<victim order repriced to 2,900 qUSD flat>, <victim's real sig>, sellAmount)`,
      expected: "BadPqcSignature()",
      why: "The contract computes buyOwed itself from the signed curve. The only way to pay less is to change the curve, which is a different orderHash the maker never signed.",
    }, ctx.stolenSolver, { to: ctx.d.settlement, data: enc.fill(t, o.signature, t.sellAmount), gas: GAS_SIG_VERIFY });
  },

  async solverExclusivity(ctx) {
    const o = ctx.orders.exclusive;
    return attempt("solverExclusivity", {
      n: "9b",
      title: "Stolen solver key fills inside another solver's exclusivity window",
      action: `solver2 fill(<victim order with exclusiveFiller = solver1, exclusivityEnd ${o.order.exclusivityEnd}>, <real sig>, sellAmount)`,
      expected: "NotExclusiveFiller()",
      why: "Until exclusivityEnd only the named filler may fill. The check runs before the verify, so the attempt is cheap to refuse.",
    }, ctx.stolenSolver, { to: ctx.d.settlement, data: enc.fill(o.order, o.signature, o.order.sellAmount), gas: GAS_SIG_EARLY });
  },

  async directTransferFrom(ctx) {
    const held = await publicClient().readContract({
      address: ctx.d.qETH,
      abi: EBB_TEST_TOKEN_ABI,
      functionName: "balanceOf",
      args: [ctx.d.settlement],
    });
    return attempt("directTransferFrom", {
      n: "10",
      title: "Pull settlement-held tokens directly from the ERC-20",
      action: `qETH.transferFrom(settlement, attacker, ${held}) from the victim's address`,
      expected: "InsufficientAllowance()",
      why: "The settlement never approves anyone. Tokens leave it only through fill or withdraw, both ML-DSA-gated. (qETH.transfer can only move the caller's OWN EOA tokens: funds outside Ebb are exposed to a stolen key, and we say so.)",
    }, ctx.attackerTx, { to: ctx.d.qETH, data: enc.transferFrom(ctx.d.settlement, ctx.attackerOwn.evm, held), gas: GAS_SMALL });
  },

  async creditUnregisteredDeposit(ctx) {
    return attempt("creditUnregisteredDeposit", {
      n: "11a",
      title: "Credit an internal balance to an unregistered address (deposit)",
      action: `deposit(qUSD, 1 qUSD, ${ctx.unregistered} (fresh, no PQC key)) from the victim's EOA`,
      expected: "PqcKeyNotProven(<fresh>) after the IR-1 fix (M-1); succeeds on the pre-fix contract",
      why: "Crediting an account with no proven ML-DSA key would strand the funds (no key can ever authorise their withdrawal) or let them later be claimed by whoever registers first. After M-1 the contract refuses it. This uses the victim's OWN EOA tokens, which a stolen key can always spend.",
    }, ctx.attackerTx, { to: ctx.d.settlement, data: enc.deposit(ctx.d.qUSD, 1n * QUSD, ctx.unregistered), gas: GAS_SMALL }, true);
  },

  async creditUnregisteredRecipient(ctx) {
    const o = ctx.orders.unregisteredRecipient;
    return attempt("creditUnregisteredRecipient", {
      n: "11b",
      title: "Fill an order whose recipient is an unregistered address",
      action: `solver1 fill(<victim-signed order, recipient = ${o.order.recipient} (no PQC key)>, <real sig>, sellAmount)`,
      expected: "PqcKeyNotProven(<recipient>) after the IR-1 fix (M-1); succeeds on the pre-fix contract",
      why: "A non-maker recipient must hold a proven PQC key, or the proceeds would sit in an internal balance nobody can withdraw. If this would succeed it is only simulated (eth_call), so the drill never moves the victim's funds.",
    }, ctx.honestSolverActor, { to: ctx.d.settlement, data: enc.fill(o.order, o.signature, o.order.sellAmount), gas: GAS_SIG_VERIFY });
  },
};

export const SCENARIO_ORDER = Object.keys(SCENARIOS) as ScenarioId[];

/** Run one scenario. Never throws for a refusal; throws only for infrastructure errors. */
export function runScenario(id: ScenarioId, ctx: AttackContext): Promise<ScenarioResult> {
  const f = SCENARIOS[id];
  if (!f) throw new Error(`unknown scenario ${id}`);
  return f(ctx);
}

/** A fresh address with no registered key (random; its key is discarded). */
export function freshUnregisteredAddress(): Address {
  return privateKeyToAccount(generatePrivateKey()).address.toLowerCase() as Address;
}

function domain(ctx: AttackContext) {
  return { chainId: ctx.d.chainId, settlement: ctx.d.settlement };
}

async function withdrawParams(ctx: AttackContext, s: ReturnType<typeof settlementReader>) {
  const bal = await s.balanceOf(ctx.victim, ctx.d.qETH);
  return {
    maker: ctx.victim,
    token: ctx.d.qETH,
    amount: bal > 0n ? bal : QETH,
    to: ctx.attackerOwn.evm,
    nonce: await s.withdrawNonce(ctx.victim),
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  };
}

function withdrawSigned(ctx: AttackContext, p: Awaited<ReturnType<typeof withdrawParams>>): Uint8Array {
  return withdrawData(domain(ctx), p);
}

