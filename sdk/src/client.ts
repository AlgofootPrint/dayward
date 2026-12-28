/** A thin client over the generated bindings: plain reads, sent-and-confirmed
 *  writes, and errors a person can act on. */
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import type { AssembledTransaction, SignTransaction } from "@stellar/stellar-sdk/contract";
import { Asset, Keypair, rpc, StrKey } from "@stellar/stellar-sdk";
import { hexToBytes, utf8ToBytes } from "./bytes.ts";
import { uncompressG1 } from "./drand.ts";
import { Client } from "./generated/client.ts";
import type { LogEntry, Policy, Program, Reason, Report, Seal } from "./generated/types.ts";
import type { Secrets } from "./seal.ts";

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

export interface Receipt<T> {
  hash: string;
  value: T;
}

const MAX_ATTEMPTS = 5;

const EXPLANATIONS: Record<number, [code: string, message: string]> = {
  1: ["NotFound", "There is nothing with that number."],
  2: ["BadPolicy", "Those terms are not allowed. Check the time limits and that bounties rise with severity."],
  3: ["BadAmount", "The amount has to be more than zero."],
  4: ["BadSeverity", "Pick one of the four severities."],
  5: ["BadRound", "That deadline is sooner than this program's embargo allows, or more than 121 days away."],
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
  if (error instanceof Refused) return error;
  const text =
    error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);
  // Checked first: a token's own error 10 is not our error 10.
  if (/balance|underfunded|trustline/i.test(text)) {
    return new Error("The account does not hold enough of this token.");
  }
  const known = EXPLANATIONS[Number(text.match(/Error\(Contract, #(\d+)\)/)?.[1])];
  if (known) return new Refused(...known);
  if (/Account not found/i.test(text)) {
    return new Error("This account does not exist on the network yet. Fund it first.");
  }
  if (/reject|denied|declined/i.test(text)) return new Error("The wallet did not sign.");
  return new Error(text.split("\n")[0]!.slice(0, 240), { cause: error });
}

/** The SDK's own `unwrap` loses the error code, so read it from the simulation. */
function unwrap<T>(tx: AssembledTransaction<{ unwrap(): T }>): T {
  if (tx.simulation && "error" in tx.simulation) throw explain(tx.simulation.error);
  return tx.result.unwrap();
}

export class DaywardClient {
  readonly network: Network;
  readonly address: string | undefined;
  readonly #client: Client;

  constructor(network: Network, signer?: Signer) {
    this.network = network;
    this.address = signer?.address;
    this.#client = new Client({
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
  programs = () => this.#pages<Program>((start, limit) => this.#client.programs({ start, limit }));
  reports = () => this.#pages<Report>((start, limit) => this.#client.reports({ start, limit }));
  logs = (program: number) =>
    this.#pages<LogEntry>((start, limit) => this.#client.logs({ program, start, limit }));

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
  file = (program: number, severity: number, round: number, seal: Seal) =>
    this.#send<number>(
      () => this.#client.file({ reporter: this.#me(), program, severity, round: BigInt(round), seal }),
    );
  acknowledge = (report: number) => this.#send(() => this.#client.acknowledge({ report }));
  accept = (report: number, severity: number) =>
    this.#send(() => this.#client.accept({ report, severity }));
  decline = (report: number, reason: Reason) =>
    this.#send(() => this.#client.decline({ report, reason }));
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

  // ---- Plumbing ----

  #me(): string {
    if (!this.address) throw new Error("Connect an account first.");
    return this.address;
  }

  async #read<T>(call: Promise<AssembledTransaction<{ unwrap(): T }>>): Promise<T> {
    try {
      return unwrap(await call);
    } catch (e) {
      throw explain(e);
    }
  }

  async #pages<T>(fetchPage: (start: number, limit: number) => Promise<AssembledTransaction<T[]>>) {
    const size = 25;
    const all: T[] = [];
    for (;;) {
      const page = (await fetchPage(all.length, size)).result;
      all.push(...page);
      if (page.length < size) return all;
    }
  }

  /**
   * Simulates, signs, submits and waits. A refusal shows up in simulation and
   * costs nothing.
   *
   * A transaction can also pass simulation and then lose a race, for example when
   * two programs register in the same ledger and both expect the same number. It
   * fails without effect. Simulating again gives it a new number, or shows the
   * real reason if it was something else.
   */
  async #send<T = null>(
    build: () => Promise<AssembledTransaction<{ unwrap(): unknown }>>,
  ): Promise<Receipt<T>> {
    try {
      for (let attempt = 1; ; attempt++) {
        const tx = await build();
        unwrap(tx);
        const sent = await tx.signAndSend();
        const outcome = sent.getTransactionResponse;
        if (outcome?.status === "SUCCESS") {
          return { hash: outcome.txHash, value: sent.result.unwrap() as T };
        }
        if (attempt === MAX_ATTEMPTS) {
          throw new Error("The network was too busy to accept this. Nothing changed. Try again.");
        }
      }
    } catch (e) {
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
  const entry = await new rpc.Server(network.rpcUrl).getAccountEntry(address);
  return BigInt(entry.balance.toString());
}

export const isAddress = (text: string) => StrKey.isValidEd25519PublicKey(text);
export const parseHex = (text: string) => hexToBytes(text.trim());
