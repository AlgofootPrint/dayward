import { useEffect, useRef, useState } from "react";
import { explorer, runDispute, Status, type Step } from "dayward";
import { TxLink } from "../lib/action.tsx";
import { network, refresh, useChain, useNow } from "../lib/chain.ts";
import { isTestRun, when } from "../lib/format.ts";

const WHO = { team: "Team", researcher: "Researcher", reviewer: "Reviewer", anyone: "Anyone" } as const;
const REPO = "https://github.com/AlgofootPrint/dayward";

export function Proof() {
  return (
    <div className="page">
      <h1>Check it yourself</h1>
      <p className="lede">
        Play a full dispute on testnet, right here. A team gets a critical report and tries
        to get out of paying. Nothing is recorded in advance: each step is sent to the contract while you watch.
      </p>
      <LiveRun />

      <section>
        <h2>What the contract enforces</h2>
        <table className="plain claims">
          <thead><tr><th>Claim</th><th>How it is enforced</th><th>Where to look</th></tr></thead>
          <tbody>
            <tr><td>Nobody can open a report here before its deadline</td><td>The contract verifies drand's BLS signature for that exact round</td><td><code>drand.rs</code>, <code>verify_beacon</code></td></tr>
            <tr><td>Only the real key opens a report</td><td>It recomputes the seal's G2 point from the submitted key</td><td><code>drand.rs</code>, <code>opens_seal</code></td></tr>
            <tr><td>Prior knowledge cannot be backdated</td><td>The cited log entry must have an earlier ledger time than the report</td><td><code>lib.rs</code>, <code>claim_duplicate</code></td></tr>
            <tr><td>A held bounty cannot be withdrawn</td><td>It leaves the free pool in the same transaction that files the report</td><td><code>lib.rs</code>, <code>file</code></td></tr>
            <tr><td>Refusing, underpaying or ignoring a report can be overruled</td><td>If the program names a reviewer, the bounty stays held while the researcher appeals</td><td><code>lib.rs</code>, <code>appeal</code> and <code>rule</code></td></tr>
            <tr><td>A small payment cannot end an appeal</td><td>After a refusal, a team can only accept at the severity claimed</td><td><code>lib.rs</code>, <code>accept</code></td></tr>
            <tr><td>The rules cannot change</td><td>The contract has no admin and no upgrade function</td><td>The function list on <a href={explorer.contract(network.contractId)} target="_blank" rel="noreferrer">Stellar Expert</a></td></tr>
          </tbody>
        </table>
      </section>

      <div className="cols">
        <section>
          <h2>From your own machine</h2>
          <pre className="sheet code">{`git clone ${REPO}\ncd dayward\nnpm install\nnpm run verify`}</pre>
          <p>Runs the same dispute from your terminal and prints a link for each transaction. No keys or setup needed.</p>
        </section>
        <section>
          <h2>What it does not do</h2>
          <ul>
            <li>Appeals only exist if the team named a reviewer, and are only as fair as that person. Without one, refusing or underpaying costs the team only its public record.</li>
            <li>It does not judge whether a bug is real, or whether two findings are the same. It makes both texts public so people can.</li>
            <li>A team can still read a report and quietly fix the bug. The report comes out anyway.</li>
            <li>It cannot hold a report back. If a bug is not fixed by the deadline, it becomes public anyway.</li>
            <li>The program, severity and time of a report are public as soon as it is filed.</li>
            <li>If drand stopped for good, sealed reports would stay sealed to the public.</li>
            <li>The team can leak a report early. The seal only stops everyone else.</li>
            <li>The contract has not been audited and runs on testnet only.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function LiveRun() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [state, setState] = useState<"idle" | "running" | "passed" | "failed">("idle");
  const [error, setError] = useState("");
  const live = useRef(true);
  const now = useNow();
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);

  const start = async () => {
    setSteps([]);
    setState("running");
    try {
      for await (const step of runDispute(network)) {
        if (!live.current) return;
        setSteps((s) => [...s.filter((x) => x.kind !== "waiting"), step]);
      }
      setState("passed");
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("failed");
    }
  };

  const refused = steps.filter((s) => s.kind === "refused").length;
  const report = steps.find((s) => s.report !== undefined)?.report;
  const waiting = steps.at(-1)?.kind === "waiting";
  const { programs, reports } = useChain();
  const earlier = reports.findLast((r) => r.status === Status.AppealWon && isTestRun(programs[r.program]));
  const latest = steps.findLast((s) => s.kind !== "waiting");
  return (
    <section className="live">
      <div className="live-head">
        <button className="button" disabled={state === "running"} onClick={start}>
          {state === "idle" ? "Start the dispute" : state === "running" ? "Running…" : "Run it again"}
        </button>
        <p className="muted">
          {state === "idle" && "Takes about two minutes. Uses three throwaway accounts, so you do not need a wallet."}
          {state === "running" && "Keep this page open until it finishes."}
          {state === "passed" && <>Done. {refused} attempts refused. The unfair refusal was overruled and the bounty paid in full. <a href={`/reports/${report}`}>Read report {report}</a></>}
        </p>
      </div>
      {state === "idle" && earlier && (
        <p>No time to wait? <a href={`/reports/${earlier.id}`}>Read report {earlier.id}</a>, the last run that finished, {when(earlier.opened_at ?? earlier.opens_at)}.</p>
      )}
      <p className="unseen" role="status">{latest && `${WHO[latest.who]}: ${latest.title}${latest.kind === "refused" ? ". Refused" : ""}`}</p>
      {state === "failed" && <p className="notice bad" role="alert">The run stopped. {error}</p>}
      {steps.length > 0 && (
        <ol className="steps">
          {steps.map((s, i) => (
            <li key={i} className={s.kind}>
              <span className="who">{WHO[s.who]}</span>
              <div>
                <strong>{s.title}</strong>
                <p>{s.kind === "refused" && <span className="badge bad">Refused</span>} {s.kind === "waiting" ? `${Math.max(0, Math.ceil(s.until! - now))} seconds left` : s.detail}</p>
              </div>
              {s.hash && <TxLink hash={s.hash} />}
            </li>
          ))}
          {state === "running" && !waiting && <li className="pending"><span className="who" /><div><strong>Waiting for the next ledger…</strong></div></li>}
        </ol>
      )}
    </section>
  );
}
