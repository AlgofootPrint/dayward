#![no_std]
//! Dayward: vulnerability reports sealed to a deadline nobody can move.
//!
//! 1. A program registers, funds bounties, and logs hashes of the issues it
//!    already knows about.
//! 2. A researcher files a report sealed twice: to the program, readable now,
//!    and to a future drand round, readable by everyone after the deadline.
//! 3. The program accepts, declines, or claims it already knew. Claiming prior
//!    knowledge requires a log entry older than the report, and the matching
//!    finding must be published after the deadline or the bounty is paid.
//! 4. At the deadline anyone can open the report. No key, admin or server is
//!    involved, and the contract has no upgrade path.

mod drand;
mod events;
mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractimpl, token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env, String,
    Vec,
};

use events::{Logged, Moved, Opened, Registered, ReportFiled, ReviewerAgreed};
pub use types::*;

const MIN_WINDOW: u64 = 30;
const MAX_WINDOW: u64 = 120 * DAY;
const MAX_ACK: u64 = 30 * DAY;
const MAX_PROVE: u64 = 30 * DAY;
const MAX_APPEAL: u64 = 14 * DAY;
const DAY: u64 = 86_400;

const MAX_TEXT: u32 = 16_384;
const MAX_NAME: u32 = 200;
const MAX_PROOF: u32 = 20;
const MAX_PAGE: u32 = 50;
/// Report handles per index entry.
const INDEX_SLOTS: u32 = 64;
const HANDLE_LEN: u32 = 32;

#[contract]
pub struct Dayward;

#[contractimpl]
impl Dayward {
    // ---- Programs -------------------------------------------------------

    /// Registers a program and returns its id. The policy cannot be changed.
    pub fn register(
        env: Env,
        owner: Address,
        token: Address,
        name: String,
        url: String,
        box_key: BytesN<32>,
        policy: Policy,
    ) -> Result<u32, Error> {
        owner.require_auth();
        check_policy(&policy)?;
        if policy.reviewer.as_ref() == Some(&owner) {
            return Err(Error::BadPolicy);
        }
        if name.is_empty() || name.len() > MAX_NAME || url.len() > MAX_NAME {
            return Err(Error::TooLarge);
        }
        let id = next_id(&env, &Key::Programs);
        let program = Program {
            id,
            owner: owner.clone(),
            token,
            name,
            url,
            box_key,
            policy,
            pool: 0,
            reserved: 0,
            logs: 0,
            reviewer_agreed: false,
            reports: 0,
        };
        put(&env, &Key::Program(id), &program);
        Registered { program: id, owner }.publish(&env);
        Ok(id)
    }

    /// Adds to a program's bounty pool. Anyone may fund any program.
    pub fn fund(env: Env, from: Address, program: u32, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let mut p = load_program(&env, program)?;
        p.pool += amount;
        put(&env, &Key::Program(program), &p);
        TokenClient::new(&env, &p.token).transfer(&from, env.current_contract_address(), &amount);
        Ok(())
    }

    /// Withdraws unreserved funds. Money held for open reports stays put.
    pub fn withdraw(env: Env, program: u32, amount: i128) -> Result<(), Error> {
        let mut p = load_program(&env, program)?;
        p.owner.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        if amount > p.pool {
            return Err(Error::InsufficientPool);
        }
        p.pool -= amount;
        put(&env, &Key::Program(program), &p);
        pay(&env, &p.token, &p.owner, amount);
        Ok(())
    }

    /// Fixes the hash of one finding, or a Merkle root over many, at this
    /// ledger's time. This is the only evidence a duplicate claim can cite.
    pub fn log(env: Env, program: u32, root: BytesN<32>) -> Result<u32, Error> {
        let mut p = load_program(&env, program)?;
        p.owner.require_auth();
        let index = p.logs;
        p.logs += 1;
        put(&env, &Key::Program(program), &p);
        let entry = LogEntry {
            root: root.clone(),
            logged_at: env.ledger().timestamp(),
        };
        put(&env, &Key::Log(program, index), &entry);
        Logged {
            program,
            index,
            root,
        }
        .publish(&env);
        Ok(index)
    }

    // ---- Reports ----------------------------------------------------------

    /// Files a sealed report and reserves its bounty in the same transaction.
    ///
    /// If the pool cannot cover the tier, whatever is there is reserved: an
    /// empty pool must not stop a disclosure.
    ///
    /// Neither must other people's filings. A transaction fixes which entries it
    /// touches, and how large they are, when it is simulated. If a report were
    /// stored under its number, any report landing first would shift that number
    /// and make this transaction fail, so one spammer could hold everyone off.
    /// Reports are stored under their own handle instead, and the index that
    /// gives them numbers is written in blocks of constant size.
    pub fn file(
        env: Env,
        reporter: Address,
        program: u32,
        severity: u32,
        round: u64,
        seal: Seal,
    ) -> Result<u32, Error> {
        reporter.require_auth();
        let mut p = load_program(&env, program)?;
        let tier = p.policy.tiers.get(severity).ok_or(Error::BadSeverity)?;
        if seal.ciphertext.is_empty()
            || seal.ciphertext.len() > MAX_TEXT
            || seal.team_box.len() > MAX_TEXT
        {
            return Err(Error::TooLarge);
        }
        let now = env.ledger().timestamp();
        let opens_at = drand::round_time(round).ok_or(Error::BadRound)?;
        if opens_at < now + p.policy.window || opens_at > now + MAX_WINDOW + DAY {
            return Err(Error::BadRound);
        }

        let reserved = tier.min(p.pool);
        let stake = p.policy.stake;
        p.pool -= reserved;
        p.reserved += reserved;
        p.reports += 1;
        put(&env, &Key::Program(program), &p);

        let handle = report_handle(&env, &reporter, &seal);
        if env.storage().persistent().has(&Key::Seal(handle.clone())) {
            return Err(Error::AlreadyFiled);
        }
        let id = next_id(&env, &Key::Reports);
        index_report(&env, id, &handle);
        let report = Report {
            id,
            program,
            reporter: reporter.clone(),
            severity,
            filed_at: now,
            ack_by: now + p.policy.ack,
            round,
            opens_at,
            status: Status::Filed,
            reserved,
            stake,
            paid: 0,
            decided_at: None,
            grounds: Grounds::None,
            opened_at: None,
            review_by: None,
            key: None,
        };
        put(&env, &Key::Report(handle.clone()), &report);
        put(&env, &Key::Seal(handle), &seal);
        if stake > 0 {
            TokenClient::new(&env, &p.token).transfer(
                &reporter,
                env.current_contract_address(),
                &stake,
            );
        }
        ReportFiled {
            program,
            report: id,
            severity,
            round,
            opens_at,
        }
        .publish(&env);
        Ok(id)
    }

    /// The program has seen the report. Stops the response clock; a decision
    /// is still due before the report opens.
    pub fn acknowledge(env: Env, report: u32) -> Result<(), Error> {
        let (_, mut r) = load_as_owner(&env, report)?;
        if r.status != Status::Filed {
            return Err(Error::WrongStatus);
        }
        check_in_time(&env, &r)?;
        r.status = Status::Acknowledged;
        save_moved(&env, &r, 0)
    }

    /// Accepts a report at a tier and pays it now. A program can change its
    /// mind in the reporter's favour until the report is settled.
    pub fn accept(env: Env, report: u32, severity: u32) -> Result<(), Error> {
        let (mut p, mut r) = load_as_owner(&env, report)?;
        if !matches!(
            r.status,
            Status::Filed
                | Status::Acknowledged
                | Status::Declined
                | Status::DuplicateClaimed
                | Status::Appealed
        ) {
            return Err(Error::WrongStatus);
        }
        let bounty = p.policy.tiers.get(severity).ok_or(Error::BadSeverity)?;
        // Return the reservation to the pool, then pay the final tier from it.
        release(&mut p, &mut r);
        if bounty > p.pool {
            return Err(Error::InsufficientPool);
        }
        p.pool -= bounty;
        r.severity = severity;
        r.status = Status::Accepted;
        r.grounds = Grounds::None;
        r.review_by = None;
        decide(&env, &mut r);
        settle_with(&env, &p, &mut r, bounty)
    }

    /// Declines a report. The bounty stays held until the report is public, so
    /// the decision can be judged against the text while money is still there.
    pub fn decline(env: Env, report: u32, reason: Reason) -> Result<(), Error> {
        let (_, mut r) = load_as_owner(&env, report)?;
        check_undecided(&env, &r)?;
        r.status = Status::Declined;
        r.grounds = Grounds::Reason(reason);
        decide(&env, &mut r);
        save_moved(&env, &r, 0)
    }

    /// Claims the finding was already known, citing the log.
    ///
    /// `leaf` is the finding's hash and `path` its Merkle path (empty when the
    /// entry holds a single finding). The entry must be older than the report.
    pub fn claim_duplicate(
        env: Env,
        report: u32,
        log: u32,
        leaf: BytesN<32>,
        path: Vec<BytesN<32>>,
    ) -> Result<(), Error> {
        let (_, mut r) = load_as_owner(&env, report)?;
        check_undecided(&env, &r)?;
        let entry: LogEntry = get(&env, &Key::Log(r.program, log))?;
        if entry.logged_at >= r.filed_at {
            return Err(Error::NotPrior);
        }
        if path.len() > MAX_PROOF || merkle_root(&env, &leaf, &path) != entry.root {
            return Err(Error::NotInLog);
        }
        r.status = Status::DuplicateClaimed;
        r.grounds = Grounds::Prior(Prior {
            log,
            logged_at: entry.logged_at,
            leaf,
        });
        decide(&env, &mut r);
        save_moved(&env, &r, 0)
    }

    /// Publishes the prior finding behind a duplicate claim. The text must hash
    /// to the leaf that was cited, so it cannot be written after the fact.
    pub fn prove_prior(env: Env, report: u32, salt: BytesN<32>, text: Bytes) -> Result<(), Error> {
        let (mut p, mut r) = load_as_owner(&env, report)?;
        let (Status::DuplicateClaimed, Grounds::Prior(prior)) = (r.status, r.grounds.clone())
        else {
            return Err(Error::WrongStatus);
        };
        if text.len() > MAX_TEXT {
            return Err(Error::TooLarge);
        }
        if finding_leaf(&env, r.program, &salt, &text) != prior.leaf {
            return Err(Error::NotInLog);
        }
        put(&env, &Key::PriorText(report), &text);
        r.status = Status::DuplicateProven;
        if r.opened_at.is_some() || p.policy.reviewer.is_none() {
            refuse(&env, &mut p, &mut r);
        }
        put(&env, &Key::Program(p.id), &p);
        save_moved(&env, &r, 0)
    }

    /// Opens a report after its deadline. Anyone can call this.
    ///
    /// `beacon` is drand's signature for the report's round. `sigma` and `key`
    /// come from decrypting the seal with it.
    pub fn open(
        env: Env,
        report: u32,
        beacon: BytesN<96>,
        sigma: BytesN<32>,
        key: BytesN<32>,
    ) -> Result<(), Error> {
        let mut r = load_report(&env, report)?;
        if r.opened_at.is_some() {
            return Err(Error::AlreadyOpen);
        }
        // The seal's author and the program both know the key early. Requiring
        // the beacon means neither can open the report here ahead of time.
        let beacon_key = Key::Beacon(r.round);
        if !env.storage().temporary().has(&beacon_key) {
            if !drand::verify_beacon(&env, r.round, &beacon) {
                return Err(Error::BadBeacon);
            }
            env.storage().temporary().set(&beacon_key, &true);
        }
        let seal: Seal = get(&env, &Key::Seal(handle_of(&env, report)?))?;
        if !drand::opens_seal(&env, &seal.u, &seal.w, &sigma, &key) {
            return Err(Error::BadKey);
        }

        let mut p = load_program(&env, r.program)?;
        r.opened_at = Some(env.ledger().timestamp());
        r.key = Some(key.clone());
        if matches!(r.status, Status::Declined | Status::DuplicateProven) {
            refuse(&env, &mut p, &mut r);
        }
        let stake = core::mem::take(&mut r.stake);
        put(&env, &Key::Program(p.id), &p);
        put_report(&env, &r)?;
        pay(&env, &p.token, &r.reporter, stake);
        Opened {
            program: r.program,
            report,
            key,
        }
        .publish(&env);
        Ok(())
    }

    /// The named reviewer confirms the role, so researchers know it is real.
    pub fn agree_to_review(env: Env, program: u32) -> Result<(), Error> {
        let mut p = load_program(&env, program)?;
        let reviewer = p.policy.reviewer.clone().ok_or(Error::NotFound)?;
        reviewer.require_auth();
        p.reviewer_agreed = true;
        put(&env, &Key::Program(program), &p);
        ReviewerAgreed { program, reviewer }.publish(&env);
        Ok(())
    }

    /// Asks the reviewer to overrule a refusal. Possible once the report is
    /// public, so the reviewer and everyone else can read what was refused.
    /// The reporter puts the stake down again and loses it if the appeal fails.
    pub fn appeal(env: Env, report: u32) -> Result<(), Error> {
        let mut r = load_report(&env, report)?;
        r.reporter.require_auth();
        if !matches!(r.status, Status::Declined | Status::DuplicateProven) {
            return Err(Error::WrongStatus);
        }
        let now = env.ledger().timestamp();
        if now > r.review_by.ok_or(Error::WrongStatus)? {
            return Err(Error::TooLate);
        }
        let p = load_program(&env, r.program)?;
        r.status = Status::Appealed;
        r.review_by = Some(now + p.policy.appeal);
        r.stake = p.policy.stake;
        save_moved(&env, &r, 0)?;
        if r.stake > 0 {
            TokenClient::new(&env, &p.token).transfer(
                &r.reporter,
                env.current_contract_address(),
                &r.stake,
            );
        }
        Ok(())
    }

    /// The reviewer's decision, which is final: a tier to pay, or nothing. The
    /// payment cannot exceed what was held when the report was filed.
    pub fn rule(env: Env, report: u32, award: Option<u32>) -> Result<(), Error> {
        let mut r = load_report(&env, report)?;
        let mut p = load_program(&env, r.program)?;
        p.policy
            .reviewer
            .as_ref()
            .ok_or(Error::WrongStatus)?
            .require_auth();
        if r.status != Status::Appealed {
            return Err(Error::WrongStatus);
        }
        if r.review_by.is_some_and(|by| env.ledger().timestamp() > by) {
            return Err(Error::TooLate);
        }
        let payout = match award {
            Some(tier) => {
                let bounty = p.policy.tiers.get(tier).ok_or(Error::BadSeverity)?;
                r.severity = tier;
                r.status = Status::AppealWon;
                bounty.min(r.reserved)
            }
            None => {
                p.pool += core::mem::take(&mut r.stake);
                r.status = Status::AppealLost;
                0
            }
        };
        r.review_by = None;
        release(&mut p, &mut r);
        p.pool -= payout;
        settle_with(&env, &p, &mut r, payout)
    }

    /// Enforces a missed deadline. Anyone can call this.
    pub fn settle(env: Env, report: u32) -> Result<Status, Error> {
        let mut r = load_report(&env, report)?;
        let mut p = load_program(&env, r.program)?;
        let now = env.ledger().timestamp();
        let grace_over = now > r.opens_at + p.policy.prove;
        let proof_due = r.opened_at.map(|t| t.max(r.opens_at) + p.policy.prove);

        let review_over = r.review_by.is_some_and(|by| now > by);

        let payout = match r.status {
            Status::Filed if now > r.ack_by => {
                r.status = Status::Silent;
                p.policy.silence.min(r.reserved)
            }
            Status::Acknowledged if now > r.opens_at => {
                r.status = Status::Silent;
                p.policy.silence.min(r.reserved)
            }
            Status::DuplicateClaimed if proof_due.is_some_and(|due| now > due) => {
                r.status = Status::DuplicateUnproven;
                r.reserved
            }
            Status::Declined | Status::DuplicateClaimed | Status::DuplicateProven
                if grace_over && r.opened_at.is_none() =>
            {
                // Sealed badly on purpose or by mistake: there is no report.
                p.pool += core::mem::take(&mut r.stake);
                r.status = Status::Unopened;
                0
            }
            // Nobody appealed in time.
            Status::Declined | Status::DuplicateProven if review_over => {
                r.review_by = None;
                0
            }
            Status::Appealed if review_over => {
                r.review_by = None;
                r.status = Status::Unreviewed;
                0
            }
            Status::Filed
            | Status::Acknowledged
            | Status::Declined
            | Status::DuplicateClaimed
            | Status::Appealed => return Err(Error::TooEarly),
            Status::DuplicateProven if r.review_by.is_some() => return Err(Error::TooEarly),
            _ => return Err(Error::WrongStatus),
        };
        release(&mut p, &mut r);
        p.pool -= payout;
        settle_with(&env, &p, &mut r, payout)?;
        Ok(r.status)
    }

    // ---- Reads ------------------------------------------------------------

    pub fn program(env: Env, id: u32) -> Result<Program, Error> {
        load_program(&env, id)
    }

    pub fn report(env: Env, id: u32) -> Result<Report, Error> {
        load_report(&env, id)
    }

    pub fn seal(env: Env, id: u32) -> Result<Seal, Error> {
        get(&env, &Key::Seal(handle_of(&env, id)?))
    }

    /// The published prior finding for a report, if there is one.
    pub fn prior_text(env: Env, id: u32) -> Option<Bytes> {
        env.storage().persistent().get(&Key::PriorText(id))
    }

    /// `(programs, reports)`.
    pub fn counts(env: Env) -> (u32, u32) {
        let count = |key| env.storage().instance().get(&key).unwrap_or(0);
        (count(Key::Programs), count(Key::Reports))
    }

    pub fn programs(env: Env, start: u32, limit: u32) -> Vec<Program> {
        page(&env, start, limit, |i| Some(Key::Program(i)))
    }

    pub fn reports(env: Env, start: u32, limit: u32) -> Vec<Report> {
        page(&env, start, limit, |i| {
            handle_of(&env, i).ok().map(Key::Report)
        })
    }

    pub fn logs(env: Env, program: u32, start: u32, limit: u32) -> Vec<LogEntry> {
        page(&env, start, limit, |i| Some(Key::Log(program, i)))
    }
}

// ---- Rules ----------------------------------------------------------------

fn check_policy(policy: &Policy) -> Result<(), Error> {
    let times_ok = (MIN_WINDOW..=MAX_WINDOW).contains(&policy.window)
        && (1..=MAX_ACK).contains(&policy.ack)
        && policy.ack <= policy.window
        && (1..=MAX_PROVE).contains(&policy.prove);
    let mut floor = 0;
    let tiers_ok = policy.tiers.len() == TIERS
        && policy.tiers.iter().all(|t| {
            let rising = t >= floor;
            floor = t;
            rising
        });
    // Silence may never pay better than the lowest valid report.
    let lowest = policy.tiers.get(0).unwrap_or(0);
    let amounts_ok = (0..=lowest).contains(&policy.silence) && policy.stake >= 0;
    let appeal_ok = policy.reviewer.is_none() || (1..=MAX_APPEAL).contains(&policy.appeal);
    if times_ok && tiers_ok && amounts_ok && appeal_ok {
        Ok(())
    } else {
        Err(Error::BadPolicy)
    }
}

/// Filed reports must be answered by `ack_by`, acknowledged ones by `opens_at`.
fn check_in_time(env: &Env, r: &Report) -> Result<(), Error> {
    let due = if r.status == Status::Filed {
        r.ack_by
    } else {
        r.opens_at
    };
    if env.ledger().timestamp() > due {
        return Err(Error::TooLate);
    }
    Ok(())
}

fn check_undecided(env: &Env, r: &Report) -> Result<(), Error> {
    if !matches!(r.status, Status::Filed | Status::Acknowledged) {
        return Err(Error::WrongStatus);
    }
    check_in_time(env, r)
}

fn decide(env: &Env, r: &mut Report) {
    r.decided_at = Some(env.ledger().timestamp());
}

/// A refusal of a public report. Without a reviewer it is final and frees the
/// bounty. With one, the bounty stays held while the reporter can appeal.
fn refuse(env: &Env, p: &mut Program, r: &mut Report) {
    if p.policy.reviewer.is_some() {
        r.review_by = Some(env.ledger().timestamp() + p.policy.appeal);
    } else {
        release(p, r);
    }
}

/// Moves a report's reservation back to the free pool.
fn release(p: &mut Program, r: &mut Report) {
    let held = core::mem::take(&mut r.reserved);
    p.reserved -= held;
    p.pool += held;
}

/// Stores a final state, then pays the bounty and returns the stake.
fn settle_with(env: &Env, p: &Program, r: &mut Report, payout: i128) -> Result<(), Error> {
    r.paid = payout;
    let stake = core::mem::take(&mut r.stake);
    put(env, &Key::Program(p.id), p);
    save_moved(env, r, payout)?;
    pay(env, &p.token, &r.reporter, payout + stake);
    Ok(())
}

fn save_moved(env: &Env, r: &Report, paid: i128) -> Result<(), Error> {
    put_report(env, r)?;
    Moved {
        program: r.program,
        report: r.id,
        status: r.status,
        paid,
    }
    .publish(env);
    Ok(())
}

// ---- Hashing --------------------------------------------------------------

/// `sha256(0x00 || program || salt || text)`. Binding the program id stops one
/// program from citing another's finding.
fn finding_leaf(env: &Env, program: u32, salt: &BytesN<32>, text: &Bytes) -> BytesN<32> {
    let mut input = Bytes::from_array(env, &[0]);
    input.extend_from_array(&program.to_be_bytes());
    input.append(salt.as_ref());
    input.append(text);
    env.crypto().sha256(&input).to_bytes()
}

/// Folds a sorted-pair Merkle path: `sha256(0x01 || min || max)` at each step.
fn merkle_root(env: &Env, leaf: &BytesN<32>, path: &Vec<BytesN<32>>) -> BytesN<32> {
    path.iter().fold(leaf.clone(), |node, sibling| {
        let (a, b) = if node < sibling {
            (node, sibling)
        } else {
            (sibling, node)
        };
        let mut input = Bytes::from_array(env, &[1]);
        input.append(a.as_ref());
        input.append(b.as_ref());
        env.crypto().sha256(&input).to_bytes()
    })
}

// ---- Storage --------------------------------------------------------------

fn next_id(env: &Env, counter: &Key) -> u32 {
    let store = env.storage().instance();
    let id: u32 = store.get(counter).unwrap_or(0);
    store.set(counter, &(id + 1));
    let max = env.storage().max_ttl();
    store.extend_ttl(max / 2, max);
    id
}

/// Writes an entry and keeps it alive as long as the network allows (about 180
/// days), which is longer than the longest embargo plus its proof window.
fn put<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    let store = env.storage().persistent();
    store.set(key, value);
    let max = env.storage().max_ttl();
    store.extend_ttl(key, max / 2, max);
}

fn get<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(
    env: &Env,
    key: &Key,
) -> Result<V, Error> {
    env.storage().persistent().get(key).ok_or(Error::NotFound)
}

/// Where a report lives. Includes the author, who has signed, so nobody can take
/// another report's place by copying its seal.
fn report_handle(env: &Env, reporter: &Address, seal: &Seal) -> BytesN<32> {
    let mut input = reporter.to_xdr(env);
    input.append(seal.u.as_ref());
    env.crypto().sha256(&input).to_bytes()
}

/// Records a report's handle under its number. The entry is full-size from the
/// start and only ever overwritten in place, so its size never changes.
fn index_report(env: &Env, id: u32, handle: &BytesN<32>) {
    let key = Key::Index(id / INDEX_SLOTS);
    let block: Bytes = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Bytes::from_array(env, &[0; (INDEX_SLOTS * HANDLE_LEN) as usize]));
    let at = id % INDEX_SLOTS * HANDLE_LEN;
    let mut next = block.slice(..at);
    next.append(handle.as_ref());
    next.append(&block.slice(at + HANDLE_LEN..));
    put(env, &key, &next);
}

fn handle_of(env: &Env, id: u32) -> Result<BytesN<32>, Error> {
    let count: u32 = env.storage().instance().get(&Key::Reports).unwrap_or(0);
    if id >= count {
        return Err(Error::NotFound);
    }
    let block: Bytes = get(env, &Key::Index(id / INDEX_SLOTS))?;
    let at = id % INDEX_SLOTS * HANDLE_LEN;
    block
        .slice(at..at + HANDLE_LEN)
        .try_into()
        .map_err(|_| Error::NotFound)
}

fn put_report(env: &Env, r: &Report) -> Result<(), Error> {
    put(env, &Key::Report(handle_of(env, r.id)?), r);
    Ok(())
}

fn load_program(env: &Env, id: u32) -> Result<Program, Error> {
    get(env, &Key::Program(id))
}

fn load_report(env: &Env, id: u32) -> Result<Report, Error> {
    get(env, &Key::Report(handle_of(env, id)?))
}

fn load_as_owner(env: &Env, report: u32) -> Result<(Program, Report), Error> {
    let r = load_report(env, report)?;
    let p = load_program(env, r.program)?;
    p.owner.require_auth();
    Ok((p, r))
}

fn page<V>(env: &Env, start: u32, limit: u32, key: impl Fn(u32) -> Option<Key>) -> Vec<V>
where
    V: soroban_sdk::IntoVal<Env, soroban_sdk::Val> + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    let mut out = Vec::new(env);
    for i in start..start.saturating_add(limit.min(MAX_PAGE)) {
        match key(i).and_then(|k| env.storage().persistent().get(&k)) {
            Some(item) => out.push_back(item),
            None => break,
        }
    }
    out
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        TokenClient::new(env, token).transfer(&env.current_contract_address(), to, &amount);
    }
}
