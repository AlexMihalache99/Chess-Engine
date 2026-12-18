/**
 * Which incoming challenges to accept. Pure function: easy to test, no I/O.
 * The decline reasons are the ones the Lichess API knows; the challenger sees them.
 */

import type { ChallengeConfig } from './config.js';
import type { Challenge } from './events.js';

export type DeclineReason =
  | 'generic'
  | 'later'
  | 'tooFast'
  | 'tooSlow'
  | 'timeControl'
  | 'rated'
  | 'casual'
  | 'standard'
  | 'variant'
  | 'noBot'
  | 'onlyBot';

export type Decision = { accept: true } | { accept: false; reason: DeclineReason; detail: string };

export interface PolicyContext {
  /** Our own lower-case user id. */
  myId: string;
  /** Games running now plus challenges accepted but not yet started. */
  activeGames: number;
  /** Running games against this challenger. */
  gamesWithChallenger: number;
}

export function decideChallenge(
  challenge: Challenge,
  config: ChallengeConfig,
  ctx: PolicyContext,
): Decision {
  const no = (reason: DeclineReason, detail: string): Decision => ({
    accept: false,
    reason,
    detail,
  });
  const listed = (names: readonly string[]): boolean =>
    names.some((name) => name.toLowerCase() === challenge.challengerId);

  if (challenge.challengerId === ctx.myId) return no('generic', 'our own challenge');
  if (listed(config.blockList)) return no('generic', 'challenger is blocked');
  if (config.allowList.length > 0 && !listed(config.allowList)) {
    return no('generic', 'challenger is not on the allow list');
  }

  if (challenge.challengerIsBot && !config.acceptBots) return no('noBot', 'bots not accepted');
  if (!challenge.challengerIsBot && config.onlyBots) return no('onlyBot', 'only bots accepted');
  if (!challenge.challengerIsBot && !config.acceptHumans) {
    return no('generic', 'humans not accepted');
  }

  if (!config.variants.includes(challenge.variant)) {
    const onlyStandard = config.variants.length === 1 && config.variants[0] === 'standard';
    return no(onlyStandard ? 'standard' : 'variant', `variant ${challenge.variant}`);
  }

  if (challenge.clockType !== 'clock') return no('timeControl', 'only real-time games');
  if (challenge.speed === 'ultraBullet' || !config.speeds.includes(challenge.speed)) {
    return no('timeControl', `speed ${challenge.speed}`);
  }
  if (challenge.baseSec < config.minBaseSec || challenge.incrementSec < config.minIncrementSec) {
    return no('tooFast', `${challenge.baseSec}+${challenge.incrementSec}`);
  }
  if (challenge.baseSec > config.maxBaseSec || challenge.incrementSec > config.maxIncrementSec) {
    return no('tooSlow', `${challenge.baseSec}+${challenge.incrementSec}`);
  }

  if (challenge.rated && !config.modes.includes('rated')) return no('casual', 'rated game');
  if (!challenge.rated && !config.modes.includes('casual')) return no('rated', 'casual game');

  if (ctx.activeGames >= config.concurrency) return no('later', 'all game slots are in use');
  if (ctx.gamesWithChallenger >= config.maxGamesPerUser) {
    return no('later', 'too many games with this player');
  }
  return { accept: true };
}
