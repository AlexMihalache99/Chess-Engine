import { writeFileSync } from 'node:fs';
import { Board } from '../src/core/board.js';
import { makeMove } from '../src/movegen/make.js';
import { moveToUci } from '../src/movegen/move.js';
import { bookKey } from '../src/book/book.js';
import { readGames } from '../src/book/pgn.js';
import type { PgnGame } from '../src/book/pgn.js';
import { parseSan } from '../src/book/san.js';

interface ReferenceMove {
  referenceCount: number;
  practicalCount: number;
}

interface ReferencePosition {
  visits: number;
  moves: Map<string, ReferenceMove>;
}

interface ReplayStats {
  games: number;
  skipped: number;
  unparsed: number;
}

async function main(): Promise<void> {
  const [
    referenceFile,
    practicalFile,
    outputFile,
    maxPlyArg = '24',
  ] = process.argv.slice(2);

  const maxPly = Number(maxPlyArg);

  if (
    !referenceFile ||
    !practicalFile ||
    !outputFile ||
    !Number.isInteger(maxPly) ||
    maxPly < 1
  ) {
    throw new Error(
      'Usage: npx tsx scripts/audit-book-coverage.ts ' +
      '<reference.pgn> <practical.pgn> <output.tsv> [maxPly]',
    );
  }

  const positions = new Map<string, ReferencePosition>();
  const board = new Board();

  const referenceStats: ReplayStats = {
    games: 0,
    skipped: 0,
    unparsed: 0,
  };

  const practicalStats: ReplayStats = {
    games: 0,
    skipped: 0,
    unparsed: 0,
  };

  function replay(
    game: PgnGame,
    stats: ReplayStats,
    reference: boolean,
  ): void {
    stats.games++;

    if (game.fen !== null) {
      stats.skipped++;
      return;
    }

    board.setFen();

    const limit = Math.min(maxPly, game.moves.length);

    for (let ply = 0; ply < limit; ply++) {
      const move = parseSan(board, game.moves[ply]);

      if (move === 0) {
        stats.unparsed++;
        break;
      }

      const key = bookKey(board.hashLo, board.hashHi);
      const uci = moveToUci(move);

      if (reference) {
        let position = positions.get(key);

        if (position === undefined) {
          position = {
            visits: 0,
            moves: new Map(),
          };

          positions.set(key, position);
        }

        let entry = position.moves.get(uci);

        if (entry === undefined) {
          entry = {
            referenceCount: 0,
            practicalCount: 0,
          };

          position.moves.set(uci, entry);
        }

        entry.referenceCount++;
      } else {
        const position = positions.get(key);

        if (position !== undefined) {
          position.visits++;

          const entry = position.moves.get(uci);

          if (entry !== undefined) {
            entry.practicalCount++;
          }
        }
      }

      makeMove(board, move);
    }
  }

  console.log(`Reference: ${referenceFile}`);
  console.log(`Maximum depth: ${maxPly} plies`);

  for await (const game of readGames(referenceFile)) {
    replay(game, referenceStats, true);
  }

  console.log(`Reference positions: ${positions.size}`);

  if (positions.size === 0) {
    throw new Error('No reference positions were loaded.');
  }

  console.log(`Practical database: ${practicalFile}`);

  for await (const game of readGames(practicalFile)) {
    replay(game, practicalStats, false);

    if (practicalStats.games % 100_000 === 0) {
      console.log(
        `Processed ${practicalStats.games.toLocaleString()} games`,
      );
    }
  }

  let totalMoves = 0;
  let coveredMoves = 0;
  let missingMoves = 0;
  let rareMoves = 0;
  let coveredPositions = 0;

  const rows: string[] = [
    [
      'position_key',
      'move',
      'reference_count',
      'practical_count',
      'practical_position_visits',
      'status',
    ].join('\t'),
  ];

  for (const [key, position] of positions) {
    if (position.visits > 0) {
      coveredPositions++;
    }

    for (const [uci, entry] of position.moves) {
      totalMoves++;

      let status: string;

      if (entry.practicalCount === 0) {
        missingMoves++;
        status = 'MISSING';
      } else {
        coveredMoves++;

        if (entry.practicalCount < 100) {
          rareMoves++;
          status = 'RARE';
        } else {
          status = 'COVERED';
        }
      }

      rows.push([
        key,
        uci,
        entry.referenceCount,
        entry.practicalCount,
        position.visits,
        status,
      ].join('\t'));
    }
  }

  writeFileSync(outputFile, rows.join('\n') + '\n', 'utf8');

  const coverage = totalMoves === 0
    ? 0
    : 100 * coveredMoves / totalMoves;

  console.log('');
  console.log('=== COVERAGE REPORT ===');
  console.log(`Reference games:     ${referenceStats.games}`);
  console.log(`Reference skipped:   ${referenceStats.skipped}`);
  console.log(`Reference unparsed:  ${referenceStats.unparsed}`);
  console.log(`Practical games:     ${practicalStats.games}`);
  console.log(`Practical skipped:   ${practicalStats.skipped}`);
  console.log(`Practical unparsed:  ${practicalStats.unparsed}`);
  console.log(`Reference positions: ${positions.size}`);
  console.log(`Covered positions:   ${coveredPositions}`);
  console.log(`Reference moves:     ${totalMoves}`);
  console.log(`Covered moves:       ${coveredMoves}`);
  console.log(`Missing moves:       ${missingMoves}`);
  console.log(`Rare moves (<100):   ${rareMoves}`);
  console.log(`Move coverage:       ${coverage.toFixed(2)}%`);
  console.log(`Report:              ${outputFile}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
