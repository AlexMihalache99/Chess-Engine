/**
 * Command line of the native Lichess client.
 *
 *   node dist/lichess/main.js run [--config FILE] [--verbose]      play games
 *   node dist/lichess/main.js whoami                                 show the account of the token
 *   node dist/lichess/main.js upgrade --yes                          IRREVERSIBLE: make it a BOT account
 *
 * The token is read from the LICHESS_BOT_TOKEN environment variable (never from a file).
 * Ctrl-C / SIGTERM: stop accepting challenges and finish the running games; a second signal quits now.
 */

import { LichessApi } from './api.js';
import { LichessBot } from './bot.js';
import { ConfigError, loadConfig } from './config.js';
import { UciEngineProcess } from './uci-client.js';
import { consoleLogger, errorMessage } from './util.js';

const args = process.argv.slice(2);
const command = args[0] !== undefined && !args[0].startsWith('--') ? args[0] : 'run';

function flagValue(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<number> {
  const log = consoleLogger(args.includes('--verbose'));
  const token = process.env.LICHESS_BOT_TOKEN?.trim() ?? '';
  if (token === '') {
    log.error('set the LICHESS_BOT_TOKEN environment variable (see docs/lichess-deployment.md)');
    return 1;
  }
  const configPath = flagValue('--config') ?? 'deploy/native/config.json';

  if (command === 'whoami' || command === 'upgrade') {
    const api = new LichessApi({ token, logger: log });
    const account = await api.getAccount();
    log.info(`token belongs to ${account.username} (title: ${account.title ?? 'none'})`);
    if (command === 'upgrade') {
      if (account.title === 'BOT') {
        log.info('already a BOT account, nothing to do');
        return 0;
      }
      if (!args.includes('--yes')) {
        log.error(
          'upgrading is IRREVERSIBLE and only works for an account that has never played a game; ' +
            'run again with --yes to proceed',
        );
        return 1;
      }
      await api.upgradeToBot();
      log.info('upgrade done: the account is now a BOT account');
    }
    return 0;
  }

  if (command !== 'run') {
    log.error(`unknown command "${command}" (use run, whoami or upgrade)`);
    return 1;
  }

  const config = loadConfig(configPath);
  const api = new LichessApi({ token, baseUrl: config.baseUrl, logger: log });
  const bot = new LichessBot({
    api,
    config,
    engineFactory: () => UciEngineProcess.start(config.engine, log),
    log,
  });

  const controller = new AbortController();
  let signalCount = 0;
  const onSignal = (name: string): void => {
    signalCount++;
    if (signalCount === 1) {
      log.info(
        `${name}: no new games will be accepted; finishing the running games (signal again to quit now)`,
      );
      bot.stopAccepting();
      void bot.whenIdle().then(() => {
        controller.abort();
      });
    } else {
      log.warn('forcing shutdown');
      controller.abort();
    }
  };
  process.on('SIGINT', () => {
    onSignal('SIGINT');
  });
  process.on('SIGTERM', () => {
    onSignal('SIGTERM');
  });

  log.info(`engine: ${config.engine.command} ${config.engine.args.join(' ')}`);
  await bot.run(controller.signal);
  log.info('stopped');
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(
    error instanceof ConfigError ? `configuration error: ${error.message}` : errorMessage(error),
  );
  process.exitCode = 1;
}
