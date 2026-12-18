/**
 * Lichess HTTP client (global fetch, no dependencies).
 *
 *  - Authorization: Bearer <token> on every request.
 *  - "Only make one request at a time": all non-streaming requests run one after another.
 *  - After an HTTP 429 every request (streams included) waits `rateLimitWaitMs` (default one
 *    minute) and is then retried.
 *  - Streams are NDJSON; a stream that delivers no bytes (not even the keep-alive blank lines)
 *    for `streamIdleMs` is treated as dead and raises StreamIdleError so the caller reconnects.
 */

import type { BotApi } from './bot.js';
import { isRecord, parseJson, type AccountInfo } from './events.js';
import { NdjsonParser } from './ndjson.js';
import type { DeclineReason } from './policy.js';
import { silentLogger, sleep, type Logger } from './util.js';

export class LichessHttpError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(method: string, path: string, status: number, body: string) {
    super(`${method} ${path} failed with HTTP ${status}: ${body.slice(0, 300)}`);
    this.name = 'LichessHttpError';
    this.status = status;
    this.body = body;
  }
}

export class StreamIdleError extends Error {
  constructor(ms: number) {
    super(`no data received for ${ms} ms`);
    this.name = 'StreamIdleError';
  }
}

export interface ApiOptions {
  token: string;
  baseUrl?: string;
  userAgent?: string;
  /** Pause after HTTP 429 (Lichess asks for a minute). */
  rateLimitWaitMs?: number;
  /** How many times one request is retried after a 429 before giving up. */
  maxRateLimitRetries?: number;
  streamIdleMs?: number;
  fetchFn?: typeof fetch;
  logger?: Logger;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new StreamIdleError(ms));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export class LichessApi implements BotApi {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly rateLimitWaitMs: number;
  private readonly maxRateLimitRetries: number;
  private readonly streamIdleMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly log: Logger;
  private cooldownUntil = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: ApiOptions) {
    this.token = options.token;
    this.baseUrl = (options.baseUrl ?? 'https://lichess.org').replace(/\/+$/, '');
    this.userAgent = options.userAgent ?? 'chess-engine-lichess-client/0.1';
    this.rateLimitWaitMs = options.rateLimitWaitMs ?? 60_000;
    this.maxRateLimitRetries = options.maxRateLimitRetries ?? 3;
    this.streamIdleMs = options.streamIdleMs ?? 90_000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.log = options.logger ?? silentLogger;
  }

  // ---- low level ----------------------------------------------------------------------------

  private async send(
    method: 'GET' | 'POST',
    path: string,
    form: Record<string, string> | undefined,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const remaining = this.cooldownUntil - Date.now();
      if (remaining > 0) await sleep(remaining, signal);
      if (signal?.aborted === true) throw new Error(`${method} ${path}: aborted`);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.token}`,
        'User-Agent': this.userAgent,
      };
      let body: string | undefined;
      if (form !== undefined) {
        body = new URLSearchParams(form).toString();
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }

      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers,
        body,
        signal,
      });
      if (response.status !== 429) return response;

      await response.text().catch(() => '');
      this.cooldownUntil = Date.now() + this.rateLimitWaitMs;
      this.log.warn(
        `HTTP 429 on ${method} ${path}: pausing all API use for ${Math.round(this.rateLimitWaitMs / 1000)} s`,
      );
      if (attempt >= this.maxRateLimitRetries) {
        throw new LichessHttpError(method, path, 429, 'rate limited');
      }
    }
  }

  /** Runs tasks strictly one after another, whether the previous one succeeded or not. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private request(
    method: 'GET' | 'POST',
    path: string,
    form?: Record<string, string>,
  ): Promise<string> {
    return this.serial(async () => {
      const response = await this.send(method, path, form, undefined);
      const body = await response.text();
      if (!response.ok) throw new LichessHttpError(method, path, response.status, body);
      return body;
    });
  }

  private async *stream(path: string, signal: AbortSignal): AsyncGenerator<unknown> {
    const response = await this.send('GET', path, undefined, signal);

    if (!response.ok) {
      throw new LichessHttpError('GET', path, response.status, await response.text());
    }

    if (response.body === null) {
      throw new Error(`GET ${path}: the response has no body`);
    }

    const reader = response.body.getReader();
    const parser = new NdjsonParser((_line, error) => {
      this.log.warn(`ignoring an invalid JSON line from ${path}: ${error.message}`);
    });

    try {
      for (;;) {
        const chunk = await withTimeout(reader.read(), this.streamIdleMs);

        if (chunk.done) break;

        const value: unknown = chunk.value;

        if (!(value instanceof Uint8Array)) {
          throw new Error(`GET ${path}: received an invalid stream chunk`);
        }

        for (const item of parser.push(value)) {
          yield item;
        }
      }

      for (const item of parser.flush()) {
        yield item;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }

  // ---- account ------------------------------------------------------------------------------

  async getAccount(): Promise<AccountInfo> {
    const data = parseJson(await this.request('GET', '/api/account'));
    if (!isRecord(data) || typeof data.id !== 'string') {
      throw new Error('unexpected response from /api/account');
    }
    return {
      id: data.id.toLowerCase(),
      username: typeof data.username === 'string' ? data.username : data.id,
      title: typeof data.title === 'string' ? data.title : null,
    };
  }

  /** IRREVERSIBLE: turns the account into a BOT account (only possible with zero games played). */
  async upgradeToBot(): Promise<void> {
    await this.request('POST', '/api/bot/account/upgrade');
  }

  /** Ids of the games in progress for this account. */
  async getOngoingGames(): Promise<string[]> {
    const data = parseJson(await this.request('GET', '/api/account/playing'));
    const list =
      isRecord(data) && Array.isArray(data.nowPlaying) ? (data.nowPlaying as unknown[]) : [];
    const ids: string[] = [];
    for (const entry of list) {
      if (!isRecord(entry)) continue;
      if (typeof entry.gameId === 'string') ids.push(entry.gameId);
      else if (typeof entry.fullId === 'string') ids.push(entry.fullId.slice(0, 8));
    }
    return ids;
  }

  // ---- challenges ---------------------------------------------------------------------------

  async acceptChallenge(id: string): Promise<void> {
    await this.request('POST', `/api/challenge/${encodeURIComponent(id)}/accept`);
  }

  async declineChallenge(id: string, reason: DeclineReason): Promise<void> {
    await this.request('POST', `/api/challenge/${encodeURIComponent(id)}/decline`, { reason });
  }

  // ---- games --------------------------------------------------------------------------------

  async makeMove(gameId: string, uci: string, offerDraw: boolean): Promise<void> {
    const query = offerDraw ? '?offeringDraw=true' : '';
    await this.request('POST', `/api/bot/game/${gameId}/move/${uci}${query}`);
  }

  async resign(gameId: string): Promise<void> {
    await this.request('POST', `/api/bot/game/${gameId}/resign`);
  }

  async abort(gameId: string): Promise<void> {
    await this.request('POST', `/api/bot/game/${gameId}/abort`);
  }

  async claimVictory(gameId: string): Promise<void> {
    await this.request('POST', `/api/bot/game/${gameId}/claim-victory`);
  }

  async handleDraw(gameId: string, accept: boolean): Promise<void> {
    await this.request('POST', `/api/bot/game/${gameId}/draw/${accept ? 'yes' : 'no'}`);
  }

  async chat(gameId: string, room: 'player' | 'spectator', text: string): Promise<void> {
    await this.request('POST', `/api/bot/game/${gameId}/chat`, { room, text });
  }

  // ---- streams ------------------------------------------------------------------------------

  streamEvents(signal: AbortSignal): AsyncGenerator<unknown> {
    return this.stream('/api/stream/event', signal);
  }

  streamGame(gameId: string, signal: AbortSignal): AsyncGenerator<unknown> {
    return this.stream(`/api/bot/game/stream/${gameId}`, signal);
  }
}
