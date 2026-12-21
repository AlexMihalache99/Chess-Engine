/**
 * Search worker thread. Owns the Searcher (and so the transposition table) and a board.
 * It processes one message at a time; while it is inside a search the only way to interrupt it
 * is the shared stop flag, which the Searcher polls (every 2048 nodes and between iterations).
 */

import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { Board } from '../core/board.js';
import { setEvalNoise } from '../eval/noisy.js';
import { MoveList } from '../movegen/move.js';
import { generateMoves } from '../movegen/movegen.js';
import { divide, perft } from '../movegen/perft.js';
import { Searcher } from '../search/search.js';
import type { FromWorker, ToWorker, WorkerInit } from './messages.js';
import { setupPosition } from './position.js';
import { formatBestMove, formatInfo } from './protocol.js';

if (parentPort === null) throw new Error('worker.js must be started as a worker thread');
const port: MessagePort = parentPort;

const init = workerData as WorkerInit;
const searcher = new Searcher(init.hashMb, new Int32Array(init.stopBuffer));
const board = new Board();

type GoMessage = Extract<ToWorker, { type: 'go' }>;
type PerftMessage = Extract<ToWorker, { type: 'perft' }>;

function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

/** Seed of the opening variety noise; it changes whenever a new game starts. */
let gameSeed = randomSeed();

function post(message: FromWorker): void {
  port.postMessage(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

searcher.onInfo = (info) => {
  post({ type: 'info', line: formatInfo(info) });
};

/**
 * Switches the opening variety on or off for the position about to be searched. A game with
 * fewer than two moves played is taken as a new game and gets a fresh seed (this also covers
 * GUIs that never send `ucinewgame`).
 */
function applyVariety(msg: GoMessage): void {
  if (msg.moves.length < 2) gameSeed = randomSeed();
  const active = msg.variety.cp > 0 && board.fullmoveNumber <= msg.variety.moves;
  setEvalNoise(active ? msg.variety.cp : 0, gameSeed);
}

/** First legal move, used if the search itself throws, so the GUI always gets a move. */
function fallbackMove(msg: GoMessage): number {
  try {
    setupPosition(board, msg.fen, msg.moves);
    const list = new MoveList();
    generateMoves(board, list);
    return list.count > 0 ? list.moves[0] : 0;
  } catch {
    return 0;
  }
}

function handleGo(msg: GoMessage): void {
  let line: string;
  try {
    setupPosition(board, msg.fen, msg.moves);
    applyVariety(msg);
    const result = searcher.search(board, msg.limits);
    line = formatBestMove(result.bestMove);
  } catch (error) {
    post({ type: 'error', message: `search failed: ${errorMessage(error)}` });
    line = formatBestMove(fallbackMove(msg));
  }
  post({ type: 'bestmove', line });
}

function handlePerft(msg: PerftMessage): void {
  try {
    setupPosition(board, msg.fen, msg.moves);
    if (msg.divide) {
      let total = 0;
      for (const entry of divide(board, msg.depth)) {
        post({ type: 'output', line: `${entry.move}: ${entry.nodes}` });
        total += entry.nodes;
      }
      post({ type: 'output', line: `Nodes searched: ${total}` });
    } else {
      post({ type: 'output', line: `Nodes searched: ${perft(board, msg.depth)}` });
    }
  } catch (error) {
    post({ type: 'error', message: `perft failed: ${errorMessage(error)}` });
  }
  post({ type: 'done' });
}

port.on('message', (msg: ToWorker) => {
  switch (msg.type) {
    case 'newgame':
    case 'clearhash':
      gameSeed = randomSeed();
      searcher.newGame();
      break;
    case 'hash':
      searcher.tt.resize(msg.mb);
      break;
    case 'ping':
      post({ type: 'pong', id: msg.id });
      break;
    case 'go':
      handleGo(msg);
      break;
    case 'perft':
      handlePerft(msg);
      break;
  }
});
