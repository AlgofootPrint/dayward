import { useState, type ReactNode } from "react";
import { explorer, type Receipt } from "dayward";
import { refresh } from "./chain.ts";
import { short } from "./format.ts";

/** Runs one write at a time and reports what happened next to the button. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; hash?: string } | null>(null);

  async function run(label: string, success: string, work: () => Promise<Receipt<unknown> | void>) {
    setBusy(label);
    setError(null);
    setDone(null);
    try {
      const receipt = await work();
      await refresh();
      setDone({ text: success, hash: receipt?.hash });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const status: ReactNode = (
    <div className="action-status" role="status">
      {busy && <p className="muted">{busy}…</p>}
      {error && <p className="bad">{error}</p>}
      {done && (
        <p className="good">
          {done.text} {done.hash && <TxLink hash={done.hash} />}
        </p>
      )}
    </div>
  );
  return { busy: busy !== null, run, status };
}

export const TxLink = ({ hash }: { hash: string }) => (
  <a className="mono" href={explorer.tx(hash)} target="_blank" rel="noreferrer">
    {short(hash)}
  </a>
);
