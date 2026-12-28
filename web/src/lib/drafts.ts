/** What a researcher wrote, kept in this browser: the draft until it is filed, then
 *  a copy they can still read while the report is sealed to everyone else. */
import { bytesToHex, type ReportText, type Seal } from "dayward";
import { network } from "./chain.ts";

export interface Draft extends ReportText {
  notes: string;
}

// Session storage: survives a reload, gone when the tab is closed.
const DRAFT = "dayward:draft";
const COPY = `dayward:copy:${network.contractId}:`;
const EMPTY: Draft = { title: "", body: "", notes: "" };

function read(from: Storage, key: string): Draft | undefined {
  try {
    const saved = JSON.parse(from.getItem(key) ?? "null");
    return saved ? { ...EMPTY, ...saved } : undefined;
  } catch {
    return undefined;
  }
}

export const loadDraft = () => read(sessionStorage, DRAFT) ?? EMPTY;
export const saveDraft = (draft: Draft) => sessionStorage.setItem(DRAFT, JSON.stringify(draft));
export const clearDraft = () => sessionStorage.removeItem(DRAFT);

/** Found again by its ciphertext, which is known before the report has a number. */
const copyKey = (seal: Seal) => COPY + bytesToHex(seal.ciphertext.slice(0, 32));
export const saveCopy = (seal: Seal, text: Draft) => localStorage.setItem(copyKey(seal), JSON.stringify(text));
export const dropCopy = (seal: Seal) => localStorage.removeItem(copyKey(seal));
export const loadCopy = (seal: Seal) => read(localStorage, copyKey(seal));

/** A calendar entry, because the deadline can be months away. */
export function downloadReminder(report: number, from: bigint, until: bigint) {
  const stamp = (unix: bigint) => new Date(Number(unix) * 1000).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dayward//EN", "BEGIN:VEVENT",
    `UID:${network.contractId}-${report}@dayward`, `DTSTAMP:${stamp(from)}`, `DTSTART:${stamp(from)}`, `DTEND:${stamp(until)}`,
    `SUMMARY:Open Dayward report ${report}`, `DESCRIPTION:${location.origin}/reports/${report}`, "END:VEVENT", "END:VCALENDAR",
  ];
  download(`dayward-report-${report}.ics`, "text/calendar", lines.join("\r\n"));
}

export function download(name: string, type: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
