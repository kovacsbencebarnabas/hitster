import { TRPCError } from "@trpc/server";
import {
  AUTO_STEAL_MS,
  GET_READY_MS,
  GUESS_COUNTDOWN_MS,
  MUSIC_MS,
  PASS_STEAL_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  NO_SCORE_REVEAL_MS,
  REVEAL_MS,
  STEAL_WINDOW_MS,
  MIN_PLAYLIST_TRACKS,
  WIN_SCORE,
  yearRange,
  type AudioMode,
  type PlaylistView,
  type RoomStatus,
  type RoundPhase,
  type RoomView,
  type Tolerance,
  type TrackInfo,
  type WinReason,
} from "@contracts/game";
import { findPreviewUrl, getCatalog } from "./itunes";
import { findOriginalYear } from "./musicbrainz";
import { describeTrack, fetchPlaylist, fetchVideoDetails, parsePlaylistId } from "./youtube";

interface PlaylistItemS {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  year: number | null;
  yearSource: "youtube" | "musicbrainz" | "manual" | null;
  /** the MusicBrainz lookup for a missing year already ran */
  yearTried: boolean;
  /** 30s iTunes clip, only looked up for the "30s clips" playback mode. */
  previewUrl: string | null;
  previewDone: boolean;
}

interface PlaylistS {
  url: string;
  previewsStarted: boolean;
  items: PlaylistItemS[];
}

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
  startsAt: number | null;
  guessEndsAt: number | null;
  musicEndsAt: number | null;
  passedEndsAt: number | null;
  playlist: PlaylistS | null;
  audioMode: AudioMode;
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
    const [lo, hi] = yearRange(input.year, input.tolerance);
    yearOk = track.year >= lo && track.year <= hi;
  }
  return titleOk && artistOk && yearOk;
}

// ---------------------------------------------------------------------------
// Round machinery
// ---------------------------------------------------------------------------

function trackKey(t: TrackInfo): string {
  return `${norm(t.title)}|${norm(t.artist)}`;
}

/** Same song under two iTunes ids (single + album version) counts once. */
function dedupeTracks(list: TrackInfo[]): TrackInfo[] {
  const seen = new Set<string>();
  const out: TrackInfo[] = [];
  for (const t of list) {
    const k = trackKey(t);
    if (seen.has(k) || seen.has(t.id)) continue;
    seen.add(k);
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/** Songs of the playlist that can be played in the given mode (year known, clip found if needed). */
function playlistTracks(pl: PlaylistS, mode: AudioMode): TrackInfo[] {
  const out: TrackInfo[] = [];
  for (const it of pl.items) {
    if (it.year === null) continue;
    if (mode === "preview" && !it.previewUrl) continue;
    out.push({
      id: it.videoId,
      title: it.title,
      artist: it.artist,
      year: it.year,
      coverUrl: it.coverUrl ?? "",
      previewUrl: it.previewUrl ?? "",
      videoId: it.videoId,
    });
  }
  return dedupeTracks(out);
}

/** Background lookup of missing years (music videos have none on YouTube). One request a second. */
async function resolveYears(room: Room, pl: PlaylistS) {
  for (const it of pl.items) {
    if (room.playlist !== pl) return; // replaced or removed meanwhile
    if (it.year !== null || it.yearTried) continue;
    const y = await findOriginalYear(it.artist, it.title);
    it.yearTried = true;
    if (y !== null && it.year === null) {
      it.year = y;
      it.yearSource = "musicbrainz";
    }
  }
}

/** Background lookup of 30s clips (audio only). iTunes allows ~20 requests a minute. */
async function resolvePreviews(room: Room, pl: PlaylistS) {
  if (pl.previewsStarted) return;
  pl.previewsStarted = true;
  let next = 0;
  const worker = async () => {
    while (next < pl.items.length) {
      if (room.playlist !== pl) return; // replaced or removed meanwhile
      const it = pl.items[next++];
      it.previewUrl = await findPreviewUrl(it.artist, it.title);
      it.previewDone = true;
    }
  };
  await Promise.all([worker(), worker()]);
}

function playlistView(room: Room): PlaylistView | null {
  const pl = room.playlist;
  if (!pl) return null;
  const mode = room.audioMode;
  const items = pl.items.map((i) => {
    let state: "pending" | "matched" | "missing" = "matched";
    let note: string | null = null;
    if (i.year === null) {
      if (i.yearTried) {
        state = "missing";
        note = "needs a year";
      } else {
        state = "pending";
        note = "looking up the year…";
      }
    } else if (mode === "preview") {
      if (!i.previewDone) state = "pending";
      else if (!i.previewUrl) {
        state = "missing";
        note = "no 30s clip found";
      }
    }
    return {
      title: i.title,
      artist: i.artist,
      album: i.album,
      coverUrl: i.coverUrl,
      year: i.year,
      yearSource: i.yearSource,
      state,
      note,
    };
  });
  return {
    url: pl.url,
    status: items.some((i) => i.state === "pending") ? "loading" : "ready",
    error: null,
    total: items.length,
    matched: items.filter((i) => i.state === "matched").length,
    items,
  };
}

async function startRound(room: Room) {
  room.roundNumber += 1;
  const catalog = dedupeTracks(
    room.playlist ? playlistTracks(room.playlist, room.audioMode) : await getCatalog(),
  );
  const used = new Set(room.usedTrackIds);
  const pool = catalog.filter((t) => !used.has(t.id) && !used.has(trackKey(t)));
  if (pool.length === 0) room.usedTrackIds = []; // every song was played once: start a new cycle
  const source = pool.length > 0 ? pool : catalog;
  if (source.length === 0) fail("Song catalog is unavailable. Try again shortly.", "CONFLICT");
  const track = source[Math.floor(Math.random() * source.length)];
  room.usedTrackIds.push(track.id, trackKey(track));
  room.track = track;
  room.phase = "playing";
  room.stealHolderId = null;
  room.stealEndsAt = null;
  room.revealEndsAt = null;
  room.scoredBy = null;
  room.startsAt = null;
  room.musicEndsAt = Date.now() + MUSIC_MS;
  room.guessEndsAt = room.musicEndsAt + GUESS_COUNTDOWN_MS;
  room.passedEndsAt = null;
  room.guesserId = room.players[room.roundNumber % room.players.length].id;
}

/** Opens the "steal" button for everybody except the guesser, for a limited time. */
function openSteal(room: Room, ms: number) {
  room.phase = "passed";
  room.passedEndsAt = Date.now() + ms;
}

function reveal(room: Room, scoredBy: string | null) {
  room.phase = "revealed";
  room.passedEndsAt = null;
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
  if (room.phase === "playing" && room.guessEndsAt && now >= room.guessEndsAt) {
    // answer countdown ran out: same as passing, the others may steal
    room.guessEndsAt = null;
    openSteal(room, AUTO_STEAL_MS);
  } else if (room.phase === "passed" && room.passedEndsAt && now >= room.passedEndsAt) {
    reveal(room, null); // nobody stole in time
  } else if (room.phase === "steal" && room.stealEndsAt && now >= room.stealEndsAt) {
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
    startsAt: null,
    guessEndsAt: null,
    musicEndsAt: null,
    passedEndsAt: null,
    playlist: null,
    audioMode: "youtube",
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
  if (room.playlist) {
    const usable = playlistTracks(room.playlist, room.audioMode).length;
    if (usable < MIN_PLAYLIST_TRACKS) {
      const waiting =
        room.playlist.items.some((i) => i.year === null && !i.yearTried) ||
        (room.audioMode === "preview" && room.playlist.items.some((i) => !i.previewDone));
      fail(
        waiting
          ? "Still looking up the songs, wait a moment."
          : `Only ${usable} playable songs, need at least ${MIN_PLAYLIST_TRACKS}. Fix the years in the list or switch to Full tracks.`,
      );
    }
  }
  room.status = "playing";
  room.roundNumber = -1;
  await startRound(room);
  room.startsAt = Date.now() + GET_READY_MS;
  room.musicEndsAt = room.startsAt + MUSIC_MS;
  room.guessEndsAt = room.musicEndsAt + GUESS_COUNTDOWN_MS;
}

export async function setPlaylist(playerId: string, url: string): Promise<void> {
  const room = roomOf(playerId);
  if (room.hostId !== playerId) fail("Only the host can set the playlist.");
  if (room.status !== "lobby") fail("The party already started.");
  const id = parsePlaylistId(url);
  if (!id) fail("That does not look like a YouTube playlist link (it needs ?list=...).");

  let videos: Awaited<ReturnType<typeof fetchPlaylist>>;
  let details: Awaited<ReturnType<typeof fetchVideoDetails>>;
  try {
    videos = await fetchPlaylist(id);
    details = await fetchVideoDetails(videos.map((v) => v.videoId));
  } catch (err) {
    fail(err instanceof Error ? err.message : "Could not load the playlist.");
  }
  if (videos.length === 0) fail("The playlist is empty.");

  const pl: PlaylistS = {
    url: url.trim(),
    previewsStarted: false,
    items: videos.map((v) => {
      const m = describeTrack(v, details.get(v.videoId));
      return {
        videoId: v.videoId,
        title: m.title,
        artist: m.artist,
        album: m.album,
        coverUrl: m.coverUrl,
        year: m.year,
        yearSource: m.year !== null ? "youtube" : null,
        yearTried: m.year !== null,
        previewUrl: null,
        previewDone: false,
      };
    }),
  };
  room.playlist = pl;
  void resolveYears(room, pl);
  if (room.audioMode === "preview") void resolvePreviews(room, pl);
}

/** Host fixes (or fills in) the release year of one playlist song. */
export async function setTrackYear(playerId: string, index: number, year: number): Promise<void> {
  const room = roomOf(playerId);
  if (room.hostId !== playerId) fail("Only the host can change the list.");
  if (room.status !== "lobby") fail("The party already started.");
  const item = room.playlist?.items[index];
  if (!item) fail("Song not found.");
  if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1) {
    fail("Enter a valid year.");
  }
  item.year = year;
  item.yearSource = "manual";
  item.yearTried = true;
}

function compact(s: string): string {
  return norm(s).replace(/ /g, "");
}

function longestCommonSubstring(a: string, b: string): number {
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

/**
 * Name suggestions from the songs that can appear in this party. A name is offered when at
 * least 30% of it was typed correctly (symbols/accents ignored). The whole pool is searched,
 * including already played songs, so the current song is never singled out.
 */
export async function suggest(
  playerId: string,
  field: "title" | "artist",
  q: string,
): Promise<string[]> {
  const room = roomOf(playerId);
  playerOf(room, playerId);
  if (room.status !== "playing") return [];
  const query = compact(q);
  if (query.length < 2) return [];
  const pool = dedupeTracks(
    room.playlist ? playlistTracks(room.playlist, room.audioMode) : await getCatalog(),
  );
  const best = new Map<string, number>();
  for (const t of pool) {
    const name = field === "title" ? t.title : t.artist;
    const c = compact(name);
    if (!c) continue;
    const score = longestCommonSubstring(query, c);
    if (score >= Math.max(2, Math.ceil(c.length * 0.3)) && score >= query.length * 0.6) {
      if (score > (best.get(name) ?? 0)) best.set(name, score);
    }
  }
  return [...best.entries()]
    .sort((x, y) => y[1] - x[1] || x[0].length - y[0].length)
    .slice(0, 6)
    .map(([name]) => name);
}

export async function setAudioMode(playerId: string, mode: AudioMode): Promise<void> {
  const room = roomOf(playerId);
  if (room.hostId !== playerId) fail("Only the host can change this.");
  if (room.status !== "lobby") fail("The party already started.");
  room.audioMode = mode;
  if (mode === "preview" && room.playlist) void resolvePreviews(room, room.playlist);
}

export async function clearPlaylist(playerId: string): Promise<void> {
  const room = roomOf(playerId);
  if (room.hostId !== playerId) fail("Only the host can change the playlist.");
  if (room.status !== "lobby") fail("The party already started.");
  room.playlist = null;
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
  if (room.startsAt && Date.now() < room.startsAt) fail("The first song is about to start.");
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
  openSteal(room, PASS_STEAL_MS);
  return { correct: false };
}

export async function passTurn(playerId: string): Promise<void> {
  const room = roomOf(playerId);
  await advance(room);
  if (room.status !== "playing" || room.phase !== "playing") fail("You cannot pass right now.");
  if (room.startsAt && Date.now() < room.startsAt) fail("The first song is about to start.");
  if (room.guesserId !== playerId) fail("Only the guesser can pass.");
  openSteal(room, PASS_STEAL_MS);
}

export async function steal(playerId: string): Promise<{ locked: boolean }> {
  const room = roomOf(playerId);
  await advance(room);
  if (room.status !== "playing" || room.phase !== "passed") fail("Nothing to steal right now.");
  if (room.guesserId === playerId) fail("You already had your turn.");
  // First press wins — atomic because Node runs single-threaded per tick.
  room.phase = "steal";
  room.passedEndsAt = null;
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
      openSteal(room, PASS_STEAL_MS);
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
  const ready = !(room.startsAt && Date.now() < room.startsAt);
  const playlist = playlistView(room);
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
          startsAt: room.startsAt,
          guessEndsAt: room.phase === "playing" ? room.guessEndsAt : null,
          musicEndsAt: room.musicEndsAt,
          passedEndsAt: room.phase === "passed" ? room.passedEndsAt : null,
          serverNow: Date.now(),
          previewUrl: ready ? room.track?.previewUrl || null : null,
          videoId: ready && room.audioMode === "youtube" ? (room.track?.videoId ?? null) : null,
          revealed: room.phase === "revealed" && room.track ? room.track : null,
          scoredBy: room.scoredBy,
          youGuessing,
          youCanSteal: room.phase === "passed" && guesserId !== playerId,
        }
      : null,
    playlist,
    audioMode: room.audioMode,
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
