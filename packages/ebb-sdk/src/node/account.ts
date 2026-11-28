// SPDX-License-Identifier: MIT
/**
 * Unified accounts loaded from `~/.config/ebb/<name>.env` (Node only).
 *
 * File format (mode 600):
 * ```
 * EBB_MNEMONIC=<24 words>          # secp256k1 key at m/44'/60'/0'/0/0 (coin 60, eth_secp256k1)
 * EBB_RECOVERY_CODE=QRC1-…         # optional: the ML-DSA-87 key comes from this code
 * ```
 * With `EBB_RECOVERY_CODE` the account is `unifiedAccountFromSeed(hdKey, { recoveryCode })` (SDK ≥ 0.13, as in
 * the workshop). Without it the ML-DSA-87 key is the canonical mnemonic-derived one (what QoreX uses), so a
 * QoreX mnemonic can be imported as is.
 *
 * Nothing here ever logs or returns secrets in printable form: `EbbAccount` redacts itself under
 * `JSON.stringify`, `util.inspect` and `String()`.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import {
  type BroadcastResult,
  deriveUnifiedAccount,
  type EnsurePqcRegisteredResult,
  EthNativeSigner,
  ensurePqcRegistered,
  fetchPqcStatus,
  generatePqcRecoveryCode,
  isRegisteredPqcKey,
  isValidRecoveryCode,
  type SigningClientLike,
  TxClient,
  type UnifiedAccount,
  unifiedAccountFromSeed,
} from "@qorechain/sdk";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { hexToBytes } from "viem";
import { type EbbNetwork, QORE_TESTNET } from "../config.js";
import { LocalPqcSigner } from "../signer.js";
import { type Address, canonicalAddress } from "../types.js";
import { accountSequence, type FetchFn, NATIVE_FEE, uaFetch } from "./cosmos.js";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** `$EBB_CONFIG_DIR`, else `~/.config/ebb`. */
export function ebbConfigDir(): string {
  return process.env.EBB_CONFIG_DIR?.trim() || join(homedir(), ".config", "ebb");
}

/** Path of an account's env file. Rejects names that could escape the directory. */
export function accountPath(name: string, dir = ebbConfigDir()): string {
  if (!NAME_RE.test(name))
    throw new Error("account name must be 1-32 chars of [A-Za-z0-9_-], starting alphanumeric");
  return join(dir, `${name}.env`);
}

/** The key file is readable by group/others (POSIX only). */
export class InsecureKeyFileError extends Error {
  override readonly name = "InsecureKeyFileError";
}

/** A loaded account. Holds secrets: never serialise it; it redacts itself if you try. */
export class EbbAccount {
  readonly name: string;
  readonly evm: Address;
  readonly cosmos: string;
  readonly #unified: UnifiedAccount;

  constructor(name: string, unified: UnifiedAccount) {
    this.name = name;
    this.evm = canonicalAddress(unified.evm);
    this.cosmos = unified.cosmos;
    this.#unified = unified;
  }

  /** The SDK account (secp256k1 private key + ML-DSA keypair). Pass it to SDK calls only. */
  get unified(): UnifiedAccount {
    return this.#unified;
  }

  /** The ML-DSA-87 public key (raw 2592 bytes). */
  get pqcPublicKey(): Uint8Array {
    return this.#unified.pqc.publicKey;
  }

  /** The 0x secp256k1 private key, for a viem `privateKeyToAccount`. */
  get evmPrivateKey(): `0x${string}` {
    return this.#unified.privateKey as `0x${string}`;
  }

  /** A local ML-DSA-87 signer for Ebb messages. */
  pqcSigner(cosmosChainId: string = QORE_TESTNET.cosmosChainId): LocalPqcSigner {
    return new LocalPqcSigner({
      address: this.evm,
      secretKey: this.#unified.pqc.secretKey,
      publicKey: this.#unified.pqc.publicKey,
      cosmosChainId,
    });
  }

  toJSON(): { name: string; evm: Address; cosmos: string } {
    return { name: this.name, evm: this.evm, cosmos: this.cosmos };
  }

  toString(): string {
    return `EbbAccount(${this.name} ${this.evm})`;
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.toString();
  }
}

/** Parse `KEY=VALUE` lines (comments and blank lines ignored, optional surrounding quotes stripped). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = (m[2] ?? "").trim();
    if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
      v = v.slice(1, -1);
    }
    out[m[1] as string] = v;
  }
  return out;
}

function checkPermissions(path: string): void {
  if (process.platform === "win32") return; // POSIX modes are not meaningful on Windows
  const mode = statSync(path).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new InsecureKeyFileError(
      `${path} is accessible by other users (mode ${mode.toString(8)}); run: chmod 600 ${path}`,
    );
  }
}

/** Build the unified account from the secrets (exported for tests; never log its inputs). */
export async function accountFromSecrets(mnemonic: string, recoveryCode?: string): Promise<UnifiedAccount> {
  const hd = await deriveUnifiedAccount(mnemonic.trim().split(/\s+/).join(" "), 0);
  if (recoveryCode === undefined || recoveryCode === "") return hd;
  if (!isValidRecoveryCode(recoveryCode))
    throw new Error("EBB_RECOVERY_CODE is not a valid QRC1 recovery code");
  return unifiedAccountFromSeed(hexToBytes(hd.privateKey as `0x${string}`), { recoveryCode });
}

/** Load `<dir>/<name>.env`. Checks file permissions where the OS supports them. */
export async function loadAccount(name: string, dir = ebbConfigDir()): Promise<EbbAccount> {
  const path = accountPath(name, dir);
  if (!existsSync(path))
    throw new Error(`no account "${name}" (expected ${path}); create it with: ebb account new ${name}`);
  checkPermissions(path);
  const env = parseEnvFile(readFileSync(path, "utf8"));
  const mnemonic = env.EBB_MNEMONIC;
  if (!mnemonic) throw new Error(`${path} has no EBB_MNEMONIC`);
  return new EbbAccount(name, await accountFromSecrets(mnemonic, env.EBB_RECOVERY_CODE));
}

export interface GeneratedAccount {
  name: string;
  path: string;
  evm: Address;
  cosmos: string;
}

/**
 * Create a new account file (mode 600, directory 700). Refuses to overwrite. Returns only public data: the
 * secrets exist only in the file.
 */
export async function generateAccount(name: string, dir = ebbConfigDir()): Promise<GeneratedAccount> {
  const path = accountPath(name, dir);
  if (existsSync(path)) throw new Error(`account "${name}" already exists at ${path}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mnemonic = entropyToMnemonic(randomBytes(32), wordlist);
  const recoveryCode = generatePqcRecoveryCode();
  const body =
    "# Ebb account (QoreChain TESTNET only). Secret: never share, never commit.\n" +
    `EBB_MNEMONIC=${mnemonic}\n` +
    `EBB_RECOVERY_CODE=${recoveryCode}\n`;
  writeFileSync(path, body, { mode: 0o600, flag: "wx" });
  if (process.platform !== "win32") chmodSync(path, 0o600); // in case the umask widened it
  const acc = new EbbAccount(name, await accountFromSecrets(mnemonic, recoveryCode));
  return { name, path, evm: acc.evm, cosmos: acc.cosmos };
}

export interface PqcAccountStatus {
  registered: boolean;
  /** true: the registered key is this account's; false: a different key; undefined: unknown. */
  matchesLocalKey: boolean | undefined;
}

/** Registration status over REST (`/qorechain/pqc/v1/account/{qor1}`). */
export async function pqcAccountStatus(
  account: EbbAccount,
  network: EbbNetwork = QORE_TESTNET,
  fetchFn: FetchFn = uaFetch,
): Promise<PqcAccountStatus> {
  const s = await fetchPqcStatus({ rest: network.rest, address: account.cosmos, fetch: fetchFn });
  return {
    registered: s.registered,
    matchesLocalKey: s.registered ? isRegisteredPqcKey(s, account.pqcPublicKey) : undefined,
  };
}

/**
 * Register the account's ML-DSA-87 key if (and only if) it has none, via the SDK's `ensurePqcRegistered`
 * (which reads the status over REST first and refuses a blind re-register: the chain would refuse it AFTER
 * charging the fee). Throws `PqcKeyMismatchError` if a different key is registered. Registration is the one
 * message signed classically.
 */
export async function ensureRegistered(
  account: EbbAccount,
  network: EbbNetwork = QORE_TESTNET,
  fetchFn: FetchFn = uaFetch,
): Promise<EnsurePqcRegisteredResult> {
  const pre = await pqcAccountStatus(account, network, fetchFn);
  if (pre.registered) {
    if (pre.matchesLocalKey === false) {
      throw new Error(
        `${account.cosmos} already has a DIFFERENT ML-DSA-87 key registered: this account file cannot sign for it`,
      );
    }
    return { alreadyRegistered: true, keyVerified: pre.matchesLocalKey === true };
  }
  const stargate = await StargateClient.connect(network.cometRpc);
  try {
    const tx = new TxClient({
      signingClient: ethNativeSigningClient(account.unified, network, stargate, fetchFn),
      senderAddress: account.cosmos,
    });
    return await ensurePqcRegistered(tx, {
      pqcKeypair: account.unified.pqc,
      rest: network.rest,
      chainId: network.cosmosChainId,
      fetch: fetchFn,
      fee: { amount: [...NATIVE_FEE.amount], gas: NATIVE_FEE.gas },
    });
  } finally {
    stargate.disconnect();
  }
}

/**
 * Adapt `EthNativeSigner` (eth_secp256k1, classical) to the SDK's `SigningClientLike`, so `TxClient` and
 * `ensurePqcRegistered` work for a coin-60 account (cosmjs's own signer only does Cosmos secp256k1).
 */
function ethNativeSigningClient(
  acc: UnifiedAccount,
  network: EbbNetwork,
  stargate: StargateClient,
  fetchFn: FetchFn,
): SigningClientLike {
  const signer = new EthNativeSigner(acc, { signMode: "classical", rest: network.rest, fetch: fetchFn });
  const sign = async (
    messages: Parameters<SigningClientLike["signAndBroadcast"]>[1],
    fee: Parameters<SigningClientLike["signAndBroadcast"]>[2],
    memo?: string,
  ) => {
    const { accountNumber, sequence } = await accountSequence(network.rest, acc.cosmos, fetchFn);
    return signer.sign({
      chainId: network.cosmosChainId,
      accountNumber,
      sequence,
      messages,
      fee,
      ...(memo ? { memo } : {}),
    }).txRawBytes;
  };
  return {
    simulate: async () => {
      throw new Error("simulation is not supported here; pass an explicit fee");
    },
    signAndBroadcast: async (_addr, messages, fee, memo) =>
      stargate.broadcastTx(await sign(messages, fee, memo)),
    signAndBroadcastSync: async (_addr, messages, fee, memo) =>
      stargate.broadcastTxSync(await sign(messages, fee, memo)),
    getChainId: async () => network.cosmosChainId,
    getSequence: async () => accountSequence(network.rest, acc.cosmos, fetchFn),
  };
}

export type { BroadcastResult };
