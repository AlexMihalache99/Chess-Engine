/** Minimal UCI client for analysis: score and best move of a position at a fixed depth. */

import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { CP_CLAMP, clampCp, type Evaluation } from './review.js';

interface Waiter {
  test: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class UciAnalyzer {
  private readonly waiters: Waiter[] = [];
  private lastScore = 0;
  private exited = false;

  private constructor(private readonly child: ChildProcess) {
    const { stdout, stdin } = child;
    if (stdout === null || stdin === null)
      throw new Error('the analysis engine has no stdio pipes');
    stdin.on('error', () => undefined);
    createInterface({ input: stdout }).on('line', (line) => {
      this.onLine(line.trim());
    });
    child.on('exit', () => {
      this.exited = true;
      this.failAll(new Error('the analysis engine exited'));
    });
    child.on('error', (error) => {
      this.exited = true;
      this.failAll(error);
    });
  }

  static async start(
    command: string,
    options: Record<string, string | number>,
  ): Promise<UciAnalyzer> {
    const child = spawn(command, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    const analyzer = new UciAnalyzer(child);
    try {
      analyzer.send('uci');
      await analyzer.waitFor((line) => line === 'uciok', 20_000, 'uciok');
      for (const [name, value] of Object.entries(options)) {
        analyzer.send(`setoption name ${name} value ${String(value)}`);
      }
      analyzer.send('isready');
      await analyzer.waitFor((line) => line === 'readyok', 20_000, 'readyok');
    } catch (error) {
      child.kill('SIGKILL');
      throw error;
    }
    return analyzer;
  }

  async analyse(fen: string, depth: number): Promise<Evaluation> {
    this.lastScore = 0;
    this.send(`position fen ${fen}`);
    this.send(`go depth ${depth}`);
    const line = await this.waitFor((l) => l.startsWith('bestmove'), 120_000, 'bestmove');
    const match = /^bestmove\s+(\S+)/.exec(line);
    const best = match === null || match[1] === '(none)' ? '' : match[1];
    return { scoreCp: this.lastScore, bestMove: best };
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
    if (this.exited || this.child.stdin === null)
      throw new Error('the analysis engine is not running');
    this.child.stdin.write(`${command}\n`);
  }

  private onLine(line: string): void {
    if (
      line.startsWith('info') &&
      line.includes(' pv ') &&
      !line.includes('lowerbound') &&
      !line.includes('upperbound')
    ) {
      const match = /\bscore (cp|mate) (-?\d+)/.exec(line);
      if (match !== null) {
        const value = Number(match[2]);
        this.lastScore = match[1] === 'cp' ? clampCp(value) : Math.sign(value) * CP_CLAMP;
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
        reject(new Error('the analysis engine is not running'));
        return;
      }
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`the analysis engine did not send ${what} within ${timeoutMs} ms`));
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
