/**
 * Fixed-size transposition table in typed arrays (struct-of-arrays, 12 bytes per entry).
 *
 *   keys   Int32  upper 32 bits of the Zobrist key (verification); the LOWER 32 bits select the slot
 *   moves  Int32  best / refutation move (0 = none)
 *   scores Int16  score (mate scores already made ply-independent by the caller)
 *   depths Int8   search depth
 *   flags  Uint8  bits 0-1 = bound type (0 = empty slot), bits 2-7 = age (0..63)
 *
 * Replacement (one slot per index, "depth-preferred with aging"): an entry is overwritten if
 * the slot is empty, belongs to an older search (age differs), holds the same position, or the
 * new depth is >= the stored depth. A same-position update that is a shallow non-exact bound
 * does not overwrite a much deeper entry.
 *
 * probe() fills the public fields score/depth/bound/move so no object is allocated per probe.
 */

export const BOUND_NONE = 0;
export const BOUND_LOWER = 1;
export const BOUND_UPPER = 2;
export const BOUND_EXACT = 3;

const BYTES_PER_ENTRY = 12;

export class TranspositionTable {
  private keys = new Int32Array(0);
  private moves = new Int32Array(0);
  private scores = new Int16Array(0);
  private depths = new Int8Array(0);
  private flags = new Uint8Array(0);
  private mask = 0;
  private age = 0;

  /** Number of slots (a power of two). */
  entries = 0;

  // Results of the last successful probe().
  score = 0;
  depth = 0;
  bound = BOUND_NONE;
  move = 0;

  constructor(sizeMb = 16) {
    this.resize(sizeMb);
  }

  /** Reallocates the table (all contents are lost). The slot count is the largest power of two that fits. */
  resize(sizeMb: number): void {
    const budget = (Math.max(1, Math.floor(sizeMb)) * 1024 * 1024) / BYTES_PER_ENTRY;
    let n = 1024;
    while (n * 2 <= budget) n *= 2;
    this.entries = n;
    this.mask = n - 1;
    this.keys = new Int32Array(n);
    this.moves = new Int32Array(n);
    this.scores = new Int16Array(n);
    this.depths = new Int8Array(n);
    this.flags = new Uint8Array(n);
    this.age = 0;
  }

  clear(): void {
    this.keys.fill(0);
    this.moves.fill(0);
    this.scores.fill(0);
    this.depths.fill(0);
    this.flags.fill(0);
    this.age = 0;
  }

  /** Call once at the start of every search so old entries become replaceable. */
  newSearch(): void {
    this.age = (this.age + 1) & 63;
  }

  /** Looks the position up. On a hit, score/depth/bound/move hold the stored data. */
  probe(hashLo: number, hashHi: number): boolean {
    const i = hashLo & this.mask;
    const f = this.flags[i];
    if ((f & 3) === BOUND_NONE || this.keys[i] !== hashHi) return false;
    this.score = this.scores[i];
    this.depth = this.depths[i];
    this.bound = f & 3;
    this.move = this.moves[i];
    return true;
  }

  store(
    hashLo: number,
    hashHi: number,
    depth: number,
    score: number,
    bound: number,
    move: number,
  ): void {
    const i = hashLo & this.mask;
    const oldFlags = this.flags[i];
    const oldBound = oldFlags & 3;
    const sameKey = oldBound !== BOUND_NONE && this.keys[i] === hashHi;
    if (oldBound !== BOUND_NONE) {
      if (sameKey) {
        if (bound !== BOUND_EXACT && depth + 3 < this.depths[i]) return;
      } else if (oldFlags >> 2 === this.age && depth < this.depths[i]) {
        return;
      }
    }
    // Keep the old best move when the same position is re-stored without one.
    const storedMove = move === 0 && sameKey ? this.moves[i] : move;
    this.keys[i] = hashHi;
    this.moves[i] = storedMove;
    this.scores[i] = score;
    this.depths[i] = depth > 127 ? 127 : depth;
    this.flags[i] = bound | (this.age << 2);
  }

  /** Permille (0..1000) of sampled slots holding data from the current search. */
  hashfull(): number {
    const sample = Math.min(1000, this.entries);
    let used = 0;
    for (let i = 0; i < sample; i++) {
      const f = this.flags[i];
      if ((f & 3) !== BOUND_NONE && f >> 2 === this.age) used++;
    }
    return Math.floor((used * 1000) / sample);
  }
}
