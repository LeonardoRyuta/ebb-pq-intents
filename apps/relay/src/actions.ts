// SPDX-License-Identifier: MIT
/**
 * Submits verified maker actions (cancel, epoch bump, withdraw) on chain from the relay's own account, through
 * its EVM window scoped to `[settlement]` only. Anyone may relay these: the contract re-verifies the ML-DSA
 * signature, so the relay cannot alter them; the window scope means a leaked relay key can only send txs to the
 * settlement contract, within the window's tx/value budget.
 */
import { type Address, EBB_SETTLEMENT_ABI } from "@ebb/sdk";
import type { SendResult, WindowedSender } from "@ebb/sdk/node";
import { encodeFunctionData, type Hash, type Hex } from "viem";
import { RelayError } from "./errors.js";
import type { CancelRequest, EpochRequest, WithdrawRequest } from "./validate.js";

export interface ActionSubmitter {
  cancel(req: CancelRequest): Promise<Hash>;
  epoch(req: EpochRequest): Promise<Hash>;
  withdraw(req: WithdrawRequest): Promise<Hash>;
}

export class SettlementActions implements ActionSubmitter {
  readonly #sender: WindowedSender;
  readonly #settlement: Address;

  constructor(sender: WindowedSender, settlement: Address) {
    this.#sender = sender;
    this.#settlement = settlement;
  }

  cancel(req: CancelRequest): Promise<Hash> {
    const data = encodeFunctionData({
      abi: EBB_SETTLEMENT_ABI,
      functionName: "cancel",
      args: [req.maker, req.orderHashes, req.signature],
    });
    return this.#submit("cancel", data);
  }

  epoch(req: EpochRequest): Promise<Hash> {
    const data = encodeFunctionData({
      abi: EBB_SETTLEMENT_ABI,
      functionName: "bumpEpoch",
      args: [req.maker, req.newEpoch, req.signature],
    });
    return this.#submit("bumpEpoch", data);
  }

  withdraw(req: WithdrawRequest): Promise<Hash> {
    const data = encodeFunctionData({
      abi: EBB_SETTLEMENT_ABI,
      functionName: "withdraw",
      args: [req.maker, req.token, req.amount, req.to, req.nonce, req.deadline, req.signature],
    });
    return this.#submit("withdraw", data);
  }

  async #submit(label: string, data: Hex): Promise<Hash> {
    const res = await this.#sender.send({ label, to: this.#settlement, data });
    return unwrap(label, res);
  }
}

/** Map a failed send to an HTTP error (never echoes raw RPC text, which can be long). */
export function unwrap(label: string, res: SendResult): Hash {
  if (res.ok) return res.hash;
  if (res.kind === "revert") {
    throw new RelayError(
      400,
      "WouldRevert",
      `${label} would revert on chain${res.reason ? `: ${res.reason}` : ""}`,
    );
  }
  throw new RelayError(503, "SubmitFailed", `${label} could not be submitted (${res.kind})`);
}
