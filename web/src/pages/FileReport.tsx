import { useEffect, useState } from "react";
import { MAX_BYTES, notesSize, reportSize, roundAt, sealReport, timeOfRound, Unconfirmed, type Program } from "dayward";
import { Connect } from "../ui/Shell.tsx";
import { Choice, Field, Loading } from "../ui/Bits.tsx";
import { recordLine } from "../ui/Record.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { useChain, useNow } from "../lib/chain.ts";
import { amount, isTestRun, SEVERITIES, span, timeToReturn, when } from "../lib/format.ts";
import { clearDraft, dropCopy, loadDraft, saveCopy, saveDraft } from "../lib/drafts.ts";
import { navigate } from "../lib/router.ts";

/** Room for signing and confirmation before the embargo check runs on-chain. */
const HEADROOM = 45;

/** Says how much room is left, but only once it is getting short. */
function Room({ used }: { used: number }) {
  if (used < MAX_BYTES * 0.8) return null;
  const left = MAX_BYTES - used;
  return <p className={left < 0 ? "hint bad" : "hint"} role="status">{left < 0 ? `Too long by ${-left} bytes.` : `${left} bytes left.`}</p>;
}

export function FileReport({ program: preset }: { program?: number }) {
  const account = useAccount();
  const { programs, reports, loaded } = useChain();
  const action = useAction();
  const now = useNow();
  const [chosen, setChosen] = useState<number | undefined>(preset);
  const [severity, setSeverity] = useState<number | undefined>();
  const [{ title, body, notes }, setDraft] = useState(loadDraft);
  const edit = (change: { title?: string; body?: string; notes?: string }) => setDraft((d) => ({ ...d, ...change }));
  useEffect(() => saveDraft({ title, body, notes }), [title, body, notes]);

  // Never picked for them: the report is encrypted to whoever is chosen here.
  const p = chosen === undefined ? undefined : programs[chosen];
  const report = { title: title.trim(), body: body.trim() };
  const tooLong = reportSize(report) > MAX_BYTES || notesSize(notes.trim()) > MAX_BYTES;
  const blank = !report.title || !report.body;
  const roundFor = (from: number) => roundAt(from + Number(p!.policy.window) + HEADROOM);

  const held = (to: Program) => {
    const tier = to.policy.tiers[severity!]!;
    return tier < to.pool ? tier : to.pool;
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!p || !account || severity === undefined || blank) return;
    const to = p;
    const { client, signer } = account;
    let id = 0;
    void action.run("Sealing and filing", "Filed.", async () => {
      const round = roundFor(Date.now() / 1000);
      const seal = sealReport({
        report,
        notes: notes.trim(),
        program: to.id,
        round,
        author: signer.address,
        teamKey: to.box_key,
      });
      saveCopy(seal, { ...report, notes: notes.trim() });
      try {
        const receipt = await client.file(to.id, severity, round, seal, held(to));
        id = receipt.value;
        clearDraft();
        return receipt;
      } catch (e) {
        if (!(e instanceof Unconfirmed)) dropCopy(seal);
        throw e;
      }
    }).then((ok) => ok && navigate(`/reports/${id}`));
  };

  if (!loaded) return <Loading />;
  const listed = programs.filter((x) => !isTestRun(x) || x.id === chosen || x.owner === account?.signer.address);
  return (
    <div className="page">
      <h1>File a report</h1>
      {chosen !== undefined && !p && <p className="notice bad">There is no program {chosen}. Choose one from the list.</p>}
      <form className="filing" onSubmit={submit}>
        <div>
          <Field label="Program" hint={p ? undefined : <>Only this team will be able to read your report before the deadline. Not listed? <a href="/programs/new">Start a program</a>.</>}>
            {(id, hint) => (
              <select id={id} aria-describedby={p ? undefined : hint} required value={chosen ?? ""} onChange={(e) => setChosen(Number(e.target.value))}>
                <option value="" disabled>Choose a program</option>
                {listed.map((x) => <option key={x.id} value={x.id}>{x.name}{isTestRun(x) && ` no. ${x.id}`}</option>)}
              </select>
            )}
          </Field>
          <Choice label="Severity" value={severity} options={SEVERITIES.map((s, i) => [i, s] as const)} onChange={setSeverity} />
          <Field label="Title">
            {(id) => <input id={id} required maxLength={140} value={title} onChange={(e) => edit({ title: e.target.value })} />}
          </Field>
          <Field label="Report" hint="Becomes public on the deadline. Explain the problem and how to fix it.">
            {(id, hint) => <textarea id={id} aria-describedby={hint} required rows={9} value={body} onChange={(e) => edit({ body: e.target.value })} />}
          </Field>
          <Room used={reportSize(report)} />
          <Field label="Private notes for the team" hint="Never published. Put working exploit code here.">
            {(id, hint) => <textarea id={id} aria-describedby={hint} rows={4} value={notes} onChange={(e) => edit({ notes: e.target.value })} />}
          </Field>
          <Room used={notesSize(notes.trim())} />
        </div>
        <aside className="summary" aria-label="What happens when you file">
          {p ? (
            <>
              <p className="muted">Becomes public</p>
              <p className="big-number">{when(timeOfRound(roundFor(now)))}</p>
              <p>Nobody can move this date or take the report back, including you.</p>
              <dl>
                <div><dt>Bounty held for you</dt><dd>{severity === undefined ? "Pick a severity" : amount(held(p), p.token)}</dd></div>
                <div><dt>Your deposit</dt><dd>{amount(p.policy.stake, p.token)}</dd></div>
                <div><dt>Team must respond in</dt><dd>{span(p.policy.ack)}</dd></div>
                <div><dt>If you disagree with the team</dt><dd>{!p.policy.reviewer ? "No appeal" : p.reviewer_agreed ? "You can appeal" : "Reviewer not confirmed"}</dd></div>
                <div><dt>Team's record</dt><dd><a href={`/programs/${p.id}`}>{recordLine(p, reports, now)}</a></dd></div>
              </dl>
              {severity !== undefined && p.pool < p.policy.tiers[severity]! && <p className="warn">The pool does not cover a full {SEVERITIES[severity]!.toLowerCase()} bounty right now. You can still file.</p>}
              {Number(p.policy.prove) < 3600 && <p className="hint">This program uses very short time limits. It is meant for trying things out.</p>}
              <p className="hint">The program, severity and filing time are public straight away. Come back within {span(timeToReturn(p.policy))} after the date above, to open the report if nobody has and to appeal if you disagree. If you miss it, you can lose the bounty and deposit.</p>
              {account ? <button className="button" disabled={action.busy || tooLong || blank}>Seal and file</button> : <Connect />}
            </>
          ) : <p className="muted">Choose a program to see its terms: what it pays, when your report becomes public and whether you can appeal.</p>}
          {action.status}
          {blank && <p className="hint">Add both a title and a report before you file.</p>}
          <p className="hint">Your text is encrypted in this browser before anything is sent. A readable copy stays here so you can look it up, so do not file from a shared computer.</p>
        </aside>
      </form>
    </div>
  );
}
