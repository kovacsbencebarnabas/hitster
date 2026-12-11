// Shared contracts for the Hitster party game (frontend <-> backend)

export const WIN_SCORE = 5;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const STEAL_WINDOW_MS = 25_000;
export const REVEAL_MS = 9_000;
export const NO_SCORE_REVEAL_MS = 6_000;
export const CODE_LENGTH = 4;
/** Pause before the very first song so everybody can tap "enable sound". */
export const GET_READY_MS = 8_000;
/** Music phase of a round (YouTube plays the full track; the 30s iTunes fallback loops). */
export const MUSIC_MS = 50_000;
/** The track starts at this fraction of its length (skips intros). */
export const MUSIC_START_FRACTION = 0.1;
/** Time to answer after the music phase ended; when it hits zero the turn is passed. */
export const GUESS_COUNTDOWN_MS = 10_000;
/** Steal window that opens when the answer countdown ran out. */
export const AUTO_STEAL_MS = 5_000;
/** Steal window that opens after a pass or a wrong answer. */
export const PASS_STEAL_MS = 10_000;
export const MUSIC_FADE_MS = 2_500;
export const MUSIC_VOLUME = 0.2;
/** Volume used after the fade, during the countdown. */
export const QUIET_VOLUME = 0.1;
/** Minimum number of playable (matched) songs a custom playlist needs before the host can start. */
export const MIN_PLAYLIST_TRACKS = 10;

export type Tolerance = "close" | "before" | "after";

export const TOLERANCES: Tolerance[] = ["close", "before", "after"];

/** "close": the real year is at most this many years away (either direction). */
export const CLOSE_YEARS = 4;
/** "before" / "after": the real year is at most this many years before / after the guess. */
export const SIDE_YEARS = 10;

/**
 * Real release years that count as correct for a guess. "before 1990" = the song is from 1990
 * or earlier (up to SIDE_YEARS earlier), "after 1990" = 1990 or later (up to SIDE_YEARS later).
 */
export function yearRange(year: number, tolerance: Tolerance): [number, number] {
  if (tolerance === "before") return [year - SIDE_YEARS, year];
  if (tolerance === "after") return [year, year + SIDE_YEARS];
  return [year - CLOSE_YEARS, year + CLOSE_YEARS];
}

/** "preview": 30s iTunes clip (song stays hidden). "youtube": full track via a hidden YouTube player. */
export type AudioMode = "preview" | "youtube";

export type RoundPhase = "playing" | "passed" | "steal" | "revealed";
export type RoomStatus = "lobby" | "playing" | "finished";
export type WinReason = "score" | "lastStanding";

export interface TrackInfo {
  id: string;
  title: string;
  artist: string;
  year: number;
  coverUrl: string;
  previewUrl: string;
  /** YouTube video the track came from (custom playlists only). */
  videoId?: string;
}

export interface PlayerView {
  id: string;
  name: string;
  score: number;
  isHost: boolean;
  isYou: boolean;
  isGuesser: boolean;
  covers: string[];
}

export interface RoundView {
  number: number;
  phase: RoundPhase;
  guesserId: string;
  stealHolderId: string | null;
  stealEndsAt: number | null;
  revealEndsAt: number | null;
  /** Set only before the first song: previewUrl stays null until this time. */
  startsAt: number | null;
  /** End of the music phase (constant for the round). */
  musicEndsAt: number | null;
  /** End of the open steal window (phase "passed" only). */
  passedEndsAt: number | null;
  /** Server clock, lets the client correct its own clock offset. */
  serverNow: number;
  /** YouTube video to play (null = use previewUrl). Hidden until the music may start. */
  videoId: string | null;
  /** End of the answer countdown (only while the turn is open, null otherwise). */
  guessEndsAt: number | null;
  /** Playable by everyone while the round is live (no metadata leaked). */
  previewUrl: string | null;
  /** Full metadata, only present once the song has been revealed. */
  revealed: TrackInfo | null;
  /** Player who scored this round (null = nobody did). */
  scoredBy: string | null;
  /** You are the active guesser (normal or steal) and can use the inputs. */
  youGuessing: boolean;
  /** The steal window is open and you are allowed to press steal. */
  youCanSteal: boolean;
}

export type PlaylistStatus = "loading" | "ready" | "error";

export interface PlaylistItemView {
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  /** Release year (from YouTube, or typed in by the host). null = unknown, song is skipped. */
  year: number | null;
  /** Where the year came from (null = unknown). */
  yearSource: "youtube" | "musicbrainz" | "manual" | null;
  /** matched = playable in the current playback mode */
  state: "pending" | "matched" | "missing";
  /** Why the song is skipped (null when it is fine). */
  note: string | null;
}

export interface PlaylistView {
  url: string;
  status: PlaylistStatus;
  error: string | null;
  total: number;
  matched: number;
  items: PlaylistItemView[];
}

export interface RoomView {
  code: string;
  status: RoomStatus;
  players: PlayerView[];
  round: RoundView | null;
  /** Custom YouTube playlist chosen in the lobby (null = built-in catalog). */
  playlist: PlaylistView | null;
  audioMode: AudioMode;
  winner: { id: string; name: string; score: number } | null;
  winReason: WinReason | null;
  /** Set when the room exists but the asking player is not a member. */
  notMember?: boolean;
  notFound?: boolean;
}
