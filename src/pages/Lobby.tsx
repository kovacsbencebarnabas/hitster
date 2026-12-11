import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { clearSession, loadSession } from "@/lib/session";
import { MAX_PLAYERS, MIN_PLAYERS, MIN_PLAYLIST_TRACKS } from "@contracts/game";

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

export default function Lobby() {
  const { code = "" } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const session = loadSession(code);

  const state = trpc.game.state.useQuery(
    { code, playerId: session?.playerId ?? "" },
    { enabled: !!session, refetchInterval: 800, retry: false },
  );
  const startMut = trpc.game.start.useMutation();
  const quitMut = trpc.game.quit.useMutation();
  const setPlaylistMut = trpc.game.setPlaylist.useMutation();
  const clearPlaylistMut = trpc.game.clearPlaylist.useMutation();
  const audioModeMut = trpc.game.setAudioMode.useMutation();
  const setYearMut = trpc.game.setTrackYear.useMutation();
  const utils = trpc.useUtils();
  const [playlistUrl, setPlaylistUrl] = useState("");
  const [playlistError, setPlaylistError] = useState<string | null>(null);

  const room = state.data;

  useEffect(() => {
    if (room && room.status === "playing") navigate(`/game/${code}`, { replace: true });
  }, [room, navigate, code]);

  if (!session) {
    return (
      <Notice>
        <p className="mb-6 text-white/60">Join this party from the menu with your name.</p>
        <BackButton onClick={() => navigate("/")} />
      </Notice>
    );
  }

  if (state.isLoading) {
    return <Notice><p className="animate-pulse text-white/50">Loading party…</p></Notice>;
  }

  if (room?.notFound || room?.notMember) {
    return (
      <Notice>
        <p className="mb-6 text-white/60">
          {room.notFound ? "This party no longer exists." : "You are not part of this party."}
        </p>
        <BackButton
          onClick={() => {
            clearSession(code);
            navigate("/");
          }}
        />
      </Notice>
    );
  }

  const you = room?.players.find((p) => p.isYou);
  const isHost = you?.isHost ?? false;
  const playlist = room?.playlist ?? null;
  const playlistReady = !playlist || (playlist.status !== "error" && playlist.matched >= MIN_PLAYLIST_TRACKS);
  const canStart = isHost && (room?.players.length ?? 0) >= MIN_PLAYERS && playlistReady;

  const handleSetPlaylist = async () => {
    setPlaylistError(null);
    try {
      await setPlaylistMut.mutateAsync({ playerId: session.playerId, url: playlistUrl.trim() });
      setPlaylistUrl("");
      await utils.game.state.invalidate();
    } catch (err) {
      setPlaylistError(err instanceof Error ? err.message : "Could not load the playlist");
    }
  };

  const handleClearPlaylist = async () => {
    setPlaylistError(null);
    try {
      await clearPlaylistMut.mutateAsync({ playerId: session.playerId });
      await utils.game.state.invalidate();
    } catch {
      /* polling shows the real state */
    }
  };

  const handleSetYear = async (index: number, raw: string) => {
    const year = parseInt(raw.trim(), 10);
    if (!Number.isInteger(year) || playlist?.items[index]?.year === year) return;
    setPlaylistError(null);
    try {
      await setYearMut.mutateAsync({ playerId: session.playerId, index, year });
      await utils.game.state.invalidate();
    } catch (err) {
      setPlaylistError(err instanceof Error ? err.message : "Could not change the year");
    }
  };

  const handleAudioMode = async (mode: "preview" | "youtube") => {
    try {
      await audioModeMut.mutateAsync({ playerId: session.playerId, mode });
      await utils.game.state.invalidate();
    } catch {
      /* polling shows the real state */
    }
  };

  const handleStart = async () => {
    try {
      await startMut.mutateAsync({ playerId: session.playerId });
    } catch {
      /* state polling will surface the real status */
    }
  };

  const handleQuit = async () => {
    try {
      await quitMut.mutateAsync({ playerId: session.playerId });
    } finally {
      clearSession(code);
      navigate("/", { replace: true });
    }
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#101112] text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_12%,rgba(255,255,255,0.07),transparent_38%)]"
      />
      <section className="relative mx-auto flex min-h-screen w-full max-w-md flex-col items-center px-6 pt-[12vh]">
        <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.32em] text-white/35">
          Party code
        </p>
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(code).catch(() => {})}
          title="Tap to copy"
          className="mb-2 cursor-pointer rounded-3xl bg-white px-8 py-4 text-4xl font-black tracking-[0.35em] text-[#111214] transition hover:bg-[#f1f1ef] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          {code}
        </button>
        <p className="mb-10 text-xs font-bold uppercase tracking-[0.16em] text-white/25">
          Tap the code to copy · share it with your friends
        </p>

        <div className="w-full rounded-[1.6rem] border border-white/10 bg-white/[0.05] p-4">
          <p className="px-2 pb-3 text-xs font-extrabold uppercase tracking-[0.24em] text-white/40">
            Players · {room?.players.length ?? 0}/{MAX_PLAYERS}
          </p>
          <ul className="flex flex-col gap-1.5">
            {(room?.players ?? []).map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5"
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-lg font-black text-white ${avatarGradient(p.id)}`}
                >
                  {p.name.charAt(0).toUpperCase()}
                </span>
                <span className="flex-1 truncate font-extrabold">
                  {p.name}
                  {p.isYou && <span className="ml-1.5 text-xs font-bold text-white/35">(you)</span>}
                </span>
                {p.isHost && (
                  <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-white/60">
                    Host
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>

        {/* YouTube playlist */}
        <div className="mt-4 w-full rounded-[1.6rem] border border-white/10 bg-white/[0.05] p-4">
          <p className="px-2 pb-3 text-xs font-extrabold uppercase tracking-[0.24em] text-white/40">
            Music
          </p>

          {isHost && !playlist && (
            <div className="flex gap-2">
              <input
                value={playlistUrl}
                onChange={(e) => setPlaylistUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && playlistUrl.trim() && handleSetPlaylist()}
                placeholder="YouTube playlist link"
                aria-label="YouTube playlist link"
                autoComplete="off"
                className="min-h-[44px] min-w-0 flex-1 rounded-full border border-white/10 bg-white/[0.06] px-4 text-sm font-bold text-white placeholder:text-white/25 focus:border-white/30 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSetPlaylist}
                disabled={!playlistUrl.trim() || setPlaylistMut.isPending}
                className="min-h-[44px] cursor-pointer rounded-full bg-white px-5 text-sm font-extrabold text-[#111214] transition hover:bg-[#f1f1ef] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {setPlaylistMut.isPending ? "Loading…" : "Use"}
              </button>
            </div>
          )}

          {!playlist && (
            <p className="px-2 pt-1 text-sm font-bold text-white/40">
              {isHost ? "No playlist: a built-in mix will play." : "Built-in mix will play."}
            </p>
          )}

          {playlistError && (
            <p role="alert" className="px-2 pt-2 text-xs font-bold text-red-300">
              {playlistError}
            </p>
          )}

          {playlist && !isHost && (
            <p className="px-2 pt-1 text-sm font-bold text-white/60">
              {playlist.matched} songs ready
            </p>
          )}

          {playlist && isHost && (
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl bg-white/[0.04] px-3 py-2.5">
                <span className="flex-1 text-sm font-extrabold">
                  {playlist.status === "loading"
                    ? `Looking up songs… ${playlist.matched}/${playlist.total}`
                    : `${playlist.matched} of ${playlist.total} songs playable`}
                  {playlist.matched < MIN_PLAYLIST_TRACKS && playlist.status !== "loading" && (
                    <span className="ml-2 text-xs font-bold text-red-300">
                      need at least {MIN_PLAYLIST_TRACKS}
                    </span>
                  )}
                </span>
                <span aria-hidden="true" className="text-white/40 transition group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <ul className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto pr-1">
                {playlist.items.map((it, i) => (
                  <li
                    key={i}
                    className={`flex items-center gap-3 rounded-xl bg-white/[0.03] px-2.5 py-2 ${
                      it.state === "missing" ? "opacity-80" : ""
                    }`}
                  >
                    {it.coverUrl ? (
                      <img src={it.coverUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                    ) : (
                      <span
                        className={`h-10 w-10 shrink-0 rounded-lg bg-white/10 ${
                          it.state === "pending" ? "animate-pulse" : ""
                        }`}
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-extrabold">{it.title}</span>
                      <span className="block truncate text-xs font-bold text-white/45">
                        {it.note ? (
                          <span className={it.state === "missing" ? "text-red-300" : "text-white/40"}>
                            {it.note}
                          </span>
                        ) : (
                          <>
                            {it.artist}
                            {it.album ? ` · ${it.album}` : ""}
                            {it.yearSource === "musicbrainz" && (
                              <span className="text-amber-300/80"> · year from MusicBrainz</span>
                            )}
                          </>
                        )}
                      </span>
                    </span>
                    <input
                      key={`${i}-${it.year}`}
                      defaultValue={it.year ?? ""}
                      inputMode="numeric"
                      placeholder="year"
                      aria-label={`Release year of ${it.title}`}
                      onBlur={(e) => handleSetYear(i, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      className={`h-9 w-16 shrink-0 rounded-full border bg-white/[0.06] px-2 text-center text-[16px] font-bold text-white placeholder:text-white/25 focus:border-white/40 focus:outline-none sm:text-sm ${
                        it.year === null ? "border-red-400/60" : "border-white/10"
                      }`}
                    />
                  </li>
                ))}
              </ul>
              {isHost && (
                <button
                  type="button"
                  onClick={handleClearPlaylist}
                  className="mt-3 cursor-pointer rounded-full border border-white/10 px-4 py-2 text-xs font-extrabold text-white/50 transition hover:border-white/25 hover:text-white"
                >
                  Remove playlist
                </button>
              )}
            </details>
          )}

          {playlist && (
            <div className="mt-3 px-1">
              <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.2em] text-white/35">
                Playback
              </p>
              {isHost ? (
                <div
                  className="flex gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1"
                  role="group"
                  aria-label="Playback mode"
                >
                  {(
                    [
                      ["preview", "30s clips"],
                      ["youtube", "Full tracks"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleAudioMode(mode)}
                      aria-pressed={room?.audioMode === mode}
                      className={`min-h-[36px] flex-1 cursor-pointer rounded-full px-3 text-xs font-extrabold transition ${
                        room?.audioMode === mode
                          ? "bg-white/90 text-[#111214]"
                          : "text-white/45 hover:text-white/80"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm font-extrabold text-white/70">
                  {room?.audioMode === "youtube" ? "Full tracks" : "30s clips"}
                </p>
              )}
              <p className="mt-2 text-xs font-bold text-white/35">
                {room?.audioMode === "youtube"
                  ? "Plays the exact YouTube version, every song works. Some devices may show the song title in the notification bar."
                  : "Plays a 30s clip on a loop, the title never shows up. Only songs with a clip found are used."}
              </p>
            </div>
          )}
        </div>

        <div className="mt-8 flex w-full flex-col items-center gap-4">
          {isHost ? (
            <>
              <button
                type="button"
                onClick={handleStart}
                disabled={!canStart || startMut.isPending}
                className="flex w-full cursor-pointer items-center justify-center gap-3 rounded-[1.35rem] bg-white px-7 py-5 text-lg font-extrabold text-[#111214] shadow-[0_10px_30px_rgba(0,0,0,0.28)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#f1f1ef] active:translate-y-0 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
              >
                {startMut.isPending ? "Starting…" : "Start the party"}
                <span aria-hidden="true" className="text-xl">→</span>
              </button>
              {playlist && !playlistReady && (
                <p className="text-sm font-bold text-white/35">
                  {playlist.status === "loading"
                    ? "Looking up the songs…"
                    : `Need at least ${MIN_PLAYLIST_TRACKS} playable songs`}
                </p>
              )}
              {(room?.players.length ?? 0) < MIN_PLAYERS && (
                <p className="text-sm font-bold text-white/35">
                  Waiting for at least {MIN_PLAYERS} players…
                </p>
              )}
            </>
          ) : (
            <p className="animate-pulse text-sm font-bold text-white/40">
              Waiting for the host to start…
            </p>
          )}

          <button
            type="button"
            onClick={handleQuit}
            className="cursor-pointer rounded-full border border-white/10 px-6 py-2.5 text-sm font-extrabold text-white/50 transition hover:border-white/25 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Leave party
          </button>
        </div>

        <p className="mt-auto pb-8 pt-10 text-center text-xs font-bold uppercase tracking-[0.16em] text-white/20">
          First to 5 correct guesses wins
        </p>
      </section>
    </main>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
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

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cursor-pointer rounded-[1.2rem] bg-white px-8 py-4 text-base font-extrabold text-[#111214] transition hover:bg-[#f1f1ef] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
    >
      Back to menu
    </button>
  );
}
