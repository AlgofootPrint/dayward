/** Fills the testnet contract with labelled demo programs and one report per
 *  outcome. Everything here is fictional. Run once after a deployment. */
import { randomBytes } from "../src/bytes.ts";
import { DaywardClient, keypairSigner, nativeToken, newTestAccount } from "../src/client.ts";
import { fetchBeacon, roundAt, timeOfRound } from "../src/drand.ts";
import { findingLeaf } from "../src/findings.ts";
import { Reason, type Policy } from "../src/generated/types.ts";
import { TESTNET } from "../src/network.ts";
import { newTeamKey, openWithBeacon, placeOf, sealReport, type ReportText } from "../src/seal.ts";

const XLM = 10_000_000n;
const DAY = 86_400;
const now = () => Date.now() / 1000;
const until = (unix: number) => new Promise((r) => setTimeout(r, Math.max(0, unix - now()) * 1000));
const connect = async () =>
  new DaywardClient(TESTNET, keypairSigner(await newTestAccount(), TESTNET.passphrase));

async function program(name: string, base: Omit<Policy, "reviewer">, pool: bigint) {
  const [team, reviewer] = await Promise.all([connect(), connect()]);
  const policy = { ...base, reviewer: reviewer.address! };
  const key = newTeamKey();
  const { value: id } = await team.register({
    token: nativeToken(TESTNET), name, url: "", teamKey: key.public, policy,
  });
  await team.fund(id, pool * XLM);
  await reviewer.agreeToReview(id);
  const file = async (from: DaywardClient, severity: number, opens: number, report: ReportText) => {
    const round = roundAt(opens);
    const seal = sealReport({ report, program: id, round, author: from.address!, teamKey: key.public });
    const { value } = await from.file(id, severity, round, seal);
    console.log(`${name}: report ${value}, opens ${new Date(opens * 1000).toISOString()}`);
    return value;
  };
  return { id, team, reviewer, file };
}

const terms = (window: number, ack: number, prove: number, appeal: number, tiers: bigint[]) => ({
  window: BigInt(window),
  ack: BigInt(ack),
  prove: BigInt(prove),
  appeal: BigInt(appeal),
  tiers: tiers.map((t) => t * XLM),
  silence: 5n * XLM,
  stake: 1n * XLM,
});

/** Reports that stay sealed for days or weeks, so there is always one counting down. */
async function longRunning() {
  const researcher = await connect();
  const plans: [name: string, days: number, severity: number, title: string][] = [
    ["Harbor AMM (demo)", 1.5, 2, "Oracle price is read before the staleness check"],
    ["Meadow Vault (demo)", 4, 3, "Vault shares can be minted against a paused asset"],
    ["Quill Bridge (demo)", 9, 1, "Relayer fee change is not emitted as an event"],
    ["Tidepool Oracle (demo)", 18, 2, "Rounding lets dust feeds skip the deviation check"],
    ["Copper Lending (demo)", 40, 0, "Repay accepts an empty path"],
  ];
  // One after another: they share the researcher's account.
  for (const [name, days, severity, title] of plans) {
    const window = Math.ceil(days - 1) * DAY;
    const { team, file } = await program(
      name, terms(window, Math.min(window, 7 * DAY), 7 * DAY, 3 * DAY, [25n, 100n, 500n, 2000n]), 5000n,
    );
    const id = await file(researcher, severity, now() + days * DAY - 3600, {
      title, body: "Fictional demo report. It shows what a sealed report looks like once it opens.",
    });
    await team.acknowledge(id);
  }
}

/** One report for each way a dispute can end. */
async function outcomes() {
  const { id: programId, team, reviewer, file } = await program(
    "Lantern Lending (demo)", terms(40, 38, 60, 60, [25n, 100n, 400n, 1500n]), 5000n,
  );
  const prior = {
    salt: randomBytes(32),
    text: "Liquidation bonus is applied twice when a position holds the same collateral in two buckets. Found in internal review, fix scheduled.",
  };
  const leaf = findingLeaf(programId, prior.salt, prior.text);
  const { value: log } = await team.log(programId, leaf);

  const people = await Promise.all(Array.from({ length: 7 }, connect));
  const [a, b, c, d, e, f, g] = people as [
    DaywardClient, DaywardClient, DaywardClient, DaywardClient, DaywardClient, DaywardClient, DaywardClient,
  ];
  const opens = now() + 80;
  const ids = await Promise.all([
    file(a, 2, opens, {
      title: "Liquidators receive the bonus twice on split collateral",
      body: "When one asset sits in two buckets, the bonus is computed per bucket and again on the total.\n\nFix: compute the bonus once, on the combined amount.",
    }),
    file(b, 3, opens, {
      title: "Interest accrual can be skipped with a zero-amount repay",
      body: "repay(0) updates the timestamp before interest is added, so a borrower can call it every ledger and never pay interest.\n\nFix: accrue first, then update the timestamp.",
    }),
    file(c, 1, opens, {
      title: "Admin address is shown without a checksum",
      body: "The settings page prints the admin address in lower case, which makes a swapped address harder to notice.",
    }),
    file(d, 0, opens, {
      title: "Borrow limit rounds up at seven decimals",
      body: "The limit is rounded up, so a position can start one stroop below the required ratio.",
    }),
    file(e, 2, opens, {
      title: "Paused markets still accept collateral withdrawals",
      body: "pause() blocks borrowing but withdraw_collateral() never checks the flag, so an attacker can leave before losses are shared.\n\nFix: check the flag in withdraw_collateral().",
    }),
    file(f, 2, opens, {
      title: "Liquidation event reports the wrong collateral amount",
      body: "The event is emitted before fees are taken, so indexers show more collateral than was seized.",
    }),
  ]);
  const [duplicate, accepted, declined, silent, overruled, reduced] = ids as [
    number, number, number, number, number, number,
  ];
  // The same bug again, from someone who came second.
  const repeat = await file(g, 3, opens, {
    title: "Zero repay resets the interest clock",
    body: "Calling repay with 0 moves last_accrued forward without charging interest.\n\nFix: accrue before anything else.",
  });
  ids.push(repeat);
  await team.claimDuplicate(duplicate, log, leaf, []);
  await team.accept(accepted, 3);
  await team.decline(declined, Reason.NotSecurity);
  await team.decline(overruled, Reason.OutOfScope);
  await team.accept(reduced, 1);
  await team.declineRepeat(repeat, accepted);

  const round = Number((await a.report(duplicate)).round);
  await until(timeOfRound(round) + 3);
  const beacon = await fetchBeacon(round);
  await Promise.all(
    people.map(async (who, i) => {
      const report = await who.report(ids[i]!);
      await who.open(report.id, beacon, openWithBeacon(await who.seal(report.id), beacon, placeOf(report)));
    }),
  );
  await team.provePrior(duplicate, prior.salt, prior.text);
  await d.settle(silent);
  await e.appeal(overruled);
  await reviewer.rule(overruled, 2);
  // Nobody appeals the others, so their money goes back to the pool.
  const rest: [DaywardClient, number][] = [[a, duplicate], [c, declined], [d, silent], [f, reduced], [g, repeat]];
  const waits = await Promise.all(rest.map(([who, id]) => who.report(id)));
  await until(Math.max(...waits.map((r) => Number(r.review_by))) + 7);
  await Promise.all(rest.map(([who, id]) => who.settle(id)));
  console.log("Outcomes: proven duplicate, accepted, declined, silent, overruled, reduced, repeat");
}

await Promise.all([longRunning(), outcomes()]);
