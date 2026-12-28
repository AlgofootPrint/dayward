# Running Dayward

Needs Node 22.18 or newer. No keys, accounts or environment variables.

| Goal | Command |
| --- | --- |
| Start the app at http://localhost:5173 | `npm install && npm start` |
| Run a full dispute on testnet (about two minutes) | `npm run verify` |
| Open and settle overdue reports, on testnet | `npm run open-due` |
| SDK and web tests, offline | `npm test` |
| Contract tests, offline (needs Rust, slow first build) | `cd contract && cargo test` |
| Typecheck and production build | `npm run build` |

`npm run verify` exits non-zero if any cheat is accepted or the bounty is not paid.

- `contract/` Soroban contract. `src/drand.rs` has the cryptography, `src/lib.rs` the rules.
- `sdk/` TypeScript client, run directly by Node. `src/seal.ts` makes and opens seals.
- `web/` React app. It has no backend: it reads the contract over RPC.

After changing the contract's interface, build it with
`stellar contract build --optimize` and run `node sdk/scripts/bindings.ts`.
The deployed contract ID is in `sdk/src/network.ts`.
