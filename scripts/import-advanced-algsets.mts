import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { EOL } from 'node:os';
import { createServer } from 'vite';
import type { AdvancedCase, AdvancedCategory } from '../src/database/advanced';
import { lowercaseWideMoves } from '../shared/cube/notation.ts';

interface SourceCase {
  i: number; t: string; g?: string;
  x: [string, string, number, number, number, string, string, string][];
}
interface SourceChunk { cases: SourceCase[] }
const sets: AdvancedCategory[] = ['COLL', 'WV', 'VLS', 'ZBLL', 'ZBLS', 'OLLCP', 'SV'];
const destination = new URL('../src/database/advancedCatalog.json', import.meta.url);
const server = await createServer({ server: { middlewareMode: true } });
try {
  const [{ loadCube }, { algorithmMatcher }, { Alg }] = await Promise.all([
    server.ssrLoadModule('/timer/src/Core/puzzle.ts'),
    server.ssrLoadModule('/timer/src/Analysis/algorithmMatching.ts'),
    import('cubing/alg'),
  ]) as [typeof import('../timer/src/Core/puzzle'), typeof import('../timer/src/Analysis/algorithmMatching'), typeof import('cubing/alg')];
  const cube = await loadCube(), matcher = algorithmMatcher(cube), entries: AdvancedCase[] = [];
  for (const category of sets) {
    const root = `https://cubemuch.com/en/algs/3x3/${category.toLowerCase()}/`;
    const response = await fetch(root);
    if (!response.ok) throw new Error(`${root}: ${response.status}`);
    const html = await response.text();
    const chunks = [...new Set([...html.matchAll(/data-load-group="([^"]+)"/g)].map(match => match[1]))];
    if (!chunks.length) chunks.push('all');
    let count = 0;
    for (const chunk of chunks) {
      const url = `https://cubemuch.com/algs/data/3x3/${category.toLowerCase()}/${chunk}.json`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      const source = await response.json() as SourceChunk;
      if (!Array.isArray(source.cases) || !source.cases.length) throw new Error(`Empty source: ${url}`);
      for (const entry of source.cases) {
        const first = entry.x[0];
        if (!first || typeof first[0] !== 'string' || !Number.isSafeInteger(entry.i)) throw new Error(`Invalid case in ${url}`);
        const algorithm = lowercaseWideMoves([first[1], first[0], first[6]].filter(Boolean).join(' ').replace(/2'/g, '2').replace(/\s+/g, ' ').trim());
        const outer = matcher.outerMoves(algorithm).moves.join(' ');
        const setup = new Alg(outer).invert().toString();
        if (!cube.isSolved(cube.solved().applyAlg(setup).applyAlg(outer))) throw new Error(`Invalid algorithm: ${category} ${entry.t}`);
        const id = String(entry.i);
        if (entries.some(previous => previous.category === category && previous.id === id)) throw new Error(`Duplicate case: ${category}-${id}`);
        entries.push({ category, id, name: entry.t, algorithm, setup, source: `${root}#cas-${entry.i}`, group: entry.g ?? '' });
        count++;
      }
    }
    console.log(`${category}: ${count} online recommended algorithms imported and replay-verified.`);
  }
  mkdirSync(new URL('../test-results/algorithm-generation/', import.meta.url), { recursive: true });
  const temporary = new URL('./advancedCatalog.json.tmp', destination);
  writeFileSync(temporary, JSON.stringify(entries, null, 2).replaceAll('\n', EOL) + EOL);
  renameSync(temporary, destination);
  console.log(`Saved ${entries.length} cases. Generated choices remain pending until engine verification completes.`);
} finally { await server.close(); }
