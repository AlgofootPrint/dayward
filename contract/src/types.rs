use soroban_sdk::{contracterror, contracttype, Address, Bytes, BytesN, String, Vec};

/// Number of severity tiers: low, medium, high, critical.
pub const TIERS: u32 = 4;

/// The promises a program makes. Fixed at registration, so a report is always
/// judged by the terms its author read.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Policy {
    /// Shortest embargo the program accepts, in seconds.
    pub window: u64,
    /// Seconds the program has to respond at all.
    pub ack: u64,
    /// Seconds after the deadline to publish the prior finding behind a
    /// duplicate claim. Also the grace period for opening a report.
    pub prove: u64,
    /// Bounty per severity tier, lowest first.
    pub tiers: Vec<i128>,
    /// Paid to the reporter if the program goes silent.
    pub silence: i128,
    /// Refundable deposit a reporter puts down.
    pub stake: i128,
    /// Someone outside the team who can overrule it. Optional.
    pub reviewer: Option<Address>,
    /// Seconds to appeal, and then seconds for the reviewer to rule.
    pub appeal: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Program {
    pub id: u32,
    pub owner: Address,
    pub token: Address,
    pub name: String,
    pub url: String,
    /// X25519 key that reports are also sealed to, so the team can read them now.
    pub box_key: BytesN<32>,
    pub policy: Policy,
    /// Unreserved funds. The owner can withdraw these.
    pub pool: i128,
    /// Funds held against undecided reports. Nobody can withdraw these.
    pub reserved: i128,
    /// Entries in the findings log.
    pub logs: u32,
    /// Whether the named reviewer has confirmed the role.
    pub reviewer_agreed: bool,
    pub reports: u32,
}

/// One entry in a program's findings log: a hash and the time it was fixed.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct LogEntry {
    /// A finding's leaf hash, or the Merkle root over several.
    pub root: BytesN<32>,
    pub logged_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    /// Waiting for a first response.
    Filed = 0,
    /// The program has responded but not decided.
    Acknowledged = 1,
    /// Paid at a tier.
    Accepted = 2,
    /// Turned down. The bounty stays held until the report is public.
    Declined = 3,
    /// "We already knew", backed by a log entry that is older than the report.
    DuplicateClaimed = 4,
    /// The prior finding was published and matches the log.
    DuplicateProven = 5,
    /// The prior finding was never published. Bounty paid.
    DuplicateUnproven = 6,
    /// The program missed a deadline. Silence fee paid.
    Silent = 7,
    /// The report could not be opened after its deadline. Stake forfeited.
    Unopened = 8,
    /// The reporter has asked the reviewer to overrule a refusal.
    Appealed = 9,
    /// The reviewer overruled the program. Bounty paid.
    AppealWon = 10,
    /// The reviewer agreed with the program. The appeal's stake went to the pool.
    AppealLost = 11,
    /// The reviewer missed the deadline, so the refusal stands.
    Unreviewed = 12,
    /// Paid at a lower tier than the reporter claimed.
    Reduced = 13,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Reason {
    NotReproducible = 0,
    OutOfScope = 1,
    NotSecurity = 2,
}

/// A program's claim that it knew first.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Prior {
    pub log: u32,
    pub logged_at: u64,
    pub leaf: BytesN<32>,
}

/// What an unfavourable decision rests on.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Grounds {
    None,
    Reason(Reason),
    Prior(Prior),
    /// Someone else reported it first: the number of that report.
    Earlier(u32),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Report {
    pub id: u32,
    pub program: u32,
    pub reporter: Address,
    /// Tier the reporter claimed. Never changes.
    pub claimed: u32,
    /// The tier claimed, or the one it was paid at.
    pub severity: u32,
    pub filed_at: u64,
    /// A response is due by this time.
    pub ack_by: u64,
    /// drand round whose signature opens the report.
    pub round: u64,
    /// When that round is published.
    pub opens_at: u64,
    pub status: Status,
    pub reserved: i128,
    pub stake: i128,
    pub paid: i128,
    pub decided_at: Option<u64>,
    pub grounds: Grounds,
    pub opened_at: Option<u64>,
    /// While a refusal can be appealed, or an appeal decided: when that ends.
    pub review_by: Option<u64>,
    /// The content key, once the seal has been opened on-chain.
    pub key: Option<BytesN<32>>,
}

/// The sealed report itself. Held on-chain so nobody can lose it.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Seal {
    /// tlock ciphertext of the content key: `U` (uncompressed G2), `V`, `W`.
    pub u: BytesN<192>,
    pub v: BytesN<32>,
    pub w: BytesN<32>,
    /// The report, encrypted under the content key. Public after the deadline.
    pub ciphertext: Bytes,
    /// Encrypted to the program only: the seal's secrets and any private notes.
    pub team_box: Bytes,
}

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Programs,
    Reports,
    Program(u32),
    Log(u32, u32),
    /// Reports and seals are stored under a handle derived from their author and
    /// contents, never from a counter. See `Dayward::file`.
    Report(BytesN<32>),
    Seal(BytesN<32>),
    /// Fixed-size block of handles, mapping report numbers to storage.
    Index(u32),
    /// Text of a prior finding published for a report.
    PriorText(u32),
    /// Rounds whose beacon this contract has already verified.
    Beacon(u64),
    /// Money of one token that an account could not receive when it was due.
    Owed(Address, Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    BadPolicy = 2,
    BadAmount = 3,
    BadSeverity = 4,
    /// The round is sooner than the program's embargo window, or too far out.
    BadRound = 5,
    TooLarge = 6,
    /// The report's status does not allow this action.
    WrongStatus = 7,
    /// The deadline for this action has passed.
    TooLate = 8,
    /// The deadline this action waits for has not passed.
    TooEarly = 9,
    /// The log entry is not older than the report.
    NotPrior = 10,
    /// The finding is not part of the cited log entry, or the text does not match.
    NotInLog = 11,
    /// The signature is not drand's beacon for this round.
    BadBeacon = 12,
    /// The key does not open this seal.
    BadKey = 13,
    AlreadyOpen = 14,
    InsufficientPool = 15,
    /// This author has already filed this exact seal.
    AlreadyFiled = 16,
    /// After refusing a report, a program can only accept it at the tier claimed.
    TooLow = 17,
}
