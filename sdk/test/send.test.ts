import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeToScVal } from "@stellar/stellar-sdk";
import { deliver, Unconfirmed } from "../src/send.ts";

type Build = Parameters<typeof deliver>[0];
type Lookup = Parameters<typeof deliver>[1];
const quick = { patience: 60, every: 1 };
const signed = { hash: () => new Uint8Array(32).fill(7) };
const HASH = "07".repeat(32);
const landed = { status: "SUCCESS", returnValue: nativeToScVal(5, { type: "u32" }) };

/** A transaction whose `signAndSend` does `send`, counting how often it is built. */
function network(send: () => unknown, answers: unknown[], tx: object = { signed }) {
  const seen = { built: 0, asked: [] as string[] };
  const build = (async () => {
    seen.built++;
    return { ...tx, signAndSend: async () => send() };
  }) as unknown as Build;
  const lookup = (async (hash: string) => {
    seen.asked.push(hash);
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as Lookup;
  return { seen, build, lookup };
}
const fail = (message: string) => () => { throw new Error(message); };

test("losing the connection after sending does not send twice", async () => {
  const n = network(fail("fetch failed"), [new Error("offline"), { status: "NOT_FOUND" }, landed]);
  assert.deepEqual(await deliver(n.build, n.lookup, quick), { hash: HASH, value: 5 });
  assert.equal(n.seen.built, 1);
  assert.deepEqual(new Set(n.seen.asked), new Set([HASH]));
});

test("if nobody can say what happened, it says so and gives the hash", async () => {
  const n = network(fail("fetch failed"), [new Error("offline")]);
  await assert.rejects(deliver(n.build, n.lookup, quick), (e) => e instanceof Unconfirmed && e.hash === HASH);
  assert.equal(n.seen.built, 1);
});

test("a transaction the ledger failed is built again", async () => {
  const results = [{ status: "FAILED" }, landed];
  const n = network(() => ({ getTransactionResponse: results.shift() }), []);
  assert.equal((await deliver(n.build, n.lookup, quick)).value, 5);
  assert.equal(n.seen.built, 2);
});

test("a declined signature or a node's refusal is reported at once", async () => {
  const unsigned = network(fail("User declined"), [landed], {});
  await assert.rejects(deliver(unsigned.build, unsigned.lookup, quick), /declined/);
  const refused = network(fail("Sending the transaction to the network failed!\n{ERROR}"), [landed]);
  await assert.rejects(deliver(refused.build, refused.lookup, quick), /network failed/);
  assert.equal(refused.seen.asked.length, 0);
});
