import { useEffect, useMemo, useState } from "react";
import type { Report } from "dayward";
import { BigSeal, Countdown, progressOf, ReportTable, sealBytes } from "../ui/Bits.tsx";
import { useChain } from "../lib/chain.ts";
import { setLight } from "../lib/motion.ts";

const PLACEHOLDER = sealBytes({ id: 7, round: 35_213_883n, filed_at: 1_798_000_000n });

export function Home() {
  const { programs, reports, loaded } = useChain();
  useEffect(() => setLight("night"), []);
  const next = useMemo(() => {
    const sealed = reports.filter((r) => Number(r.opens_at) > Date.now() / 1000);
    return sealed.sort((a, b) => Number(a.opens_at - b.opens_at))[0];
  }, [reports]);
  const bytes = useMemo(() => (next ? sealBytes(next) : PLACEHOLDER), [next?.id]);
  const latest = [...reports].reverse().slice(0, 6);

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
              <Countdown to={Number(next.opens_at)} label={`until report ${next.id} opens. The rings line up as it gets closer.`} />
            </a>
          )}
        </div>
      </section>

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
        </ol>
      </section>

      <section className="band split">
        <div>
          <h2>“Thanks, we already knew about this”</h2>
          <p>
            It is the easiest way to turn down a valid report, and the researcher has no way to
            check it. On Dayward the same sentence has to pass three tests.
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
            <p>After the deadline the team publishes the finding next to the report. If it does not, the full bounty goes to the researcher.</p>
          </li>
        </ol>
      </section>

      <Outcomes />

      <section className="band">
        <div className="section-head">
          <h2>Latest reports</h2>
          <a href="/reports">All reports</a>
        </div>
        {loaded || reports.length ? <Latest reports={latest} programs={programs} /> : <p className="muted">Reading the ledger…</p>}
      </section>
    </>
  );
}

const Latest = ({ reports, programs }: { reports: Report[]; programs: ReturnType<typeof useChain>["programs"] }) =>
  reports.length ? <ReportTable reports={reports} programs={programs} /> : <p className="muted">No reports yet. <a href="/file">File the first one</a>.</p>;

const OUTCOMES = {
  accept: {
    label: "Accepts it",
    steps: ["Filed. Bounty held.", "Accepted. Bounty paid at once.", "Report becomes public.", ""],
    result: "The researcher is paid the full tier, and the report still becomes public on the deadline.",
  },
  decline: {
    label: "Declines it",
    steps: ["Filed. Bounty held.", "Declined, with a reason.", "Report becomes public. Appeals open.", ""],
    result: "A contract cannot judge a bug, so a person has to. If the program named a reviewer, the researcher can appeal and the reviewer can order payment. If not, declining costs the team only its public record.",
  },
  duplicate: {
    label: "Says it already knew",
    steps: ["Filed. Bounty held.", "Older log entry cited.", "Report becomes public.", "Prior finding published, or bounty paid."],
    result: "If the team publishes the finding, it keeps the money. If not, the researcher gets the full bounty. The contract cannot tell whether the two bugs match, so both texts are shown together and the researcher can appeal if the program has a reviewer.",
  },
  silence: {
    label: "Says nothing",
    steps: ["Filed. Bounty held.", "Time runs out. Silence fee paid.", "Report becomes public.", ""],
    result: "The researcher gets a small fee that the team set when it started the program. The missed deadline stays on the team's record.",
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
