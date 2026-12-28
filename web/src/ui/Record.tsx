import type { Program, Report, TeamRecord } from "dayward";
import { teamRecord } from "dayward";
import { amount } from "../lib/format.ts";

const OUTCOMES = [
  ["accepted", "Accepted and paid", "paid"],
  ["reduced", "Paid at a lower severity", "reduced"],
  ["unprovenDuplicates", "Called a duplicate, not proven", "unproven"],
  ["overruled", "Overruled by the reviewer", "overruled"],
  ["provenDuplicates", "Called a duplicate, proven", "proven"],
  ["repeats", "Same as an earlier report", "repeats"],
  ["declined", "Declined, nothing paid", "declined"],
  ["ignored", "Let the deadline pass", "ignored"],
] as const satisfies readonly (readonly [keyof TeamRecord, string, string])[];

/** A program's outcomes as one bar, with the numbers spelled out below it. */
export function Record({ program, reports, now }: { program: Program; reports: Report[]; now: number }) {
  const record = teamRecord(program, reports, now);
  return (
    <section className="record">
      <h2>How this team treats reports</h2>
      {record.finished === 0 ? (
        <p>No report has reached an outcome yet{record.open > 0 && `, ${record.open} still open`}. There is no record to judge this team by.</p>
      ) : (
        <>
          <div className="record-bar" aria-hidden="true">
            {OUTCOMES.map(([key, , tone]) => record[key] > 0 && <span key={key} className={tone} style={{ flexGrow: record[key] }} />)}
          </div>
          <dl className="record-key">
            {OUTCOMES.map(([key, label, tone]) => (
              <div key={key} className={record[key] ? "" : "none"}>
                <dt><i className={tone} aria-hidden="true" />{label}</dt>
                <dd>{record[key]}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            {amount(record.paid, program.token)} paid to researchers so far{record.open > 0 && `, ${record.open} still open`}.
            Counted from the ledger, so the team cannot edit it. A team could file reports to itself, so read them as well as the numbers.
          </p>
        </>
      )}
    </section>
  );
}

/** One line for tables and the filing page. */
export function recordLine(program: Program, reports: Report[], now: number): string {
  const r = teamRecord(program, reports, now);
  if (!r.finished) return "No outcomes yet";
  const fair = `${r.accepted + r.provenDuplicates} of ${r.finished} paid in full or proven`;
  return [fair, r.repeats && `${r.repeats} repeat${r.repeats === 1 ? "" : "s"}`, r.overruled && `${r.overruled} overruled`].filter(Boolean).join(", ");
}
