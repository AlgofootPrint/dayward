/**
 * `npm run open-due`: opens every report whose deadline has passed.
 *
 * Anyone may do this, and it matters: a bounty can only be claimed once the opening
 * is on the ledger. Run it on a schedule and researchers do not have to come back.
 * It uses a throwaway testnet account to pay the network fees.
 */
import { DaywardClient, keypairSigner, newTestAccount } from "../src/client.ts";
import { fetchBeacon } from "../src/drand.ts";
import { Status } from "../src/generated/types.ts";
import { TESTNET } from "../src/network.ts";
import { openWithBeacon, placeOf } from "../src/seal.ts";

const reader = new DaywardClient(TESTNET);
const { reports: total } = await reader.counts();
const now = Date.now() / 1000;
const due = (await reader.reports(total)).filter(
  (r) => !r.opened_at && r.status !== Status.Unopened && Number(r.opens_at) + 3 < now,
);
console.log(`${total} reports, ${due.length} due and not opened yet.`);

if (due.length) {
  const client = new DaywardClient(TESTNET, keypairSigner(await newTestAccount(), TESTNET.passphrase));
  for (const report of due) {
    try {
      const beacon = await fetchBeacon(Number(report.round));
      const secrets = openWithBeacon(await reader.seal(report.id), beacon, placeOf(report));
      const { hash } = await client.open(report.id, beacon, secrets);
      console.log(`Report ${report.id}: opened in ${hash}`);
    } catch (e) {
      // One badly sealed report must not stop the others.
      console.log(`Report ${report.id}: could not be opened. ${e instanceof Error ? e.message : e}`);
    }
  }
}
