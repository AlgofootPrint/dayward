/**
 * One dispute from start to finish, on testnet, with real transactions.
 *
 * A team receives a critical report and tries to avoid paying: pulling the money,
 * backdating a finding, opening the report early, and publishing an unrelated
 * finding as if it were a duplicate. That last one gets past the contract, which
 * cannot compare bugs, so the researcher appeals. The team then tries to buy its way
 * out of the appeal, and the reviewer orders full payment.
 * The script plays all three roles. Used by the site and `npm run verify`.
 */
import { bytesToHex, randomBytes } from "./bytes.ts";
import {
  balanceOf,
  DaywardClient,
  keypairSigner,
  nativeToken,
  newTestAccount,
  Refused,
  type Network,
} from "./client.ts";
import { fetchBeacon, roundAt, timeOfRound } from "./drand.ts";
import { findingLeaf } from "./findings.ts";
import { Status } from "./generated/types.ts";
import { newTeamKey, openAsTeam, openWithBeacon, sealReport } from "./seal.ts";
import type { Receipt } from "./send.ts";

export interface Step {
  /** `refused` steps are attempts the contract is supposed to turn down. */
  kind: "done" | "refused" | "waiting";
  who: "team" | "researcher" | "reviewer" | "anyone";
  title: string;
  detail: string;
  hash?: string;
  /** For waits: Unix seconds. */
  until?: number;
  report?: number;
}

const XLM = 10_000_000n;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const now = () => Date.now() / 1000;

/** Runs `attempt` and requires the contract to refuse it with `code`. */
async function mustRefuse(code: string, attempt: () => Promise<unknown>): Promise<string> {
  try {
    await attempt();
  } catch (e) {
    if (e instanceof Refused && e.code === code) return e.message;
    throw e;
  }
  throw new Error(`Expected the contract to refuse with ${code}, but it went through`);
}

async function* waitUntil(until: number, title: string): AsyncGenerator<Step> {
  yield { kind: "waiting", who: "anyone", title, detail: "", until };
  await sleep(Math.max(0, until - now()) * 1000);
}

export async function* runDispute(network: Network): AsyncGenerator<Step> {
  const [team, researcher, reviewer] = (
    await Promise.all([newTestAccount(), newTestAccount(), newTestAccount()])
  ).map((secret) => new DaywardClient(network, keypairSigner(secret, network.passphrase))) as [
    DaywardClient, DaywardClient, DaywardClient,
  ];
  yield {
    kind: "done",
    who: "anyone",
    title: "Three fresh testnet accounts",
    detail: `Team ${team.address!.slice(0, 6)}, researcher ${researcher.address!.slice(0, 6)}, reviewer ${reviewer.address!.slice(0, 6)}`,
  };

  const teamKey = newTeamKey();
  const policy = {
    window: 45n,
    ack: 40n,
    prove: 60n,
    tiers: [10n, 50n, 200n, 1000n].map((n) => n * XLM),
    silence: 5n * XLM,
    stake: 1n * XLM,
    reviewer: reviewer.address!,
    appeal: 60n,
  };
  const registered = await team.register({
    token: nativeToken(network),
    name: "Live run (test program)",
    url: "",
    teamKey: teamKey.public,
    policy,
  });
  const program = registered.value;
  const step = (who: Step["who"], title: string, detail: string, r: Receipt<unknown>): Step => ({
    kind: "done", who, title, detail, hash: r.hash,
  });
  yield step("team", "Registers a program", "Critical pays 1,000 XLM. Refusals can be appealed. Terms are now fixed.", registered);
  yield step("reviewer", "Agrees to review", "An account outside the team, named in the terms.", await reviewer.agreeToReview(program));
  yield step("team", "Funds the bounty pool", "1,500 XLM", await team.fund(program, 1500n * XLM));

  const known = { salt: randomBytes(32), text: "UI shows a stale price after reconnect" };
  const leaf = findingLeaf(program, known.salt, known.text);
  const logged = await team.log(program, leaf);
  yield step("team", "Logs a finding it already knows", "Only the hash and the time go on-chain.", logged);

  const round = roundAt(now() + 75);
  const place = { program, round, author: researcher.address! };
  const seal = sealReport({
    report: {
      title: "Anyone can drain the pool through a reentrant callback",
      body: "withdraw() calls the token before updating shares. A malicious token re-enters and withdraws twice.",
    },
    notes: "Proof of concept, for the team only.",
    ...place,
    teamKey: teamKey.public,
  });
  const before = await balanceOf(network, researcher.address!);
  const filed = await researcher.file(program, 3, round, seal, 1000n * XLM);
  const report = filed.value;
  yield {
    ...step("researcher", "Files a critical report", `Sealed to drand round ${round}. 1,000 XLM is now held.`, filed),
    report,
  };

  const view = openAsTeam(await team.seal(report), teamKey.secret, place);
  if (!view.opensOnTime) throw new Error("The seal should have checked out");
  yield {
    kind: "done",
    who: "team",
    title: "Reads the report right away",
    detail: "And rebuilds the public seal from its own copy, so it knows everyone else will read the same text.",
  };

  const refused = (title: string, detail: string): Step => ({ kind: "refused", who: "team", title, detail });
  yield refused(
    "Tries to pull the money out",
    await mustRefuse("InsufficientPool", () => team.withdraw(program, 1000n * XLM)),
  );

  const late = { salt: randomBytes(32), text: view.report.title };
  const lateLeaf = findingLeaf(program, late.salt, late.text);
  const lateLog = await team.log(program, lateLeaf);
  yield step("team", "Copies the report into its own log", "Same bug, logged a few seconds too late.", lateLog);
  yield refused(
    "Claims it as a known duplicate",
    await mustRefuse("NotPrior", () => team.claimDuplicate(report, lateLog.value, lateLeaf, [])),
  );
  yield step(
    "team",
    "Cites the older, unrelated finding instead",
    "The entry is old enough, so the claim stands for now. The team must publish that finding after the deadline.",
    await team.claimDuplicate(report, logged.value, leaf, []),
  );

  const earlier = await fetchBeacon(roundAt(now()) - 3);
  yield refused(
    "Tries to open the report early",
    await mustRefuse("BadBeacon", () => team.open(report, earlier, view)),
  );

  yield* waitUntil(timeOfRound(round) + 2, "Waiting for the deadline");
  const beacon = await fetchBeacon(round);
  const opened = openWithBeacon(await researcher.seal(report), beacon, place);
  const wrong = { ...opened, key: randomBytes(32) };
  yield {
    kind: "refused",
    who: "anyone",
    title: "Submits a wrong key",
    detail: await mustRefuse("BadKey", () => researcher.open(report, beacon, wrong)),
  };
  yield step("anyone", "Opens the report", `“${opened.report.title}”`, await researcher.open(report, beacon, opened));

  yield step(
    "team",
    "Publishes the unrelated finding",
    `“${known.text}”. It matches the log, so the contract has to accept it. The bounty stays held.`,
    await team.provePrior(report, known.salt, known.text),
  );
  yield step(
    "researcher",
    "Appeals",
    "Both texts are public now, so anyone can see they are different bugs.",
    await researcher.appeal(report),
  );
  yield refused(
    "Offers 10 XLM to make the appeal go away",
    await mustRefuse("TooLow", () => team.accept(report, 0)),
  );
  const ruling = await reviewer.rule(report, 3);
  const final = await researcher.report(report);
  if (final.status !== Status.AppealWon || final.paid !== 1000n * XLM) {
    throw new Error("The bounty should have been paid in full");
  }
  yield step("reviewer", "Overrules the team", "The full 1,000 XLM goes to the researcher.", ruling);

  const gained = Number((await balanceOf(network, researcher.address!)) - before) / Number(XLM);
  if (gained < 995) throw new Error(`The researcher only gained ${gained} XLM`);
  yield {
    kind: "done",
    who: "researcher",
    title: `Ends up ${gained.toFixed(2)} XLM ahead`,
    detail: `Network fees included. Report ${report}, content key ${bytesToHex(final.key!).slice(0, 16)}…`,
    report,
  };
}
