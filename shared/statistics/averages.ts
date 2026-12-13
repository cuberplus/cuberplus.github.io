const dnf = Infinity;
function indexedCounts(values: number[], window: number) {
  const ordered = [...new Set(values)].sort((a, b) => a - b), ranks = new Map(ordered.map((value, index) => [value, index]));
  const positions = Uint32Array.from(values, value => ranks.get(value)!);
  const counts = new Int32Array(ordered.length + 1), top = 2 ** Math.floor(Math.log2(ordered.length));
  const change = (row: number, delta: number) => {
    for (let index = positions[row] + 1; index < counts.length; index += index & -index) counts[index] += delta;
  };
  for (let row = 0; row < window; row++) change(row, 1);
  return { change, position(row: number) {
    let count = 0;
    for (let index = positions[row]; index; index -= index & -index) count += counts[index];
    return count;
  }, at(rank: number) {
    let index = 0;
    for (let bit = top; bit; bit >>>= 1) {
      const next = index + bit;
      if (next < counts.length && counts[next] <= rank) { index = next; rank -= counts[next]; }
    }
    return ordered[index];
  } };
}
export function movingAverages(values: number[], window: number, chop = Math.ceil(window / 20)): number[] {
  if (chop < 0 || chop * 2 >= window) throw new Error('Bad chop');
  if (values.length < window) return [];
  const sorted = values.slice(0, window).sort((a, b) => a - b), result: number[] = [];
  const indexed = window > 2048 && values.every(value => Number.isFinite(value) || value === dnf) ? indexedCounts(values, window) : undefined;
  const at = (index: number) => indexed ? indexed.at(index) : sorted[index];
  let sum = 0, correction = 0, dnfs = 0;
  const adjust = (value: number, direction: number) => {
    if (value === dnf) dnfs += direction;
    else {
      // Compensate rolling additions/removals so seconds and milliseconds round consistently.
      const delta = direction * value - correction, next = sum + delta;
      correction = (next - sum) - delta;
      sum = next;
    }
  };
  const position = (value: number) => {
    let low = 0, high = sorted.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sorted[mid] < value) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  sorted.slice(chop, window - chop).forEach(value => adjust(value, 1));
  const average = () => dnfs ? dnf : sum / (window - chop * 2);
  result.push(average());
  for (let i = window; i < values.length; i++) {
    // Account for values crossing the chopped boundaries without summing DNFs.
    const outgoing = indexed ? indexed.position(i - window) : position(values[i - window]);
    adjust(at(outgoing < chop ? chop : outgoing >= window - chop ? window - chop - 1 : outgoing), -1);
    if (indexed) indexed.change(i - window, -1); else sorted.splice(outgoing, 1);
    const incoming = indexed ? indexed.position(i) : position(values[i]);
    adjust(incoming < chop ? at(chop - 1) : incoming >= window - chop ? at(window - chop - 1) : values[i], 1);
    if (indexed) indexed.change(i, 1); else sorted.splice(incoming, 0, values[i]);
    result.push(average());
  }
  return result;
}
