import { useEffect, useState } from "react";
import { DaywardClient, TESTNET, type Program, type Report } from "dayward";
import { createStore } from "./store.ts";

export const network = TESTNET;
export const reader = new DaywardClient(network);

interface Chain {
  programs: Program[];
  reports: Report[];
  loaded: boolean;
  /** Set while the network cannot be reached. Older data stays on screen. */
  error: string | null;
}

const store = createStore<Chain>({ programs: [], reports: [], loaded: false, error: null });
export const useChain = store.use;

let polls = 0;
async function read() {
  try {
    const { programs: some, reports: many } = await reader.counts();
    // Settled reports hardly ever change, so most polls skip them.
    const known = polls++ % 10 ? store.get().reports : [];
    const [programs, reports] = await Promise.all([reader.programs(some), reader.reports(many, known)]);
    store.set({ programs, reports, loaded: true, error: null });
  } catch {
    store.set({ ...store.get(), error: "Stellar testnet is not answering. Retrying." });
  }
}

let inFlight: Promise<void> | null = null;
export function refresh(): Promise<void> {
  inFlight ??= read().finally(() => (inFlight = null));
  return inFlight;
}

/** A poll that was already under way may have read the ledger before the write. */
export async function refreshAfterWrite(): Promise<void> {
  await inFlight;
  await refresh();
}

/** Set when browser alerts are on: then a hidden tab keeps reading, but less often. */
export const background = { on: false };

export function useChainPolling() {
  useEffect(() => {
    let timer = 0;
    const poll = async () => {
      if (!document.hidden || background.on) await refresh();
      timer = setTimeout(poll, document.hidden ? 30_000 : store.get().error ? 2500 : 9000);
    };
    void poll();
    return () => clearTimeout(timer);
  }, []);
}

/** Loads something once per `key`. Pass null to hold off. */
export function useLoad<T>(key: string | null, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string | null; data?: T; error?: string }>({ key: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    load().then(
      (data) => live && setState({ key, data }),
      (e: Error) => live && setState({ key, error: e.message }),
    );
    return () => void (live = false);
  }, [key, attempt]);
  const current = state.key === key ? state : { key };
  return { data: current.data, error: current.error, retry: () => setAttempt((n) => n + 1) };
}

export function useNow(every = 1000) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}
