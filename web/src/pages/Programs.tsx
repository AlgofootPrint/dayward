import { useState } from "react";
import { useChain, useNow } from "../lib/chain.ts";
import { amount, isTestRun, span } from "../lib/format.ts";
import { LoadingRows } from "../ui/Bits.tsx";
import { recordLine } from "../ui/Record.tsx";

export function Programs() {
  const { programs, reports, loaded } = useChain();
  const now = useNow(5000);
  const [tests, setTests] = useState(false);
  const hidden = programs.filter(isTestRun).length;
  const shown = programs.filter((p) => tests || !isTestRun(p));
  return (
    <div className="page">
      <div className="section-head">
        <h1>Programs</h1>
        <a className="button" href="/programs/new">Start a program</a>
      </div>
      <p className="lede">Each program sets its terms once. They cannot change after that, so a report is always judged by what its author read.</p>
      {!loaded && <LoadingRows />}
      {loaded && !shown.length && <p className="muted">No programs yet.</p>}
      {shown.length > 0 && (
        <div className="rows programs" role="table" aria-label="Programs">
          <div className="row head" role="row">
            {["Program", "Critical bounty", "Available", "Time to fix", "Record"].map((h) => <span key={h} role="columnheader">{h}</span>)}
          </div>
          {shown.map((p) => (
            <div className="row" role="row" key={p.id}>
              <span role="cell"><a className="row-link" href={`/programs/${p.id}`}><strong>{p.name}</strong></a></span>
              <span role="cell" className="num" data-label="Critical">{amount(p.policy.tiers[3]!, p.token)}</span>
              <span role="cell" className="num" data-label="Available">{amount(p.pool, p.token)}</span>
              <span role="cell" className="num" data-label="Time to fix">{span(p.policy.window)}</span>
              <span role="cell" className="num" data-label="Record">{recordLine(p, reports, now)}</span>
            </div>
          ))}
        </div>
      )}
      {hidden > 0 && (
        <p><button className="link" onClick={() => setTests(!tests)}>{tests ? "Hide test runs" : `Show ${hidden} test run${hidden === 1 ? "" : "s"}`}</button></p>
      )}
    </div>
  );
}
