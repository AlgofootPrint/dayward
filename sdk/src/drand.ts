/** drand quicknet: a public beacon that signs a round number every 3 seconds. */
import { bls12_381 as bls } from "@noble/curves/bls12-381";
import { sha256 } from "@noble/hashes/sha2";
import { hexToBytes, u64be } from "./bytes.ts";

export const CHAIN = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
export const GENESIS = 1_692_803_367;
export const PERIOD = 3;
export const PUBLIC_KEY =
  "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a";

const DST = "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";

/** Public relays of the same beacon, three run by drand and one by Cloudflare. Any
 *  one is enough, and none can lie: every signature is checked. */
export const RELAYS = [
  "https://api.drand.sh",
  "https://drand.cloudflare.com",
  "https://api3.drand.sh",
  "https://api2.drand.sh",
];

/** Unix seconds at which a round is published. */
export const timeOfRound = (round: number) => GENESIS + (round - 1) * PERIOD;

/** First round published at or after a Unix time. */
export const roundAt = (unix: number) => Math.max(1, Math.ceil((unix - GENESIS) / PERIOD) + 1);

export const publicKey = () => bls.G2.ProjectivePoint.fromHex(PUBLIC_KEY);

export const hashRound = (round: number) =>
  bls.G1.ProjectivePoint.fromAffine(
    bls.G1.hashToCurve(sha256(u64be(round)), { DST }).toAffine(),
  );

/** True if `signature` (compressed G1) is quicknet's beacon for `round`. */
export function verifyBeacon(round: number, signature: Uint8Array): boolean {
  try {
    const point = bls.G1.ProjectivePoint.fromHex(signature);
    point.assertValidity();
    const left = bls.pairing(point, bls.G2.ProjectivePoint.BASE);
    const right = bls.pairing(hashRound(round), publicKey());
    return bls.fields.Fp12.eql(left, right);
  } catch {
    return false;
  }
}

/** The contract takes uncompressed points; relays serve compressed ones. */
export const uncompressG1 = (signature: Uint8Array) =>
  bls.G1.ProjectivePoint.fromHex(signature).toRawBytes(false);

export class BeaconUnavailable extends Error {}

/**
 * Fetches a round's beacon and verifies it before returning it. Relays are tried
 * in turn, so one being down, stale or dishonest does not matter.
 */
export async function fetchBeacon(
  round: number,
  { relays = RELAYS, fetcher = fetch as typeof fetch, timeout = 4000 } = {},
): Promise<Uint8Array> {
  if (timeOfRound(round) > Date.now() / 1000) {
    throw new BeaconUnavailable(`Round ${round} has not been published yet`);
  }
  const failures: string[] = [];
  for (const relay of relays) {
    try {
      const res = await fetcher(`${relay}/${CHAIN}/public/${round}`, {
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { signature: string };
      const signature = hexToBytes(body.signature);
      if (!verifyBeacon(round, signature)) throw new Error("invalid signature");
      return signature;
    } catch (e) {
      failures.push(`${relay}: ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new BeaconUnavailable(`No relay returned round ${round}. ${failures.join("; ")}`);
}
