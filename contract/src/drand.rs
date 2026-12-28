//! drand quicknet verification and the one timelock check a contract can afford.
//!
//! quicknet (`bls-unchained-g1-rfc9380`) publishes a BLS signature over the round
//! number every three seconds. That signature is also the decryption key for
//! anything sealed to the round with tlock.
//!
//! Decrypting tlock needs the serialised output of a pairing, which Soroban's
//! host does not expose (`pairing_check` returns a bool). It is not needed here:
//! the scheme derives `r = H3(sigma, key)` and publishes `U = r * G2`, so `U`
//! already commits to exactly one `(sigma, key)` pair. Whoever decrypts off-chain
//! submits that pair and the contract recomputes `U`. A wrong key cannot pass.

use soroban_sdk::{
    bytesn,
    crypto::bls12_381::{Bls12381Fr, Bls12381G1Affine, Bls12381G2Affine},
    vec, Bytes, BytesN, Env,
};

/// Unix time of quicknet round 1.
pub const GENESIS: u64 = 1_692_803_367;
/// Seconds between rounds.
pub const PERIOD: u64 = 3;

const DST: &[u8] = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";

/// Order of the BLS12-381 scalar field, big-endian.
const FR_ORDER: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

fn public_key(env: &Env) -> Bls12381G2Affine {
    Bls12381G2Affine::from_bytes(bytesn!(env, 0x03cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a01a714f2edb74119a2f2b0d5a7c75ba902d163700a61bc224ededd8e63aef7be1aaf8e93d7a9718b047ccddb3eb5d68b0e5db2b6bfbb01c867749cadffca88b36c24f3012ba09fc4d3022c5c37dce0f977d3adb5d183c7477c442b1f04515273))
}

fn g2_generator(env: &Env) -> Bls12381G2Affine {
    Bls12381G2Affine::from_bytes(bytesn!(env, 0x13e02b6052719f607dacd3a088274f65596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e024aa2b2f08f0a91260805272dc51051c6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb80606c4a02ea734cc32acd2b02bc28b99cb3e287e85a763af267492ab572e99ab3f370d275cec1da1aaa9075ff05f79be0ce5d527727d6e118cc9cdc6da2e351aadfd9baa8cbdd3a76d429a695160d12c923ac9cc3baca289e193548608b82801))
}

/// Unix time at which `round` is published. `None` if the round is out of range.
pub fn round_time(round: u64) -> Option<u64> {
    round
        .checked_sub(1)?
        .checked_mul(PERIOD)?
        .checked_add(GENESIS)
}

/// True if `signature` is quicknet's beacon for `round`.
///
/// The host rejects points that are off-curve or outside the subgroup, so a
/// malformed signature traps rather than returning false.
pub fn verify_beacon(env: &Env, round: u64, signature: &BytesN<96>) -> bool {
    let bls = env.crypto().bls12_381();
    let message: Bytes = env
        .crypto()
        .sha256(&Bytes::from_array(env, &round.to_be_bytes()))
        .to_bytes()
        .into();
    let hashed = bls.hash_to_g1(&message, &Bytes::from_slice(env, DST));
    let signature = Bls12381G1Affine::from_bytes(signature.clone());
    // e(signature, G2) == e(H(round), pk)
    bls.pairing_check(
        vec![env, signature, -hashed],
        vec![env, g2_generator(env), public_key(env)],
    )
}

/// True if `(sigma, key)` is the pair sealed inside `(u, w)`.
pub fn opens_seal(
    env: &Env,
    u: &BytesN<192>,
    w: &BytesN<32>,
    sigma: &BytesN<32>,
    key: &BytesN<32>,
) -> bool {
    let mask = h4(env, sigma);
    let (w, key_bytes) = (w.to_array(), key.to_array());
    if (0..32).any(|i| w[i] ^ mask[i] != key_bytes[i]) {
        return false;
    }
    let r = Bls12381Fr::from_bytes(BytesN::from_array(env, &h3(env, sigma, key)));
    let recomputed = env.crypto().bls12_381().g2_mul(&g2_generator(env), &r);
    recomputed.to_bytes() == *u
}

/// tlock's H4: the mask over the sealed key.
fn h4(env: &Env, sigma: &BytesN<32>) -> [u8; 32] {
    let mut input = Bytes::from_slice(env, b"IBE-H4");
    input.append(sigma.as_ref());
    env.crypto().sha256(&input).to_array()
}

/// tlock's H3: rejection-samples a scalar from `(sigma, key)`.
fn h3(env: &Env, sigma: &BytesN<32>, key: &BytesN<32>) -> [u8; 32] {
    let mut input = Bytes::from_slice(env, b"IBE-H3");
    input.append(sigma.as_ref());
    input.append(key.as_ref());
    let seed = env.crypto().sha256(&input).to_bytes();
    let mut i: u16 = 1;
    loop {
        let mut attempt = Bytes::from_array(env, &i.to_le_bytes());
        attempt.append(seed.as_ref());
        let mut candidate = env.crypto().sha256(&attempt).to_array();
        candidate[0] >>= 1;
        // Each draw succeeds with probability ~0.9, so this ends almost at once.
        if candidate < FR_ORDER {
            return candidate;
        }
        i += 1;
    }
}
