/**
 * Typed, defensive parsers for the JSON that Lichess streams. Everything arrives as `unknown`;
 * unknown or malformed events become null instead of throwing, and missing fields get safe
 * defaults.
 */

export type Json = Record<string, unknown>;

export function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export interface AccountInfo {
  id: string;
  username: string;
  /** "BOT" for bot accounts. */
  title: string | null;
}

export interface Challenge {
  id: string;
  /** Lower-case user id of the challenger. */
  challengerId: string;
  challengerName: string;
  challengerIsBot: boolean;
  challengerRating: number | undefined;
  /** Variant key: "standard", "chess960", "fromPosition", ... */
  variant: string;
  rated: boolean;
  /** "ultraBullet", "bullet", "blitz", "rapid", "classical" or "correspondence". */
  speed: string;
  clockType: 'clock' | 'correspondence' | 'unlimited';
  baseSec: number;
  incrementSec: number;
}

export type IncomingEvent =
  | { type: 'challenge'; challenge: Challenge }
  | { type: 'challengeCanceled'; challengeId: string }
  | { type: 'challengeDeclined'; challengeId: string }
  | { type: 'gameStart'; gameId: string; opponentId: string | undefined }
  | { type: 'gameFinish'; gameId: string };

export function parseChallenge(raw: unknown): Challenge | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (id === undefined) return null;
  const challenger = isRecord(raw.challenger) ? raw.challenger : {};
  const variant = isRecord(raw.variant) ? raw.variant : {};
  const timeControl = isRecord(raw.timeControl) ? raw.timeControl : {};
  const clockType =
    timeControl.type === 'clock'
      ? 'clock'
      : timeControl.type === 'correspondence'
        ? 'correspondence'
        : 'unlimited';
  return {
    id,
    challengerId: (str(challenger.id) ?? '').toLowerCase(),
    challengerName: str(challenger.name) ?? '?',
    challengerIsBot: challenger.title === 'BOT',
    challengerRating: num(challenger.rating),
    variant: str(variant.key) ?? 'unknown',
    rated: raw.rated === true,
    speed: str(raw.speed) ?? 'unknown',
    clockType,
    baseSec: num(timeControl.limit) ?? 0,
    incrementSec: num(timeControl.increment) ?? 0,
  };
}

export function parseIncomingEvent(raw: unknown): IncomingEvent | null {
  if (!isRecord(raw)) return null;
  switch (raw.type) {
    case 'challenge':
    case 'challengeCanceled':
    case 'challengeDeclined': {
      const challenge = parseChallenge(raw.challenge);
      if (challenge === null) return null;
      if (raw.type === 'challenge') return { type: 'challenge', challenge };
      if (raw.type === 'challengeCanceled') {
        return { type: 'challengeCanceled', challengeId: challenge.id };
      }
      return { type: 'challengeDeclined', challengeId: challenge.id };
    }
    case 'gameStart':
    case 'gameFinish': {
      const game = isRecord(raw.game) ? raw.game : null;
      if (game === null) return null;
      const gameId = str(game.gameId) ?? str(game.id);
      if (gameId === undefined) return null;
      if (raw.type === 'gameFinish') return { type: 'gameFinish', gameId };
      const opponent = isRecord(game.opponent) ? game.opponent : {};
      return { type: 'gameStart', gameId, opponentId: str(opponent.id)?.toLowerCase() };
    }
    default:
      return null;
  }
}

export interface GameState {
  /** UCI moves played so far. */
  moves: string[];
  /** Remaining clock times and increments in milliseconds. */
  wtime: number;
  btime: number;
  winc: number;
  binc: number;
  /** "created" and "started" mean the game is on; anything else means it is over. */
  status: string;
  winner: string | undefined;
  /** True while that side has a draw offer pending. */
  wdraw: boolean;
  bdraw: boolean;
}

export interface PlayerInfo {
  /** Lower-case user id ("" for anonymous / AI players). */
  id: string;
  name: string;
}

export type GameStreamEvent =
  | {
      type: 'gameFull';
      id: string;
      variant: string;
      rated: boolean;
      /** "startpos" or a FEN. */
      initialFen: string;
      white: PlayerInfo;
      black: PlayerInfo;
      state: GameState;
    }
  | { type: 'gameState'; state: GameState }
  | { type: 'chatLine'; room: string; username: string; text: string }
  | { type: 'opponentGone'; gone: boolean; claimWinInSeconds: number | undefined };

function parseState(raw: unknown): GameState | null {
  if (!isRecord(raw)) return null;
  const moves = str(raw.moves) ?? '';
  return {
    moves: moves === '' ? [] : moves.split(' '),
    wtime: num(raw.wtime) ?? 0,
    btime: num(raw.btime) ?? 0,
    winc: num(raw.winc) ?? 0,
    binc: num(raw.binc) ?? 0,
    status: str(raw.status) ?? 'started',
    winner: str(raw.winner),
    wdraw: raw.wdraw === true,
    bdraw: raw.bdraw === true,
  };
}

function parsePlayer(raw: unknown): PlayerInfo {
  const player = isRecord(raw) ? raw : {};
  return {
    id: (str(player.id) ?? '').toLowerCase(),
    name: str(player.name) ?? str(player.id) ?? '?',
  };
}

export function parseGameEvent(raw: unknown): GameStreamEvent | null {
  if (!isRecord(raw)) return null;
  switch (raw.type) {
    case 'gameFull': {
      const state = parseState(raw.state);
      if (state === null) return null;
      return {
        type: 'gameFull',
        id: str(raw.id) ?? '',
        variant: (isRecord(raw.variant) ? str(raw.variant.key) : undefined) ?? 'standard',
        rated: raw.rated === true,
        initialFen: str(raw.initialFen) ?? 'startpos',
        white: parsePlayer(raw.white),
        black: parsePlayer(raw.black),
        state,
      };
    }
    case 'gameState': {
      const state = parseState(raw);
      return state === null ? null : { type: 'gameState', state };
    }
    case 'chatLine':
      return {
        type: 'chatLine',
        room: str(raw.room) ?? 'player',
        username: str(raw.username) ?? '',
        text: str(raw.text) ?? '',
      };
    case 'opponentGone':
      return {
        type: 'opponentGone',
        gone: raw.gone === true,
        claimWinInSeconds: num(raw.claimWinInSeconds),
      };
    default:
      return null;
  }
}
