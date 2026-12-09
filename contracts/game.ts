// Shared contracts for the Hitster party game (frontend <-> backend)

export const WIN_SCORE = 5;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const STEAL_WINDOW_MS = 20_000;
export const REVEAL_MS = 9_000;
export const NO_SCORE_REVEAL_MS = 6_000;
export const CODE_LENGTH = 4;

export type Tolerance = "close" | "before" | "after";

export const TOLERANCES: Tolerance[] = ["close", "before", "after"];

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

export interface RoomView {
  code: string;
  status: RoomStatus;
  players: PlayerView[];
  round: RoundView | null;
  winner: { id: string; name: string; score: number } | null;
  winReason: WinReason | null;
  /** Set when the room exists but the asking player is not a member. */
  notMember?: boolean;
  notFound?: boolean;
}
