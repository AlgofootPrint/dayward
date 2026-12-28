import { useEffect, useState } from "react";
import { nativeToken, newTeamKey } from "dayward";
import { Connect } from "../ui/Shell.tsx";
import { Field } from "../ui/Bits.tsx";
import { useAccount } from "../lib/account.ts";
import { useAction } from "../lib/action.tsx";
import { network } from "../lib/chain.ts";
import { parseAmount, SEVERITIES } from "../lib/format.ts";
import { setLight } from "../lib/motion.ts";
import { navigate } from "../lib/router.ts";
import { saveVault, toHex } from "../lib/vault.ts";

const PRESETS = {
  standard: { label: "90 days", window: 90 * 86400, ack: 7 * 86400, prove: 14 * 86400 },
  month: { label: "30 days", window: 30 * 86400, ack: 3 * 86400, prove: 7 * 86400 },
  demo: { label: "2 minutes, to try it out", window: 120, ack: 90, prove: 60 },
} as const;

export function NewProgram() {
  const account = useAccount();
  const action = useAction();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [preset, setPreset] = useState<keyof typeof PRESETS>("standard");
  const [tiers, setTiers] = useState(["10", "50", "250", "1000"]);
  const [silence, setSilence] = useState("5");
  const [stake, setStake] = useState("1");
  useEffect(() => setLight("day"), []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let created = 0;
    void action.run("Starting the program", "Program started.", async () => {
      const key = newTeamKey();
      const { window, ack, prove } = PRESETS[preset];
      const receipt = await account!.client.register({
        token: nativeToken(network),
        name: name.trim(),
        url: url.trim(),
        teamKey: key.public,
        policy: {
          window: BigInt(window),
          ack: BigInt(ack),
          prove: BigInt(prove),
          tiers: tiers.map(parseAmount),
          silence: parseAmount(silence),
          stake: parseAmount(stake),
        },
      });
      created = receipt.value;
      saveVault({ program: created, teamSecret: toHex(key.secret), findings: [] });
      return receipt;
    }).then((ok) => ok && navigate(`/programs/${created}`));
  };

  return (
    <div className="page narrow">
      <h1>Start a program</h1>
      <p className="lede">These terms are fixed once the program starts.</p>
      <form onSubmit={submit}>
        <Field label="Project name">
          {(id) => <input id={id} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Scope or website" hint="Optional. A link that says what is in scope.">
          {(id, hint) => <input id={id} aria-describedby={hint} type="url" maxLength={180} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}
        </Field>
        <Field label="Time to fix before a report becomes public" hint="Researchers cannot pick a shorter deadline than this.">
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
          <Field label="Silence fee" hint="Paid if you miss a deadline. No more than the low bounty.">
            {(id, hint) => <input id={id} aria-describedby={hint} required inputMode="decimal" value={silence} onChange={(e) => setSilence(e.target.value)} />}
          </Field>
          <Field label="Report deposit" hint="Discourages spam. Returned when the report opens or is settled.">
            {(id, hint) => <input id={id} aria-describedby={hint} required inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} />}
          </Field>
        </div>
        {account ? <button className="button" disabled={action.busy}>Start program</button> : <Connect />}
        {action.status}
      </form>
    </div>
  );
}
