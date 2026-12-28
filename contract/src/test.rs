#![cfg(test)]
extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, IntoVal, String, Vec,
};

use crate::{drand, Dayward, DaywardClient, Error, Policy, Reason, Seal, Status};

/// Decodes a hex literal at compile time, for the generated fixture.
const fn hex<const N: usize, const M: usize>(s: &[u8; M]) -> [u8; N] {
    const fn nibble(c: u8) -> u8 {
        if c <= b'9' {
            c - b'0'
        } else {
            c - b'a' + 10
        }
    }
    assert!(M == N * 2);
    let mut out = [0; N];
    let mut i = 0;
    while i < N {
        out[i] = nibble(s[i * 2]) << 4 | nibble(s[i * 2 + 1]);
        i += 1;
    }
    out
}

mod fixture {
    use super::hex;
    include!("../testdata/fixture.rs");
}

const HOUR: u64 = 3600;
const TIERS: [i128; 4] = [100, 500, 2_000, 10_000];
const SILENCE: i128 = 50;
const STAKE: i128 = 5;
const FUNDS: i128 = 50_000;
const APPEAL: u64 = 8 * HOUR;

struct World {
    env: Env,
    app: DaywardClient<'static>,
    token: TokenClient<'static>,
    owner: Address,
    reporter: Address,
    opens_at: u64,
}

fn policy(env: &Env) -> Policy {
    Policy {
        window: 24 * HOUR,
        ack: 6 * HOUR,
        prove: 12 * HOUR,
        tiers: Vec::from_array(env, TIERS),
        silence: SILENCE,
        stake: STAKE,
        reviewer: None,
        appeal: 0,
    }
}

fn sealed(env: &Env) -> Seal {
    Seal {
        u: BytesN::from_array(env, &fixture::U),
        v: BytesN::from_array(env, &fixture::V),
        w: BytesN::from_array(env, &fixture::W),
        ciphertext: Bytes::from_slice(env, &fixture::CIPHERTEXT),
        team_box: Bytes::from_slice(env, &fixture::TEAM_BOX),
    }
}

impl World {
    /// A funded program, two days before the fixture's round is published.
    fn new() -> Self {
        Self::with_terms(|_| {})
    }

    /// The same, with someone who can overrule refusals.
    fn reviewed(appeal: u64) -> Self {
        Self::with_terms(|p| {
            p.reviewer = Some(Address::generate(p.tiers.env()));
            p.appeal = appeal;
        })
    }

    fn with_terms(change: impl Fn(&mut Policy)) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let opens_at = drand::round_time(fixture::ROUND).unwrap();
        env.ledger().set_timestamp(opens_at - 48 * HOUR);
        let app = DaywardClient::new(&env, &env.register(Dayward, ()));
        let issuer = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(issuer).address();
        let owner = Address::generate(&env);
        let reporter = Address::generate(&env);
        StellarAssetClient::new(&env, &asset).mint(&owner, &FUNDS);
        StellarAssetClient::new(&env, &asset).mint(&reporter, &1_000);
        let world = World {
            token: TokenClient::new(&env, &asset),
            env,
            app,
            owner,
            reporter,
            opens_at,
        };
        let mut terms = policy(&world.env);
        change(&mut terms);
        world.register(&terms);
        world.app.fund(&world.owner, &0, &FUNDS);
        world
    }

    fn register(&self, policy: &Policy) -> u32 {
        let s = |t| String::from_str(&self.env, t);
        let key = BytesN::from_array(&self.env, &[9; 32]);
        self.app.register(
            &self.owner,
            &self.token.address,
            &s("Harbor"),
            &s("https://example.org"),
            &key,
            policy,
        )
    }

    /// Files the fixture's seal as someone new, with the stake they need.
    fn file_as_stranger(&self, severity: u32) -> Option<u32> {
        let stranger = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token.address).mint(&stranger, &STAKE);
        self.app
            .try_file(
                &stranger,
                &0,
                &severity,
                &fixture::ROUND,
                &sealed(&self.env),
            )
            .ok()
            .map(|id| id.unwrap())
    }

    fn file(&self, severity: u32) -> u32 {
        self.app.file(
            &self.reporter,
            &0,
            &severity,
            &fixture::ROUND,
            &sealed(&self.env),
        )
    }

    /// A critical report that was declined and is now public.
    fn declined_and_public(&self) -> u32 {
        let id = self.file(3);
        self.app.decline(&id, &Reason::NotSecurity);
        self.at(self.opens_at);
        self.open(id).unwrap();
        id
    }

    fn log_batch(&self) -> u32 {
        self.app
            .log(&0, &BytesN::from_array(&self.env, &fixture::ROOT))
    }

    fn claim(&self, report: u32, log: u32, finding: usize) -> Result<(), Error> {
        let (_, _, leaf, path) = &fixture::FINDINGS[finding];
        let mut proof = Vec::new(&self.env);
        for node in path.iter() {
            proof.push_back(BytesN::from_array(&self.env, node));
        }
        flat(self.app.try_claim_duplicate(
            &report,
            &log,
            &BytesN::from_array(&self.env, leaf),
            &proof,
        ))
    }

    fn prove(&self, report: u32, finding: usize) -> Result<(), Error> {
        let (text, salt, _, _) = &fixture::FINDINGS[finding];
        let text: std::vec::Vec<u8> = text
            .chunks(2)
            .map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap(), 16).unwrap())
            .collect();
        flat(self.app.try_prove_prior(
            &report,
            &BytesN::from_array(&self.env, salt),
            &Bytes::from_slice(&self.env, &text),
        ))
    }

    fn open(&self, report: u32) -> Result<(), Error> {
        self.open_with(report, fixture::BEACON, fixture::SIGMA, fixture::KEY)
    }

    fn open_with(
        &self,
        report: u32,
        beacon: [u8; 96],
        sigma: [u8; 32],
        key: [u8; 32],
    ) -> Result<(), Error> {
        flat(self.app.try_open(
            &report,
            &BytesN::from_array(&self.env, &beacon),
            &BytesN::from_array(&self.env, &sigma),
            &BytesN::from_array(&self.env, &key),
        ))
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    fn wait(&self, secs: u64) {
        self.at(self.env.ledger().timestamp() + secs);
    }

    fn earned(&self) -> i128 {
        self.token.balance(&self.reporter) - 1_000
    }

    /// Every token the contract holds is owed to exactly one party.
    fn check_solvent(&self) {
        let (programs, reports) = self.app.counts();
        let mut owed = 0;
        for i in 0..programs {
            let p = self.app.program(&i);
            assert!(p.pool >= 0 && p.reserved >= 0);
            let held: i128 = (0..reports)
                .map(|r| self.app.report(&r))
                .filter(|r| r.program == i)
                .map(|r| r.reserved)
                .sum();
            assert_eq!(p.reserved, held);
            owed += p.pool + p.reserved;
        }
        owed += (0..reports)
            .map(|r| self.app.report(&r).stake)
            .sum::<i128>();
        assert_eq!(self.token.balance(&self.app.address), owed);
    }
}

type Outcome<T, E> = Result<Result<T, E>, Result<Error, soroban_sdk::InvokeError>>;

fn flat<T, E: std::fmt::Debug>(r: Outcome<T, E>) -> Result<T, Error> {
    match r {
        Ok(v) => Ok(v.unwrap()),
        Err(e) => Err(e.expect("contract error, not a trap")),
    }
}

// ---- Sealing ----------------------------------------------------------------

#[test]
fn a_seal_made_in_typescript_opens_with_the_real_beacon() {
    let w = World::new();
    let id = w.file(3);
    w.at(w.opens_at);
    w.open(id).unwrap();
    let r = w.app.report(&id);
    assert_eq!(r.key, Some(BytesN::from_array(&w.env, &fixture::KEY)));
    assert_eq!(r.opened_at, Some(w.opens_at));
    assert_eq!(w.earned(), 0, "stake comes back");
    assert_eq!(w.open(id), Err(Error::AlreadyOpen));
}

#[test]
fn opening_fits_well_inside_mainnet_limits() {
    let w = World::new();
    let id = w.file(3);
    w.at(w.opens_at);
    w.open(id).unwrap();
    let used = w.env.cost_estimate().resources();
    std::println!("open: {} instructions", used.instructions);
    assert!(used.instructions < 100_000_000);
}

#[test]
fn a_beacon_for_another_round_is_rejected() {
    let w = World::new();
    let id = w
        .app
        .file(&w.reporter, &0, &0, &(fixture::ROUND + 1), &sealed(&w.env));
    assert_eq!(w.open(id), Err(Error::BadBeacon));
}

#[test]
fn a_wrong_key_or_sigma_is_rejected() {
    let w = World::new();
    let id = w.file(0);
    let flip = |mut b: [u8; 32]| {
        b[31] ^= 1;
        b
    };
    let (sigma, key) = (fixture::SIGMA, fixture::KEY);
    assert_eq!(
        w.open_with(id, fixture::BEACON, sigma, flip(key)),
        Err(Error::BadKey)
    );
    assert_eq!(
        w.open_with(id, fixture::BEACON, flip(sigma), key),
        Err(Error::BadKey)
    );
    assert_eq!(w.app.report(&id).opened_at, None);
}

#[test]
fn a_seal_with_a_swapped_u_cannot_be_opened() {
    let w = World::new();
    let mut seal = sealed(&w.env);
    // Any other valid point: the beacon public key's generator, G2.
    seal.u = BytesN::from_array(&w.env, &[0; 192]);
    let id = w.app.file(&w.reporter, &0, &0, &fixture::ROUND, &seal);
    assert_eq!(w.open(id), Err(Error::BadKey));
}

// ---- Decisions --------------------------------------------------------------

#[test]
fn accepting_pays_at_once_and_returns_the_stake() {
    let w = World::new();
    let id = w.file(3);
    assert_eq!(w.earned(), -STAKE);
    w.app.acknowledge(&id);
    w.app.accept(&id, &2);
    let r = w.app.report(&id);
    assert_eq!((r.status, r.severity, r.paid), (Status::Accepted, 2, 2_000));
    assert_eq!(w.earned(), 2_000);
    assert_eq!(w.app.program(&0).pool, FUNDS - 2_000);
    w.check_solvent();
}

#[test]
fn an_accepted_report_still_becomes_public() {
    let w = World::new();
    let id = w.file(1);
    w.app.accept(&id, &1);
    w.at(w.opens_at);
    w.open(id).unwrap();
    assert_eq!(w.app.report(&id).status, Status::Accepted);
    assert_eq!(w.earned(), 500);
    w.check_solvent();
}

#[test]
fn reserved_money_cannot_be_withdrawn() {
    let w = World::new();
    w.file(3);
    assert_eq!(
        w.app.try_withdraw(&0, &(FUNDS - 9_999)),
        Err(Ok(Error::InsufficientPool))
    );
    w.app.withdraw(&0, &(FUNDS - 10_000));
    assert_eq!(w.app.program(&0).reserved, 10_000);
    w.check_solvent();
}

#[test]
fn a_declined_bounty_is_held_until_the_report_is_public() {
    let w = World::new();
    let id = w.file(3);
    w.app.decline(&id, &Reason::NotSecurity);
    assert_eq!(w.app.program(&0).reserved, 10_000);
    w.at(w.opens_at);
    w.open(id).unwrap();
    assert_eq!(w.app.program(&0).reserved, 0);
    // The program may still correct itself once everyone can read it.
    w.app.accept(&id, &3);
    assert_eq!(w.earned(), 10_000);
    w.check_solvent();
}

#[test]
fn an_empty_pool_does_not_block_a_disclosure() {
    let w = World::new();
    w.app.withdraw(&0, &(FUNDS - 30));
    let id = w.file(3);
    assert_eq!(w.app.report(&id).reserved, 30);
    assert_eq!(w.app.try_accept(&id, &3), Err(Ok(Error::InsufficientPool)));
    w.wait(7 * HOUR);
    assert_eq!(w.app.settle(&id), Status::Silent);
    assert_eq!(w.earned(), 30);
    w.check_solvent();
}

// ---- Prior knowledge --------------------------------------------------------

#[test]
fn a_proven_duplicate_releases_the_bounty() {
    let w = World::new();
    let log = w.log_batch();
    w.wait(1);
    let id = w.file(3);
    // The fifth leaf has a shorter path than the others.
    w.claim(id, log, 4).unwrap();
    w.at(w.opens_at);
    w.open(id).unwrap();
    w.prove(id, 4).unwrap();
    let r = w.app.report(&id);
    assert_eq!((r.status, r.paid), (Status::DuplicateProven, 0));
    assert_eq!(
        w.app.prior_text(&id),
        Some(Bytes::from_slice(&w.env, b"five"))
    );
    assert_eq!(w.app.program(&0).pool, FUNDS);
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::WrongStatus)));
    w.check_solvent();
}

#[test]
fn every_leaf_of_a_typescript_batch_is_accepted() {
    for finding in 0..fixture::FINDINGS.len() {
        let w = World::new();
        let log = w.log_batch();
        w.wait(1);
        let id = w.file(0);
        w.claim(id, log, finding).unwrap();
        w.prove(id, finding).unwrap();
    }
}

#[test]
fn a_finding_logged_after_the_report_is_rejected() {
    let w = World::new();
    let id = w.file(3);
    // Same ledger counts as "not before".
    let same = w.log_batch();
    assert_eq!(w.claim(id, same, 0), Err(Error::NotPrior));
    w.wait(HOUR);
    let later = w.log_batch();
    assert_eq!(w.claim(id, later, 0), Err(Error::NotPrior));
    assert_eq!(w.app.report(&id).status, Status::Filed);
}

#[test]
fn an_unproven_duplicate_pays_the_full_bounty() {
    let w = World::new();
    let log = w.log_batch();
    w.wait(1);
    let id = w.file(3);
    w.claim(id, log, 0).unwrap();
    assert_eq!(w.prove(id, 1), Err(Error::NotInLog), "a different finding");
    w.at(w.opens_at);
    w.open(id).unwrap();
    w.wait(12 * HOUR);
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::TooEarly)));
    w.wait(1);
    assert_eq!(w.app.settle(&id), Status::DuplicateUnproven);
    assert_eq!(w.earned(), 10_000);
    assert_eq!(w.prove(id, 0), Err(Error::WrongStatus), "too late now");
    w.check_solvent();
}

#[test]
fn a_leaf_outside_the_cited_entry_is_rejected() {
    let w = World::new();
    let log = w.app.log(&0, &BytesN::from_array(&w.env, &[1; 32]));
    w.wait(1);
    let id = w.file(0);
    assert_eq!(w.claim(id, log, 0), Err(Error::NotInLog));
    assert_eq!(w.claim(id, 99, 0), Err(Error::NotFound));
}

// ---- Deadlines --------------------------------------------------------------

#[test]
fn silence_pays_the_reporter() {
    let w = World::new();
    let id = w.file(3);
    w.wait(6 * HOUR);
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::TooEarly)));
    w.wait(1);
    assert_eq!(w.app.try_acknowledge(&id), Err(Ok(Error::TooLate)));
    assert_eq!(
        w.app.try_decline(&id, &Reason::OutOfScope),
        Err(Ok(Error::TooLate))
    );
    assert_eq!(w.app.settle(&id), Status::Silent);
    assert_eq!(w.earned(), SILENCE);
    assert_eq!(w.app.program(&0).pool, FUNDS - SILENCE);
    w.check_solvent();
}

#[test]
fn acknowledging_and_then_going_quiet_is_still_silence() {
    let w = World::new();
    let id = w.file(3);
    w.app.acknowledge(&id);
    w.at(w.opens_at);
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::TooEarly)));
    w.wait(1);
    assert_eq!(w.app.settle(&id), Status::Silent);
    w.check_solvent();
}

#[test]
fn a_report_nobody_can_open_forfeits_its_stake() {
    let w = World::new();
    let id = w.file(3);
    w.app.decline(&id, &Reason::NotReproducible);
    w.at(w.opens_at + 12 * HOUR);
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::TooEarly)));
    w.wait(1);
    assert_eq!(w.app.settle(&id), Status::Unopened);
    assert_eq!(w.earned(), -STAKE);
    assert_eq!(w.app.program(&0).pool, FUNDS + STAKE);
    w.check_solvent();
}

#[test]
fn the_embargo_cannot_be_shorter_than_promised() {
    let w = World::new();
    let try_round = |round: u64| flat(w.app.try_file(&w.reporter, &0, &0, &round, &sealed(&w.env)));
    let soonest = fixture::ROUND - 24 * HOUR / drand::PERIOD;
    assert_eq!(try_round(soonest - 1), Err(Error::BadRound));
    assert_eq!(try_round(0), Err(Error::BadRound));
    assert_eq!(try_round(u64::MAX), Err(Error::BadRound));
    assert_eq!(try_round(soonest), Ok(0));
}

// ---- Input checks and authorisation ------------------------------------------

#[test]
fn bad_policies_are_rejected() {
    let w = World::new();
    let good = policy(&w.env);
    let cases = [
        Policy {
            window: 1,
            ..good.clone()
        },
        Policy {
            ack: 25 * HOUR,
            ..good.clone()
        },
        Policy {
            prove: 0,
            ..good.clone()
        },
        Policy {
            silence: 101,
            ..good.clone()
        },
        Policy {
            silence: -1,
            ..good.clone()
        },
        Policy {
            stake: -1,
            ..good.clone()
        },
        Policy {
            tiers: vec![&w.env, 1, 2, 3],
            ..good.clone()
        },
        Policy {
            tiers: vec![&w.env, 100, 500, 400, 900],
            ..good.clone()
        },
        Policy {
            tiers: vec![&w.env, -1, 0, 0, 0],
            ..good
        },
    ];
    for bad in cases {
        let s = String::from_str(&w.env, "x");
        let key = BytesN::from_array(&w.env, &[9; 32]);
        let got = w
            .app
            .try_register(&w.owner, &w.token.address, &s, &s, &key, &bad);
        assert_eq!(got, Err(Ok(Error::BadPolicy)), "{bad:?}");
    }
}

#[test]
fn oversized_and_empty_reports_are_rejected() {
    let w = World::new();
    for len in [0, 16_385] {
        let mut seal = sealed(&w.env);
        seal.ciphertext = Bytes::from_slice(&w.env, &std::vec![1; len]);
        let got = w.app.try_file(&w.reporter, &0, &0, &fixture::ROUND, &seal);
        assert_eq!(got, Err(Ok(Error::TooLarge)));
    }
}

#[test]
fn the_reporter_cannot_decide_their_own_report() {
    let w = World::new();
    let id = w.file(3);
    w.env.mock_auths(&[MockAuth {
        address: &w.reporter,
        invoke: &MockAuthInvoke {
            contract: &w.app.address,
            fn_name: "accept",
            args: (id, 3u32).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.app.try_accept(&id, &3).is_err());
    w.env.set_auths(&[]);
    assert!(w.app.try_acknowledge(&id).is_err());
    assert!(w.app.try_withdraw(&0, &1).is_err());
    assert!(w
        .app
        .try_log(&0, &BytesN::from_array(&w.env, &[0; 32]))
        .is_err());
    assert_eq!(w.app.report(&id).status, Status::Filed);
}

#[test]
fn opening_and_settling_need_no_authorisation() {
    let w = World::new();
    let id = w.file(0);
    w.env.set_auths(&[]);
    w.at(w.opens_at);
    w.open(id).unwrap();
    w.wait(1);
    assert_eq!(w.app.settle(&id), Status::Silent);
}

#[test]
fn numbering_works_across_index_blocks() {
    let w = World::new();
    for expected in 0..70 {
        assert_eq!(w.file_as_stranger(0), Some(expected));
    }
    for id in [0, 63, 64, 69] {
        assert_eq!(w.app.report(&id).id, id);
    }
    let page = w.app.reports(&60, &50);
    assert_eq!(page.len(), 10);
    assert_eq!(page.get(4).unwrap().id, 64);
    assert_eq!(w.app.try_report(&70), Err(Ok(Error::NotFound)));
    w.check_solvent();
}

#[test]
fn a_seal_can_be_filed_once_per_author() {
    let w = World::new();
    let id = w.file(3);
    let again = w
        .app
        .try_file(&w.reporter, &0, &3, &fixture::ROUND, &sealed(&w.env));
    assert_eq!(again, Err(Ok(Error::AlreadyFiled)));
    // Someone copying the seal gets their own entry and cannot displace the first.
    let copy = w.file_as_stranger(3).unwrap();
    assert_ne!(copy, id);
    assert_eq!(w.app.report(&id).reporter, w.reporter);
}

// ---- Appeals --------------------------------------------------------------

#[test]
fn a_reviewer_can_overrule_a_refusal() {
    let w = World::reviewed(APPEAL);
    let id = w.declined_and_public();
    // The money is still there to be argued over.
    assert_eq!(w.app.program(&0).reserved, TIERS[3]);
    w.app.appeal(&id);
    assert_eq!(w.earned(), -STAKE);
    w.app.rule(&id, &Some(2));
    let r = w.app.report(&id);
    assert_eq!(
        (r.status, r.paid, r.severity),
        (Status::AppealWon, TIERS[2], 2)
    );
    assert_eq!(w.earned(), TIERS[2]);
    assert_eq!(w.app.program(&0).reserved, 0);
    w.check_solvent();
}

#[test]
fn publishing_an_unrelated_finding_can_be_overruled() {
    let w = World::reviewed(APPEAL);
    let log = w.log_batch();
    w.wait(1);
    let id = w.file(3);
    w.claim(id, log, 0).unwrap();
    // Proving early must not free the money before anyone can appeal.
    w.prove(id, 0).unwrap();
    assert_eq!(flat(w.app.try_appeal(&id)), Err(Error::WrongStatus));
    assert_eq!(w.app.program(&0).reserved, TIERS[3]);
    w.at(w.opens_at);
    w.open(id).unwrap();
    w.app.appeal(&id);
    w.app.rule(&id, &Some(3));
    assert_eq!(w.earned(), TIERS[3]);
    w.check_solvent();
}

#[test]
fn a_failed_appeal_costs_the_stake_and_frees_the_bounty() {
    let w = World::reviewed(APPEAL);
    let id = w.declined_and_public();
    w.app.appeal(&id);
    w.app.rule(&id, &None);
    assert_eq!(w.app.report(&id).status, Status::AppealLost);
    assert_eq!(w.earned(), -STAKE);
    assert_eq!(w.app.program(&0).pool, FUNDS + STAKE);
    // Final: no second appeal, no second ruling.
    assert_eq!(flat(w.app.try_appeal(&id)), Err(Error::WrongStatus));
    assert_eq!(flat(w.app.try_rule(&id, &Some(3))), Err(Error::WrongStatus));
    w.check_solvent();
}

#[test]
fn an_absent_reviewer_leaves_the_refusal_standing() {
    let w = World::reviewed(APPEAL);
    let id = w.declined_and_public();
    w.app.appeal(&id);
    w.wait(APPEAL);
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::TooEarly)));
    w.wait(1);
    assert_eq!(flat(w.app.try_rule(&id, &Some(3))), Err(Error::TooLate));
    assert_eq!(w.app.settle(&id), Status::Unreviewed);
    assert_eq!(w.earned(), 0);
    assert_eq!(w.app.program(&0).pool, FUNDS);
    w.check_solvent();
}

#[test]
fn a_refusal_nobody_appeals_frees_the_bounty_once() {
    let w = World::reviewed(APPEAL);
    let id = w.declined_and_public();
    assert_eq!(w.app.try_settle(&id), Err(Ok(Error::TooEarly)));
    w.wait(APPEAL + 1);
    assert_eq!(flat(w.app.try_appeal(&id)), Err(Error::TooLate));
    assert_eq!(w.app.settle(&id), Status::Declined);
    assert_eq!(w.app.program(&0).pool, FUNDS);
    assert!(w.app.try_settle(&id).is_err());
    assert_eq!(flat(w.app.try_appeal(&id)), Err(Error::WrongStatus));
    w.check_solvent();
}

#[test]
fn a_team_can_give_in_during_an_appeal() {
    let w = World::reviewed(APPEAL);
    let id = w.declined_and_public();
    w.app.appeal(&id);
    w.app.accept(&id, &3);
    assert_eq!(w.earned(), TIERS[3]);
    assert_eq!(flat(w.app.try_rule(&id, &Some(3))), Err(Error::WrongStatus));
    w.check_solvent();
}

#[test]
fn an_award_cannot_exceed_what_was_held() {
    let w = World::reviewed(APPEAL);
    let id = w.file(0);
    w.app.decline(&id, &Reason::NotSecurity);
    w.at(w.opens_at);
    w.open(id).unwrap();
    w.app.appeal(&id);
    w.app.rule(&id, &Some(3));
    assert_eq!(w.earned(), TIERS[0]);
    w.check_solvent();
}

#[test]
fn each_appeal_step_needs_the_right_signature() {
    let w = World::reviewed(APPEAL);
    let reviewer = w.app.program(&0).policy.reviewer.unwrap();
    let signer = || w.env.auths()[0].0.clone();
    w.app.agree_to_review(&0);
    assert_eq!(signer(), reviewer);
    assert!(w.app.program(&0).reviewer_agreed);
    let id = w.declined_and_public();
    w.app.appeal(&id);
    assert_eq!(signer(), w.reporter);
    w.app.rule(&id, &Some(3));
    assert_eq!(signer(), reviewer);
}

#[test]
fn without_a_reviewer_a_refusal_is_final() {
    let w = World::new();
    let id = w.declined_and_public();
    assert_eq!(w.app.program(&0).reserved, 0);
    assert_eq!(flat(w.app.try_appeal(&id)), Err(Error::WrongStatus));
    assert!(w.app.try_agree_to_review(&0).is_err());
}

#[test]
fn a_team_cannot_review_itself() {
    let w = World::new();
    let mut terms = policy(&w.env);
    terms.appeal = APPEAL;
    terms.reviewer = Some(w.owner.clone());
    let s = |t| String::from_str(&w.env, t);
    let key = BytesN::from_array(&w.env, &[9; 32]);
    let own = w
        .app
        .try_register(&w.owner, &w.token.address, &s("a"), &s(""), &key, &terms);
    assert_eq!(own, Err(Ok(Error::BadPolicy)));
    terms.reviewer = Some(w.reporter.clone());
    terms.appeal = 0;
    let no_time = w
        .app
        .try_register(&w.owner, &w.token.address, &s("a"), &s(""), &key, &terms);
    assert_eq!(no_time, Err(Ok(Error::BadPolicy)));
}

/// Random walks over every action, checking after each step that the contract
/// holds exactly what it owes and that no report is paid twice.
#[test]
fn random_sequences_never_break_the_books() {
    let mut seed: u64 = 0x5eed;
    let mut next = |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    let mut landed = 0;
    let mut rulings = 0;
    for round in 0..8 {
        let w = if round % 4 == 0 {
            World::new()
        } else {
            World::reviewed(24 * HOUR)
        };
        // Close enough to the deadline that a walk usually gets well past it.
        w.at(w.opens_at - 26 * HOUR);
        let log = w.log_batch();
        w.wait(1);
        for severity in 0..4 {
            w.file_as_stranger(severity).unwrap();
        }
        // Start with refusals in play, or accepting ends most reports first.
        w.app.decline(&0, &Reason::NotSecurity);
        w.app.decline(&1, &Reason::OutOfScope);
        w.claim(2, log, 0).unwrap();
        for step in 0..90 {
            // Spend a third of the walk before the deadline and the rest after it.
            if step == 30 && w.env.ledger().timestamp() < w.opens_at {
                w.at(w.opens_at);
            }
            let (_, reports) = w.app.counts();
            let id = next(reports as u64 + 1) as u32;
            // The later steps need several things to line up, so try every report.
            let any = |act: &dyn Fn(u32) -> bool| (0..reports).any(act);
            let ok = match next(16) {
                0 | 1 if reports < 6 => w.file_as_stranger(next(4) as u32).is_some(),
                2 => w.app.try_acknowledge(&id).is_ok(),
                3 if next(4) == 0 => w.app.try_accept(&id, &(next(4) as u32)).is_ok(),
                4 => w.app.try_decline(&id, &Reason::OutOfScope).is_ok(),
                5 => w.claim(id, log, next(5) as usize).is_ok(),
                6 => w.prove(id, 0).is_ok(),
                7 | 13 => w.env.ledger().timestamp() >= w.opens_at && any(&|id| w.open(id).is_ok()),
                8 => w.app.try_settle(&id).is_ok(),
                9 => any(&|id| {
                    w.token.balance(&w.app.report(&id).reporter) >= STAKE
                        && w.app.try_appeal(&id).is_ok()
                }),
                10 | 11 => {
                    let award = [None, Some(0), Some(3)][next(3) as usize];
                    let ruled = any(&|id| w.app.try_rule(&id, &award).is_ok());
                    rulings += ruled as u32;
                    ruled
                }
                12 => w.app.try_withdraw(&0, &(next(20_000) as i128 + 1)).is_ok(),
                _ => {
                    w.wait(next(6) * HOUR);
                    true
                }
            };
            landed += ok as u32;
            w.check_solvent();
        }
    }
    assert!(landed > 100, "the walk should mostly do things: {landed}");
    assert!(rulings > 3, "the walk should reach rulings: {rulings}");
}
