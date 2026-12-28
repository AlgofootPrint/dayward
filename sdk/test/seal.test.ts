import assert from "node:assert/strict";
import { test } from "node:test";
import { bls12_381 as bls } from "@noble/curves/bls12-381";
import { decryptOnG2 } from "tlock-js/crypto/ibe.js";
import { bytesToHex, hexToBytes, u32be } from "../src/bytes.ts";
import { fetchBeacon, roundAt, timeOfRound, verifyBeacon } from "../src/drand.ts";
import { findingLeaf, merkle } from "../src/findings.ts";
import { newTeamKey, openAsTeam, openWithBeacon, sealReport, unlockKey } from "../src/seal.ts";

// A real quicknet beacon.
const ROUND = 35213883;
const BEACON = hexToBytes(
  "b95af21ad635d0e48f4a44a5d6abbc4d5769ce5a7c87b847a7e4556a7ddabbc778e5917a48bbe09a7ea862e3118bb4fa",
);
const report = { title: "Fee rounding", body: "Rounds down.\nÜnïcode survives." };
const team = newTeamKey();
const place = { program: 7, round: ROUND, author: "GAUTHOR" };
const make = () => sealReport({ report, notes: "poc", ...place, teamKey: team.public });

test("a real beacon verifies, a neighbouring round's does not", () => {
  assert.ok(verifyBeacon(ROUND, BEACON));
  assert.ok(!verifyBeacon(ROUND + 1, BEACON));
  assert.ok(!verifyBeacon(ROUND, new Uint8Array(48)));
});

test("rounds and times convert both ways", () => {
  for (const r of [1, 2, ROUND]) assert.equal(roundAt(timeOfRound(r)), r);
  assert.equal(roundAt(timeOfRound(ROUND) + 1), ROUND + 1);
});

test("the public can open a report with the beacon", () => {
  assert.deepEqual(openWithBeacon(make(), BEACON, place).report, report);
});

test("drand's own library decrypts our seal", async () => {
  const seal = make();
  const u = bls.G2.ProjectivePoint.fromHex(seal.u).toRawBytes(true);
  const theirs = await decryptOnG2(BEACON, { U: u, V: seal.v, W: seal.w });
  assert.equal(bytesToHex(theirs), bytesToHex(unlockKey(seal, BEACON).key));
});

test("the team reads it early and can prove the public will too", () => {
  const view = openAsTeam(make(), team.secret, place);
  assert.deepEqual(view.report, report);
  assert.equal(view.notes, "poc");
  assert.ok(view.opensOnTime);
});

test("the team is warned when the public seal is a dud", () => {
  const seal = make();
  seal.v[0]! ^= 1;
  assert.equal(openAsTeam(seal, team.secret, place).opensOnTime, false);
  assert.throws(() => openWithBeacon(seal, BEACON, place), /does not open/);
});

test("a seal is bound to its program, round and recipient", () => {
  const seal = make();
  assert.throws(() => openWithBeacon(seal, BEACON, { ...place, program: 8 }));
  assert.throws(() => openAsTeam(seal, team.secret, { ...place, round: ROUND + 1 }));
  assert.throws(() => openAsTeam(seal, newTeamKey().secret, place));
});

test("a copied seal cannot be read as someone else's report", () => {
  const thief = { ...place, author: "GTHIEF" };
  assert.throws(() => openAsTeam(make(), team.secret, thief));
  assert.throws(() => openWithBeacon(make(), BEACON, thief));
});

test("a lying or dead relay is skipped", async () => {
  const good = JSON.stringify({ signature: bytesToHex(BEACON) });
  const wrong = JSON.stringify({ signature: bytesToHex(bls.G1.ProjectivePoint.BASE.toRawBytes()) });
  const replies: Record<string, () => Response> = {
    dead: () => { throw new Error("offline"); },
    lies: () => new Response(wrong),
    good: () => new Response(good),
  };
  const fetcher = (async (url: string) => replies[url.split("/")[0]!]!()) as typeof fetch;
  const got = await fetchBeacon(ROUND, { relays: ["dead", "lies", "good"], fetcher });
  assert.equal(bytesToHex(got), bytesToHex(BEACON));
  await assert.rejects(fetchBeacon(ROUND, { relays: ["dead", "lies"], fetcher }), /No relay/);
});

test("a future round is refused without asking a relay", async () => {
  await assert.rejects(fetchBeacon(roundAt(Date.now() / 1000 + 600)), /not been published/);
});

test("every finding in a batch has a path of the right length", () => {
  for (const n of [1, 2, 3, 5, 8]) {
    const leaves = Array.from({ length: n }, (_, i) =>
      findingLeaf(1, new Uint8Array(32).fill(i), `finding ${i}`),
    );
    const { root, paths } = merkle(leaves);
    assert.equal(root.length, 32);
    assert.ok(paths.every((p) => p.length <= Math.ceil(Math.log2(n))));
  }
  assert.throws(() => merkle([]));
  assert.equal(u32be(258).join(), "0,0,1,2");
});
