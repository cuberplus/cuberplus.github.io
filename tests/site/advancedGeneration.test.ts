import { advancedCatalog, advancedSolutions } from '../../src/database/advanced';
import { CATALOG_CHANGED, getAlgorithms, readCustomAlgorithms, saveCustomAlgorithms, updateGeneratedAlgorithms } from '../../src/database/customAlgorithms';
import { readFavorites } from '../../src/database/favorites';

test('legacy custom wide-move aliases are deduplicated without losing favorites or unlearn selections', () => {
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify({ 'F2L-1': ["Rw U Rw'", "r U r'"] }));
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(["F2L-1:Rw U Rw'"]));
  localStorage.setItem('cuberplus-unlearn-algorithms', JSON.stringify(["F2L-1:Rw U Rw'"]));
  expect(readCustomAlgorithms()['F2L-1']).toEqual(["r U r'"]);
  expect(readFavorites()).toEqual(new Set(["F2L-1:r U r'"]));
  expect(readFavorites('cuberplus-unlearn-algorithms')).toEqual(new Set(["F2L-1:r U r'"]));
  saveCustomAlgorithms({ 'F2L-1': ['Uw2', 'u2'] });
  expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual({ 'F2L-1': ['u2'] });
  localStorage.clear();
});

test('live generated updates refresh cached roles without dropping custom algorithms', () => {
  const original = { ...advancedSolutions }, entry = advancedCatalog[0], key = `${entry.category}-${entry.id}`;
  const custom = localStorage.getItem('cuberplus-custom-algorithms');
  const changed = jest.fn();
  try {
    saveCustomAlgorithms({ [key]: ['R U'] });
    const before = getAlgorithms();
    window.addEventListener(CATALOG_CHANGED, changed);
    updateGeneratedAlgorithms({ ...original, [key]: { shortest: 'R', ruPreferred: 'U', additional: ['F', 'U'], provisional: { shortest: true } } });
    const after = getAlgorithms(), updated = after.find(value => `${value.category}-${value.id}` === key)!;
    expect(after).not.toBe(before);
    expect(updated.options).toEqual(expect.arrayContaining([entry.algorithm, 'R', 'U', 'F', 'R U']));
    expect(updated.roles).toEqual({ Recommended: entry.algorithm, Alternate: 'R', 'R/U Preferred': 'U' });
    expect(Object.values(updated.roles!)).not.toContain('F');
    expect(updated.options.filter(algorithm => algorithm === 'U')).toHaveLength(1);
    expect(updated.provisional).toEqual(['R']);
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener(CATALOG_CHANGED, changed);
    if (custom === null) localStorage.removeItem('cuberplus-custom-algorithms');
    else localStorage.setItem('cuberplus-custom-algorithms', custom);
    updateGeneratedAlgorithms(original);
  }
});
