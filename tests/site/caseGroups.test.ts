import { algorithms } from '../../src/database/algorithms';
import { caseGroup, caseGroupLabel, caseGroupPath, compareCases } from '../../src/database/caseGroups';
import images from '../../src/database/caseImages.json';
import { locations } from '../../shared/cube/cubeLocations';
import { EDGES, EDGE_MOVES, FACES, MOVES } from '../../scrambler/src/cube/cube';
import { caseKeyLabel, caseLabel, caseNumber } from '../../src/database/caseLabels';

const entry = (category: string, id: string) => algorithms.find(item => item.category === category && item.id === id)!;
test.each([
  ['other', 'Other'], ['oll-3', 'OLL-3'], ['both-slot', 'Both Slot'],
  ['anti-sune', 'Anti Sune'], ['Oriented edge', 'Oriented Edge'], ['f2l-12', 'F2L-12'],
])('subgroup label %s displays as %s', (group, label) => {
  expect(caseGroupLabel(group)).toBe(label);
});
test('OLL groups follow edge orientation rather than case number', () => {
  expect(caseGroup(entry('OLL', '1'))).toBe('Dot');
  expect(caseGroup(entry('OLL', '45'))).toBe('Line');
  expect(caseGroup(entry('OLL', '44'))).toBe('Angle');
  expect(caseGroup(entry('OLL', '27'))).toBe('Cross');
  const sorted = [entry('OLL', '27'), entry('OLL', '44'), entry('OLL', '45'), entry('OLL', '1')].sort(compareCases);
  expect(sorted.map(item => item.id)).toEqual(['1', '45', '44', '27']);
});
test('all OLLCP cases group by the same edge shape as OLL, then by OLL case number', () => {
  const entries = algorithms.filter(item => item.category === 'OLLCP').sort(compareCases);
  expect([...new Set(entries.map(item => caseGroupPath(item)[0]))]).toEqual(['Dot', 'Line', 'Angle', 'Cross']);
  for (const item of entries) {
    const number = item.group?.match(/^oll-(\d+)$/)?.[1];
    expect(caseGroupPath(item)).toEqual([number ? caseGroup(entry('OLL', number)) : 'Cross', item.group]);
  }
  expect([...new Set(entries.filter(item => caseGroupPath(item)[0] === 'Dot').map(item => caseGroupPath(item)[1]))])
    .toEqual(['oll-1', 'oll-2', 'oll-3', 'oll-4', 'oll-17', 'oll-18', 'oll-19', 'oll-20']);
});
test('PLL sorting separates adjacent, diagonal and solved corners, with stable case names within groups', () => {
  const sorted = ['Z', 'Y', 'T', 'H', 'E', 'Aa'].map(id => entry('PLL', id)).sort(compareCases);
  expect(sorted.map(item => item.id)).toEqual(['Aa', 'T', 'E', 'Y', 'H', 'Z']);
});
test.each(['F2L', 'AF2L', 'OF2L'])('%s groups target edge orientation consistently and sorts numeric suffixes naturally', category => {
  const entries = algorithms.filter(entry => entry.category === category).sort(compareCases);
  const groups = entries.map(caseGroup);
  expect(new Set(groups)).toEqual(new Set(['Oriented edge', 'Unoriented edge']));
  expect(groups.lastIndexOf('Oriented edge')).toBeLessThan(groups.indexOf('Unoriented edge'));
  expect(caseGroup(entry('F2L', '1'))).toBe('Oriented edge');
  expect(caseGroup(entry('F2L', '2'))).toBe('Unoriented edge');
  expect(caseGroup(entry('F2L', '3'))).toBe('Unoriented edge');
  expect(caseGroup(entry('F2L', '13'))).toBe('Unoriented edge');
});
test('Other F2L keys match consecutive displayed numbers in database order', () => {
  const entries = algorithms.filter(entry => entry.category === 'OF2L').sort(compareCases);
  const numbers = Array.from({ length: 75 }, (_, i) => String(i + 1));
  expect(entries.map(item => item.id)).toEqual(numbers);
  expect(entries.map(caseNumber)).toEqual(numbers);
  for (const item of entries) {
    expect(caseLabel(item)).toBe(`OF2L ${item.id}`);
    expect(caseKeyLabel(`F2L-4 + OF2L-${item.id}`)).toBe(`F2L 4 + OF2L ${item.id}`);
  }
  expect(caseNumber(entry('F2L', '17'))).toBe('17');
});
test('every standard and advanced F2L category agrees with independent RULD edge reachability', () => {
  const moves = MOVES.flatMap((move, i) => /^[RULD]/.test(move) ? [i] : []);
  for (const item of algorithms.filter(item => item.category.endsWith('F2L'))) {
    const target = locations.EDGES[[8, 9, 11, 10][(item.pair ?? 4) - 4]].map(i => Math.floor(i / 9));
    const home = EDGES.findIndex(edge => edge.every(face => target.includes(face)));
    const reachable = new Set([home * 2]), queue = [home * 2];
    for (const state of queue) for (const move of moves) {
      const next = EDGE_MOVES[state * 18 + move];
      if (!reachable.has(next)) { reachable.add(next); queue.push(next); }
    }
    expect(reachable.size).toBe(12);
    const { facelets } = images[`${item.category}-${item.id}` as keyof typeof images];
    const stickers = locations.EDGES.find(stickers => stickers.every(i => target.map(face => FACES[face]).includes(facelets[i] as typeof FACES[number])))!;
    const faces = stickers.map(i => Math.floor(i / 9));
    const position = EDGES.findIndex(edge => edge.every(face => faces.includes(face)));
    const marker = stickers.find(i => facelets[i] === FACES[EDGES[home][0]])!;
    const state = position * 2 + EDGES[position].indexOf(Math.floor(marker / 9));
    expect({ case: `${item.category} ${item.id}`, group: caseGroup(item) }).toEqual({
      case: `${item.category} ${item.id}`, group: reachable.has(state) ? 'Oriented edge' : 'Unoriented edge',
    });
  }
});
