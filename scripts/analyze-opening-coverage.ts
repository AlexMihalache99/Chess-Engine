
import { writeFile } from 'node:fs/promises';
import { readGames } from '../src/book/pgn.js';

interface Stats {
  games: number;
  at20: number;
  at24: number;
  at30: number;
  totalPlies: number;
}

function createStats(): Stats {
  return {
    games: 0,
    at20: 0,
    at24: 0,
    at30: 0,
    totalPlies: 0,
  };
}

function addGame(stats: Stats, plies: number): void {
  stats.games++;
  stats.totalPlies += plies;

  if (plies >= 20) stats.at20++;
  if (plies >= 24) stats.at24++;
  if (plies >= 30) stats.at30++;
}

function toTsv(
  rows: [string, Stats][],
  firstColumn: string,
): string {
  const header = [
    firstColumn,
    'games',
    'average_plies',
    'games_20_plies',
    'games_24_plies',
    'games_30_plies',
    'pct_20_plies',
    'pct_24_plies',
    'pct_30_plies',
  ].join('\t');

  const lines = rows.map(([name, stats]) => {
    const pct = (count: number) =>
      ((count / stats.games) * 100).toFixed(2);

    return [
      name,
      stats.games,
      (stats.totalPlies / stats.games).toFixed(1),
      stats.at20,
      stats.at24,
      stats.at30,
      pct(stats.at20),
      pct(stats.at24),
      pct(stats.at30),
    ].join('\t');
  });

  return [header, ...lines].join('\n') + '\n';
}

async function main(): Promise<void> {
  const pgnPath = process.argv[2] ?? 'pgn/lichess-2500-180.pgn';

  const ecoStats = new Map<string, Stats>();
  const openingStats = new Map<string, Stats>();

  let total = 0;
  let missingEco = 0;
  let missingOpening = 0;

  console.log(`Analyzing: ${pgnPath}`);

  for await (const game of readGames(pgnPath)) {
    total++;

    const plies = game.moves.length;
    const eco = game.eco ?? 'UNKNOWN';
    const opening = game.opening ?? 'UNKNOWN';

    if (game.eco === null) missingEco++;
    if (game.opening === null) missingOpening++;

    if (!ecoStats.has(eco)) ecoStats.set(eco, createStats());
    if (!openingStats.has(opening)) {
      openingStats.set(opening, createStats());
    }

    addGame(ecoStats.get(eco)!, plies);
    addGame(openingStats.get(opening)!, plies);

    if (total % 250000 === 0) {
      console.error(`Scanned ${total.toLocaleString()} games...`);
    }
  }

  const sortByGames = (map: Map<string, Stats>) =>
    [...map.entries()].sort(
      (a, b) => b[1].games - a[1].games,
    );

  const ecoRows = sortByGames(ecoStats);
  const openingRows = sortByGames(openingStats);

  await writeFile(
    'pgn/opening-coverage-eco.tsv',
    toTsv(ecoRows, 'eco'),
  );

  await writeFile(
    'pgn/opening-coverage-names.tsv',
    toTsv(openingRows, 'opening'),
  );

  console.log('\n=== DATASET SUMMARY ===');
  console.log('Total games:', total.toLocaleString());
  console.log('Distinct ECO codes:', ecoStats.size);
  console.log('Distinct opening names:', openingStats.size);
  console.log('Missing ECO:', missingEco.toLocaleString());
  console.log('Missing Opening:', missingOpening.toLocaleString());

  console.log('\n=== TOP 40 OPENINGS BY GAME COUNT ===');
  console.log(
    'Opening'.padEnd(55) +
    'Games'.padStart(12) +
    'Avg plies'.padStart(12) +
    '>=24 plies'.padStart(14),
  );

  for (const [name, stats] of openingRows.slice(0, 40)) {
    const average = (stats.totalPlies / stats.games).toFixed(1);
    const pct24 = ((stats.at24 / stats.games) * 100).toFixed(1);

    console.log(
      name.slice(0, 54).padEnd(55) +
      stats.games.toLocaleString().padStart(12) +
      average.padStart(12) +
      `${pct24}%`.padStart(14),
    );
  }

  console.log('\n=== TOP 30 ECO CODES BY GAME COUNT ===');

  for (const [eco, stats] of ecoRows.slice(0, 30)) {
    const pct24 = ((stats.at24 / stats.games) * 100).toFixed(1);

    console.log(
      `${eco.padEnd(8)} ${stats.games.toLocaleString().padStart(12)} games` +
      ` | >=24 plies: ${pct24}%`,
    );
  }

  console.log('\nReports written:');
  console.log('  pgn/opening-coverage-eco.tsv');
  console.log('  pgn/opening-coverage-names.tsv');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
