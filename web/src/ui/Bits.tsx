import { lazy, Suspense, useEffect, useId, useRef, type ReactNode, useState } from "react";
import type { Program, Report } from "dayward";
import { amount, clock, SEVERITIES, STATUS, when } from "../lib/format.ts";
import { useNow } from "../lib/chain.ts";
import { SealMark } from "./SealMark.tsx";

const Seal3D = lazy(() => import("./Seal3D.tsx"));

/** The 3D seal, with the flat one underneath until it is ready or if WebGL fails. */
export function BigSeal({ bytes, progress }: { bytes: Uint8Array; progress: () => number }) {
  return (
    <div className="bigseal">
      <SealMark bytes={bytes} progress={progress()} size={320} rings={6} />
      <Suspense>
        <Seal3D bytes={bytes} progress={progress} className="bigseal-3d" />
      </Suspense>
    </div>
  );
}

export function progressOf(r: Report, now: number): number {
  const from = Number(r.filed_at);
  const to = Number(r.opens_at);
  if (r.opened_at || now >= to) return 1;
  return Math.max(0, Math.min(0.99, (now - from) / (to - from)));
}

/** Stable bytes to draw a report's seal from, without loading the seal itself. */
export function sealBytes(r: Pick<Report, "id" | "round" | "filed_at">): Uint8Array {
  let x = (Number(r.round) ^ (r.id * 2654435761) ^ Number(r.filed_at)) >>> 0 || 1;
  return Uint8Array.from({ length: 160 }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) & 255;
  });
}

export function Countdown({ to, label }: { to: number; label: string }) {
  const now = useNow();
  return (
    <div className="countdown">
      <span className="countdown-digits" role="timer" aria-label={`${label} ${when(to)}`}>{clock(to - now)}</span>
      <span className="muted">{label}</span>
    </div>
  );
}

export const Badge = ({ report }: { report: Report }) => {
  const { label, tone } = STATUS[report.status];
  return <span className={`badge ${tone}`}>{label}</span>;
};

export function ReportTable({ reports, programs }: { reports: Report[]; programs: Program[] }) {
  const now = useNow(5000);
  return (
    <div className="rows" role="table" aria-label="Reports">
      <div className="row head" role="row">
        {["Report", "Severity", "Status", "Bounty", "Opens"].map((h) => (
          <span key={h} role="columnheader">{h}</span>
        ))}
      </div>
      {reports.map((r) => {
        const p = programs[r.program];
        const open = r.opened_at !== undefined && r.opened_at !== null;
        const money = r.paid > 0n ? `${amount(r.paid, p?.token)} paid` : r.reserved > 0n ? `${amount(r.reserved, p?.token)} held` : open ? "None paid" : "None held";
        return (
          <div className="row" role="row" key={r.id}>
            <span role="cell" className="row-title">
              <SealMark bytes={sealBytes(r)} progress={progressOf(r, now)} size={38} />
              <a className="row-link" href={`/reports/${r.id}`}><strong>{p?.name ?? `Program ${r.program}`}</strong> <small className="muted">Report {r.id}</small></a>
            </span>
            <span role="cell">{SEVERITIES[r.claimed]}</span>
            <span role="cell"><Badge report={r} /></span>
            <span role="cell" className="num">{money}</span>
            <span role="cell" className="num">{open ? "Public" : now >= Number(r.opens_at) ? "Ready to open" : clock(Number(r.opens_at) - now)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string, hintId: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, `${id}-hint`)}
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

export function Choice<T extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: T | undefined;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      <div>
        {options.map(([v, text]) => (
          <label key={v}>
            <input type="radio" name={name} checked={v === value} required onChange={() => onChange(v)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** For steps nobody can take back: the first click asks, the second does it. */
export function Confirm({ label, ask, quiet = false, disabled, onConfirm }: {
  label: string;
  ask: string;
  quiet?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const style = quiet ? "button quiet" : "button";
  if (!asking) return <button type="button" className={style} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="confirm" role="group" aria-label={label}>
      <p>{ask}</p>
      <div className="actions">
        <button type="button" autoFocus className="button" disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }}>Yes, {label[0]!.toLowerCase() + label.slice(1)}</button>
        <button type="button" className="button quiet" onClick={() => setAsking(false)}>Cancel</button>
      </div>
    </div>
  );
}

/** Hex that turns into text, left to right, when `text` arrives. */
export function Unseal({ cipher, text }: { cipher: string; text: string | null }) {
  const el = useRef<HTMLPreElement>(null);
  const was = useRef(text);
  useEffect(() => {
    const node = el.current!;
    if (text === null) return void (node.textContent = cipher);
    const skip = was.current !== null || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (skip) return void (node.textContent = text);
    const start = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const t = Math.min(1, (now - start) / 1400);
      const at = Math.floor(t * text.length);
      const edge = cipher.slice(at, at + Math.min(90, text.length - at));
      node.textContent = text.slice(0, at) + edge;
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      node.textContent = text;
    };
  }, [cipher, text]);
  return <pre ref={el} className={text === null ? "cipher" : "plain"} aria-label={text === null ? "Encrypted report" : undefined} />;
}

/** Stands in for a table while the ledger is being read, at about its height. */
export const LoadingRows = ({ count = 4 }: { count?: number }) => (
  <div className="rows" role="status">
    <span className="unseen">Reading the ledger…</span>
    {Array.from({ length: count }, (_, i) => <div key={i} className="row loading" />)}
  </div>
);

export const Loading = () => <div className="page"><p className="muted" role="status">Reading the ledger…</p></div>;
