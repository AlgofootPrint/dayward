import { useEffect, useMemo, useRef, useState } from "react";
import {
  CHAIN,
  decryptReport,
  explorer,
  fetchBeacon,
  hexToBytes,
  openAsTeam,
  openWithBeacon,
  RELAYS,
  Status,
  type Program,
  type Report,
  type ReportText,
  type Seal,
} from "dayward";
import { Badge, BigSeal, Choice, Countdown, Field, progressOf, sealBytes, Unseal } from "../ui/Bits.tsx";
import { Connect } from "../ui/Shell.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { network, reader, useChain, useLoad, useNow } from "../lib/chain.ts";
import { amount, clock, nextDeadline, REASONS, SEVERITIES, short, when, whenExact } from "../lib/format.ts";
import { setLight } from "../lib/motion.ts";
import { toHex, useVault } from "../lib/vault.ts";

export function ReportPage({ id }: { id: number }) {
  const { programs, reports, loaded } = useChain();
  const r = reports[id];
  const p = r && programs[r.program];
  const seal = useLoad(r ? `seal:${id}` : null, () => reader.seal(id));
  if (!r || !p) {
    return <div className="page"><h1>{loaded ? "There is no such report" : "Reading the ledger…"}</h1></div>;
  }
  if (seal.error) {
    return <div className="page"><h1>Could not load this report</h1><button className="button" onClick={seal.retry}>Try again</button></div>;
  }
  return <Loaded report={r} program={p} seal={seal.data} />;
}

/** Everyone's route to the text: the on-chain key, or drand's signature. */
function usePublicText(r: Report, seal: Seal | undefined, due: boolean) {
  const round = Number(r.round);
  const state = !seal ? null : r.key ? `key:${r.id}` : due ? `beacon:${r.id}` : null;
  return useLoad(state, async (): Promise<ReportText> => {
    if (r.key) return decryptReport(seal!, r.key, r.program, round);
    return openWithBeacon(seal!, await fetchBeacon(round), r.program, round).report;
  });
}

function Loaded({ report: r, program: p, seal }: { report: Report; program: Program; seal?: Seal }) {
  const now = useNow();
  const vault = useVault(p.id);
  const opensAt = Number(r.opens_at);
  const due = now > opensAt + 1;
  const pub = usePublicText(r, seal, due);
  const sealEl = useRef<HTMLDivElement>(null);
  const isPublic = pub.data !== undefined;
  const latest = useRef({ r, isPublic });
  latest.current = { r, isPublic };

  // Night until the text is really readable, then day.
  useEffect(() => {
    if (!isPublic) return setLight("night");
    const delay = document.documentElement.dataset.light === "night" && due ? 900 : 0;
    const timer = setTimeout(() => setLight("day", sealEl.current), delay);
    return () => clearTimeout(timer);
  }, [isPublic]);

  const team = useMemo(() => {
    if (!seal || !vault) return undefined;
    try {
      return openAsTeam(seal, hexToBytes(vault.teamSecret), r.program, Number(r.round));
    } catch {
      return undefined;
    }
  }, [seal, vault, r.program, r.round]);

  const bytes = useMemo(() => sealBytes(r), [r.id]);
  const cipher = useMemo(() => (seal ? toHex(seal.ciphertext).slice(0, 1400) : ""), [seal]);
  const readable = pub.data ?? team?.report;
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
            {isPublic ? pub.data!.title : due ? "The deadline has passed" : "Sealed"}
          </h1>
          <p className="report-tags"><span className="severity">{SEVERITIES[r.severity]}</span><Badge report={r} /></p>
          {!due && <Countdown to={opensAt} label={`Becomes public ${when(r.opens_at)}`} />}
          {due && !isPublic && !pub.error && <p>Fetching drand's signature for round {String(r.round)}…</p>}
          {pub.error && (
            <div className="notice bad">
              <p>This report could not be opened. {pub.error}</p>
              <button className="button small quiet" onClick={pub.retry}>Try again</button>
            </div>
          )}
        </div>
        <div ref={sealEl}><BigSeal bytes={bytes} progress={progress} /></div>
      </div>

      <div className="report-body">
        <article className="sheet">
          {team && !isPublic && (
            <div className={team.opensOnTime ? "notice good" : "notice bad"}>
              {team.opensOnTime
                ? "Only your team can read this now. We rebuilt the public seal from your copy, and it matches: everyone will read this same text on the deadline."
                : "Warning: the public seal does not match your copy. This report will not open on its deadline."}
            </div>
          )}
          {team && !isPublic && <h2>{team.report.title}</h2>}
          {!readable && <p className="muted">This is all the public can see until the deadline.</p>}
          <Unseal cipher={cipher} text={readable ? readable.body : null} />
          {team?.notes && (<><h3>Private notes for the team</h3><pre className="plain">{team.notes}</pre></>)}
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

/** Outcomes that pay nothing once the report is public and any appeal is over. */
const FINISHED = new Set<Status>([Status.Declined, Status.DuplicateProven, Status.AppealLost, Status.Unreviewed]);

function Money({ r, p }: { r: Report; p: Program }) {
  const full = p.policy.tiers[r.severity]!;
  return (
    <section>
      {r.paid > 0n ? (
        <><p className="muted">Paid to the researcher</p><p className="big-number good">{amount(r.paid, p.token)}</p></>
      ) : r.reserved === 0n && FINISHED.has(r.status) && r.opened_at ? (
        <><p className="muted">Paid to the researcher</p><p className="big-number">Nothing</p><p className="hint">The money held for this report went back to the program's pool.</p></>
      ) : (
        <><p className="muted">Bounty held by the contract</p><p className="big-number">{amount(r.reserved, p.token)}</p></>
      )}
      {r.reserved > 0n && r.reserved < full && <p className="hint">The pool could not cover the full {amount(full, p.token)}.</p>}
      {r.stake > 0n && <p className="hint">Plus the researcher's {amount(r.stake, p.token)} deposit.</p>}
    </section>
  );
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
  const canOpen = due && !r.opened_at && isPublic;

  const open = () => action.run("Opening on-chain", "Opened on-chain.", async () => {
    const round = Number(r.round);
    const beacon = await fetchBeacon(round);
    return account!.client.open(r.id, beacon, openWithBeacon(seal!, beacon, r.program, round));
  });
  const settle = () => action.run("Settling", "Settled.", async () => account!.client.settle(r.id));

  const undecided = r.status === Status.Filed || r.status === Status.Acknowledged;
  const canAccept = undecided || r.status === Status.Declined || r.status === Status.DuplicateClaimed || r.status === Status.Appealed;
  const teamTurn = own && canAccept;
  const refused = r.status === Status.Declined || r.status === Status.DuplicateProven;
  const canAppeal = refused && !!r.review_by && !late;
  if (!next && !canOpen && !teamTurn) return <section>{action.status}</section>;

  return (
    <section className="panel">
      {next && !late && <p><strong>{next.what}</strong><br /><span className="muted">within {clock(next.at - now)}</span></p>}
      {late && (
        <>
          <p><strong>{next.what}</strong><br /><span className="bad">That time is over.</span></p>
          {account && <button className="button" disabled={action.busy} onClick={settle}>Settle this report</button>}
        </>
      )}
      {canOpen && (
        <>
          <p>Your browser opened this report with drand's public signature. Record it on-chain so the contract can act on it.</p>
          {account && <button className="button" disabled={action.busy} onClick={open}>Record the opening</button>}
        </>
      )}
      {!account && (late || canOpen) && <><p className="hint">Anyone can do this. It needs an account to pay the network fee.</p><Connect /></>}
      {canAppeal && me === r.reporter && (
        <>
          <p>If this refusal is unfair, ask the reviewer to overrule it. You put down your {amount(p.policy.stake, p.token)} deposit again and lose it if the reviewer sides with the team.</p>
          <button className="button" disabled={action.busy} onClick={() => action.run("Appealing", "Appealed. The reviewer decides now.", async () => account!.client.appeal(r.id))}>Appeal this refusal</button>
        </>
      )}
      {canAppeal && me !== r.reporter && <p className="hint">Only the account that filed this report can appeal.</p>}
      {r.status === Status.Appealed && !late && me === p.policy.reviewer && <Ruling r={r} p={p} action={action} />}
      {teamTurn && account && <TeamActions r={r} p={p} late={late} canAccept={canAccept} undecided={undecided} action={action} />}
      {action.status}
    </section>
  );
}

/** For the reviewer. Both sides' texts are public by now and shown on this page. */
function Ruling({ r, p, action }: { r: Report; p: Program; action: ReturnType<typeof useAction> }) {
  const { client } = useAccount()!;
  const [tier, setTier] = useState(r.severity);
  const full = p.policy.tiers[tier]!;
  const pays = full < r.reserved ? full : r.reserved;
  return (
    <div className="team">
      <h2>Your ruling</h2>
      <p className="hint">It is final and public.</p>
      <Choice label="Pay it as" value={tier} options={SEVERITIES.map((s, i) => [i, s] as const)} onChange={setTier} />
      <button className="button" disabled={action.busy} onClick={() => action.run("Ruling", "Overruled and paid.", async () => client.rule(r.id, tier))}>
        Overrule and pay {amount(pays, p.token)}
      </button>
      <button className="button quiet" disabled={action.busy} onClick={() => action.run("Ruling", "Refusal upheld.", async () => client.rule(r.id, null))}>
        Side with the team
      </button>
    </div>
  );
}

function TeamActions({ r, p, late, canAccept, undecided, action }: {
  r: Report; p: Program; late: boolean; canAccept: boolean; undecided: boolean;
  action: ReturnType<typeof useAction>;
}) {
  const { client } = useAccount()!;
  const vault = useVault(p.id);
  const [tier, setTier] = useState(r.severity);
  const [reason, setReason] = useState<0 | 1 | 2>(0);
  const [pick, setPick] = useState(0);
  const findings = vault?.findings ?? [];
  const finding = findings[pick];
  const { busy, run } = action;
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
          <Choice label="Accept as" value={tier} options={SEVERITIES.map((s, i) => [i, s] as const)} onChange={setTier} />
          <button className="button" disabled={busy} onClick={() => run("Paying", "Accepted and paid.", async () => client.accept(r.id, tier))}>
            Accept and pay {amount(p.policy.tiers[tier]!, p.token)}
          </button>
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
  const text = useLoad(prior && r.status !== Status.DuplicateClaimed && r.status !== Status.DuplicateUnproven ? `prior:${r.id}` : null, () => reader.priorText(r.id));
  if (!prior) return null;
  return (
    <section className="prior">
      <h2>“We already knew”</h2>
      <p>The team cited log entry {prior.log}, fixed {whenExact(prior.logged_at)}. The report was filed {whenExact(r.filed_at)}.</p>
      {text.data && <pre className="plain sheet">{new TextDecoder().decode(text.data)}</pre>}
      {text.data && <p className="muted">The text matches the hash the team logged. Whether it describes the same bug is for you to judge.</p>}
      {r.status === Status.DuplicateUnproven && <p>The team never published that finding, so the contract paid the full bounty.</p>}
      {r.status === Status.DuplicateClaimed && <p className="muted">The finding itself has not been published yet.</p>}
    </section>
  );
}

function History({ r, p }: { r: Report; p: Program }) {
  const reason = r.grounds.tag === "Reason" ? REASONS[r.grounds.values[0]] : null;
  const events = [
    { at: r.filed_at, text: `Filed as ${SEVERITIES[r.severity]!.toLowerCase()} by ${short(r.reporter)}` },
    r.decided_at ? { at: r.decided_at, text: reason ? `Declined: ${reason.toLowerCase()}` : r.status === Status.Accepted ? "Accepted and paid" : "Called a duplicate" } : null,
    { at: r.opens_at, text: "Deadline" },
    r.opened_at ? { at: r.opened_at, text: "Opened on-chain" } : null,
    r.status === Status.DuplicateClaimed && r.opened_at ? { at: r.opened_at + p.policy.prove, text: "Proof due" } : null,
    r.review_by ? { at: r.review_by, text: r.status === Status.Appealed ? "Ruling due" : "Last day to appeal" } : null,
  ].filter((e) => e !== null).sort((a, b) => Number(a.at - b.at));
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
