
import { Board } from '../core/board.js';
import { BLACK, WHITE } from '../core/types.js';
import { makeMove } from '../movegen/make.js';
import { moveToUci } from '../movegen/move.js';
import { bookKey } from './book.js';
import type { PgnGame } from './pgn.js';
import { parseSan } from './san.js';

export type BookSource = 'practical' | 'reference';

export interface BuildOptions {
  maxPly: number;
  minCount: number;
  winnersOnly: boolean;
  maxMoves?: number;
  practicalWeight?: number;
  referenceWeight?: number;
}

export interface BuildStats {
  games: number;
  practicalGames: number;
  referenceGames: number;
  skippedGames: number;
  duplicateGames: number;
  unparsedGames: number;
  positions: number;
  entries: number;
  trimmedEntries: number;
}

export interface BookBuilder {
  addGame(game: PgnGame, source?: BookSource): void;
  addDuplicate(source?: BookSource): void;
  finish(): { text: string; stats: BuildStats };
}

interface PositionCounts {
  practical: Map<string, number>;
  reference: Map<string, number>;
}

const WEIGHT_SCALE = 1_000_000;

function validateOptions(options: BuildOptions): {
  maxMoves: number;
  practicalWeight: number;
  referenceWeight: number;
} {
  const maxMoves = options.maxMoves ?? 0;
  const practicalWeight = options.practicalWeight ?? 80;
  const referenceWeight = options.referenceWeight ?? 20;

  if (!Number.isInteger(maxMoves) || maxMoves < 0) {
    throw new RangeError('maxMoves must be a non-negative integer');
  }

  if (
    !Number.isFinite(practicalWeight) ||
    !Number.isFinite(referenceWeight) ||
    practicalWeight < 0 ||
    referenceWeight < 0 ||
    practicalWeight + referenceWeight <= 0
  ) {
    throw new RangeError('Source weights must be non-negative and their sum must be positive');
  }

  return { maxMoves, practicalWeight, referenceWeight };
}

export function createBookBuilder(options: BuildOptions): BookBuilder {
  const { maxMoves, practicalWeight, referenceWeight } = validateOptions(options);

  const counts = new Map<string, PositionCounts>();
  const board = new Board();

  let games = 0;
  let practicalGames = 0;
  let referenceGames = 0;
  let skippedGames = 0;
  let duplicateGames = 0;
  let unparsedGames = 0;

  const addCount = (key: string, uci: string, source: BookSource): void => {
    let position = counts.get(key);

    if (position === undefined) {
      position = {
        practical: new Map<string, number>(),
        reference: new Map<string, number>(),
      };
      counts.set(key, position);
    }

    const sourceCounts = position[source];
    const previous = sourceCounts.get(uci) ?? 0;

    if (previous >= Number.MAX_SAFE_INTEGER) {
      throw new RangeError(`Opening-book count exceeded the safe integer range: ${key} ${uci}`);
    }

    sourceCounts.set(uci, previous + 1);
  };

  const addGame = (game: PgnGame, source: BookSource = 'practical'): void => {
    games++;

    if (source === 'practical') practicalGames++;
    else referenceGames++;

    if (game.fen !== null) {
      skippedGames++;
      return;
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
        addCount(bookKey(board.hashLo, board.hashHi), moveToUci(move), source);
      }

      makeMove(board, move);
    }
  };

  const addDuplicate = (source: BookSource = 'practical'): void => {
    games++;
    duplicateGames++;

    if (source === 'practical') practicalGames++;
    else referenceGames++;
  };

  const finish = (): { text: string; stats: BuildStats } => {
    const hybrid = referenceGames > 0;

    const lines: string[] = [
      '# JokerAssassin opening book (format v1): <position key> <uci move> <weight>',
      `# maxPly=${options.maxPly} minCount=${options.minCount} ` +
        `maxMoves=${maxMoves > 0 ? maxMoves : 'all'} winnersOnly=${options.winnersOnly}`,
    ];

    if (hybrid) {
      lines.push(
        `# practicalWeight=${practicalWeight} referenceWeight=${referenceWeight} weightScale=${WEIGHT_SCALE}`,
      );
    }

    let positions = 0;
    let entries = 0;
    let trimmedEntries = 0;

    for (const key of [...counts.keys()].sort()) {
      const position = counts.get(key)!;

      // Preserve the original raw-count builder for single-source builds.
      if (!hybrid) {
        const kept = [...position.practical.entries()]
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

        continue;
      }

      const moves = new Set([
        ...position.practical.keys(),
        ...position.reference.keys(),
      ]);

      const eligible = [...moves].filter((uci) => {
        const practicalCount = position.practical.get(uci) ?? 0;
        const referenceCount = position.reference.get(uci) ?? 0;
        return Math.max(practicalCount, referenceCount) >= options.minCount;
      });

      if (eligible.length === 0) continue;

      const practicalTotal = [...position.practical.values()].reduce((a, b) => a + b, 0);
      const referenceTotal = [...position.reference.values()].reduce((a, b) => a + b, 0);

      let practicalShare = 0;
      let referenceShare = 0;

      if (practicalTotal > 0 && referenceTotal > 0) {
        practicalShare = practicalWeight / (practicalWeight + referenceWeight);
        referenceShare = referenceWeight / (practicalWeight + referenceWeight);
      } else if (practicalTotal > 0) {
        practicalShare = 1;
      } else {
        referenceShare = 1;
      }

      const weightedMoves = eligible.map((uci) => {
        const practicalProbability = practicalTotal > 0
          ? (position.practical.get(uci) ?? 0) / practicalTotal
          : 0;

        const referenceProbability = referenceTotal > 0
          ? (position.reference.get(uci) ?? 0) / referenceTotal
          : 0;

        const probability =
          practicalShare * practicalProbability +
          referenceShare * referenceProbability;

        return [uci, Math.max(1, Math.round(probability * WEIGHT_SCALE))] as const;
      });

      weightedMoves.sort(
        (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
      );

      const limited = maxMoves > 0
        ? weightedMoves.slice(0, maxMoves)
        : weightedMoves;

      trimmedEntries += weightedMoves.length - limited.length;
      positions++;

      for (const [uci, weight] of limited) {
        lines.push(`${key} ${uci} ${weight}`);
        entries++;
      }
    }

    return {
      text: `${lines.join('\n')}\n`,
      stats: {
        games,
        practicalGames,
        referenceGames,
        skippedGames,
        duplicateGames,
        unparsedGames,
        positions,
        entries,
        trimmedEntries,
      },
    };
  };

  return { addGame, addDuplicate, finish };
}

export function buildBookText(
  games: readonly PgnGame[],
  options: BuildOptions,
): { text: string; stats: BuildStats } {
  const builder = createBookBuilder(options);
  const seenGames = new Set<string>();

  for (const game of games) {
    const fingerprint = `${game.fen ?? 'start'}|${game.result ?? '*'}|${game.moves.join(' ')}`;

    if (seenGames.has(fingerprint)) {
      builder.addDuplicate();
      continue;
    }

    seenGames.add(fingerprint);
    builder.addGame(game);
  }

  return builder.finish();
}