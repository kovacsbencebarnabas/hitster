import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { saveSession } from "@/lib/session";

type Mode = "join" | "create" | null;

function MenuButton({
  label,
  icon,
  primary,
  onClick,
}: {
  label: string;
  icon: string;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        primary
          ? "group flex w-full cursor-pointer items-center justify-between rounded-[1.35rem] bg-white px-7 py-5 text-left text-lg font-extrabold text-[#111214] shadow-[0_10px_30px_rgba(0,0,0,0.28)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#f1f1ef] active:translate-y-0 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          : "group flex w-full cursor-pointer items-center justify-between rounded-[1.35rem] border border-white/15 bg-white/[0.07] px-7 py-5 text-left text-lg font-extrabold text-white backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 hover:border-white/25 hover:bg-white/[0.11] active:translate-y-0 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
      }
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        className={
          primary
            ? "flex h-9 w-9 items-center justify-center rounded-full bg-[#111214] text-xl text-white transition-transform duration-200 group-hover:translate-x-1"
            : "flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xl transition-transform duration-200 group-hover:rotate-90"
        }
      >
        {icon}
      </span>
    </button>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const createMut = trpc.game.create.useMutation();
  const joinMut = trpc.game.join.useMutation();

  const enterParty = (partyCode: string, playerId: string, playerName: string) => {
    saveSession(partyCode, { playerId, name: playerName });
    navigate(`/party/${partyCode}`);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Enter your name");
      return;
    }
    try {
      if (mode === "create") {
        const res = await createMut.mutateAsync({ name: name.trim() });
        enterParty(res.code, res.playerId, name.trim());
      } else if (mode === "join") {
        if (!/^[A-Za-z0-9]{4}$/.test(code.trim())) {
          setError("Party code is 4 characters");
          return;
        }
        const res = await joinMut.mutateAsync({ code: code.trim(), name: name.trim() });
        enterParty(res.code, res.playerId, name.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#101112] text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_12%,rgba(255,255,255,0.07),transparent_38%)]"
      />

      <section className="relative mx-auto flex min-h-screen w-full max-w-md flex-col items-center px-6 pt-[16vh] md:pt-[18vh]">
        <div className="mb-14 text-center">
          <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.32em] text-white/35">
            Guess the song
          </p>
          <h1 className="text-[clamp(4rem,21vw,7rem)] leading-none font-black tracking-[-0.075em] text-white">
            Hitster
          </h1>
        </div>

        <nav aria-label="Game menu" className="flex w-full flex-col gap-4">
          <MenuButton label="Join a party" icon="→" primary onClick={() => setMode("join")} />
          <MenuButton label="Create a party" icon="+" onClick={() => setMode("create")} />
        </nav>

        <p className="mt-auto pb-8 pt-10 text-center text-xs font-bold uppercase tracking-[0.16em] text-white/20">
          Turn up the music
        </p>
      </section>

      {mode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            setMode(null);
            setError(null);
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmit}
            className="w-full max-w-sm rounded-[1.6rem] border border-white/10 bg-[#17181a] p-7 shadow-[0_24px_60px_rgba(0,0,0,0.5)]"
          >
            <p className="mb-1 text-xs font-extrabold uppercase tracking-[0.28em] text-white/40">
              {mode === "create" ? "Create a party" : "Join a party"}
            </p>
            <h2 className="mb-6 text-2xl font-black tracking-tight text-white">
              {mode === "create" ? "Host your friends" : "Enter the code"}
            </h2>

            <label className="mb-4 block">
              <span className="mb-1.5 block text-sm font-bold text-white/70">Your name</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={24}
                placeholder="e.g. Mátyi"
                className="w-full rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3.5 font-bold text-white placeholder:text-white/25 focus:border-white/30 focus:outline-none"
              />
            </label>

            {mode === "join" && (
              <label className="mb-4 block">
                <span className="mb-1.5 block text-sm font-bold text-white/70">Party code</span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 4))}
                  placeholder="ABCD"
                  autoComplete="off"
                  className="w-full rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3.5 text-center text-xl font-black tracking-[0.5em] text-white placeholder:tracking-[0.3em] placeholder:text-white/25 focus:border-white/30 focus:outline-none"
                />
              </label>
            )}

            {error && (
              <p role="alert" className="mb-4 rounded-xl bg-red-500/10 px-4 py-2.5 text-sm font-bold text-red-300">
                {error}
              </p>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setMode(null);
                  setError(null);
                }}
                className="min-h-[48px] flex-1 cursor-pointer rounded-2xl border border-white/10 font-extrabold text-white/70 transition hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMut.isPending || joinMut.isPending}
                className="min-h-[48px] flex-1 cursor-pointer rounded-2xl bg-white font-extrabold text-[#111214] transition hover:bg-[#f1f1ef] active:scale-[0.98] disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {createMut.isPending || joinMut.isPending ? "…" : "Let's go"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
