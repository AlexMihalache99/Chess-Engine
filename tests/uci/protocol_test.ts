import { describe, expect, it } from 'vitest';
import { START_FEN } from '../../src/core/fen.js';
import { FLAG_DOUBLE_PUSH, encodeMove } from '../../src/movegen/move.js';
import type { SearchInfo } from '../../src/search/search.js';
import { DEFAULT_OPTIONS, applyOption, type OptionValues } from '../../src/uci/options.js';
import {
  formatBestMove,
  formatInfo,
  isInfiniteSearch,
  parseGo,
  parsePosition,
  parseSetOption,
} from '../../src/uci/protocol.js';

const words = (text: string): string[] => (text === '' ? [] : text.split(' '));

describe('parseGo', () => {
  it('parses clock parameters', () => {
    const p = parseGo(words('wtime 300000 btime 295000 winc 2000 binc 2000 movestogo 20'));
    expect(p).toMatchObject({
      wtime: 300000,
      btime: 295000,
      winc: 2000,
      binc: 2000,
      movestogo: 20,
      infinite: false,
    });
  });

  it('parses depth, nodes, movetime, mate and flags', () => {
    expect(parseGo(words('depth 12')).depth).toBe(12);
    expect(parseGo(words('nodes 5000')).nodes).toBe(5000);
    expect(parseGo(words('movetime 1500')).movetime).toBe(1500);
    expect(parseGo(words('mate 3')).mate).toBe(3);
    expect(parseGo(words('infinite')).infinite).toBe(true);
    expect(parseGo(words('ponder wtime 1000')).ponder).toBe(true);
    expect(parseGo(words('perft 5')).perft).toBe(5);
  });

  it('clamps negative times to 0 and ignores garbage', () => {
    expect(parseGo(words('wtime -50')).wtime).toBe(0);
    const p = parseGo(words('depth abc nonsense'));
    expect(p.depth).toBeUndefined();
  });

  it('skips the searchmoves list', () => {
    const p = parseGo(words('searchmoves e2e4 d2d4 depth 3'));
    expect(p.depth).toBe(3);
  });

  it('isInfiniteSearch: bare go and go infinite, but not limited searches', () => {
    expect(isInfiniteSearch(parseGo([]))).toBe(true);
    expect(isInfiniteSearch(parseGo(words('infinite')))).toBe(true);
    expect(isInfiniteSearch(parseGo(words('depth 5')))).toBe(false);
    expect(isInfiniteSearch(parseGo(words('wtime 1000 btime 1000')))).toBe(false);
    expect(isInfiniteSearch(parseGo(words('movetime 100')))).toBe(false);
  });
});

describe('parsePosition', () => {
  it('startpos with and without moves', () => {
    expect(parsePosition(words('startpos'))).toEqual({ fen: START_FEN, moves: [] });
    expect(parsePosition(words('startpos moves e2e4 e7e5'))).toEqual({
      fen: START_FEN,
      moves: ['e2e4', 'e7e5'],
    });
  });

  it('fen with and without moves', () => {
    expect(parsePosition(words('fen 8/8/8/8/8/8/8/k6K w - - 0 1'))).toEqual({
      fen: '8/8/8/8/8/8/8/k6K w - - 0 1',
      moves: [],
    });
    expect(parsePosition(words('fen 8/8/8/8/8/8/8/k6K w - - 0 1 moves h1g1'))).toEqual({
      fen: '8/8/8/8/8/8/8/k6K w - - 0 1',
      moves: ['h1g1'],
    });
    expect(parsePosition(words('fen 8/8/8/8/8/8/8/k6K w - -'))?.fen).toBe(
      '8/8/8/8/8/8/8/k6K w - -',
    );
  });

  it('rejects malformed commands', () => {
    expect(parsePosition([])).toBeNull();
    expect(parsePosition(words('fen 8/8/8 w'))).toBeNull();
    expect(parsePosition(words('startpos junk'))).toBeNull();
    expect(parsePosition(words('garbage'))).toBeNull();
  });
});

describe('parseSetOption', () => {
  it('handles multi-word names and values', () => {
    expect(parseSetOption(words('name Hash value 128'))).toEqual({ name: 'Hash', value: '128' });
    expect(parseSetOption(words('name Move Overhead value 250'))).toEqual({
      name: 'Move Overhead',
      value: '250',
    });
    expect(parseSetOption(words('name Clear Hash'))).toEqual({ name: 'Clear Hash', value: '' });
    expect(parseSetOption(words('name BookFile value /a path/with spaces.bin'))).toEqual({
      name: 'BookFile',
      value: '/a path/with spaces.bin',
    });
  });

  it('rejects malformed commands', () => {
    expect(parseSetOption([])).toBeNull();
    expect(parseSetOption(words('Hash value 1'))).toBeNull();
    expect(parseSetOption(words('name value 1'))).toBeNull();
  });
});

describe('applyOption', () => {
  const fresh = (): OptionValues => ({ ...DEFAULT_OPTIONS });

  it('sets and clamps spin options', () => {
    const v = fresh();
    expect(applyOption(v, 'Hash', '64')).toEqual({ changed: 'hash' });
    expect(v.hash).toBe(64);
    applyOption(v, 'hash', '99999');
    expect(v.hash).toBe(2048);
    applyOption(v, 'Hash', '0');
    expect(v.hash).toBe(1);
    expect(applyOption(v, 'Move Overhead', '250')).toEqual({ changed: 'moveOverhead' });
    expect(v.moveOverhead).toBe(250);
    applyOption(v, 'Threads', '8');
    expect(v.threads).toBe(1);
  });

  it('rejects invalid values and unknown options without changing anything', () => {
    const v = fresh();
    expect('error' in applyOption(v, 'Hash', 'abc')).toBe(true);
    expect('error' in applyOption(v, 'OwnBook', 'maybe')).toBe(true);
    expect('error' in applyOption(v, 'Nonsense', '1')).toBe(true);
    expect(v).toEqual(DEFAULT_OPTIONS);
  });

  it('handles check, string and button options', () => {
    const v = fresh();
    expect(applyOption(v, 'OwnBook', 'true')).toEqual({ changed: 'ownBook' });
    expect(v.ownBook).toBe(true);
    applyOption(v, 'BookFile', '/tmp/x.book');
    expect(v.bookFile).toBe('/tmp/x.book');
    applyOption(v, 'BookFile', '<empty>');
    expect(v.bookFile).toBe('');
    expect(applyOption(v, 'Clear Hash', '')).toEqual({ changed: 'clearHash' });
  });
});

describe('output formatting', () => {
  it('formats info lines in the required field order', () => {
    const info: SearchInfo = {
      depth: 5,
      seldepth: 9,
      scoreType: 'cp',
      score: 27,
      nodes: 3201,
      nps: 212236,
      timeMs: 15,
      hashfull: 0,
      pv: [encodeMove(12, 28, 0, FLAG_DOUBLE_PUSH), encodeMove(52, 36, 0, FLAG_DOUBLE_PUSH)],
    };
    expect(formatInfo(info)).toBe(
      'info depth 5 seldepth 9 score cp 27 nodes 3201 nps 212236 time 15 hashfull 0 pv e2e4 e7e5',
    );
    expect(formatInfo({ ...info, scoreType: 'mate', score: -3 })).toContain('score mate -3 ');
  });

  it('formats bestmove', () => {
    expect(formatBestMove(encodeMove(12, 28, 0, FLAG_DOUBLE_PUSH))).toBe('bestmove e2e4');
    expect(formatBestMove(0)).toBe('bestmove (none)');
  });
});
