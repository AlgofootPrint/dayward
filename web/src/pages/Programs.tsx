import { useEffect } from "react";
import { useChain, useNow } from "../lib/chain.ts";
import { amount, span } from "../lib/format.ts";
import { setLight } from "../lib/motion.ts";
import { recordLine } from "../ui/Record.tsx";

export function Programs() {
  const { programs, reports, loaded } = useChain();
  const now = useNow(5000);
  useEffect(() => setLight("day"), []);
  return (
    <div className="page">
      <div className="section-head">
        <h1>Programs</h1>
        <a className="button" href="/programs/new">Start a program</a>
      </div>
      <p className="lede">Each program sets its terms once. They cannot change after that, so a report is always judged by what its author read.</p>
      {!loaded && <p className="muted">Reading the ledger…</p>}
      {loaded && !programs.length && <p className="muted">No programs yet.</p>}
      <div className="rows programs">
        {programs.length > 0 && (
          <div className="row head"><span>Program</span><span>Critical bounty</span><span>Available</span><span>Embargo</span><span>Record</span></div>
        )}
        {programs.map((p) => (
          <a className="row" key={p.id} href={`/programs/${p.id}`}>
            <span><strong>{p.name}</strong></span>
            <span className="num">{amount(p.policy.tiers[3]!, p.token)}</span>
            <span className="num">{amount(p.pool, p.token)}</span>
            <span className="num">{span(p.policy.window)}</span>
            <span className="num">{recordLine(p, reports, now)}</span>
          </a>
        ))}
      </div>
    </div>
  );
}
