import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { LichessApi, LichessHttpError } from '../../src/lichess/api.js';
import { LichessBot, type BotApi } from '../../src/lichess/bot.js';
import { parseConfig } from '../../src/lichess/config.js';
import type { AccountInfo } from '../../src/lichess/events.js';
import { GameSession } from '../../src/lichess/game.js';
import type { DeclineReason } from '../../src/lichess/policy.js';
import type { EngineSession, SearchOutcome } from '../../src/lichess/uci-client.js';
import { silentLogger } from '../../src/lichess/util.js';

// ---- a tiny fake Lichess server ------------------------------------------------------------

interface Recorded {
  method: string;
  url: string;
  body: string;
  auth: string | undefined;
}

interface MockServer {
  baseUrl: string;
  requests: Recorded[];
  close: () => Promise<void>;
}

type Handler = (request: Recorded, response: ServerResponse) => void;

async function startServer(handler: Handler): Promise<MockServer> {
  const requests: Recorded[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    req.on('end', () => {
      const record: Recorded = {
        method: req.method ?? '',
        url: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        auth: req.headers.authorization,
      };
      requests.push(record);
      handler(record, res);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function collect(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const items: unknown[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function waitUntil(condition: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleep(5);
  }
}

describe('LichessApi', () => {
  it('sends the token, retries after HTTP 429 and honours the pause', async () => {
    let first = true;
    const server = await startServer((_req, res) => {
      if (first) {
        first = false;
        res.writeHead(429);
        res.end('Too Many Requests');
        return;
      }
      json(res, 200, { id: 'EngineBot', username: 'EngineBot', title: 'BOT' });
    });
    try {
      const api = new LichessApi({ token: 'tok', baseUrl: server.baseUrl, rateLimitWaitMs: 40 });
      const started = Date.now();
      const account = await api.getAccount();
      expect(Date.now() - started).toBeGreaterThanOrEqual(35);
      expect(account).toEqual({ id: 'enginebot', username: 'EngineBot', title: 'BOT' });
      expect(server.requests).toHaveLength(2);
      expect(server.requests[0].auth).toBe('Bearer tok');
    } finally {
      await server.close();
    }
  });

  it('gives up after the configured number of 429 retries', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(429);
      res.end();
    });
    try {
      const api = new LichessApi({
        token: 't',
        baseUrl: server.baseUrl,
        rateLimitWaitMs: 5,
        maxRateLimitRetries: 1,
      });
      await expect(api.getAccount()).rejects.toMatchObject({ status: 429 });
      expect(server.requests).toHaveLength(2);
    } finally {
      await server.close();
    }
  });

  it('maps HTTP errors to LichessHttpError with the response body', async () => {
    const server = await startServer((_req, res) => {
      json(res, 400, { error: 'Not your turn, or game already over' });
    });
    try {
      const api = new LichessApi({ token: 't', baseUrl: server.baseUrl });
      const error = await api.makeMove('g1', 'e2e4', false).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LichessHttpError);
      expect((error as LichessHttpError).status).toBe(400);
      expect((error as LichessHttpError).body).toContain('Not your turn');
    } finally {
      await server.close();
    }
  });

  it('uses the documented paths and form fields', async () => {
    const server = await startServer((_req, res) => {
      json(res, 200, { ok: true });
    });
    try {
      const api = new LichessApi({ token: 't', baseUrl: server.baseUrl });
      await api.makeMove('g1', 'e2e4', true);
      await api.declineChallenge('c1', 'later');
      await api.chat('g1', 'player', 'Hi there');
      await api.handleDraw('g1', true);
      await api.handleDraw('g1', false);
      await api.upgradeToBot();
      const [move, decline, chat, yes, no, upgrade] = server.requests;
      expect([move.method, move.url]).toEqual([
        'POST',
        '/api/bot/game/g1/move/e2e4?offeringDraw=true',
      ]);
      expect(decline.url).toBe('/api/challenge/c1/decline');
      expect(new URLSearchParams(decline.body).get('reason')).toBe('later');
      expect(chat.url).toBe('/api/bot/game/g1/chat');
      expect(Object.fromEntries(new URLSearchParams(chat.body))).toEqual({
        room: 'player',
        text: 'Hi there',
      });
      expect(yes.url).toBe('/api/bot/game/g1/draw/yes');
      expect(no.url).toBe('/api/bot/game/g1/draw/no');
      expect([upgrade.method, upgrade.url]).toEqual(['POST', '/api/bot/account/upgrade']);
    } finally {
      await server.close();
    }
  });

  it('parses a stream whose lines arrive in pieces, skipping keep-alives', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write('\n{"type":"challenge","challenge":{"id":"c1"');
      setTimeout(() => {
        res.write('}}\n\n{"type":"gameStart","game":{"gameId":"g9"}}\n');
        res.end();
      }, 30);
    });
    try {
      const api = new LichessApi({ token: 't', baseUrl: server.baseUrl });
      const items = await collect(api.streamEvents(new AbortController().signal));
      expect(items).toEqual([
        { type: 'challenge', challenge: { id: 'c1' } },
        { type: 'gameStart', game: { gameId: 'g9' } },
      ]);
    } finally {
      await server.close();
    }
  });

  it('treats a silent stream as dead', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write('\n');
    });
    try {
      const api = new LichessApi({ token: 't', baseUrl: server.baseUrl, streamIdleMs: 60 });
      await expect(collect(api.streamEvents(new AbortController().signal))).rejects.toThrow(
        /no data received/,
      );
    } finally {
      await server.close();
    }
  });
});

// ---- GameSession against the fake server ---------------------------------------------------

class ScriptedEngine implements EngineSession {
  closed = false;
  readonly searches: string[][] = [];

  constructor(
    private readonly script: Record<number, string>,
    private readonly scoreCp: number | null = 20,
  ) {}

  search(_startFen: string, moves: readonly string[]): Promise<SearchOutcome> {
    this.searches.push([...moves]);
    return Promise.resolve({ bestMove: this.script[moves.length], scoreCp: this.scoreCp });
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

function stateOf(moves: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'gameState',
    moves,
    wtime: 180_000,
    btime: 180_000,
    winc: 2000,
    binc: 2000,
    status: 'started',
    ...extra,
  };
}

const GAME_FULL = {
  type: 'gameFull',
  id: 'g1',
  rated: false,
  variant: { key: 'standard', name: 'Standard' },
  speed: 'blitz',
  initialFen: 'startpos',
  white: { id: 'enginebot', name: 'EngineBot', title: 'BOT', rating: 2000 },
  black: { id: 'human', name: 'Human', rating: 1800 },
  state: stateOf(''),
};

interface GameServer {
  server: MockServer;
  played: string[];
}

async function gameServer(options: {
  onMove: (played: string[], send: (event: unknown) => void) => void;
  onResign?: (send: (event: unknown) => void) => void;
}): Promise<GameServer> {
  let stream: ServerResponse | null = null;
  const played: string[] = [];
  const send = (event: unknown): void => {
    stream?.write(`${JSON.stringify(event)}\n`);
  };
  const server = await startServer((req, res) => {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/api/bot/game/stream/g1') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      stream = res;
      res.write('\n');
      send(GAME_FULL);
    } else if (req.method === 'POST' && path.startsWith('/api/bot/game/g1/move/')) {
      played.push(path.split('/').pop() ?? '');
      json(res, 200, { ok: true });
      setTimeout(() => {
        options.onMove(played, send);
      }, 10);
    } else if (req.method === 'POST' && path === '/api/bot/game/g1/resign') {
      json(res, 200, { ok: true });
      setTimeout(() => {
        options.onResign?.(send);
      }, 10);
    } else if (req.method === 'POST' && path === '/api/bot/game/g1/chat') {
      json(res, 200, { ok: true });
    } else {
      json(res, 404, { error: 'not found' });
    }
  });
  return { server, played };
}

async function runSession(
  baseUrl: string,
  engine: EngineSession,
  configInput: Record<string, unknown>,
): Promise<void> {
  const api = new LichessApi({ token: 'tok', baseUrl, rateLimitWaitMs: 10 });
  const session = new GameSession('g1', {
    api,
    config: parseConfig(configInput),
    engineFactory: () => Promise.resolve(engine),
    myId: 'enginebot',
    myName: 'EngineBot',
    log: silentLogger,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, 15_000);
  try {
    await session.run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
  if (controller.signal.aborted) throw new Error('the game did not finish in time');
}

describe('GameSession', () => {
  it('plays our moves, answers the opponent, chats and ends cleanly', async () => {
    const engine = new ScriptedEngine({ 0: 'e2e4', 2: 'g1f3' });
    const { server, played } = await gameServer({
      onMove: (moves, send) => {
        if (moves.length === 1) {
          send(stateOf('e2e4'));
          setTimeout(() => {
            send(stateOf('e2e4 e7e5'));
          }, 10);
        } else if (moves.length === 2) {
          send(stateOf('e2e4 e7e5 g1f3'));
          setTimeout(() => {
            send(stateOf('e2e4 e7e5 g1f3 b8c6', { status: 'resign', winner: 'white' }));
          }, 10);
        }
      },
    });
    try {
      await runSession(server.baseUrl, engine, { game: { greeting: { hello: 'Hi {me}' } } });
      expect(played).toEqual(['e2e4', 'g1f3']);
      expect(engine.searches).toEqual([[], ['e2e4', 'e7e5']]);
      expect(engine.closed).toBe(true);

      const moveRequests = server.requests.filter((r) => r.url.includes('/move/'));
      expect(moveRequests.map((r) => r.url)).toEqual([
        '/api/bot/game/g1/move/e2e4',
        '/api/bot/game/g1/move/g1f3',
      ]);
      expect(moveRequests.every((r) => r.auth === 'Bearer tok')).toBe(true);

      const chats = server.requests
        .filter((r) => r.url.endsWith('/chat'))
        .map((r) => Object.fromEntries(new URLSearchParams(r.body)));
      expect(chats).toEqual([
        { room: 'player', text: 'Hi EngineBot' },
        { room: 'player', text: 'Good game!' },
      ]);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('resigns instead of moving when the score stays hopeless', async () => {
    const engine = new ScriptedEngine({ 0: 'e2e4' }, -1500);
    const { server, played } = await gameServer({
      onMove: () => undefined,
      onResign: (send) => {
        send(stateOf('', { status: 'resign', winner: 'black' }));
      },
    });
    try {
      await runSession(server.baseUrl, engine, {
        game: {
          greeting: { hello: '', goodbye: '' },
          resign: { enabled: true, scoreCp: -1000, moves: 1 },
        },
      });
      expect(server.requests.some((r) => r.url === '/api/bot/game/g1/resign')).toBe(true);
      expect(played).toEqual([]);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('offers a draw with the move when the position has been equal long enough', async () => {
    const engine = new ScriptedEngine({ 0: 'e2e4' }, 10);
    const { server } = await gameServer({
      onMove: (_moves, send) => {
        send(stateOf('e2e4', { status: 'draw' }));
      },
    });
    try {
      await runSession(server.baseUrl, engine, {
        game: {
          greeting: { hello: '', goodbye: '' },
          draw: { offer: true, scoreCp: 50, moves: 1, maxPieces: 32 },
        },
      });
      const move = server.requests.find((r) => r.url.includes('/move/'));
      expect(move?.url).toBe('/api/bot/game/g1/move/e2e4?offeringDraw=true');
    } finally {
      await server.close();
    }
  }, 20_000);

  it('plays a legal move when the engine fails, instead of flagging', async () => {
    const failing: EngineSession = {
      search: () => Promise.reject(new Error('engine crashed')),
      close: () => Promise.resolve(),
    };
    const { server, played } = await gameServer({
      onMove: (_moves, send) => {
        send(stateOf('a2a3', { status: 'resign', winner: 'white' }));
      },
    });
    try {
      await runSession(server.baseUrl, failing, { game: { greeting: { hello: '', goodbye: '' } } });
      expect(played).toHaveLength(1);
      expect(played[0]).toMatch(/^[a-h][1-8][a-h][1-8]$/);
    } finally {
      await server.close();
    }
  }, 20_000);
});

// ---- LichessBot with a fake API ------------------------------------------------------------

class FakeApi implements BotApi {
  readonly accepted: string[] = [];
  readonly declined: Array<[string, DeclineReason]> = [];

  constructor(
    private readonly account: AccountInfo,
    private readonly events: unknown[],
  ) {}

  getAccount(): Promise<AccountInfo> {
    return Promise.resolve(this.account);
  }

  getOngoingGames(): Promise<string[]> {
    return Promise.resolve([]);
  }

  async *streamEvents(signal: AbortSignal): AsyncGenerator<unknown> {
    for (const event of this.events) yield event;
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      signal.addEventListener(
        'abort',
        () => {
          resolve();
        },
        { once: true },
      );
    });
  }

  async *streamGame(): AsyncGenerator<unknown> {
    await Promise.resolve();
    yield { ...GAME_FULL, state: stateOf('e2e4 e7e5 g1f3', { status: 'mate', winner: 'white' }) };
  }

  acceptChallenge(id: string): Promise<void> {
    this.accepted.push(id);
    return Promise.resolve();
  }

  declineChallenge(id: string, reason: DeclineReason): Promise<void> {
    this.declined.push([id, reason]);
    return Promise.resolve();
  }

  makeMove = (): Promise<void> => Promise.resolve();
  resign = (): Promise<void> => Promise.resolve();
  abort = (): Promise<void> => Promise.resolve();
  handleDraw = (): Promise<void> => Promise.resolve();
  chat = (): Promise<void> => Promise.resolve();
  claimVictory = (): Promise<void> => Promise.resolve();
}

const challengeEvent = (id: string, rated: boolean): unknown => ({
  type: 'challenge',
  challenge: {
    id,
    status: 'created',
    challenger: { id: 'human', name: 'Human', rating: 1800 },
    variant: { key: 'standard' },
    rated,
    speed: 'blitz',
    timeControl: { type: 'clock', limit: 180, increment: 2 },
  },
});

const botAccount: AccountInfo = { id: 'enginebot', username: 'EngineBot', title: 'BOT' };

function makeBot(api: FakeApi, challengeConfig: Record<string, unknown> = {}): LichessBot {
  return new LichessBot({
    api,
    config: parseConfig({
      challenge: challengeConfig,
      game: { greeting: { hello: '', goodbye: '' } },
    }),
    engineFactory: () => Promise.reject(new Error('the engine must not be needed')),
    log: silentLogger,
  });
}

describe('LichessBot', () => {
  it('accepts a suitable challenge, declines an unsuitable one and runs the started game', async () => {
    const api = new FakeApi(botAccount, [
      challengeEvent('c1', false),
      challengeEvent('c2', true),
      { type: 'gameStart', game: { gameId: 'g1', opponent: { id: 'human' } } },
    ]);
    const bot = makeBot(api, { modes: ['casual'] });
    const controller = new AbortController();
    const running = bot.run(controller.signal);
    await waitUntil(() => api.accepted.length === 1 && api.declined.length === 1);
    await bot.whenIdle();
    controller.abort();
    await running;
    expect(api.accepted).toEqual(['c1']);
    expect(api.declined).toEqual([['c2', 'casual']]);
    expect(bot.activeGames).toBe(0);
  });

  it('declines everything with "later" after stopAccepting()', async () => {
    const api = new FakeApi(botAccount, [challengeEvent('c1', false)]);
    const bot = makeBot(api);
    bot.stopAccepting();
    const controller = new AbortController();
    const running = bot.run(controller.signal);
    await waitUntil(() => api.declined.length === 1);
    controller.abort();
    await running;
    expect(api.accepted).toEqual([]);
    expect(api.declined).toEqual([['c1', 'later']]);
  });

  it('refuses to run on an account that is not a BOT account', async () => {
    const api = new FakeApi({ id: 'someone', username: 'Someone', title: null }, []);
    await expect(makeBot(api).run(new AbortController().signal)).rejects.toThrow(
      /not a BOT account/,
    );
  });
});
