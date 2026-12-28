import type { Network } from "./client.ts";

export const TESTNET: Network = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  contractId: "CAXJGTDODMOWIC4N6DXVFT2O65WE7CZ6ZIUVMHDLLGXXTQGQYNQWWUJV",
};

export const explorer = {
  tx: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  contract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
};
