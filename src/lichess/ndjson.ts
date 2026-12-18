/**
 * Incremental NDJSON (one JSON value per line) parser for streamed HTTP bodies.
 *
 * Handles lines split across chunks, multi-byte UTF-8 characters split across chunks, CRLF line
 * ends and the blank keep-alive lines Lichess sends. A line that is not valid JSON is reported
 * through `onError` and skipped, so one bad line cannot kill a stream.
 */
export class NdjsonParser {
  private buffer = '';
  private readonly decoder = new TextDecoder();

  constructor(private readonly onError: (line: string, error: Error) => void = () => undefined) {}

  /** Feeds a chunk and returns the values of all lines completed by it. */
  push(chunk: Uint8Array): unknown[] {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    return this.parseLines(lines);
  }

  /** Call at the end of the stream: parses a final line that has no trailing newline. */
  flush(): unknown[] {
    const rest = this.buffer + this.decoder.decode();
    this.buffer = '';
    return this.parseLines([rest]);
  }

  private parseLines(lines: string[]): unknown[] {
    const values: unknown[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (line === '') continue;
      try {
        values.push(JSON.parse(line) as unknown);
      } catch (error) {
        this.onError(line, error instanceof Error ? error : new Error(String(error)));
      }
    }
    return values;
  }
}
