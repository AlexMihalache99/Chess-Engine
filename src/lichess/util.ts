/** Small shared helpers for the native Lichess client. */

export interface Logger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function consoleLogger(debug = false): Logger {
  const line = (level: string, message: string): string =>
    `${new Date().toISOString()} ${level} ${message}`;
  return {
    debug: (message) => {
      if (debug) console.log(line('DEBUG', message));
    },
    info: (message) => {
      console.log(line('INFO ', message));
    },
    warn: (message) => {
      console.warn(line('WARN ', message));
    },
    error: (message) => {
      console.error(line('ERROR', message));
    },
  };
}

export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Resolves after `ms`, or as soon as `signal` aborts (it never rejects). */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * Exponential backoff with jitter: base, 2*base, 4*base ... up to max, each randomly reduced by
 * up to 50% so that many clients do not reconnect at the same instant.
 */
export class Backoff {
  private attempt = 0;

  constructor(
    private readonly baseMs = 1000,
    private readonly maxMs = 60_000,
    private readonly rng: () => number = Math.random,
  ) {}

  next(): number {
    const exp = Math.min(this.maxMs, this.baseMs * 2 ** this.attempt);
    this.attempt++;
    return Math.floor(exp * (0.5 + this.rng() * 0.5));
  }

  reset(): void {
    this.attempt = 0;
  }
}
