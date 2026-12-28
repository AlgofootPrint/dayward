import { useEffect, useState } from "react";
import { roundAt, sealReport, timeOfRound } from "dayward";
import { Connect } from "../ui/Shell.tsx";
import { Choice, Field } from "../ui/Bits.tsx";
import { recordLine } from "../ui/Record.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { useChain, useNow } from "../lib/chain.ts";
import { amount, SEVERITIES, span, when } from "../lib/format.ts";
import { setLight } from "../lib/motion.ts";
import { navigate } from "../lib/router.ts";

/** Room for signing and confirmation before the embargo check runs on-chain. */
const HEADROOM = 45;
const EXTRA = [[0, "As soon as allowed"], [7 * 86400, "One week later"], [30 * 86400, "30 days later"]] as const;

export function FileReport({ program: preset }: { program?: number }) {
  const account = useAccount();
  const { programs, reports, loaded } = useChain();
  const action = useAction();
  const now = useNow();
  const [chosen, setChosen] = useState<number | undefined>(preset);
  const [severity, setSeverity] = useState(2);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [notes, setNotes] = useState("");
  const [extra, setExtra] = useState<number>(0);
  useEffect(() => setLight("night"), []);

  // Until someone picks, suggest the program that can pay the most.
  const richest = programs.reduce<number>((best, x) => (x.pool > (programs[best]?.pool ?? -1n) ? x.id : best), 0);
  const p = programs[chosen ?? richest];
  const roundFor = (from: number) => roundAt(from + Number(p!.policy.window) + HEADROOM + extra);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let id = 0;
    void action.run("Sealing and filing", "Filed.", async () => {
      const round = roundFor(Date.now() / 1000);
      const seal = sealReport({
        report: { title: title.trim(), body: body.trim() },
        notes: notes.trim(),
        program: p!.id,
        round,
        teamKey: p!.box_key,
      });
      const receipt = await account!.client.file(p!.id, severity, round, seal);
      id = receipt.value;
      return receipt;
    }).then((ok) => ok && navigate(`/reports/${id}`));
  };

  if (!p) {
    return (
      <div className="page narrow">
        <h1>File a report</h1>
        <p>{loaded ? <>There are no programs yet. <a href="/programs/new">Start one</a>.</> : "Reading the ledger…"}</p>
      </div>
    );
  }
  const tier = p.policy.tiers[severity]!;
  const opens = timeOfRound(roundFor(now));
  return (
    <div className="page">
      <h1>File a report</h1>
      <form className="filing" onSubmit={submit}>
        <div>
          <Field label="Program">
            {(id) => (
              <select id={id} value={p.id} onChange={(e) => setChosen(Number(e.target.value))}>
                {programs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
          </Field>
          <Choice label="Severity" value={severity} options={SEVERITIES.map((s, i) => [i, s] as const)} onChange={setSeverity} />
          <Field label="Title">
            {(id) => <input id={id} required maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label="Report" hint="Becomes public on the deadline. Explain the problem and how to fix it.">
            {(id, hint) => <textarea id={id} aria-describedby={hint} required rows={9} maxLength={9000} value={body} onChange={(e) => setBody(e.target.value)} />}
          </Field>
          <Field label="Private notes for the team" hint="Never published. Put working exploit code here.">
            {(id, hint) => <textarea id={id} aria-describedby={hint} rows={4} maxLength={9000} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
          <Choice label="Becomes public" value={extra} options={EXTRA} onChange={setExtra} />
        </div>
        <aside className="summary" aria-label="What happens when you file">
          <p className="muted">Becomes public</p>
          <p className="big-number">{when(opens)}</p>
          <p>Nobody can move this date or take the report back, including you.</p>
          <dl>
            <div><dt>Bounty held for you</dt><dd>{amount(tier < p.pool ? tier : p.pool, p.token)}</dd></div>
            <div><dt>Your deposit</dt><dd>{amount(p.policy.stake, p.token)}</dd></div>
            <div><dt>Team must respond in</dt><dd>{span(p.policy.ack)}</dd></div>
            <div><dt>If the team refuses</dt><dd>{!p.policy.reviewer ? "No appeal" : p.reviewer_agreed ? "You can appeal" : "Reviewer not confirmed"}</dd></div>
            <div><dt>Team's record</dt><dd><a href={`/programs/${p.id}`}>{recordLine(p, reports, now)}</a></dd></div>
          </dl>
          {p.pool < tier && <p className="warn">The pool does not cover a full {SEVERITIES[severity]!.toLowerCase()} bounty right now. You can still file.</p>}
          {account ? <button className="button" disabled={action.busy}>Seal and file</button> : <Connect />}
          {action.status}
          <p className="hint">Your text is encrypted in this browser before anything is sent.</p>
        </aside>
      </form>
    </div>
  );
}
