import type { Network } from "./client.ts";

export const TESTNET: Network = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  contractId: "CDOYSMJJUW4P3OPZ6YBNDFB6Y524UX3DPOH3T3UH7UAFHPRX4W63AE3F",
};

export const explorer = {
  tx: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  contract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
};
