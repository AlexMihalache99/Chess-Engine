/**
 * Pure UCI parsing and formatting (no I/O), so it can be unit-tested in-process.
 */

import { START_FEN } from '../core/fen.js';
import { moveToUci } from '../movegen/move.js';
import type { SearchInfo } from '../search/search.js';

export interface GoParams {
  wtime?: number;
  btime?: number;
  winc?: number;
  binc?: number;
  movestogo?: number;
  movetime?: number;
  depth?: number;
  nodes?: number;
  mate?: number;
  /** Non-standard `go perft N` (as in Stockfish). */
  perft?: number;
  infinite: boolean;
  ponder: boolean;
}

const NUMERIC_KEYS = new Set([
  'wtime',
  'btime',
  'winc',
  'binc',
  'movestogo',
  'movetime',
  'depth',
  'nodes',
  'mate',
  'perft',
]);
const ALL_KEYS = new Set([...NUMERIC_KEYS, 'infinite', 'ponder', 'searchmoves']);

/** Parses the tokens AFTER the word `go`. Unknown tokens are ignored; negative numbers become 0. */
export function parseGo(tokens: readonly string[]): GoParams {
  const values = new Map<string, number>();
  let infinite = false;
  let ponder = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (NUMERIC_KEYS.has(token)) {
      const next = tokens[i + 1];
      if (next !== undefined && /^-?\d+$/.test(next)) {
        values.set(token, Math.max(0, Number(next)));
        i++;
      }
    } else if (token === 'infinite') {
      infinite = true;
    } else if (token === 'ponder') {
      ponder = true;
    } else if (token === 'searchmoves') {
      // Not supported: skip the move list.
      while (i + 1 < tokens.length && !ALL_KEYS.has(tokens[i + 1])) i++;
    }
  }
  return {
    wtime: values.get('wtime'),
    btime: values.get('btime'),
    winc: values.get('winc'),
    binc: values.get('binc'),
    movestogo: values.get('movestogo'),
    movetime: values.get('movetime'),
    depth: values.get('depth'),
    nodes: values.get('nodes'),
    mate: values.get('mate'),
    perft: values.get('perft'),
    infinite,
    ponder,
  };
}

/** `go infinite`, or a `go` with no limit at all: the search runs until `stop`. */
export function isInfiniteSearch(params: GoParams): boolean {
  return (
    params.infinite ||
    (params.wtime === undefined &&
      params.btime === undefined &&
      params.movetime === undefined &&
      params.depth === undefined &&
      params.nodes === undefined &&
      params.mate === undefined)
  );
}

export interface PositionCommand {
  fen: string;
  moves: string[];
}

/** Parses the tokens AFTER the word `position`. Returns null if the syntax is wrong. */
export function parsePosition(tokens: readonly string[]): PositionCommand | null {
  let fen: string;
  let rest: readonly string[];
  if (tokens[0] === 'startpos') {
    fen = START_FEN;
    rest = tokens.slice(1);
  } else if (tokens[0] === 'fen') {
    const movesIndex = tokens.indexOf('moves');
    const end = movesIndex < 0 ? tokens.length : movesIndex;
    const fenTokens = tokens.slice(1, end);
    if (fenTokens.length < 4) return null;
    fen = fenTokens.join(' ');
    rest = tokens.slice(end);
  } else {
    return null;
  }
  if (rest.length === 0) return { fen, moves: [] };
  if (rest[0] !== 'moves') return null;
  return { fen, moves: rest.slice(1) };
}

/** Parses the tokens AFTER `setoption`: `name <words> [value <words>]`. */
export function parseSetOption(tokens: readonly string[]): { name: string; value: string } | null {
  if (tokens[0] !== 'name') return null;
  const valueIndex = tokens.indexOf('value');
  const nameTokens = tokens.slice(1, valueIndex < 0 ? tokens.length : valueIndex);
  if (nameTokens.length === 0) return null;
  const value = valueIndex < 0 ? '' : tokens.slice(valueIndex + 1).join(' ');
  return { name: nameTokens.join(' '), value };
}

export function formatInfo(info: SearchInfo): string {
  return (
    `info depth ${info.depth} seldepth ${info.seldepth} score ${info.scoreType} ${info.score} ` +
    `nodes ${info.nodes} nps ${info.nps} time ${info.timeMs} hashfull ${info.hashfull} ` +
    `pv ${info.pv.map(moveToUci).join(' ')}`
  );
}

export function formatBestMove(move: number): string {
  return move === 0 ? 'bestmove (none)' : `bestmove ${moveToUci(move)}`;
}
