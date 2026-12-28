import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { findingLeaf, teamPublicKey, hexToBytes, type LogEntry, type Program } from "dayward";

/** Just enough of a browser: storage that several "tabs" share. */
class Memory {
  [key: string]: unknown;
  getItem(key: string) { return Object.hasOwn(this, key) ? (this[key] as string) : null; }
  setItem(key: string, value: string) { this[key] = value; }
  removeItem(key: string) { delete this[key]; }
}
const storage = new Memory();
const announce: (() => void)[] = [];
Object.assign(globalThis, {
  localStorage: storage,
  sessionStorage: new Memory(),
  addEventListener: (type: string, listener: () => void) => type === "storage" && announce.push(listener),
});
const vault = await import("../src/lib/vault.ts");
const { network } = await import("../src/lib/chain.ts");

const at = (program: number) => `dayward:vault:${network.contractId}:${program}`;
const saved = (program: number) => JSON.parse(storage.getItem(at(program))!) as import("../src/lib/vault.ts").Vault;
const programWith = (key: Uint8Array, id = 3) => ({ id, box_key: key }) as Program;
const finding = (text: string) => ({ text, salt: "00", leaf: vault.toHex(findingLeaf(3, new Uint8Array(32), text)), path: [] });
const root = (n: number) => new Uint8Array(32).fill(n);
const entries = (...roots: Uint8Array[]) => roots.map((r) => ({ root: r, at: 1n }) as unknown as LogEntry);
const backup = (data: unknown) => new File([typeof data === "string" ? data : JSON.stringify(data)], "backup.json");

beforeEach(() => {
  for (const key of Object.keys(storage)) delete storage[key];
  announce.forEach((tell) => tell());
});

test("a key made before the page was closed is found again by its program", () => {
  const key = vault.prepareKey();
  vault.claimPending(programWith(vault.prepareKey().public, 9)); // Someone else's comes first.
  vault.claimPending(programWith(key.public));
  assert.deepEqual(hexToBytes(saved(3).teamSecret), key.secret);
  assert.deepEqual(teamPublicKey(hexToBytes(saved(3).teamSecret)), key.public);
});

test("findings are kept only once their entry is on the ledger", () => {
  const p = programWith(vault.prepareKey().public);
  vault.claimPending(p);
  vault.prepareFindings(root(1), [finding("A")]);
  vault.prepareFindings(root(2), [finding("B")]);
  vault.claimPending(p, entries(root(9), root(2)));
  assert.deepEqual(saved(3).findings.map((f) => [f.text, f.log]), [["B", 1]]);
  vault.claimPending(p, entries(root(9), root(2), root(1)));
  vault.claimPending(p, entries(root(9), root(2), root(1)));
  assert.deepEqual(saved(3).findings.map((f) => [f.text, f.log]), [["B", 1], ["A", 2]]);
});

test("another tab's findings are not overwritten", () => {
  const p = programWith(vault.prepareKey().public);
  vault.claimPending(p);
  // Written behind this tab's back, with no storage event delivered yet.
  storage.setItem(at(3), JSON.stringify({ ...saved(3), findings: [{ ...finding("A"), log: 0 }] }));
  vault.prepareFindings(root(2), [finding("B")]);
  vault.claimPending(p, entries(root(1), root(2)));
  assert.deepEqual(saved(3).findings.map((f) => f.text), ["A", "B"]);
});

test("a backup adds to what is here, without doubles", async () => {
  const p = programWith(vault.prepareKey().public);
  vault.claimPending(p);
  const mine = { ...saved(3), findings: [{ ...finding("A"), log: 0 }] };
  storage.setItem(at(3), JSON.stringify(mine));
  const theirs = { ...mine, contract: network.contractId, findings: [...mine.findings, { ...finding("B"), log: 1 }] };
  await vault.importVault(backup(theirs), p);
  assert.deepEqual(saved(3).findings.map((f) => f.text), ["A", "B"]);
});

test("a wrong or damaged backup changes nothing", async () => {
  const p = programWith(vault.prepareKey().public);
  vault.claimPending(p);
  const before = storage.getItem(at(3));
  const good = { ...saved(3), contract: network.contractId };
  const other = vault.toHex(vault.prepareKey().secret);
  await assert.rejects(vault.importVault(backup("{oops"), p), /damaged/);
  await assert.rejects(vault.importVault(backup({ ...good, findings: "x" }), p), /damaged/);
  await assert.rejects(vault.importVault(backup({ ...good, teamSecret: other }), p), /different program/);
  await assert.rejects(vault.importVault(backup({ ...good, contract: "C" }), p), /different program/);
  await assert.rejects(vault.importVault(backup({ ...good, program: 4 }), p), /different program/);
  assert.equal(storage.getItem(at(3)), before);
});

test("a reader file reads, but does not replace or endanger the team's own copy", async () => {
  const p = programWith(vault.prepareKey().public);
  vault.claimPending(p);
  storage.setItem(at(3), JSON.stringify({ ...saved(3), findings: [{ ...finding("A"), log: 0 }] }));
  const full = { ...saved(3), contract: network.contractId };
  const reader = { ...full, findings: [], reader: true };

  // On the team's own browser it changes nothing, and the key cannot be thrown away.
  await vault.importVault(backup(reader), p);
  assert.equal(saved(3).reader, undefined);
  assert.equal(saved(3).findings.length, 1);
  vault.forgetReader(3);
  assert.ok(storage.getItem(at(3)));

  // On a teammate's browser it can be removed, or replaced by the full backup.
  storage.removeItem(at(3));
  await vault.importVault(backup(reader), p);
  assert.equal(saved(3).reader, true);
  await vault.importVault(backup(full), p);
  assert.equal(saved(3).reader, undefined);
  storage.removeItem(at(3));
  await vault.importVault(backup(reader), p);
  vault.forgetReader(3);
  assert.equal(storage.getItem(at(3)), null);
});

test("a key still waiting to be claimed is kept as the team's own", async () => {
  const p = programWith(vault.prepareKey().public);
  vault.claimPending(p);
  const secret = saved(3).teamSecret;
  const own = `dayward:pending-key:${network.contractId}:${vault.toHex(p.box_key)}`;
  storage.setItem(at(3), JSON.stringify({ program: 3, teamSecret: secret, findings: [], reader: true }));
  storage.setItem(own, secret);
  vault.claimPending(p);
  assert.equal(saved(3).reader, undefined);
});
