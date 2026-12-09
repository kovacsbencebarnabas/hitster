import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { clearSession, loadSession } from "@/lib/session";
import {
  GUESS_COUNTDOWN_MS,
  MUSIC_FADE_MS,
  MUSIC_START_FRACTION,
  MUSIC_VOLUME,
  QUIET_VOLUME,
  WIN_SCORE,
  type Tolerance,
} from "@contracts/game";
import Equalizer from "@/components/Equalizer";
import AmbientLights from "@/components/AmbientLights";
import { extractCoverColors } from "@/game/coverColors";
import { createYouTubePlayer, type YtController } from "@/game/youtubePlayer";

// Tiny silent clip: playing it inside a tap unlocks the audio element for later rounds.
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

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
  const [unlocked, setUnlocked] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playedRoundRef = useRef(-1);
  const revealedRoundRef = useRef(-1);
  const ytRef = useRef<YtController | null>(null);
  const volumeRef = useRef(MUSIC_VOLUME);
  const clockOffsetRef = useRef(0);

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

  // keep our clock in sync with the server so countdowns match on every device
  useEffect(() => {
    if (round?.serverNow) clockOffsetRef.current = round.serverNow - Date.now();
  }, [round?.serverNow]);

  // server countdowns tick
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + clockOffsetRef.current), 500);
    return () => clearInterval(t);
  }, []);

  // audio lifecycle
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;
    const yt = createYouTubePlayer();
    ytRef.current = yt;
    return () => {
      audio.pause();
      audio.src = "";
      audioRef.current = null;
      yt.destroy();
      ytRef.current = null;
    };
  }, []);

  const tryPlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.play().catch(() => setSoundBlocked(true));
  };

  const applyVolume = (v: number) => {
    volumeRef.current = v;
    if (audioRef.current) audioRef.current.volume = v;
    ytRef.current?.setVolume(v);
  };

  const playPreview = (r: { previewUrl: string | null }) => {
    const audio = audioRef.current;
    if (!audio || !r.previewUrl) return;
    audio.src = r.previewUrl;
    audio.loop = true; // the clip is ~30s, loop it to fill the music phase
    audio.volume = volumeRef.current;
    audio.currentTime = 0;
    tryPlay();
  };

  // YouTube first (full track from 10%), the iTunes preview is the fallback
  const startClip = (r: { number: number; previewUrl: string | null; videoId: string | null }) => {
    playedRoundRef.current = r.number;
    applyVolume(MUSIC_VOLUME);
    ytRef.current?.stop();
    audioRef.current?.pause();
    if (r.videoId && ytRef.current) {
      ytRef.current.play(r.videoId, MUSIC_START_FRACTION, MUSIC_VOLUME, () => playPreview(r));
    } else {
      playPreview(r);
    }
  };

  // start the music when a new live round begins; replay from the top on reveal
  useEffect(() => {
    if (!round || room?.status !== "playing") return;
    if (
      round.phase !== "revealed" &&
      (round.previewUrl || round.videoId) &&
      playedRoundRef.current !== round.number
    ) {
      startClip(round);
      setSoundBlocked(false);
    }
    if (round.phase === "revealed" && revealedRoundRef.current !== round.number) {
      revealedRoundRef.current = round.number;
      applyVolume(MUSIC_VOLUME);
      const yt = ytRef.current;
      const audio = audioRef.current;
      if (yt && yt.isActive()) {
        yt.ensurePlaying();
      } else if (audio && audio.src) {
        audio.loop = false;
        audio.currentTime = 0;
        tryPlay();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round?.number, round?.phase, round?.previewUrl]);

  // stop music when the game is over
  useEffect(() => {
    if (room?.status === "finished") {
      audioRef.current?.pause();
      ytRef.current?.stop();
    }
  }, [room?.status]);

  // fade out when the music phase ends, then keep the music quiet during the countdown
  useEffect(() => {
    if (room?.status !== "playing" || !round || round.phase === "revealed" || !round.musicEndsAt) return;
    const endsAt = round.musicEndsAt;
    const t = setInterval(() => {
      const left = endsAt - (Date.now() + clockOffsetRef.current);
      let v = MUSIC_VOLUME;
      if (left <= 0) v = QUIET_VOLUME;
      else if (left < MUSIC_FADE_MS) {
        v = QUIET_VOLUME + (left / MUSIC_FADE_MS) * (MUSIC_VOLUME - QUIET_VOLUME);
      }
      applyVolume(v);
    }, 100);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.status, round?.number, round?.phase, round?.musicEndsAt]);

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
      await guessMut.mutateAsync({
        playerId: session.playerId,
        title: title.trim(),
        artist: artist.trim(),
        year: year.trim(),
        tolerance,
      });
      setTitle("");
      setArtist("");
      setYear("");
      setFormError(null);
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

  const fetchSuggest = async (field: "title" | "artist", q: string): Promise<string[]> => {
    if (!session) return [];
    try {
      return await utils.game.suggest.fetch({ playerId: session.playerId, field, q });
    } catch {
      return [];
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
  const startsIn = round?.startsAt ? Math.max(0, Math.ceil((round.startsAt - now) / 1000)) : 0;
  const guessEndsAt = round?.guessEndsAt ?? null;
  const inCountdown =
    phase === "playing" && guessEndsAt !== null && now >= guessEndsAt - GUESS_COUNTDOWN_MS;
  const guessSecondsLeft = guessEndsAt ? Math.max(0, Math.ceil((guessEndsAt - now) / 1000)) : 0;
  const passedSecondsLeft =
    round?.passedEndsAt && phase === "passed"
      ? Math.max(0, Math.ceil((round.passedEndsAt - now) / 1000))
      : null;
  const centerCountdown = inCountdown
    ? { n: guessSecondsLeft, label: "Time to answer" }
    : passedSecondsLeft !== null
      ? { n: passedSecondsLeft, label: "Steal it" }
      : null;
  const showIntro = playing && !!round && (!unlocked || startsIn > 0);

  const unlockAudio = () => {
    setUnlocked(true);
    setSoundBlocked(false);
    const a = audioRef.current;
    const clip =
      round && round.phase !== "revealed" && (round.previewUrl || round.videoId) ? round : null;
    // a silent tap-time play unlocks the audio element (needed for the fallback and later rounds)
    if (a && !(clip && !clip.videoId)) {
      a.src = SILENT_WAV;
      a.play().then(() => a.pause()).catch(() => {});
    }
    if (clip) startClip(clip);
  };

  const activeId = phase === "steal" ? round?.stealHolderId : round?.guesserId;
  const activePlayer = room.players.find((p) => p.id === activeId) ?? null;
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
          <div key={p.id} className="flex min-h-9 items-center justify-end gap-3 md:min-h-11">
            <div className="flex flex-row-reverse gap-1">
              {p.covers.map((c, i) => (
                <img
                  key={i}
                  src={c}
                  alt=""
                  className="h-9 w-9 rounded-lg object-cover md:h-11 md:w-11"
                />
              ))}
            </div>
            <span
              className={`flex w-28 shrink-0 items-center gap-1.5 text-sm font-extrabold md:w-36 md:text-base ${
                p.isGuesser ? "text-white" : "text-white/70"
              }`}
            >
              <span className="truncate">{p.name}</span>
              <span className="text-[10px] font-black text-white/35">{p.score}</span>
              {p.isGuesser && playing && (
                <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-white" />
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
              {centerCountdown && (
                <p className="text-5xl font-black tabular-nums text-white md:text-6xl">
                  {centerCountdown.n}
                </p>
              )}
              <p className="text-[10px] font-extrabold uppercase tracking-[0.32em] text-white/40">
                {centerCountdown ? centerCountdown.label : "Now playing"}
              </p>
            </>
          )}
        </div>
      </section>

      {/* bottom control bar */}
      {playing && round && (
        <footer className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-4">
          <div className="mx-auto max-w-6xl">
            {round.youGuessing && phase !== "revealed" ? (
              <form
                onSubmit={handleGuess}
                className="flex flex-wrap items-center gap-2 rounded-[1.4rem] border border-white/10 bg-[#17181a]/90 p-3 backdrop-blur-md md:flex-nowrap md:gap-2.5 md:rounded-full md:px-4"
              >
                <span className="w-full pl-2 text-[10px] font-extrabold uppercase tracking-[0.22em] text-white/40 md:w-auto md:pl-1">
                  {phase === "steal" ? `Steal it · ${stealSecondsLeft ?? 0}s` : `Your turn`}
                </span>
                <SuggestInput
                  value={title}
                  onChange={setTitle}
                  placeholder="music name"
                  label="Music name"
                  fetchSuggestions={(q) => fetchSuggest("title", q)}
                />
                <SuggestInput
                  value={artist}
                  onChange={setArtist}
                  placeholder="artist name"
                  label="Artist name"
                  fetchSuggestions={(q) => fetchSuggest("artist", q)}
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
                    {`Steal${passedSecondsLeft !== null ? ` · ${passedSecondsLeft}s` : ""}`}
                  </button>
                )}
                {phase === "passed" && !round.youCanSteal && (
                  <div className="flex w-full max-w-sm items-center justify-between rounded-full border border-white/10 bg-white/[0.05] px-6 py-3.5">
                    <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-white/40">
                      {round.guesserId === session.playerId
                        ? "Passed — waiting for a steal…"
                        : "Waiting for a steal…"}
                    </span>
                    <span className="text-sm font-black text-red-400 tabular-nums">
                      {passedSecondsLeft ?? 0}s
                    </span>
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

      {/* active player's won covers, bottom right */}
      {playing && activePlayer && activePlayer.covers.length > 0 && (
        <div className="pointer-events-none fixed right-3 bottom-28 z-10 flex max-w-[60vw] flex-col items-end gap-1.5 md:right-6 md:bottom-24">
          <span className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-white/35">
            {activePlayer.name}
          </span>
          <div className="flex flex-wrap justify-end gap-1">
            {activePlayer.covers.map((c, i) => (
              <img
                key={i}
                src={c}
                alt=""
                className="h-9 w-9 rounded-lg object-cover shadow-[0_6px_18px_rgba(0,0,0,0.4)] md:h-11 md:w-11"
              />
            ))}
          </div>
        </div>
      )}

      {/* get-ready overlay: unlocks sound on every device before the first song */}
      {showIntro && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#101112]/95 p-6 backdrop-blur-sm">
          <div className="flex flex-col items-center text-center">
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.32em] text-white/35">
              {startsIn > 0 ? "Get ready" : "Music is playing"}
            </p>
            {startsIn > 0 && (
              <p className="mb-8 text-[clamp(4rem,20vw,8rem)] leading-none font-black tabular-nums text-white">
                {startsIn}
              </p>
            )}
            {!unlocked ? (
              <button
                type="button"
                onClick={unlockAudio}
                className="cursor-pointer rounded-[1.35rem] bg-white px-10 py-5 text-lg font-extrabold text-[#111214] shadow-[0_10px_30px_rgba(0,0,0,0.28)] transition hover:bg-[#f1f1ef] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              >
                Tap to enable sound
              </button>
            ) : (
              <p className="text-sm font-bold text-white/50">Sound is on. The first song starts soon…</p>
            )}
          </div>
        </div>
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

function SuggestInput({
  value,
  onChange,
  placeholder,
  label,
  fetchSuggestions,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
  fetchSuggestions: (q: string) => Promise<string[]>;
}) {
  const [items, setItems] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const reqRef = useRef(0);

  useEffect(() => {
    const q = value.trim();
    if (!open || q.length < 2) {
      setItems([]);
      return;
    }
    const id = ++reqRef.current;
    const t = setTimeout(async () => {
      const res = await fetchSuggestions(q);
      if (reqRef.current === id) setItems(res);
    }, 180);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, open]);

  return (
    <div className="relative min-w-0 flex-[2.5]">
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        className="min-h-[44px] w-full min-w-0 rounded-full border border-white/10 bg-white/[0.06] px-4 text-sm font-bold text-white placeholder:text-white/25 focus:border-white/30 focus:outline-none"
      />
      {open && items.length > 0 && (
        <ul className="absolute bottom-full left-0 z-30 mb-2 max-h-56 w-full overflow-y-auto rounded-2xl border border-white/10 bg-[#17181a] p-1 shadow-[0_16px_40px_rgba(0,0,0,0.5)]">
          {items.map((it) => (
            <li key={it}>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  onChange(it);
                  setOpen(false);
                  setItems([]);
                }}
                className="w-full cursor-pointer truncate rounded-xl px-3 py-2 text-left text-sm font-bold text-white/80 transition hover:bg-white/10 hover:text-white"
              >
                {it}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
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
