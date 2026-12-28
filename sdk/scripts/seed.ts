/** Fills the testnet contract with labelled demo programs and one report per
 *  outcome. Everything here is fictional. Run once after a deployment. */
import { randomBytes } from "../src/bytes.ts";
import { DaywardClient, keypairSigner, nativeToken, newTestAccount } from "../src/client.ts";
import { fetchBeacon, roundAt, timeOfRound } from "../src/drand.ts";
import { findingLeaf } from "../src/findings.ts";
import { Reason, type Policy } from "../src/generated/types.ts";
import { TESTNET } from "../src/network.ts";
import { newTeamKey, openWithBeacon, sealReport, type ReportText } from "../src/seal.ts";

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
    const seal = sealReport({ report, program: id, round, teamKey: key.public });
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
  const { team, file } = await program(
    "Harbor AMM (demo)", terms(DAY, DAY, 7 * DAY, 3 * DAY, [25n, 100n, 500n, 2000n]), 9000n,
  );
  const researcher = await connect();
  const plans: [number, number, string][] = [
    [2, 1.5, "Oracle price is read before the staleness check"],
    [3, 4, "Pool shares can be minted against a paused asset"],
    [1, 9, "Fee tier change is not emitted as an event"],
    [2, 18, "Rounding lets dust positions avoid fees"],
    [0, 40, "Router accepts an empty path"],
  ];
  for (const [severity, days, title] of plans) {
    const id = await file(researcher, severity, now() + days * DAY, {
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

  const people = await Promise.all([connect(), connect(), connect(), connect(), connect()]);
  const [a, b, c, d, e] = people as [DaywardClient, DaywardClient, DaywardClient, DaywardClient, DaywardClient];
  const opens = now() + 70;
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
  ]);
  const [duplicate, accepted, declined, silent, overruled] = ids as [number, number, number, number, number];
  await team.claimDuplicate(duplicate, log, leaf, []);
  await team.accept(accepted, 3);
  await team.decline(declined, Reason.NotSecurity);
  await team.decline(overruled, Reason.OutOfScope);

  const round = Number((await a.report(duplicate)).round);
  await until(timeOfRound(round) + 3);
  const beacon = await fetchBeacon(round);
  await Promise.all(
    people.map(async (who, i) => {
      const id = ids[i]!;
      const r = Number((await who.report(id)).round);
      const sig = r === round ? beacon : await fetchBeacon(r);
      await who.open(id, sig, openWithBeacon(await who.seal(id), sig, programId, r));
    }),
  );
  await team.provePrior(duplicate, prior.salt, prior.text);
  await d.settle(silent);
  await e.appeal(overruled);
  await reviewer.rule(overruled, 2);
  // Nobody appeals the other two refusals, so their money goes back to the pool.
  const waits = await Promise.all([duplicate, declined].map((id) => a.report(id)));
  await until(Math.max(...waits.map((r) => Number(r.review_by))) + 7);
  await Promise.all([a.settle(duplicate), c.settle(declined)]);
  console.log("Outcomes: proven duplicate, accepted, declined, silent, overruled");
}

await Promise.all([longRunning(), outcomes()]);
