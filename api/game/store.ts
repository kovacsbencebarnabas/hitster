import { TRPCError } from "@trpc/server";
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  NO_SCORE_REVEAL_MS,
  REVEAL_MS,
  STEAL_WINDOW_MS,
  WIN_SCORE,
  type RoomStatus,
  type RoundPhase,
  type RoomView,
  type Tolerance,
  type TrackInfo,
  type WinReason,
} from "@contracts/game";
import { getCatalog } from "./itunes";

interface PlayerS {
  id: string;
  name: string;
  score: number;
  covers: string[];
  lastSeen: number;
}

interface Room {
  code: string;
  hostId: string;
  status: RoomStatus;
  players: PlayerS[];
  roundNumber: number;
  track: TrackInfo | null;
  phase: RoundPhase;
  guesserId: string | null;
  stealHolderId: string | null;
  stealEndsAt: number | null;
  revealEndsAt: number | null;
  lastRevealWasScore: boolean;
  scoredBy: string | null;
  usedTrackIds: string[];
  winner: { id: string; name: string; score: number } | null;
  winReason: WinReason | null;
  createdAt: number;
}

const rooms = new Map<string, Room>();
const playerRoom = new Map<string, string>(); // playerId -> code

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode(): string {
  for (;;) {
    let code = "";
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
}

function fail(message: string, code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" = "BAD_REQUEST"): never {
  throw new TRPCError({ message, code });
}

function roomOf(playerId: string): Room {
  const code = playerRoom.get(playerId);
  const room = code ? rooms.get(code) : undefined;
  if (!room) fail("Party not found. It may have been closed.", "NOT_FOUND");
  return room;
}

function playerOf(room: Room, playerId: string): PlayerS {
  const p = room.players.find((p) => p.id === playerId);
  if (!p) fail("You are not in this party.", "NOT_FOUND");
  return p;
}

function touch(room: Room, playerId: string) {
  const p = playerOf(room, playerId);
  p.lastSeen = Date.now();
}

// ---------------------------------------------------------------------------
// Matching helpers
// ---------------------------------------------------------------------------

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function nameMatch(guess: string, answer: string): boolean {
  const g = norm(guess);
  const a = norm(answer);
  if (!g || !a) return false;
  if (g === a) return true;
  if (a.length >= 4 && g.includes(a)) return true;
  if (g.length >= 4 && a.includes(g)) return true;
  // token overlap for multi-word names ("pink floyd" vs "floyd")
  const gt = new Set(g.split(" "));
  const at = a.split(" ");
  const hits = at.filter((t) => gt.has(t)).length;
  return at.length > 1 && hits >= Math.ceil(at.length * 0.75);
}

export function isCorrectGuess(
  track: TrackInfo,
  input: { title: string; artist: string; year: number; tolerance: Tolerance },
): boolean {
  const titleOk = nameMatch(input.title, track.title);
  const artistOk = nameMatch(input.artist, track.artist);
  let yearOk = false;
  if (Number.isFinite(input.year)) {
    if (input.tolerance === "close") yearOk = Math.abs(input.year - track.year) <= 5;
    else if (input.tolerance === "before") yearOk = input.year <= track.year;
    else yearOk = input.year >= track.year;
  }
  return titleOk && artistOk && yearOk;
}

// ---------------------------------------------------------------------------
// Round machinery
// ---------------------------------------------------------------------------

async function startRound(room: Room) {
  room.roundNumber += 1;
  const catalog = await getCatalog();
  const pool = catalog.filter((t) => !room.usedTrackIds.includes(t.id));
  const source = pool.length > 0 ? pool : catalog;
  if (source.length === 0) fail("Song catalog is unavailable. Try again shortly.", "CONFLICT");
  const track = source[Math.floor(Math.random() * source.length)];
  room.usedTrackIds.push(track.id);
  room.track = track;
  room.phase = "playing";
  room.stealHolderId = null;
  room.stealEndsAt = null;
  room.revealEndsAt = null;
  room.scoredBy = null;
  room.guesserId = room.players[room.roundNumber % room.players.length].id;
}

function reveal(room: Room, scoredBy: string | null) {
  room.phase = "revealed";
  room.stealHolderId = null;
  room.stealEndsAt = null;
  room.scoredBy = scoredBy;
  room.lastRevealWasScore = scoredBy !== null;
  room.revealEndsAt = Date.now() + (scoredBy ? REVEAL_MS : NO_SCORE_REVEAL_MS);
}

function finish(room: Room, winner: PlayerS, reason: WinReason) {
  room.status = "finished";
  room.winner = { id: winner.id, name: winner.name, score: winner.score };
  room.winReason = reason;
  room.revealEndsAt = null;
  room.stealEndsAt = null;
}

function checkLastStanding(room: Room): boolean {
  if (room.status === "playing" && room.players.length < MIN_PLAYERS) {
    const last = room.players[0];
    if (last) finish(room, last, "lastStanding");
    else {
      rooms.delete(room.code);
    }
    return true;
  }
  return false;
}

function rotateGuesser(room: Room, awayId: string) {
  if (!room.guesserId || room.guesserId !== awayId) return;
  const idx = room.players.findIndex((p) => p.id === awayId);
  const next = room.players[(idx + 1) % room.players.length];
  room.guesserId = next ? next.id : null;
}

/** Lazily advance timers (steal expiry, reveal -> next round) on every read. */
async function advance(room: Room) {
  if (room.status !== "playing") return;
  const now = Date.now();
  if (room.phase === "steal" && room.stealEndsAt && now >= room.stealEndsAt) {
    reveal(room, null);
  } else if (room.phase === "revealed" && room.revealEndsAt && now >= room.revealEndsAt) {
    room.revealEndsAt = null;
    try {
      await startRound(room);
    } catch {
      /* catalog hiccup: stay revealed, next poll retries */
      room.revealEndsAt = Date.now() + 3000;
    }
  }
}

// ---------------------------------------------------------------------------
// Public API (called from the tRPC router)
// ---------------------------------------------------------------------------

export async function createRoom(name: string): Promise<{ code: string; playerId: string }> {
  const code = makeCode();
  const playerId = crypto.randomUUID();
  const room: Room = {
    code,
    hostId: playerId,
    status: "lobby",
    players: [{ id: playerId, name, score: 0, covers: [], lastSeen: Date.now() }],
    roundNumber: 0,
    track: null,
    phase: "playing",
    guesserId: null,
    stealHolderId: null,
    stealEndsAt: null,
    revealEndsAt: null,
    lastRevealWasScore: false,
    scoredBy: null,
    usedTrackIds: [],
    winner: null,
    winReason: null,
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  playerRoom.set(playerId, code);
  return { code, playerId };
}

export async function joinRoom(
  code: string,
  name: string,
): Promise<{ code: string; playerId: string }> {
  const room = rooms.get(code.toUpperCase());
  if (!room) fail("No party with that code.", "NOT_FOUND");
  if (room.status !== "lobby") fail("That party has already started.", "CONFLICT");
  if (room.players.length >= MAX_PLAYERS) fail("Party is full (max 8 players).", "CONFLICT");
  const playerId = crypto.randomUUID();
  room.players.push({ id: playerId, name, score: 0, covers: [], lastSeen: Date.now() });
  playerRoom.set(playerId, code);
  return { code, playerId };
}

export async function startGame(playerId: string): Promise<void> {
  const room = roomOf(playerId);
  if (room.hostId !== playerId) fail("Only the host can start the party.");
  if (room.status !== "lobby") fail("Party already started.");
  if (room.players.length < MIN_PLAYERS) fail(`Need at least ${MIN_PLAYERS} players to start.`);
  if (room.players.length > MAX_PLAYERS) fail(`Party is full (max ${MAX_PLAYERS} players).`);
  room.status = "playing";
  room.roundNumber = -1;
  await startRound(room);
}

export async function submitGuess(
  playerId: string,
  input: { title: string; artist: string; year: number; tolerance: Tolerance },
): Promise<{ correct: boolean }> {
  const room = roomOf(playerId);
  await advance(room);
  if (room.status !== "playing" || room.phase === "revealed") {
    fail("No active guess right now.");
  }
  const isTurnGuesser = room.phase === "playing" && room.guesserId === playerId;
  const isStealHolder = room.phase === "steal" && room.stealHolderId === playerId;
  if (!isTurnGuesser && !isStealHolder) fail("It is not your turn to guess.");
  const track = room.track;
  if (!track) fail("No song loaded.");
  if (isCorrectGuess(track, input)) {
    const p = playerOf(room, playerId);
    p.score += 1;
    p.covers.push(track.coverUrl);
    if (p.score >= WIN_SCORE) {
      finish(room, p, "score");
    } else {
      reveal(room, playerId);
    }
    return { correct: true };
  }
  if (isStealHolder) {
    // Wrong steal: song is revealed, nobody scores.
    reveal(room, null);
    return { correct: false };
  }
  // Wrong turn guess: the round becomes open for stealing.
  room.phase = "passed";
  return { correct: false };
}

export async function passTurn(playerId: string): Promise<void> {
  const room = roomOf(playerId);
  await advance(room);
  if (room.status !== "playing" || room.phase !== "playing") fail("You cannot pass right now.");
  if (room.guesserId !== playerId) fail("Only the guesser can pass.");
  room.phase = "passed";
}

export async function steal(playerId: string): Promise<{ locked: boolean }> {
  const room = roomOf(playerId);
  await advance(room);
  if (room.status !== "playing" || room.phase !== "passed") fail("Nothing to steal right now.");
  if (room.guesserId === playerId) fail("You already had your turn.");
  // First press wins — atomic because Node runs single-threaded per tick.
  room.phase = "steal";
  room.stealHolderId = playerId;
  room.stealEndsAt = Date.now() + STEAL_WINDOW_MS;
  return { locked: true };
}

export async function quit(playerId: string): Promise<void> {
  const room = roomOf(playerId);
  playerRoom.delete(playerId);
  const idx = room.players.findIndex((p) => p.id === playerId);
  if (idx >= 0) room.players.splice(idx, 1);

  if (room.players.length === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === playerId) room.hostId = room.players[0].id;

  if (room.status === "playing") {
    if (room.stealHolderId === playerId && room.phase === "steal") {
      room.phase = "passed";
      room.stealHolderId = null;
      room.stealEndsAt = null;
    }
    rotateGuesser(room, playerId);
    checkLastStanding(room);
  }
}

export async function getState(code: string, playerId: string): Promise<RoomView> {
  const room = rooms.get(code.toUpperCase());
  if (!room) return { notFound: true } as RoomView;
  if (!room.players.some((p) => p.id === playerId)) {
    return { notMember: true } as RoomView;
  }
  touch(room, playerId);
  await advance(room);

  const playing = room.status === "playing";
  const guesserId = room.guesserId ?? "";
  const isStealHolder = room.phase === "steal" && room.stealHolderId === playerId;
  const youGuessing =
    playing && ((room.phase === "playing" && guesserId === playerId) || isStealHolder);

  return {
    code: room.code,
    status: room.status,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      isHost: p.id === room.hostId,
      isYou: p.id === playerId,
      isGuesser: playing && p.id === guesserId,
      covers: p.covers,
    })),
    round: playing
      ? {
          number: room.roundNumber + 1,
          phase: room.phase,
          guesserId,
          stealHolderId: room.stealHolderId,
          stealEndsAt: room.stealEndsAt,
          revealEndsAt: room.revealEndsAt,
          previewUrl: room.track?.previewUrl ?? null,
          revealed: room.phase === "revealed" && room.track ? room.track : null,
          scoredBy: room.scoredBy,
          youGuessing,
          youCanSteal: room.phase === "passed" && guesserId !== playerId,
        }
      : null,
    winner: room.winner,
    winReason: room.winReason,
  };
}

// Sweep dead rooms periodically so memory does not leak.
const sweep = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const alive = room.players.some((p) => now - p.lastSeen < 10 * 60_000);
    const old = now - room.createdAt > 4 * 60 * 60_000;
    if (!alive || old) {
      for (const p of room.players) playerRoom.delete(p.id);
      rooms.delete(code);
    }
  }
}, 60_000);
sweep.unref();
