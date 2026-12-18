import type { Solve } from '../Core/engine';

const fields = ['version', 'appVersion', 'session', 'device', 'scramble', 'startFacelets', 'penaltyReason', 'dnfReason', 'status', 'reason', 'timingBasis', 'crossOverride', 'fluency', 'fluencyVersion'] as const;
const dataFields = ['source', 'rawSource', 'method', 'crossColor', 'isFullStep', 'isCorrupt', 'firstF2LPair'] as const;
type Data = NonNullable<NonNullable<Solve['summary']>['data']>;
type Description = { base: Pick<Solve, typeof fields[number]>; data?: Pick<Data, typeof dataFields[number]>;
  inspection: boolean; penalty: boolean; dataInspection: 'number' | 'null'; imported?: boolean; recorded?: boolean; csvCompatible?: boolean; csvCross?: number | null };
type Header = { ids: string[]; dates: string[]; revisions: (string | null)[]; sources: (string | null)[]; exports?: (string | null)[]; descriptions: Description[] };
const width = 6;
function pick<T, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) result[key] = source[key];
  return result;
}

export async function encodeSummaries(solves: Solve[]): Promise<Blob> {
  const header: Header = { ids: [], dates: [], revisions: [], sources: [], exports: [], descriptions: [] }, dictionary = new Map<string, number>();
  const indices = new Uint32Array(solves.length), values = new Float64Array(solves.length * width);
  solves.forEach((solve, row) => {
    if (!solve.summary) throw new Error('Only compact history can be cached.');
    const { summary } = solve, data = summary.data;
    const description: Description = { base: pick(solve, fields),
      data: data && pick(data, dataFields),
      inspection: solve.inspection !== undefined, penalty: solve.penalty !== undefined,
      dataInspection: data?.inspectionTime === null ? 'null' : 'number',
      imported: summary.imported, recorded: summary.recorded, csvCompatible: summary.csvCompatible, csvCross: summary.csvCross };
    const key = JSON.stringify(description);
    let index = dictionary.get(key);
    if (index === undefined) { index = header.descriptions.length; dictionary.set(key, index); header.descriptions.push(description); }
    indices[row] = index;
    header.ids.push(solve.id); header.dates.push(solve.createdAt); header.revisions.push(solve.revision ?? null); header.sources.push(data?.rawSourceId ?? null);
    header.exports!.push(summary.exportId ?? null);
    const offset = row * width;
    values[offset] = solve.duration; values[offset + 1] = solve.inspection ?? NaN; values[offset + 2] = solve.penalty ?? NaN;
    values[offset + 3] = summary.turns; values[offset + 4] = summary.end; values[offset + 5] = data?.inspectionTime ?? NaN;
  });
  const text = new TextEncoder().encode(JSON.stringify(header));
  return new Response(new Blob([new Uint32Array([text.byteLength]), text, indices, values]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}

export async function decodeSummaries(blob: Blob): Promise<Solve[]> {
  const buffer = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const length = new DataView(buffer).getUint32(0, true), header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Header;
  const start = 4 + length, count = header.ids.length;
  const indices = new Uint32Array(buffer.slice(start, start + count * 4)), values = new Float64Array(buffer.slice(start + count * 4));
  return header.ids.map((id, row) => {
    const description = header.descriptions[indices[row]], offset = row * width;
    const data = description.data && { ...description.data, rawSourceId: header.sources[row] ?? undefined,
      inspectionTime: description.dataInspection === 'null' ? null : values[offset + 5] };
    return { ...description.base, id, createdAt: header.dates[row], revision: header.revisions[row] ?? undefined,
      duration: values[offset], inspection: description.inspection ? values[offset + 1] : undefined,
      penalty: description.penalty ? values[offset + 2] : undefined, moves: [],
      summary: { turns: values[offset + 3], end: values[offset + 4], data, imported: description.imported, recorded: description.recorded,
        csvCompatible: description.csvCompatible, exportId: header.exports?.[row] ?? undefined, csvCross: description.csvCross } };
  });
}
