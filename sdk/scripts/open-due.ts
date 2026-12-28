/**
 * `npm run open-due`: does what anyone may do for researchers once time is up.
 *
 * It opens every report whose deadline has passed, then settles the ones where the
 * team never proved its duplicate or never answered, because those pay the researcher.
 * It never settles a refusal: that returns the money to the team. A researcher who
 * wants to appeal still has to do that in person.
 * It uses a throwaway testnet account to pay the network fees.
 * `.github/workflows/open-due.yml` runs it every hour.
 */
import { DaywardClient, keypairSigner, newTestAccount } from "../src/client.ts";
import { fetchBeacon } from "../src/drand.ts";
import { Status } from "../src/generated/types.ts";
import { TESTNET } from "../src/network.ts";
import { openWithBeacon, placeOf } from "../src/seal.ts";

const reader = new DaywardClient(TESTNET);
const { reports: total } = await reader.counts();
// Leaves the first ten minutes to the people involved, so it cannot get in the way of
// someone who is playing a dispute right now.
const now = Date.now() / 1000 - 600;
const due = (await reader.reports(total)).filter(
  (r) => !r.opened_at && r.status !== Status.Unopened && Number(r.opens_at) < now,
);
console.log(`${total} reports, ${due.length} due and not opened yet.`);

// Not caught: if no account can be funded, the run has to fail visibly.
let client: DaywardClient | undefined;
const connect = async () =>
  (client ??= new DaywardClient(TESTNET, keypairSigner(await newTestAccount(), TESTNET.passphrase)));
if (due.length) await connect();

for (const report of due) {
  try {
    const beacon = await fetchBeacon(Number(report.round));
    const secrets = openWithBeacon(await reader.seal(report.id), beacon, placeOf(report));
    const { hash } = await (await connect()).open(report.id, beacon, secrets);
    console.log(`Report ${report.id}: opened in ${hash}`);
  } catch (e) {
    // One badly sealed report must not stop the others.
    console.log(`Report ${report.id}: could not be opened. ${e instanceof Error ? e.message : e}`);
  }
}

const { programs: count } = await reader.counts();
const programs = await reader.programs(count);
const paysResearcher = (await reader.reports(total)).filter((r) => {
  if (r.status === Status.Filed) return now > Number(r.ack_by);
  if (r.status === Status.Acknowledged) return now > Number(r.opens_at);
  if (r.status !== Status.DuplicateClaimed || !r.opened_at) return false;
  const from = Math.max(Number(r.opened_at), Number(r.opens_at));
  return now > from + Number(programs[r.program]!.policy.prove);
});
console.log(`${paysResearcher.length} the team left too long, so the researcher is owed money.`);
if (paysResearcher.length) await connect();
for (const { id } of paysResearcher) {
  try {
    const { hash } = await (await connect()).settle(id);
    console.log(`Report ${id}: settled in ${hash}`);
  } catch (e) {
    console.log(`Report ${id}: could not be settled. ${e instanceof Error ? e.message : e}`);
  }
}
