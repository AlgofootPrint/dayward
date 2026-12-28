/**
 * Sealing and opening reports.
 *
 * A random 32-byte key encrypts the report. That key is then sealed twice:
 *  - to a future drand round with tlock, so anyone can open it after the deadline;
 *  - to the program's X25519 key, so the team can read it immediately.
 *
 * The team's copy includes tlock's randomness (`sigma`). With it they rebuild the
 * public seal byte for byte, which proves the public will read the same report.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { bls12_381 as bls } from "@noble/curves/bls12-381";
import { x25519 } from "@noble/curves/ed25519";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import type { Report } from "./generated/types.ts";
import { equal, join, randomBytes, u32be, u64be, utf8ToBytes, xor } from "./bytes.ts";
import { hashRound, publicKey, verifyBeacon } from "./drand.ts";

export interface Seal {
  /** Uncompressed G2 point, 192 bytes. */
  u: Uint8Array;
  v: Uint8Array;
  w: Uint8Array;
  ciphertext: Uint8Array;
  team_box: Uint8Array;
}

export interface ReportText {
  title: string;
  body: string;
}

export interface Secrets {
  sigma: Uint8Array;
  key: Uint8Array;
}

export interface TeamView extends Secrets {
  report: ReportText;
  /** Only the team ever sees this. It is not published at the deadline. */
  notes: string;
  /** False means the public seal does not hold what the team was shown. */
  opensOnTime: boolean;
}

type Fp12 = Parameters<typeof bls.fields.Fp12.toBytes>[0];

const { Fr } = bls.fields;
const G2 = bls.G2.ProjectivePoint;
const NONCE = new Uint8Array(24); // Every key here encrypts exactly one message.
const encode = (value: unknown) => utf8ToBytes(JSON.stringify(value));
const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

// ---- tlock (IBE over BLS12-381, compatible with tlock-js) -------------------

/** Serialises a pairing result the way kyber does: highest coefficients first. */
function gtBytes(x: Fp12): Uint8Array {
  const fp = (n: bigint) => bls.fields.Fp.toBytes(n);
  const fp6 = (c: Fp12["c0"]) =>
    [c.c2, c.c1, c.c0].flatMap((fp2) => [fp(fp2.c1), fp(fp2.c0)]);
  return join(...fp6(x.c1), ...fp6(x.c0));
}

const h2 = (gt: Fp12) => sha256(join(utf8ToBytes("IBE-H2"), gtBytes(gt)));
const h4 = (sigma: Uint8Array) => sha256(join(utf8ToBytes("IBE-H4"), sigma));

function h3(sigma: Uint8Array, key: Uint8Array): bigint {
  const seed = sha256(join(utf8ToBytes("IBE-H3"), sigma, key));
  for (let i = 1; i < 65535; i++) {
    const attempt = sha256(join(Uint8Array.of(i & 255, i >> 8), seed));
    attempt[0]! >>= 1;
    const r = attempt.reduce((n, byte) => (n << 8n) | BigInt(byte), 0n);
    if (r < Fr.ORDER) return r;
  }
  throw new Error("unreachable");
}

/** Deterministic given `sigma`, which is what lets the team rebuild it. */
export function lockKey(round: number, { sigma, key }: Secrets) {
  const r = h3(sigma, key);
  const shared = bls.fields.Fp12.pow(bls.pairing(hashRound(round), publicKey()), r);
  return {
    u: G2.BASE.multiply(r).toRawBytes(false),
    v: xor(sigma, h2(shared)),
    w: xor(key, h4(sigma)),
  };
}

/** Recovers the sealed key using the round's beacon. Throws if the seal is bad. */
export function unlockKey(seal: Pick<Seal, "u" | "v" | "w">, beacon: Uint8Array): Secrets {
  const u = G2.fromHex(seal.u);
  const sigma = xor(seal.v, h2(bls.pairing(bls.G1.ProjectivePoint.fromHex(beacon), u)));
  const key = xor(seal.w, h4(sigma));
  if (!G2.BASE.multiply(h3(sigma, key)).equals(u)) {
    throw new Error("This seal does not open: it was not built correctly");
  }
  return { sigma, key };
}

// ---- Report text ------------------------------------------------------------

/** Where a seal belongs. */
export interface Place {
  program: number;
  round: number;
  /** Address of the account that files it. */
  author: string;
}

export const placeOf = (r: Pick<Report, "program" | "round" | "reporter">): Place => ({
  program: r.program,
  round: Number(r.round),
  author: r.reporter,
});

/**
 * Ties a ciphertext to one program, round and author. Without the author, someone
 * who saw a report on its way to the ledger could file the same bytes as their own.
 */
const context = ({ program, round, author }: Place) =>
  join(utf8ToBytes("dayward/v2"), u32be(program), u64be(round), utf8ToBytes(author));

export function decryptReport(
  seal: Pick<Seal, "ciphertext">,
  key: Uint8Array,
  place: Place,
): ReportText {
  const { title, body } = decode(
    xchacha20poly1305(key, NONCE, context(place)).decrypt(seal.ciphertext),
  );
  return { title: String(title), body: String(body) };
}

// ---- The team's copy --------------------------------------------------------

export function newTeamKey() {
  const secret = x25519.utils.randomPrivateKey();
  return { secret, public: x25519.getPublicKey(secret) };
}

export const teamPublicKey = (secret: Uint8Array) => x25519.getPublicKey(secret);

const boxKey = (shared: Uint8Array, sender: Uint8Array, recipient: Uint8Array) =>
  hkdf(sha256, shared, join(sender, recipient), "dayward/v2/team", 32);

function boxFor(recipient: Uint8Array, message: Uint8Array, aad: Uint8Array): Uint8Array {
  const secret = x25519.utils.randomPrivateKey();
  const sender = x25519.getPublicKey(secret);
  const key = boxKey(x25519.getSharedSecret(secret, recipient), sender, recipient);
  return join(sender, xchacha20poly1305(key, NONCE, aad).encrypt(message));
}

function unbox(secret: Uint8Array, box: Uint8Array, aad: Uint8Array): Uint8Array {
  const sender = box.slice(0, 32);
  const key = boxKey(x25519.getSharedSecret(secret, sender), sender, x25519.getPublicKey(secret));
  return xchacha20poly1305(key, NONCE, aad).decrypt(box.slice(32));
}

// ---- Public API -------------------------------------------------------------

export interface SealInput extends Place {
  report: ReportText;
  notes?: string;
  teamKey: Uint8Array;
}

export function sealReport({ report, notes = "", teamKey, ...place }: SealInput): Seal {
  const secrets = { sigma: randomBytes(32), key: randomBytes(32) };
  const aad = context(place);
  return {
    ...lockKey(place.round, secrets),
    ciphertext: xchacha20poly1305(secrets.key, NONCE, aad).encrypt(encode(report)),
    team_box: boxFor(teamKey, join(secrets.sigma, secrets.key, utf8ToBytes(notes)), aad),
  };
}

/** Bytes a report takes on-chain, where the limit is `MAX_BYTES`. */
export const reportSize = (report: ReportText) => encode(report).length + 16;
export const notesSize = (notes: string) => utf8ToBytes(notes).length + 32 + 64 + 16;
export const MAX_BYTES = 16_384;

/** Opens a report as the program, before the deadline. */
export function openAsTeam(seal: Seal, secret: Uint8Array, place: Place): TeamView {
  const message = unbox(secret, seal.team_box, context(place));
  const secrets = { sigma: message.slice(0, 32), key: message.slice(32, 64) };
  const rebuilt = lockKey(place.round, secrets);
  return {
    ...secrets,
    report: decryptReport(seal, secrets.key, place),
    notes: new TextDecoder().decode(message.slice(64)),
    opensOnTime:
      equal(rebuilt.u, seal.u) && equal(rebuilt.v, seal.v) && equal(rebuilt.w, seal.w),
  };
}

/** Opens a report as anyone, after the deadline. */
export function openWithBeacon(
  seal: Seal,
  beacon: Uint8Array,
  place: Place,
): Secrets & { report: ReportText } {
  if (!verifyBeacon(place.round, beacon)) throw new Error("Not drand's beacon for this round");
  const secrets = unlockKey(seal, beacon);
  return { ...secrets, report: decryptReport(seal, secrets.key, place) };
}
