import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../../src/lichess/config.js';
import {
  shouldAcceptDraw,
  shouldOfferDraw,
  shouldResign,
  updateTrackers,
  type Trackers,
} from '../../src/lichess/decisions.js';
import { parseGameEvent, parseIncomingEvent, type Challenge } from '../../src/lichess/events.js';
import { NdjsonParser } from '../../src/lichess/ndjson.js';
import { decideChallenge, type Decision } from '../../src/lichess/policy.js';
import { Backoff } from '../../src/lichess/util.js';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('NdjsonParser', () => {
  it('parses complete lines and ignores keep-alive blanks', () => {
    const parser = new NdjsonParser();
    expect(parser.push(encode('{"a":1}\n\n{"b":2}\n'))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('joins a line split across chunks', () => {
    const parser = new NdjsonParser();
    expect(parser.push(encode('{"type":"gam'))).toEqual([]);
    expect(parser.push(encode('eStart"}\n'))).toEqual([{ type: 'gameStart' }]);
  });

  it('handles a multi-byte character split between chunks', () => {
    const bytes = encode('{"name":"Zoë"}\n');
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of "ë"
    const parser = new NdjsonParser();
    expect(parser.push(bytes.slice(0, cut))).toEqual([]);
    expect(parser.push(bytes.slice(cut))).toEqual([{ name: 'Zoë' }]);
  });

  it('accepts CRLF line ends', () => {
    expect(new NdjsonParser().push(encode('{"a":1}\r\n{"b":2}\r\n'))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('flush parses a final line without a newline', () => {
    const parser = new NdjsonParser();
    expect(parser.push(encode('{"a":1}'))).toEqual([]);
    expect(parser.flush()).toEqual([{ a: 1 }]);
    expect(parser.flush()).toEqual([]);
  });

  it('reports invalid lines and keeps going', () => {
    const bad: string[] = [];
    const parser = new NdjsonParser((line) => bad.push(line));
    expect(parser.push(encode('{"a":1}\nnot json\n{"b":2}\n'))).toEqual([{ a: 1 }, { b: 2 }]);
    expect(bad).toEqual(['not json']);
  });
});

describe('Backoff', () => {
  it('doubles up to the maximum', () => {
    const backoff = new Backoff(1000, 8000, () => 1);
    expect([1, 2, 3, 4, 5, 6].map(() => backoff.next())).toEqual([
      1000, 2000, 4000, 8000, 8000, 8000,
    ]);
  });

  it('applies jitter of up to 50% and can be reset', () => {
    const backoff = new Backoff(1000, 8000, () => 0);
    expect([backoff.next(), backoff.next()]).toEqual([500, 1000]);
    backoff.reset();
    expect(backoff.next()).toBe(500);
  });
});

describe('event parsing', () => {
  const challengeEvent = {
    type: 'challenge',
    challenge: {
      id: 'abc12345',
      status: 'created',
      challenger: { id: 'SomeBot', name: 'SomeBot', title: 'BOT', rating: 2100 },
      variant: { key: 'standard', name: 'Standard' },
      rated: true,
      speed: 'blitz',
      timeControl: { type: 'clock', limit: 180, increment: 2, show: '3+2' },
    },
  };

  it('parses challenges', () => {
    expect(parseIncomingEvent(challengeEvent)).toEqual({
      type: 'challenge',
      challenge: {
        id: 'abc12345',
        challengerId: 'somebot',
        challengerName: 'SomeBot',
        challengerIsBot: true,
        challengerRating: 2100,
        variant: 'standard',
        rated: true,
        speed: 'blitz',
        clockType: 'clock',
        baseSec: 180,
        incrementSec: 2,
      },
    });
  });

  it('parses game start / finish in both id spellings and cancelled challenges', () => {
    expect(
      parseIncomingEvent({ type: 'gameStart', game: { gameId: 'g1', opponent: { id: 'Human' } } }),
    ).toEqual({ type: 'gameStart', gameId: 'g1', opponentId: 'human' });
    expect(parseIncomingEvent({ type: 'gameStart', game: { id: 'g2' } })).toEqual({
      type: 'gameStart',
      gameId: 'g2',
      opponentId: undefined,
    });
    expect(parseIncomingEvent({ type: 'gameFinish', game: { gameId: 'g1' } })).toEqual({
      type: 'gameFinish',
      gameId: 'g1',
    });
    expect(parseIncomingEvent({ ...challengeEvent, type: 'challengeCanceled' })).toEqual({
      type: 'challengeCanceled',
      challengeId: 'abc12345',
    });
  });

  it('returns null for unknown or malformed events', () => {
    expect(parseIncomingEvent({ type: 'something' })).toBeNull();
    expect(parseIncomingEvent('text')).toBeNull();
    expect(parseIncomingEvent({ type: 'gameStart' })).toBeNull();
    expect(parseGameEvent(null)).toBeNull();
    expect(parseGameEvent({ type: 'nope' })).toBeNull();
  });

  it('parses game events', () => {
    const full = parseGameEvent({
      type: 'gameFull',
      id: 'g1',
      rated: false,
      variant: { key: 'standard' },
      initialFen: 'startpos',
      white: { id: 'EngineBot', name: 'EngineBot' },
      black: { id: 'human', name: 'Human' },
      state: {
        type: 'gameState',
        moves: 'e2e4 e7e5',
        wtime: 1000,
        btime: 2000,
        winc: 10,
        binc: 20,
        status: 'started',
        wdraw: true,
      },
    });
    expect(full).toMatchObject({
      type: 'gameFull',
      white: { id: 'enginebot' },
      state: { moves: ['e2e4', 'e7e5'], wtime: 1000, winc: 10, wdraw: true, bdraw: false },
    });
    expect(
      parseGameEvent({ type: 'gameState', moves: '', status: 'mate', winner: 'white' }),
    ).toMatchObject({
      type: 'gameState',
      state: { moves: [], status: 'mate', winner: 'white' },
    });
    expect(
      parseGameEvent({ type: 'chatLine', room: 'player', username: 'x', text: '!help' }),
    ).toEqual({
      type: 'chatLine',
      room: 'player',
      username: 'x',
      text: '!help',
    });
    expect(parseGameEvent({ type: 'opponentGone', gone: true, claimWinInSeconds: 20 })).toEqual({
      type: 'opponentGone',
      gone: true,
      claimWinInSeconds: 20,
    });
  });
});

describe('decideChallenge', () => {
  const config = parseConfig({}).challenge;
  const ctx = { myId: 'enginebot', activeGames: 0, gamesWithChallenger: 0 };
  const challenge = (overrides: Partial<Challenge> = {}): Challenge => ({
    id: 'c1',
    challengerId: 'human',
    challengerName: 'Human',
    challengerIsBot: false,
    challengerRating: 1800,
    variant: 'standard',
    rated: false,
    speed: 'blitz',
    clockType: 'clock',
    baseSec: 180,
    incrementSec: 2,
    ...overrides,
  });
  const outcome = (d: Decision): string => (d.accept ? 'accept' : d.reason);
  const withConfig = (challengeConfig: Record<string, unknown>) =>
    parseConfig({ challenge: challengeConfig }).challenge;

  it('accepts ordinary casual and rated challenges by default', () => {
    expect(outcome(decideChallenge(challenge(), config, ctx))).toBe('accept');
    expect(
      outcome(decideChallenge(challenge({ rated: true, challengerIsBot: true }), config, ctx)),
    ).toBe('accept');
    expect(
      outcome(
        decideChallenge(challenge({ speed: 'bullet', baseSec: 60, incrementSec: 0 }), config, ctx),
      ),
    ).toBe('accept');
  });

  it('declines ultraBullet, correspondence and unlimited games', () => {
    expect(
      outcome(decideChallenge(challenge({ speed: 'ultraBullet', baseSec: 15 }), config, ctx)),
    ).toBe('timeControl');
    expect(outcome(decideChallenge(challenge({ clockType: 'correspondence' }), config, ctx))).toBe(
      'timeControl',
    );
    expect(outcome(decideChallenge(challenge({ clockType: 'unlimited' }), config, ctx))).toBe(
      'timeControl',
    );
  });

  it('declines other variants with the matching reason', () => {
    expect(outcome(decideChallenge(challenge({ variant: 'chess960' }), config, ctx))).toBe(
      'standard',
    );
    const more = withConfig({ variants: ['standard', 'fromPosition'] });
    expect(outcome(decideChallenge(challenge({ variant: 'crazyhouse' }), more, ctx))).toBe(
      'variant',
    );
    expect(outcome(decideChallenge(challenge({ variant: 'fromPosition' }), more, ctx))).toBe(
      'accept',
    );
  });

  it('applies time bounds', () => {
    expect(
      outcome(decideChallenge(challenge({ speed: 'classical', baseSec: 3600 }), config, ctx)),
    ).toBe('tooSlow');
    expect(outcome(decideChallenge(challenge({ incrementSec: 60 }), config, ctx))).toBe('tooSlow');
    expect(
      outcome(decideChallenge(challenge({ baseSec: 30 }), withConfig({ minBaseSec: 60 }), ctx)),
    ).toBe('tooFast');
  });

  it('handles bots and humans', () => {
    expect(
      outcome(
        decideChallenge(
          challenge({ challengerIsBot: true }),
          withConfig({ acceptBots: false }),
          ctx,
        ),
      ),
    ).toBe('noBot');
    expect(outcome(decideChallenge(challenge(), withConfig({ onlyBots: true }), ctx))).toBe(
      'onlyBot',
    );
    expect(outcome(decideChallenge(challenge(), withConfig({ acceptHumans: false }), ctx))).toBe(
      'generic',
    );
  });

  it('applies block and allow lists case-insensitively', () => {
    expect(outcome(decideChallenge(challenge(), withConfig({ blockList: ['HUMAN'] }), ctx))).toBe(
      'generic',
    );
    expect(outcome(decideChallenge(challenge(), withConfig({ allowList: ['friend'] }), ctx))).toBe(
      'generic',
    );
    expect(outcome(decideChallenge(challenge(), withConfig({ allowList: ['Human'] }), ctx))).toBe(
      'accept',
    );
  });

  it('applies rated / casual restrictions', () => {
    expect(
      outcome(decideChallenge(challenge({ rated: true }), withConfig({ modes: ['casual'] }), ctx)),
    ).toBe('casual');
    expect(
      outcome(decideChallenge(challenge({ rated: false }), withConfig({ modes: ['rated'] }), ctx)),
    ).toBe('rated');
  });

  it('limits concurrent games and games per opponent', () => {
    expect(outcome(decideChallenge(challenge(), config, { ...ctx, activeGames: 1 }))).toBe('later');
    expect(
      outcome(
        decideChallenge(challenge(), withConfig({ concurrency: 3 }), { ...ctx, activeGames: 2 }),
      ),
    ).toBe('accept');
    expect(outcome(decideChallenge(challenge(), config, { ...ctx, gamesWithChallenger: 2 }))).toBe(
      'later',
    );
  });

  it('never accepts its own challenge', () => {
    expect(outcome(decideChallenge(challenge({ challengerId: 'enginebot' }), config, ctx))).toBe(
      'generic',
    );
  });
});

describe('resign and draw decisions', () => {
  const game = parseConfig({
    game: {
      resign: { enabled: true, scoreCp: -800, moves: 2 },
      draw: { scoreCp: 20, moves: 3, maxPieces: 12 },
    },
  }).game;
  const fresh = (): Trackers => ({ resignCount: 0, drawCount: 0, lastScoreCp: null });

  it('resigns only after enough consecutive losing moves', () => {
    const t = fresh();
    updateTrackers(t, -900, game);
    expect(shouldResign(t, game)).toBe(false);
    updateTrackers(t, -850, game);
    expect(shouldResign(t, game)).toBe(true);
    updateTrackers(t, -100, game);
    expect(shouldResign(t, game)).toBe(false);
  });

  it('never resigns when disabled', () => {
    const off = parseConfig({}).game;
    const t = fresh();
    for (let i = 0; i < 10; i++) updateTrackers(t, -5000, off);
    expect(shouldResign(t, off)).toBe(false);
  });

  it('offers and accepts draws after enough equal moves with few pieces', () => {
    const t = fresh();
    for (let i = 0; i < 3; i++) updateTrackers(t, i % 2 === 0 ? 10 : -15, game);
    expect(shouldOfferDraw(t, game, 10)).toBe(true);
    expect(shouldAcceptDraw(t, game, 10)).toBe(true);
    expect(shouldOfferDraw(t, game, 20)).toBe(false); // too many pieces
    updateTrackers(t, 80, game);
    expect(shouldOfferDraw(t, game, 10)).toBe(false); // the streak was broken
  });

  it('a missing score resets both streaks', () => {
    const t = fresh();
    updateTrackers(t, -900, game);
    updateTrackers(t, null, game);
    expect(t).toEqual({ resignCount: 0, drawCount: 0, lastScoreCp: null });
  });
});

describe('parseConfig', () => {
  it('provides defaults, including the built engine as the default command', () => {
    const config = parseConfig({});
    expect(config.baseUrl).toBe('https://lichess.org');
    expect(config.engine.command).toBe(process.execPath);
    expect(config.engine.args[0]).toMatch(/uci[\\/]main\.js$/);
    expect(config.engine.options).toMatchObject({ Hash: 64, 'Move Overhead': 200 });
    expect(config.challenge).toMatchObject({
      concurrency: 1,
      variants: ['standard'],
      maxBaseSec: 1800,
    });
    expect(config.game.resign.enabled).toBe(false);
  });

  it('merges overrides with the defaults', () => {
    const config = parseConfig({
      baseUrl: 'http://localhost:8080/',
      engine: {
        command: 'node',
        args: ['x.js'],
        options: { Hash: 128, OwnBook: true, BookFile: '/b.txt' },
      },
      challenge: { concurrency: 2, modes: ['casual'] },
    });
    expect(config.baseUrl).toBe('http://localhost:8080');
    expect(config.engine).toEqual({
      command: 'node',
      args: ['x.js'],
      options: { Hash: 128, 'Move Overhead': 200, OwnBook: true, BookFile: '/b.txt' },
    });
    expect(config.challenge.concurrency).toBe(2);
    expect(config.challenge.modes).toEqual(['casual']);
  });

  it('a custom command without args gets no default args', () => {
    expect(parseConfig({ engine: { command: 'stockfish' } }).engine.args).toEqual([]);
  });

  it('rejects invalid values and names the key', () => {
    expect(() => parseConfig({ challenge: { concurrency: 0 } })).toThrow(/challenge\.concurrency/);
    expect(() => parseConfig({ challenge: { concurrency: 1.5 } })).toThrow(/whole number/);
    expect(() => parseConfig({ challenge: { speeds: ['ultraBullet'] } })).toThrow(
      /challenge\.speeds/,
    );
    expect(() => parseConfig({ challenge: { modes: 'rated' } })).toThrow(/list of strings/);
    expect(() => parseConfig({ game: { resign: { scoreCp: 100 } } })).toThrow(
      /game\.resign\.scoreCp/,
    );
    expect(() => parseConfig({ engine: { options: { Hash: [1] } } })).toThrow(
      /engine\.options\.Hash/,
    );
    expect(() => parseConfig([])).toThrow(ConfigError);
    expect(() => parseConfig('x')).toThrow(ConfigError);
  });
});
