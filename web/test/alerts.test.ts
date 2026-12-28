import assert from "node:assert/strict";
import { test } from "node:test";
import { Status, type Program, type Report } from "dayward";

const none = { getItem: () => null, setItem() {}, removeItem() {} };
Object.assign(globalThis, { localStorage: none, sessionStorage: none, addEventListener() {} });
const { alertsFor } = await import("../src/lib/alerts.ts");

const DAY = 86_400;
const program = {
  id: 0, name: "Acme", owner: "TEAM", reviewer_agreed: true,
  policy: { reviewer: "JUDGE", prove: BigInt(2 * DAY), appeal: BigInt(2 * DAY) },
} as unknown as Program;
const report = (more: Partial<Report>) =>
  ({
    id: 0, program: 0, reporter: "HUNTER", status: Status.Filed, claimed: 3, filed_at: 0n, ack_by: BigInt(4 * DAY),
    opens_at: BigInt(30 * DAY), opened_at: null, review_by: null, reserved: 5n, stake: 1n, grounds: { tag: "None" }, ...more,
  }) as Report;
const seen = (me: string, r: Report, now: number) => alertsFor(me, [program], [r], now).map((a) => [a.key, a.until]);

test("a new report is the team's to answer, and nobody else's", () => {
  const r = report({});
  assert.deepEqual(seen("TEAM", r, 1), [["0:team:0", 4 * DAY]]);
  for (const other of ["HUNTER", "JUDGE", "STRANGER"]) assert.deepEqual(seen(other, r, 1), []);
});

test("a deadline that gets close is unread again, and gone once it passes", () => {
  const r = report({});
  assert.equal(seen("TEAM", r, 3 * DAY - 1)[0]![0], "0:team:0");
  assert.equal(seen("TEAM", r, 3 * DAY + 1)[0]![0], "0:team:0:soon");
  assert.deepEqual(seen("TEAM", r, 4 * DAY + 1), []);
});

test("the researcher hears the decision, then to open, then to appeal", () => {
  const declined = { status: Status.Declined };
  const appealBy = BigInt(33 * DAY);
  assert.deepEqual(seen("HUNTER", report(declined), DAY), [[`0:researcher:${Status.Declined}`, undefined]]);
  assert.deepEqual(seen("HUNTER", report(declined), 30 * DAY + 1), [[`0:opening:${Status.Declined}`, 32 * DAY]]);
  const opened = report({ ...declined, opened_at: BigInt(31 * DAY), review_by: appealBy });
  assert.deepEqual(seen("HUNTER", opened, 31 * DAY), [[`0:appeal:${Status.Declined}`, 33 * DAY]]);
  assert.deepEqual(seen("HUNTER", opened, 34 * DAY), [[`0:researcher:${Status.Declined}`, undefined]]);
});

test("an appeal goes to the reviewer with a deadline and to the team as news", () => {
  const r = report({ status: Status.Appealed, opened_at: BigInt(30 * DAY), review_by: BigInt(34 * DAY) });
  assert.deepEqual(seen("JUDGE", r, 32 * DAY), [[`0:reviewer:${Status.Appealed}`, 34 * DAY]]);
  assert.deepEqual(seen("TEAM", r, 32 * DAY), [[`0:team:${Status.Appealed}`, undefined]]);
  assert.deepEqual(seen("HUNTER", r, 32 * DAY), []);
});

test("a cited finding has to be published once the report is open", () => {
  const cited = report({ status: Status.DuplicateClaimed });
  assert.deepEqual(seen("TEAM", cited, DAY), []);
  const open = report({ status: Status.DuplicateClaimed, opened_at: BigInt(30 * DAY) });
  assert.deepEqual(seen("TEAM", open, 30 * DAY + 5), [[`0:team:${Status.DuplicateClaimed}`, 32 * DAY]]);
});

test("a reviewer is asked to confirm, and what is due soonest comes first", () => {
  const asked = { ...program, reviewer_agreed: false };
  assert.deepEqual(alertsFor("JUDGE", [asked], [], 0).map((a) => a.href), ["/programs/0"]);
  const list = alertsFor("TEAM", [program], [report({}), report({ id: 1, ack_by: 9n }), report({ id: 2, status: Status.Appealed, review_by: 99n })], 1);
  assert.deepEqual(list.map((a) => a.href), ["/reports/1", "/reports/0", "/reports/2"]);
});
