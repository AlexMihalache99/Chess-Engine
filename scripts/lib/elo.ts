/**
 * Elo statistics for match results (logistic model):
 *   elo(score) = -400 * log10(1 / score - 1)
 * The confidence interval uses the trinomial (win/draw/loss) variance of the score.
 */

export interface Wdl {
  wins: number;
  draws: number;
  losses: number;
}

export interface EloEstimate {
  games: number;
  /** (wins + draws / 2) / games */
  score: number;
  /** Elo difference of the first engine over the second (+Infinity / -Infinity at 100% / 0%). */
  elo: number;
  /** Half-width of the 95% confidence interval in Elo (Infinity if it reaches 0% or 100%). */
  errorElo95: number;
  /** Likelihood of superiority: probability that the first engine is really stronger. */
  los: number;
}

export function eloFromScore(score: number): number {
  if (score <= 0) return -Infinity;
  if (score >= 1) return Infinity;
  return -400 * Math.log10(1 / score - 1);
}

/**
 * Error function (Abramowitz & Stegun 7.1.26, absolute error below 1.5e-7). The approximation
 * returns about 1e-9 at 0, so 0 is handled exactly: equal wins and losses give LOS = 0.5.
 */
export function erf(x: number): number {
  if (x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-a * a));
}

export function estimateElo(result: Wdl): EloEstimate {
  const { wins, draws, losses } = result;
  for (const value of [wins, draws, losses]) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError('wins, draws and losses must be non-negative numbers');
    }
  }
  const games = wins + draws + losses;
  if (games === 0) throw new RangeError('at least one game is required');

  const score = (wins + draws / 2) / games;
  const variance =
    (wins * (1 - score) ** 2 + draws * (0.5 - score) ** 2 + losses * score ** 2) / games;
  const stdError = Math.sqrt(variance / games);
  const lower = eloFromScore(Math.max(0, score - 1.96 * stdError));
  const upper = eloFromScore(Math.min(1, score + 1.96 * stdError));
  const half = (upper - lower) / 2;

  const decisive = wins + losses;
  const los = decisive === 0 ? 0.5 : 0.5 * (1 + erf((wins - losses) / Math.sqrt(2 * decisive)));

  return {
    games,
    score,
    elo: eloFromScore(score),
    errorElo95: Number.isNaN(half) ? Infinity : half,
    los,
  };
}

/** Rating of the first engine given its result against an anchor of known rating. */
export function ratingFromAnchor(
  result: Wdl,
  anchorRating: number,
  anchorError = 0,
): { rating: number; error: number } {
  const estimate = estimateElo(result);
  return {
    rating: anchorRating + estimate.elo,
    error: Math.hypot(estimate.errorElo95, anchorError),
  };
}
