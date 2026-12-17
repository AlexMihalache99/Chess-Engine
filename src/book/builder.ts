/**
 * Builds the book text from parsed PGN games: counts how often each move was played in each
 * position during the first `maxPly` plies; the count becomes the move's weight.
 */

import { Board } from '../core/board.js';
import { BLACK, WHITE } from '../core/types.js';
import { makeMove } from '../movegen/make.js';
import { moveToUci } from '../movegen/move.js';
import { bookKey } from './book.js';
import type { PgnGame } from './pgn.js';
import { parseSan } from './san.js';

export interface BuildOptions {
  /** Only the first maxPly plies of each game are used. */
  maxPly: number;
  /** Moves seen fewer times than this are dropped. */
  minCount: number;
  /** In decisive games, count only the winner's moves (draws and unknown results count fully). */
  winnersOnly: boolean;
  /**
   * Keep only the N most frequent moves per position (applied after minCount; ties are broken
   * by move text so the result is deterministic). Omitted or 0 keeps every move.
   */
  maxMoves?: number;
}

export interface BuildStats {
  games: number;
  skippedGames: number;
  duplicateGames: number;
  unparsedGames: number;
  positions: number;
  entries: number;
  /** Entries removed by the maxMoves limit. */
  trimmedEntries: number;
}

export function buildBookText(
  games: readonly PgnGame[],
  options: BuildOptions,
): { text: string; stats: BuildStats } {
  const maxMoves = options.maxMoves ?? 0;
  if (!Number.isInteger(maxMoves) || maxMoves < 0) {
    throw new RangeError('maxMoves must be a non-negative integer');
  }

  const counts = new Map<string, Map<string, number>>();
  const board = new Board();
  let skippedGames = 0;
  let unparsedGames = 0;
  let duplicateGames = 0;
  const seenGames = new Set<string>();

  for (const game of games) {
    const fingerprint = `${game.fen ?? 'start'}|${game.result ?? '*'}|${game.moves.join(' ')}`;
    if (seenGames.has(fingerprint)) {
      duplicateGames++;
      continue;
    }
    seenGames.add(fingerprint);
    if (game.fen !== null) {
      skippedGames++; // games from custom start positions do not belong in a book
      continue;
    }
    board.setFen();
    const winner = game.result === '1-0' ? WHITE : game.result === '0-1' ? BLACK : -1;
    const limit = Math.min(game.moves.length, options.maxPly);
    for (let i = 0; i < limit; i++) {
      const move = parseSan(board, game.moves[i]);
      if (move === 0) {
        unparsedGames++;
        break;
      }
      if (!options.winnersOnly || winner < 0 || winner === board.sideToMove) {
        const key = bookKey(board.hashLo, board.hashHi);
        let moves = counts.get(key);
        if (moves === undefined) {
          moves = new Map<string, number>();
          counts.set(key, moves);
        }
        const uci = moveToUci(move);
        moves.set(uci, (moves.get(uci) ?? 0) + 1);
      }
      makeMove(board, move);
    }
  }

  const lines: string[] = [
    '# JokerAssassin opening book (format v1): <position key> <uci move> <weight>',
    `# maxPly=${options.maxPly} minCount=${options.minCount} ` +
      `maxMoves=${maxMoves > 0 ? maxMoves : 'all'} winnersOnly=${options.winnersOnly}`,
  ];
  let positions = 0;
  let entries = 0;
  let trimmedEntries = 0;
  for (const key of [...counts.keys()].sort()) {
    const kept = [...(counts.get(key) ?? new Map<string, number>()).entries()]
      .filter(([, count]) => count >= options.minCount)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    if (kept.length === 0) continue;
    const limited = maxMoves > 0 ? kept.slice(0, maxMoves) : kept;
    trimmedEntries += kept.length - limited.length;
    positions++;
    for (const [uci, count] of limited) {
      lines.push(`${key} ${uci} ${count}`);
      entries++;
    }
  }

  return {
    text: `${lines.join('\n')}\n`,
    stats: {
      games: games.length,
      skippedGames,
      duplicateGames,
      unparsedGames,
      positions,
      entries,
      trimmedEntries,
    },
  };
}
