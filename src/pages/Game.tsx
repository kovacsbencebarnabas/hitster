import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { clearSession, loadSession } from "@/lib/session";
import { WIN_SCORE, type Tolerance } from "@contracts/game";
import Equalizer from "@/components/Equalizer";
import AmbientLights from "@/components/AmbientLights";
import { extractCoverColors } from "@/game/coverColors";

const AVATAR_GRADIENTS = [
  "from-sky-400 to-blue-600",
  "from-orange-300 to-amber-500",
  "from-zinc-200 to-zinc-400",
  "from-fuchsia-400 to-purple-600",
  "from-lime-300 to-green-500",
  "from-rose-400 to-red-600",
  "from-cyan-300 to-teal-500",
  "from-yellow-300 to-orange-500",
];

function avatarGradient(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}

const TOLERANCE_OPTIONS: { value: Tolerance; label: string }[] = [
  { value: "close", label: "in 5 years" },
  { value: "before", label: "before" },
  { value: "after", label: "after" },
];

export default function Game() {
  const { code = "" } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const session = loadSession(code);

  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [year, setYear] = useState("");
  const [tolerance, setTolerance] = useState<Tolerance>("close");
  const [formError, setFormError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [ambient, setAmbient] = useState<{ colors: string[]; flashKey: number }>({
    colors: [],
    flashKey: 0,
  });
  const [soundBlocked, setSoundBlocked] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playedRoundRef = useRef(-1);
  const revealedRoundRef = useRef(-1);

  const state = trpc.game.state.useQuery(
    { code, playerId: session?.playerId ?? "" },
    { enabled: !!session, refetchInterval: 600, retry: false },
  );
  const utils = trpc.useUtils();
  const guessMut = trpc.game.guess.useMutation();
  const passMut = trpc.game.pass.useMutation();
  const stealMut = trpc.game.steal.useMutation();
  const quitMut = trpc.game.quit.useMutation();

  const room = state.data;
  const round = room && !("notFound" in room && room.notFound) ? room.round : null;

  // server countdowns tick
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // audio lifecycle
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.src = "";
      audioRef.current = null;
    };
  }, []);

  const tryPlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.play().catch(() => setSoundBlocked(true));
  };

  // start the preview when a new live round begins; replay from the top on reveal
  useEffect(() => {
    if (!round || room?.status !== "playing") return;
    if (round.phase !== "revealed" && round.previewUrl && playedRoundRef.current !== round.number) {
      playedRoundRef.current = round.number;
      const audio = audioRef.current;
      if (audio) {
        audio.src = round.previewUrl;
        audio.currentTime = 0;
        tryPlay();
      }
      setSoundBlocked(false);
    }
    if (round.phase === "revealed" && revealedRoundRef.current !== round.number) {
      revealedRoundRef.current = round.number;
      const audio = audioRef.current;
      if (audio && audio.src) {
        audio.currentTime = 0;
        tryPlay();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round?.number, round?.phase]);

  // stop music when the game is over
  useEffect(() => {
    if (room?.status === "finished" && audioRef.current) {
      audioRef.current.pause();
    }
  }, [room?.status]);

  // ambient lights take the cover's colors on reveal, reset on the next round
  useEffect(() => {
    if (!round) return;
    if (round.phase === "revealed" && round.revealed) {
      const cover = round.revealed.coverUrl;
      let cancelled = false;
      extractCoverColors(cover).then((colors) => {
        if (!cancelled && colors.length > 0) {
          setAmbient((prev) => ({ colors, flashKey: prev.flashKey + 1 }));
        }
      });
      return () => {
        cancelled = true;
      };
    }
    if (round.phase !== "revealed") {
      setAmbient((prev) => ({ colors: [], flashKey: prev.flashKey }));
    }
  }, [round?.number, round?.phase]);

  const stealSecondsLeft =
    round?.stealEndsAt && round.phase === "steal"
      ? Math.max(0, Math.ceil((round.stealEndsAt - now) / 1000))
      : null;
  const revealSecondsLeft =
    round?.revealEndsAt && round.phase === "revealed"
      ? Math.max(0, Math.ceil((round.revealEndsAt - now) / 1000))
      : null;

  const guesserName = useMemo(
    () => room?.players.find((p) => p.id === round?.guesserId)?.name ?? "",
    [room?.players, round?.guesserId],
  );
  const stealHolderName = useMemo(
    () => room?.players.find((p) => p.id === round?.stealHolderId)?.name ?? "",
    [room?.players, round?.stealHolderId],
  );

  const resetForm = () => {
    setTitle("");
    setArtist("");
    setYear("");
    setTolerance("close");
    setFormError(null);
  };

  const refresh = () => utils.game.state.invalidate();

  const handleGuess = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setFormError(null);
    if (!title.trim() || !artist.trim() || !/^\d{4}$/.test(year.trim())) {
      setFormError("Fill in song, artist and a 4-digit year");
      return;
    }
    try {
      const res = await guessMut.mutateAsync({
        playerId: session.playerId,
        title: title.trim(),
        artist: artist.trim(),
        year: year.trim(),
        tolerance,
      });
      if (res.correct) resetForm();
      await refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Guess failed");
    }
  };

  const handlePass = async () => {
    if (!session) return;
    try {
      await passMut.mutateAsync({ playerId: session.playerId });
      await refresh();
    } catch {
      /* state polling catches up */
    }
  };

  const handleSteal = async () => {
    if (!session) return;
    try {
      await stealMut.mutateAsync({ playerId: session.playerId });
      await refresh();
    } catch {
      /* someone else was quicker */
    }
  };

  const handleQuit = async () => {
    if (!session) return;
    try {
      await quitMut.mutateAsync({ playerId: session.playerId });
    } finally {
      clearSession(code);
      navigate("/", { replace: true });
    }
  };

  if (!session) {
    return (
      <CenterNotice>
        <p className="mb-6 text-white/60">Join this party from the menu with your name.</p>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="cursor-pointer rounded-[1.2rem] bg-white px-8 py-4 font-extrabold text-[#111214]"
        >
          Back to menu
        </button>
      </CenterNotice>
    );
  }

  if (room && (room.notFound || room.notMember)) {
    return (
      <CenterNotice>
        <p className="mb-6 text-white/60">
          {room.notFound ? "This party no longer exists." : "You are not part of this party."}
        </p>
        <button
          type="button"
          onClick={() => {
            clearSession(code);
            navigate("/");
          }}
          className="cursor-pointer rounded-[1.2rem] bg-white px-8 py-4 font-extrabold text-[#111214]"
        >
          Back to menu
        </button>
      </CenterNotice>
    );
  }

  if (!room || state.isLoading) {
    return (
      <CenterNotice>
        <p className="animate-pulse text-white/50">Loading party…</p>
      </CenterNotice>
    );
  }

  const playing = room.status === "playing";
  const phase = round?.phase;
  const revealed = phase === "revealed" ? round?.revealed ?? null : null;
  const musicOn =
    playing && !!round?.previewUrl && (phase === "playing" || phase === "passed" || phase === "steal" || phase === "revealed") && !soundBlocked;

  return (
    <main className="relative min-h-[100dvh] overflow-hidden bg-[#101112] text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_12%,rgba(255,255,255,0.07),transparent_38%)]"
      />
      <AmbientLights colors={ambient.colors} flashKey={ambient.flashKey} />

      {/* header */}
      <header className="relative z-10 flex items-start justify-between gap-4 p-5 md:p-7">
        <div className="flex flex-col gap-2">
          <span className="text-xl font-black tracking-tight text-white">hitster</span>
          {playing && (
            <span className="text-[10px] font-extrabold uppercase tracking-[0.24em] text-white/30">
              Round {round?.number} · first to {WIN_SCORE}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleQuit}
          className="cursor-pointer rounded-full border border-white/10 px-4 py-2 text-xs font-extrabold uppercase tracking-[0.12em] text-white/50 transition hover:border-white/25 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          Quit
        </button>
      </header>

      {/* players */}
      <aside className="absolute top-20 right-4 z-10 flex flex-col gap-3 md:top-24 md:right-8">
        {room.players.map((p) => (
          <div key={p.id} className="flex items-center gap-2.5 md:gap-3">
            <div className="flex gap-1">
              {[0, 1, 2].map((i) =>
                p.covers[i] ? (
                  <img
                    key={i}
                    src={p.covers[i]}
                    alt=""
                    className="h-9 w-9 rounded-lg object-cover md:h-11 md:w-11"
                  />
                ) : (
                  <span
                    key={i}
                    className={`flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br text-sm font-black text-white/80 md:h-11 md:w-11 ${avatarGradient(p.id + i)}`}
                  >
                    {i === 0 ? p.name.charAt(0).toUpperCase() : ""}
                  </span>
                ),
              )}
            </div>
            <span
              className={`text-sm font-extrabold whitespace-nowrap md:text-base ${
                p.isGuesser ? "text-white" : "text-white/70"
              }`}
            >
              {p.name}
              <span className="ml-1.5 text-[10px] font-black text-white/35">{p.score}</span>
              {p.isGuesser && playing && (
                <span className="ml-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-white align-middle" />
              )}
            </span>
          </div>
        ))}
      </aside>

      {/* center stage */}
      <section className="relative z-10 flex min-h-[calc(100dvh-180px)] flex-col items-center justify-center px-4 pb-44 md:pb-40">
        <div className="relative h-56 w-56 overflow-hidden rounded-[1.6rem] bg-[#f4f1ee] shadow-[0_20px_60px_rgba(0,0,0,0.45)] transition-all duration-700 md:h-72 md:w-72">
          <span
            className={`absolute inset-0 flex items-center justify-center text-8xl font-black text-[#111214] transition-opacity duration-500 md:text-9xl ${
              revealed ? "opacity-0" : "opacity-100"
            }`}
          >
            ?
          </span>
          {revealed && (
            <img
              src={revealed.coverUrl}
              alt={`${revealed.title} album cover`}
              className="absolute inset-0 h-full w-full object-cover animate-[hitster-cover_0.7s_ease-out_both]"
            />
          )}
          <style>{`@keyframes hitster-cover { from { opacity: 0; transform: scale(1.06); } to { opacity: 1; transform: scale(1); } }`}</style>
        </div>

        <div className="mt-6 flex flex-col items-center gap-2 text-center">
          {revealed ? (
            <>
              <p className="max-w-md text-2xl font-black tracking-tight text-white md:text-3xl">
                {revealed.title}
              </p>
              <p className="text-base font-bold text-white/60 md:text-lg">
                {revealed.artist} · {revealed.year}
              </p>
              {phase === "revealed" && (
                <p className="mt-1 text-xs font-extrabold uppercase tracking-[0.2em] text-white/35">
                  {round?.scoredBy
                    ? `${room.players.find((p) => p.id === round.scoredBy)?.name ?? "Someone"} got it +1`
                    : "Nobody got it"}
                </p>
              )}
              {revealSecondsLeft !== null && (
                <p className="text-xs font-bold text-white/30">next song in {revealSecondsLeft}s</p>
              )}
            </>
          ) : (
            <>
              <Equalizer playing={musicOn} />
              <p className="text-[10px] font-extrabold uppercase tracking-[0.32em] text-white/40">
                Now playing
              </p>
            </>
          )}
        </div>
      </section>

      {/* bottom control bar */}
      {playing && round && (
        <footer className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-4">
          <div className="mx-auto max-w-4xl">
            {round.youGuessing && phase !== "revealed" ? (
              <form
                onSubmit={handleGuess}
                className="flex flex-wrap items-center gap-2 rounded-[1.4rem] border border-white/10 bg-[#17181a]/90 p-3 backdrop-blur-md md:flex-nowrap md:gap-2.5 md:rounded-full md:px-4"
              >
                <span className="w-full pl-2 text-[10px] font-extrabold uppercase tracking-[0.22em] text-white/40 md:w-auto md:pl-1">
                  {phase === "steal" ? `Steal it · ${stealSecondsLeft ?? 0}s` : `Your turn`}
                </span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="music name"
                  aria-label="Music name"
                  autoComplete="off"
                  className="min-h-[44px] min-w-0 flex-[1.2] rounded-full border border-white/10 bg-white/[0.06] px-4 text-sm font-bold text-white placeholder:text-white/25 focus:border-white/30 focus:outline-none"
                />
                <input
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  placeholder="artist name"
                  aria-label="Artist name"
                  autoComplete="off"
                  className="min-h-[44px] min-w-0 flex-[1.2] rounded-full border border-white/10 bg-white/[0.06] px-4 text-sm font-bold text-white placeholder:text-white/25 focus:border-white/30 focus:outline-none"
                />
                <input
                  value={year}
                  onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="release date"
                  aria-label="Release year"
                  inputMode="numeric"
                  autoComplete="off"
                  className="min-h-[44px] w-24 min-w-0 rounded-full border border-white/10 bg-white/[0.06] px-4 text-center text-sm font-bold text-white placeholder:text-white/25 focus:border-white/30 focus:outline-none md:w-28"
                />
                <div
                  className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1"
                  role="group"
                  aria-label="Year tolerance"
                >
                  {TOLERANCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTolerance(opt.value)}
                      aria-pressed={tolerance === opt.value}
                      className={`min-h-[36px] cursor-pointer rounded-full px-3 text-xs font-extrabold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                        tolerance === opt.value
                          ? "bg-white/90 text-[#111214]"
                          : "text-white/45 hover:text-white/80"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={guessMut.isPending}
                  className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full bg-white px-6 text-sm font-extrabold text-[#111214] transition hover:bg-[#f1f1ef] active:scale-[0.97] disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  send <span aria-hidden="true">↗</span>
                </button>
                {phase === "playing" && (
                  <button
                    type="button"
                    onClick={handlePass}
                    disabled={passMut.isPending}
                    className="min-h-[44px] cursor-pointer rounded-full px-4 text-xs font-extrabold uppercase tracking-[0.12em] text-white/40 transition hover:text-white/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    pass
                  </button>
                )}
              </form>
            ) : (
              <div className="flex flex-col items-center gap-2">
                {phase === "passed" && round.youCanSteal && (
                  <button
                    type="button"
                    onClick={handleSteal}
                    disabled={stealMut.isPending}
                    className="min-h-[52px] w-full max-w-sm animate-pulse cursor-pointer rounded-full bg-red-500 px-8 text-base font-black uppercase tracking-[0.2em] text-white shadow-[0_10px_36px_rgba(239,68,68,0.4)] transition hover:bg-red-400 active:scale-[0.98] disabled:animate-none disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                  >
                    Steal
                  </button>
                )}
                {phase === "passed" && !round.youCanSteal && (
                  <div className="flex w-full max-w-sm items-center justify-between rounded-full border border-white/10 bg-white/[0.05] px-6 py-3.5">
                    <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-white/40">
                      {round.guesserId === session.playerId
                        ? "Passed — waiting for a steal…"
                        : "Waiting for a steal…"}
                    </span>
                    <span className="text-white/20">·</span>
                  </div>
                )}
                {phase === "steal" && (
                  <div className="flex w-full max-w-sm items-center justify-between rounded-full border border-white/10 bg-white/[0.05] px-6 py-3.5">
                    <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-white/50">
                      {round.stealHolderId === session.playerId
                        ? "You got it — guess above!"
                        : `${stealHolderName} is stealing…`}
                    </span>
                    <span className="text-sm font-black text-red-400 tabular-nums">
                      {stealSecondsLeft ?? 0}s
                    </span>
                  </div>
                )}
                {phase === "playing" && (
                  <div className="rounded-full border border-white/10 bg-white/[0.05] px-6 py-3.5">
                    <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-white/40">
                      {`${guesserName} is guessing…`}
                    </span>
                  </div>
                )}
              </div>
            )}
            {formError && phase !== "revealed" && (
              <p role="alert" className="mt-2 text-center text-xs font-bold text-red-300">
                {formError}
              </p>
            )}
          </div>
        </footer>
      )}

      {/* winner overlay */}
      {room.status === "finished" && room.winner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#101112]/95 p-6 backdrop-blur-sm">
          <div className="text-center">
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.32em] text-white/35">
              {room.winReason === "lastStanding" ? "Last player standing" : "Winner"}
            </p>
            <p className="mb-2 text-[clamp(3rem,14vw,6rem)] leading-none font-black tracking-[-0.05em] text-white">
              {room.winner.name}
            </p>
            <p className="mb-10 text-lg font-bold text-white/50">
              {room.winner.score} correct {room.winner.score === 1 ? "guess" : "guesses"}
              {room.winReason === "score" && ` · first to ${WIN_SCORE}`}
            </p>
            <button
              type="button"
              onClick={() => {
                clearSession(code);
                navigate("/", { replace: true });
              }}
              className="cursor-pointer rounded-[1.35rem] bg-white px-10 py-5 text-lg font-extrabold text-[#111214] shadow-[0_10px_30px_rgba(0,0,0,0.28)] transition hover:-translate-y-0.5 hover:bg-[#f1f1ef] active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              Back to menu
            </button>
          </div>
        </div>
      )}

      {/* autoplay unlock */}
      {soundBlocked && (
        <button
          type="button"
          onClick={() => {
            setSoundBlocked(false);
            tryPlay();
          }}
          className="fixed inset-x-0 bottom-28 z-40 mx-auto w-fit cursor-pointer rounded-full bg-white px-8 py-4 text-sm font-extrabold text-[#111214] shadow-[0_16px_40px_rgba(0,0,0,0.5)] transition hover:bg-[#f1f1ef] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          Tap to enable sound
        </button>
      )}
    </main>
  );
}

function CenterNotice({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#101112] px-6 text-center text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_12%,rgba(255,255,255,0.07),transparent_38%)]"
      />
      <div className="relative">{children}</div>
    </main>
  );
}
