/**
 * Legal move generation.
 *
 * Strategy (the standard "checkers + pins" approach, no make/test/unmake needed):
 *  1. Find the checkers of our king and the pinned pieces (with the line each may move on).
 *  2. Double check  -> only king moves.
 *     Single check  -> non-king moves must capture the checker or block (mask = checker | between).
 *     No check      -> mask = everything.
 *  3. Non-king pieces: targets = attacks & ~own & mask, further restricted to the pin line
 *     if the piece is pinned.
 *  4. King: every destination is tested with the king REMOVED from the occupancy, so a slider
 *     cannot "see through" the king's current square.
 *  5. En passant is verified by simulating the resulting occupancy (handles the horizontal
 *     discovered check where both pawns leave the rank).
 *  6. Castling: not in check, path empty, king's transit squares not attacked.
 *
 * Module-level variables carry the per-call context (pins, masks, occupancy) so the helper
 * functions need few parameters and nothing is allocated. This is safe because generation is
 * synchronous and never re-entered; each worker thread has its own module instance.
 */

import {
  BETWEEN_HI,
  BETWEEN_LO,
  KING_ATTACKS_HI,
  KING_ATTACKS_LO,
  KNIGHT_ATTACKS_HI,
  KNIGHT_ATTACKS_LO,
  LINE_HI,
  LINE_LO,
  PAWN_ATTACKS_HI,
  PAWN_ATTACKS_LO,
  bishopAttacks,
  queenAttacks,
  rookAttacks,
} from '../core/attacks.js';
import { ctz32, popcount, squareHi, squareLo } from '../core/bitboard.js';
import type { Board } from '../core/board.js';
import {
  BISHOP,
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  WHITE,
  type Color,
} from '../core/types.js';
import {
  FLAG_CAPTURE,
  FLAG_CASTLE_K,
  FLAG_CASTLE_Q,
  FLAG_DOUBLE_PUSH,
  FLAG_EP,
  FLAG_QUIET,
  encodeMove,
  type MoveList,
} from './move.js';

// ---- per-call context -------------------------------------------------------------------
let checkersLo = 0;
let checkersHi = 0;
let pinnedLo = 0;
let pinnedHi = 0;
/** For a pinned piece on square s: the full line through the king and s. */
const pinLineLo = new Int32Array(64);
const pinLineHi = new Int32Array(64);

let cOccLo = 0;
let cOccHi = 0;
let cThemLo = 0;
let cThemHi = 0;
/** Squares a non-king, non-pawn piece may move to (check mask, no own pieces, captures only?). */
let cTgtLo = 0;
let cTgtHi = 0;
/** Squares a non-king move must land on to resolve a check (all squares if not in check). */
let cMaskLo = 0;
let cMaskHi = 0;
let cCapturesOnly = false;

const slideOut = new Int32Array(2);
const attackOut = new Int32Array(2);

function testBit(lo: number, hi: number, sq: number): boolean {
  return sq < 32 ? ((lo >>> sq) & 1) !== 0 : ((hi >>> (sq - 32)) & 1) !== 0;
}

/**
 * True if any piece of colour `by` attacks `sq` given an arbitrary occupancy.
 * Enemy pieces whose squares are in (exLo, exHi) are ignored (used for en passant, where
 * the captured pawn disappears). Unlike Board.isSquareAttacked, the occupancy is a parameter,
 * which lets us test king destinations with the king lifted off the board.
 */
export function isAttackedOcc(
  board: Board,
  sq: number,
  by: Color,
  occLo: number,
  occHi: number,
  exLo: number,
  exHi: number,
): boolean {
  const base = by * 6;
  const pi = (by ^ 1) * 64 + sq;
  if (
    (PAWN_ATTACKS_LO[pi] & board.bbLo[base + PAWN] & ~exLo) !== 0 ||
    (PAWN_ATTACKS_HI[pi] & board.bbHi[base + PAWN] & ~exHi) !== 0
  ) {
    return true;
  }
  if (
    (KNIGHT_ATTACKS_LO[sq] & board.bbLo[base + KNIGHT] & ~exLo) !== 0 ||
    (KNIGHT_ATTACKS_HI[sq] & board.bbHi[base + KNIGHT] & ~exHi) !== 0
  ) {
    return true;
  }
  if (
    (KING_ATTACKS_LO[sq] & board.bbLo[base + KING] & ~exLo) !== 0 ||
    (KING_ATTACKS_HI[sq] & board.bbHi[base + KING] & ~exHi) !== 0
  ) {
    return true;
  }
  const diagLo = (board.bbLo[base + BISHOP] | board.bbLo[base + QUEEN]) & ~exLo;
  const diagHi = (board.bbHi[base + BISHOP] | board.bbHi[base + QUEEN]) & ~exHi;
  if (diagLo !== 0 || diagHi !== 0) {
    bishopAttacks(sq, occLo, occHi, attackOut);
    if ((attackOut[0] & diagLo) !== 0 || (attackOut[1] & diagHi) !== 0) return true;
  }
  const orthoLo = (board.bbLo[base + ROOK] | board.bbLo[base + QUEEN]) & ~exLo;
  const orthoHi = (board.bbHi[base + ROOK] | board.bbHi[base + QUEEN]) & ~exHi;
  if (orthoLo !== 0 || orthoHi !== 0) {
    rookAttacks(sq, occLo, occHi, attackOut);
    if ((attackOut[0] & orthoLo) !== 0 || (attackOut[1] & orthoHi) !== 0) return true;
  }
  return false;
}

/**
 * `s` holds an enemy slider that lines up with our king on an otherwise-empty board.
 * No piece between -> it gives check. Exactly one piece between and it is ours -> pinned.
 */
function examineSlider(
  ksq: number,
  s: number,
  occLo: number,
  occHi: number,
  usLo: number,
  usHi: number,
): void {
  const i = ksq * 64 + s;
  const bLo = BETWEEN_LO[i] & occLo;
  const bHi = BETWEEN_HI[i] & occHi;
  if (bLo === 0 && bHi === 0) {
    checkersLo |= squareLo(s);
    checkersHi |= squareHi(s);
    return;
  }
  if (popcount(bLo, bHi) !== 1) return;
  if (((bLo & usLo) | (bHi & usHi)) === 0) return; // the single blocker is an enemy piece
  pinnedLo |= bLo;
  pinnedHi |= bHi;
  const blocker = bLo !== 0 ? ctz32(bLo) : 32 + ctz32(bHi);
  pinLineLo[blocker] = LINE_LO[i];
  pinLineHi[blocker] = LINE_HI[i];
}

function scanSliders(
  ksq: number,
  candLo: number,
  candHi: number,
  occLo: number,
  occHi: number,
  usLo: number,
  usHi: number,
): void {
  while (candLo !== 0) {
    const s = ctz32(candLo);
    candLo &= candLo - 1;
    examineSlider(ksq, s, occLo, occHi, usLo, usHi);
  }
  while (candHi !== 0) {
    const s = 32 + ctz32(candHi);
    candHi &= candHi - 1;
    examineSlider(ksq, s, occLo, occHi, usLo, usHi);
  }
}

/** Emits one move per target square; captures are flagged using the enemy bitboard. */
function addTargets(list: MoveList, from: number, tLo: number, tHi: number): void {
  while (tLo !== 0) {
    const to = ctz32(tLo);
    tLo &= tLo - 1;
    list.moves[list.count++] = encodeMove(
      from,
      to,
      0,
      ((cThemLo >>> to) & 1) !== 0 ? FLAG_CAPTURE : FLAG_QUIET,
    );
  }
  while (tHi !== 0) {
    const bit = ctz32(tHi);
    tHi &= tHi - 1;
    list.moves[list.count++] = encodeMove(
      from,
      32 + bit,
      0,
      ((cThemHi >>> bit) & 1) !== 0 ? FLAG_CAPTURE : FLAG_QUIET,
    );
  }
}

/** Queen, rook, bishop, knight promotions (captures-only mode emits the queen promotion only). */
function addPromotions(list: MoveList, from: number, to: number, flag: number): void {
  list.moves[list.count++] = encodeMove(from, to, QUEEN, flag);
  if (cCapturesOnly) return;
  list.moves[list.count++] = encodeMove(from, to, ROOK, flag);
  list.moves[list.count++] = encodeMove(from, to, BISHOP, flag);
  list.moves[list.count++] = encodeMove(from, to, KNIGHT, flag);
}

function genKnights(board: Board, list: MoveList, us: Color): void {
  const piece = us * 6 + KNIGHT;
  // A pinned knight can never move (no knight move stays on the pin line).
  let lo = board.bbLo[piece] & ~pinnedLo;
  let hi = board.bbHi[piece] & ~pinnedHi;
  while (lo !== 0) {
    const from = ctz32(lo);
    lo &= lo - 1;
    addTargets(list, from, KNIGHT_ATTACKS_LO[from] & cTgtLo, KNIGHT_ATTACKS_HI[from] & cTgtHi);
  }
  while (hi !== 0) {
    const from = 32 + ctz32(hi);
    hi &= hi - 1;
    addTargets(list, from, KNIGHT_ATTACKS_LO[from] & cTgtLo, KNIGHT_ATTACKS_HI[from] & cTgtHi);
  }
}

/** kind: 0 = bishop, 1 = rook, 2 = queen. */
function genSliderFrom(list: MoveList, from: number, kind: number): void {
  if (kind === 0) bishopAttacks(from, cOccLo, cOccHi, slideOut);
  else if (kind === 1) rookAttacks(from, cOccLo, cOccHi, slideOut);
  else queenAttacks(from, cOccLo, cOccHi, slideOut);
  let tLo = slideOut[0] & cTgtLo;
  let tHi = slideOut[1] & cTgtHi;
  if (testBit(pinnedLo, pinnedHi, from)) {
    tLo &= pinLineLo[from];
    tHi &= pinLineHi[from];
  }
  addTargets(list, from, tLo, tHi);
}

function genSliders(board: Board, list: MoveList, piece: number, kind: number): void {
  let lo = board.bbLo[piece];
  let hi = board.bbHi[piece];
  while (lo !== 0) {
    const from = ctz32(lo);
    lo &= lo - 1;
    genSliderFrom(list, from, kind);
  }
  while (hi !== 0) {
    const from = 32 + ctz32(hi);
    hi &= hi - 1;
    genSliderFrom(list, from, kind);
  }
}

/** En passant legality by simulating the occupancy after the capture. */
function epIsLegal(board: Board, us: Color, ksq: number, from: number, ep: number): boolean {
  const capSq = us === WHITE ? ep - 8 : ep + 8;
  const capLo = squareLo(capSq);
  const capHi = squareHi(capSq);
  const occLo = (cOccLo & ~squareLo(from) & ~capLo) | squareLo(ep);
  const occHi = (cOccHi & ~squareHi(from) & ~capHi) | squareHi(ep);
  return !isAttackedOcc(board, ksq, us ^ 1, occLo, occHi, capLo, capHi);
}

function genPawn(board: Board, list: MoveList, us: Color, ksq: number, from: number): void {
  let allowLo = cMaskLo;
  let allowHi = cMaskHi;
  if (testBit(pinnedLo, pinnedHi, from)) {
    allowLo &= pinLineLo[from];
    allowHi &= pinLineHi[from];
  }
  const white = us === WHITE;
  const push = white ? 8 : -8;
  const rank = from >> 3;
  const promoting = rank === (white ? 6 : 1);

  // Pushes.
  const one = from + push;
  if (!testBit(cOccLo, cOccHi, one)) {
    if (testBit(allowLo, allowHi, one)) {
      if (promoting) addPromotions(list, from, one, FLAG_QUIET);
      else if (!cCapturesOnly) list.moves[list.count++] = encodeMove(from, one, 0, FLAG_QUIET);
    }
    if (!cCapturesOnly && rank === (white ? 1 : 6)) {
      const two = one + push;
      if (!testBit(cOccLo, cOccHi, two) && testBit(allowLo, allowHi, two)) {
        list.moves[list.count++] = encodeMove(from, two, 0, FLAG_DOUBLE_PUSH);
      }
    }
  }

  // Captures.
  const pi = us * 64 + from;
  const atkLo = PAWN_ATTACKS_LO[pi];
  const atkHi = PAWN_ATTACKS_HI[pi];
  let cLo = atkLo & cThemLo & allowLo;
  let cHi = atkHi & cThemHi & allowHi;
  while (cLo !== 0) {
    const to = ctz32(cLo);
    cLo &= cLo - 1;
    if (promoting) addPromotions(list, from, to, FLAG_CAPTURE);
    else list.moves[list.count++] = encodeMove(from, to, 0, FLAG_CAPTURE);
  }
  while (cHi !== 0) {
    const to = 32 + ctz32(cHi);
    cHi &= cHi - 1;
    if (promoting) addPromotions(list, from, to, FLAG_CAPTURE);
    else list.moves[list.count++] = encodeMove(from, to, 0, FLAG_CAPTURE);
  }

  // En passant (independent of the check/pin masks: epIsLegal tests the real result).
  const ep = board.epSquare;
  if (ep >= 0 && testBit(atkLo, atkHi, ep) && epIsLegal(board, us, ksq, from, ep)) {
    list.moves[list.count++] = encodeMove(from, ep, 0, FLAG_EP);
  }
}

function genPawns(board: Board, list: MoveList, us: Color, ksq: number): void {
  const piece = us * 6 + PAWN;
  let lo = board.bbLo[piece];
  let hi = board.bbHi[piece];
  while (lo !== 0) {
    const from = ctz32(lo);
    lo &= lo - 1;
    genPawn(board, list, us, ksq, from);
  }
  while (hi !== 0) {
    const from = 32 + ctz32(hi);
    hi &= hi - 1;
    genPawn(board, list, us, ksq, from);
  }
}

function genKing(board: Board, list: MoveList, us: Color, ksq: number, nChecks: number): void {
  const them = us ^ 1;
  let lo = KING_ATTACKS_LO[ksq] & ~board.colorLo[us] & (cCapturesOnly ? cThemLo : -1);
  let hi = KING_ATTACKS_HI[ksq] & ~board.colorHi[us] & (cCapturesOnly ? cThemHi : -1);
  // Occupancy without the king, so sliders attack "through" its current square.
  const occLo = cOccLo & ~squareLo(ksq);
  const occHi = cOccHi & ~squareHi(ksq);
  while (lo !== 0) {
    const to = ctz32(lo);
    lo &= lo - 1;
    if (!isAttackedOcc(board, to, them, occLo, occHi, 0, 0)) {
      list.moves[list.count++] = encodeMove(
        ksq,
        to,
        0,
        ((cThemLo >>> to) & 1) !== 0 ? FLAG_CAPTURE : FLAG_QUIET,
      );
    }
  }
  while (hi !== 0) {
    const bit = ctz32(hi);
    hi &= hi - 1;
    const to = 32 + bit;
    if (!isAttackedOcc(board, to, them, occLo, occHi, 0, 0)) {
      list.moves[list.count++] = encodeMove(
        ksq,
        to,
        0,
        ((cThemHi >>> bit) & 1) !== 0 ? FLAG_CAPTURE : FLAG_QUIET,
      );
    }
  }

  if (cCapturesOnly || nChecks !== 0) return;

  // Castling. Rights imply king and rook are on their home squares (maintained by make/FEN).
  const rights = board.castlingRights;
  const base = us === WHITE ? 0 : 56;
  if (ksq !== base + 4) return;
  if ((rights & (us === WHITE ? CASTLE_WK : CASTLE_BK)) !== 0) {
    const f = base + 5;
    const g = base + 6;
    if (
      !testBit(cOccLo, cOccHi, f) &&
      !testBit(cOccLo, cOccHi, g) &&
      !board.isSquareAttacked(f, them) &&
      !board.isSquareAttacked(g, them)
    ) {
      list.moves[list.count++] = encodeMove(ksq, g, 0, FLAG_CASTLE_K);
    }
  }
  if ((rights & (us === WHITE ? CASTLE_WQ : CASTLE_BQ)) !== 0) {
    const d = base + 3;
    const c = base + 2;
    const b = base + 1;
    if (
      !testBit(cOccLo, cOccHi, d) &&
      !testBit(cOccLo, cOccHi, c) &&
      !testBit(cOccLo, cOccHi, b) &&
      !board.isSquareAttacked(d, them) &&
      !board.isSquareAttacked(c, them)
    ) {
      list.moves[list.count++] = encodeMove(ksq, c, 0, FLAG_CASTLE_Q);
    }
  }
}

/**
 * Fills `list` with all LEGAL moves for the side to move (list.count is reset first).
 *
 * capturesOnly = true: only captures (incl. en passant) and queen promotions. Intended for
 * quiescence search; when in check the search should call the full generator instead.
 */
export function generateMoves(board: Board, list: MoveList, capturesOnly = false): void {
  list.count = 0;
  const us = board.sideToMove;
  const them = us ^ 1;
  const usBase = us * 6;
  const themBase = them * 6;
  const ksq = board.kingSquare(us);

  cOccLo = board.occLo;
  cOccHi = board.occHi;
  cThemLo = board.colorLo[them];
  cThemHi = board.colorHi[them];
  cCapturesOnly = capturesOnly;
  const usLo = board.colorLo[us];
  const usHi = board.colorHi[us];

  // 1. Checkers (non-sliders directly, sliders via the pin scan) and pins.
  const pi = us * 64 + ksq;
  checkersLo =
    (PAWN_ATTACKS_LO[pi] & board.bbLo[themBase + PAWN]) |
    (KNIGHT_ATTACKS_LO[ksq] & board.bbLo[themBase + KNIGHT]);
  checkersHi =
    (PAWN_ATTACKS_HI[pi] & board.bbHi[themBase + PAWN]) |
    (KNIGHT_ATTACKS_HI[ksq] & board.bbHi[themBase + KNIGHT]);
  pinnedLo = 0;
  pinnedHi = 0;
  const rqLo = board.bbLo[themBase + ROOK] | board.bbLo[themBase + QUEEN];
  const rqHi = board.bbHi[themBase + ROOK] | board.bbHi[themBase + QUEEN];
  const bqLo = board.bbLo[themBase + BISHOP] | board.bbLo[themBase + QUEEN];
  const bqHi = board.bbHi[themBase + BISHOP] | board.bbHi[themBase + QUEEN];
  rookAttacks(ksq, 0, 0, slideOut);
  scanSliders(ksq, slideOut[0] & rqLo, slideOut[1] & rqHi, cOccLo, cOccHi, usLo, usHi);
  bishopAttacks(ksq, 0, 0, slideOut);
  scanSliders(ksq, slideOut[0] & bqLo, slideOut[1] & bqHi, cOccLo, cOccHi, usLo, usHi);

  const nChecks = popcount(checkersLo, checkersHi);

  // 2. Non-king moves (impossible in double check).
  if (nChecks < 2) {
    cMaskLo = -1;
    cMaskHi = -1;
    if (nChecks === 1) {
      const checker = checkersLo !== 0 ? ctz32(checkersLo) : 32 + ctz32(checkersHi);
      cMaskLo = BETWEEN_LO[ksq * 64 + checker] | checkersLo;
      cMaskHi = BETWEEN_HI[ksq * 64 + checker] | checkersHi;
    }
    cTgtLo = cMaskLo & ~usLo & (capturesOnly ? cThemLo : -1);
    cTgtHi = cMaskHi & ~usHi & (capturesOnly ? cThemHi : -1);
    genKnights(board, list, us);
    genSliders(board, list, usBase + BISHOP, 0);
    genSliders(board, list, usBase + ROOK, 1);
    genSliders(board, list, usBase + QUEEN, 2);
    genPawns(board, list, us, ksq);
  }

  // 3. King moves and castling.
  genKing(board, list, us, ksq, nChecks);
}
