import { useMemo, useState } from "react";
import type { Program, Report } from "dayward";
import { BigSeal, Countdown, LoadingRows, progressOf, ReportTable, sealBytes } from "../ui/Bits.tsx";
import { SealMark } from "../ui/SealMark.tsx";
import { useChain, useNow } from "../lib/chain.ts";
import { brief, isTestRun, when } from "../lib/format.ts";

const PLACEHOLDER = sealBytes({ id: 7, round: 35_213_883n, filed_at: 1_798_000_000n });

export function Home() {
  const { programs, reports, loaded } = useChain();
  // Test runs come and go within minutes. They stay on the reports page.
  const shown = useMemo(() => reports.filter((r) => !isTestRun(programs[r.program])), [reports, programs]);
  const sealed = shown
    .filter((r) => Number(r.opens_at) > Date.now() / 1000)
    .sort((a, b) => Number(a.opens_at - b.opens_at));
  const next = sealed[0];
  const bytes = useMemo(() => (next ? sealBytes(next) : PLACEHOLDER), [next?.id]);
  const latest = [...shown].reverse().slice(0, 6);

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <h1>Bug reports with a deadline nobody can move</h1>
          <p className="lede">
            The team reads your report today. Everyone else reads it on a date fixed when you file,
            whatever the team says about it.
          </p>
          <div className="actions">
            <a className="button" href="/file">File a report</a>
            <a className="button quiet" href="/proof">Watch a live dispute</a>
          </div>
        </div>
        <div className="hero-seal">
          <BigSeal bytes={bytes} progress={() => (next ? progressOf(next, Date.now() / 1000) : 0.4)} />
          {next && (
            <a className="hero-caption" href={`/reports/${next.id}`}>
              <Countdown to={Number(next.opens_at)} label={`until the next report opens, sent to ${programs[next.program]?.name}. The rings line up as it gets closer.`} />
            </a>
          )}
        </div>
      </section>

      {sealed.length > 1 && <Horizon reports={sealed.slice(0, 6)} programs={programs} />}

      <section className="band split">
        <div>
          <h2>The report comes out either way</h2>
          <p>
            A team can decline a report, stall it or ignore it. It cannot keep the report from
            being read.
          </p>
        </div>
        <ol className="tests">
          <li>
            <h3>The public cannot open it early</h3>
            <p>The key does not exist yet. A public network called drand publishes it on the date you chose.</p>
          </li>
          <li>
            <h3>Nobody can hold it back</h3>
            <p>The sealed report is already on the ledger. Once the key is out, anyone can open it.</p>
          </li>
          <li>
            <h3>Nobody can change the rules</h3>
            <p>The contract has no owner and cannot be updated, not even by us.</p>
          </li>
          <li>
            <h3>The contract checks the key itself</h3>
            <p>Stellar can verify drand's signatures inside a contract, so no server of ours decides when a report opens or who gets paid.</p>
          </li>
        </ol>
      </section>

      <section className="band split">
        <div>
          <h2>“Thanks, we already knew about this”</h2>
          <p>
            It is the easiest way to turn down a valid report, and the researcher has no way to
            check it. On Dayward the same sentence has to pass three tests.
          </p>
          <p>
            Passing them does not prove the two bugs are the same. That is for people to judge, which
            is why both texts are published and a reviewer can overrule the team.
          </p>
        </div>
        <ol className="tests">
          <li>
            <h3>It was written down first</h3>
            <p>Teams log a hash of each issue they find. A duplicate claim must cite an entry with an earlier ledger time than the report.</p>
          </li>
          <li>
            <h3>It is really in the log</h3>
            <p>The cited finding has to match the hash. The contract checks this before it accepts the claim.</p>
          </li>
          <li>
            <h3>Everyone gets to read it</h3>
            <p>After the deadline the team publishes the finding next to the report. If it does not, the bounty held goes to the researcher once the report has been opened on-chain.</p>
          </li>
        </ol>
      </section>

      <section className="band split">
        <div>
          <h2>Why would a team agree to this?</h2>
          <p>Because today an honest team cannot show that it is honest. This lets it.</p>
          <p>
            The price is a deadline. If the bug is not fixed in time, the report still comes out. Teams
            choose the time they need, up to 120 days. If yours could not ship a fix in that time, do not
            use Dayward.
          </p>
        </div>
        <ol className="tests">
          <li>
            <h3>Prove what you already knew</h3>
            <p>Log your open issues as one hash, for example the day an audit ends. It reveals nothing, and it can show later what you had written down, and when.</p>
          </li>
          <li>
            <h3>Show the money is there</h3>
            <p>The bounty pool is on the ledger, so researchers can see you are able to pay before they send you anything.</p>
          </li>
          <li>
            <h3>Earn a record nobody can edit</h3>
            <p>Every outcome is counted from the ledger. A team that stalls or underpays cannot hide it, and a team that is fair can point to it.</p>
          </li>
        </ol>
      </section>

      <Outcomes />

      <section className="band">
        <div className="section-head">
          <h2>Latest reports</h2>
          <a href="/reports">All reports</a>
        </div>
        {loaded ? <Latest reports={latest} programs={programs} /> : <LoadingRows count={6} />}
      </section>
    </>
  );
}

/** Sealed reports at their deadlines, soonest first, on a scale that favours soon. */
function Horizon({ reports, programs }: { reports: Report[]; programs: Program[] }) {
  const now = useNow(30_000);
  const wait = (r: Report) => Math.max(0, Number(r.opens_at) - now);
  const last = wait(reports.at(-1)!) || 1;
  const spots = reports.map((r) => 9 + 84 * Math.sqrt(wait(r) / last));
  // Push neighbours apart, then back inside the right edge.
  spots.forEach((at, i) => (spots[i] = Math.max(at, (spots[i - 1] ?? 0) + 11)));
  for (let i = spots.length - 1; i >= 0; i--) spots[i] = Math.min(spots[i]!, (spots[i + 1] ?? 106) - 11);
  return (
    <section className="band horizon">
      <h2>Opening next</h2>
      <ol>
        <li className="now" aria-hidden="true"><span>Now</span></li>
        {reports.map((r, i) => {
          const name = programs[r.program]?.name ?? `Program ${r.program}`;
          return (
            <li key={r.id} style={{ "--at": `${spots[i]}%` } as React.CSSProperties}>
              <a href={`/reports/${r.id}`} aria-label={`Report ${r.id} to ${name}, opens ${when(r.opens_at)}`}>
                <SealMark bytes={sealBytes(r)} progress={progressOf(r, now)} size={56} />
                <strong>{brief(wait(r))}</strong>
                <small>{name.replace(/\s*\(.*\)$/, "")}</small>
              </a>
            </li>
          );
        })}
      </ol>
      <p className="hint">Every report here is really sealed: the public cannot open it before its date. Programs marked “demo” are fictional.</p>
    </section>
  );
}

const Latest = ({ reports, programs }: { reports: Report[]; programs: Program[] }) =>
  reports.length ? <ReportTable reports={reports} programs={programs} /> : <p className="muted">No reports yet. <a href="/file">File the first one</a>.</p>;

const OUTCOMES = {
  accept: {
    label: "Accepts it",
    steps: ["Filed. Bounty held.", "Accepted. Bounty paid at once.", "Report becomes public.", ""],
    result: "The researcher is paid the full tier, and the report still becomes public on the deadline. If the team pays a lower tier than claimed, the researcher can appeal the difference when the program has a reviewer.",
  },
  decline: {
    label: "Declines it",
    steps: ["Filed. Bounty held.", "Declined, with a reason.", "Report becomes public. Appeals open.", ""],
    result: "A contract cannot judge a bug, so a person has to. If the program named a reviewer, the researcher can appeal and the reviewer can order payment. If not, declining costs the team only its public record.",
  },
  duplicate: {
    label: "Says it already knew",
    steps: ["Filed. Bounty held.", "Older log entry cited.", "Report becomes public.", "Prior finding published, or bounty paid."],
    result: "If the team publishes the finding, it keeps the money. If not, the researcher gets the bounty held. The contract cannot tell whether the two bugs match, so both texts are shown together and the researcher can appeal if the program has a reviewer.",
  },
  silence: {
    label: "Says nothing",
    steps: ["Filed. Bounty held.", "Time runs out. Silence fee paid.", "Report becomes public.", ""],
    result: "The researcher gets a small fee at once. If the program named a reviewer, the rest stays held and the researcher can appeal for it. The missed deadline stays on the team's record.",
  },
} as const;
const STAGES = ["Day 0", "Response due", "Deadline", "Proof due"];

function Outcomes() {
  const [pick, setPick] = useState<keyof typeof OUTCOMES>("decline");
  const current = OUTCOMES[pick];
  return (
    <section className="band">
      <h2>What each answer costs the team</h2>
      <div className="tabs" role="group" aria-label="What the team does">
        {Object.entries(OUTCOMES).map(([key, o]) => (
          <button key={key} aria-pressed={key === pick} onClick={() => setPick(key as typeof pick)}>{o.label}</button>
        ))}
      </div>
      <ol className="track" key={pick}>
        {STAGES.map((stage, i) => (
          <li key={stage} className={current.steps[i] ? "on" : "off"} style={{ "--i": i } as React.CSSProperties}>
            <span className="track-dot" />
            <strong>{stage}</strong>
            <span>{current.steps[i] || "Not needed"}</span>
          </li>
        ))}
      </ol>
      <p className="lede" aria-live="polite">{current.result}</p>
    </section>
  );
}
