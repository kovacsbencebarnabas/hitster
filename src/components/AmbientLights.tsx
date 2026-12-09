import { useMemo } from "react";

interface AmbientLightsProps {
  /** Dominant cover colors; empty = lights off. */
  colors: string[];
  /** True right after a reveal: flashes brightly, then settles to a soft glow. */
  flashKey: number;
}

const SPOTS = [
  { top: "-14%", left: "-10%", size: "52vmax" },
  { top: "-16%", right: "-8%", size: "46vmax" },
  { bottom: "-20%", left: "-12%", size: "54vmax" },
  { bottom: "-16%", right: "-10%", size: "48vmax" },
];

/**
 * Four soft radial glows around the screen edges that take on the album
 * cover's colors when a song is revealed: a bright flash, then a slow pulse.
 */
export default function AmbientLights({ colors, flashKey }: AmbientLightsProps) {
  const spots = useMemo(() => {
    if (colors.length === 0) return [];
    return SPOTS.map((pos, i) => {
      const { size, ...rest } = pos;
      return { ...rest, width: size, height: size, color: colors[i % colors.length] };
    });
  }, [colors]);

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {spots.map((spot, i) => (
        <div
          key={`${flashKey}-${i}`}
          className="absolute rounded-full"
          style={{
            ...spot,
            background: `radial-gradient(closest-side, ${spot.color}, transparent 70%)`,
            filter: "blur(24px) saturate(1.3) brightness(1.35)",
            mixBlendMode: "screen",
            opacity: 0.7,
            animation: `hitster-ambient-flash 2.2s ease-out ${i * 0.12}s both, hitster-ambient-pulse 3.2s ease-in-out ${2.2 + i * 0.4}s infinite alternate`,
          }}
        />
      ))}
      <style>{`@keyframes hitster-ambient-flash {
        0% { opacity: 0; }
        15% { opacity: 1; }
        100% { opacity: 0.7; }
      }
      @keyframes hitster-ambient-pulse {
        from { opacity: 0.45; }
        to { opacity: 0.8; }
      }
      @media (prefers-reduced-motion: reduce) {
        .absolute[style*="hitster-ambient"] { animation: none !important; opacity: 0.6; }
      }`}</style>
    </div>
  );
}
