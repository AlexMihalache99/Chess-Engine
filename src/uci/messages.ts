/** Message types exchanged between the UCI thread (main) and the search worker. */

import type { SearchLimits } from '../search/search.js';

export interface WorkerInit {
  /** 4-byte shared buffer: element 0 is the stop flag. */
  stopBuffer: SharedArrayBuffer;
  hashMb: number;
}

/** Settings of the opening variety (see Opening Variety in options.ts). */
export interface VarietySettings {
  /** Noise amplitude in centipawns (0 = off). */
  cp: number;
  /** The noise is active while the game is in its first `moves` full moves. */
  moves: number;
}

export type ToWorker =
  | { type: 'newgame' }
  | { type: 'clearhash' }
  | { type: 'hash'; mb: number }
  | { type: 'ping'; id: number }
  | {
      type: 'go';
      fen: string;
      moves: string[];
      limits: SearchLimits;
      variety: VarietySettings;
    }
  | { type: 'perft'; fen: string; moves: string[]; depth: number; divide: boolean };

export type FromWorker =
  | { type: 'info'; line: string }
  | { type: 'bestmove'; line: string }
  | { type: 'pong'; id: number }
  | { type: 'output'; line: string }
  | { type: 'done' }
  | { type: 'error'; message: string };
