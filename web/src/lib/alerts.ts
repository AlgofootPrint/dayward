/** What the connected account should know about: things to do, and news.
 *  It is worked out from the ledger in this browser, so it only runs while the site is open. */
import { useEffect, useMemo } from "react";
import { Status, type Program, type Report } from "dayward";
import { useAccount } from "./account.ts";
import { background, network, useChain, useNow } from "./chain.ts";
import { nextDeadline, SEVERITIES, STATUS, when } from "./format.ts";
import { navigate } from "./router.ts";
import { createStore } from "./store.ts";

export interface Alert {
  /** Changes when there is something new to say, which makes it unread again. */
  key: string;
  href: string;
  text: string;
  /** Set when the account has to act by then. */
  until?: number;
}

const DAY = 86_400;

export function alertsFor(me: string, programs: Program[], reports: Report[], now: number): Alert[] {
  const all: Alert[] = [];
  for (const p of programs) {
    if (p.policy.reviewer === me && !p.reviewer_agreed) {
      all.push({ key: `p${p.id}:agree`, href: `/programs/${p.id}`, text: `${p.name} named you as its reviewer. Confirm that you will do it.` });
    }
  }
  for (const r of reports) {
    const p = programs[r.program];
    if (!p) continue;
    const add = (role: string, text: string) =>
      all.push({ key: `${r.id}:${role}:${r.status}`, href: `/reports/${r.id}`, text: `Report ${r.id}: ${text}` });
    const todo = (role: string, what: string, from: bigint | number, until: bigint | number) => {
      const [start, end] = [Number(from), Number(until)];
      if (now > end) return;
      const soon = end - now < Math.min(DAY, (end - start) / 4);
      all.push({
        key: `${r.id}:${role}:${r.status}${soon ? ":soon" : ""}`,
        href: `/reports/${r.id}`,
        text: `Report ${r.id}: ${what} by ${when(end)}.${soon ? " Little time is left." : ""}`,
        until: end,
      });
    };

    if (me === p.owner) {
      if (r.status === Status.Filed) todo("team", `new, ${SEVERITIES[r.claimed]!.toLowerCase()} severity. Respond`, r.filed_at, r.ack_by);
      if (r.status === Status.Acknowledged) todo("team", "decide", r.filed_at, r.opens_at);
      if (r.status === Status.DuplicateClaimed && r.opened_at) todo("team", "publish the finding you cited", r.opened_at, nextDeadline(r, p)!.at);
      if (r.status === Status.Appealed) add("team", "the researcher appealed your decision.");
    }
    if (me === p.policy.reviewer && r.status === Status.Appealed && r.review_by) {
      todo("reviewer", "rule on the appeal", r.review_by - p.policy.appeal, r.review_by);
    }
    if (me === r.reporter && r.status !== Status.Unopened) {
      const atStake = r.reserved > 0n || r.stake > 0n;
      if (!r.opened_at && now > Number(r.opens_at) && atStake) {
        todo("opening", "the deadline has passed. Record the opening", r.opens_at, r.opens_at + p.policy.prove);
      } else if (r.review_by && r.status !== Status.Appealed && now <= Number(r.review_by)) {
        todo("appeal", `${STATUS[r.status].label.toLowerCase()}. You can appeal`, r.review_by - p.policy.appeal, r.review_by);
      } else if (r.status !== Status.Filed && r.status !== Status.Appealed) {
        add("researcher", `${STATUS[r.status].label.toLowerCase()}.`);
      }
    }
  }
  // Soonest deadline first, then the latest news.
  return all.reverse().sort((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity) || 0);
}

// ---- What has been read, and what the browser has announced ----------------

const SEEN = `dayward:alerts-seen:${network.contractId}`;
const TOLD = `dayward:alerts-told:${network.contractId}`;
const ON = "dayward:alerts-on";

function readKeys(at: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(at) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
/** Keys are kept per account. Two accounts in one browser can share a report. */
const keyOf = (me: string, a: Alert) => `${me.slice(-6)}:${a.key}`;
function remember(at: string, me: string, alerts: Alert[]) {
  const keys = readKeys(at);
  alerts.forEach((a) => keys.add(keyOf(me, a)));
  localStorage.setItem(at, JSON.stringify([...keys].slice(-2000)));
}

const supported = () => typeof Notification !== "undefined";
const allowed = () => supported() && Notification.permission === "granted" && localStorage.getItem(ON) === "yes";
const store = createStore({ seen: readKeys(SEEN), on: allowed() });
const reload = () => {
  background.on = allowed();
  store.set({ seen: readKeys(SEEN), on: allowed() });
};
background.on = allowed();
addEventListener("storage", reload);

export function markSeen(me: string, alerts: Alert[]) {
  remember(SEEN, me, alerts);
  reload();
}

/** Asks the browser for permission. Only what happens from now on is announced. */
export async function turnOn(me: string, alerts: Alert[]): Promise<void> {
  if (!supported()) throw new Error("This browser cannot show alerts. The count next to your account still works.");
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("The browser did not allow alerts. You can change that in its site settings.");
  }
  remember(TOLD, me, alerts);
  localStorage.setItem(ON, "yes");
  reload();
}

export function turnOff() {
  localStorage.removeItem(ON);
  reload();
}

export function useAlerts() {
  const me = useAccount()?.signer.address;
  const { programs, reports } = useChain();
  const now = useNow(15_000);
  const { seen, on } = store.use();
  const alerts = useMemo(() => (me ? alertsFor(me, programs, reports, now) : []), [me, programs, reports, now]);
  const unread = me ? alerts.filter((a) => !seen.has(keyOf(me, a))) : [];
  return { me, alerts, unread, on };
}

/** Shows browser alerts for whatever is new. Used once, at the top of the app. */
export function useAnnouncements() {
  const { me, alerts, unread, on } = useAlerts();
  useEffect(() => {
    if (!me || !on) return;
    const told = readKeys(TOLD);
    const fresh = alerts.filter((a) => !told.has(keyOf(me, a)));
    if (!fresh.length) return;
    remember(TOLD, me, fresh);
    try {
      // After a long absence, one summary is kinder than a pile.
      if (fresh.length > 3) announce(`${fresh.length} things have changed on your reports.`, "/reports", "many");
      else fresh.forEach((a) => announce(a.text, a.href, keyOf(me, a)));
    } catch {
      turnOff(); // Chrome on Android offers the permission but refuses to show these.
    }
  }, [me, on, alerts]);
  return unread.length;
}

/** The tag stops two open tabs from showing the same alert twice. */
function announce(body: string, href: string, tag: string) {
  const shown = new Notification("Dayward", { body, tag, icon: "/favicon.svg" });
  shown.onclick = () => {
    focus();
    navigate(href); // Not a page load, which would disconnect a wallet.
  };
}
