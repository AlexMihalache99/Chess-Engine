/**
 * Entry point: `node dist/uci/main.js`. Reads UCI commands from stdin, writes to stdout.
 */

import { createInterface } from 'node:readline';
import { UciEngine } from './engine.js';

const rl = createInterface({ input: process.stdin });

const engine = new UciEngine({
  write: (line) => {
    process.stdout.write(`${line}\n`);
  },
  exit: () => {
    // Let pending output flush and the event loop drain; the unref'd timer is a safety net.
    rl.close();
    process.stdin.pause();
    setTimeout(() => {
      process.exit(0);
    }, 1000).unref();
  },
});

process.stdout.on('error', () => {
  process.exit(0);
});

rl.on('line', (line) => {
  engine.handleLine(line);
});
rl.on('close', () => {
  engine.handleLine('quit');
});
