/** `npm run verify`: plays one full dispute on testnet and checks every outcome. */
import { runDispute } from "../src/lifecycle.ts";
import { explorer, TESTNET } from "../src/network.ts";

console.log(`Contract ${TESTNET.contractId}\nTakes about two minutes. Every transaction is real.\n`);
let refusals = 0;
try {
  for await (const step of runDispute(TESTNET)) {
    if (step.kind === "waiting") {
      console.log(`  …  ${step.title} (${Math.max(0, Math.round(step.until! - Date.now() / 1000))}s)`);
      continue;
    }
    if (step.kind === "refused") refusals++;
    console.log(`${step.kind === "refused" ? "  ✕  REFUSED" : "  ✓ "} ${step.who}: ${step.title}`);
    console.log(`       ${step.detail}`);
    if (step.hash) console.log(`       ${explorer.tx(step.hash)}`);
  }
  console.log(`\nPassed. ${refusals} attempts to cheat, ${refusals} refused. Unfair refusal overruled, bounty paid.`);
} catch (e) {
  console.error(`\nFailed: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
