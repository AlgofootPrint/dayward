# Dayward

**Bug reports with a deadline nobody can move.**

A researcher reports a vulnerability. The team reads it straight away. Everyone else
can read it on a date fixed when it was filed, and nobody can move that date: not the
team, not the researcher, not us.

Teams can still decline or ignore a report, and declining costs them nothing. What they
cannot do is keep the report from coming out, or hide how they answered: every program
page shows how many reports the team paid, declined, proved to be duplicates or ignored.

One answer has to be backed up. If the team says "thanks, we already knew about this", it must
point to an entry in its findings log that is older than the report, then publish that
finding after the deadline. If it does not, the contract pays the full bounty.

- **Contract (Stellar testnet):** [`CAXJGTDODMOWIC4N6DXVFT2O65WE7CZ6ZIUVMHDLLGXXTQGQYNQWWUJV`](https://stellar.expert/explorer/testnet/contract/CAXJGTDODMOWIC4N6DXVFT2O65WE7CZ6ZIUVMHDLLGXXTQGQYNQWWUJV)
- **Deployed in:** [`cf1b10e8…`](https://stellar.expert/explorer/testnet/tx/cf1b10e83b219b621a5c5043702fc5b7ba746a5edd91f8a0928e2d49b7cdb072)
- **Wasm SHA-256:** `f69d2a97aa28ba48b39b924ede583e2197204e18dca495c0bb2b98426ea20538`
- **Status:** works end to end on testnet. Not audited. Do not use it with real money.

## Who it is for

- **Security researchers**, who today cannot check a "duplicate" reply.
- **Teams that run a bug bounty**, who can show that their duplicate decisions are
  honest without revealing unfixed bugs.

## How to run

You need [Node](https://nodejs.org) 22.18 or newer. There are no keys, accounts or
environment variables to set up.

```sh
npm install
npm start
```

Open <http://localhost:5173>. "Create a free test account" gives you a funded testnet
account in the browser, so you do not need a wallet. A Stellar wallet set to testnet
should work too, but see [what is unfinished](#what-is-unfinished).

To see the whole thing work without clicking, run a real dispute from the terminal:

```sh
npm run verify
```

It takes about two minutes. A team receives a critical report and tries to withdraw the
bounty, backdate a finding and open the report early, and someone submits a wrong key.
The contract refuses all four, then pays the researcher. Every transaction is printed
with a link. The command fails if any cheat gets through.

Tests run offline:

```sh
npm test                      # SDK: 17 tests
cd contract && cargo test     # contract: 26 tests, needs Rust
```

## How it works

```mermaid
sequenceDiagram
    participant R as Researcher
    participant C as Contract
    participant T as Team
    participant D as drand
    T->>C: log a hash of each finding it already has
    R->>C: file a sealed report, bounty is held
    T->>T: read the report with its own key
    T->>C: "duplicate", citing an older log entry
    D-->>C: deadline: signature published, anyone opens the report
    alt finding published and matches
        T->>C: publish the finding, keep the bounty
    else nothing published in time
        C->>R: full bounty
    end
```

**The deadline.** Reports are encrypted to a future round of
[drand](https://drand.love), a public randomness network run by independent
organisations. The key to a round does not exist until the network publishes it. This is
[timelock encryption](https://eprint.iacr.org/2023/189), using drand's `quicknet`.

**Opening on-chain.** The contract checks drand's BLS signature with Stellar's native
BLS12-381 functions. It then recomputes one point of the seal from the submitted key,
which proves that this key, and no other, belongs to this report. Anyone can do this. It
needs no permission from either side.

**Early reading by the team.** The same key is also encrypted to the team, together with
the randomness used to seal it. The team rebuilds the public seal from that and knows,
before the deadline, that the public will be able to open the same text.

**The findings log.** A log entry is one hash that can cover many findings. It reveals
neither what they are nor how many there are. The ledger supplies the time, so an entry
cannot be backdated.

| The team… | What the contract does |
| --- | --- |
| accepts | Pays the bounty at once |
| declines with a reason | Holds the bounty until the report is public, then returns it to the pool |
| claims a duplicate and proves it | Returns the bounty to the pool |
| claims a duplicate and does not prove it | Pays the full bounty |
| says nothing | Pays the program's silence fee |

The researcher's deposit comes back in every case except one: if the report cannot be
opened after its deadline, the deposit goes to the team.

There is no admin account and no upgrade function. Nobody can change the rules or take
the money, including whoever deployed it.

### Filing cannot be crowded out

The first version numbered reports with a counter. Loading demo data showed that when
several people filed at once, only one transaction per ledger succeeded, so a spammer
could have kept a researcher from filing. Reports are now stored under a hash of their
author and seal, and the index that gives them numbers never changes size. See `file` in
[`contract/src/lib.rs`](contract/src/lib.rs).

## What is where

| Folder | Contents |
| --- | --- |
| [`contract/`](contract/src) | Soroban contract in Rust. `drand.rs` is the cryptography, `lib.rs` the rules |
| [`sdk/`](sdk/src) | TypeScript client. `seal.ts` makes and opens seals, `client.ts` talks to the contract |
| [`web/`](web/src) | React app. No backend: it reads the contract directly |

One of the SDK tests has drand's own `tlock-js` library decrypt our seal. One of the
contract tests opens a seal made by the SDK, using a real drand signature.

## Limits

- **It does not judge bugs.** The contract cannot tell whether a bug is real, or whether
  two findings are the same. A team could cite an old, unrelated finding and publish it.
  Both texts are then public, side by side, for people to judge.
- **A team can avoid paying.** Declining is free, and ignoring a report costs only the silence
  fee. Both become public and count on the team's record. That is pressure, not a guarantee.
- **A record can be padded.** A team could file reports to itself, or start a new program to
  get a clean record. The reports behind the numbers are public so people can check.
- **The team can leak a report early.** The seal only stops everyone else.
- **Severity is the researcher's claim.** It sets how much is held. A team that accepts can
  choose another tier.
- **It depends on drand.** If enough drand operators colluded, they could open reports
  early. If drand stopped for good, sealed reports would stay sealed to the public.
- **A bounty is only as large as the pool.** If the pool is short, the report can still be
  filed, but less is held. The app says so before you file.
- **Storage expires.** Entries live for about 180 days after they were last written, longer
  than any embargo plus its proof window. Older ones have to be restored before use.

## What is unfinished

- Testnet only, and not audited.
- Programs named "(demo)", "(test)" or "(test program)" are fictional. Their transactions
  are real testnet transactions.
- Browser flows were tested with the built-in test account. Extension wallets are
  connected through Stellar Wallets Kit but have not been tested one by one.
- The team's reading key and the text of its findings are kept in the browser. There is a
  backup file, but no shared key for several team members.
- No notifications. A team has to check for new reports.

## Licence

[MIT](LICENSE)
