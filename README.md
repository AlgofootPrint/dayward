# Dayward

**Bug reports with a deadline nobody can move.**

A researcher reports a vulnerability. The team reads it straight away. Everyone else
can read it on a date fixed when it was filed, and nobody can move that date: not the
team, not the researcher, not us.

Two things keep the team's answer honest:

- **"We already knew" has to be backed up.** The team must point to an entry in its findings
  log that is older than the report, then publish that finding after the deadline. If it does
  not, the contract pays the full bounty.
- **A refusal can be appealed.** A program can name an independent reviewer. The bounty then
  stays held while the researcher appeals, and the reviewer can order payment.

Naming a reviewer is optional, and researchers see whether a program has one before they
file. Every program page also shows how many reports the team paid, refused or ignored.

- **Contract (Stellar testnet):** [`CDOYSMJJUW4P3OPZ6YBNDFB6Y524UX3DPOH3T3UH7UAFHPRX4W63AE3F`](https://stellar.expert/explorer/testnet/contract/CDOYSMJJUW4P3OPZ6YBNDFB6Y524UX3DPOH3T3UH7UAFHPRX4W63AE3F)
- **Deployed in:** [`3df4da6f…`](https://stellar.expert/explorer/testnet/tx/3df4da6f706dfec5a6de7f2be22b425230cb539653d84330169d5fb6b657601e)
- **Wasm SHA-256:** `03db372840f5364202a2ecad2a60997122419aedab6ca98371283d1b59693db0`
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
The contract refuses all four. The team then publishes an unrelated finding, which the contract
cannot tell apart from a real duplicate, so the researcher appeals and the reviewer orders
payment. The script plays all three roles. Every transaction is printed with a link. The command fails if any cheat gets through.

Tests run offline:

```sh
npm test                      # SDK: 18 tests
cd contract && cargo test     # contract: 36 tests, needs Rust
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
    opt the researcher disagrees and the program has a reviewer
        R->>C: appeal
        Note over C: the reviewer orders payment or sides with the team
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
| declines with a reason | Holds the bounty until the report is public and any appeal is over |
| claims a duplicate and publishes the finding | The same: held until any appeal is over |
| claims a duplicate and does not prove it | Pays the full bounty |
| says nothing | Pays the program's silence fee |
| is overruled by the reviewer | Pays the bounty the reviewer chose, up to the amount held |

The researcher's deposit comes back unless the report cannot be opened after its deadline.
An appeal needs the deposit again, and it goes to the pool if the reviewer sides with the team.
If the reviewer never answers, the refusal stands and the deposit comes back.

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

- **The contract cannot judge bugs.** It cannot tell whether a bug is real, or whether two
  findings are the same. That takes a person, which is what the reviewer is for.
- **The reviewer has to be trusted.** The team picks the reviewer, who could be a friend or
  could never answer. The contract only stops a team from naming its own account. The page
  shows who it is and whether they have confirmed.
- **Without a reviewer, refusing is free.** Ignoring a report costs only the silence fee. Both
  still count on the team's public record.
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
