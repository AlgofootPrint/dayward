import { Status, type Program, type Report } from "./generated/types.ts";

/** How a team has treated the reports it received. */
export interface TeamRecord {
  /** Accepted, and paid at the tier the team chose. */
  accepted: number;
  declined: number;
  /** Called a duplicate, with the older finding published. */
  provenDuplicates: number;
  /** Called a duplicate without publishing the finding in time. */
  unprovenDuplicates: number;
  /** Refused, then made to pay by the reviewer. */
  overruled: number;
  /** Let a deadline pass without deciding. */
  ignored: number;
  /** Still within the team's time. */
  open: number;
  /** Everything the team has decided or let lapse. */
  finished: number;
  /** Total bounties and silence fees, in the program's token. */
  paid: bigint;
}

/**
 * Counts outcomes for one program from its reports.
 *
 * A missed deadline counts from the moment it passes. Waiting for someone to call
 * `settle` would let a team look better simply because nobody had bothered to.
 * Reports that could not be opened are left out: that is the researcher's doing.
 */
export function teamRecord(program: Program, reports: Report[], now: number): TeamRecord {
  const record: TeamRecord = {
    accepted: 0, declined: 0, provenDuplicates: 0, unprovenDuplicates: 0, overruled: 0,
    ignored: 0, open: 0, finished: 0, paid: 0n,
  };
  for (const r of reports) {
    if (r.program !== program.id || r.status === Status.Unopened) continue;
    const outcome = outcomeOf(r, Number(program.policy.prove), now);
    record[outcome]++;
    if (outcome !== "open") record.finished++;
    record.paid += r.paid;
  }
  return record;
}

/** What the team had said before the appeal. */
const refusal = (r: Report) => (r.grounds.tag === "Prior" ? "provenDuplicates" : "declined");

function outcomeOf(r: Report, prove: number, now: number) {
  switch (r.status) {
    case Status.Accepted:
      return "accepted";
    case Status.Declined:
      return "declined";
    case Status.DuplicateProven:
      return "provenDuplicates";
    case Status.DuplicateUnproven:
      return "unprovenDuplicates";
    case Status.DuplicateClaimed: {
      const due = r.opened_at ? Math.max(Number(r.opened_at), Number(r.opens_at)) + prove : Infinity;
      return now > due ? "unprovenDuplicates" : "open";
    }
    case Status.Appealed:
      return now > Number(r.review_by) ? refusal(r) : "open";
    case Status.AppealWon:
      return "overruled";
    case Status.AppealLost:
    case Status.Unreviewed:
      return refusal(r);
    case Status.Filed:
      return now > Number(r.ack_by) ? "ignored" : "open";
    case Status.Acknowledged:
      return now > Number(r.opens_at) ? "ignored" : "open";
    default:
      return "ignored"; // Silent
  }
}
