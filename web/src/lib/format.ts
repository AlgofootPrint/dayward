import { nativeToken, Reason, Status, type Program, type Report } from "dayward";
import { network } from "./chain.ts";

export const SEVERITIES = ["Low", "Medium", "High", "Critical"] as const;
const XLM = nativeToken(network);

export function amount(value: bigint, token = XLM): string {
  // Rounded down, so nothing shown is more than there is. Tiny amounts in full.
  return exactAmount(value >= 100_000n ? (value / 100_000n) * 100_000n : value, token);
}

/** All seven decimals, for limits someone might type back in. */
export function exactAmount(value: bigint, token = XLM): string {
  const part = String(value % 10_000_000n).padStart(7, "0").replace(/0+$/, "");
  const text = (value / 10_000_000n).toLocaleString("en-US") + (part && `.${part}`);
  return `${text} ${token === XLM ? "XLM" : short(token)}`;
}

/** Started as a test but named without "(test)". Names cannot be changed on-chain. The owner asked for it to be filed here. */
const UNNAMED_TESTS = new Set([17]);

/** Programs made by `npm run verify`, the Proof page or a test, by their label. */
export const isTestRun = (p: Program | undefined) => !!p && (UNNAMED_TESTS.has(p.id) || /\((test|test program)\)\s*$/i.test(p.name));

export function parseAmount(text: string): bigint {
  const clean = text.trim().replaceAll(",", "");
  if (!/^\d+(\.\d{1,7})?$/.test(clean)) throw new Error(`“${text}” is not an amount.`);
  const [whole, part = ""] = clean.split(".");
  return BigInt(whole!) * 10_000_000n + BigInt(part.padEnd(7, "0"));
}

/** Shows characters that reorder text as their code, so a title cannot be made to
 *  read as something else. */
export const plain = (text: string) =>
  text.replace(/[\u202A-\u202E\u2066-\u2069]/g, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase()}]`);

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

/** "1d 11h", "3h 20m", "5m". */
export function brief(seconds: number): string {
  const m = Math.max(0, Math.ceil(seconds / 60));
  const [d, h] = [Math.floor(m / 1440), Math.floor(m / 60) % 24];
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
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
  [Status.Silent]: { label: "No answer in time", tone: "bad" },
  [Status.Unopened]: { label: "Not opened in time", tone: "bad" },
  [Status.Appealed]: { label: "Under appeal", tone: "wait" },
  [Status.AppealWon]: { label: "Overruled, paid", tone: "good" },
  [Status.AppealLost]: { label: "Team upheld on appeal", tone: "plain" },
  [Status.Reduced]: { label: "Paid at a lower severity", tone: "plain" },
  [Status.Unreviewed]: { label: "Appeal not answered", tone: "bad" },
};

/** How long after the deadline a researcher can wait. Someone else may open the
 *  report at once, and from then on the time to appeal is running. */
export const timeToReturn = ({ prove, appeal, reviewer }: Program["policy"]) =>
  reviewer && appeal < prove ? appeal : prove;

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
      return { at: Number(r.opens_at) + grace, what: "Someone has to record the opening" };
    case Status.Declined:
    case Status.DuplicateProven:
      if (r.review_by) return { at: Number(r.review_by), what: "The researcher can appeal" };
      if (r.opened_at) return null;
      return { at: Number(r.opens_at) + grace, what: "Someone has to record the opening" };
    case Status.Reduced:
    case Status.Silent:
      if (r.review_by) return { at: Number(r.review_by), what: "The researcher can appeal" };
      if (r.reserved === 0n) return null;
      return { at: Number(r.opens_at) + grace, what: "Someone has to record the opening" };
    case Status.Appealed:
      return { at: Number(r.review_by), what: "The reviewer has to rule" };
    default:
      return null;
  }
}
