import { describe, expect, it } from 'vitest';
import { buildBookText } from '../../src/book/builder.js';
import { extractGames, tokenizeMovetext } from '../../src/book/pgn.js';
import { parseSan } from '../../src/book/san.js';
import { Board } from '../../src/core/board.js';
import { moveToUci } from '../../src/movegen/move.js';
import { parseMove } from '../../src/movegen/notation.js';
import {
  Book,
  BOOK_BINARY_HEADER_SIZE,
  BOOK_BINARY_MAGIC,
  BOOK_BINARY_RECORD_SIZE,
  BOOK_BINARY_VERSION,
  bookKey,
} from '../../src/book/book.js';

function boardOf(fen?: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

function makeBinaryBook(records: Array<{ key: string; move: number; weight: number }>): Buffer {
  const buffer = Buffer.alloc(BOOK_BINARY_HEADER_SIZE + records.length * BOOK_BINARY_RECORD_SIZE);

  buffer.write(BOOK_BINARY_MAGIC, 0, 'ascii');
  buffer.writeUInt32BE(BOOK_BINARY_VERSION, 8);
  buffer.writeUInt32BE(BOOK_BINARY_RECORD_SIZE, 12);
  const positionCount = new Set(records.map((record) => record.key)).size;
  buffer.writeUInt32BE(positionCount, 24);
  buffer.writeBigUInt64BE(BigInt(records.length), 16);

  records.forEach((record, i) => {
    const offset = BOOK_BINARY_HEADER_SIZE + i * BOOK_BINARY_RECORD_SIZE;
    const hi = Number.parseInt(record.key.slice(0, 8), 16);
    const lo = Number.parseInt(record.key.slice(8, 16), 16);

    buffer.writeUInt32BE(hi, offset);
    buffer.writeUInt32BE(lo, offset + 4);
    buffer.writeUInt16BE(record.move, offset + 8);
    buffer.writeUInt32BE(record.weight, offset + 10);
  });

  return buffer;
}

const san = (fen: string | undefined, text: string): string => {
  const move = parseSan(boardOf(fen), text);
  return move === 0 ? '' : moveToUci(move);
};

describe('parseSan', () => {
  it('pawn and piece moves from the start position', () => {
    expect(san(undefined, 'e4')).toBe('e2e4');
    expect(san(undefined, 'Nf3')).toBe('g1f3');
    expect(san(undefined, 'Nc3')).toBe('b1c3');
    expect(san(undefined, 'e4!?')).toBe('e2e4');
  });

  it('rejects illegal and malformed moves', () => {
    expect(san(undefined, 'e5')).toBe('');
    expect(san(undefined, 'Ke2')).toBe('');
    expect(san(undefined, 'xyz')).toBe('');
    expect(san(undefined, '')).toBe('');
  });

  it('castling in both notations, with suffixes', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(san(fen, 'O-O')).toBe('e1g1');
    expect(san(fen, 'O-O-O')).toBe('e1c1');
    expect(san(fen, '0-0')).toBe('e1g1');
    expect(san(fen, 'O-O+')).toBe('e1g1');
  });

  it('disambiguation', () => {
    const fen = '4k3/8/8/R7/8/8/8/R3K3 w - - 0 1';
    expect(san(fen, 'Ra3')).toBe(''); // ambiguous
    expect(san(fen, 'R1a3')).toBe('a1a3');
    expect(san(fen, 'R5a3')).toBe('a5a3');
  });

  it('promotions', () => {
    const fen = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
    expect(san(fen, 'a8=Q')).toBe('a7a8q');
    expect(san(fen, 'a8=N')).toBe('a7a8n');
    expect(san(fen, 'a8Q')).toBe('a7a8q');
    expect(san(fen, 'a8')).toBe('');
  });

  it('pawn captures', () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2';
    expect(san(fen, 'exd5')).toBe('e4d5');
    expect(san(fen, 'ed5')).toBe('');
    expect(san(fen, 'xd5')).toBe('');
  });

  it('requires the SAN capture marker to match the actual move', () => {
    expect(san(undefined, 'Nxf3')).toBe('');
    expect(san(undefined, 'Nf3')).toBe('g1f3');
    const captureFen = '4k3/8/8/8/8/5p2/4P3/4K3 w - - 0 1';
    expect(san(captureFen, 'e3')).toBe('e2e3');
    expect(san(captureFen, 'exf3')).toBe('e2f3');
  });

  it('en passant uses the capture marker', () => {
    const fen = '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
    expect(san(fen, 'exd6')).toBe('e5d6');
    expect(san(fen, 'exd6 e.p.')).toBe('');
    expect(san(fen, 'ed6')).toBe('');
    expect(san(fen, 'd6')).toBe('');
    expect(san(fen, 'e6')).toBe('e5e6');
  });
});

describe('PGN reading', () => {
  const PGN = [
    '[Event "Test"]',
    '[Result "1-0"]',
    '',
    '1. e4 e5 2. Nf3 {a comment} Nc6 3. Bb5 (3. Bc4 Bc5) a6 $1 4. Ba4 Nf6 1-0',
    '',
    '[Event "Test2"]',
    '[Result "0-1"]',
    '',
    '1. e4 c5 2. Nf3 d6 0-1',
    '',
  ].join('\n');

  it('tokenizes movetext', () => {
    expect(
      tokenizeMovetext('1. e4 e5 2. Nf3 {a comment} Nc6 3. Bb5 (3. Bc4 Bc5) a6 $1 4. Ba4 Nf6 1-0'),
    ).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']);
    expect(tokenizeMovetext('1.e4 e5 1/2-1/2')).toEqual(['e4', 'e5']);
    expect(tokenizeMovetext('1. e4 e5 ! 2. Nf3 e.p. Nc6')).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
  });

  it('splits games and reads tags', () => {
    const games = extractGames(PGN);
    expect(games).toHaveLength(2);
    expect(games[0]).toMatchObject({ fen: null, result: '1-0' });
    expect(games[0].moves).toHaveLength(8);
    expect(games[1]).toMatchObject({ result: '0-1', moves: ['e4', 'c5', 'Nf3', 'd6'] });
  });

  it('reads tag values with escaped quotes', () => {
    const games = extractGames('[Event "A \\"quoted\\" name"]\n[Result "1-0"]\n\n1. e4 1-0\n');
    expect(games).toHaveLength(1);
    expect(games[0].result).toBe('1-0');
  });

  it('builds a book from games', () => {
    const start = boardOf();
    const startKey = bookKey(start.hashLo, start.hashHi);
    const games = extractGames(PGN);

    const all = buildBookText(games, { maxPly: 4, minCount: 1, winnersOnly: false });
    expect(all.stats).toMatchObject({ games: 2, skippedGames: 0, unparsedGames: 0 });
    expect(all.text).toContain(`${startKey} e2e4 2`);
    const afterE4 = boardOf();
    afterE4.setFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
    const afterE4Key = bookKey(afterE4.hashLo, afterE4.hashHi);
    expect(all.text).toContain(`${afterE4Key} e7e5 1`);
    expect(all.text).toContain(`${afterE4Key} c7c5 1`);

    const winners = buildBookText(games, { maxPly: 4, minCount: 1, winnersOnly: true });
    expect(winners.text).toContain(`${startKey} e2e4 1`);
    expect(winners.text).toContain(`${afterE4Key} c7c5 1`);
    expect(winners.text).not.toContain(`${afterE4Key} e7e5`);

    const strict = buildBookText(games, { maxPly: 4, minCount: 2, winnersOnly: false });
    expect(strict.text).toContain(`${startKey} e2e4 2`);
    expect(strict.text).not.toContain('e7e5');

    const duplicated = buildBookText([...games, games[0]], {
      maxPly: 4,
      minCount: 1,
      winnersOnly: false,
    });
    expect(duplicated.stats.duplicateGames).toBe(1);
    expect(duplicated.text).toBe(all.text);
  });

  it('games that merely share an opening are not duplicates', () => {
    const pgn = [
      '[Result "*"]',
      '',
      '1. e4 e5 2. Nf3 Nc6 *',
      '',
      '[Result "*"]',
      '',
      '1. e4 e5 2. Nf3 Nf6 *',
      '',
    ].join('\n');
    const built = buildBookText(extractGames(pgn), { maxPly: 2, minCount: 1, winnersOnly: false });
    expect(built.stats.duplicateGames).toBe(0);
    const start = boardOf();
    expect(built.text).toContain(`${bookKey(start.hashLo, start.hashHi)} e2e4 2`);
  });
});

describe('Book', () => {
  const start = boardOf();
  const key = bookKey(start.hashLo, start.hashHi);

  it('start-position key is stable (existing book files depend on the Zobrist keys)', () => {
    // If this fails, zobrist.ts or the hashing scheme changed and every book must be rebuilt.
    expect(key).toBe('a702c3eef6ce66cc');
  });

  it('loads the text format and reports its size', () => {
    const book = Book.fromText(`# comment\n\n${key} e2e4 3\n${key} d2d4 1\n`);
    expect(book.size).toBe(1);
  });

  it('picks weighted random legal moves and ignores illegal entries', () => {
    const book = Book.fromText(`${key} e2e4 3\n${key} d2d4 1\n${key} e2e5 100\n`);
    expect(moveToUci(book.probe(start, () => 0))).toBe('e2e4');
    expect(moveToUci(book.probe(start, () => 0.99))).toBe('d2d4');
    expect(book.probe(start, () => 0.5)).toBe(parseMove(start, 'e2e4'));
  });

  it('compresses book weights to increase opening variety', () => {
    const book = Book.fromText(`${key} e2e4 9\n${key} d2d4 1\n`);

    // Square-root weighting turns 9:1 source frequencies into 3:1 selection weights.
    expect(moveToUci(book.probe(start, () => 0.74))).toBe('e2e4');
    expect(moveToUci(book.probe(start, () => 0.76))).toBe('d2d4');
  });

  it('returns 0 for unknown positions', () => {
    const book = Book.fromText(`${key} e2e4 1\n`);
    const other = boardOf('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(book.probe(other)).toBe(0);
  });

  it('rejects malformed lines with the line number', () => {
    expect(() => Book.fromText('zzzz e2e4 1')).toThrow(/line 1/);
    expect(() => Book.fromText(`# ok\n${key} e2e4 0`)).toThrow(/line 2/);
    expect(() => Book.fromText(`${key} e2e4`)).toThrow(/line 1/);
  });

  it('rejects weights outside the safe integer range', () => {
    expect(() => Book.fromText(`${key} e2e4 9007199254740993`)).toThrow(/safe integer/);
    expect(() => Book.fromText(`${key} e2e4 99999999999999999999`)).toThrow(/line 1/);
    expect(() => Book.fromText(`${key} e2e4 9007199254740991`)).not.toThrow();
  });

  it('handles large valid weights without overflowing when probing', () => {
    const book = Book.fromText(`${key} e2e4 9007199254740991\n${key} d2d4 9007199254740991\n`);

    expect(moveToUci(book.probe(start, () => 0))).toBe('e2e4');
    expect(moveToUci(book.probe(start, () => 0.99))).toBe('d2d4');
  });
});

describe('binary book', () => {
  const start = boardOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const key = bookKey(start.hashLo, start.hashHi);

  it('loads binary records and probes weighted legal moves', () => {
    const book = Book.fromBinaryBuffer(
      makeBinaryBook([
        { key, move: 1804, weight: 3 }, // e2e4
        { key, move: 1739, weight: 1 }, // d2d4
        { key, move: 576, weight: 100 }, // a1b2: illegal
      ]),
    );

    expect(book.size).toBe(1);
    expect(moveToUci(book.probe(start, () => 0))).toBe('e2e4');
    expect(moveToUci(book.probe(start, () => 0.99))).toBe('d2d4');
  });

  it('preserves square-root weight compression', () => {
    const book = Book.fromBinaryBuffer(
      makeBinaryBook([
        { key, move: 1804, weight: 9 },
        { key, move: 1739, weight: 1 },
      ]),
    );

    expect(moveToUci(book.probe(start, () => 0.74))).toBe('e2e4');
    expect(moveToUci(book.probe(start, () => 0.76))).toBe('d2d4');
  });

  it('returns 0 for an unknown position', () => {
    const book = Book.fromBinaryBuffer(makeBinaryBook([{ key, move: 1804, weight: 1 }]));

    const other = boardOf('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(book.probe(other)).toBe(0);
  });

  it('rejects invalid headers and records', () => {
    const valid = makeBinaryBook([{ key, move: 1804, weight: 1 }]);

    const badMagic = Buffer.from(valid);
    badMagic.write('INVALID!', 0, 'ascii');
    expect(() => Book.fromBinaryBuffer(badMagic)).toThrow(/magic/);

    const badVersion = Buffer.from(valid);
    badVersion.writeUInt32BE(99, 8);
    expect(() => Book.fromBinaryBuffer(badVersion)).toThrow(/version/);

    const badRecordSize = Buffer.from(valid);
    badRecordSize.writeUInt32BE(15, 12);
    expect(() => Book.fromBinaryBuffer(badRecordSize)).toThrow(/record size/);

    const zeroWeight = Buffer.from(valid);
    zeroWeight.writeUInt32BE(0, BOOK_BINARY_HEADER_SIZE + 10);
    expect(() => Book.fromBinaryBuffer(zeroWeight)).toThrow(/zero weight/);

    const badReservedHeader = Buffer.from(valid);
    badReservedHeader.writeUInt32BE(1, 28);
    expect(() => Book.fromBinaryBuffer(badReservedHeader)).toThrow(/reserved header/);

    const invalidPromotion = Buffer.from(valid);
    invalidPromotion.writeUInt16BE((1804 & 0x0fff) | (5 << 12), BOOK_BINARY_HEADER_SIZE + 8);
    expect(() => Book.fromBinaryBuffer(invalidPromotion)).toThrow(/invalid packed move/);

    const sameSquareMove = Buffer.from(valid);
    sameSquareMove.writeUInt16BE(0, BOOK_BINARY_HEADER_SIZE + 8);
    expect(() => Book.fromBinaryBuffer(sameSquareMove)).toThrow(/invalid packed move/);
  });

  it('rejects truncated and unsorted files', () => {
    const valid = makeBinaryBook([
      { key: '0000000000000001', move: 1804, weight: 1 },
      { key: '0000000000000002', move: 1804, weight: 1 },
    ]);

    expect(() => Book.fromBinaryBuffer(valid.subarray(0, valid.length - 1))).toThrow(/file length/);

    const unsorted = makeBinaryBook([
      { key: '0000000000000002', move: 1804, weight: 1 },
      { key: '0000000000000001', move: 1804, weight: 1 },
    ]);

    expect(() => Book.fromBinaryBuffer(unsorted)).toThrow(/not sorted/);
  });
});
