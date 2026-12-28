/** A thin client over the generated bindings: plain reads, sent-and-confirmed
 *  writes, and errors a person can act on. */
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { AssembledTransaction, SignTransaction } from "@stellar/stellar-sdk/contract";
import { Asset, Keypair, rpc, scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";
import { hexToBytes, utf8ToBytes } from "./bytes.ts";
import { uncompressG1 } from "./drand.ts";
import { Client } from "./generated/client.ts";
import type { LogEntry, Policy, Program, Reason, Report, Seal } from "./generated/types.ts";
import type { Secrets } from "./seal.ts";
import { isSettled } from "./record.ts";
import { deliver, Unconfirmed, type Receipt } from "./send.ts";

export interface Network {
  name: "testnet" | "mainnet";
  rpcUrl: string;
  passphrase: string;
  contractId: string;
}

export interface Signer {
  address: string;
  signTransaction: SignTransaction;
}

/** Without a limit, a node that accepts a request and never answers would hang the caller. */
const TIMEOUT = 15_000;
const serverFor = (network: Network) => new rpc.Server(network.rpcUrl, { timeout: TIMEOUT });

const PAGE = 25;

const EXPLANATIONS: Record<number, [code: string, message: string]> = {
  1: ["NotFound", "There is nothing with that number."],
  2: ["BadPolicy", "Those terms are not allowed. Check the time limits and that bounties rise with severity."],
  3: ["BadAmount", "The amount has to be more than zero."],
  4: ["BadSeverity", "Pick one of the four severities."],
  5: ["BadRound", "That deadline is sooner than this program allows, or more than a day later."],
  6: ["TooLarge", "That is empty or too long. Reports can be up to 16 KB."],
  7: ["WrongStatus", "The report has already moved past the point where this is possible."],
  8: ["TooLate", "The time limit for this has passed."],
  9: ["TooEarly", "The time limit this waits for has not passed yet."],
  10: ["NotPrior", "That log entry is not older than the report, so it cannot support a duplicate claim."],
  11: ["NotInLog", "The finding does not match what was logged."],
  12: ["BadBeacon", "That is not drand's signature for this report's deadline."],
  13: ["BadKey", "That key does not open this report."],
  14: ["AlreadyOpen", "This report has already been opened."],
  15: ["InsufficientPool", "The free pool does not cover this. Money held for open reports cannot be used."],
  16: ["AlreadyFiled", "You have already filed this exact report."],
  17: ["TooLow", "This report was refused or ignored, so it can only be accepted at the severity the researcher claimed."],
};

/** The contract refused. `code` is its error name. */
export class Refused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Turns whatever the SDK, network or wallet threw into something readable. */
export function explain(error: unknown): Error {
  if (error instanceof Refused || error instanceof Unconfirmed) return error;
  const text =
    error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);
  // Checked first: a token's own error 10 is not our error 10.
  if (/balance|underfunded|trustline/i.test(text)) {
    return new Error("The account does not hold enough of this token.");
  }
  const known = EXPLANATIONS[Number(text.match(/Error\(Contract, #(\d+)\)/)?.[1])];
  if (known) return new Refused(...known);
  if (/failed to fetch|fetch failed|network ?error|timeout|ECONN|ENOTFOUND/i.test(text)) {
    return new Error("Stellar testnet could not be reached. Check your connection and try again.");
  }
  if (/Account not found/i.test(text)) {
    return new Error("This account does not exist on the network yet. Fund it first.");
  }
  if (/reject|denied|declined/i.test(text)) return new Error("The wallet did not sign.");
  return new Error(text.split("\n")[0]!.slice(0, 240), { cause: error });
}

/** Token contracts number their errors too, so their 10 must not be read as ours. */
const TOKEN_ERRORS: Record<number, string> = {
  10: "The account does not hold enough of this token.",
  11: "This token does not allow that account to hold or move it.",
  13: "The account has not been set up to hold this token. Add a trustline first.",
};

/** The first contract that failed. An error passes through every caller above it. */
function failedIn(events: xdr.DiagnosticEvent[]): string | undefined {
  for (const { event } of events) {
    const [topic] = event.body.v0.topics;
    if (event.contractId && topic && scValToNative(topic) === "error") {
      return StrKey.encodeContract(event.contractId.value);
    }
  }
  return undefined;
}

/** The SDK's own `unwrap` loses the error code, so read it from the simulation. */
export function unwrap<T>(tx: Pick<AssembledTransaction<{ unwrap(): T }>, "simulation" | "result">, contractId: string): T {
  if (tx.simulation && "error" in tx.simulation) {
    const { error, events } = tx.simulation;
    const code = Number(error.match(/Error\(Contract, #(\d+)\)/)?.[1]);
    const source = failedIn(events ?? []);
    if (code && source && source !== contractId) {
      throw new Error(TOKEN_ERRORS[code] ?? `The token refused this (its error ${code}).`);
    }
    throw explain(error);
  }
  return tx.result.unwrap();
}

export class DaywardClient {
  readonly network: Network;
  readonly address: string | undefined;
  readonly #client: Client;
  readonly #server: rpc.Server;

  constructor(network: Network, signer?: Signer) {
    this.network = network;
    this.address = signer?.address;
    this.#server = serverFor(network);
    this.#client = new Client({
      server: this.#server,
      contractId: network.contractId,
      rpcUrl: network.rpcUrl,
      networkPassphrase: network.passphrase,
      publicKey: signer?.address,
      signTransaction: signer?.signTransaction,
    });
  }

  // ---- Reads: simulated, no account needed ----

  async counts() {
    const [programs, reports] = (await this.#client.counts()).result;
    return { programs, reports };
  }
  program = (id: number) => this.#read(this.#client.program({ id }));
  report = (id: number) => this.#read(this.#client.report({ id }));
  seal = (id: number) => this.#read(this.#client.seal({ id }));
  priorText = async (id: number) => (await this.#client.prior_text({ id })).result ?? null;
  /** `total` comes from `counts`. Pages are fetched side by side. */
  programs = (total: number) =>
    this.#pages<Program>(total, (start, limit) => this.#client.programs({ start, limit }));
  /** Full pages of `known` in which everything is settled are not fetched again. */
  reports = (total: number, known: Report[] = []) =>
    this.#pages<Report>(total, (start, limit) => this.#client.reports({ start, limit }), (start) => {
      const page = known.slice(start, start + PAGE);
      return page.length === PAGE && page.every(isSettled) ? page : undefined;
    });
  logs = (program: Program) =>
    this.#pages<LogEntry>(program.logs, (start, limit) =>
      this.#client.logs({ program: program.id, start, limit }),
    );
  /** Money that could not be delivered to `to` when it was due. */
  owed = async (token: string, to: string) => (await this.#client.owed({ token, to })).result;

  // ---- Writes ----

  register = (args: { token: string; name: string; url: string; teamKey: Uint8Array; policy: Policy }) =>
    this.#send<number>(
      () => this.#client.register({
        owner: this.#me(),
        token: args.token,
        name: args.name,
        url: args.url,
        box_key: args.teamKey,
        policy: args.policy,
      }),
    );
  fund = (program: number, amount: bigint) =>
    this.#send(() => this.#client.fund({ from: this.#me(), program, amount }));
  withdraw = (program: number, amount: bigint) =>
    this.#send(() => this.#client.withdraw({ program, amount }));
  log = (program: number, root: Uint8Array) =>
    this.#send<number>(() => this.#client.log({ program, root }));
  /** Refused if less than `least` could be held, in case the pool just shrank. */
  file = (program: number, severity: number, round: number, seal: Seal, least = 0n) =>
    this.#send<number>(
      () => this.#client.file({ reporter: this.#me(), program, severity, round: BigInt(round), seal, least }),
    );
  acknowledge = (report: number) => this.#send(() => this.#client.acknowledge({ report }));
  accept = (report: number, severity: number) =>
    this.#send(() => this.#client.accept({ report, severity }));
  decline = (report: number, reason: Reason) =>
    this.#send(() => this.#client.decline({ report, reason }));
  /** Declines a report because report number `earlier` had the same bug first. */
  declineRepeat = (report: number, earlier: number) =>
    this.#send(() => this.#client.decline_repeat({ report, earlier }));
  claimDuplicate = (report: number, log: number, leaf: Uint8Array, path: Uint8Array[]) =>
    this.#send(() => this.#client.claim_duplicate({ report, log, leaf, path }));
  provePrior = (report: number, salt: Uint8Array, text: string) =>
    this.#send(() => this.#client.prove_prior({ report, salt, text: utf8ToBytes(text) }));
  /** `beacon` is the compressed signature as drand serves it. */
  open = (report: number, beacon: Uint8Array, { sigma, key }: Secrets) =>
    this.#send(() => this.#client.open({ report, beacon: uncompressG1(beacon), sigma, key }));
  /** For the reviewer a program named: confirms the role. */
  agreeToReview = (program: number) => this.#send(() => this.#client.agree_to_review({ program }));
  appeal = (report: number) => this.#send(() => this.#client.appeal({ report }));
  /** For the reviewer: `award` is the tier to pay, or null to side with the team. */
  rule = (report: number, award: number | null) =>
    this.#send(() => this.#client.rule({ report, award }));
  settle = (report: number) => this.#send<number>(() => this.#client.settle({ report }));
  collect = (token: string, to: string) => this.#send<bigint>(() => this.#client.collect({ token, to }));

  // ---- Plumbing ----

  #me(): string {
    if (!this.address) throw new Error("Connect an account first.");
    return this.address;
  }

  async #read<T>(call: Promise<AssembledTransaction<{ unwrap(): T }>>): Promise<T> {
    try {
      return unwrap(await call, this.network.contractId);
    } catch (e) {
      throw explain(e);
    }
  }

  async #pages<T>(
    total: number,
    fetchPage: (start: number, limit: number) => Promise<AssembledTransaction<T[]>>,
    reuse: (start: number) => T[] | undefined = () => undefined,
  ): Promise<T[]> {
    const starts: number[] = [];
    for (let start = 0; start < total; start += PAGE) starts.push(start);
    const pages: T[][] = [];
    // A few at a time, to stay friendly to a public node.
    for (let i = 0; i < starts.length; i += 4) {
      const batch = starts.slice(i, i + 4).map(async (start) => reuse(start) ?? (await fetchPage(start, PAGE)).result);
      pages.push(...(await Promise.all(batch)));
    }
    return pages.flat();
  }

  /** A refusal shows up in simulation, before anything is signed, and costs nothing. */
  async #send<T = null>(
    build: () => Promise<AssembledTransaction<{ unwrap(): unknown }>>,
  ): Promise<Receipt<T>> {
    try {
      return await deliver<T>(async () => {
        const tx = await build();
        unwrap(tx, this.network.contractId);
        return tx;
      }, (hash) => this.#server.getTransaction(hash));
    } catch (e) {
      // The library reports any failed lookup as a missing account, even offline.
      if (/Account not found/i.test(String(e))) await this.#server.getLatestLedger().catch((down) => { throw explain(down); });
      throw explain(e);
    }
  }
}

export function keypairSigner(secret: string, passphrase: string): Signer {
  const keypair = Keypair.fromSecret(secret);
  return {
    address: keypair.publicKey(),
    signTransaction: basicNodeSigner(keypair, passphrase).signTransaction,
  };
}

/** Creates and funds a throwaway testnet account. */
export async function newTestAccount(): Promise<string> {
  const keypair = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org/?addr=${keypair.publicKey()}`);
  if (!res.ok) throw new Error("Friendbot could not fund a test account. Try again in a minute.");
  return keypair.secret();
}

export const nativeToken = (network: Network) => Asset.native().contractId(network.passphrase);

export async function balanceOf(network: Network, address: string): Promise<bigint> {
  const entry = await serverFor(network).getAccountEntry(address);
  return BigInt(entry.balance.toString());
}

export const isAddress = (text: string) => StrKey.isValidEd25519PublicKey(text);
export const parseHex = (text: string) => hexToBytes(text.trim());
