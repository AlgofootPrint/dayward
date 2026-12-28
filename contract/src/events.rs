use soroban_sdk::{contractevent, Address, BytesN};

use crate::types::Status;

#[contractevent]
pub struct Registered {
    #[topic]
    pub program: u32,
    pub owner: Address,
}

#[contractevent]
pub struct ReviewerAgreed {
    #[topic]
    pub program: u32,
    pub reviewer: Address,
}

#[contractevent]
pub struct Logged {
    #[topic]
    pub program: u32,
    pub index: u32,
    pub root: BytesN<32>,
}

#[contractevent]
pub struct ReportFiled {
    #[topic]
    pub program: u32,
    #[topic]
    pub report: u32,
    pub severity: u32,
    pub round: u64,
    pub opens_at: u64,
}

/// Emitted on every status change, with the amount paid to the reporter if any.
#[contractevent]
pub struct Moved {
    #[topic]
    pub program: u32,
    #[topic]
    pub report: u32,
    pub status: Status,
    pub paid: i128,
}

/// A payment that the receiver could not take. `collect` delivers it later.
#[contractevent]
pub struct Undelivered {
    #[topic]
    pub to: Address,
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub program: u32,
    #[topic]
    pub report: u32,
    pub key: BytesN<32>,
}
