/**
 * The UCI engine front end (runs on the main thread; searching happens in worker.ts).
 *
 * All output goes through the `write` hook (one call per line) so the class has no direct I/O.
 * handleLine() never throws: an exception while handling a command becomes an `info string`
 * line and the engine keeps running. A failing `go` still answers with a legal `bestmove`,
 * so the GUI is never left waiting.
 */

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Book, bookKey } from '../book/book.js';
import { Board } from '../core/board.js';
import { START_FEN } from '../core/fen.js';
import { evaluate } from '../eval/eval.js';
import { MoveList } from '../movegen/move.js';
import { generateMoves } from '../movegen/movegen.js';
import type { SearchLimits } from '../search/search.js';
import { ENGINE_AUTHOR, ENGINE_NAME, ENGINE_VERSION } from './engine-info.js';
import type { FromWorker, ToWorker, WorkerInit } from './messages.js';
import { DEFAULT_OPTIONS, OPTION_LINES, applyOption, type OptionValues } from './options.js';
import { setupPosition } from './position.js';
import {
  formatBestMove,
  isInfiniteSearch,
  parseGo,
  parsePosition,
  parseSetOption,
} from './protocol.js';
import { capOpeningTime, computeTimeLimits } from './time.js';

export interface UciEngineHooks {
  /** Receives one output line (without the trailing newline). */
  write: (line: string) => void;
  /** Called once after `quit`, when the worker has been terminated. */
  exit: () => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class UciEngine {
  private readonly write: (line: string) => void;
  private readonly exitHook: () => void;
  private readonly stopBuffer = new SharedArrayBuffer(4);
  private readonly stopFlag = new Int32Array(this.stopBuffer);
  private readonly options: OptionValues = { ...DEFAULT_OPTIONS };
  private readonly pongWaiters = new Map<number, () => void>();

  private worker: Worker;
  /** The current position (validated on this thread; the worker rebuilds it from fen + moves). */
  private board = new Board();
  private startFen = START_FEN;
  private moves: string[] = [];

  /** True from `go`/`perft` until the worker reports the result. */
  private searching = false;
  private holdBestMove = false;
  private heldBestMove: string | null = null;
  private stopRequested = false;
  private quitting = false;
  private nextPingId = 1;
  private book: Book | null = null;

  constructor(hooks: UciEngineHooks) {
    this.write = hooks.write;
    this.exitHook = hooks.exit;
    this.board.setFen();
    this.worker = this.createWorker();
  }

  /** Handles one input line. Never throws. */
  handleLine(raw: string): void {
    try {
      this.dispatch(raw);
    } catch (error) {
      this.write(`info string error: ${errorMessage(error)}`);
      // A GUI that sent `go` is waiting for a bestmove: never leave it hanging.
      if (raw.trim().split(/\s+/)[0] === 'go' && !this.searching) {
        this.write(formatBestMove(this.fallbackMove()));
      }
    }
  }

  // ---- command dispatch ---------------------------------------------------------------------

  private dispatch(raw: string): void {
    if (this.quitting) return;
    const line = raw.trim();
    if (line === '') return;
    const tokens = line.split(/\s+/);
    const args = tokens.slice(1);
    switch (tokens[0]) {
      case 'uci':
        this.cmdUci();
        break;
      case 'isready':
        this.cmdIsReady();
        break;
      case 'ucinewgame':
        this.cmdNewGame();
        break;
      case 'position':
        this.cmdPosition(args);
        break;
      case 'go':
        this.cmdGo(args);
        break;
      case 'stop':
        this.cmdStop();
        break;
      case 'ponderhit':
        break;
      case 'setoption':
        this.cmdSetOption(args);
        break;
      case 'perft':
        this.cmdPerft(args, false);
        break;
      case 'divide':
        this.cmdPerft(args, true);
        break;
      case 'd':
        this.cmdDisplay();
        break;
      case 'eval':
        this.write(`info string static eval ${evaluate(this.board)} cp (side to move)`);
        break;
      case 'quit':
        this.cmdQuit();
        break;
      default:
        this.write(`info string unknown command: ${tokens[0]}`);
    }
  }

  private cmdUci(): void {
    this.write(`id name ${ENGINE_NAME} ${ENGINE_VERSION}`);
    this.write(`id author ${ENGINE_AUTHOR}`);
    for (const option of OPTION_LINES) this.write(option);
    this.write('uciok');
  }

  private cmdIsReady(): void {
    if (this.searching) {
      // The worker is busy; the protocol requires an immediate answer anyway.
      this.write('readyok');
      return;
    }
    // Idle: wait until the worker has processed everything sent before (hash resize etc.).
    const id = this.nextPingId++;
    this.pongWaiters.set(id, () => {
      this.write('readyok');
    });
    this.send({ type: 'ping', id });
  }

  private cmdNewGame(): void {
    if (this.searching) return;
    this.send({ type: 'newgame' });
    this.setPosition(START_FEN, []);
  }

  private cmdPosition(args: readonly string[]): void {
    if (this.searching) {
      this.write('info string position ignored: search in progress');
      return;
    }
    const command = parsePosition(args);
    if (command === null) {
      this.write('info string invalid position command');
      return;
    }
    try {
      this.setPosition(command.fen, command.moves);
    } catch (error) {
      this.write(`info string invalid position: ${errorMessage(error)}`);
    }
  }

  /** Validates on a scratch board first, so a bad command leaves the old position intact. */
  private setPosition(fen: string, moves: string[]): void {
    const board = new Board();
    setupPosition(board, fen, moves);
    this.board = board;
    this.startFen = fen;
    this.moves = moves;
  }

  private cmdGo(args: readonly string[]): void {
    if (this.searching) {
      this.write('info string go ignored: search in progress');
      return;
    }
    const params = parseGo(args);
    if (params.perft !== undefined) {
      this.cmdPerft([String(params.perft)], true);
      return;
    }

    const infinite = isInfiniteSearch(params);
    if (this.options.ownBook && this.book !== null && !infinite) {
      const bookMove = this.probeBook();
      if (bookMove !== 0) {
        this.write('info string book move');
        this.write(formatBestMove(bookMove));
        return;
      }
    }

    const computed = computeTimeLimits(params, this.board.sideToMove, this.options.moveOverhead);
    // The opening cap only shortens clock-based searches, never an explicit `movetime`.
    const time =
      params.movetime === undefined
        ? capOpeningTime(computed, this.board.fullmoveNumber, this.options.openingMoveTime)
        : computed;
    const limits: SearchLimits = {
      maxDepth: params.depth ?? (params.mate !== undefined ? params.mate * 2 : 0),
      maxNodes: params.nodes ?? 0,
      softTimeMs: time.softTimeMs,
      hardTimeMs: time.hardTimeMs,
    };

    this.stopRequested = false;
    this.holdBestMove = infinite;
    this.heldBestMove = null;
    // Reset BEFORE posting `go`, so a `stop` arriving later is never overwritten.
    Atomics.store(this.stopFlag, 0, 0);
    this.send({
      type: 'go',
      fen: this.startFen,
      moves: this.moves,
      limits,
      variety: { cp: this.options.openingVariety, moves: this.options.varietyMoves },
    });
    // Set only after the message is really sent: if send() throws, handleLine() answers with a
    // fallback bestmove and the engine is not left stuck in the "searching" state.
    this.searching = true;
  }

  private cmdStop(): void {
    this.stopRequested = true;
    if (this.searching) Atomics.store(this.stopFlag, 0, 1);
    if (this.heldBestMove !== null) {
      this.write(this.heldBestMove);
      this.heldBestMove = null;
    }
  }

  private cmdSetOption(args: readonly string[]): void {
    if (this.searching) {
      this.write('info string setoption ignored: search in progress');
      return;
    }
    const parsed = parseSetOption(args);
    if (parsed === null) {
      this.write('info string invalid setoption command');
      return;
    }
    const result = applyOption(this.options, parsed.name, parsed.value);
    if ('error' in result) {
      this.write(`info string ${result.error}`);
      return;
    }
    switch (result.changed) {
      case 'hash':
        this.send({ type: 'hash', mb: this.options.hash });
        break;
      case 'clearHash':
        this.send({ type: 'clearhash' });
        break;
      case 'ownBook':
      case 'bookFile':
        this.refreshBook();
        break;
      case 'threads':
      case 'moveOverhead':
      case 'openingMoveTime':
      case 'openingVariety':
      case 'varietyMoves':
        break;
    }
  }

  private cmdPerft(args: readonly string[], divide: boolean): void {
    const depth = Number(args[0]);
    if (!Number.isInteger(depth) || depth < 1 || depth > 14) {
      this.write('info string usage: perft <depth 1-14> | divide <depth 1-14>');
      return;
    }
    if (this.searching) {
      this.write('info string perft ignored: search in progress');
      return;
    }
    this.send({ type: 'perft', fen: this.startFen, moves: this.moves, depth, divide });
    this.searching = true;
  }

  private cmdDisplay(): void {
    for (const line of this.board.toString().split('\n')) this.write(line);
    this.write(`Key: ${bookKey(this.board.hashLo, this.board.hashHi)}`);
  }

  private cmdQuit(): void {
    if (this.quitting) return;
    this.quitting = true;
    Atomics.store(this.stopFlag, 0, 1);
    void this.worker.terminate().then(() => {
      this.exitHook();
    });
  }

  // ---- opening book -------------------------------------------------------------------------

  private refreshBook(): void {
    this.book = null;
    if (!this.options.ownBook || this.options.bookFile === '') return;

    try {
      const file = this.options.bookFile;

      if (extname(file).toLowerCase() === '.bin') {
        this.book = Book.fromBinaryBuffer(readFileSync(file));
      } else {
        this.book = Book.fromText(readFileSync(file, 'utf8'));
      }

      this.write(`info string book loaded: ${this.book.size} positions`);
    } catch (error) {
      this.write(`info string book error: ${errorMessage(error)}`);
    }
  }

  /**
   * Book lookup that can never prevent a search: any failure disables the book for the rest of
   * the session and reports "no book move", so the caller falls back to searching.
   */
  private probeBook(): number {
    if (this.book === null) return 0;
    try {
      return this.book.probe(this.board);
    } catch (error) {
      this.write(`info string book disabled: ${errorMessage(error)}`);
      this.book = null;
      return 0;
    }
  }

  // ---- worker management --------------------------------------------------------------------

  private send(message: ToWorker): void {
    this.worker.postMessage(message);
  }

  /** First legal move of the current position, or 0 if there is none. */
  private fallbackMove(): number {
    const list = new MoveList();
    generateMoves(this.board, list);
    return list.count > 0 ? list.moves[0] : 0;
  }

  private createWorker(): Worker {
    const init: WorkerInit = { stopBuffer: this.stopBuffer, hashMb: this.options.hash };
    const worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: init });
    worker.on('message', (message: FromWorker) => {
      this.onWorkerMessage(message);
    });
    worker.on('error', (error: Error) => {
      this.write(`info string worker error: ${error.message}`);
    });
    worker.on('exit', (code: number) => {
      if (this.quitting || worker !== this.worker) return;
      this.write(`info string worker exited with code ${code}; restarting`);
      this.recover();
    });
    return worker;
  }

  /** The worker died: still answer the GUI with a legal move, then start a fresh worker. */
  private recover(): void {
    if (this.searching) {
      this.searching = false;
      this.write(formatBestMove(this.fallbackMove()));
    }
    for (const waiter of this.pongWaiters.values()) waiter();
    this.pongWaiters.clear();
    this.worker = this.createWorker();
  }

  private onWorkerMessage(message: FromWorker): void {
    switch (message.type) {
      case 'info':
      case 'output':
        this.write(message.line);
        break;
      case 'bestmove':
        this.searching = false;
        if (this.holdBestMove && !this.stopRequested) this.heldBestMove = message.line;
        else this.write(message.line);
        break;
      case 'pong': {
        const waiter = this.pongWaiters.get(message.id);
        if (waiter !== undefined) {
          this.pongWaiters.delete(message.id);
          waiter();
        }
        break;
      }
      case 'done':
        this.searching = false;
        break;
      case 'error':
        this.write(`info string ${message.message}`);
        break;
    }
  }
}
