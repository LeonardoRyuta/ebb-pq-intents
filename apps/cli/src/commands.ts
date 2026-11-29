// SPDX-License-Identifier: MIT
/** `ebb` command definitions. Nothing here prints a secret: accounts expose only addresses. */
import { readFileSync, writeFileSync } from "node:fs";
import {
  type Address,
  approveToken,
  budgetFor,
  canonicalAddress,
  canonicalHash,
  EBB_SETTLEMENT_ABI,
  EBB_TEST_TOKEN_ABI,
  type EvmWindowStatus,
  type Hex,
  hashOrder,
  mintTestToken,
  orderFromJSON,
  PqcUnavailableError,
  readAllowance,
  readKeyStatus,
  readTokenBalance,
  signCancel,
  signEpoch,
  signedOrderToJSON,
  signOrder,
  signWithdraw,
  withdrawPayloadToJSON,
} from "@ebb/sdk";
import { ensureRegistered, generateAccount, pqcAccountStatus, WindowManager } from "@ebb/sdk/node";
import type { Command } from "commander";
import { formatUnits } from "viem";
import {
  CliContext,
  DEFAULT_GAS_CAP,
  DEFAULT_MAX_FEE_GWEI,
  type GlobalOptions,
  postJson,
  relayUrl,
  type SendPlan,
  sendThroughWindow,
} from "./context.js";
import { DEMO_KEY_WARNING, demoKeyFileBody, writeDemoKeyFile } from "./demokey.js";
import { buildOrder } from "./orderspec.js";
import { parseAmount, parseDuration, parseTokenAmount, splitList, toJson } from "./util.js";

const out = (line = ""): void => {
  process.stdout.write(`${line}\n`);
};
const info = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

type Opts = Record<string, unknown>;
const ctxOf = (cmd: Command) => new CliContext(cmd.optsWithGlobals() as GlobalOptions);
const json = (cmd: Command) => (cmd.optsWithGlobals() as GlobalOptions).json === true;

interface SendFlags {
  autoWindow?: boolean;
  maxFeeGwei?: string;
}
const sendOpts = (o: SendFlags) => ({
  autoWindow: o.autoWindow === true,
  maxFeeGwei: o.maxFeeGwei ? BigInt(o.maxFeeGwei) : DEFAULT_MAX_FEE_GWEI,
  log: info,
});

function withSendFlags(c: Command): Command {
  return c
    .option("--auto-window", "open (replace) an EVM window sized for this command if needed")
    .option(
      "--max-fee-gwei <n>",
      "maxFeePerGas in gwei (the window charges gas × this)",
      String(DEFAULT_MAX_FEE_GWEI),
    );
}

export function registerCommands(program: Command): void {
  // ── accounts ────────────────────────────────────────────────────────────
  const account = program.command("account").description("manage local accounts in ~/.config/ebb");
  account
    .command("new <name>")
    .description("create a new testnet account (mnemonic + QRC1 recovery code, file mode 600)")
    .action(async (name: string, _o: Opts, cmd: Command) => {
      const g = await generateAccount(name);
      if (json(cmd)) return out(toJson(g));
      out(`created ${g.name}`);
      out(`  evm:    ${g.evm}`);
      out(`  native: ${g.cosmos}`);
      out(`  file:   ${g.path} (secrets stay in this file; back it up offline)`);
      out(`next: fund ${g.cosmos} from the faucet, then run: ebb register ${g.name}`);
    });

  account
    .command("show <name>")
    .description("addresses, QOR balance and PQC key status")
    .action(async (name: string, _o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const [rest, chain, bal] = await Promise.all([
        pqcAccountStatus(acc, ctx.network).catch((e: Error) => ({ error: e.message })),
        readKeyStatus(ctx.publicClient, acc.evm).catch((e: Error) =>
          e instanceof PqcUnavailableError ? { error: "precompile unavailable" } : { error: e.message },
        ),
        ctx.publicClient.getBalance({ address: acc.evm }).catch(() => undefined),
      ]);
      const res = {
        name: acc.name,
        evm: acc.evm,
        cosmos: acc.cosmos,
        qor: bal === undefined ? null : formatUnits(bal, 18),
        pqc: {
          rest,
          onChain:
            "error" in chain
              ? chain
              : {
                  registered: chain.registered,
                  algorithmId: chain.algorithmId,
                  possessionProven: chain.possessionProven,
                  usable: chain.usable,
                  keyHash: chain.keyHash,
                },
        },
      };
      if (json(cmd)) return out(toJson(res));
      out(`${acc.name}`);
      out(`  evm:    ${acc.evm}`);
      out(`  native: ${acc.cosmos}`);
      out(`  QOR:    ${res.qor ?? "?"}`);
      if ("error" in rest) out(`  PQC (REST):     error: ${rest.error}`);
      else
        out(
          `  PQC (REST):     ${rest.registered ? (rest.matchesLocalKey === false ? "registered, but NOT this key" : "registered") : "not registered"}`,
        );
      if ("error" in chain) out(`  PQC (on chain): ${chain.error}`);
      else
        out(
          `  PQC (on chain): ${chain.usable ? `usable (keyHash ${chain.keyHash})` : "not usable for Ebb (needs registered + ML-DSA-87 + proven)"}`,
        );
    });

  account
    .command("export-demo-key <name>")
    .description("write the ML-DSA key file for the web app's demo signer (THROWAWAY TESTNET ACCOUNTS ONLY)")
    .requiredOption("--out <file>", "where to write the key file (mode 600)")
    .option("--force", "overwrite an existing file")
    .action(async (name: string, o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const [rpcChainId, status] = await Promise.all([
        ctx.publicClient.getChainId(),
        readKeyStatus(ctx.publicClient, acc.evm),
      ]);
      const body = demoKeyFileBody({
        address: acc.evm,
        publicKey: acc.pqcPublicKey,
        secretKey: acc.unified.pqc.secretKey,
        network: ctx.network,
        rpcChainId,
        status,
      });
      writeDemoKeyFile(o.out as string, body, o.force === true);
      info("");
      info(`!!! ${DEMO_KEY_WARNING}`);
      info("");
      if (json(cmd)) return out(toJson({ address: acc.evm, file: o.out, keyHash: status.keyHash }));
      out(
        `wrote demo key for ${acc.evm} to ${o.out as string} (keyHash ${status.keyHash}, matches the chain)`,
      );
    });

  program
    .command("register <name>")
    .description("register the account's ML-DSA-87 key on chain if it has none (never re-registers)")
    .action(async (name: string, _o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const r = await ensureRegistered(acc, ctx.network);
      if (json(cmd))
        return out(
          toJson({ alreadyRegistered: r.alreadyRegistered, keyVerified: r.keyVerified, txHash: r.txHash }),
        );
      out(
        r.alreadyRegistered
          ? `already registered${r.keyVerified ? " (key matches)" : ""}`
          : `registered: ${r.txHash}`,
      );
    });

  // ── window ──────────────────────────────────────────────────────────────
  const window = program.command("window").description("EVM authorisation window (needed for every EVM tx)");
  window
    .command("open <name>")
    .description("open (REPLACE) a scoped window; consumes one EVM nonce")
    .option("--targets <list>", "comma list: settlement, token symbols or 0x addresses", "settlement")
    .option("--unscoped", "no target list (only needed to deploy contracts)")
    .option("--blocks <n>", "lifetime in blocks (~1.45 s each, max 17280)", "600")
    .option("--txs <n>", "max txs (max 1000)", "10")
    .option("--max-qor <qor>", "budget in QOR (default: txs × 2M gas × max fee)")
    .option("--max-fee-gwei <n>", "fee cap used to size the default budget", String(DEFAULT_MAX_FEE_GWEI))
    .action(async (name: string, o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const txs = Number(o.txs);
      const targets = o.unscoped ? [] : resolveTargets(ctx, splitList(o.targets as string));
      const maxValueUqor = o.maxQor
        ? parseAmount(o.maxQor as string, 6)
        : budgetFor(DEFAULT_GAS_CAP, BigInt(o.maxFeeGwei as string) * 1_000_000_000n) * BigInt(txs);
      const wm = WindowManager.forAccount(acc.unified, {
        publicClient: ctx.publicClient,
        network: ctx.network,
        defaults: { blocks: Number(o.blocks), maxTxs: txs, maxValueUqor, allowedTargets: targets },
        log: (e) => info(`  [${e}]`),
      });
      const r = await wm.open();
      const res = { txHash: r.txHash, nonce: r.nonce, window: windowJson(r.window) };
      if (json(cmd)) return out(toJson(res));
      out(`opened: ${r.txHash}`);
      printWindow(r.window);
      out(`next EVM nonce: ${r.nonce}`);
    });

  window
    .command("status <name>")
    .description("show the current window")
    .action(async (name: string, _o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const wm = WindowManager.forAccount(acc.unified, {
        publicClient: ctx.publicClient,
        network: ctx.network,
        defaults: { blocks: 1, maxTxs: 1, maxValueUqor: 1n },
      });
      const w = await wm.status();
      if (json(cmd)) return out(toJson(windowJson(w)));
      printWindow(w);
    });

  // ── tokens ──────────────────────────────────────────────────────────────
  withSendFlags(
    program
      .command("mint <name> <token> <amount>")
      .description("mint demo tokens (EbbTestToken) to the account")
      .option("--to <addr>", "recipient (default: the account)"),
  ).action(async (name: string, tokenArg: string, amountArg: string, o: Opts, cmd: Command) => {
    const ctx = ctxOf(cmd);
    const acc = await ctx.loadAccount(name);
    const token = ctx.token(tokenArg);
    const amount = parseAmount(amountArg, await ctx.decimals(token));
    const to = o.to ? canonicalAddress(o.to as string) : acc.evm;
    const wallet = ctx.wallet(acc);
    const plan: SendPlan = {
      label: `mint ${amountArg} ${token.symbol}`,
      to: token.address,
      estimate: () =>
        ctx.publicClient.estimateContractGas({
          address: token.address,
          abi: EBB_TEST_TOKEN_ABI,
          functionName: "mint",
          args: [to, amount],
          account: acc.evm,
        }),
      send: (f) => mintTestToken(wallet, token.address, to, amount, f),
    };
    const [hash] = await sendThroughWindow(ctx, acc, [plan], sendOpts(o));
    out(json(cmd) ? toJson({ txHash: hash }) : `minted: ${hash}`);
  });

  withSendFlags(
    program
      .command("deposit <name> <token> <amount>")
      .description("approve (if needed) and deposit tokens into the settlement contract")
      .option("--for <addr>", "credit this owner instead of the account"),
  ).action(async (name: string, tokenArg: string, amountArg: string, o: Opts, cmd: Command) => {
    const ctx = ctxOf(cmd);
    const acc = await ctx.loadAccount(name);
    const token = ctx.token(tokenArg);
    const amount = parseAmount(amountArg, await ctx.decimals(token));
    const owner = o.for ? canonicalAddress(o.for as string) : acc.evm;
    const settlement = ctx.settlementClient(acc);
    const wallet = ctx.wallet(acc);
    const plans: SendPlan[] = [];
    if ((await readAllowance(ctx.publicClient, token.address, acc.evm, settlement.address)) < amount) {
      plans.push({
        label: `approve ${token.symbol}`,
        to: token.address,
        estimate: () =>
          ctx.publicClient.estimateContractGas({
            address: token.address,
            abi: EBB_TEST_TOKEN_ABI,
            functionName: "approve",
            args: [settlement.address, amount],
            account: acc.evm,
          }),
        send: (f) => approveToken(wallet, token.address, settlement.address, amount, f),
      });
    }
    plans.push({
      label: `deposit ${amountArg} ${token.symbol}`,
      to: settlement.address,
      // Estimating before the approve lands would revert; use a fixed generous limit.
      estimate: async () =>
        plans.length > 1
          ? 250_000n
          : settlement.publicClient.estimateContractGas({
              address: settlement.address,
              abi: EBB_SETTLEMENT_ABI,
              functionName: "deposit",
              args: [token.address, amount, owner],
              account: acc.evm,
            }),
      send: (f) => settlement.deposit(token.address, amount, owner, f),
    });
    const hashes = await sendThroughWindow(ctx, acc, plans, sendOpts(o));
    out(json(cmd) ? toJson({ txHashes: hashes }) : `deposited: ${hashes[hashes.length - 1]}`);
  });

  // ── orders ──────────────────────────────────────────────────────────────
  program
    .command("order <name>")
    .description("sign a Dutch-auction order (ML-DSA-87) and post it to a relay or write it to a file")
    .requiredOption("--sell <token:amount>", "what to sell, e.g. qETH:1")
    .requiredOption("--buy <token>", "what to buy, e.g. qUSD")
    .requiredOption("--start <price>", "start price: buy tokens per 1 sell token")
    .requiredOption("--end <price>", "reserve price: buy tokens per 1 sell token")
    .requiredOption("--duration <dur>", "auction length, e.g. 120s, 5m")
    .option("--delay <dur>", "start the auction later", "0")
    .option("--grace <dur>", "keep the reserve price fillable this long after the end", "5m")
    .option("--partial", "allow partial fills")
    .option("--exclusive <addr>", "exclusive filler during the first --excl-secs")
    .option("--excl-secs <n>", "exclusivity length in seconds (default 30)")
    .option("--recipient <addr>", "credit the proceeds to this address (internal balance)")
    .option("--epoch <n>", "maker epoch (default: read from chain)")
    .option("--relay [url]", "POST to the relay (default http://localhost:8787)")
    .option("--out <file>", "write {order, signature, orderHash} JSON to a file")
    .action(async (name: string, o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const domain = ctx.domain();
      const sellSpec = parseTokenAmount(o.sell as string);
      const sellTok = ctx.token(sellSpec.token);
      const buyTok = ctx.token(o.buy as string);
      const epoch =
        o.epoch !== undefined ? Number(o.epoch) : await ctx.settlementClient().makerEpoch(acc.evm);
      const order = buildOrder({
        maker: acc.evm,
        sell: { address: sellTok.address, decimals: await ctx.decimals(sellTok) },
        buy: { address: buyTok.address, decimals: await ctx.decimals(buyTok) },
        sellAmount: sellSpec.amount,
        startPrice: o.start as string,
        endPrice: o.end as string,
        duration: o.duration as string,
        delay: o.delay as string,
        grace: o.grace as string,
        partial: o.partial === true,
        ...(o.exclusive ? { exclusive: canonicalAddress(o.exclusive as string) } : {}),
        ...(o.exclSecs !== undefined ? { exclusiveSecs: Number(o.exclSecs) } : {}),
        ...(o.recipient ? { recipient: canonicalAddress(o.recipient as string) } : {}),
        epoch,
        now: Math.floor(Date.now() / 1000),
      });
      const signed = await signOrder(acc.pqcSigner(ctx.network.cosmosChainId), domain, order);
      const body = signedOrderToJSON(signed);
      const relay = relayUrl(o.relay as string | boolean | undefined);
      if (o.out) writeFileSync(o.out as string, `${toJson({ ...body, orderHash: signed.orderHash })}\n`);
      if (relay) {
        const r = (await postJson(`${relay}/orders`, body)) as { orderHash?: string };
        if (r.orderHash && r.orderHash.toLowerCase() !== signed.orderHash) {
          throw new Error(`relay computed a different orderHash (${r.orderHash}): SPEC mismatch`);
        }
      }
      if (json(cmd))
        return out(
          toJson({
            orderHash: signed.orderHash,
            order: body.order,
            posted: relay ?? null,
            file: o.out ?? null,
          }),
        );
      out(`order ${signed.orderHash}`);
      out(
        `  sell ${sellSpec.amount} ${sellTok.symbol} for ${o.start} → ${o.end} ${buyTok.symbol}/unit over ${o.duration}`,
      );
      out(`  window ${order.startTime} → ${order.endTime}, deadline ${order.deadline}, epoch ${order.epoch}`);
      if (relay) out(`  posted to ${relay}`);
      if (o.out) out(`  written to ${o.out}`);
      if (!relay && !o.out) out(toJson(body));
    });

  // ── ML-DSA-authorised actions ───────────────────────────────────────────
  withSendFlags(
    program
      .command("cancel <name> <hashes...>")
      .description("cancel orders (ML-DSA signed); submit directly or via --relay")
      .option("--relay [url]", "let the relay submit it (default http://localhost:8787)"),
  ).action(async (name: string, hashes: string[], o: Opts, cmd: Command) => {
    const ctx = ctxOf(cmd);
    const acc = await ctx.loadAccount(name);
    const p = await signCancel(
      acc.pqcSigner(ctx.network.cosmosChainId),
      ctx.domain(),
      acc.evm,
      hashes.map((h) => canonicalHash(h)),
    );
    await submit(cmd, o, "cancel", p, async () => {
      const s = ctx.settlementClient(acc);
      return sendThroughWindow(
        ctx,
        acc,
        [
          {
            label: `cancel ${p.orderHashes.length} order(s)`,
            to: s.address,
            estimate: () => s.estimate("cancel", [p.maker, p.orderHashes, p.signature], acc.evm),
            send: (f) => s.cancel(p.maker, p.orderHashes, p.signature, f),
          },
        ],
        sendOpts(o),
      );
    });
  });

  withSendFlags(
    program
      .command("epoch <name>")
      .description("bump the maker epoch (invalidates every open order); ML-DSA signed")
      .option("--to <n>", "new epoch (default: current + 1)")
      .option("--relay [url]", "let the relay submit it (default http://localhost:8787)"),
  ).action(async (name: string, o: Opts, cmd: Command) => {
    const ctx = ctxOf(cmd);
    const acc = await ctx.loadAccount(name);
    const s = ctx.settlementClient(acc);
    const newEpoch = o.to !== undefined ? Number(o.to) : (await s.makerEpoch(acc.evm)) + 1;
    const p = await signEpoch(acc.pqcSigner(ctx.network.cosmosChainId), ctx.domain(), acc.evm, newEpoch);
    await submit(cmd, o, "epoch", p, () =>
      sendThroughWindow(
        ctx,
        acc,
        [
          {
            label: `bump epoch to ${newEpoch}`,
            to: s.address,
            estimate: () => s.estimate("bumpEpoch", [p.maker, p.newEpoch, p.signature], acc.evm),
            send: (f) => s.bumpEpoch(p.maker, p.newEpoch, p.signature, f),
          },
        ],
        sendOpts(o),
      ),
    );
  });

  withSendFlags(
    program
      .command("withdraw <name> <token> <amount>")
      .description("withdraw from the internal balance (ML-DSA signed); submit directly or via --relay")
      .option("--to <addr>", "recipient (default: the account)")
      .option("--valid <dur>", "signature validity", "10m")
      .option("--relay [url]", "let the relay submit it (default http://localhost:8787)"),
  ).action(async (name: string, tokenArg: string, amountArg: string, o: Opts, cmd: Command) => {
    const ctx = ctxOf(cmd);
    const acc = await ctx.loadAccount(name);
    const token = ctx.token(tokenArg);
    const amount = parseAmount(amountArg, await ctx.decimals(token));
    const s = ctx.settlementClient(acc);
    const nonce = await s.withdrawNonce(acc.evm);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + parseDuration(o.valid as string));
    const to = o.to ? canonicalAddress(o.to as string) : acc.evm;
    const p = await signWithdraw(acc.pqcSigner(ctx.network.cosmosChainId), ctx.domain(), {
      maker: acc.evm,
      token: token.address,
      amount,
      to,
      nonce,
      deadline,
    });
    await submit(cmd, o, "withdraw", withdrawPayloadToJSON(p), () =>
      sendThroughWindow(
        ctx,
        acc,
        [
          {
            label: `withdraw ${amountArg} ${token.symbol}`,
            to: s.address,
            estimate: () =>
              s.estimate(
                "withdraw",
                [p.maker, p.token, p.amount, p.to, p.nonce, p.deadline, p.signature],
                acc.evm,
              ),
            send: (f) => s.withdraw(p, f),
          },
        ],
        sendOpts(o),
      ),
    );
  });

  // ── status ──────────────────────────────────────────────────────────────
  program
    .command("status <name>")
    .description("internal balances, epoch, withdraw nonce and open orders")
    .option("--relay [url]", "list open orders from the relay (default http://localhost:8787)")
    .action(async (name: string, o: Opts, cmd: Command) => {
      const ctx = ctxOf(cmd);
      const acc = await ctx.loadAccount(name);
      const s = ctx.settlementClient();
      const tokens = ctx.knownTokens();
      const [epoch, nonce, balances] = await Promise.all([
        s.makerEpoch(acc.evm),
        s.withdrawNonce(acc.evm),
        Promise.all(
          tokens.map(async (t) => {
            const decimals = await ctx.decimals(t);
            const [internal, wallet] = await Promise.all([
              s.balanceOf(acc.evm, t.address),
              readTokenBalance(ctx.publicClient, t.address, acc.evm),
            ]);
            return {
              symbol: t.symbol,
              address: t.address,
              internal: formatUnits(internal, decimals),
              wallet: formatUnits(wallet, decimals),
            };
          }),
        ),
      ]);
      const relay = relayUrl(o.relay as string | boolean | undefined);
      let openOrders: unknown[] | undefined;
      if (relay) {
        const res = await fetch(`${relay}/orders?status=open&maker=${acc.evm}`);
        if (!res.ok) throw new Error(`relay answered HTTP ${res.status}`);
        openOrders = (await res.json()) as unknown[];
      }
      const res = {
        maker: acc.evm,
        settlement: s.address,
        epoch,
        withdrawNonce: nonce,
        balances,
        openOrders: openOrders ?? null,
      };
      if (json(cmd)) return out(toJson(res));
      out(`${acc.name} ${acc.evm} @ ${s.address}`);
      out(`  epoch ${epoch}, withdraw nonce ${nonce}`);
      for (const b of balances)
        out(`  ${b.symbol.padEnd(6)} internal ${b.internal.padStart(18)}   wallet ${b.wallet}`);
      if (tokens.length === 0) out("  (no tokens in deployments/9800.json)");
      if (openOrders) {
        out(`  open orders on ${relay}: ${openOrders.length}`);
        for (const x of openOrders as { orderHash?: string; filledSell?: string }[])
          out(`    ${x.orderHash} filled ${x.filledSell ?? "0"}`);
      }
    });

  program
    .command("hash <file>")
    .description("print the orderHash of an order JSON file (as written by --out)")
    .action(async (file: string) => {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { order?: unknown };
      out(hashOrder(orderFromJSON(parsed.order ?? parsed)));
    });
}

function resolveTargets(ctx: CliContext, names: string[]): Address[] {
  return names.map((n) => (n === "settlement" ? ctx.settlement() : ctx.token(n).address));
}

async function submit(
  cmd: Command,
  o: Opts,
  kind: "cancel" | "epoch" | "withdraw",
  payload: unknown,
  direct: () => Promise<Hex[]>,
): Promise<void> {
  const relay = relayUrl(o.relay as string | boolean | undefined);
  if (relay) {
    const r = (await postJson(`${relay}/relay/${kind}`, payload)) as { txHash?: string };
    out(
      json(cmd)
        ? toJson({ via: relay, txHash: r.txHash ?? null })
        : `${kind} relayed: ${r.txHash ?? "(no txHash)"}`,
    );
    return;
  }
  const hashes = await direct();
  out(json(cmd) ? toJson({ txHashes: hashes }) : `${kind}: ${hashes.join(", ")}`);
}

function windowJson(w: EvmWindowStatus) {
  return {
    found: w.found,
    live: w.live,
    remainingBlocks: w.remainingBlocks,
    remainingTxs: w.remainingTxs,
    remainingValueUqor: w.remainingValue,
    remainingQor: formatUnits(w.remainingValue, 6),
    expiryHeight: w.expiryHeight,
    allowedTargets: w.allowedTargets,
    nativeOnly: w.nativeOnly,
  };
}

function printWindow(w: EvmWindowStatus): void {
  if (!w.found) {
    out("window: none");
    return;
  }
  out(
    `window: ${w.live ? "live" : "not usable"}; ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${formatUnits(w.remainingValue, 6)} QOR left`,
  );
  out(
    `  targets: ${w.allowedTargets.length ? w.allowedTargets.join(", ") : "(unscoped)"}${w.nativeOnly ? " (native QOR only)" : ""}`,
  );
}
