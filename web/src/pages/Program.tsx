import { useEffect, useRef, useState } from "react";
import { findingLeaf, merkle, randomBytes, type Program } from "dayward";
import { Field, ReportTable } from "../ui/Bits.tsx";
import { Record } from "../ui/Record.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { reader, useChain, useLoad, useNow } from "../lib/chain.ts";
import { amount, parseAmount, SEVERITIES, short, span, when } from "../lib/format.ts";
import { setLight } from "../lib/motion.ts";
import { addFindings, exportVault, importVault, toHex, useVault } from "../lib/vault.ts";

export function ProgramPage({ id }: { id: number }) {
  const { programs, reports, loaded } = useChain();
  const account = useAccount();
  const p = programs[id];
  const now = useNow(5000);
  useEffect(() => setLight("day"), []);
  const logs = useLoad(p ? `${id}:${p.logs}` : null, () => reader.logs(id));
  if (!p) return <div className="page"><h1>{loaded ? "There is no such program" : "Reading the ledger…"}</h1></div>;
  const own = account?.signer.address === p.owner;
  const { policy } = p;
  const mine = reports.filter((r) => r.program === id).reverse();
  const safe = /^https?:\/\//.test(p.url);
  return (
    <div className="page">
      <div className="section-head">
        <div>
          <h1>{p.name}</h1>
          {safe && <a href={p.url} target="_blank" rel="noreferrer nofollow">{p.url.replace(/^https?:\/\//, "")}</a>}
        </div>
        <a className="button" href={`/file/${id}`}>File a report</a>
      </div>
      <dl className="facts">
        <div><dt>Available for bounties</dt><dd>{amount(p.pool, p.token)}</dd></div>
        <div><dt>Held for open reports</dt><dd>{amount(p.reserved, p.token)}</dd></div>
        <div><dt>Response due in</dt><dd>{span(policy.ack)}</dd></div>
        <div><dt>Reports become public after</dt><dd>{span(policy.window)}</dd></div>
      </dl>
      {account && account.signer.address === policy.reviewer && !p.reviewer_agreed && <Agree program={p} />}
      {own && <TeamTools program={p} />}
      <Record program={p} reports={reports} now={now} />
      <Reviewer program={p} />
      <div className="cols">
        <section>
          <h2>Bounties</h2>
          <table className="plain">
            <tbody>
              {SEVERITIES.map((s, i) => <tr key={s}><th scope="row">{s}</th><td className="num">{amount(policy.tiers[i]!, p.token)}</td></tr>)}
              <tr><th scope="row">Silence fee</th><td className="num">{amount(policy.silence, p.token)}</td></tr>
              <tr><th scope="row">Report deposit</th><td className="num">{amount(policy.stake, p.token)}</td></tr>
              <tr><th scope="row">Time to prove a duplicate</th><td className="num">{span(policy.prove)}</td></tr>
            </tbody>
          </table>
        </section>
        <section>
          <h2>Findings log</h2>
          <p className="muted">What the team fixed in advance. Only these entries can support a duplicate claim. An entry may cover several findings.</p>
          {logs.error && <p className="bad">Could not load the log. <button className="link" onClick={logs.retry}>Try again</button></p>}
          {logs.data?.length === 0 && <p>Nothing logged, so this team cannot call any report a duplicate.</p>}
          {!!logs.data?.length && (
            <table className="plain">
              <tbody>
                {logs.data.map((l, i) => <tr key={i}><th scope="row">{when(l.logged_at)}</th><td className="mono">{short(toHex(l.root))}</td></tr>)}
              </tbody>
            </table>
          )}
        </section>
      </div>
      <section>
        <h2>Reports</h2>
        {mine.length ? <ReportTable reports={mine} programs={programs} /> : <p className="muted">No reports yet.</p>}
      </section>
    </div>
  );
}

function Reviewer({ program: p }: { program: Program }) {
  const { reviewer, appeal } = p.policy;
  return (
    <section>
      <h2>If the team refuses</h2>
      {reviewer ? (
        <div className="cols reviewer">
          <div>
            <p>The researcher has {span(appeal)} to appeal to a reviewer, who then has {span(appeal)} to order payment. The bounty stays held until then.</p>
            <p className="muted">The team chose the reviewer, so check who it is.</p>
          </div>
          <div>
            <p className="mono wrap">{reviewer}</p>
            <p className={p.reviewer_agreed ? "good" : "bad"}>{p.reviewer_agreed ? "The reviewer has confirmed the role." : "The reviewer has not confirmed the role yet. If they never answer, refusals stand."}</p>
          </div>
        </div>
      ) : (
        <p>The refusal is final. This team has not named anyone who can overrule it.</p>
      )}
    </section>
  );
}

function Agree({ program: p }: { program: Program }) {
  const { client } = useAccount()!;
  const action = useAction();
  return (
    <section className="panel">
      <h2>This team named you as its reviewer</h2>
      <p>You would decide appeals against its refusals. Your rulings are public and final.</p>
      <div className="actions">
        <button className="button" disabled={action.busy} onClick={() => action.run("Confirming", "Confirmed.", async () => client.agreeToReview(p.id))}>Confirm that I will review</button>
      </div>
      {action.status}
    </section>
  );
}

function TeamTools({ program: p }: { program: Program }) {
  const { client } = useAccount()!;
  const vault = useVault(p.id);
  const action = useAction();
  const [text, setText] = useState("");
  const [sum, setSum] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const texts = text.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);

  const log = (e: React.FormEvent) => {
    e.preventDefault();
    void action.run("Logging", "Logged. The text stays in this browser.", async () => {
      const salts = texts.map(() => randomBytes(32));
      const leaves = texts.map((t, i) => findingLeaf(p.id, salts[i]!, t));
      const { root, paths } = merkle(leaves);
      const receipt = await client.log(p.id, root);
      addFindings(p.id, texts.map((t, i) => ({
        log: receipt.value,
        text: t,
        salt: toHex(salts[i]!),
        leaf: toHex(leaves[i]!),
        path: paths[i]!.map(toHex),
      })));
      setText("");
      return receipt;
    });
  };

  return (
    <section className="panel">
      <h2>Team tools</h2>
      <div className="cols">
        <form onSubmit={log}>
          <Field label="Log what you already know" hint="Leave a blank line between findings. Only one hash goes on-chain, so nobody can see what or how many.">
            {(id, hint) => <textarea id={id} aria-describedby={hint} rows={5} disabled={!vault} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <button className="button" disabled={action.busy || !vault || !texts.length}>
            {texts.length > 1 ? `Log ${texts.length} findings` : "Log finding"}
          </button>
        </form>
        <form onSubmit={(e) => e.preventDefault()}>
          <Field label="Amount in XLM">
            {(id) => <input id={id} inputMode="decimal" value={sum} onChange={(e) => setSum(e.target.value)} />}
          </Field>
          <div className="actions">
            <button className="button" disabled={action.busy || !sum} onClick={() => action.run("Adding funds", "Funds added.", async () => client.fund(p.id, parseAmount(sum)))}>Add to pool</button>
            <button className="button quiet" disabled={action.busy || !sum} onClick={() => action.run("Withdrawing", "Withdrawn.", async () => client.withdraw(p.id, parseAmount(sum)))}>Withdraw</button>
          </div>
          <p className="hint">You can withdraw up to {amount(p.pool, p.token)}. Money held for open reports stays.</p>
        </form>
      </div>
      {action.status}
      <div className="vault">
        {vault ? (
          <>
            <p>This browser holds the key that reads your reports, and {vault.findings.length} logged finding{vault.findings.length === 1 ? "" : "s"}. If you lose them, you cannot read reports early or prove a duplicate.</p>
            <button className="button small quiet" onClick={() => exportVault(vault)}>Save a private backup</button>
          </>
        ) : (
          <>
            <p>This browser does not hold this program's private key. Load the backup file to read reports and prove duplicates.</p>
            <input ref={file} type="file" accept="application/json" hidden onChange={(e) => {
              const chosen = e.target.files?.[0];
              if (chosen) void action.run("Loading", "Backup loaded.", () => importVault(chosen, p.id));
            }} />
            <button className="button small" onClick={() => file.current?.click()}>Load backup</button>
          </>
        )}
      </div>
    </section>
  );
}
