/**
 * End-to-end UCI protocol tests: the BUILT engine (dist/uci/main.js) is started as a child
 * process and driven over stdin/stdout. beforeAll runs the TypeScript build first.
 */

import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { START_FEN } from '../../src/core/fen.js';
import { makeMove } from '../../src/movegen/make.js';
import { parseMove } from '../../src/movegen/notation.js';
import { ENGINE_AUTHOR, ENGINE_NAME, ENGINE_VERSION } from '../../src/uci/engine-info.js';
import { OPTION_LINES } from '../../src/uci/options.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  bookKey,
  BOOK_BINARY_HEADER_SIZE,
  BOOK_BINARY_MAGIC,
  BOOK_BINARY_RECORD_SIZE,
  BOOK_BINARY_VERSION,
} from '../../src/book/book.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAIN = path.join(ROOT, 'dist', 'uci', 'main.js');

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

beforeAll(() => {
  const require = createRequire(import.meta.url);
  const tsc = require.resolve('typescript/bin/tsc');
  try {
    execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], {
      cwd: ROOT,
      stdio: 'pipe',
    });
  } catch (error) {
    const out = (error as { stdout?: Buffer }).stdout?.toString() ?? String(error);
    throw new Error(`build failed:\n${out}`);
  }
}, 180_000);

class EngineProcess {
  readonly lines: string[] = [];
  readonly stderr: string[] = [];
  exitCode: number | null = null;
  private readonly proc: ChildProcessWithoutNullStreams;

  constructor() {
    this.proc = spawn(process.execPath, [MAIN], { cwd: ROOT });
    createInterface({ input: this.proc.stdout }).on('line', (line) => {
      this.lines.push(line);
    });
    this.proc.stderr.on('data', (data: Buffer) => {
      this.stderr.push(data.toString());
    });
    this.proc.on('exit', (code) => {
      this.exitCode = code ?? -1;
    });
  }

  send(command: string): void {
    this.proc.stdin.write(`${command}\n`);
  }

  endInput(): void {
    this.proc.stdin.end();
  }

  /** Index to pass to waitFor so that only lines printed from now on are considered. */
  mark(): number {
    return this.lines.length;
  }

  async waitFor(
    predicate: (line: string) => boolean,
    from = 0,
    timeoutMs = 20000,
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      for (let i = from; i < this.lines.length; i++) {
        if (predicate(this.lines[i])) return this.lines[i];
      }
      if (Date.now() > deadline) {
        throw new Error(
          `timeout waiting for a line; received:\n${this.lines.slice(from).join('\n')}\n` +
            `stderr: ${this.stderr.join('')}`,
        );
      }
      await sleep(2);
    }
  }

  async waitForExit(timeoutMs = 5000): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    while (this.exitCode === null) {
      if (Date.now() > deadline) throw new Error('engine did not exit in time');
      await sleep(5);
    }
    return this.exitCode;
  }

  kill(): void {
    this.proc.kill('SIGKILL');
  }
}

async function withEngine(fn: (engine: EngineProcess) => Promise<void>): Promise<void> {
  const engine = new EngineProcess();
  try {
    await fn(engine);
  } finally {
    engine.kill();
  }
}

const isBestmove = (line: string): boolean => line.startsWith('bestmove');
const BESTMOVE = /^bestmove ([a-h][1-8][a-h][1-8][qrbn]?)$/;
const INFO =
  /^info depth \d+ seldepth \d+ score (?:cp -?\d+|mate -?\d+) nodes \d+ nps \d+ time \d+ hashfull \d+ pv [a-h][1-8][a-h][1-8][qrbn]?(?: [a-h][1-8][a-h][1-8][qrbn]?)*$/;

function isLegal(fen: string, moves: string[], uci: string): boolean {
  const board = new Board();
  board.setFen(fen);
  for (const text of moves) makeMove(board, parseMove(board, text));
  return parseMove(board, uci) !== 0;
}

describe('UCI handshake', () => {
  it('`uci` prints id, all options and uciok, exactly', async () => {
    await withEngine(async (e) => {
      e.send('uci');
      await e.waitFor((l) => l === 'uciok');
      const expected = [
        `id name ${ENGINE_NAME} ${ENGINE_VERSION}`,
        `id author ${ENGINE_AUTHOR}`,
        ...OPTION_LINES,
        'uciok',
      ];
      expect(e.lines.slice(0, expected.length)).toEqual(expected);
      expect(e.lines).toContain('option name Hash type spin default 16 min 1 max 2048');
      expect(e.lines).toContain('option name Move Overhead type spin default 100 min 0 max 5000');
    });
  });

  it('`isready` answers readyok, also repeatedly and after ucinewgame', async () => {
    await withEngine(async (e) => {
      e.send('isready');
      await e.waitFor((l) => l === 'readyok');
      e.send('ucinewgame');
      const from = e.mark();
      e.send('isready');
      await e.waitFor((l) => l === 'readyok', from);
    });
  });

  it('unknown commands do not break the engine', async () => {
    await withEngine(async (e) => {
      e.send('frobnicate now');
      await e.waitFor((l) => l.startsWith('info string unknown command'));
      const from = e.mark();
      e.send('isready');
      await e.waitFor((l) => l === 'readyok', from);
    });
  });
});

describe('searching', () => {
  it('go depth N: info lines in the required format, then a legal bestmove', async () => {
    await withEngine(async (e) => {
      e.send('position startpos moves e2e4 e7e5');
      e.send('go depth 4');
      const best = await e.waitFor(isBestmove);
      const infos = e.lines.filter((l) => l.startsWith('info depth'));
      expect(infos.length).toBeGreaterThanOrEqual(4);
      for (const info of infos) expect(info).toMatch(INFO);
      const depths = infos.map((l) => Number(/^info depth (\d+)/.exec(l)?.[1]));
      expect(depths).toEqual([...depths].sort((a, b) => a - b));
      expect(depths[depths.length - 1]).toBe(4);
      const match = BESTMOVE.exec(best);
      expect(match).not.toBeNull();
      expect(isLegal(START_FEN, ['e2e4', 'e7e5'], match?.[1] ?? '')).toBe(true);
    });
  });

  it('finds a mate in one and reports score mate 1', async () => {
    await withEngine(async (e) => {
      e.send('position fen 6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1');
      e.send('go depth 5');
      const best = await e.waitFor(isBestmove);
      expect(best).toBe('bestmove a1a8');
      expect(e.lines.some((l) => l.includes('score mate 1 '))).toBe(true);
    });
  });

  it('a checkmated position gives bestmove (none)', async () => {
    await withEngine(async (e) => {
      e.send('position fen rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
      e.send('go depth 3');
      expect(await e.waitFor(isBestmove)).toBe('bestmove (none)');
    });
  });

  it('go movetime stops on time and plays a legal move', async () => {
    await withEngine(async (e) => {
      e.send('setoption name Move Overhead value 10');
      e.send('position startpos');
      const t0 = Date.now();
      e.send('go movetime 300');
      const best = await e.waitFor(isBestmove);
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeGreaterThan(150);
      expect(elapsed).toBeLessThan(1500);
      expect(isLegal(START_FEN, [], BESTMOVE.exec(best)?.[1] ?? '')).toBe(true);
    });
  });

  it('go nodes N terminates', async () => {
    await withEngine(async (e) => {
      e.send('position startpos');
      e.send('go nodes 2000');
      expect(await e.waitFor(isBestmove)).toMatch(BESTMOVE);
    });
  });

  it('clock-based go answers quickly and also when the clock is below the overhead', async () => {
    await withEngine(async (e) => {
      e.send('setoption name Move Overhead value 50');
      e.send('position startpos');
      let t0 = Date.now();
      e.send('go wtime 2000 btime 2000 winc 0 binc 0');
      await e.waitFor(isBestmove);
      expect(Date.now() - t0).toBeLessThan(1000);

      const from = e.mark();
      e.send('position startpos moves e2e4');
      t0 = Date.now();
      e.send('go wtime 30 btime 30');
      await e.waitFor(isBestmove, from);
      expect(Date.now() - t0).toBeLessThan(1000);
    });
  });

  it('consecutive searches each produce one bestmove, including after ucinewgame', async () => {
    await withEngine(async (e) => {
      for (let i = 0; i < 3; i++) {
        const from = e.mark();
        e.send('position startpos');
        e.send('go depth 3');
        await e.waitFor(isBestmove, from);
      }
      e.send('ucinewgame');
      const from = e.mark();
      e.send('position startpos moves d2d4');
      e.send('go depth 3');
      await e.waitFor(isBestmove, from);
      expect(e.lines.filter(isBestmove)).toHaveLength(4);
    });
  });

  it('replays long move lists, including repetitions', async () => {
    await withEngine(async (e) => {
      e.send('position startpos moves g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8');
      e.send('go depth 4');
      const best = await e.waitFor(isBestmove);
      expect(best).toMatch(BESTMOVE);
    });
  });
});

describe('stop handling', () => {
  it('go infinite runs until stop, and stop is answered quickly', async () => {
    await withEngine(async (e) => {
      e.send('position startpos');
      e.send('go infinite');
      await sleep(300);
      expect(e.lines.some(isBestmove)).toBe(false);
      expect(e.lines.some((l) => l.startsWith('info depth'))).toBe(true);
      const t0 = Date.now();
      e.send('stop');
      const best = await e.waitFor(isBestmove);
      expect(Date.now() - t0).toBeLessThan(500);
      expect(best).toMatch(BESTMOVE);
    });
  });

  it('stop sent immediately after go is not lost', async () => {
    await withEngine(async (e) => {
      e.send('position startpos');
      e.send('go infinite');
      e.send('stop');
      expect(await e.waitFor(isBestmove, 0, 5000)).toMatch(BESTMOVE);
    });
  });

  it('isready is answered while a search is running', async () => {
    await withEngine(async (e) => {
      e.send('position startpos');
      e.send('go infinite');
      await sleep(100);
      const from = e.mark();
      e.send('isready');
      await e.waitFor((l) => l === 'readyok', from, 2000);
      e.send('stop');
      await e.waitFor(isBestmove);
    });
  });
});

describe('robustness', () => {
  it('invalid FEN and illegal moves are reported and the old position is kept', async () => {
    await withEngine(async (e) => {
      e.send('position fen this is not a fen');
      await e.waitFor((l) => l.startsWith('info string invalid position'));
      let from = e.mark();
      e.send('position startpos moves e2e5');
      await e.waitFor((l) => l.startsWith('info string invalid position'), from);

      from = e.mark();
      e.send('position startpos moves e2e4');
      e.send('position startpos moves e2e5'); // rejected: still the position after e2e4
      e.send('go depth 2');
      const best = await e.waitFor(isBestmove, from);
      expect(isLegal(START_FEN, ['e2e4'], BESTMOVE.exec(best)?.[1] ?? '')).toBe(true);
    });
  });

  it('setoption: Hash resize, bad values and unknown options', async () => {
    await withEngine(async (e) => {
      e.send('setoption name Hash value 32');
      e.send('setoption name Clear Hash');
      let from = e.mark();
      e.send('isready');
      await e.waitFor((l) => l === 'readyok', from);

      from = e.mark();
      e.send('setoption name Hash value banana');
      await e.waitFor((l) => l.startsWith('info string invalid value for Hash'), from);
      e.send('setoption name Bogus value 1');
      await e.waitFor((l) => l.startsWith('info string unknown option'), from);

      from = e.mark();
      e.send('position startpos');
      e.send('go depth 3');
      expect(await e.waitFor(isBestmove, from)).toMatch(BESTMOVE);
    });
  });

  it('perft and divide commands', async () => {
    await withEngine(async (e) => {
      e.send('position startpos');
      e.send('perft 4');
      await e.waitFor((l) => l === 'Nodes searched: 197281');
      const from = e.mark();
      e.send('divide 2');
      await e.waitFor((l) => l === 'Nodes searched: 400', from);
      expect(e.lines.slice(from)).toContain('e2e4: 20');
    });
  });
});

describe('shutdown', () => {
  it('quit exits with code 0', async () => {
    const e = new EngineProcess();
    try {
      e.send('isready');
      await e.waitFor((l) => l === 'readyok');
      e.send('quit');
      expect(await e.waitForExit()).toBe(0);
    } finally {
      e.kill();
    }
  });

  it('quit during a search exits with code 0', async () => {
    const e = new EngineProcess();
    try {
      e.send('position startpos');
      e.send('go infinite');
      await sleep(200);
      e.send('quit');
      expect(await e.waitForExit()).toBe(0);
    } finally {
      e.kill();
    }
  });

  it('closing stdin exits with code 0', async () => {
    const e = new EngineProcess();
    try {
      e.send('isready');
      await e.waitFor((l) => l === 'readyok');
      e.endInput();
      expect(await e.waitForExit()).toBe(0);
    } finally {
      e.kill();
    }
  });

  describe('opening book', () => {
    const startBoard = new Board();
    startBoard.setFen();
    const startKey = bookKey(startBoard.hashLo, startBoard.hashHi);

    function writeBook(content: string): string {
      const dir = mkdtempSync(path.join(tmpdir(), 'engine-book-'));
      const file = path.join(dir, 'test.book');
      writeFileSync(file, content);
      return file;
    }

    function writeBinaryBook(key: string): string {
      const dir = mkdtempSync(path.join(tmpdir(), 'engine-binary-book-'));
      const file = path.join(dir, 'test.bin');

      const buffer = Buffer.alloc(BOOK_BINARY_HEADER_SIZE + BOOK_BINARY_RECORD_SIZE);

      buffer.write(BOOK_BINARY_MAGIC, 0, 'ascii');
      buffer.writeUInt32BE(BOOK_BINARY_VERSION, 8);
      buffer.writeUInt32BE(BOOK_BINARY_RECORD_SIZE, 12);
      buffer.writeBigUInt64BE(1n, 16);
      buffer.writeUInt32BE(1, 24);

      const offset = BOOK_BINARY_HEADER_SIZE;

      buffer.writeUInt32BE(Number.parseInt(key.slice(0, 8), 16), offset);
      buffer.writeUInt32BE(Number.parseInt(key.slice(8, 16), 16), offset + 4);
      buffer.writeUInt16BE(1804, offset + 8); // e2e4
      buffer.writeUInt32BE(1, offset + 10);

      writeFileSync(file, buffer);
      return file;
    }

    it('plays a book move without searching when OwnBook is on', async () => {
      const file = writeBook(`${startKey} e2e4 1\n`);
      await withEngine(async (e) => {
        e.send(`setoption name BookFile value ${file}`);
        e.send('setoption name OwnBook value true');
        await e.waitFor((l) => l === 'info string book loaded: 1 positions');
        e.send('position startpos');
        e.send('go depth 6');
        expect(await e.waitFor(isBestmove)).toBe('bestmove e2e4');
        expect(e.lines).toContain('info string book move');
        expect(e.lines.some((l) => l.startsWith('info depth'))).toBe(false);
      });
    });

    it('searches normally when the position is not in the book', async () => {
      const file = writeBook(`${startKey} e2e4 1\n`);
      await withEngine(async (e) => {
        e.send(`setoption name BookFile value ${file}`);
        e.send('setoption name OwnBook value true');
        await e.waitFor((l) => l.startsWith('info string book loaded'));
        e.send('position startpos moves a2a3');
        e.send('go depth 3');
        expect(await e.waitFor(isBestmove)).toMatch(BESTMOVE);
        expect(e.lines).not.toContain('info string book move');
        expect(e.lines.some((l) => l.startsWith('info depth'))).toBe(true);
      });
    });

    it('handles large valid book weights and the search still answers', async () => {
      const file = writeBook(
        `${startKey} e2e4 9007199254740991\n${startKey} d2d4 9007199254740991\n`,
      );

      await withEngine(async (e) => {
        e.send(`setoption name BookFile value ${file}`);
        e.send('setoption name OwnBook value true');
        await e.waitFor((l) => l.startsWith('info string book loaded'));

        // The large weights are valid and should not disable the book.
        e.send('position startpos');
        e.send('go depth 3');
        expect(await e.waitFor(isBestmove)).toMatch(BESTMOVE);
        expect(e.lines.some((l) => l.startsWith('info string book move'))).toBe(true);
        expect(e.lines.some((l) => l.startsWith('info string book disabled'))).toBe(false);

        // A position absent from the book must still be searched normally.
        const from = e.mark();
        e.send('position startpos moves e2e4');
        e.send('go depth 2');
        expect(await e.waitFor(isBestmove, from)).toMatch(BESTMOVE);
      });
    });

    it('a malformed book file is reported and ignored', async () => {
      const file = writeBook('this is not a book\n');
      await withEngine(async (e) => {
        e.send(`setoption name BookFile value ${file}`);
        e.send('setoption name OwnBook value true');
        await e.waitFor((l) => l.startsWith('info string book error: book line 1'));
        e.send('position startpos');
        e.send('go depth 2');
        expect(await e.waitFor(isBestmove)).toMatch(BESTMOVE);
      });
    });

    it('loads a binary book and plays a book move without searching', async () => {
      const file = writeBinaryBook(startKey);

      await withEngine(async (e) => {
        e.send(`setoption name BookFile value ${file}`);
        e.send('setoption name OwnBook value true');

        await e.waitFor((l) => l === 'info string book loaded: 1 positions');

        e.send('position startpos');
        e.send('go depth 6');

        expect(await e.waitFor(isBestmove)).toBe('bestmove e2e4');
        expect(e.lines).toContain('info string book move');
        expect(e.lines.some((l) => l.startsWith('info depth'))).toBe(false);
      });
    });

    it('searches normally when a binary book does not contain the position', async () => {
      const file = writeBinaryBook(startKey);

      await withEngine(async (e) => {
        e.send(`setoption name BookFile value ${file}`);
        e.send('setoption name OwnBook value true');

        await e.waitFor((l) => l.startsWith('info string book loaded'));

        e.send('position startpos moves a2a3');
        e.send('go depth 3');

        expect(await e.waitFor(isBestmove)).toMatch(BESTMOVE);
        expect(e.lines).not.toContain('info string book move');
        expect(e.lines.some((l) => l.startsWith('info depth'))).toBe(true);
      });
    });
  });

  describe('opening controls', () => {
    it('Opening Move Time cuts the thinking time of the first moves', async () => {
      await withEngine(async (e) => {
        e.send('setoption name Move Overhead value 10');
        e.send('setoption name Opening Move Time value 150');
        e.send('position startpos');
        const t0 = Date.now();
        // Without the cap this budget is about 20 seconds for the first move.
        e.send('go wtime 600000 btime 600000 winc 0 binc 0');
        expect(await e.waitFor(isBestmove)).toMatch(BESTMOVE);
        expect(Date.now() - t0).toBeLessThan(3000);
      });
    });

    it('Opening Variety is accepted and the engine still plays a legal move', async () => {
      await withEngine(async (e) => {
        e.send('setoption name Opening Variety value 15');
        e.send('setoption name Variety Moves value 10');
        e.send('position startpos moves e2e4');
        e.send('go depth 4');
        const best = await e.waitFor(isBestmove);
        expect(isLegal(START_FEN, ['e2e4'], BESTMOVE.exec(best)?.[1] ?? '')).toBe(true);
      });
    });
  });
});
