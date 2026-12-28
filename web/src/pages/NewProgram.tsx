import { useState } from "react";
import { nativeToken } from "dayward";
import { Connect } from "../ui/Shell.tsx";
import { Field } from "../ui/Bits.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { network } from "../lib/chain.ts";
import { parseAmount, SEVERITIES } from "../lib/format.ts";
import { navigate } from "../lib/router.ts";
import { prepareKey } from "../lib/vault.ts";

const PRESETS = {
  standard: { label: "90 days", window: 90 * 86400, ack: 7 * 86400, prove: 14 * 86400, appeal: 14 * 86400 },
  month: { label: "30 days", window: 30 * 86400, ack: 3 * 86400, prove: 7 * 86400, appeal: 7 * 86400 },
  demo: { label: "2 minutes, to try it out", window: 120, ack: 90, prove: 60, appeal: 180 },
} as const;

/** Says which field is wrong. The contract checks the same rules, without the detail. */
function readTerms(tiers: string[], silence: string, stake: string) {
  const bounties = tiers.map(parseAmount);
  const fee = parseAmount(silence);
  if (bounties[0]! <= 0n) throw new Error("The low bounty has to be more than zero.");
  bounties.forEach((b, i) => {
    if (i && b < bounties[i - 1]!) throw new Error(`The ${SEVERITIES[i]!.toLowerCase()} bounty cannot be less than the ${SEVERITIES[i - 1]!.toLowerCase()} one.`);
  });
  if (fee > bounties[0]!) throw new Error("The silence fee cannot be more than the low bounty.");
  return { tiers: bounties, silence: fee, stake: parseAmount(stake) };
}

export function NewProgram() {
  const account = useAccount();
  const action = useAction();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [preset, setPreset] = useState<keyof typeof PRESETS>("standard");
  const [tiers, setTiers] = useState(["10", "50", "250", "1000"]);
  const [silence, setSilence] = useState("5");
  const [stake, setStake] = useState("1");
  const [reviewer, setReviewer] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let created = 0;
    void action.run("Starting the program", "Program started.", async () => {
      const amounts = readTerms(tiers, silence, stake);
      if (!name.trim()) throw new Error("Give the project a name.");
      if (reviewer.trim() === account!.signer.address) throw new Error("The reviewer has to be someone other than you.");
      const key = prepareKey();
      const { window, ack, prove, appeal } = PRESETS[preset];
      const receipt = await account!.client.register({
        token: nativeToken(network),
        name: name.trim(),
        url: url.trim(),
        teamKey: key.public,
        policy: {
          window: BigInt(window),
          ack: BigInt(ack),
          prove: BigInt(prove),
          ...amounts,
          reviewer: reviewer.trim() || null,
          appeal: BigInt(reviewer.trim() ? appeal : 0),
        },
      });
      created = receipt.value;
      return receipt;
    }).then((ok) => ok && navigate(`/programs/${created}`));
  };

  return (
    <div className="page narrow">
      <h1>Start a program</h1>
      <p className="lede">These terms are fixed once the program starts. You add money to the pool in the next step.</p>
      <form onSubmit={submit}>
        <Field label="Project name">
          {(id) => <input id={id} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Scope or website" hint="Optional. A link that says what is in scope.">
          {(id, hint) => <input id={id} aria-describedby={hint} type="url" maxLength={180} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}
        </Field>
        <Field label="Time to fix before a report becomes public" hint="The report comes out then even if the bug is not fixed. Pick a time you can meet.">
          {(id, hint) => (
            <select id={id} aria-describedby={hint} value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)}>
              {Object.entries(PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
            </select>
          )}
        </Field>
        <fieldset className="grid4">
          <legend>Bounties, in XLM</legend>
          {SEVERITIES.map((s, i) => (
            <Field key={s} label={s}>
              {(id) => <input id={id} required inputMode="decimal" value={tiers[i]} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? e.target.value : t)))} />}
            </Field>
          ))}
        </fieldset>
        <div className="grid2">
          <Field label="Silence fee" hint="Paid at once if you miss a deadline. No more than the low bounty.">
            {(id, hint) => <input id={id} aria-describedby={hint} required inputMode="decimal" value={silence} onChange={(e) => setSilence(e.target.value)} />}
          </Field>
          <Field label="Report deposit" hint="Discourages spam. Returned when the report opens or is settled.">
            {(id, hint) => <input id={id} aria-describedby={hint} required inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} />}
          </Field>
        </div>
        <Field label="Independent reviewer" hint="Optional. The Stellar address of someone outside your team. If you refuse, underpay or ignore a report, the researcher can appeal and this person can order you to pay. Researchers see whether you have one.">
          {(id, hint) => <input id={id} aria-describedby={hint} className="mono" pattern="\s*[GC][A-Z2-7]{55}\s*" title="A Stellar address: 56 characters starting with G or C" placeholder="G…" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />}
        </Field>
        {account ? <button className="button" disabled={action.busy}>Start program</button> : <Connect />}
        {action.status}
      </form>
    </div>
  );
}
