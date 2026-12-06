// Checks src/data/governancePool.json against the board's rules. Run: npm run validate-pool
import { readFile } from 'node:fs/promises';
import { validatePool } from './pool-rules.mjs';

const path = new URL('../src/data/governancePool.json', import.meta.url);
const pool = JSON.parse(await readFile(path, 'utf8'));
const problems = validatePool(pool);
const counts = ['departures', 'arrivals'].map((board) => `${pool.filter((item) => item.board === board).length} ${board}`);

if (problems.length > 0) {
  console.error(`Pool has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log(`Pool OK: ${counts.join(', ')}.`);
}
