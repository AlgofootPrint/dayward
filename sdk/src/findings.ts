/** The findings log: fix what you know now, show it only if you have to. */
import { sha256 } from "@noble/hashes/sha2";
import { compare, join, u32be, utf8ToBytes } from "./bytes.ts";

export const findingLeaf = (program: number, salt: Uint8Array, text: string) =>
  sha256(join(Uint8Array.of(0), u32be(program), salt, utf8ToBytes(text)));

const parent = (a: Uint8Array, b: Uint8Array) =>
  sha256(join(Uint8Array.of(1), ...(compare(a, b) < 0 ? [a, b] : [b, a])));

/**
 * Builds a sorted-pair Merkle tree. One root on-chain covers a whole batch and
 * does not show how many findings are in it.
 */
export function merkle(leaves: Uint8Array[]): { root: Uint8Array; paths: Uint8Array[][] } {
  if (leaves.length === 0) throw new Error("Nothing to log");
  const paths: Uint8Array[][] = leaves.map(() => []);
  let level = leaves.map((hash, i) => ({ hash, members: [i] }));
  while (level.length > 1) {
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += 2) {
      const [left, right] = [level[i]!, level[i + 1]];
      if (!right) {
        next.push(left);
        continue;
      }
      left.members.forEach((m) => paths[m]!.push(right.hash));
      right.members.forEach((m) => paths[m]!.push(left.hash));
      next.push({
        hash: parent(left.hash, right.hash),
        members: [...left.members, ...right.members],
      });
    }
    level = next;
  }
  return { root: level[0]!.hash, paths };
}
