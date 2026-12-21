import { START_FEN } from '../core/fen.js';

export interface BenchPosition {
  name: string;
  fen: string;
  moves?: string[];
}

/**
 * Fixed benchmark suite.
 *
 * Changes to this suite invalidate previous benchmark signatures.
 * Keep position order stable.
 */
export const BENCH_POSITIONS: readonly BenchPosition[] = [
  // Opening positions
  {
    name: 'Starting position',
    fen: START_FEN,
  },
  {
    name: 'Ruy Lopez',
    fen: START_FEN,
    moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'],
  },
  {
    name: 'Sicilian Defense',
    fen: START_FEN,
    moves: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4'],
  },
  {
    name: 'French Defense',
    fen: START_FEN,
    moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5'],
  },
  {
    name: 'French Advance',
    fen: START_FEN,
    moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'e4e5'],
  },
  {
    name: 'French Tarrasch',
    fen: START_FEN,
    moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1d2'],
  },
  {
    name: 'French Exchange',
    fen: START_FEN,
    moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'e4d5', 'e6d5'],
  },
  {
    name: 'Caro-Kann',
    fen: START_FEN,
    moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5'],
  },
  {
    name: 'Caro-Kann Advance',
    fen: START_FEN,
    moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'e4e5'],
  },
  {
    name: 'Italian Game',
    fen: START_FEN,
    moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5'],
  },
  {
    name: 'Queen Gambit',
    fen: START_FEN,
    moves: ['d2d4', 'd7d5', 'c2c4'],
  },
  {
    name: 'Queen Gambit Declined',
    fen: START_FEN,
    moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6'],
  },
  {
    name: 'Slav Defense',
    fen: START_FEN,
    moves: ['d2d4', 'd7d5', 'c2c4', 'c7c6'],
  },
  {
    name: 'King Indian Defense',
    fen: START_FEN,
    moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6', 'b1c3', 'f8g7', 'e2e4', 'd7d6'],
  },
  {
    name: 'English Opening',
    fen: START_FEN,
    moves: ['c2c4', 'e7e5', 'b1c3', 'g8f6'],
  },
  {
    name: 'London System',
    fen: START_FEN,
    moves: ['d2d4', 'd7d5', 'g1f3', 'g8f6', 'c1f4'],
  },

  // Complex middlegames
  {
    name: 'Kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  },
  {
    name: 'Middlegame 01',
    fen: 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2P1PN2/PP1NBPPP/R1BQ1RK1 w - - 0 8',
  },
  {
    name: 'Middlegame 02',
    fen: 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2P1PN2/PP1NBPPP/R1BQ1RK1 w - - 0 8',
  },
  {
    name: 'Middlegame 03',
    fen: 'r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7',
  },

  // Tactical positions
  {
    name: 'WAC 001',
    fen: '2rr3k/pp3pp1/1nnqbN1p/3pN3/2pP4/2P3Q1/PPB4P/R4RK1 w - - 0 1',
  },
  {
    name: 'WAC 003',
    fen: '5rk1/1ppb3p/p1pb4/6q1/3P1p1r/2P1R2P/PP1BQ1P1/5RKN w - - 0 1',
  },
  {
    name: 'WAC 004',
    fen: 'r1bq2rk/pp3pbp/2p1p1pQ/7P/3P4/2PB1N2/PP3PPR/2KR4 w - - 0 1',
  },
  {
    name: 'WAC 005',
    fen: '5k2/6pp/p1qN4/1p1p4/3P4/2PKP2Q/PP3r2/3R4 b - - 0 1',
  },
  {
    name: 'WAC 008',
    fen: 'r4q1k/p2bR1rp/2p2Q1N/5p2/5p2/2P5/PP3PPP/R5K1 w - - 0 1',
  },
  {
    name: 'WAC 009',
    fen: '3q1rk1/p4pp1/2pb3p/3p4/6Pr/1PNQ4/P1PB1PP1/4RRK1 b - - 0 1',
  },
  {
    name: 'WAC 010',
    fen: '2br2k1/2q2rn1/p2NppQ1/2p1P3/Pp5R/4P3/1P3PPP/3R2K1 w - - 0 1',
  },

  // Endgames
  {
    name: 'Rook endgame',
    fen: '8/7p/5k2/5p2/p1p2P2/Pr1pPK2/1P1R3P/8 b - - 0 1',
  },
  {
    name: 'Pawn endgame',
    fen: '8/5pk1/6p1/3P4/4K3/8/8/8 w - - 0 1',
  },
  {
    name: 'Queen endgame',
    fen: '8/6k1/5pp1/8/3Q4/5PP1/6K1/8 w - - 0 1',
  },
  {
    name: 'Minor piece endgame',
    fen: '8/5k2/3b1p2/3p4/3P1P2/3N1K2/8/8 w - - 0 1',
  },
  {
    name: 'Two rook mate',
    fen: '8/7k/8/8/8/8/R7/1R2K3 w - - 0 1',
  },
];
