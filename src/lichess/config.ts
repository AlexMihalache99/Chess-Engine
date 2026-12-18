/**
 * Configuration of the native client (JSON file). Every key is optional: defaults are merged in
 * and the result is validated, with errors naming the offending key ("challenge.concurrency ...").
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isRecord, type Json } from './events.js';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type EngineOptionValue = string | number | boolean;

export interface EngineConfig {
  /** Executable that starts the engine (default: the running Node binary). */
  command: string;
  /** Arguments (default: the built UCI engine, dist/uci/main.js next to this client). */
  args: string[];
  /** UCI options sent with `setoption` at startup. */
  options: Record<string, EngineOptionValue>;
}

export interface ChallengeConfig {
  /** Games played at the same time. */
  concurrency: number;
  acceptHumans: boolean;
  acceptBots: boolean;
  onlyBots: boolean;
  variants: string[];
  speeds: string[];
  modes: string[];
  minBaseSec: number;
  maxBaseSec: number;
  minIncrementSec: number;
  maxIncrementSec: number;
  maxGamesPerUser: number;
  blockList: string[];
  allowList: string[];
}

export interface GameConfig {
  /** Abort a game that has had no move after this many seconds (0 = never). */
  abortTimeSec: number;
  greeting: { hello: string; goodbye: string; helloSpectators: string; goodbyeSpectators: string };
  resign: { enabled: boolean; scoreCp: number; moves: number };
  draw: { offer: boolean; accept: boolean; scoreCp: number; moves: number; maxPieces: number };
}

export interface BotConfig {
  baseUrl: string;
  engine: EngineConfig;
  challenge: ChallengeConfig;
  game: GameConfig;
}

const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical'] as const;
const MODES = ['casual', 'rated'] as const;
const VARIANTS = ['standard', 'fromPosition'] as const;
const DEFAULT_ENGINE_OPTIONS: Record<string, EngineOptionValue> = {
  Hash: 64,
  'Move Overhead': 200,
};

function obj(parent: Json, key: string, path: string): Json {
  const value = parent[key];
  if (value === undefined) return {};
  if (!isRecord(value)) throw new ConfigError(`${path}${key} must be an object`);
  return value;
}

function text(o: Json, key: string, path: string, fallback: string): string {
  const value = o[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new ConfigError(`${path}${key} must be a string`);
  return value;
}

function flag(o: Json, key: string, path: string, fallback: boolean): boolean {
  const value = o[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new ConfigError(`${path}${key} must be true or false`);
  return value;
}

function numberIn(
  o: Json,
  key: string,
  path: string,
  fallback: number,
  min: number,
  max: number,
  integer = false,
): number {
  const value = o[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ConfigError(`${path}${key} must be a number`);
  }
  if (integer && !Number.isInteger(value)) {
    throw new ConfigError(`${path}${key} must be a whole number`);
  }
  if (value < min || value > max) {
    throw new ConfigError(`${path}${key} must be between ${min} and ${max}`);
  }
  return value;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function stringList(o: Json, key: string, path: string, fallback: readonly string[]): string[] {
  const value = o[key];
  if (value === undefined) return [...fallback];
  if (!isStringArray(value)) throw new ConfigError(`${path}${key} must be a list of strings`);
  return value;
}

function oneOfList(
  o: Json,
  key: string,
  path: string,
  fallback: readonly string[],
  allowed: readonly string[],
): string[] {
  const list = stringList(o, key, path, fallback);
  const bad = list.find((item) => !allowed.includes(item));
  if (bad !== undefined) {
    throw new ConfigError(`${path}${key}: "${bad}" is not one of ${allowed.join(', ')}`);
  }
  return list;
}

function defaultEngineArgs(): string[] {
  return [fileURLToPath(new URL('../uci/main.js', import.meta.url))];
}

export function parseConfig(raw: unknown): BotConfig {
  if (!isRecord(raw)) throw new ConfigError('the configuration must be a JSON object');
  const engine = obj(raw, 'engine', '');
  const challenge = obj(raw, 'challenge', '');
  const game = obj(raw, 'game', '');
  const greeting = obj(game, 'greeting', 'game.');
  const resign = obj(game, 'resign', 'game.');
  const draw = obj(game, 'draw', 'game.');

  const options: Record<string, EngineOptionValue> = { ...DEFAULT_ENGINE_OPTIONS };
  for (const [name, value] of Object.entries(obj(engine, 'options', 'engine.'))) {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new ConfigError(`engine.options.${name} must be a string, number or true/false`);
    }
    options[name] = value;
  }

  const customCommand = engine.command !== undefined;
  const command = text(engine, 'command', 'engine.', process.execPath);
  const args = stringList(engine, 'args', 'engine.', customCommand ? [] : defaultEngineArgs());

  return {
    baseUrl: text(raw, 'baseUrl', '', 'https://lichess.org').replace(/\/+$/, ''),
    engine: { command, args, options },
    challenge: {
      concurrency: numberIn(challenge, 'concurrency', 'challenge.', 1, 1, 20, true),
      acceptHumans: flag(challenge, 'acceptHumans', 'challenge.', true),
      acceptBots: flag(challenge, 'acceptBots', 'challenge.', true),
      onlyBots: flag(challenge, 'onlyBots', 'challenge.', false),
      variants: oneOfList(challenge, 'variants', 'challenge.', ['standard'], VARIANTS),
      speeds: oneOfList(challenge, 'speeds', 'challenge.', SPEEDS, SPEEDS),
      modes: oneOfList(challenge, 'modes', 'challenge.', MODES, MODES),
      minBaseSec: numberIn(challenge, 'minBaseSec', 'challenge.', 0, 0, 10_800),
      maxBaseSec: numberIn(challenge, 'maxBaseSec', 'challenge.', 1800, 0, 10_800),
      minIncrementSec: numberIn(challenge, 'minIncrementSec', 'challenge.', 0, 0, 180),
      maxIncrementSec: numberIn(challenge, 'maxIncrementSec', 'challenge.', 20, 0, 180),
      maxGamesPerUser: numberIn(challenge, 'maxGamesPerUser', 'challenge.', 2, 1, 20, true),
      blockList: stringList(challenge, 'blockList', 'challenge.', []),
      allowList: stringList(challenge, 'allowList', 'challenge.', []),
    },
    game: {
      abortTimeSec: numberIn(game, 'abortTimeSec', 'game.', 30, 0, 600),
      greeting: {
        hello: text(greeting, 'hello', 'game.greeting.', "Hi! I'm {me}. Good luck!"),
        goodbye: text(greeting, 'goodbye', 'game.greeting.', 'Good game!'),
        helloSpectators: text(greeting, 'helloSpectators', 'game.greeting.', ''),
        goodbyeSpectators: text(greeting, 'goodbyeSpectators', 'game.greeting.', ''),
      },
      resign: {
        enabled: flag(resign, 'enabled', 'game.resign.', false),
        scoreCp: numberIn(resign, 'scoreCp', 'game.resign.', -1000, -30_000, 0),
        moves: numberIn(resign, 'moves', 'game.resign.', 3, 1, 100, true),
      },
      draw: {
        offer: flag(draw, 'offer', 'game.draw.', true),
        accept: flag(draw, 'accept', 'game.draw.', true),
        scoreCp: numberIn(draw, 'scoreCp', 'game.draw.', 0, 0, 1000),
        moves: numberIn(draw, 'moves', 'game.draw.', 10, 1, 100, true),
        maxPieces: numberIn(draw, 'maxPieces', 'game.draw.', 10, 2, 32, true),
      },
    },
  };
}

export function loadConfig(file: string): BotConfig {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch (error) {
    throw new ConfigError(
      `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseConfig(json);
}
