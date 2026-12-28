/** A seal's shape. The bytes come from a report's number, round and filing time,
 *  so every report has its own seal and it looks the same everywhere. */

export interface Ring {
  inner: number;
  outer: number;
  /** Radians the notch is away from the top while fully sealed. */
  offset: number;
  /** Teeth on the outer edge: angle and height, both derived from the bytes. */
  teeth: { at: number; height: number }[];
}

export const RINGS = 6;
export const NOTCH = 0.2; // radians
const TEETH = 18;
const TAU = Math.PI * 2;

export function ringsFor(bytes: Uint8Array, count = RINGS): Ring[] {
  const byte = (i: number) => bytes[i % bytes.length] ?? 0;
  const innermost = 0.2;
  const pitch = (1 - innermost) / count;
  return Array.from({ length: count }, (_, i) => {
    const inner = innermost + i * pitch;
    const outer = inner + pitch * 0.66;
    const turn = 0.12 + (byte(i * 7) / 255) * 0.76;
    const teeth = Array.from({ length: TEETH }, (_, t) => ({
      at: NOTCH + ((t + 0.5) / TEETH) * (TAU - NOTCH * 2),
      height: ((byte(i * TEETH + t + 1) >> 5) / 7) * pitch * 0.24,
    }));
    return { inner, outer, offset: turn * TAU, teeth };
  });
}

/** Notch angle of a ring at `progress` (0 sealed, 1 aligned). Outer rings come
 *  home last, so a glance shows roughly how far along a report is. */
export function notchAngle(ring: Ring, index: number, progress: number, count = RINGS): number {
  if (progress >= 1) return 0;
  const start = (index / count) * 0.55;
  const local = Math.min(1, Math.max(0, (progress - start) / (1 - start)));
  return ring.offset * (1 - local * 0.92);
}
