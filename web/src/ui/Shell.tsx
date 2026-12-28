import { useEffect, useRef, useState, type ReactNode } from "react";
import { balanceOf, explorer } from "dayward";
import {
  connectWallet,
  createTestAccount,
  disconnect,
  hasSavedTestAccount,
  resumeTestAccount,
  useAccount,
} from "../lib/account.ts";
import { markSeen, turnOff, turnOn, useAlerts } from "../lib/alerts.ts";
import { network, useChain, useLoad } from "../lib/chain.ts";
import { amount, short } from "../lib/format.ts";
import { usePath } from "../lib/router.ts";
import { Logo } from "./SealMark.tsx";

const LINKS = [
  ["/reports", "Reports"],
  ["/programs", "Programs"],
  ["/proof", "Proof"],
] as const;

export function Shell({ title, children }: { title: string; children: ReactNode }) {
  const path = usePath();
  const { error } = useChain();
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <a className="brand" href="/" aria-label="Dayward home">
          <Logo />
          <span>Dayward</span>
        </a>
        <nav aria-label="Main">
          {LINKS.map(([to, label]) => (
            <a key={to} href={to} aria-current={path.startsWith(to) ? "page" : undefined}>{label}</a>
          ))}
        </nav>
        <div className="top-actions">
          <AccountMenu />
          <a className="button small file-link" href="/file">File a report</a>
        </div>
      </header>
      {error && <p className="offline" role="status">{error}</p>}
      <main id="main" tabIndex={-1} aria-label={title}>{children}</main>
      <footer className="foot">
        <span>Runs on Stellar testnet. Not audited.</span>
        <a href={explorer.contract(network.contractId)} target="_blank" rel="noreferrer">
          Contract <span className="mono">{short(network.contractId)}</span>
        </a>
        <a href="/proof">Check it yourself</a>
      </footer>
    </>
  );
}

function AccountMenu() {
  const account = useAccount();
  const { unread } = useAlerts();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) {
        setOpen(false);
        if (e instanceof KeyboardEvent) box.current?.querySelector("button")?.focus();
      }
    };
    addEventListener("pointerdown", close);
    addEventListener("keydown", close);
    return () => {
      removeEventListener("pointerdown", close);
      removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className="account" ref={box}>
      <button className="button small quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        {account ? <span className="mono">{short(account.signer.address)}</span> : "Connect"}
        {unread.length > 0 && <span className="count">{unread.length}<span className="unseen"> unread</span></span>}
      </button>
      {open && (
        <div className="popover">
          {account ? <Connected onDone={() => setOpen(false)} /> : <Connect onDone={() => setOpen(false)} />}
        </div>
      )}
    </div>
  );
}

function Connected({ onDone }: { onDone: () => void }) {
  const account = useAccount()!;
  const { address } = account.signer;
  const { data } = useLoad(address, () => balanceOf(network, address));
  return (
    <>
      <p className="muted">{account.kind === "test" ? "Test account, kept in this browser" : "Wallet"}</p>
      <p className="big-number">{data === undefined ? "…" : amount(data)}</p>
      <p className="mono wrap">{address}</p>
      <Alerts key={address} />
      <button className="button small quiet" onClick={() => { disconnect(); onDone(); }}>Disconnect</button>
    </>
  );
}

/** Things to do, and news since the last look. Opening the menu marks it as read. */
function Alerts() {
  const { me, alerts, unread, on } = useAlerts();
  const [fresh] = useState(() => new Set(unread.map((a) => a.key)));
  const [error, setError] = useState<string | null>(null);
  const shown = alerts.filter((a) => a.until || fresh.has(a.key)).slice(0, 6);
  const waiting = unread.map((a) => a.key).join();
  useEffect(() => {
    if (me && waiting) markSeen(me, alerts);
  }, [me, waiting]);
  return (
    <div className="alerts">
      <h2>What needs you</h2>
      {shown.length ? (
        <ul>{shown.map((a) => <li key={a.key}><a href={a.href}>{a.text}</a></li>)}</ul>
      ) : <p className="muted">Nothing right now.</p>}
      <button className="link" onClick={() => {
        setError(null);
        if (on) turnOff();
        else turnOn(me!, alerts).catch((e: Error) => setError(e.message));
      }}>{on ? "Turn off browser alerts" : "Turn on browser alerts"}</button>
      <p className="hint">Alerts work while Dayward is open in a tab and this account is connected.</p>
      {error && <p className="bad" role="alert">{error}</p>}
    </div>
  );
}

/** The two ways to act: a free test account, or a real wallet set to testnet. */
export function Connect({ onDone }: { onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (work: () => Promise<void> | void) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : (e as { message?: string }).message ?? "Could not connect.");
    } finally {
      setBusy(false);
    }
  };
  const saved = hasSavedTestAccount();
  return (
    <div className="connect">
      <button className="button" disabled={busy} onClick={() => go(saved ? resumeTestAccount : createTestAccount)}>
        {busy ? "One moment…" : saved ? "Use my test account" : "Create a free test account"}
      </button>
      <button className="button quiet" disabled={busy} onClick={() => go(connectWallet)}>Connect a wallet</button>
      <p className="muted">A test account comes with 10,000 test XLM. Wallets have to be set to testnet.</p>
      {error && <p className="bad" role="alert">{error}</p>}
    </div>
  );
}
