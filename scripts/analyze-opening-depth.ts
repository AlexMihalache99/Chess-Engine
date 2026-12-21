import { readGames } from '../src/book/pgn.js';

async function main() {
  const pgnPath = process.argv[2] ?? 'pgn/LiChess-openings.pgn';

  const buckets = new Map<number, number>();
  let total = 0;
  let totalPlies = 0;
  let maxPlies = 0;
  let at20 = 0;
  let at24 = 0;
  let at30 = 0;

  console.log(`Analyzing: ${pgnPath}`);

  for await (const game of readGames(pgnPath)) {
    const plies = game.moves.length;

    total++;
    totalPlies += plies;
    maxPlies = Math.max(maxPlies, plies);

    if (plies >= 20) at20++;
    if (plies >= 24) at24++;
    if (plies >= 30) at30++;

    const bucket = Math.floor(plies / 4) * 4;
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);

    if (total % 250000 === 0) {
      console.error(`Scanned ${total.toLocaleString()} games...`);
    }
  }

  console.log('\n=== RESULTS ===');
  console.log('Total games:', total);
  console.log('Average plies:', total ? (totalPlies / total).toFixed(1) : 0);
  console.log('Maximum plies:', maxPlies);
  console.log('Games >= 20 plies:', at20);
  console.log('Games >= 24 plies:', at24);
  console.log('Games >= 30 plies:', at30);

  console.log('\n=== DEPTH DISTRIBUTION ===');

  for (const [bucket, count] of [...buckets].sort((a, b) => a[0] - b[0])) {
    console.log(
      `${bucket}-${bucket + 3} plies: ${count.toLocaleString()}`
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});