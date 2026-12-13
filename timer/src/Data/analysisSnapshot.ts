import type { Solve, Step } from '../../../smartcubeanalyzer/src/Models/Types';
import { Const } from '../../../smartcubeanalyzer/src/Models/Constants';
import { projectStepTotals } from '../../../smartcubeanalyzer/src/Helpers/CubeHelpers';

const numbers = ['time', 'tps', 'turns', 'recognitionTime', 'executionTime', 'preAufTime', 'postAufTime'] as const;
type Base = Omit<Solve, typeof numbers[number] | 'steps' | 'date' | 'endDate'>;
type Descriptor = [number, number, number, number | null, number, number];
type Header = { bases: Base[]; strings: string[]; steps: Descriptor[][]; references: number[]; ready: boolean[] };
const baseWidth = numbers.length + 3, width = baseWidth + 4 * numbers.length;
const phases = new Map(Object.entries(Const.MethodSteps).map(([method, steps]) => [method,
  [steps, steps.filter(step => step.startsWith('F2L')), steps.filter(step => step === 'OLL'), steps.filter(step => step === 'PLL')]]));
const phaseKeys = new Map([...phases].map(([method, phases]) => [method, phases.map(steps => steps.join(','))]));
type Cached = { base: Base; values: Float64Array; offset: number; ready: boolean; cases: { oll?: string; pll?: string }; read: (steps?: Step['name'][]) => Step[];
  descriptors: Descriptor[]; strings: string[]; references: Float64Array[]; corrections: Int8Array; correctionOffset: number; projection?: { key: string; solve: Solve } };
const snapshots = new WeakMap<Pick<Solve, 'steps'>, Cached>();
const projectedSteps = new WeakMap<Pick<Solve, 'steps'>, { cached: Cached; names: Step['name'][]; count: number }>();
const timings = new WeakMap<Solve, boolean>();
const lazySteps = new WeakMap<Solve, { read: () => Step[]; value?: Step[] }>();
const lazyGaps = new WeakMap<Step, { read: () => number[]; value?: number[]; loaded: boolean }>();
// Fresh shared accessors preserve fast object shapes without eagerly rebuilding steps or gaps.
const stepsAccessor = { enumerable: true, configurable: true,
  get(this: Solve) { const state = lazySteps.get(this)!; return state.value ??= state.read(); },
  set(this: Solve, value: Step[]) { lazySteps.get(this)!.value = value; } };
const gapsAccessor = { enumerable: true, configurable: true,
  get(this: Step) { const state = lazyGaps.get(this)!; if (!state.loaded) { state.value = state.read(); state.loaded = true; } return state.value; },
  set(this: Step, value: Step['turnGaps']) { const state = lazyGaps.get(this)!; state.value = value; state.loaded = true; } };
export const cachedTimings = (solve: Solve) => timings.get(solve);
export const cachedCases = (solve: Solve) => {
  const cached = snapshots.get(solve); if (cached) return cached.cases;
  const projected = projectedSteps.get(solve);
  return projected && { oll: projected.names.includes('OLL' as Step['name']) ? projected.cached.cases.oll : undefined,
    pll: projected.names.includes('PLL' as Step['name']) ? projected.cached.cases.pll : undefined };
};
export const cachedLuckiness = (solve: Solve) => snapshots.get(solve)?.ready;
export const cachedStepCount = (solve: Solve) => {
  const cached = snapshots.get(solve); if (cached) return cached.descriptors.length;
  const projected = projectedSteps.get(solve);
  return projected?.count;
};
export function cachedStepTime(solve: Solve, name: Step['name']): number | undefined {
  const projected = projectedSteps.get(solve), cached = snapshots.get(solve) ?? projected?.cached;
  if (!cached || projected && !projected.names.includes(name)) return undefined;
  let offset = cached.correctionOffset;
  for (const [stepName, , , , reference, scale] of cached.descriptors) {
    const vector = cached.references[reference];
    if (cached.strings[stepName] === name) return correct(predict(vector, scale, 0), cached.corrections[offset]);
    offset += vector.length;
  }
  return undefined;
}
export function visitExportSteps(solve: Pick<Solve, 'steps'>,
  visit: (name: Step['name'], moves: string, caseName: string, time: number, turns: number, tps: number, recognition: number, execution: number, index: number) => void): void {
  const projected = projectedSteps.get(solve), cached = snapshots.get(solve) ?? projected?.cached;
  if (!cached) { solve.steps.forEach((step, index) => visit(step.name, step.moves, step.case, step.time, step.turns, step.tps, step.recognitionTime, step.executionTime, index)); return; }
  let offset = cached.correctionOffset, index = 0;
  for (const [name, moves, caseName, , reference, scale] of cached.descriptors) {
    const vector = cached.references[reference];
    if (!projected || projected.names.includes(cached.strings[name] as Step['name']))
      visit(cached.strings[name] as Step['name'], cached.strings[moves], cached.strings[caseName],
        correct(predict(vector, scale, 0), cached.corrections[offset]), correct(predict(vector, scale, 2), cached.corrections[offset + 2]),
        correct(predict(vector, scale, 1), cached.corrections[offset + 1]), correct(predict(vector, scale, 3), cached.corrections[offset + 3]),
        correct(predict(vector, scale, 4), cached.corrections[offset + 4]), index++);
    offset += vector.length;
  }
}
type StepVisitor = (name: Step['name'], caseName: string, moves: string, time: number, index: number, recognition: number, gap: number, auf: number) => void;
const eligible = (value: number, maximum: number) => Number.isFinite(value) && value >= 0 && value <= maximum;
function pauseSamples(step: Step): number[] {
  if (!(step.time > 0) || !(step.turns > 0)) return [NaN, NaN, NaN];
  return [step.case !== 'Solved' && eligible(step.recognitionTime, step.time) ? step.recognitionTime : NaN,
    step.turnGaps?.reduce((maximum, gap) => eligible(gap, step.executionTime) ? Math.max(maximum, gap) : maximum, -Infinity) ?? NaN,
    step.postAufTime > 0 && eligible(step.postAufTime, step.executionTime) ? step.postAufTime : NaN];
}
export function visitAnalysisSteps(solve: Solve, visit: StepVisitor, prepared = false) {
  const cached = prepared ? snapshots.get(solve) : undefined;
  if (!cached) { solve.steps.forEach((step, index) => visit(step.name, step.case, step.moves, step.time, index, ...pauseSamples(step) as [number, number, number])); return; }
  let offset = cached.correctionOffset;
  cached.descriptors.forEach(([name, moves, caseName, , reference, scale], index) => {
    const vector = cached.references[reference], end = vector.length - 3;
    visit(cached.strings[name] as Step['name'], cached.strings[caseName], cached.strings[moves], correct(predict(vector, scale, 0), cached.corrections[offset]), index,
      correct(predict(vector, scale, end), cached.corrections[offset + end]), correct(predict(vector, scale, end + 1), cached.corrections[offset + end + 1]),
      correct(predict(vector, scale, end + 2), cached.corrections[offset + end + 2]));
    offset += vector.length;
  });
}
export function cachedProjection(solve: Solve, steps: Step['name'][], key = steps.join(',')): Solve | undefined {
  const cached = snapshots.get(solve), phase = phaseKeys.get(solve.method)?.indexOf(key);
  if (!cached || phase === undefined) return undefined;
  if (cached.projection?.key === key) {
    const result = cached.projection.solve;
    result.date = solve.date; result.endDate = solve.endDate; result.inspectionTime = solve.inspectionTime;
    result.isFullStep = solve.isFullStep; result.isMistake = solve.isMistake; result.mistakes = solve.mistakes; result.mistakeContext = solve.mistakeContext;
    return result;
  }
  const start = cached.offset + baseWidth + phase * numbers.length, selected = phase < 0 ? cached.read(steps) : undefined;
  const result = { ...cached.base, date: solve.date, endDate: solve.endDate,
    ...(selected ? projectStepTotals(solve, selected, Const.MethodSteps[solve.method].every(step => steps.includes(step)), positiveSteps(cached)) : numeric(cached.values, start)),
    inspectionTime: solve.inspectionTime, isFullStep: solve.isFullStep, isMistake: solve.isMistake, mistakes: solve.mistakes, mistakeContext: solve.mistakeContext } as Solve;
  lazySteps.set(result, { read: () => cached.read(steps) }); Object.defineProperty(result, 'steps', stepsAccessor);
  projectedSteps.set(result, { cached, names: steps, count: cached.descriptors.reduce((count, [name]) => count + Number(steps.includes(cached.strings[name] as Step['name'])), 0) });
  timings.set(result, selected ? selected.some(step => step.time > 0) : positiveSteps(cached, steps));
  cached.projection = { key, solve: result }; return result;
}
function positiveSteps(cached: Cached, names?: Step['name'][]) {
  let offset = cached.correctionOffset;
  return cached.descriptors.some(([name, , , , reference, scale]) => {
    const vector = cached.references[reference], start = offset; offset += vector.length;
    return (!names || names.includes(cached.strings[name] as Step['name'])) && correct(predict(vector, scale, 0), cached.corrections[start]) > 0;
  });
}
const numeric = (values: ArrayLike<number>, start = 0) => ({ time: values[start], tps: values[start + 1], turns: values[start + 2], recognitionTime: values[start + 3],
  executionTime: values[start + 4], preAufTime: values[start + 5], postAufTime: values[start + 6] });
function restoreSolve(base: Base, values: Float64Array, offset: number, descriptors: Descriptor[], strings: string[], references: Float64Array[], corrections: Int8Array, correctionOffset: number, ready: boolean) {
  const end = values[offset + baseWidth - 1], solve = { ...base, ...numeric(values, offset), inspectionTime: base.inspectionTime === null ? null : values[offset + numbers.length],
    date: new Date(values[offset + baseWidth - 2]), endDate: Number.isNaN(end) ? undefined : new Date(end) } as Solve;
  const read = (selected?: Step['name'][]) => {
    let offset = correctionOffset; const steps: Step[] = [];
    for (const [name, moves, caseName, gaps, reference, scale] of descriptors) {
      const vector = references[reference];
      if (!selected || selected.includes(strings[name] as Step['name'])) steps.push(restoreStep(vector, scale, corrections, offset, gaps, strings[name] as Step['name'], strings[moves], strings[caseName]));
      offset += vector.length;
    }
    return steps;
  };
  lazySteps.set(solve, { read }); Object.defineProperty(solve, 'steps', stepsAccessor);
  const cases = { oll: strings[descriptors.find(([name]) => strings[name] === 'OLL')?.[2] ?? -1], pll: strings[descriptors.find(([name]) => strings[name] === 'PLL')?.[2] ?? -1] };
  snapshots.set(solve, { base, values, offset, ready, cases, read, descriptors, strings, references, corrections, correctionOffset }); return solve;
}
const word = new Float64Array(1), bits = new Uint32Array(word.buffer), carry = 4294967296;
const basis = (values: number[]) => values[0] > 0 ? values[0] : values.slice(7).find(value => value > 0) ?? 1;
const predict = (reference: ArrayLike<number>, scale: number, index: number) => scale === 1 || index === 2 ? reference[index]
  : index === 1 ? reference[index] / scale : reference[index] * scale;
function difference(value: number, prediction: number): number {
  if (!Number.isNaN(value) && Object.is(value, prediction)) return 0;
  word[0] = prediction; const low = bits[0], high = bits[1];
  word[0] = value; return bits[0] - low + (bits[1] - high) * carry;
}
function correct(prediction: number, delta: number): number {
  if (!delta) return prediction;
  word[0] = prediction; const low = bits[0] + delta;
  bits[0] = low; if (low < 0) bits[1]--; else if (low >= carry) bits[1]++;
  return word[0];
}
function shape(values: number[]): string {
  const unit = basis(values); let first = 2166136261, second = 3335557771;
  values.forEach((value, index) => {
    word[0] = Math.round((index === 1 ? value * unit : index === 2 ? value : value / unit) * 10000000);
    first = Math.imul(Math.imul(first ^ bits[0], 16777619) ^ bits[1], 16777619);
    second = Math.imul(Math.imul(second ^ bits[0], 2246822519) ^ bits[1], 2246822519);
  });
  return `${first}:${second}`;
}

function restoreStep(vector: Float64Array, scale: number, corrections: Int8Array, offset: number, gaps: number | null,
  name: Step['name'], moves: string, caseName: string): Step {
  const read = (index: number) => correct(predict(vector, scale, index), corrections[offset + index]);
  const step: Step = { name, moves, case: caseName, time: read(0), tps: read(1), turns: read(2), recognitionTime: read(3),
    executionTime: read(4), preAufTime: read(5), postAufTime: read(6) };
  if (gaps === null) return step;
  lazyGaps.set(step, { read: () => Array.from({ length: gaps }, (_, index) => read(index + numbers.length)), loaded: false });
  Object.defineProperty(step, 'turnGaps', gapsAccessor); return step;
}

export async function encodeAnalysis(solves: Solve[]): Promise<Blob[]> {
  const chunks: Blob[] = [], references: number[][] = [], shapes = new Map<string, number>();
  for (let offset = 0; offset < solves.length; offset += 1024) {
    const batch = solves.slice(offset, offset + 1024), header: Header = { bases: [], strings: [], steps: [], references: [], ready: [] }, dictionary = new Map<string, number>();
    const added: number[][] = [], residuals: Int8Array[] = [];
    const index = (text: string) => {
      let id = dictionary.get(text);
      if (id === undefined) { id = header.strings.length; dictionary.set(text, id); header.strings.push(text); }
      return id;
    };
    const values = new Float64Array(batch.length * width);
    batch.forEach((solve, row) => {
      const { date, endDate, steps, ...base } = solve;
      for (const key of numbers) Reflect.deleteProperty(base, key);
      if (solve.inspectionTime !== null) Reflect.deleteProperty(base, 'inspectionTime');
      header.bases.push(base); header.steps.push(steps.map(step => {
        const vector = [...numbers.map(key => step[key]), ...step.turnGaps ?? [], ...pauseSamples(step)], key = `${step.name}:${step.case}:${step.moves}:${shape(vector)}`;
        let reference = shapes.get(key), scale = reference === undefined ? 1 : basis(vector) / basis(references[reference]);
        const delta = new Int8Array(vector.length); let exact = reference !== undefined && references[reference].length === vector.length && Number.isFinite(scale);
        if (exact) for (let i = 0; i < vector.length; i++) {
          const value = difference(vector[i], predict(references[reference!], scale, i));
          if (value < -128 || value > 127) { exact = false; break; } delta[i] = value;
        }
        // Nonmatching vectors remain exact; shared vectors retain every original floating-point bit.
        if (!exact) { reference = references.length; references.push(vector); added.push(vector); header.references.push(vector.length); shapes.set(key, reference); scale = 1; delta.fill(0); }
        residuals.push(delta);
        return [index(step.name), index(step.moves), index(step.case), step.turnGaps?.length ?? null, reference!, scale];
      }));
      values.set([...numbers.map(key => solve[key]), solve.inspectionTime ?? NaN, date.getTime(), endDate?.getTime() ?? NaN], row * width);
      phases.get(solve.method)!.forEach((names, phase) => {
        const totals = projectStepTotals(solve, steps.filter(step => names.includes(step.name)), Const.MethodSteps[solve.method].every(step => names.includes(step)));
        values.set(numbers.map(key => totals[key]), row * width + baseWidth + phase * numbers.length);
      });
      header.ready.push(!solve.isFullStep || !steps.some((step, i) => i < Const.MethodSteps[solve.method].length && step.executionTime === 0));
    });
    const referenceValues = new Float64Array(added.reduce((size, vector) => size + vector.length, 0)), corrections = new Int8Array(residuals.reduce((size, vector) => size + vector.length, 0));
    let start = 0; for (const vector of added) { referenceValues.set(vector, start); start += vector.length; }
    start = 0; for (const vector of residuals) { corrections.set(vector, start); start += vector.length; }
    const text = new TextEncoder().encode(JSON.stringify(header)), length = new Uint32Array([text.byteLength]);
    chunks.push(await new Response(new Blob([length, text, values, referenceValues, corrections]).stream().pipeThrough(new CompressionStream('gzip'))).blob());
  }
  return chunks;
}

export async function decodeAnalysis(chunks: Blob[]): Promise<Solve[]> {
  const solves: Solve[] = [], references: Float64Array[] = [];
  for (let offset = 0; offset < chunks.length; offset += 4) {
    const buffers = await Promise.all(chunks.slice(offset, offset + 4).map(chunk => new Response(chunk.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()));
    for (const buffer of buffers) {
    const length = new DataView(buffer).getUint32(0, true), header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Header;
    const baseSize = header.bases.length * width, referenceSize = header.references.reduce((total, size) => total + size, 0);
    const values = new Float64Array(buffer.slice(4 + length, 4 + length + (baseSize + referenceSize) * 8)), corrections = new Int8Array(buffer.slice(4 + length + values.byteLength));
    let start = baseSize; for (const size of header.references) { references.push(values.subarray(start, start + size)); start += size; }
    let correctionOffset = 0;
    header.bases.forEach((base, row) => {
      solves.push(restoreSolve(base, values, row * width, header.steps[row], header.strings, references, corrections, correctionOffset, header.ready[row]));
      for (const descriptor of header.steps[row]) correctionOffset += references[descriptor[4]].length;
    });
    }
  }
  return solves;
}
