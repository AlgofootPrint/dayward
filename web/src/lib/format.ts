import { nativeToken, Reason, Status, type Program, type Report } from "dayward";
import { network } from "./chain.ts";

export const SEVERITIES = ["Low", "Medium", "High", "Critical"] as const;
const XLM = nativeToken(network);

export function amount(value: bigint, token = XLM): string {
  const whole = Number(value) / 1e7;
  const text = whole.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${text} ${token === XLM ? "XLM" : short(token)}`;
}

export function parseAmount(text: string): bigint {
  const clean = text.trim().replaceAll(",", "");
  if (!/^\d+(\.\d{1,7})?$/.test(clean)) throw new Error(`“${text}” is not an amount.`);
  const [whole, part = ""] = clean.split(".");
  return BigInt(whole!) * 10_000_000n + BigInt(part.padEnd(7, "0"));
}

export const short = (id: string) => `${id.slice(0, 4)}…${id.slice(-4)}`;

export const when = (unix: number | bigint) =>
  new Date(Number(unix) * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** With seconds, for places where the order of two events is the point. */
export const whenExact = (unix: number | bigint) =>
  `${when(unix)}:${String(Number(unix) % 60).padStart(2, "0")}`;

const UNITS = [
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
] as const;

/** "90 days", "2 hours", "45 seconds". */
export function span(seconds: number | bigint): string {
  const s = Math.max(0, Math.round(Number(seconds)));
  const [name, size] = UNITS.find(([, size]) => s >= size) ?? UNITS[3];
  const n = Math.round(s / size);
  return `${n} ${name}${n === 1 ? "" : "s"}`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const days = Math.floor(s / 86400);
  const rest = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return days ? `${days}d ${rest}` : rest;
}

export const REASONS: Record<Reason, string> = {
  [Reason.NotReproducible]: "Could not reproduce",
  [Reason.OutOfScope]: "Out of scope",
  [Reason.NotSecurity]: "Not a security issue",
};

export const STATUS: Record<Status, { label: string; tone: "wait" | "good" | "bad" | "plain" }> = {
  [Status.Filed]: { label: "Waiting for a response", tone: "wait" },
  [Status.Acknowledged]: { label: "Under review", tone: "wait" },
  [Status.Accepted]: { label: "Accepted and paid", tone: "good" },
  [Status.Declined]: { label: "Declined", tone: "plain" },
  [Status.DuplicateClaimed]: { label: "Called a duplicate", tone: "wait" },
  [Status.DuplicateProven]: { label: "Proven duplicate", tone: "plain" },
  [Status.DuplicateUnproven]: { label: "Unproven duplicate, paid", tone: "good" },
  [Status.Silent]: { label: "No answer, fee paid", tone: "bad" },
  [Status.Unopened]: { label: "Could not be opened", tone: "bad" },
  [Status.Appealed]: { label: "Under appeal", tone: "wait" },
  [Status.AppealWon]: { label: "Overruled, paid", tone: "good" },
  [Status.AppealLost]: { label: "Refusal upheld", tone: "plain" },
  [Status.Unreviewed]: { label: "Appeal not answered", tone: "bad" },
};

/** The next thing `settle` would enforce, and from when. */
export function nextDeadline(r: Report, p: Program): { at: number; what: string } | null {
  const grace = Number(p.policy.prove);
  switch (r.status) {
    case Status.Filed:
      return { at: Number(r.ack_by), what: "The team has to respond" };
    case Status.Acknowledged:
      return { at: Number(r.opens_at), what: "The team has to decide" };
    case Status.DuplicateClaimed:
      if (r.opened_at) {
        const from = Math.max(Number(r.opened_at), Number(r.opens_at));
        return { at: from + grace, what: "The team has to publish its prior finding" };
      }
      return { at: Number(r.opens_at) + grace, what: "Someone has to open the report" };
    case Status.Declined:
    case Status.DuplicateProven:
      if (r.review_by) return { at: Number(r.review_by), what: "The researcher can appeal" };
      if (r.opened_at) return null;
      return { at: Number(r.opens_at) + grace, what: "Someone has to open the report" };
    case Status.Appealed:
      return { at: Number(r.review_by), what: "The reviewer has to rule" };
    default:
      return null;
  }
}
