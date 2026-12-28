import { DaywardClient, keypairSigner, newTestAccount, type Signer } from "dayward";
import { network } from "./chain.ts";
import { createStore } from "./store.ts";

/** A test account is a testnet key kept in this browser. A wallet keeps its own. */
interface Account {
  kind: "test" | "wallet";
  signer: Signer;
  client: DaywardClient;
}

const SAVED = "dayward:test-account";
const store = createStore<Account | null>(restore());
export const useAccount = store.use;

function make(kind: Account["kind"], signer: Signer): Account {
  return { kind, signer, client: new DaywardClient(network, signer) };
}

function restore(): Account | null {
  const secret = localStorage.getItem(SAVED);
  try {
    return secret ? make("test", keypairSigner(secret, network.passphrase)) : null;
  } catch {
    localStorage.removeItem(SAVED); // Not a key, so nothing is lost.
    return null;
  }
}

export async function createTestAccount(): Promise<void> {
  const secret = await newTestAccount();
  localStorage.setItem(SAVED, secret);
  store.set(restore());
}

export async function connectWallet(): Promise<void> {
  const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/modules/utils"),
    import("@creit.tech/stellar-wallets-kit/types"),
  ]);
  StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
  const { address } = await StellarWalletsKit.authModal();
  store.set(
    make("wallet", {
      address,
      signTransaction: (xdr) =>
        StellarWalletsKit.signTransaction(xdr, {
          networkPassphrase: network.passphrase,
          address,
        }),
    }),
  );
}

export function disconnect() {
  store.set(null);
}

export const hasSavedTestAccount = () => localStorage.getItem(SAVED) !== null;
export const resumeTestAccount = () => store.set(restore());
