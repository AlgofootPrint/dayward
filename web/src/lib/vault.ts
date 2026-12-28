/** What a team must keep to itself: its reading key and the text of its logged
 *  findings. Stays in this browser. The team can export it as a file. */
import { bytesToHex, hexToBytes } from "dayward";
import { network } from "./chain.ts";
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
    const vault = JSON.parse(localStorage.getItem(key)!) as Vault;
    all[vault.program] = vault;
  }
  return all;
}

const store = createStore(readAll());
export const useVault = (program: number | undefined): Vault | undefined => {
  const all = store.use();
  return program === undefined ? undefined : all[program];
};

export function saveVault(vault: Vault) {
  localStorage.setItem(PREFIX + vault.program, JSON.stringify(vault));
  store.set(readAll());
}

export function addFindings(program: number, findings: Finding[]) {
  const vault = store.get()[program];
  if (!vault) throw new Error("This browser does not hold the program's vault.");
  saveVault({ ...vault, findings: [...vault.findings, ...findings] });
}

export function exportVault(vault: Vault) {
  const file = new Blob([JSON.stringify({ contract: network.contractId, ...vault }, null, 2)], {
    type: "application/json",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = `dayward-program-${vault.program}-private.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export async function importVault(file: File, program: number): Promise<void> {
  const data = JSON.parse(await file.text()) as Vault & { contract?: string };
  if (data.program !== program || data.contract !== network.contractId) {
    throw new Error("That file belongs to a different program.");
  }
  if (hexToBytes(data.teamSecret).length !== 32) throw new Error("That file is damaged.");
  saveVault({ program, teamSecret: data.teamSecret, findings: data.findings });
}

export const toHex = bytesToHex;
