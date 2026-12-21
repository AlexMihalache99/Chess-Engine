/**
 * Static evaluation (tapered, PeSTO-style).
 *
 * evaluate(board) returns centipawns from the point of view of the SIDE TO MOVE.
 *
 * Terms (weights in params.ts):
 *   material + piece-square tables (mg/eg), bishop pair, passed / doubled / isolated pawns,
 *   rooks on open and semi-open files, mobility (N/B/R/Q), king safety (pawn shield + the
 *   number/weight of enemy pieces attacking the king zone), tempo.
 * The mg and eg sums are blended by game phase (24 = full material, 0 = bare kings/pawns).
 *
 * The evaluation is exactly colour-symmetric (tests mirror positions and compare).
 */

import {
  KING_ATTACKS_HI,
  KING_ATTACKS_LO,
  KNIGHT_ATTACKS_HI,
  KNIGHT_ATTACKS_LO,
  bishopAttacks,
  queenAttacks,
  rookAttacks,
} from '../core/attacks.js';
import { FILE_HI, FILE_LO, ctz32, popcount, squareHi, squareLo } from '../core/bitboard.js';
import type { Board } from '../core/board.js';
import {
  B_PAWN,
  B_ROOK,
  B_QUEEN,
  BISHOP,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  W_PAWN,
  W_QUEEN,
  W_ROOK,
  WHITE,
  B_KNIGHT,
  B_BISHOP,
  W_KNIGHT,
  W_BISHOP,
  type Color,
} from '../core/types.js';
import {
  BISHOP_PAIR_EG,
  BISHOP_PAIR_MG,
  DOUBLED_PAWN_EG,
  DOUBLED_PAWN_MG,
  ISOLATED_PAWN_EG,
  ISOLATED_PAWN_MG,
  KING_ATTACK_WEIGHT,
  KING_DANGER_MG,
  KING_SHIELD_PAWN_MG,
  MOBILITY_BASE,
  MOBILITY_EG,
  MOBILITY_MG,
  PASSED_PAWN_EG,
  PASSED_PAWN_MG,
  PHASE_WEIGHT,
  PIECE_VALUE_EG,
  PIECE_VALUE_MG,
  PST_EG,
  PST_MG,
  ROOK_OPEN_EG,
  ROOK_OPEN_MG,
  ROOK_SEMI_OPEN_EG,
  ROOK_SEMI_OPEN_MG,
  TEMPO,
  TOTAL_PHASE,
} from './params.js';

// ---- tables built once at load time --------------------------------------------------------

/** Material + PST per (piece * 64 + sq) in the engine's a1 = 0 layout. */
const PST_MG_TABLE = new Int16Array(12 * 64);
const PST_EG_TABLE = new Int16Array(12 * 64);
for (let piece = 0; piece < 12; piece++) {
  const type = piece % 6;
  const color = piece < 6 ? 0 : 1;
  for (let sq = 0; sq < 64; sq++) {
    // PeSTO tables are a8-first from white's view: white uses sq ^ 56, black uses sq directly.
    const idx = color === 0 ? sq ^ 56 : sq;
    PST_MG_TABLE[piece * 64 + sq] = PIECE_VALUE_MG[type] + PST_MG[type][idx];
    PST_EG_TABLE[piece * 64 + sq] = PIECE_VALUE_EG[type] + PST_EG[type][idx];
  }
}

/** Index: color * 64 + sq. Squares in front of the pawn on its file and the two adjacent files. */
const PASSED_LO = new Int32Array(128);
const PASSED_HI = new Int32Array(128);
/** Index: color * 64 + kingSq. The 3 files around the king, 1 and 2 ranks in front of it. */
const SHIELD_LO = new Int32Array(128);
const SHIELD_HI = new Int32Array(128);
/** Index: file. The files adjacent to `file`. */
const ADJ_LO = new Int32Array(8);
const ADJ_HI = new Int32Array(8);

for (let c = 0; c < 2; c++) {
  const dir = c === 0 ? 1 : -1;
  for (let sq = 0; sq < 64; sq++) {
    const f = sq & 7;
    const r = sq >> 3;
    let pLo = 0;
    let pHi = 0;
    let sLo = 0;
    let sHi = 0;
    for (let ff = Math.max(0, f - 1); ff <= Math.min(7, f + 1); ff++) {
      for (let rr = r + dir; rr >= 0 && rr <= 7; rr += dir) {
        const s = rr * 8 + ff;
        pLo |= squareLo(s);
        pHi |= squareHi(s);
      }
      for (let k = 1; k <= 2; k++) {
        const rr = r + dir * k;
        if (rr < 0 || rr > 7) break;
        const s = rr * 8 + ff;
        sLo |= squareLo(s);
        sHi |= squareHi(s);
      }
    }
    PASSED_LO[c * 64 + sq] = pLo;
    PASSED_HI[c * 64 + sq] = pHi;
    SHIELD_LO[c * 64 + sq] = sLo;
    SHIELD_HI[c * 64 + sq] = sHi;
  }
}
for (let f = 0; f < 8; f++) {
  if (f > 0) {
    ADJ_LO[f] |= FILE_LO[f - 1];
    ADJ_HI[f] |= FILE_HI[f - 1];
  }
  if (f < 7) {
    ADJ_LO[f] |= FILE_LO[f + 1];
    ADJ_HI[f] |= FILE_HI[f + 1];
  }
}

// ---- per-evaluation scratch state (module level: evaluation is synchronous) ----------------

let mgAcc = 0;
let egAcc = 0;
let phaseAcc = 0;
let areaLo = 0;
let areaHi = 0;
let ringLo = 0;
let ringHi = 0;
let attackers = 0;
let attackWeight = 0;
let ownPawnLo = 0;
let ownPawnHi = 0;
let oppPawnLo = 0;
let oppPawnHi = 0;

const mgSide = new Int32Array(2);
const egSide = new Int32Array(2);
/** dangerSide[c] = king-danger penalty suffered by colour c. */
const dangerSide = new Int32Array(2);
const slideOut = new Int32Array(2);

function evalPiece(board: Board, c: Color, type: number, sq: number): void {
  const piece = c * 6 + type;
  mgAcc += PST_MG_TABLE[piece * 64 + sq];
  egAcc += PST_EG_TABLE[piece * 64 + sq];
  phaseAcc += PHASE_WEIGHT[type];

  let aLo: number;
  let aHi: number;
  if (type === KNIGHT) {
    aLo = KNIGHT_ATTACKS_LO[sq];
    aHi = KNIGHT_ATTACKS_HI[sq];
  } else {
    if (type === BISHOP) bishopAttacks(sq, board.occLo, board.occHi, slideOut);
    else if (type === ROOK) rookAttacks(sq, board.occLo, board.occHi, slideOut);
    else queenAttacks(sq, board.occLo, board.occHi, slideOut);
    aLo = slideOut[0];
    aHi = slideOut[1];
  }

  const mobility = popcount(aLo & areaLo, aHi & areaHi) - MOBILITY_BASE[type];
  mgAcc += mobility * MOBILITY_MG[type];
  egAcc += mobility * MOBILITY_EG[type];

  if ((aLo & ringLo) !== 0 || (aHi & ringHi) !== 0) {
    attackers++;
    attackWeight += KING_ATTACK_WEIGHT[type];
  }

  if (type === ROOK) {
    const f = sq & 7;
    if (((ownPawnLo & FILE_LO[f]) | (ownPawnHi & FILE_HI[f])) === 0) {
      if (((oppPawnLo & FILE_LO[f]) | (oppPawnHi & FILE_HI[f])) === 0) {
        mgAcc += ROOK_OPEN_MG;
        egAcc += ROOK_OPEN_EG;
      } else {
        mgAcc += ROOK_SEMI_OPEN_MG;
        egAcc += ROOK_SEMI_OPEN_EG;
      }
    }
  }
}

function evalPawn(c: Color, sq: number): void {
  const piece = c * 6 + PAWN;
  mgAcc += PST_MG_TABLE[piece * 64 + sq];
  egAcc += PST_EG_TABLE[piece * 64 + sq];
  const i = c * 64 + sq;
  if (((PASSED_LO[i] & oppPawnLo) | (PASSED_HI[i] & oppPawnHi)) === 0) {
    const rel = c === WHITE ? sq >> 3 : 7 - (sq >> 3);
    mgAcc += PASSED_PAWN_MG[rel];
    egAcc += PASSED_PAWN_EG[rel];
  }
}

/** Evaluates everything belonging to colour `c` (its own pieces and the danger to the OTHER king). */
function evalSide(board: Board, c: Color): void {
  const them = c ^ 1;
  const ownBase = c * 6;
  const oppBase = them * 6;
  ownPawnLo = board.bbLo[ownBase + PAWN];
  ownPawnHi = board.bbHi[ownBase + PAWN];
  oppPawnLo = board.bbLo[oppBase + PAWN];
  oppPawnHi = board.bbHi[oppBase + PAWN];
  mgAcc = 0;
  egAcc = 0;
  attackers = 0;
  attackWeight = 0;

  // Mobility area: not own pieces, not squares attacked by enemy pawns.
  let epLo: number;
  let epHi: number;
  let lo: number;
  let hi: number;

  if (them === WHITE) {
    const aLo = oppPawnLo & ~FILE_LO[0];
    const aHi = oppPawnHi & ~FILE_HI[0];
    const hLo = oppPawnLo & ~FILE_LO[7];
    const hHi = oppPawnHi & ~FILE_HI[7];

    epLo = (aLo << 7) | (hLo << 9);
    epHi = (aHi << 7) | (aLo >>> 25) | (hHi << 9) | (hLo >>> 23);
  } else {
    const hLo = oppPawnLo & ~FILE_LO[7];
    const hHi = oppPawnHi & ~FILE_HI[7];
    const aLo = oppPawnLo & ~FILE_LO[0];
    const aHi = oppPawnHi & ~FILE_HI[0];

    epLo = (hLo >>> 7) | (hHi << 25) | (aLo >>> 9) | (aHi << 23);
    epHi = (hHi >>> 7) | (aHi >>> 9);
  }

  areaLo = ~(board.colorLo[c] | epLo);
  areaHi = ~(board.colorHi[c] | epHi);

  // The enemy king zone: the king's square plus its neighbours.
  const enemyKing = board.kingSquare(them);
  ringLo = KING_ATTACKS_LO[enemyKing] | squareLo(enemyKing);
  ringHi = KING_ATTACKS_HI[enemyKing] | squareHi(enemyKing);

  // Knights, bishops, rooks, queens.
  for (let type = KNIGHT; type <= QUEEN; type++) {
    let pl = board.bbLo[ownBase + type];
    let ph = board.bbHi[ownBase + type];
    while (pl !== 0) {
      const sq = ctz32(pl);
      pl &= pl - 1;
      evalPiece(board, c, type, sq);
    }
    while (ph !== 0) {
      const sq = 32 + ctz32(ph);
      ph &= ph - 1;
      evalPiece(board, c, type, sq);
    }
  }

  if (popcount(board.bbLo[ownBase + BISHOP], board.bbHi[ownBase + BISHOP]) >= 2) {
    mgAcc += BISHOP_PAIR_MG;
    egAcc += BISHOP_PAIR_EG;
  }

  // Pawns: PST + passed.
  lo = ownPawnLo;
  hi = ownPawnHi;
  while (lo !== 0) {
    const sq = ctz32(lo);
    lo &= lo - 1;
    evalPawn(c, sq);
  }
  while (hi !== 0) {
    const sq = 32 + ctz32(hi);
    hi &= hi - 1;
    evalPawn(c, sq);
  }

  // Pawn structure per file: doubled and isolated.
  for (let f = 0; f < 8; f++) {
    const n = popcount(ownPawnLo & FILE_LO[f], ownPawnHi & FILE_HI[f]);
    if (n === 0) continue;
    if (n > 1) {
      mgAcc += (n - 1) * DOUBLED_PAWN_MG;
      egAcc += (n - 1) * DOUBLED_PAWN_EG;
    }
    if (((ownPawnLo & ADJ_LO[f]) | (ownPawnHi & ADJ_HI[f])) === 0) {
      mgAcc += n * ISOLATED_PAWN_MG;
      egAcc += n * ISOLATED_PAWN_EG;
    }
  }

  // King: PST + pawn shield.
  const ksq = board.kingSquare(c);
  const kingPiece = ownBase + KING;
  mgAcc += PST_MG_TABLE[kingPiece * 64 + ksq];
  egAcc += PST_EG_TABLE[kingPiece * 64 + ksq];
  const shield = popcount(ownPawnLo & SHIELD_LO[c * 64 + ksq], ownPawnHi & SHIELD_HI[c * 64 + ksq]);
  mgAcc += shield * KING_SHIELD_PAWN_MG;

  mgSide[c] = mgAcc;
  egSide[c] = egAcc;
  // `attackers`/`attackWeight` describe OUR pieces attacking THEIR king zone.
  dangerSide[them] =
    attackers >= 2 ? KING_DANGER_MG[Math.min(attackWeight, KING_DANGER_MG.length - 1)] : 0;
}

/** Static evaluation in centipawns from the side to move's point of view. */
export function evaluate(board: Board): number {
  phaseAcc = 0;
  evalSide(board, WHITE);
  evalSide(board, WHITE ^ 1);
  const mg = mgSide[0] - dangerSide[0] - (mgSide[1] - dangerSide[1]);
  const eg = egSide[0] - egSide[1];
  const phase = phaseAcc > TOTAL_PHASE ? TOTAL_PHASE : phaseAcc;
  const score = ((mg * phase + eg * (TOTAL_PHASE - phase)) / TOTAL_PHASE) | 0;
  return (board.sideToMove === WHITE ? score : -score) + TEMPO;
}

/** True if neither side can possibly deliver mate: no pawns/rooks/queens and at most one minor piece. */
export function insufficientMaterial(board: Board): boolean {
  const heavyLo =
    board.bbLo[W_PAWN] |
    board.bbLo[B_PAWN] |
    board.bbLo[W_ROOK] |
    board.bbLo[B_ROOK] |
    board.bbLo[W_QUEEN] |
    board.bbLo[B_QUEEN];
  const heavyHi =
    board.bbHi[W_PAWN] |
    board.bbHi[B_PAWN] |
    board.bbHi[W_ROOK] |
    board.bbHi[B_ROOK] |
    board.bbHi[W_QUEEN] |
    board.bbHi[B_QUEEN];
  if (heavyLo !== 0 || heavyHi !== 0) return false;
  const minorsLo =
    board.bbLo[W_KNIGHT] | board.bbLo[B_KNIGHT] | board.bbLo[W_BISHOP] | board.bbLo[B_BISHOP];
  const minorsHi =
    board.bbHi[W_KNIGHT] | board.bbHi[B_KNIGHT] | board.bbHi[W_BISHOP] | board.bbHi[B_BISHOP];
  return popcount(minorsLo, minorsHi) <= 1;
}

/** True if `color` has at least one knight, bishop, rook or queen (null-move safety test). */
export function hasNonPawnMaterial(board: Board, color: Color): boolean {
  const base = color * 6;
  const lo =
    board.bbLo[base + KNIGHT] |
    board.bbLo[base + BISHOP] |
    board.bbLo[base + ROOK] |
    board.bbLo[base + QUEEN];
  const hi =
    board.bbHi[base + KNIGHT] |
    board.bbHi[base + BISHOP] |
    board.bbHi[base + ROOK] |
    board.bbHi[base + QUEEN];
  return lo !== 0 || hi !== 0;
}
