<div align="center">

<img src="web/public/favicon.svg" alt="" width="88">

# Dayward

**Bug reports with a deadline nobody can move.**

[Live site](https://dayward-two.vercel.app) · [Watch a dispute](https://dayward-two.vercel.app/proof) · [Contract](https://stellar.expert/explorer/testnet/contract/CBZOFSNBGGRNZKOKPKBBY7RTYI76IIUJGTBF7IP5JETGKSVTIBW24LV6) · [How to run](#how-to-run)

[![CI](https://github.com/AlgofootPrint/dayward/actions/workflows/ci.yml/badge.svg)](https://github.com/AlgofootPrint/dayward/actions/workflows/ci.yml) [![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-0b0e17)](https://stellar.expert/explorer/testnet/contract/CBZOFSNBGGRNZKOKPKBBY7RTYI76IIUJGTBF7IP5JETGKSVTIBW24LV6) [![Licence: MIT](https://img.shields.io/badge/licence-MIT-0b0e17)](LICENSE)

<a href="https://dayward-two.vercel.app"><img src="docs/home.webp" alt="Dayward's home page, with a countdown to the next sealed report" width="900"></a>

</div>

A researcher reports a vulnerability. The team reads it straight away. Everyone else
can read it on a date fixed when it was filed, and nobody can move that date: not the
team, not the researcher, not us.

Two things keep the team's answer honest:

- **"We already knew" has to be backed up.** The team must point to an entry in its findings
  log that is older than the report, then publish that finding after the deadline. If it does
  not, the contract pays out the bounty it holds, once the report has been opened on-chain.
- **The team's decision can be appealed.** A program can name an independent reviewer. If the
  team refuses a report, pays a lower tier or never answers, the money stays held while the
  researcher appeals, and the reviewer can order payment.

> [!NOTE]
> Works end to end on Stellar testnet. It has not been audited, so do not use it with real money.

## See it work

**A team tries to get out of paying, and the contract says no.** The
[Proof page](https://dayward-two.vercel.app/proof) plays this dispute live in about two minutes,
with a link to every transaction. You do not need a wallet.

<img src="docs/dispute.webp" alt="Dispute steps: withdrawing the bounty, backdating a finding, opening early and using a wrong key are all refused" width="900">

**After the deadline, anyone can read the report.** This
[demo report](https://dayward-two.vercel.app/reports/4) was refused by its team. The researcher
appealed, and the reviewer ordered payment.

<img src="docs/report.webp" alt="An opened report, marked as overruled and paid, with 400 XLM paid to the researcher" width="900">

**Every team has a record it cannot edit.** It is counted from the ledger, and researchers see it
before they file.

<img src="docs/record.webp" alt="A program page showing how many reports the team paid, refused, called duplicates or ignored" width="900">

<details>
<summary><b>On a phone</b></summary>
<br>
<img src="docs/phone.webp" alt="The home page, an opened report and the filing form on a phone" width="900">
</details>

## Contents

[Who it is for](#who-it-is-for) · [How it compares](#how-it-compares) · [How to run](#how-to-run) · [How it works](#how-it-works) · [Deployment](#deployment) · [What is where](#what-is-where) · [Limits](#limits) · [What is unfinished](#what-is-unfinished)

## Who it is for

- **Security researchers**, who today cannot check a "duplicate" reply.
- **Teams that run a bug bounty**, who can show that their duplicate decisions are
  honest without revealing unfixed bugs.

**Why a team would agree.** The price is a real deadline: if the fix is late, the report comes
out anyway. In return, an honest team can prove what it already knew, show that the bounty
money exists before anyone files, and earn a record that nobody can edit. The team sets its own
deadline, up to 120 days. A team that could not ship a fix in that time should not use this.

## How it compares

| | Check on "we already knew" | Money held up front | Report always comes out | Who settles a dispute |
| --- | --- | --- | --- | --- |
| [Immunefi](https://immunefi.com/rules/) | None in public | Optional [on-chain vaults](https://www.theblock.co/post/252965/immunefi-on-chain-vaults) the project controls | No, [publishing has rules](https://immunefi.com/responsible-publication-guide/) | The platform, then [optional arbitration](https://immunefi.com/blog/company-announcement/immunefi-arbitration-a-new-era-for-onchain-dispute-resolution/) |
| HackerOne | None in public | We found no public proof | No | [The platform mediates](https://www.techtarget.com/searchsecurity/news/252526562/Researchers-criticize-HackerOne-over-triage-mediation-woes) |
| [Hats Finance](https://hats.finance) | None in public | Yes, on-chain vaults | No | A committee |
| [Kudelski's timelocked disclosure](https://kudelskisecurity.com/research/releasing-a-timelocked-responsible-disclosure) | Not covered | Not covered | Yes, with drand | Not covered |
| **Dayward** | Against a dated log, then published | Yes, by a contract nobody controls | Yes, with drand | A reviewer the program named |

Timelocked disclosure is not our idea. Kudelski Security did it in 2023. We found no other bounty
system that joins it to held money and to duplicate claims that have to be backed up. The need is
documented: a [study of bug hunters](https://arxiv.org/abs/2301.04781) found that communication
problems, such as unresponsiveness and disputes, are their most substantial challenge.

## How to run

You need [Node](https://nodejs.org) 22.18 or newer. There are no keys, accounts or
environment variables to set up.

```sh
git clone https://github.com/AlgofootPrint/dayward.git
cd dayward
npm install
npm start
```

Open <http://localhost:5173>. "Create a free test account" gives you a funded testnet
account in the browser, so you do not need a wallet. The Varial wallet
(formerly Freighter) works too, set to testnet.

To see the whole thing work without clicking, run a real dispute from the terminal:

```sh
npm run verify
```

It takes about two minutes. A team receives a critical report and tries to withdraw the
bounty, backdate a finding and open the report early, and someone submits a wrong key. The team
then publishes an unrelated finding, which the contract cannot tell apart from a real duplicate,
so the researcher appeals. The team offers a token payment to make the appeal go away. The
contract refuses all five cheats, and the reviewer orders full payment.

The script plays all three roles and prints a link to every transaction. It fails if any cheat
gets through.

Tests run offline:

```sh
npm test                      # SDK: 27 tests, web: 13
cd contract && cargo test     # contract: 48 tests, needs Rust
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
        C->>R: the bounty held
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
needs no permission from either side. `npm run open-due` opens every report that is due,
and settles those where the team never answered or never proved its duplicate. A
[scheduled job](.github/workflows/open-due.yml) runs it every hour with a throwaway account, so a
researcher normally only has to come back to appeal.

**Why Stellar.** Soroban has BLS12-381 functions built in, so the contract itself can check
drand's signature. No server, oracle or administrator decides when a report opens.

**Early reading by the team.** The same key is also encrypted to the team, together with
the randomness used to seal it. Seals are tied to their author, so nobody can copy a report off
the network and file it as their own. The team rebuilds the public seal from that and knows,
before the deadline, that the public will be able to open the same text.

**Alerts.** The app works out from the ledger what the connected account has to do next, and
counts it next to the account. It can also show browser alerts for new reports, decisions,
appeals and deadlines that are getting close.

**Reading as a team.** The program's owner can save a reader file for teammates. It opens reports
before the deadline, but cannot pay, refuse or show the findings log.

**The findings log.** A log entry is one hash that can cover many findings. It reveals
neither what they are nor how many there are. The ledger supplies the time, so an entry
cannot be backdated.

| The team… | What the contract does |
| --- | --- |
| accepts at the severity claimed | Pays the bounty at once |
| accepts at a lower severity | Pays that at once. With a reviewer, the rest stays held for an appeal |
| declines with a reason | Holds the bounty until the report is public and any appeal is over |
| points to an earlier report of the same bug | The same: held until any appeal is over |
| claims a duplicate and publishes the finding | The same: held until any appeal is over |
| claims a duplicate and does not prove it | Pays the bounty held, once the report has been opened |
| says nothing | Pays the silence fee. With a reviewer, the rest stays held for an appeal |
| changes its mind after refusing | Accepts payment only at the severity claimed or higher |
| is overruled by the reviewer | Pays the bounty the reviewer chose, up to the amount held |

The researcher's deposit comes back when the report is opened. After the deadline someone has to
record that opening on-chain within the program's proof window, usually the researcher. If nobody
does, a refused report closes without payment and its deposit goes to the pool.
An appeal needs the deposit again, and it goes to the pool if the reviewer sides with the team.
If the reviewer never answers, the team's decision stands and the deposit comes back.

There is no admin account and no upgrade function. Nobody can change the rules or take
the money, including whoever deployed it.

### Filing cannot be crowded out

The first version numbered reports with a counter. Loading demo data showed that when
several people filed at once, only one transaction per ledger succeeded, so a spammer
could have kept a researcher from filing. Reports are now stored under a hash of their
author and seal, and the index that gives them numbers never changes size. See `file` in
[`contract/src/lib.rs`](contract/src/lib.rs).

## Deployment

| | Stellar testnet |
| --- | --- |
| Contract | [`CBZOFSNBGGRNZKOKPKBBY7RTYI76IIUJGTBF7IP5JETGKSVTIBW24LV6`](https://stellar.expert/explorer/testnet/contract/CBZOFSNBGGRNZKOKPKBBY7RTYI76IIUJGTBF7IP5JETGKSVTIBW24LV6) |
| Deployed in | [`0a2f0b94…`](https://stellar.expert/explorer/testnet/tx/0a2f0b943ae01dcbfc5a18e0887a66405451c3d87f711e16403ce02dc30c0fe9) |
| Wasm SHA-256 | `32ba7c2d8c38c8e4ec1eb01df312b5480722a8b93eaeb3ce0e06f24b1d164575` |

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
- **Without a reviewer, refusing is free.** Underpaying is too, and ignoring a report costs only
  the silence fee. All of it still counts on the team's public record.
- **Filing gives something away.** The program, severity and time of a report are public at once.
  An attacker learns that a critical bug may exist, though not what it is.
- **An unfixed bug is published anyway.** That is the point, and it is also the risk.
- **Fake reports can tie up the pool.** Each one holds a bounty until the team declines it and
  time runs out. The deposit makes this cost something but does not rule it out.
- **A record can be padded.** A team could file reports to itself, or start a new program to
  get a clean record. The reports behind the numbers are public so people can check.
- **The team can leak a report early.** The seal only stops everyone else.
- **Severity is the researcher's claim.** It sets how much is held. A team that accepts can
  choose another tier.
- **It depends on drand.** If enough drand operators colluded, they could open reports
  early. If drand stopped for good, sealed reports would stay sealed to the public.
- **A bounty is only as large as the pool.** If the pool is short, the report can still be
  filed, but less is held. The app says so before you file.
- **Storage expires.** Entries live for up to about 180 days after they were last written. A
  program that has been quiet for longer, or a very long dispute, has to be restored before use.

## What is unfinished

- Testnet only, and not audited.
- Programs named "(demo)", "(test)" or "(test program)" are fictional. Their transactions
  are real testnet transactions. Anyone can start other programs, and we do not check them.
- The app lists test programs separately, under "Show test runs". Program 17 is one of them, at its
  owner's request, although its name does not say so.
- Browser flows were tested with the built-in test account. Starting a program, filing a report
  and acknowledging it also work with the Varial wallet (formerly Freighter). Other wallets are
  connected through Stellar Wallets Kit but have not been tested.
- The team's reading key and the text of its findings are kept in the browser, and so is the
  researcher's own copy of a report. Anyone who can use that browser can read them.
- Everyone with a reader file shares one key, so access cannot be taken back from one person.
  Separate keys would need a change to the contract.
- The hourly job depends on GitHub, which can start it late or skip a run. If it stops, anyone can
  still open a report, and the researcher should check.
- Alerts only work while the app is open in a tab. There are no emails, because there is no server.
  Researchers can also save a calendar entry.

## Licence

[MIT](LICENSE)
