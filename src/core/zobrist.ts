/**
 * Zobrist hashing keys.
 *
 * A 64-bit key is stored as two Int32 halves (…_LO, …_HI). Keys come from a seeded
 * mulberry32 PRNG so hashes are reproducible across runs (important for tests, opening
 * book keys and debugging).
 *
 * Hash composition of a position:
 *   XOR of PIECE[piece*64+sq] over all pieces
 *   ^ SIDE                       if black to move
 *   ^ CASTLE[castlingRights]     (16-entry table, entry 0 = 0)
 *   ^ EP[file of ep square]      if an en-passant square is set (hashed whenever set)
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) | 0;
  };
}

const next32 = mulberry32(0x9e3779b9);

/** Index: piece * 64 + sq (piece 0..11). */
export const ZOBRIST_PIECE_LO = new Int32Array(12 * 64);
export const ZOBRIST_PIECE_HI = new Int32Array(12 * 64);
for (let i = 0; i < 12 * 64; i++) {
  ZOBRIST_PIECE_LO[i] = next32();
  ZOBRIST_PIECE_HI[i] = next32();
}

/** Index: castling rights bitmask 0..15. */
export const ZOBRIST_CASTLE_LO = new Int32Array(16);
export const ZOBRIST_CASTLE_HI = new Int32Array(16);
{
  const baseLo: number[] = [];
  const baseHi: number[] = [];
  for (let i = 0; i < 4; i++) {
    baseLo.push(next32());
    baseHi.push(next32());
  }
  for (let rights = 1; rights < 16; rights++) {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < 4; i++) {
      if ((rights & (1 << i)) !== 0) {
        lo ^= baseLo[i];
        hi ^= baseHi[i];
      }
    }
    ZOBRIST_CASTLE_LO[rights] = lo;
    ZOBRIST_CASTLE_HI[rights] = hi;
  }
}

/** Index: file of the en-passant square (0..7). */
export const ZOBRIST_EP_LO = new Int32Array(8);
export const ZOBRIST_EP_HI = new Int32Array(8);
for (let f = 0; f < 8; f++) {
  ZOBRIST_EP_LO[f] = next32();
  ZOBRIST_EP_HI[f] = next32();
}

export const ZOBRIST_SIDE_LO: number = next32();
export const ZOBRIST_SIDE_HI: number = next32();
