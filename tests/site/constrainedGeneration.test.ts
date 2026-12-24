import { promoteConstrainedAlgorithm } from '../../src/database/constrainedAlgorithms';
import { constrainedSearchProfile } from '../../scrambler/src/cube/constrainedSearch';

test('strictly shorter replacements retain every previous choice without another role label', () => {
  const previous = { shortest: 'L', ruPreferred: 'R U R', additional: ['D'], provisional: { shortest: true } };
  const result = promoteConstrainedAlgorithm(previous, 'R U', false)!;
  expect(result).toEqual({ shortest: 'L', ruPreferred: 'R U', additional: ['D', 'R U R'],
    provisional: { shortest: true, ruPreferred: true }, ruPreferredProfile: constrainedSearchProfile });
  expect(previous.ruPreferred).toBe('R U R');
  const proven = promoteConstrainedAlgorithm(result, 'R U', true)!;
  expect(proven.additional).toEqual(['D', 'R U R']);
  expect(proven.provisional).toEqual({ shortest: true });
  expect(promoteConstrainedAlgorithm(proven, 'R U', true)).toBeUndefined();
});

test('HTM improvements and equal-HTM QTM improvements are accepted, but preference-only ties are not', () => {
  expect(promoteConstrainedAlgorithm({ ruPreferred: 'R2 U R' }, 'R U R', false)?.additional).toEqual(['R2 U R']);
  expect(promoteConstrainedAlgorithm({ ruPreferred: 'R U' }, 'R U R', false)).toBeUndefined();
  expect(promoteConstrainedAlgorithm({ ruPreferred: 'D U' }, 'R U', false)).toBeUndefined();
});

test('publication refuses B turns and more than two F turns', () => {
  for (const algorithm of ['B U', "F R F' U F"]) {
    expect(() => promoteConstrainedAlgorithm({ ruPreferred: 'R U R U R U' }, algorithm, false)).toThrow('no B turns');
  }
});
