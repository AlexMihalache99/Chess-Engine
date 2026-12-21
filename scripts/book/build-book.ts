/**
 * Memory-bounded hybrid opening-book builder.
 *
 * Counts are accumulated in bounded batches, sorted to temporary run files,
 * and externally merged. The practical and reference sources are then blended
 * one position at a time. The existing book format is unchanged.
 */

import {
  createReadStream,
  createWriteStream,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { once } from 'node:events';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { finished } from 'node:stream/promises';
import { Board } from '../../src/core/board.js';
import { BLACK, WHITE } from '../../src/core/types.js';
import { makeMove } from '../../src/movegen/make.js';
import { moveToUci } from '../../src/movegen/move.js';
import { bookKey } from '../../src/book/book.js';
import type { BookSource } from '../../src/book/builder.js';
import { readGames } from '../../src/book/pgn.js';
import { parseSan } from '../../src/book/san.js';

const BATCH_LIMIT = 100_000;
const MERGE_FAN_IN = 24;
const WEIGHT_SCALE = 1_000_000;

type CombinedRecord = {
  position: string;
  uci: string;
  practical: number;
  reference: number;
};

interface Stats {
  games: number;
  practicalGames: number;
  referenceGames: number;
  skippedGames: number;
  unparsedGames: number;
}

function parseArgs(args: string[]) {
  let maxPly = 16;
  let minCount = 2;
  let maxMoves = 0;
  let winnersOnly = false;
  let practicalWeight = 80;
  let referenceWeight = 20;
  let referenceFile: string | undefined;
  let practicalFile: string | undefined;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const numericOptions = [
      '--max-ply',
      '--min-count',
      '--max-moves',
      '--practical-weight',
      '--reference-weight',
    ];

    if (numericOptions.includes(arg)) {
      const value = args[++i];
      if (value === undefined || value.startsWith('--'))
        throw new Error(`Missing value for ${arg}`);
      const number = Number(value);
      if (arg === '--max-ply') maxPly = number;
      else if (arg === '--min-count') minCount = number;
      else if (arg === '--max-moves') maxMoves = number;
      else if (arg === '--practical-weight') practicalWeight = number;
      else referenceWeight = number;
    } else if (arg === '--reference' || arg === '--practical') {
      const value = args[++i];
      if (value === undefined || value.startsWith('--'))
        throw new Error(`Missing file path for ${arg}`);
      if (arg === '--reference') referenceFile = value;
      else practicalFile = value;
    } else if (arg === '--winners-only') {
      winnersOnly = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (
    !Number.isInteger(maxPly) ||
    maxPly < 1 ||
    !Number.isInteger(minCount) ||
    minCount < 1 ||
    !Number.isInteger(maxMoves) ||
    maxMoves < 0 ||
    !Number.isFinite(practicalWeight) ||
    practicalWeight < 0 ||
    !Number.isFinite(referenceWeight) ||
    referenceWeight < 0 ||
    practicalWeight + referenceWeight <= 0
  )
    throw new Error('Invalid numeric build option.');

  if (positional.length === 0) throw new Error('Missing output file.');
  const [output, ...legacyInputs] = positional;
  let inputs: Array<{ path: string; source: BookSource }>;

  if (referenceFile !== undefined || practicalFile !== undefined) {
    if (legacyInputs.length > 0 || referenceFile === undefined || practicalFile === undefined) {
      throw new Error('Specify both --reference and --practical, without positional input PGNs.');
    }
    inputs = [
      { path: referenceFile, source: 'reference' },
      { path: practicalFile, source: 'practical' },
    ];
  } else {
    if (legacyInputs.length === 0) throw new Error('Provide at least one input PGN.');
    inputs = legacyInputs.map((path) => ({ path, source: 'practical' as const }));
  }

  return {
    output,
    inputs,
    maxPly,
    minCount,
    maxMoves,
    winnersOnly,
    practicalWeight,
    referenceWeight,
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function recordKey(position: string, uci: string): string {
  return `${position} ${uci}`;
}

function parseRunLine(line: string): { key: string; count: number } {
  const split = line.lastIndexOf(' ');
  if (split <= 0) throw new Error(`Invalid temporary count record: ${line}`);
  const count = Number(line.slice(split + 1));
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Error(`Invalid temporary count: ${line}`);
  return { key: line.slice(0, split), count };
}

function openLineIterator(path: string) {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  return {
    iterator: lines[Symbol.asyncIterator](),
    close: () => {
      lines.close();
      input.destroy();
    },
  };
}

async function writeLine(
  stream: ReturnType<typeof createWriteStream>,
  line: string,
): Promise<void> {
  if (!stream.write(line)) await once(stream, 'drain');
}

async function finishWrite(stream: ReturnType<typeof createWriteStream>): Promise<void> {
  stream.end();
  await finished(stream);
}

/** Merge sorted run files, summing identical position/move records. */
async function mergeRunGroup(inputs: string[], outputPath: string): Promise<void> {
  const readers = inputs.map(openLineIterator);
  const current: Array<string | null> = [];
  const output = createWriteStream(outputPath, { encoding: 'utf8' });

  try {
    for (const reader of readers) {
      const next = await reader.iterator.next();
      current.push(next.done ? null : next.value);
    }

    while (true) {
      let smallest: string | null = null;
      for (const line of current) {
        if (
          line !== null &&
          (smallest === null ||
            compareText(
              line.slice(0, line.lastIndexOf(' ')),
              smallest.slice(0, smallest.lastIndexOf(' ')),
            ) < 0)
        ) {
          smallest = line;
        }
      }
      if (smallest === null) break;

      const targetKey = parseRunLine(smallest).key;
      let total = 0;
      for (let i = 0; i < current.length; i++) {
        while (current[i] !== null && parseRunLine(current[i]!).key === targetKey) {
          total += parseRunLine(current[i]!).count;
          if (!Number.isSafeInteger(total)) throw new RangeError(`Count overflow for ${targetKey}`);
          const next = await readers[i].iterator.next();
          current[i] = next.done ? null : next.value;
        }
      }
      await writeLine(output, `${targetKey} ${total}\n`);
    }

    await finishWrite(output);
  } catch (error) {
    output.destroy();
    throw error;
  } finally {
    for (const reader of readers) reader.close();
  }
}

async function consolidateRuns(runs: string[], workDir: string, label: string): Promise<string> {
  if (runs.length === 0) {
    const empty = join(workDir, `${label}-counts.txt`);
    writeFileSync(empty, '');
    return empty;
  }

  let current = runs;
  let pass = 0;
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += MERGE_FAN_IN) {
      const group = current.slice(i, i + MERGE_FAN_IN);
      const merged = join(workDir, `${label}-merge-${pass}-${next.length}.txt`);
      await mergeRunGroup(group, merged);
      next.push(merged);
      for (const old of group) rmSync(old, { force: true });
    }
    current = next;
    pass++;
  }

  const finalPath = join(workDir, `${label}-counts.txt`);
  if (current[0] !== finalPath) renameSync(current[0], finalPath);
  return finalPath;
}

async function buildSourceRuns(
  filePath: string,
  source: BookSource,
  workDir: string,
  options: { maxPly: number; winnersOnly: boolean },
  stats: Stats,
): Promise<string> {
  console.log(`Reading ${source}: ${filePath}`);
  const counts = new Map<string, number>();
  const runs: string[] = [];
  const board = new Board();
  let runNumber = 0;

  const flush = (): void => {
    if (counts.size === 0) return;
    const records = [...counts.entries()].sort((a, b) => compareText(a[0], b[0]));
    const path = join(workDir, `${source}-run-${runNumber++}.txt`);
    const contents = records.map(([key, count]) => `${key} ${count}\n`).join('');
    writeFileSync(path, contents, 'utf8');
    runs.push(path);
    counts.clear();
  };

  for await (const game of readGames(filePath)) {
    stats.games++;
    if (source === 'practical') stats.practicalGames++;
    else stats.referenceGames++;

    if (game.fen !== null) {
      stats.skippedGames++;
      continue;
    }

    board.setFen();
    const winner = game.result === '1-0' ? WHITE : game.result === '0-1' ? BLACK : -1;
    const limit = Math.min(game.moves.length, options.maxPly);

    for (let i = 0; i < limit; i++) {
      const move = parseSan(board, game.moves[i]);
      if (move === 0) {
        stats.unparsedGames++;
        break;
      }

      if (!options.winnersOnly || winner < 0 || winner === board.sideToMove) {
        const key = recordKey(bookKey(board.hashLo, board.hashHi), moveToUci(move));
        const previous = counts.get(key) ?? 0;
        if (previous >= Number.MAX_SAFE_INTEGER) throw new RangeError(`Count overflow for ${key}`);
        counts.set(key, previous + 1);
        if (counts.size >= BATCH_LIMIT) flush();
      }
      makeMove(board, move);
    }
  }

  flush();
  console.log(`  ${source} sorted runs: ${runs.length}`);
  return consolidateRuns(runs, workDir, source);
}

async function* mergeSources(
  practicalPath: string,
  referencePath: string,
): AsyncGenerator<CombinedRecord> {
  const practicalReader = openLineIterator(practicalPath);
  const referenceReader = openLineIterator(referencePath);
  let p = await practicalReader.iterator.next();
  let r = await referenceReader.iterator.next();

  const decode = (line: string) => {
    const { key, count } = parseRunLine(line);
    const separator = key.indexOf(' ');
    return { position: key.slice(0, separator), uci: key.slice(separator + 1), count, key };
  };

  try {
    while (!p.done || !r.done) {
      const practical = p.done ? null : decode(p.value);
      const reference = r.done ? null : decode(r.value);

      if (
        practical !== null &&
        (reference === null || compareText(practical.key, reference.key) < 0)
      ) {
        yield {
          position: practical.position,
          uci: practical.uci,
          practical: practical.count,
          reference: 0,
        };
        p = await practicalReader.iterator.next();
      } else if (
        reference !== null &&
        (practical === null || compareText(reference.key, practical.key) < 0)
      ) {
        yield {
          position: reference.position,
          uci: reference.uci,
          practical: 0,
          reference: reference.count,
        };
        r = await referenceReader.iterator.next();
      } else {
        yield {
          position: practical!.position,
          uci: practical!.uci,
          practical: practical!.count,
          reference: reference!.count,
        };
        p = await practicalReader.iterator.next();
        r = await referenceReader.iterator.next();
      }
    }
  } finally {
    practicalReader.close();
    referenceReader.close();
  }
}

async function writeHybridBook(
  practicalPath: string,
  referencePath: string,
  temporaryOutput: string,
  options: {
    maxPly: number;
    minCount: number;
    maxMoves: number;
    winnersOnly: boolean;
    practicalWeight: number;
    referenceWeight: number;
  },
): Promise<{ positions: number; entries: number; trimmedEntries: number }> {
  const output = createWriteStream(temporaryOutput, { encoding: 'utf8' });
  let positions = 0;
  let entries = 0;
  let trimmedEntries = 0;

  const header = [
    '# JokerAssassin opening book (format v1): <position key> <uci move> <weight>',
    `# maxPly=${options.maxPly} minCount=${options.minCount} maxMoves=${options.maxMoves > 0 ? options.maxMoves : 'all'} winnersOnly=${options.winnersOnly}`,
    `# practicalWeight=${options.practicalWeight} referenceWeight=${options.referenceWeight} weightScale=${WEIGHT_SCALE}`,
  ];

  try {
    for (const line of header) await writeLine(output, `${line}\n`);

    let currentPosition = '';
    let moves: CombinedRecord[] = [];

    const flushPosition = async (): Promise<void> => {
      if (moves.length === 0) return;
      const practicalTotal = moves.reduce((sum, item) => sum + item.practical, 0);
      const referenceTotal = moves.reduce((sum, item) => sum + item.reference, 0);
      const practicalShare =
        practicalTotal > 0 && referenceTotal > 0
          ? options.practicalWeight / (options.practicalWeight + options.referenceWeight)
          : practicalTotal > 0
            ? 1
            : 0;
      const referenceShare =
        practicalTotal > 0 && referenceTotal > 0
          ? options.referenceWeight / (options.practicalWeight + options.referenceWeight)
          : referenceTotal > 0
            ? 1
            : 0;

      const weighted = moves
        .filter((item) => Math.max(item.practical, item.reference) >= options.minCount)
        .map((item) => {
          const practicalProbability = practicalTotal > 0 ? item.practical / practicalTotal : 0;
          const referenceProbability = referenceTotal > 0 ? item.reference / referenceTotal : 0;
          const probability =
            practicalShare * practicalProbability + referenceShare * referenceProbability;
          return { uci: item.uci, weight: Math.max(1, Math.round(probability * WEIGHT_SCALE)) };
        })
        .sort((a, b) => b.weight - a.weight || compareText(a.uci, b.uci));

      if (weighted.length > 0) {
        const limited = options.maxMoves > 0 ? weighted.slice(0, options.maxMoves) : weighted;
        trimmedEntries += weighted.length - limited.length;
        positions++;
        for (const item of limited) {
          await writeLine(output, `${currentPosition} ${item.uci} ${item.weight}\n`);
          entries++;
        }
      }
      moves = [];
    };

    for await (const item of mergeSources(practicalPath, referencePath)) {
      if (currentPosition !== '' && item.position !== currentPosition) await flushPosition();
      currentPosition = item.position;
      moves.push(item);
    }
    await flushPosition();
    await finishWrite(output);
  } catch (error) {
    output.destroy();
    throw error;
  }

  return { positions, entries, trimmedEntries };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const outputPath = resolve(options.output);
  if (options.inputs.some((input) => resolve(input.path) === outputPath)) {
    throw new Error('The output file must be different from every input PGN file.');
  }

  const practicalInputs = options.inputs.filter((input) => input.source === 'practical');
  const referenceInputs = options.inputs.filter((input) => input.source === 'reference');
  if (practicalInputs.length !== 1 || referenceInputs.length !== 1) {
    throw new Error(
      'The disk-backed hybrid builder requires exactly one --practical and one --reference PGN.',
    );
  }

  const workDir = mkdtempSync(join(dirname(outputPath), '.joker-book-build-'));
  const temporaryOutput = join(workDir, `${basename(outputPath)}.tmp`);
  const stats: Stats = {
    games: 0,
    practicalGames: 0,
    referenceGames: 0,
    skippedGames: 0,
    unparsedGames: 0,
  };

  try {
    const referenceCounts = await buildSourceRuns(
      referenceInputs[0].path,
      'reference',
      workDir,
      options,
      stats,
    );
    const practicalCounts = await buildSourceRuns(
      practicalInputs[0].path,
      'practical',
      workDir,
      options,
      stats,
    );
    const bookStats = await writeHybridBook(
      practicalCounts,
      referenceCounts,
      temporaryOutput,
      options,
    );

    // Atomic replacement: the existing book remains untouched until this point.
    renameSync(temporaryOutput, outputPath);

    console.log('');
    console.log(`games read:        ${stats.games}`);
    console.log(`practical games:   ${stats.practicalGames}`);
    console.log(`reference games:   ${stats.referenceGames}`);
    console.log(`skipped (FEN):     ${stats.skippedGames}`);
    console.log('duplicate games:   not checked (streaming mode)');
    console.log(`unparseable games: ${stats.unparsedGames}`);
    console.log(`book positions:    ${bookStats.positions}`);
    console.log(`book entries:      ${bookStats.entries}`);
    console.log(`trimmed entries:   ${bookStats.trimmedEntries}`);
    console.log(
      `source blend:      ${options.practicalWeight}% practical / ${options.referenceWeight}% reference`,
    );
    console.log(`written to:        ${outputPath}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
