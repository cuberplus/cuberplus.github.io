import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { EOL } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';
import { rename } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import type { AdvancedCase, GeneratedAlgorithms } from '../src/database/advanced';
import type { SearchCheckpoint } from '../scrambler/src/cube/algorithmSearch';
import { runParallelGeneration } from './algorithm-generation-workers.mts';

const argument = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const phase = argument('--phase') ?? 'all', selected = argument('--case');
const pass = argument('--pass') ?? 'all';
const maxStates = Number(argument('--max-states') ?? 500000);
const workers = Number(argument('--workers') ?? 1), workerIndex = Number(argument('--worker-index') ?? -1);
const workerRun = argument('--worker-run');
if (!['all', 'shortest', 'ru'].includes(phase) || !['all', 'candidates', 'optimal'].includes(pass) || !Number.isSafeInteger(maxStates) || maxStates < 100 ||
  !Number.isSafeInteger(workers) || workers < 1 || !Number.isSafeInteger(workerIndex) || workerIndex < -1 || workerIndex >= workers ||
  workerIndex >= 0 && !/^parallel-\d+-\d+-(?:candidates|optimal)$/.test(workerRun ?? '')) {
  throw new Error('Use --phase all|shortest|ru, --pass all|candidates|optimal, --workers >= 1, and --max-states >= 100.');
}
const directory = new URL('../test-results/algorithm-generation/', import.meta.url);
mkdirSync(directory, { recursive: true });
const catalog = JSON.parse(readFileSync(new URL('../src/database/advancedCatalog.json', import.meta.url), 'utf8')) as AdvancedCase[];
const published = new URL('../src/database/advancedSolutions.json', import.meta.url);
const solutions = JSON.parse(readFileSync(published, 'utf8')) as Record<string, GeneratedAlgorithms>;
const output = workerIndex < 0 ? directory : new URL(`${workerRun}/`, directory);
const destination = workerIndex < 0 ? published : new URL(`${workerIndex}-solutions.json`, output);
const selectedCases = selected ? new Set(selected.split(',')) : undefined;
const selectedEntries = catalog.filter(entry => !selectedCases || selectedCases.has(`${entry.category}-${entry.id}`));
const entries = selectedEntries.filter((_, index) => workerIndex < 0 || index % workers === workerIndex);
if (!entries.length) throw new Error('No matching catalog cases. Run scripts/import-advanced-algsets.mts first.');
interface Progress { current: string; stage: string; updatedAt: string; total: number; shortest: number; ruPreferred: number; workers: number; maxStates: number }
function prepareWrite(file: URL, value: Record<string, GeneratedAlgorithms> | SearchCheckpoint | Progress): URL {
  const temporary = new URL(file.href + '.tmp');
  const json = JSON.stringify(value) + EOL;
  writeFileSync(temporary, file.pathname.endsWith('.gz') ? gzipSync(json, { level: 1 }) : json);
  return temporary;
}
async function write(file: URL, value: Record<string, GeneratedAlgorithms> | SearchCheckpoint | Progress) {
  const temporary = prepareWrite(file, value);
  for (let attempt = 0; ; attempt++) {
    try { await rename(temporary, file); return; }
    catch (failure) {
      const code = (failure as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '') || attempt >= 49) throw failure;
      await delay(Math.min(200, 20 * (attempt + 1)));
    }
  }
}
async function progress(current: string, stage: string) {
  await write(new URL(workerIndex < 0 ? 'progress.json' : `${workerIndex}-progress.json`, output), {
    current, stage, updatedAt: new Date().toISOString(), total: catalog.length, workers, maxStates,
    shortest: catalog.filter(entry => solutions[`${entry.category}-${entry.id}`]?.shortest !== undefined).length,
    ruPreferred: catalog.filter(entry => solutions[`${entry.category}-${entry.id}`]?.ruPreferred !== undefined).length });
}
if (workers > 1 && workerIndex < 0) {
  await runParallelGeneration({ workers, maxStates, phase, pass, selected, entries, directory, solutions,
    publish: () => write(published, solutions), progress });
} else {
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false } });
let completed = false;
try {
  const [{ loadCube }, { algorithmGoal, matchesAlgorithmGoal }, { algorithmMatcher }, search, { bestFoundAlgorithms }] = await Promise.all([
    server.ssrLoadModule('/timer/src/Core/puzzle.ts'),
    server.ssrLoadModule('/shared/cube/algorithmGoals.ts'),
    server.ssrLoadModule('/timer/src/Analysis/algorithmMatching.ts'),
    server.ssrLoadModule('/scrambler/src/cube/algorithmSearch.ts'),
    server.ssrLoadModule('/scrambler/src/cube/algorithmCandidates.ts'),
  ]) as [typeof import('../timer/src/Core/puzzle'), typeof import('../shared/cube/algorithmGoals'),
    typeof import('../timer/src/Analysis/algorithmMatching'), typeof import('../scrambler/src/cube/algorithmSearch'),
    typeof import('../scrambler/src/cube/algorithmCandidates')];
  const cube = await loadCube(), goals = new Map(catalog.map(entry => [entry.category, algorithmGoal(cube.puzzle, entry.category)]));
  const matcher = algorithmMatcher(cube);
  const canonical = (algorithm: string) => search.canonicalAlgorithm(matcher.outerMoves(algorithm).moves.join(' '));
  async function publish(entry: AdvancedCase, role: 'shortest' | 'ruPreferred', algorithm: string, optimal: boolean) {
    const key = `${entry.category}-${entry.id}`, previous = solutions[key] ?? {};
    const other = previous[role === 'shortest' ? 'ruPreferred' : 'shortest'];
    const normalized = canonical(algorithm);
    if ([canonical(entry.algorithm), ...(other === undefined ? [] : [canonical(other)])].includes(normalized)) {
      throw new Error(`${key}: the engine returned a duplicate algorithm.`);
    }
    if (!matchesAlgorithmGoal(cube.solved().applyAlg(entry.setup).applyAlg(normalized), goals.get(entry.category)!)) {
      throw new Error(`${key}: the generated ${role} algorithm does not complete every required step.`);
    }
    const old = previous[role], objective = role === 'shortest' ? 'shortest' : 'ru';
    if (old !== undefined && (!optimal && !previous.provisional?.[role] ||
      search.compareAlgorithms(normalized, canonical(old), objective) > 0)) return;
    if (old === normalized && Boolean(previous.provisional?.[role]) === !optimal) return;
    previous[role] = normalized;
    previous.provisional ??= {};
    if (optimal) delete previous.provisional[role]; else previous.provisional[role] = true;
    if (!Object.keys(previous.provisional).length) delete previous.provisional;
    solutions[key] = previous;
    await write(destination, solutions);
    await progress(key, optimal ? `optimal-${role}` : `best-found-${role}`);
    console.log(`${key}: verified ${optimal ? 'optimal' : 'best-found'} ${role} = ${normalized}`);
  }
  let repaired = false;
  for (const entry of catalog) {
    const previous = solutions[`${entry.category}-${entry.id}`];
    if (!previous) continue;
    const used = new Set([canonical(entry.algorithm)]);
    for (const role of ['shortest', 'ruPreferred'] as const) {
      const algorithm = previous[role];
      if (algorithm === undefined) continue;
      const key = canonical(algorithm);
      if (used.has(key)) { delete previous[role]; if (previous.provisional) delete previous.provisional[role]; repaired = true; }
      else used.add(key);
    }
  }
  if (repaired) await write(destination, solutions);
  const deferred: string[] = [];
  const stages = phase === 'all' ? ['shortest', 'ru'] as const : [phase as 'shortest' | 'ru'];
  if (pass !== 'optimal') for (const entry of entries) {
    const key = `${entry.category}-${entry.id}`, previous = solutions[key] ?? {};
    if (stages.every(stage => previous[stage === 'shortest' ? 'shortest' : 'ruPreferred'] !== undefined)) continue;
    await progress(key, 'finding-candidates');
    const candidates = await bestFoundAlgorithms(cube.puzzle, goals.get(entry.category)!, entry.setup,
      [canonical(entry.algorithm)], [previous.shortest, previous.ruPreferred].filter((value): value is string => value !== undefined));
    for (const stage of stages) {
      const current = solutions[key] ?? {}, role = stage === 'shortest' ? 'shortest' : 'ruPreferred';
      if (current[role] !== undefined) continue;
      const other = current[stage === 'shortest' ? 'ruPreferred' : 'shortest'];
      const candidate = candidates.filter(algorithm => other === undefined || algorithm !== canonical(other))
        .toSorted((a, b) => search.compareAlgorithms(a, b, stage))[0];
      if (candidate !== undefined) await publish(entry, role, candidate, false);
    }
  }
  const jobs = entries.toSorted((a, b) => search.algorithmLength(a.setup) - search.algorithmLength(b.setup))
    .flatMap(entry => stages.map(stage => ({ entry, stage, checkpointed: ['.json.gz', '.json'].some(extension =>
      existsSync(new URL(`${entry.category}-${entry.id}-${stage}${extension}`, directory))) })))
    .toSorted((a, b) => Number(a.checkpointed) - Number(b.checkpointed));
  for (const { entry, stage } of pass === 'candidates' ? [] : jobs) {
    const key = `${entry.category}-${entry.id}`, previous = solutions[key] ?? {}, puzzle = goals.get(entry.category)!;
    const role = stage === 'shortest' ? 'shortest' : 'ruPreferred';
    if (previous[role] !== undefined && !previous.provisional?.[role]) continue;
    const other = previous[stage === 'shortest' ? 'ruPreferred' : 'shortest'];
    const exclude = [...new Set([canonical(entry.algorithm), ...(other === undefined ? [] : [canonical(other)])])].sort();
    await progress(key, stage);
    const checkpointFile = new URL(`${key}-${stage}.json.gz`, directory), legacyFile = new URL(`${key}-${stage}.json`, directory);
    const compressed = existsSync(checkpointFile);
    const saved = compressed || existsSync(legacyFile) ? JSON.parse(compressed
      ? gunzipSync(readFileSync(checkpointFile)).toString('utf8') : readFileSync(legacyFile, 'utf8')) as SearchCheckpoint : undefined;
    if (saved && !compressed) { await write(checkpointFile, saved); unlinkSync(legacyFile); }
    const checkpoint = saved?.format === 'cuberplus-algorithm-search-v4' && saved.objective === stage &&
      JSON.stringify(saved.excluded) === JSON.stringify(exclude) ? saved : undefined;
    console.log(`${key}: starting ${stage === 'shortest' ? 'exact distinct HTM' : 'exact distinct weighted R/U'} search`);
    let candidate: string | undefined;
    const options = { checkpoint, exclude, maxStates, onCandidate: (algorithm: string) => { candidate = algorithm; }, save: (value: SearchCheckpoint) => {
      if (!checkpoint || value.expanded !== checkpoint.expanded || value.best.length !== checkpoint.best.length) {
        renameSync(prepareWrite(checkpointFile, value), checkpointFile);
      }
    } };
    try {
      const result = stage === 'shortest'
        ? await search.shortestAlgorithm(puzzle, entry.setup, search.algorithmLength(canonical(entry.setup)), options)
        : search.ruPreferredAlgorithm(puzzle, entry.setup, options);
      await publish(entry, role, result, true);
      for (const file of [checkpointFile, legacyFile]) if (existsSync(file)) unlinkSync(file);
    } catch (failure) {
      if (!(failure instanceof search.SearchResourceLimit)) throw failure;
      if (candidate !== undefined) await publish(entry, role, candidate, false);
      deferred.push(`${key}-${stage}`); console.log(`${key}: ${failure.message}`);
      continue;
    }
  }
  await progress('', deferred.length ? 'optimality-paused-at-memory-limit' : pass === 'candidates' ? 'candidates-complete' : 'complete');
  console.log(deferred.length ? `${deferred.length} searches checkpointed. Resume with --max-states ${maxStates * 2}.` : 'Selected generation work complete.');
  if (deferred.length) process.exitCode = 2;
  completed = true;
} finally {
  try { await Promise.all(Object.values(server.environments).map(environment => environment.depsOptimizer?.scanProcessing)); }
  finally {
    await server.close();
    if (completed && workerIndex >= 0) process.send?.({ complete: true, code: process.exitCode ?? 0 });
  }
}
}
