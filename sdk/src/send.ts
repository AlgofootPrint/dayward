/** Sending a transaction without ever leaving its fate unclear. */
import type { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { scValToNative, type rpc } from "@stellar/stellar-sdk";
import { bytesToHex } from "./bytes.ts";

export interface Receipt<T> {
  hash: string;
  value: T;
}

/** The transaction was sent, but nobody could tell us whether it went through. */
export class Unconfirmed extends Error {
  readonly hash: string;
  constructor(hash: string) {
    super("This was sent, but the network has not confirmed it yet. Check the transaction before you try again, or it could happen twice.");
    this.hash = hash;
  }
}

type Built = Pick<AssembledTransaction<unknown>, "signAndSend" | "signed">;
type Outcome = rpc.Api.GetTransactionResponse;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Builds, signs and submits, then waits for the ledger's answer.
 *
 * Losing the connection after submitting is not a failure: the transaction may
 * well have landed. So from that point on only the ledger's word counts, looked up
 * by hash. Reporting an error instead would invite a second payment.
 *
 * A transaction can also pass simulation and then lose a race, for example when
 * two programs register in the same ledger and both expect the same number. The
 * ledger then says it failed, without effect, and building it again is safe.
 */
export async function deliver<T>(
  build: () => Promise<Built>,
  lookup: (hash: string) => Promise<Outcome>,
  { attempts = 5, patience = 90_000, every = 2500 } = {},
): Promise<Receipt<T>> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const tx = await build();
    let outcome: Outcome | undefined;
    try {
      outcome = (await tx.signAndSend()).getTransactionResponse;
    } catch (e) {
      // Not signed, or turned away by the node: nothing is on its way.
      const turnedAway = e instanceof Error && /to the network failed/.test(e.message) && !/DUPLICATE/.test(e.message);
      if (!tx.signed || turnedAway) throw e;
    }
    const hash = bytesToHex(tx.signed!.hash());
    const until = Date.now() + patience;
    while (!outcome || outcome.status === "NOT_FOUND") {
      if (Date.now() > until) throw new Unconfirmed(hash);
      await pause(every);
      outcome = await lookup(hash).catch(() => undefined);
    }
    if (outcome.status === "SUCCESS") {
      return { hash, value: (outcome.returnValue ? scValToNative(outcome.returnValue) : null) as T };
    }
  }
  throw new Error("The network was too busy to accept this. Nothing changed. Try again.");
}
