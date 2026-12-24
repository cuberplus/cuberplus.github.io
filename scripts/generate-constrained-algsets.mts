import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { KPuzzle } from 'cubing/kpuzzle';
import { createServer } from 'vite';
import type { AdvancedCase, GeneratedAlgorithms } from '../src/database/advanced';
import type { ConstrainedCheckpoint } from '../scrambler/src/cube/constrainedSearch';
import { prepareGenerationWrite, writeGeneration } from './algorithm-generation-storage.mts';

const argument = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const maxStates = Number(argument('--max-states') ?? 500000), backDepth = Number(argument('--back-depth') ?? 5);
const workLimit = Number(argument('--work-limit') ?? 2000000), rounds = Number(argument('--rounds') ?? 0);
const dryRun = process.argv.includes('--dry-run'), selected = argument('--case');
if (![maxStates, backDepth, workLimit, rounds].every(Number.isSafeInteger) ||
  maxStates < 100 || backDepth < 0 || workLimit < 1 || rounds < 0) {
  throw new Error('Use --max-states >= 100, --back-depth >= 0, --work-limit >= 1, and --rounds >= 0 (0 continues until complete).');
}
const catalog = JSON.parse(readFileSync(new URL('../src/database/advancedCatalog.json', import.meta.url), 'utf8')) as AdvancedCase[];
const published = new URL('../src/database/advancedSolutions.json', import.meta.url);
const solutions = JSON.parse(readFileSync(published, 'utf8')) as Record<string, GeneratedAlgorithms>;
const selectedCases = selected ? new Set(selected.split(',')) : undefined;
const entries = catalog.filter(entry => !selectedCases || selectedCases.has(`${entry.category}-${entry.id}`));
if (!entries.length || selectedCases && entries.length !== selectedCases.size) throw new Error('Unknown or empty case selection.');
interface Outcome {
  baseline: string; current?: string; setup: string; excluded: string[]; complete: boolean;
  visited: number; updatedAt: string;
}
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false } });
try {
  const [{ loadCube }, { algorithmGoal, matchesAlgorithmGoal }, { algorithmMatcher }, search, constrained, { promoteConstrainedAlgorithm }] =
    await Promise.all([
      server.ssrLoadModule('/timer/src/Core/puzzle.ts'), server.ssrLoadModule('/shared/cube/algorithmGoals.ts'),
      server.ssrLoadModule('/timer/src/Analysis/algorithmMatching.ts'), server.ssrLoadModule('/scrambler/src/cube/algorithmSearch.ts'),
      server.ssrLoadModule('/scrambler/src/cube/constrainedSearch.ts'), server.ssrLoadModule('/src/database/constrainedAlgorithms.ts'),
    ]) as [typeof import('../timer/src/Core/puzzle'), typeof import('../shared/cube/algorithmGoals'),
      typeof import('../timer/src/Analysis/algorithmMatching'), typeof import('../scrambler/src/cube/algorithmSearch'),
      typeof import('../scrambler/src/cube/constrainedSearch'), typeof import('../src/database/constrainedAlgorithms')];
  const directory = new URL(`../test-results/algorithm-generation/${constrained.constrainedSearchProfile}/${dryRun ? 'dry-run/' : ''}`, import.meta.url);
  mkdirSync(directory, { recursive: true });
  const resultsFile = new URL('results.json', directory), progressFile = new URL('progress.json', directory);
  const outcomes = existsSync(resultsFile) ? JSON.parse(readFileSync(resultsFile, 'utf8')) as Record<string, Outcome> : {};
  const cube = await loadCube(), matcher = algorithmMatcher(cube);
  const canonical = (algorithm: string) => search.canonicalAlgorithm(matcher.outerMoves(algorithm).moves.join(' '));
  const groups = new Map<string, { goal: KPuzzle; entries: AdvancedCase[] }>();
  const exclusions = (entry: AdvancedCase) => {
    const alternate = solutions[`${entry.category}-${entry.id}`]?.shortest;
    return [...new Set([canonical(entry.algorithm), ...(alternate === undefined ? [] : [canonical(alternate)])])].sort();
  };
  for (const entry of entries) {
    const key = `${entry.category}-${entry.id}`, current = solutions[key]?.ruPreferred, excluded = exclusions(entry);
    if (current === undefined) throw new Error(`${key} has no existing R/U Preferred baseline.`);
    const saved = outcomes[key];
    if (!saved || saved.current !== current || saved.setup !== entry.setup || JSON.stringify(saved.excluded) !== JSON.stringify(excluded)) {
      outcomes[key] = { baseline: current, current, setup: entry.setup, excluded, complete: false, visited: 0, updatedAt: new Date().toISOString() };
      const file = new URL(`${key}.json.gz`, directory);
      if (existsSync(file)) renameSync(file, new URL(`${key}-previous-${Date.now()}.json.gz`, directory));
    }
    const goal = algorithmGoal(cube.puzzle, entry.category), signature = JSON.stringify(goal.definition.defaultPattern);
    const group = groups.get(signature) ?? { goal, entries: [] };
    group.entries.push(entry); groups.set(signature, group);
  }
  let round = 0, reverseDepth = 0, reverseStates = 0;
  async function progress(current: string, stage: string) {
    const selectedOutcomes = entries.map(entry => outcomes[`${entry.category}-${entry.id}`]);
    await writeGeneration(progressFile, {
      profile: constrained.constrainedSearchProfile, current, stage, updatedAt: new Date().toISOString(),
      total: entries.length, completed: selectedOutcomes.filter(value => value.complete).length,
      improved: selectedOutcomes.filter(value => value.current !== undefined && search.compareAlgorithms(value.current, value.baseline, 'shortest') < 0).length,
      visited: selectedOutcomes.reduce((sum, value) => sum + value.visited, 0), round,
      reverseDepth, reverseStates, maxStates, workLimit, workers: 1,
      rssMiB: Math.round(process.memoryUsage().rss / 1048576), dryRun,
    });
  }
  while (!rounds || round < rounds) {
    if (entries.every(entry => outcomes[`${entry.category}-${entry.id}`].complete)) break;
    round++;
    for (const group of groups.values()) {
      const pending = group.entries.filter(entry => !outcomes[`${entry.category}-${entry.id}`].complete)
        .sort((a, b) => search.algorithmLength(a.setup) - search.algorithmLength(b.setup));
      if (!pending.length) continue;
      const categories = [...new Set(pending.map(entry => entry.category))].join('/');
      await progress(categories, 'building-backward-frontier');
      const solver = new constrained.ConstrainedSolver(group.goal, { backDepth, maxStates });
      reverseDepth = solver.reverseDepth; reverseStates = solver.reverseStates;
      console.log(`${categories}: reusable backward frontier, complete through ${reverseDepth} HTM, ${reverseStates} stored tails.`);
      for (const entry of pending) {
        const key = `${entry.category}-${entry.id}`, outcome = outcomes[key], excluded = exclusions(entry);
        const checkpointFile = new URL(`${key}.json.gz`, directory);
        const checkpoint = existsSync(checkpointFile)
          ? JSON.parse(gunzipSync(readFileSync(checkpointFile)).toString('utf8')) as ConstrainedCheckpoint : undefined;
        const baseline = canonical(outcome.baseline);
        await progress(key, 'searching-htm-then-qtm-then-dl');
        const result = solver.search(entry.setup, {
          maxHtm: search.algorithmLength(baseline), maxQtm: search.algorithmQtmLength(baseline) - 1,
          exclude: excluded, checkpoint, workLimit,
          save: value => { renameSync(prepareGenerationWrite(checkpointFile, value), checkpointFile); },
        });
        if (result.algorithm !== undefined) {
          const normalized = canonical(result.algorithm);
          if (excluded.includes(normalized) || !constrained.allowsConstrainedAlgorithm(normalized) ||
            !matchesAlgorithmGoal(cube.solved().applyAlg(entry.setup).applyAlg(normalized), group.goal)) {
            throw new Error(`${key}: constrained result failed independent physical/constraint verification.`);
          }
          const previous = solutions[key], replacement = promoteConstrainedAlgorithm(previous, normalized, result.complete);
          if (replacement) {
            solutions[key] = replacement;
            if (!dryRun) await writeGeneration(published, solutions);
            console.log(`${key}: ${dryRun ? 'would promote' : 'promoted'} ${search.algorithmLength(normalized)} HTM / ` +
              `${search.algorithmQtmLength(normalized)} QTM: ${normalized}; previous R/U Preferred retained unlabeled.`);
          }
        }
        outcome.current = solutions[key].ruPreferred; outcome.complete = result.complete;
        outcome.visited = result.visited; outcome.updatedAt = new Date().toISOString();
        await writeGeneration(resultsFile, outcomes);
        if (result.complete && existsSync(checkpointFile)) unlinkSync(checkpointFile);
        await progress(key, result.complete ? 'case-complete' : 'checkpointed-for-next-round');
        console.log(`${key}: ${result.complete ? 'complete' : 'checkpointed'}, ${result.visited} forward nodes visited.`);
      }
    }
  }
  await progress('', entries.every(entry => outcomes[`${entry.category}-${entry.id}`].complete) ? 'complete' : 'paused-after-round-limit');
} finally {
  try { await Promise.all(Object.values(server.environments).map(environment => environment.depsOptimizer?.scanProcessing)); }
  finally { await server.close(); }
}
