/**
 * One game: follows the game stream, asks the engine for a move whenever it is our turn, plays
 * it, and handles chat, draw offers, resignation, opponent disconnects and stream reconnects.
 *
 * The position is rebuilt from the full move list of every state event (the stream is the single
 * source of truth), so reconnecting or restarting the bot mid-game just works: Lichess re-sends
 * `gameFull` on every new connection.
 */

import { popcount } from '../core/bitboard.js';
import { Board } from '../core/board.js';
import { START_FEN } from '../core/fen.js';
import { BLACK, WHITE } from '../core/types.js';
import { MoveList, moveToUci } from '../movegen/move.js';
import { generateMoves } from '../movegen/movegen.js';
import { parseMove } from '../movegen/notation.js';
import { ENGINE_NAME, ENGINE_VERSION } from '../uci/engine-info.js';
import { setupPosition } from '../uci/position.js';
import { LichessHttpError } from './api.js';
import type { BotConfig } from './config.js';
import {
  shouldAcceptDraw,
  shouldOfferDraw,
  shouldResign,
  updateTrackers,
  type Trackers,
} from './decisions.js';
import { parseGameEvent, type GameState, type GameStreamEvent } from './events.js';
import type { EngineSession } from './uci-client.js';
import { Backoff, errorMessage, sleep, type Logger } from './util.js';

export interface GameApi {
  streamGame(gameId: string, signal: AbortSignal): AsyncIterable<unknown>;
  makeMove(gameId: string, uci: string, offerDraw: boolean): Promise<void>;
  resign(gameId: string): Promise<void>;
  abort(gameId: string): Promise<void>;
  handleDraw(gameId: string, accept: boolean): Promise<void>;
  chat(gameId: string, room: 'player' | 'spectator', text: string): Promise<void>;
  claimVictory(gameId: string): Promise<void>;
}

export interface GameDeps {
  api: GameApi;
  config: BotConfig;
  engineFactory: () => Promise<EngineSession>;
  /** Our lower-case user id and display name. */
  myId: string;
  myName: string;
  log: Logger;
}

type FullEvent = Extract<GameStreamEvent, { type: 'gameFull' }>;
type ChatEvent = Extract<GameStreamEvent, { type: 'chatLine' }>;
type GoneEvent = Extract<GameStreamEvent, { type: 'opponentGone' }>;

const ONGOING = new Set(['created', 'started']);

/** Replaces {me} and {opponent}; any other {word} is removed. */
export function renderMessage(template: string, vars: { me: string; opponent: string }): string {
  return template
    .replace(/\{(\w+)\}/g, (_match, key: string) =>
      key === 'me' ? vars.me : key === 'opponent' ? vars.opponent : '',
    )
    .trim();
}

function firstLegalMove(board: Board): string | null {
  const list = new MoveList();
  generateMoves(board, list);
  return list.count > 0 ? moveToUci(list.moves[0]) : null;
}

export class GameSession {
  private signal: AbortSignal = new AbortController().signal;
  private color: 'white' | 'black' | null = null;
  private startFen = START_FEN;
  private opponentName = '?';
  private finished = false;
  private greeted = false;
  private engine: EngineSession | null = null;
  private readonly board = new Board();
  private readonly trackers: Trackers = { resignCount: 0, drawCount: 0, lastScoreCp: null };
  private movedAtPly = -1;
  private lastDrawAnswerPly = -1;
  private currentPly = 0;
  private abortTimer: ReturnType<typeof setTimeout> | null = null;
  private claimTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly gameId: string,
    private readonly deps: GameDeps,
  ) {}

  /** Plays the game until it is over or `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    this.signal = signal;
    const backoff = new Backoff(1000, 30_000);
    try {
      while (!signal.aborted && !this.finished) {
        try {
          for await (const raw of this.deps.api.streamGame(this.gameId, signal)) {
            backoff.reset();
            const event = parseGameEvent(raw);
            if (event !== null) await this.handle(event);
            if (this.finished) break;
          }
        } catch (error) {
          if (signal.aborted) break;
          this.deps.log.warn(`game ${this.gameId}: ${errorMessage(error)}`);
        }
        if (!this.finished && !signal.aborted) await sleep(backoff.next(), signal);
      }
    } finally {
      this.clearTimers();
      await this.discardEngine();
    }
  }

  private async handle(event: GameStreamEvent): Promise<void> {
    switch (event.type) {
      case 'gameFull':
        await this.onFull(event);
        break;
      case 'gameState':
        await this.onState(event.state);
        break;
      case 'chatLine':
        await this.onChat(event);
        break;
      case 'opponentGone':
        this.onOpponentGone(event);
        break;
    }
  }

  private async onFull(event: FullEvent): Promise<void> {
    const { myId, config, log, api } = this.deps;
    if (event.white.id === myId) this.color = 'white';
    else if (event.black.id === myId) this.color = 'black';
    else {
      log.error(`game ${this.gameId}: we are not one of the players`);
      this.finished = true;
      return;
    }
    this.opponentName = (this.color === 'white' ? event.black : event.white).name;

    if (event.variant !== 'standard' && event.variant !== 'fromPosition') {
      log.error(`game ${this.gameId}: unsupported variant ${event.variant}; resigning`);
      await this.safe(() => api.resign(this.gameId));
      this.finished = true;
      return;
    }
    this.startFen = event.initialFen === 'startpos' ? START_FEN : event.initialFen;

    if (!this.greeted) {
      this.greeted = true;
      log.info(
        `game ${this.gameId}: ${event.white.name} vs ${event.black.name} (${event.rated ? 'rated' : 'casual'})`,
      );
      await this.say('player', config.game.greeting.hello);
      await this.say('spectator', config.game.greeting.helloSpectators);
    }
    await this.onState(event.state);
  }

  private async onState(state: GameState): Promise<void> {
    if (this.finished || this.color === null) return;
    const { log, config } = this.deps;

    if (!ONGOING.has(state.status)) {
      this.finished = true;
      this.clearTimers();
      log.info(
        `game ${this.gameId} over: ${state.status}${state.winner === undefined ? '' : `, winner ${state.winner}`}`,
      );
      await this.say('player', config.game.greeting.goodbye);
      await this.say('spectator', config.game.greeting.goodbyeSpectators);
      return;
    }

    setupPosition(this.board, this.startFen, state.moves);
    const ply = state.moves.length;
    this.currentPly = ply;
    const mine = this.color === 'white' ? WHITE : BLACK;
    const ourTurn = this.board.sideToMove === mine;

    if (ourTurn || ply >= 2) this.disarmAbort();
    else this.armAbort();

    await this.answerDraw(state, ply);
    if (!ourTurn || this.movedAtPly === ply) return;
    await this.playMove(state, ply);
  }

  private async playMove(state: GameState, ply: number): Promise<void> {
    const { api, config, log } = this.deps;
    let bestMove: string | null = null;
    let scoreCp: number | null = null;
    try {
      this.engine ??= await this.deps.engineFactory();
      const outcome = await this.engine.search(this.startFen, state.moves, {
        wtime: state.wtime,
        btime: state.btime,
        winc: state.winc,
        binc: state.binc,
      });
      bestMove = outcome.bestMove;
      scoreCp = outcome.scoreCp;
    } catch (error) {
      log.error(`game ${this.gameId}: engine failure: ${errorMessage(error)}`);
      await this.discardEngine();
    }

    if (bestMove === null || parseMove(this.board, bestMove) === 0) {
      if (bestMove !== null) log.error(`game ${this.gameId}: illegal engine move ${bestMove}`);
      // Never lose on time because of an engine problem: play any legal move.
      bestMove = firstLegalMove(this.board);
      scoreCp = null;
    }
    if (bestMove === null) return; // no legal move: the game is over and the stream will say so

    updateTrackers(this.trackers, scoreCp, config.game);
    if (shouldResign(this.trackers, config.game)) {
      log.info(`game ${this.gameId}: resigning (score ${String(scoreCp)})`);
      await this.safe(() => api.resign(this.gameId));
      return;
    }
    const pieces = popcount(this.board.occLo, this.board.occHi);
    const offerDraw = shouldOfferDraw(this.trackers, config.game, pieces);
    if (offerDraw) log.info(`game ${this.gameId}: offering a draw`);
    await this.postMove(bestMove, offerDraw, ply);
  }

  private async postMove(uci: string, offerDraw: boolean, ply: number): Promise<void> {
    const { api, log } = this.deps;
    for (let attempt = 0; ; attempt++) {
      try {
        await api.makeMove(this.gameId, uci, offerDraw);
        this.movedAtPly = ply;
        return;
      } catch (error) {
        if (error instanceof LichessHttpError && error.status !== 429 && error.status < 500) {
          log.warn(`game ${this.gameId}: move ${uci} was rejected: ${error.message}`);
          return;
        }
        if (this.signal.aborted || attempt >= 4) throw error;
        log.warn(`game ${this.gameId}: sending ${uci} failed (${errorMessage(error)}); retrying`);
        await sleep(300 * 2 ** attempt, this.signal);
      }
    }
  }

  private async answerDraw(state: GameState, ply: number): Promise<void> {
    const offered = this.color === 'white' ? state.bdraw : state.wdraw;
    if (!offered || this.lastDrawAnswerPly === ply) return;
    this.lastDrawAnswerPly = ply;
    const pieces = popcount(this.board.occLo, this.board.occHi);
    const accept = shouldAcceptDraw(this.trackers, this.deps.config.game, pieces);
    this.deps.log.info(
      `game ${this.gameId}: ${this.opponentName} offers a draw; ${accept ? 'accepting' : 'declining'}`,
    );
    await this.safe(() => this.deps.api.handleDraw(this.gameId, accept));
  }

  private async onChat(event: ChatEvent): Promise<void> {
    if (event.username.toLowerCase() === this.deps.myId) return;
    const room = event.room === 'spectator' ? 'spectator' : 'player';
    const command = event.text.trim().toLowerCase();
    if (command === '!help') {
      await this.say(room, 'Commands: !help, !name, !eval');
    } else if (command === '!name') {
      await this.say(room, `${this.deps.myName} (${ENGINE_NAME} ${ENGINE_VERSION})`);
    } else if (command === '!eval') {
      const score = this.trackers.lastScoreCp;
      await this.say(room, score === null ? 'No evaluation yet.' : `Evaluation: ${score} cp`);
    }
  }

  private onOpponentGone(event: GoneEvent): void {
    if (this.claimTimer !== null) {
      clearTimeout(this.claimTimer);
      this.claimTimer = null;
    }
    if (!event.gone || event.claimWinInSeconds === undefined || this.finished) return;
    this.deps.log.info(
      `game ${this.gameId}: opponent left; claiming victory in ${event.claimWinInSeconds + 1} s unless they return`,
    );
    this.claimTimer = setTimeout(
      () => {
        this.claimTimer = null;
        void this.safe(() => this.deps.api.claimVictory(this.gameId));
      },
      (event.claimWinInSeconds + 1) * 1000,
    );
  }

  private armAbort(): void {
    const seconds = this.deps.config.game.abortTimeSec;
    if (seconds <= 0 || this.abortTimer !== null) return;
    this.abortTimer = setTimeout(() => {
      this.abortTimer = null;
      if (this.finished || this.currentPly >= 2) return;
      this.deps.log.info(`game ${this.gameId}: no activity for ${seconds} s; aborting`);
      void this.safe(() => this.deps.api.abort(this.gameId));
    }, seconds * 1000);
  }

  private disarmAbort(): void {
    if (this.abortTimer !== null) clearTimeout(this.abortTimer);
    this.abortTimer = null;
  }

  private clearTimers(): void {
    this.disarmAbort();
    if (this.claimTimer !== null) clearTimeout(this.claimTimer);
    this.claimTimer = null;
  }

  private async say(room: 'player' | 'spectator', template: string): Promise<void> {
    const message = renderMessage(template, { me: this.deps.myName, opponent: this.opponentName });
    if (message === '') return;
    await this.safe(() => this.deps.api.chat(this.gameId, room, message));
  }

  /** Runs an optional side action; failures are logged, never thrown. */
  private async safe(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.deps.log.warn(`game ${this.gameId}: ${errorMessage(error)}`);
    }
  }

  private async discardEngine(): Promise<void> {
    const engine = this.engine;
    this.engine = null;
    if (engine !== null) await engine.close().catch(() => undefined);
  }
}
