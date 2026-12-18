/**
 * The bot: keeps the event stream open (reconnecting with backoff), applies the challenge policy,
 * and runs one GameSession per game. After a restart Lichess re-sends every game in progress and
 * the bot simply continues them.
 */

import { GameSession, type GameApi } from './game.js';
import type { BotConfig } from './config.js';
import {
  parseIncomingEvent,
  type AccountInfo,
  type Challenge,
  type IncomingEvent,
} from './events.js';
import { decideChallenge, type DeclineReason, type Decision } from './policy.js';
import type { EngineSession } from './uci-client.js';
import { Backoff, errorMessage, sleep, type Logger } from './util.js';

export interface BotApi extends GameApi {
  getAccount(): Promise<AccountInfo>;
  getOngoingGames(): Promise<string[]>;
  streamEvents(signal: AbortSignal): AsyncIterable<unknown>;
  acceptChallenge(id: string): Promise<void>;
  declineChallenge(id: string, reason: DeclineReason): Promise<void>;
}

export interface BotDeps {
  api: BotApi;
  config: BotConfig;
  engineFactory: () => Promise<EngineSession>;
  log: Logger;
}

/** An accepted challenge counts as a used slot until its game starts (or after this long). */
const RESERVATION_MS = 30_000;

export class LichessBot {
  private readonly games = new Map<string, Promise<void>>();
  private readonly opponents = new Map<string, string>();
  private readonly reserved = new Map<string, number>();
  private accepting = true;
  private me: AccountInfo | null = null;

  constructor(private readonly deps: BotDeps) {}

  get activeGames(): number {
    return this.games.size;
  }

  /** Decline all new challenges (graceful shutdown); running games continue. */
  stopAccepting(): void {
    this.accepting = false;
  }

  /** Resolves when no game is running. */
  async whenIdle(): Promise<void> {
    while (this.games.size > 0) await Promise.allSettled([...this.games.values()]);
  }

  /** Runs until `signal` aborts, then waits for the game sessions to wind down. */
  async run(signal: AbortSignal): Promise<void> {
    const { api, log } = this.deps;
    const me = await api.getAccount();
    if (me.title !== 'BOT') {
      throw new Error(
        `account ${me.username} is not a BOT account (title: ${me.title ?? 'none'}); ` +
          'upgrade it first, see docs/lichess-deployment.md',
      );
    }
    this.me = me;
    log.info(`connected as ${me.username}`);

    const backoff = new Backoff(1000, 60_000);
    while (!signal.aborted) {
      try {
        for (const gameId of await api.getOngoingGames()) this.startGame(gameId, signal);
        for await (const raw of api.streamEvents(signal)) {
          backoff.reset();
          const event = parseIncomingEvent(raw);
          if (event !== null) await this.onEvent(event, signal);
        }
        log.warn('the event stream was closed by the server');
      } catch (error) {
        if (signal.aborted) break;
        log.warn(`event stream error: ${errorMessage(error)}`);
      }
      if (!signal.aborted) await sleep(backoff.next(), signal);
    }
    await this.whenIdle();
  }

  private async onEvent(event: IncomingEvent, signal: AbortSignal): Promise<void> {
    switch (event.type) {
      case 'challenge':
        await this.onChallenge(event.challenge);
        break;
      case 'challengeCanceled':
      case 'challengeDeclined':
        this.reserved.delete(event.challengeId);
        break;
      case 'gameStart': {
        const oldest = this.reserved.keys().next();
        if (!oldest.done) this.reserved.delete(oldest.value);
        if (event.opponentId !== undefined) this.opponents.set(event.gameId, event.opponentId);
        this.startGame(event.gameId, signal);
        break;
      }
      case 'gameFinish':
        this.opponents.delete(event.gameId);
        break;
    }
  }

  private async onChallenge(challenge: Challenge): Promise<void> {
    const { api, config, log } = this.deps;
    const me = this.me;
    if (me === null || challenge.challengerId === me.id) return;

    const now = Date.now();
    for (const [id, since] of this.reserved) {
      if (now - since > RESERVATION_MS) this.reserved.delete(id);
    }
    let decision: Decision;
    if (this.accepting) {
      decision = decideChallenge(challenge, config.challenge, {
        myId: me.id,
        activeGames: this.games.size + this.reserved.size,
        gamesWithChallenger: [...this.opponents.values()].filter(
          (id) => id === challenge.challengerId,
        ).length,
      });
    } else {
      decision = { accept: false, reason: 'later', detail: 'shutting down' };
    }

    const label = `${challenge.challengerName} ${challenge.baseSec}+${challenge.incrementSec} ${challenge.speed} ${challenge.rated ? 'rated' : 'casual'}`;
    try {
      if (decision.accept) {
        this.reserved.set(challenge.id, now);
        log.info(`accepting challenge ${challenge.id} (${label})`);
        await api.acceptChallenge(challenge.id);
      } else {
        log.info(
          `declining challenge ${challenge.id} (${label}): ${decision.reason}, ${decision.detail}`,
        );
        await api.declineChallenge(challenge.id, decision.reason);
      }
    } catch (error) {
      this.reserved.delete(challenge.id);
      log.warn(`challenge ${challenge.id}: ${errorMessage(error)}`);
    }
  }

  private startGame(gameId: string, signal: AbortSignal): void {
    const me = this.me;
    if (me === null || this.games.has(gameId)) return;
    const session = new GameSession(gameId, {
      api: this.deps.api,
      config: this.deps.config,
      engineFactory: this.deps.engineFactory,
      myId: me.id,
      myName: me.username,
      log: this.deps.log,
    });
    const task = session
      .run(signal)
      .catch((error: unknown) => {
        this.deps.log.error(`game ${gameId} crashed: ${errorMessage(error)}`);
      })
      .finally(() => {
        this.games.delete(gameId);
        this.opponents.delete(gameId);
      });
    this.games.set(gameId, task);
  }
}
