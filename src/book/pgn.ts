/** Minimal PGN reader: splits a file into games and extracts the SAN move list of each. */

export interface PgnGame {
  /** Value of the FEN tag, or null for a game from the standard start position. */
  fen: string | null;
  /** Value of the Result tag ("1-0", "0-1", "1/2-1/2", "*"), or null. */
  result: string | null;
  /** SAN tokens of the main line (comments, variations, NAGs and move numbers removed). */
  moves: string[];
}

const RESULT_TOKENS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

/** Removes comments, variations, NAGs, move numbers and results; returns the SAN tokens. */
export function tokenizeMovetext(movetext: string): string[] {
  let text = movetext.replace(/\{[^}]*\}/g, ' ');
  let depth = 0;
  let withoutVariations = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth > 0) depth--;
    } else if (depth === 0) withoutVariations += ch;
  }
  text = withoutVariations
    .replace(/\$\d+/g, ' ')
    .replace(/\d+\.+/g, ' ')
    // Some exporters emit NAGs and the en-passant marker as standalone tokens.
    .replace(/(^|\s)[!?]+(?=\s|$)/g, ' ')
    .replace(/\s+e\.p\.(?=\s|$)/gi, ' ');
  return text.split(/\s+/).filter((token) => token !== '' && !RESULT_TOKENS.has(token));
}

function tagValue(tags: readonly string[], name: string): string | null {
  for (const tag of tags) {
    const match = /^\[(\w+)\s+"((?:\\.|[^"\\])*)"\]$/.exec(tag);
    if (match !== null && match[1].toLowerCase() === name.toLowerCase()) {
      return match[2].replace(/\\([\\"])/g, '$1');
    }
  }
  return null;
}

/** Splits PGN text into games. Games without any moves are dropped. */
export function extractGames(text: string): PgnGame[] {
  const games: PgnGame[] = [];
  let tags: string[] = [];
  let moveLines: string[] = [];

  const flush = (): void => {
    if (moveLines.length > 0) {
      const moves = tokenizeMovetext(moveLines.join(' '));
      if (moves.length > 0) {
        games.push({ fen: tagValue(tags, 'FEN'), result: tagValue(tags, 'Result'), moves });
      }
    }
    tags = [];
    moveLines = [];
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      if (moveLines.length > 0) flush();
      tags.push(line);
    } else if (line === '' || line.startsWith('%')) {
      continue;
    } else {
      moveLines.push(line.replace(/;.*$/, ''));
    }
  }
  flush();
  return games;
}
