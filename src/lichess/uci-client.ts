/**
 * Talks UCI to the engine over a child process: one process per game, started lazily and closed
 * when the game ends. The engine is this project's own (dist/uci/main.js) by default.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { START_FEN } from '../core/fen.js';
import type { EngineConfig } from './config.js';
import type { Logger } from './util.js';

export interface EngineClock {
  wtime: number;
  btime: number;
  winc: number;
  binc: number;
}

export interface SearchOutcome {
  /** UCI move, or "(none)" if the position has no legal move. */
  bestMove: string;
  /** Last reported score in centipawns from the engine's point of view (mate = +-30000), or null. */
  scoreCp: number | null;
}

export interface EngineSession {
  search(startFen: string, moves: readonly string[], clock: EngineClock): Promise<SearchOutcome>;
  close(): Promise<void>;
}

interface Waiter {
  test: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class UciEngineProcess implements EngineSession {
  private readonly waiters: Waiter[] = [];
  private lastScore: number | null = null;
  private exited = false;

  private constructor(
    private readonly child: ChildProcess,
    private readonly log: Logger,
  ) {
    const { stdout, stdin } = child;
    if (stdout === null || stdin === null) throw new Error('the engine has no stdio pipes');
    stdin.on('error', () => undefined);
    createInterface({ input: stdout }).on('line', (line) => {
      this.onLine(line.trim());
    });
    child.on('exit', (code, signal) => {
      this.exited = true;
      this.failAll(new Error(`engine exited (${code ?? signal ?? 'unknown'})`));
    });
    child.on('error', (error) => {
      this.exited = true;
      this.failAll(error);
    });
  }

  /** Starts the engine, sends the configured options and waits until it is ready. */
  static async start(config: EngineConfig, log: Logger): Promise<UciEngineProcess> {
    const child = spawn(config.command, config.args, { stdio: ['pipe', 'pipe', 'inherit'] });
    const engine = new UciEngineProcess(child, log);
    try {
      await engine.handshake(config);
    } catch (error) {
      child.kill('SIGKILL');
      throw error;
    }
    return engine;
  }

  private async handshake(config: EngineConfig): Promise<void> {
    this.send('uci');
    await this.waitFor((line) => line === 'uciok', 15_000, 'uciok');
    for (const [name, value] of Object.entries(config.options)) {
      this.send(`setoption name ${name} value ${String(value)}`);
    }
    this.send('isready');
    await this.waitFor((line) => line === 'readyok', 15_000, 'readyok');
    this.send('ucinewgame');
    this.send('isready');
    await this.waitFor((line) => line === 'readyok', 15_000, 'readyok');
    this.log.debug('engine ready');
  }

  async search(
    startFen: string,
    moves: readonly string[],
    clock: EngineClock,
  ): Promise<SearchOutcome> {
    this.lastScore = null;
    const base = startFen === START_FEN ? 'position startpos' : `position fen ${startFen}`;
    this.send(moves.length > 0 ? `${base} moves ${moves.join(' ')}` : base);
    const ms = (value: number): number => Math.max(0, Math.floor(value));
    this.send(
      `go wtime ${ms(clock.wtime)} btime ${ms(clock.btime)} winc ${ms(clock.winc)} binc ${ms(clock.binc)}`,
    );
    // The engine manages its own time; this limit only catches a hung process.
    const limit = Math.max(15_000, Math.max(clock.wtime, clock.btime) + 10_000);
    const line = await this.waitFor((l) => l.startsWith('bestmove'), limit, 'bestmove');
    const match = /^bestmove\s+(\S+)/.exec(line);
    if (match === null) throw new Error(`unexpected engine reply: ${line}`);
    return { bestMove: match[1], scoreCp: this.lastScore };
  }

  async close(): Promise<void> {
    if (this.exited) return;
    try {
      this.send('quit');
    } catch {
      // the process may already be gone
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill('SIGKILL');
        resolve();
      }, 2000);
      this.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private send(command: string): void {
    if (this.exited || this.child.stdin === null) throw new Error('the engine is not running');
    this.child.stdin.write(`${command}\n`);
  }

  private onLine(line: string): void {
    if (line.startsWith('info depth')) {
      const match = /\bscore (cp|mate) (-?\d+)/.exec(line);
      if (match !== null) {
        const value = Number(match[2]);
        this.lastScore = match[1] === 'cp' ? value : Math.sign(value) * (30_000 - Math.abs(value));
      }
    }
    const index = this.waiters.findIndex((waiter) => waiter.test(line));
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(line);
    }
  }

  private waitFor(
    test: (line: string) => boolean,
    timeoutMs: number,
    what: string,
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (this.exited) {
        reject(new Error('the engine is not running'));
        return;
      }
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`the engine did not send ${what} within ${timeoutMs} ms`));
      }, timeoutMs);
      const waiter: Waiter = { test, resolve, reject, timer };
      this.waiters.push(waiter);
    });
  }

  private failAll(error: Error): void {
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }
}
