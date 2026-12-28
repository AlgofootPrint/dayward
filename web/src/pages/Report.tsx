import { useMemo, useRef, useState } from "react";
import {
  CHAIN,
  decryptReport,
  explorer,
  fetchBeacon,
  hexToBytes,
  openAsTeam,
  openWithBeacon,
  placeOf,
  RELAYS,
  Status,
  type Program,
  type Report,
  type ReportText,
  type Seal,
} from "dayward";
import { Badge, BigSeal, Choice, Confirm, Countdown, Field, Loading, progressOf, sealBytes, Unseal } from "../ui/Bits.tsx";
import { Connect } from "../ui/Shell.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { network, reader, useChain, useLoad, useNow } from "../lib/chain.ts";
import { download, downloadReminder, loadCopy } from "../lib/drafts.ts";
import { amount, clock, nextDeadline, plain, REASONS, SEVERITIES, short, timeToReturn, when, whenExact } from "../lib/format.ts";
import { holdsKeyOf, toHex, useVault } from "../lib/vault.ts";

export function ReportPage({ id }: { id: number }) {
  const { programs, reports, loaded } = useChain();
  const r = reports[id];
  const p = r && programs[r.program];
  const seal = useLoad(r ? `seal:${id}` : null, () => reader.seal(id));
  if (!r || !p) {
    return loaded ? <div className="page"><h1>There is no such report</h1></div> : <Loading />;
  }
  if (seal.error) {
    return <div className="page"><h1>Could not load this report</h1><button className="button" onClick={seal.retry}>Try again</button></div>;
  }
  return <Loaded report={r} program={p} seal={seal.data} />;
}

/** Everyone's route to the text: the on-chain key, or drand's signature. */
function usePublicText(r: Report, seal: Seal | undefined, due: boolean) {
  const state = !seal ? null : r.key ? `key:${r.id}` : due ? `beacon:${r.id}` : null;
  return useLoad(state, async (): Promise<ReportText> => {
    if (r.key) return decryptReport(seal!, r.key, placeOf(r));
    return openWithBeacon(seal!, await fetchBeacon(Number(r.round)), placeOf(r)).report;
  });
}

function Loaded({ report: r, program: p, seal }: { report: Report; program: Program; seal?: Seal }) {
  const now = useNow();
  const vault = useVault(p.id);
  const account = useAccount();
  const opensAt = Number(r.opens_at);
  const due = now > opensAt + 1;
  const pub = usePublicText(r, seal, due);
  const isPublic = pub.data !== undefined;
  const latest = useRef({ r, isPublic });
  latest.current = { r, isPublic };

  const team = useMemo(() => {
    if (!seal || !vault) return undefined;
    try {
      return openAsTeam(seal, hexToBytes(vault.teamSecret), placeOf(r));
    } catch {
      return undefined;
    }
  }, [seal, vault, r.id]);

  const bytes = useMemo(() => sealBytes(r), [r.id]);
  const cipher = useMemo(() => (seal ? toHex(seal.ciphertext).slice(0, 1400) : ""), [seal]);
  const mine = useMemo(() => (seal && account?.signer.address === r.reporter ? loadCopy(seal) : undefined), [seal, account, r.reporter]);
  const readable = pub.data ?? team?.report ?? mine;
  const progress = () => {
    const { r, isPublic } = latest.current;
    return isPublic ? 1 : Math.min(0.99, progressOf(r, Date.now() / 1000));
  };

  return (
    <div className="page report">
      <div className="report-head">
        <div>
          <p className="muted"><a href={`/programs/${p.id}`}>{p.name}</a> / Report {r.id}</p>
          <h1 className={isPublic ? "open" : "sealed"}>
            {isPublic ? plain(pub.data!.title.trim()) || "(no title)" : due ? "The deadline has passed" : "Sealed"}
          </h1>
          <p className="report-tags"><span className="severity">{SEVERITIES[r.claimed]}</span><Badge report={r} /></p>
          {appealResult(r, p) && <p>{appealResult(r, p)}</p>}
          {!due && <Countdown to={opensAt} label={`Becomes public ${when(r.opens_at)}`} />}
          {due && !isPublic && !pub.error && <p>Fetching drand's signature for round {String(r.round)}…</p>}
          {pub.error && (
            <div className="notice bad">
              <p>This report could not be opened. {pub.error}</p>
              <button className="button small quiet" onClick={pub.retry}>Try again</button>
            </div>
          )}
        </div>
        <div><BigSeal bytes={bytes} progress={progress} /></div>
      </div>

      <div className="report-body">
        <article className="sheet">
          <p className="unseen" role="status">{isPublic ? "This report is public." : ""}</p>
          {vault && seal && !team && !isPublic && (
            <div className="notice bad">
              {holdsKeyOf(vault, p)
                ? "Your copy of this report could not be read. The researcher's app sealed it wrongly, or it was copied from someone else. You still have to answer in time."
                : "The key in this browser does not belong to this program. Load the right backup on the program page."}
            </div>
          )}
          {team && !isPublic && (
            <div className={team.opensOnTime ? "notice good" : "notice bad"}>
              {team.opensOnTime
                ? "Only your team can read this now. We rebuilt the public seal from your copy, and it matches: everyone will read this same text on the deadline."
                : "Warning: the public seal does not match your copy. This report will not open on its deadline."}
            </div>
          )}
          {mine && !team && !isPublic && (
            <div className="notice good">
              Only you and the team can read this now. This is the copy kept in this browser.{" "}
              <button className="link" onClick={() => download(`dayward-report-${r.id}-private.txt`, "text/plain", `${mine.title}\n\n${mine.body}\n\nPrivate notes\n${mine.notes}`)}>Save it as a file</button>
            </div>
          )}
          {readable && !isPublic && <h2>{plain(readable.title)}</h2>}
          {!readable && <p className="muted">This is all the public can see until the deadline.</p>}
          <Unseal cipher={cipher} text={readable ? plain(readable.body).trim() || "(empty report)" : null} />
          {team?.notes && (<><h3>Private notes for the team</h3><pre className="plain">{plain(team.notes)}</pre></>)}
        </article>
        <aside className="side">
          <Money r={r} p={p} />
          <Actions r={r} p={p} now={now} due={due} seal={seal} isPublic={isPublic} />
        </aside>
      </div>

      <Prior r={r} />
      <History r={r} p={p} />
      {seal && <Evidence r={r} seal={seal} />}
    </div>
  );
}

/** How an appeal ended, in one sentence. */
function appealResult(r: Report, p: Program): string | null {
  if (r.status === Status.AppealWon) return `The researcher appealed and the reviewer overruled the team. ${amount(r.paid, p.token)} paid in total.`;
  if (r.status === Status.AppealLost) return "The researcher appealed and the reviewer sided with the team.";
  if (r.status === Status.Unreviewed) return "The researcher appealed, but the reviewer never answered. The team's decision stands.";
  return null;
}

/** Outcomes that pay nothing once the report is public and any appeal is over. */
const FINISHED = new Set<Status>([Status.Declined, Status.DuplicateProven, Status.AppealLost, Status.Unreviewed]);

function Money({ r, p }: { r: Report; p: Program }) {
  const full = p.policy.tiers[r.claimed]!;
  return (
    <section>
      {r.paid > 0n ? (
        <><p className="muted">Paid to the researcher</p><p className="big-number good">{amount(r.paid, p.token)}</p>{r.reserved > 0n && <p className="hint">Another {amount(r.reserved, p.token)} is still held in case of an appeal.</p>}</>
      ) : r.reserved === 0n && FINISHED.has(r.status) && r.opened_at ? (
        <><p className="muted">Paid to the researcher</p><p className="big-number">Nothing</p><p className="hint">The money held for this report went back to the program's pool.</p></>
      ) : (
        <><p className="muted">Bounty held by the contract</p><p className="big-number">{amount(r.reserved, p.token)}</p></>
      )}
      {r.paid === 0n && r.reserved > 0n && r.reserved < full && <p className="hint">The pool could not cover the full {amount(full, p.token)}.</p>}
      {r.stake > 0n && <p className="hint">Plus the researcher's {amount(r.stake, p.token)} deposit.</p>}
    </section>
  );
}

/** Decisions a team can still replace with full payment. */
const CAN_GIVE_IN = new Set<Status>([
  Status.Declined, Status.DuplicateClaimed, Status.DuplicateProven, Status.Appealed, Status.Reduced, Status.Silent,
]);

/** Decided before the deadline, with money still riding on the report being opened. */
const WAITS_FOR_OPENING = new Set<Status>([
  Status.Declined, Status.DuplicateClaimed, Status.DuplicateProven, Status.Reduced, Status.Silent,
]);

/** What pressing "Settle" will do. */
function settling(r: Report): string {
  if (!r.opened_at && WAITS_FOR_OPENING.has(r.status)) return "Nobody recorded the opening. Settling returns the money held to the program.";
  if (r.status === Status.Filed || r.status === Status.Acknowledged) return "Settling pays the researcher the silence fee and puts the missed deadline on the team's record.";
  if (r.status === Status.DuplicateClaimed) return "The team did not publish its finding. Settling pays the researcher everything held.";
  if (r.status === Status.Appealed) return "The reviewer did not answer. Settling keeps the team's decision and returns the money held.";
  return "Nobody appealed. Settling returns the money held to the program.";
}

function Actions({ r, p, now, due, seal, isPublic }: {
  r: Report; p: Program; now: number; due: boolean; seal?: Seal; isPublic: boolean;
}) {
  const account = useAccount();
  const action = useAction();
  const me = account?.signer.address;
  const own = me === p.owner;
  const next = nextDeadline(r, p);
  const late = next !== null && now > next.at + 5;
  const canOpen = due && !r.opened_at && isPublic && r.status !== Status.Unopened;
  // Settling these before the opening is recorded would cost the researcher the money.
  const mustOpen = !r.opened_at && WAITS_FOR_OPENING.has(r.status) && (r.reserved > 0n || r.stake > 0n);

  const open = () => action.run("Opening on-chain", "Opened on-chain.", async () => {
    const round = Number(r.round);
    const beacon = await fetchBeacon(round);
    return account!.client.open(r.id, beacon, openWithBeacon(seal!, beacon, placeOf(r)));
  });
  const settle = () => action.run("Settling", "Settled.", async () => account!.client.settle(r.id));

  const undecided = r.status === Status.Filed || r.status === Status.Acknowledged;
  const canAccept = undecided || CAN_GIVE_IN.has(r.status);
  const teamTurn = own && canAccept;
  const canAppeal = r.status !== Status.Appealed && !!r.review_by && !late;
  const waiting = useLoad(me === r.reporter ? `owed:${r.id}:${r.status}:${r.opened_at}` : null, () => reader.owed(p.token, r.reporter));
  const owed = waiting.data ?? 0n;
  const filer = me === r.reporter;
  const loseBy = r.opens_at + p.policy.prove;
  const returnBy = r.opens_at + timeToReturn(p.policy);
  if (!next && !canOpen && !teamTurn && !owed) return <section>{action.status}</section>;

  return (
    <section className="panel">
      {next && !late && !(mustOpen && !due) && <p><strong>{next.what}</strong><br /><span className="muted">within {clock(next.at - now)}</span></p>}
      {mustOpen && !due && <p><strong>Decided</strong><br /><span className="muted">Nothing more happens until the deadline.</span></p>}
      {filer && !r.opened_at && !due && (
        <div>
          <p>Come back between {when(r.opens_at)} and {when(returnBy)}, to record the opening if nobody has and to appeal if you disagree. If you miss it, you can lose the bounty and your deposit.</p>
          <button className="button small quiet" onClick={() => downloadReminder(r.id, r.opens_at, returnBy)}>Add to calendar</button>
        </div>
      )}
      {late && !(mustOpen && canOpen) && (
        <>
          <p><strong>{next.what}</strong><br /><span className="bad">That time is over.</span></p>
          <p className="hint">{settling(r)}</p>
          {account && <button className="button" disabled={action.busy} onClick={settle}>Settle this report</button>}
        </>
      )}
      {canOpen && (
        <>
          <p>Your browser opened this report with drand's public signature. Record that on-chain: it returns the researcher's deposit{mustOpen && r.reserved > 0n ? " and keeps the bounty claim alive" : ""}.</p>
          {mustOpen && <p className="bad">{late ? "The time to do this is over, so anyone can now close the report without paying. Record it now." : `If nobody does this by ${when(loseBy)}, the researcher can lose the bounty and the deposit.`}</p>}
          {account && <button className="button" disabled={action.busy} onClick={open}>Record the opening</button>}
        </>
      )}
      {!account && (late || canOpen) && <><p className="hint">Anyone can do this. It needs an account to pay the network fee.</p><Connect /></>}
      {canAppeal && me === r.reporter && (
        <>
          <p>If this decision is unfair, ask the reviewer to overrule it. You put down your {amount(p.policy.stake, p.token)} deposit again and lose it if the reviewer sides with the team.</p>
          <button className="button" disabled={action.busy} onClick={() => action.run("Appealing", "Appealed. The reviewer decides now.", async () => account!.client.appeal(r.id))}>Appeal this decision</button>
        </>
      )}
      {canAppeal && me !== r.reporter && <p className="hint">Only the account that filed this report can appeal.</p>}
      {r.status === Status.Appealed && !late && me === p.policy.reviewer && <Ruling r={r} p={p} action={action} />}
      {teamTurn && account && <TeamActions r={r} p={p} late={late} canAccept={canAccept} undecided={undecided} action={action} />}
      {owed > 0n && (
        <>
          <p>{amount(owed, p.token)} could not be delivered to your account. Make sure it can receive this token, then collect it.</p>
          <button className="button" disabled={action.busy} onClick={() => action.run("Collecting", "Collected.", async () => { const receipt = await account!.client.collect(p.token, r.reporter); waiting.retry(); return receipt; })}>Collect</button>
        </>
      )}
      {action.status}
    </section>
  );
}

/** For the reviewer. Both sides' texts are public by now and shown on this page. */
function Ruling({ r, p, action }: { r: Report; p: Program; action: ReturnType<typeof useAction> }) {
  const { client } = useAccount()!;
  // A ruling has to be worth more than what the team already paid.
  const options = SEVERITIES.map((s, i) => [i, s] as const).filter(([i]) => !r.paid || p.policy.tiers[i]! > r.paid);
  const [tier, setTier] = useState(r.claimed);
  const more = p.policy.tiers[tier]! - r.paid;
  const pays = more < r.reserved ? more : r.reserved;
  return (
    <div className="team">
      <h2>Your ruling</h2>
      <p className="hint">It is final and public.</p>
      <Choice label="It should have been" value={tier} options={options} onChange={setTier} />
      <Confirm label={`Overrule and pay ${amount(pays, p.token)}`} ask="This pays the researcher now and cannot be undone." disabled={action.busy} onConfirm={() => void action.run("Ruling", "Overruled and paid.", async () => client.rule(r.id, tier))} />
      <Confirm quiet label="Side with the team" ask="The researcher gets nothing more and loses the appeal deposit. This cannot be undone." disabled={action.busy} onConfirm={() => void action.run("Ruling", "Ruled for the team.", async () => client.rule(r.id, null))} />
    </div>
  );
}

function TeamActions({ r, p, late, canAccept, undecided, action }: {
  r: Report; p: Program; late: boolean; canAccept: boolean; undecided: boolean;
  action: ReturnType<typeof useAction>;
}) {
  const { client } = useAccount()!;
  const vault = useVault(p.id);
  const { reports } = useChain();
  const [tier, setTier] = useState(r.claimed);
  const [first, setFirst] = useState<number | undefined>();
  const [reason, setReason] = useState<0 | 1 | 2>(0);
  const [pick, setPick] = useState(0);
  const findings = vault?.findings ?? [];
  const finding = findings[pick];
  const { busy, run } = action;
  // After a refusal or a missed deadline only full payment is possible.
  const tiers = SEVERITIES.map((s, i) => [i, s] as const).filter(([i]) => (undecided && !late ? true : i >= r.claimed));
  const pays = p.policy.tiers[tier]! - r.paid;
  const before = reports.filter((x) => x.program === p.id && x.id < r.id && x.filed_at < r.filed_at);
  const cited = r.grounds.tag === "Prior" ? r.grounds.values[0] : undefined;
  const proof = cited && findings.find((f) => f.leaf === toHex(cited.leaf));
  return (
    <div className="team">
      <h2>Your decision</h2>
      {r.status === Status.Filed && !late && (
        <button className="button quiet" disabled={busy} onClick={() => run("Acknowledging", "Acknowledged. You have until the deadline to decide.", async () => client.acknowledge(r.id))}>
          Acknowledge, decide later
        </button>
      )}
      {cited && r.status === Status.DuplicateClaimed && (proof ? (
        <button className="button" disabled={busy} onClick={() => run("Publishing", "Prior finding published.", async () => client.provePrior(r.id, hexToBytes(proof.salt), proof.text))}>
          Publish the prior finding
        </button>
      ) : <p className="bad">This browser does not hold the finding you cited. Load your backup on the program page.</p>)}
      {canAccept && (
        <>
          {tiers.length > 1 && <Choice label="Accept as" value={tier} options={tiers} onChange={setTier} />}
          {tier < r.claimed && <p className="hint">The researcher claimed {SEVERITIES[r.claimed]!.toLowerCase()}. {p.policy.reviewer ? "The rest stays held, and they can appeal." : "Your record will show that you paid less."}</p>}
          {pays > r.reserved + p.pool && <p className="bad">The pool cannot cover this. Add {amount(pays - r.reserved - p.pool, p.token)} on the <a href={`/programs/${p.id}`}>program page</a> first.</p>}
          <Confirm label={`${undecided ? "Accept" : "Change your mind"} and pay ${amount(pays, p.token)}`} ask="This pays the researcher now and cannot be undone." disabled={busy || pays > r.reserved + p.pool} onConfirm={() => void run("Paying", "Accepted and paid.", async () => client.accept(r.id, tier))} />
        </>
      )}
      {undecided && !late && (
        <>
          <details>
            <summary>We already knew about this</summary>
            {findings.length ? (
              <>
                <Field label="Which finding?" hint="It has to be older than this report. You must publish it after the deadline or the bounty is paid.">
                  {(id, hint) => (
                    <select id={id} aria-describedby={hint} value={pick} onChange={(e) => setPick(Number(e.target.value))}>
                      {findings.map((f, i) => <option key={f.leaf} value={i}>{f.text.slice(0, 70)}</option>)}
                    </select>
                  )}
                </Field>
                <button className="button quiet" disabled={busy} onClick={() => run("Claiming", "Claim recorded.", async () => client.claimDuplicate(r.id, finding!.log, hexToBytes(finding!.leaf), finding!.path.map(hexToBytes)))}>
                  Claim a duplicate
                </button>
              </>
            ) : <p className="hint">There is nothing in your findings log, so there is nothing to cite.</p>}
          </details>
          {before.length > 0 && (
            <details>
              <summary>Someone reported this first</summary>
              <Field label="Which report?" hint="Both become public, so anyone can compare them.">
                {(id, hint) => (
                  <select id={id} aria-describedby={hint} value={first ?? ""} onChange={(e) => setFirst(Number(e.target.value))}>
                    <option value="" disabled>Choose an earlier report</option>
                    {before.map((x) => <option key={x.id} value={x.id}>Report {x.id}, filed {whenExact(x.filed_at)}</option>)}
                  </select>
                )}
              </Field>
              <button className="button quiet" disabled={busy || first === undefined} onClick={() => run("Declining", "Declined. The bounty stays held until the report is public.", async () => client.declineRepeat(r.id, first!))}>
                Decline as a repeat
              </button>
            </details>
          )}
          <details>
            <summary>Decline</summary>
            <Choice label="Reason" value={reason} options={[[0, REASONS[0]], [1, REASONS[1]], [2, REASONS[2]]]} onChange={setReason} />
            <button className="button quiet" disabled={busy} onClick={() => run("Declining", "Declined. The bounty stays held until the report is public.", async () => client.decline(r.id, reason))}>
              Decline
            </button>
          </details>
        </>
      )}
    </div>
  );
}

/** The team's claim and the report, next to each other, for anyone to compare. */
function Prior({ r }: { r: Report }) {
  const prior = r.grounds.tag === "Prior" ? r.grounds.values[0] : null;
  const { reports } = useChain();
  const text = useLoad(prior && r.status !== Status.DuplicateClaimed && r.status !== Status.DuplicateUnproven ? `prior:${r.id}` : null, () => reader.priorText(r.id));
  if (r.grounds.tag === "Earlier") {
    const first = reports[r.grounds.values[0]];
    return (
      <section className="prior">
        <h2>“Someone reported this first”</h2>
        <p>The team pointed to <a href={`/reports/${first?.id}`}>report {first?.id}</a>{first && `, filed ${whenExact(first.filed_at)}`}. This one was filed {whenExact(r.filed_at)}. Whether they describe the same bug is for you to judge.</p>
      </section>
    );
  }
  if (!prior) return null;
  return (
    <section className="prior">
      <h2>“We already knew”</h2>
      <p>The team cited log entry {prior.log}, fixed {whenExact(prior.logged_at)}. The report was filed {whenExact(r.filed_at)}.</p>
      {text.data && <pre className="plain sheet">{plain(new TextDecoder().decode(text.data))}</pre>}
      {text.data && <p className="muted">The text matches the hash the team logged. Whether it describes the same bug is for you to judge.</p>}
      {r.status === Status.DuplicateUnproven && <p>The team never published that finding, so the contract paid the bounty it held.</p>}
      {r.status === Status.DuplicateClaimed && <p className="muted">The finding itself has not been published yet.</p>}
    </section>
  );
}

/** What the team decided. Its grounds outlive the status, which an appeal changes. */
function decision(r: Report, p: Program): string {
  if (r.grounds.tag === "Reason") return `Declined: ${REASONS[r.grounds.values[0]].toLowerCase()}`;
  if (r.grounds.tag === "Earlier") return `Declined: same bug as report ${r.grounds.values[0]}`;
  if (r.grounds.tag === "Prior") return "Called a duplicate";
  if (r.status === Status.Accepted) return `Accepted and paid ${amount(r.paid, p.token)}`;
  return r.status === Status.Reduced ? `Accepted at ${SEVERITIES[r.severity]!.toLowerCase()} severity instead` : "Accepted at a lower severity";
}

function History({ r, p }: { r: Report; p: Program }) {
  const due = r.opened_at && r.opened_at > r.opens_at ? r.opened_at : r.opens_at;
  const events = [
    { at: r.filed_at, text: `Filed as ${SEVERITIES[r.claimed]!.toLowerCase()} by ${short(r.reporter)}` },
    r.decided_at ? { at: r.decided_at, text: decision(r, p) } : null,
    { at: r.opens_at, text: "Deadline" },
    r.opened_at ? { at: r.opened_at, text: "Opened on-chain" } : null,
    r.status === Status.DuplicateClaimed && r.opened_at ? { at: due + p.policy.prove, text: "Proof due" } : null,
    r.review_by ? { at: r.review_by, text: r.status === Status.Appealed ? "Ruling due" : "Last day to appeal" } : null,
  ].filter((e) => e !== null).sort((a, b) => Number(a.at - b.at));
  const result = appealResult(r, p) ?? (r.status === Status.Silent ? r.paid ? `The team missed its deadline. ${amount(r.paid, p.token)} was paid.` : "The team missed its deadline. The pool was empty, so nothing was paid." : null);
  const now = Date.now() / 1000;
  return (
    <section>
      <h2>History</h2>
      <ol className="history">
        {events.map((e) => (
          <li key={e.text} className={Number(e.at) <= now ? "past" : "future"}>
            <time dateTime={new Date(Number(e.at) * 1000).toISOString()}>{whenExact(e.at)}</time>
            <span>{e.text}</span>
          </li>
        ))}
        {result && <li className="past"><span className="when">Result</span><span>{result}</span></li>}
      </ol>
    </section>
  );
}

function Evidence({ r, seal }: { r: Report; seal: Seal }) {
  const rows: [string, string][] = [
    ["drand round", String(r.round)],
    ["Beacon URL", `${RELAYS[0]}/${CHAIN}/public/${r.round}`],
    ["Seal U", toHex(seal.u)],
    ["Seal V", toHex(seal.v)],
    ["Seal W", toHex(seal.w)],
    ["Content key", r.key ? toHex(r.key) : "Not on-chain until the report is opened"],
    ["Ciphertext", `${seal.ciphertext.length} bytes, stored in the contract`],
  ];
  return (
    <details className="evidence">
      <summary>Raw evidence</summary>
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono wrap">{v}</dd></div>)}</dl>
      <p><a href={explorer.contract(network.contractId)} target="_blank" rel="noreferrer">See the contract on Stellar Expert</a></p>
    </details>
  );
}
