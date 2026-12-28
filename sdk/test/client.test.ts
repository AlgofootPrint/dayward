import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeToScVal, StrKey } from "@stellar/stellar-sdk";
import { explain, Refused, unwrap } from "../src/client.ts";

test("contract refusals keep their code", () => {
  const e = explain("HostError: Error(Contract, #10)\nEvent log: ...");
  assert.ok(e instanceof Refused);
  assert.equal(e.code, "NotPrior");
  assert.equal(explain(e), e);
});

test("a token's error is not mistaken for ours", () => {
  const id = (n: number) => ({ value: new Uint8Array(32).fill(n) });
  const us = StrKey.encodeContract(id(1).value);
  // The shape a node returns: the contract that failed first, then its callers.
  const failure = (...contracts: number[]) => ({
    simulation: {
      error: "HostError: Error(Contract, #10)",
      events: contracts.map((n) => ({
        event: { contractId: id(n), body: { v0: { topics: [nativeToScVal("error", { type: "symbol" })] } } },
      })),
    },
  }) as unknown as Parameters<typeof unwrap>[0];
  assert.throws(() => unwrap(failure(2, 1, 1), us), /does not hold enough/);
  assert.throws(() => unwrap(failure(1), us), (e) => e instanceof Refused && e.code === "NotPrior");
});

test("being offline is not blamed on the account", () => {
  assert.match(explain(new TypeError("Failed to fetch")).message, /could not be reached/);
});

test("anything else stays short and readable", () => {
  assert.match(explain(new Error("User declined access")).message, /did not sign/);
  assert.ok(explain({ code: 1, detail: "x".repeat(900) }).message.length <= 240);
});
