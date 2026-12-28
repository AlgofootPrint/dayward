/** What a team must keep to itself: its reading key and the text of its logged
 *  findings. Stays in this browser. The team can export it as a file. */
import { bytesToHex, hexToBytes, newTeamKey, teamPublicKey, type LogEntry, type Program } from "dayward";
import { network } from "./chain.ts";
import { download } from "./drafts.ts";
import { createStore } from "./store.ts";

export interface Finding {
  log: number;
  salt: string;
  text: string;
  leaf: string;
  path: string[];
}

export interface Vault {
  program: number;
  teamSecret: string;
  findings: Finding[];
}

const PREFIX = `dayward:vault:${network.contractId}:`;

function readAll(): Record<number, Vault> {
  const all: Record<number, Vault> = {};
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX)) continue;
    try {
      const vault = JSON.parse(localStorage.getItem(key)!) as Vault;
      if (Array.isArray(vault.findings)) all[vault.program] = vault;
    } catch {
      // A damaged entry must not take the page down. The backup can replace it.
    }
  }
  return all;
}

const store = createStore(readAll());
// Another tab may have written. It shows here at once, and writes below read afresh.
addEventListener("storage", () => store.set(readAll()));
export const useVault = (program: number | undefined): Vault | undefined => {
  const all = store.use();
  return program === undefined ? undefined : all[program];
};

export function saveVault(vault: Vault) {
  localStorage.setItem(PREFIX + vault.program, JSON.stringify(vault));
  store.set(readAll());
}

export function exportVault(vault: Vault) {
  const text = JSON.stringify({ contract: network.contractId, ...vault }, null, 2);
  download(`dayward-program-${vault.program}-private.json`, "application/json", text);
}

export const holdsKeyOf = (vault: Vault, p: Program) =>
  bytesToHex(teamPublicKey(hexToBytes(vault.teamSecret))) === bytesToHex(p.box_key);

/** Loads a backup and adds its findings to whatever this browser already has. */
export async function importVault(file: File, p: Program): Promise<void> {
  const damaged = new Error("That file is not a Dayward backup, or it is damaged.");
  let data: Vault & { contract?: string };
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw damaged;
  }
  if (typeof data?.teamSecret !== "string" || !Array.isArray(data.findings)) throw damaged;
  if (data.program !== p.id || data.contract !== network.contractId || !holdsKeyOf(data, p)) {
    throw new Error("That backup belongs to a different program.");
  }
  const mine = readAll()[p.id]?.findings ?? [];
  const known = new Set(mine.map((f) => f.leaf));
  saveVault({ program: p.id, teamSecret: data.teamSecret, findings: [...mine, ...data.findings.filter((f) => !known.has(f.leaf))] });
}

// ---- Written down before sending -------------------------------------------
// A transaction can land after the page gave up on it or was closed. The secrets
// behind it are saved first and claimed once the ledger shows what became of it.

const PENDING_KEY = `dayward:pending-key:${network.contractId}:`;
const PENDING_LOG = `dayward:pending-log:${network.contractId}:`;

export function prepareKey() {
  const key = newTeamKey();
  localStorage.setItem(PENDING_KEY + bytesToHex(key.public), bytesToHex(key.secret));
  return key;
}

export function prepareFindings(root: Uint8Array, findings: Omit<Finding, "log">[]) {
  localStorage.setItem(PENDING_LOG + bytesToHex(root), JSON.stringify(findings));
}

/** Moves secrets that turned out to belong to this program into its vault. */
export function claimPending(p: Program, logs: LogEntry[] = []) {
  const keyEntry = PENDING_KEY + bytesToHex(p.box_key);
  const secret = localStorage.getItem(keyEntry);
  if (secret) {
    if (!readAll()[p.id]) saveVault({ program: p.id, teamSecret: secret, findings: [] });
    localStorage.removeItem(keyEntry);
  }
  logs.forEach((entry, log) => {
    const at = PENDING_LOG + bytesToHex(entry.root);
    const saved = localStorage.getItem(at);
    const vault = readAll()[p.id];
    if (!saved || !vault) return;
    const findings = (JSON.parse(saved) as Omit<Finding, "log">[]).map((f) => ({ ...f, log }));
    saveVault({ ...vault, findings: [...vault.findings, ...findings] });
    localStorage.removeItem(at);
  });
}

export const toHex = bytesToHex;
