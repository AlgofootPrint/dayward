import { Status, type Program, type Report } from "./generated/types.ts";

/** How a team has treated the reports it received. */
export interface TeamRecord {
  /** Accepted, and paid in full. */
  accepted: number;
  /** Paid at a lower tier than the researcher claimed. */
  reduced: number;
  declined: number;
  /** Declined as the same bug as an earlier report, which is public too. */
  repeats: number;
  /** Called a duplicate, with the older finding published. */
  provenDuplicates: number;
  /** Called a duplicate without publishing the finding in time. */
  unprovenDuplicates: number;
  /** Refused, underpaid or ignored, then made to pay by the reviewer. */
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

/** Nothing about this report is still pending, so it will rarely change again. */
export function isSettled(r: Report): boolean {
  const pending: Status[] = [Status.Filed, Status.Acknowledged, Status.DuplicateClaimed, Status.Appealed];
  return !pending.includes(r.status) && !!r.opened_at && !r.review_by && r.reserved === 0n;
}

/**
 * Counts outcomes for one program from its reports.
 *
 * A missed deadline counts from the moment it passes. Waiting for someone to call
 * `settle` would let a team look better simply because nobody had bothered to.
 * For the same reason a refused report that nobody opened in time is left out, as it
 * will be once settled. That is not the team's doing.
 */
export function teamRecord(program: Program, reports: Report[], now: number): TeamRecord {
  const record: TeamRecord = {
    accepted: 0, reduced: 0, declined: 0, repeats: 0, provenDuplicates: 0, unprovenDuplicates: 0, overruled: 0,
    ignored: 0, open: 0, finished: 0, paid: 0n,
  };
  for (const r of reports) {
    if (r.program !== program.id) continue;
    const outcome = outcomeOf(r, Number(program.policy.prove), now);
    if (outcome === null) continue;
    record[outcome]++;
    if (outcome !== "open") record.finished++;
    record.paid += r.paid;
  }
  return record;
}

/** What the team had done before the appeal. */
function before(r: Report) {
  if (r.grounds.tag === "Prior") return "provenDuplicates";
  if (r.grounds.tag === "Earlier") return "repeats";
  if (r.grounds.tag !== "None") return "declined";
  return r.severity < r.claimed ? "reduced" : "ignored";
}

function outcomeOf(r: Report, prove: number, now: number) {
  const neverOpened = !r.opened_at && now > Number(r.opens_at) + prove;
  switch (r.status) {
    case Status.Unopened:
      return null;
    case Status.Accepted:
      return "accepted";
    case Status.Reduced:
      return "reduced";
    case Status.Declined:
      return neverOpened ? null : before(r);
    case Status.DuplicateProven:
      return neverOpened ? null : "provenDuplicates";
    case Status.DuplicateUnproven:
      return "unprovenDuplicates";
    case Status.DuplicateClaimed: {
      if (neverOpened) return null;
      const due = r.opened_at ? Math.max(Number(r.opened_at), Number(r.opens_at)) + prove : Infinity;
      return now > due ? "unprovenDuplicates" : "open";
    }
    case Status.Appealed:
      return now > Number(r.review_by) ? before(r) : "open";
    case Status.AppealWon:
      return "overruled";
    case Status.AppealLost:
    case Status.Unreviewed:
      return before(r);
    case Status.Filed:
      return now > Number(r.ack_by) ? "ignored" : "open";
    case Status.Acknowledged:
      return now > Number(r.opens_at) ? "ignored" : "open";
    default:
      return "ignored"; // Silent
  }
}
