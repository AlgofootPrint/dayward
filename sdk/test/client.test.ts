import assert from "node:assert/strict";
import { test } from "node:test";
import { explain, Refused } from "../src/client.ts";

test("contract refusals keep their code", () => {
  const e = explain("HostError: Error(Contract, #10)\nEvent log: ...");
  assert.ok(e instanceof Refused);
  assert.equal(e.code, "NotPrior");
  assert.equal(explain(e), e);
});

test("a token's error is not mistaken for ours", () => {
  const e = explain("HostError: Error(Contract, #10)\n balance is not sufficient to spend");
  assert.ok(!(e instanceof Refused));
  assert.match(e.message, /does not hold enough/);
});

test("anything else stays short and readable", () => {
  assert.match(explain(new Error("User declined access")).message, /did not sign/);
  assert.ok(explain({ code: 1, detail: "x".repeat(900) }).message.length <= 240);
});
