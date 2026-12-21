
import {
  closeSync,
  createWriteStream,
  existsSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { dirname, resolve } from 'node:path';
import { createReadStream } from 'node:fs';
import {
  BOOK_BINARY_HEADER_SIZE,
  BOOK_BINARY_MAGIC,
  BOOK_BINARY_RECORD_SIZE,
  BOOK_BINARY_VERSION,
} from '../src/book/book.js';

const BATCH_RECORDS = 65_536;
const LINE_PATTERN = /^([0-9a-f]{16})\s+([a-h][1-8][a-h][1-8][qrbn]?)\s+(\d+)$/;
const FILES = 'abcdefgh';
const PROMOTIONS: Record<string, number> = {
  n: 1,
  b: 2,
  r: 3,
  q: 4,
};

function parseSquare(square: string): number {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]) - 1;

  if (file < 0 || rank < 0 || rank > 7) {
    throw new Error(`invalid square "${square}"`);
  }

  return rank * 8 + file;
}

function encodeMove(uci: string): number {
  const from = parseSquare(uci.slice(0, 2));
  const to = parseSquare(uci.slice(2, 4));
  const promotion = uci.length === 5 ? PROMOTIONS[uci[4]] : 0;

  if (from === to || promotion === undefined) {
    throw new Error(`invalid UCI move "${uci}"`);
  }

  return from | (to << 6) | (promotion << 12);
}

function createHeader(entryCount: number, positionCount: number): Buffer {
  const header = Buffer.alloc(BOOK_BINARY_HEADER_SIZE);

  header.write(BOOK_BINARY_MAGIC, 0, 'ascii');
  header.writeUInt32BE(BOOK_BINARY_VERSION, 8);
  header.writeUInt32BE(BOOK_BINARY_RECORD_SIZE, 12);
  header.writeBigUInt64BE(BigInt(entryCount), 16);
  header.writeUInt32BE(positionCount, 24);

  return header;
}

async function writeAndWait(
  stream: ReturnType<typeof createWriteStream>,
  chunk: Buffer,
): Promise<void> {
  if (!stream.write(chunk)) {
    await once(stream, 'drain');
  }
}

async function convert(inputPath: string, outputPath: string): Promise<void> {
  const input = resolve(inputPath);
  const output = resolve(outputPath);

  if (input === output) {
    throw new Error('input and output paths must be different');
  }

  if (!existsSync(input)) {
    throw new Error(`input file does not exist: ${input}`);
  }

  const temporary = `${output}.${process.pid}.tmp`;

  if (existsSync(temporary)) {
    unlinkSync(temporary);
  }

  let stream: ReturnType<typeof createWriteStream> | undefined;

  try {
    stream = createWriteStream(temporary, { flags: 'wx' });

    const emptyHeader = Buffer.alloc(BOOK_BINARY_HEADER_SIZE);
    await writeAndWait(stream, emptyHeader);

    const batch = Buffer.allocUnsafe(BATCH_RECORDS * BOOK_BINARY_RECORD_SIZE);
    let batchRecords = 0;

    let entryCount = 0;
    let positionCount = 0;
    let previousKey = '';
    let currentKey = '';

    const lines = createInterface({
      input: createReadStream(input, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });

    let lineNumber = 0;

    for await (const rawLine of lines) {
      lineNumber++;
      const line = rawLine.trim();

      if (line === '' || line.startsWith('#')) continue;

      const match = LINE_PATTERN.exec(line);
      if (match === null) {
        throw new Error(`line ${lineNumber}: malformed book entry`);
      }

      const key = match[1];
      const uci = match[2];
      const weight = Number(match[3]);

      if (!Number.isSafeInteger(weight) || weight <= 0 || weight > 0xffff_ffff) {
        throw new Error(`line ${lineNumber}: weight must be a positive uint32`);
      }

      if (previousKey !== '' && key < previousKey) {
        throw new Error(`line ${lineNumber}: position keys are not sorted`);
      }

      if (key !== currentKey) {
        positionCount++;
        currentKey = key;
      }

      const packedMove = encodeMove(uci);
      const offset = batchRecords * BOOK_BINARY_RECORD_SIZE;

      batch.writeUInt32BE(Number.parseInt(key.slice(0, 8), 16), offset);
      batch.writeUInt32BE(Number.parseInt(key.slice(8, 16), 16), offset + 4);
      batch.writeUInt16BE(packedMove, offset + 8);
      batch.writeUInt32BE(weight, offset + 10);

      batchRecords++;
      entryCount++;
      previousKey = key;

      if (batchRecords === BATCH_RECORDS) {
        await writeAndWait(stream, batch);
        batchRecords = 0;
      }

      if (entryCount % 5_000_000 === 0) {
        process.stdout.write(
          `Converted ${entryCount.toLocaleString()} entries; ` +
          `${positionCount.toLocaleString()} positions\r`,
        );
      }
    }

    if (batchRecords > 0) {
      await writeAndWait(
        stream,
        batch.subarray(0, batchRecords * BOOK_BINARY_RECORD_SIZE),
      );
    }

    stream.end();
    await once(stream, 'finish');
    stream = undefined;

    const header = createHeader(entryCount, positionCount);
    const fd = openSync(temporary, 'r+');

    try {
      writeSync(fd, header, 0, header.length, 0);
    } finally {
      closeSync(fd);
    }

    renameSync(temporary, output);

    process.stdout.write('\n');
    console.log('Binary book conversion complete.');
    console.log(`Entries:   ${entryCount.toLocaleString()}`);
    console.log(`Positions: ${positionCount.toLocaleString()}`);
    console.log(`Record size: ${BOOK_BINARY_RECORD_SIZE} bytes`);
    console.log(`Binary size: ${(BOOK_BINARY_HEADER_SIZE + entryCount * BOOK_BINARY_RECORD_SIZE).toLocaleString()} bytes`);
    console.log(`Output: ${output}`);
  } catch (error) {
    stream?.destroy();

    if (existsSync(temporary)) {
      unlinkSync(temporary);
    }

    throw error;
  }
}

async function main(): Promise<void> {
  const [, , inputPath, outputPath] = process.argv;

  if (inputPath === undefined || outputPath === undefined) {
    console.error(
      'Usage: npm run convert-book -- <input.txt> <output.bin>',
    );
    process.exitCode = 1;
    return;
  }

  if (dirname(resolve(outputPath)) === dirname(resolve(inputPath)) &&
      resolve(outputPath) === resolve(inputPath)) {
    throw new Error('input and output paths must be different');
  }

  await convert(inputPath, outputPath);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
