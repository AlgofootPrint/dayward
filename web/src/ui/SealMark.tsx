import { useMemo } from "react";
import { NOTCH, notchAngle, ringsFor } from "./seal-geometry.ts";

const point = (r: number, a: number) => [r * Math.sin(a), -r * Math.cos(a)] as const;

/** The flat drawing of a seal, for lists, headers and small sizes. */
export function SealMark({
  bytes,
  progress,
  size = 40,
  rings = 4,
}: {
  bytes: Uint8Array;
  progress: number;
  size?: number;
  rings?: number;
}) {
  const shapes = useMemo(() => ringsFor(bytes, rings), [bytes, rings]);
  const open = progress >= 1;
  return (
    <svg className="sealmark" viewBox="-1.08 -1.08 2.16 2.16" width={size} height={size} aria-hidden>
      {open && <path className="sealmark-light" d="M0 0 L-0.13 -1.06 L0.13 -1.06 Z" />}
      {shapes.map((ring, i) => {
        const r = (ring.inner + ring.outer) / 2;
        const half = NOTCH / 2 + 0.05 / r;
        const [x1, y1] = point(r, half);
        const [x2, y2] = point(r, -half);
        const angle = (notchAngle(ring, i, progress, rings) * 180) / Math.PI;
        return (
          <path
            key={i}
            d={`M${x1} ${y1} A${r} ${r} 0 1 1 ${x2} ${y2}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={ring.outer - ring.inner}
            transform={`rotate(${angle})`}
          />
        );
      })}
      <circle r={0.09} className={open ? "sealmark-core open" : "sealmark-core"} />
    </svg>
  );
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden>
      <path d="M32 32 L26.5 3 H37.5 Z" fill="var(--sun)" />
      <g fill="none" stroke="currentColor" strokeWidth="6.5">
        <path d="M39.6 7.2 A26 26 0 1 1 24.4 7.2" />
        <path d="M37.2 18.4 A14.5 14.5 0 1 1 26.8 18.4" />
      </g>
      <circle cx="32" cy="32" r="5" fill="var(--sun)" />
    </svg>
  );
}
