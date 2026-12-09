import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { clearSession, loadSession } from "@/lib/session";
import { MAX_PLAYERS, MIN_PLAYERS } from "@contracts/game";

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
  const canStart = isHost && (room?.players.length ?? 0) >= MIN_PLAYERS;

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
