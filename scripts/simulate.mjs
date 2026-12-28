/**
 * Plays AI-only matches without graphics and prints averages, for balancing.
 * Usage: npm run simulate -- [matches] [most minutes] [team 0 level] [team 1 level] [pitch scale] [full or relaxed fouls]
 * Matches are shared between a few processes, leaving some cores free.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const args = process.argv.slice(2);
if (args[0] === '--worker') {
  const [, first, step, matches, minutes, home, away, scale, fouls] = args;
  const { module } = await runnerImport('/scripts/match.ts');
  for (let seed = Number(first); seed <= Number(matches); seed += Number(step)) {
    const r = module.playMatch({ seed, minutes: Number(minutes), levels: [home, away], scale: Number(scale), fouls });
    console.log(JSON.stringify(r));
  }
} else {
  const [matches = 12, minutes = 15, home = 'normal', away = home, scale = 2, fouls = 'relaxed'] = args;
  const workers = Math.max(1, Math.min(Number(matches), Math.floor(availableParallelism() * 0.7)));
  const outputs = await Promise.all(Array.from({ length: workers }, (_, i) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', i + 1, workers, matches, minutes, home, away, scale, fouls].map(String),
      { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.on('close', (code) => (code === 0 ? done(text) : fail(new Error(`worker exited with ${code}`))));
  })));
  const results = outputs.join('').trim().split('\n').map((line) => JSON.parse(line));
  console.log(`averages over ${results.length} matches of up to ${minutes} minutes, ${home} v ${away}, ${scale}x pitch, ${fouls} fouls`);
  for (const k of Object.keys(results[0])) {
    const values = results.map((r) => r[k]);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    console.log(`  ${k.padEnd(12)} ${mean.toFixed(mean < 10 ? 2 : 1).padStart(6)}   (${Math.min(...values).toFixed(0)} to ${Math.max(...values).toFixed(0)})`);
  }
}
