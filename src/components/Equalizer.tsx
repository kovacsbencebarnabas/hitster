interface EqualizerProps {
  playing: boolean;
  className?: string;
}

/** Five bouncing bars, like the "NOW PLAYING" indicator in the game UI. */
export default function Equalizer({ playing, className = "" }: EqualizerProps) {
  const bars = [0, 1, 2, 3, 4];
  return (
    <div
      aria-hidden="true"
      className={`flex items-end gap-[3px] ${className}`}
      style={{ height: 22 }}
    >
      {bars.map((i) => (
        <span
          key={i}
          className="w-[3px] rounded-full bg-white/90"
          style={{
            height: "100%",
            transformOrigin: "bottom",
            animation: playing
              ? `hitster-eq 0.9s ease-in-out ${i * 0.13}s infinite alternate`
              : "none",
            transform: playing ? undefined : "scaleY(0.25)",
            opacity: playing ? 1 : 0.35,
          }}
        />
      ))}
      <style>{`@keyframes hitster-eq { from { transform: scaleY(0.2); } to { transform: scaleY(1); } }`}</style>
    </div>
  );
}
