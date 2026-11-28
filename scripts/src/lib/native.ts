// SPDX-License-Identifier: MIT
/** Native-lane (Cosmos) helpers: bank balances, hybrid-signed bank sends and window close. */
import { StargateClient } from "@cosmjs/stargate";
import { accountSequence, type EbbAccount, uaFetch } from "@ebb/sdk/node";
import {
  closeEvmWindowMsg,
  EthNativeSigner,
  MSG_SEND_TYPE_URL,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { NATIVE_FEE_SMALL, NETWORK } from "./common.js";

export interface NativeResult {
  code: number;
  txHash: string;
  height?: number;
  gasUsed?: bigint;
  rawLog?: string;
}

/** uqor balance over REST (0 if the account does not exist yet). */
export async function bankBalance(qorAddress: string): Promise<bigint> {
  const r = await uaFetch(
    `${NETWORK.rest}/cosmos/bank/v1beta1/balances/${qorAddress}/by_denom?denom=uqor`,
  );
  if (!r.ok) return 0n;
  const b = (await r.json()) as { balance?: { amount?: string } };
  return BigInt(b.balance?.amount ?? "0");
}

/** Sign (hybrid or classical) and broadcast native messages; waits for inclusion (cosmjs broadcastTx). */
export async function broadcastNative(
  acc: UnifiedAccount,
  mode: "hybrid" | "classical",
  messages: { typeUrl: string; value: unknown }[],
  fee: { amount: { denom: string; amount: string }[]; gas: string } = NATIVE_FEE_SMALL,
): Promise<NativeResult> {
  const { accountNumber, sequence } = await accountSequence(NETWORK.rest, acc.cosmos, uaFetch);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: NETWORK.rest, fetch: uaFetch });
  const t = await StargateClient.connect(NETWORK.cometRpc);
  try {
    const r = await signer.signAndBroadcast(t, {
      chainId: NETWORK.cosmosChainId,
      accountNumber,
      sequence,
      fee,
      messages: messages as never,
    });
    const out: NativeResult = { code: r.code, txHash: r.transactionHash };
    if (r.height !== undefined) out.height = r.height;
    if (r.gasUsed !== undefined) out.gasUsed = r.gasUsed;
    if (r.rawLog !== undefined) out.rawLog = r.rawLog;
    return out;
  } finally {
    t.disconnect();
  }
}

/** One hybrid-signed tx carrying a MsgSend per recipient. */
export async function bankMultiSend(
  from: EbbAccount,
  sends: { to: string; uqor: bigint }[],
): Promise<NativeResult> {
  const msgs = sends.map((s) => ({
    typeUrl: MSG_SEND_TYPE_URL,
    value: { fromAddress: from.cosmos, toAddress: s.to, amount: [{ denom: "uqor", amount: s.uqor.toString() }] },
  }));
  const gas = 300_000 + 40_000 * sends.length;
  const r = await broadcastNative(from.unified, "hybrid", msgs, {
    amount: [{ denom: "uqor", amount: String(Math.ceil(gas * 0.1)) }],
    gas: String(gas),
  });
  if (r.code !== 0) throw new Error(`bank send failed with code ${r.code}: ${r.rawLog ?? ""}`);
  return r;
}

/** Close the account's EVM window (hybrid-signed). */
export async function closeWindow(acc: EbbAccount): Promise<NativeResult> {
  const r = await broadcastNative(acc.unified, "hybrid", [closeEvmWindowMsg(acc.cosmos)]);
  if (r.code !== 0) throw new Error(`MsgCloseEVMWindow failed with code ${r.code}: ${r.rawLog ?? ""}`);
  return r;
}
