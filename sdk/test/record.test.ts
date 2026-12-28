import assert from "node:assert/strict";
import { test } from "node:test";
import { Status, type Program, type Report } from "../src/generated/types.ts";
import { teamRecord } from "../src/record.ts";

const program = { id: 1, policy: { prove: 50n } } as unknown as Program;
const report = (status: Status, more: Partial<Report> = {}) =>
  ({ program: 1, status, ack_by: 100n, opens_at: 200n, paid: 0n, ...more }) as Report;
const at = (now: number, ...reports: Report[]) => teamRecord(program, reports, now);

test("each outcome lands in its own column", () => {
  const r = at(
    10,
    report(Status.Accepted, { paid: 7n }),
    report(Status.Declined),
    report(Status.DuplicateProven),
    report(Status.DuplicateUnproven, { paid: 5n }),
    report(Status.Silent, { paid: 1n }),
    report(Status.Filed),
  );
  assert.deepEqual(r, {
    accepted: 1, declined: 1, provenDuplicates: 1, unprovenDuplicates: 1, overruled: 0,
    ignored: 1, open: 1, finished: 5, paid: 13n,
  });
});

test("a missed deadline counts even if nobody has settled it", () => {
  assert.equal(at(100, report(Status.Filed)).ignored, 0);
  assert.equal(at(101, report(Status.Filed)).ignored, 1);
  assert.equal(at(200, report(Status.Acknowledged)).ignored, 0);
  assert.equal(at(201, report(Status.Acknowledged)).ignored, 1);
});

test("an unproven claim counts once its proof is overdue, not before", () => {
  const claimed = report(Status.DuplicateClaimed, { opened_at: 210n });
  assert.equal(at(260, claimed).open, 1);
  assert.equal(at(261, claimed).unprovenDuplicates, 1);
  assert.equal(at(9999, report(Status.DuplicateClaimed)).open, 1);
});

test("other programs and unreadable reports are left out", () => {
  const r = at(10, report(Status.Accepted, { program: 2 }), report(Status.Unopened));
  assert.equal(r.finished + r.open, 0);
});

test("appeals count as overruled only when the reviewer overrules", () => {
  const declined = { grounds: { tag: "Reason", values: [0] }, review_by: 300n } as unknown as Partial<Report>;
  const claimed = { grounds: { tag: "Prior", values: [{}] }, review_by: 300n } as unknown as Partial<Report>;
  assert.equal(at(300, report(Status.Appealed, declined)).open, 1);
  assert.equal(at(301, report(Status.Appealed, declined)).declined, 1);
  assert.equal(at(10, report(Status.AppealWon, declined)).overruled, 1);
  assert.equal(at(10, report(Status.AppealLost, claimed)).provenDuplicates, 1);
  assert.equal(at(10, report(Status.Unreviewed, declined)).declined, 1);
});
