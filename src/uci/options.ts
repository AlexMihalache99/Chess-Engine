/**
 * UCI options: defaults, the lines printed in answer to `uci`, and `setoption` handling.
 *
 *   Hash           transposition table size in MB
 *   Threads        accepted for GUI compatibility; only 1 is supported
 *   Move Overhead  milliseconds subtracted from every move's time budget to cover network and
 *                  process latency (raise it for slow connections such as Lichess)
 *   Clear Hash     button: forget the transposition table and history
 *   OwnBook        use the opening book (BookFile) before searching
 *   BookFile       path of a book built with `npm run build-book`
 */

export interface OptionValues {
  hash: number;
  threads: number;
  moveOverhead: number;
  ownBook: boolean;
  bookFile: string;
}

export const DEFAULT_OPTIONS: Readonly<OptionValues> = {
  hash: 16,
  threads: 1,
  moveOverhead: 100,
  ownBook: false,
  bookFile: '',
};

export const OPTION_LINES: readonly string[] = [
  'option name Hash type spin default 16 min 1 max 2048',
  'option name Threads type spin default 1 min 1 max 1',
  'option name Move Overhead type spin default 100 min 0 max 5000',
  'option name Clear Hash type button',
  'option name OwnBook type check default false',
  'option name BookFile type string default <empty>',
];

export type OptionKey = 'hash' | 'clearHash' | 'threads' | 'moveOverhead' | 'ownBook' | 'bookFile';

export type OptionResult = { changed: OptionKey } | { error: string };

/** Integer parse with clamping to [min, max]; null if the text is not an integer. */
function parseSpin(value: string, min: number, max: number): number | null {
  const text = value.trim();
  if (!/^-?\d+$/.test(text)) return null;
  return Math.min(max, Math.max(min, Number(text)));
}

function parseBool(value: string): boolean | null {
  const text = value.trim().toLowerCase();
  if (text === 'true') return true;
  if (text === 'false') return false;
  return null;
}

/** Applies `setoption name <name> value <value>` to `values` (mutating it). */
export function applyOption(values: OptionValues, name: string, value: string): OptionResult {
  switch (name.trim().toLowerCase()) {
    case 'hash': {
      const v = parseSpin(value, 1, 2048);
      if (v === null) return { error: `invalid value for Hash: ${value}` };
      values.hash = v;
      return { changed: 'hash' };
    }
    case 'threads': {
      const v = parseSpin(value, 1, 1);
      if (v === null) return { error: `invalid value for Threads: ${value}` };
      values.threads = v;
      return { changed: 'threads' };
    }
    case 'move overhead': {
      const v = parseSpin(value, 0, 5000);
      if (v === null) return { error: `invalid value for Move Overhead: ${value}` };
      values.moveOverhead = v;
      return { changed: 'moveOverhead' };
    }
    case 'clear hash':
      return { changed: 'clearHash' };
    case 'ownbook': {
      const v = parseBool(value);
      if (v === null) return { error: `invalid value for OwnBook: ${value}` };
      values.ownBook = v;
      return { changed: 'ownBook' };
    }
    case 'bookfile': {
      const path = value.trim();
      values.bookFile = path === '<empty>' ? '' : path;
      return { changed: 'bookFile' };
    }
    default:
      return { error: `unknown option: ${name}` };
  }
}
