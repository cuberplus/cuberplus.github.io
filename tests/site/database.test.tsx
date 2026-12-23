import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Database from '../../src/database/Database';
import { loadCube } from '../../timer/src/Core/puzzle';
import { discoverFavorites } from '../../timer/src/Analysis/favoriteAlgorithms';
import { algorithms, categories } from '../../src/database/algorithms';
import { readCustomAlgorithms, saveCustomAlgorithms } from '../../src/database/customAlgorithms';
import AlgorithmActions from '../../src/database/AlgorithmActions';

jest.mock('../../timer/src/Core/puzzle', () => ({ loadCube: jest.fn().mockResolvedValue({}) }));
jest.mock('../../timer/src/Data/storage', () => ({ readSolves: jest.fn().mockResolvedValue([]) }));
jest.mock('../../timer/src/Analysis/favoriteAlgorithms', () => ({
  validateUserAlgorithm: (_entry: object, algorithm: string) => {
    if (algorithm === 'bad') throw new Error('This algorithm does not match the selected case.');
    return algorithm;
  },
  discoverFavorites: jest.fn().mockResolvedValue(new Set(["OLL-1:R U R'"])),
  learnAlgorithms: jest.fn().mockResolvedValue(new Set()),
}));
jest.mock('../../src/database/algorithms', () => ({
  algorithms: ['F2L', 'AF2L', 'OF2L', 'OLL', 'PLL'].map(category => ({
    category, id: '1', algorithm: "R U R'",
    options: category === 'F2L' || category === 'PLL' ? ["R U R'", "R U2 R'", "R U' R'", "R2 U R2", "F U F'"] : ["R U R'", "R U2 R'"],
  })),
  categories: ['F2L', 'AF2L', 'OF2L', 'OLL', 'PLL'],
}));
jest.mock('../../src/database/caseImages.json', () => Object.fromEntries([...['F2L', 'AF2L', 'OF2L', 'OLL', 'PLL'].map(category => [
  `${category}-1`, { facelets: 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB', visibleStickers: [] },
]), ...['1', '2', '3', '4'].map(id => [`OLLCP-${id}`, {
  facelets: `${Number(id) < 3 ? 'RRRRURRRR' : 'UUUUUUUUU'}RRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB`, visibleStickers: [],
}])]));
const scrollIntoView = jest.fn();
beforeAll(() => Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView }));
beforeEach(() => {
  localStorage.clear(); history.replaceState(null, '', '/database/'); scrollIntoView.mockClear();
  jest.mocked(loadCube).mockClear();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); } });
});
afterEach(cleanup);
test('sourced cases keep pending-generation information without an algorithm-source button', () => {
  const original = algorithms[0];
  algorithms[0] = { ...original, source: 'https://example.com/algorithms' };
  try {
    render(<Database caseKey="F2L-1" />);
    expect(screen.queryByRole('link', { name: 'Algorithm source' })).toBeNull();
    expect(screen.getByText('Engine-generated choices pending')).toBeDefined();
  } finally { algorithms[0] = original; }
});
test('clicking notation opens Explore and Train choices for that exact algorithm', async () => {
  render(<Database caseKey="F2L-1" />);
  expect(screen.queryByRole('link', { name: 'Explore' })).toBeNull();
  const notation = await screen.findByRole('button', { name: "R U2 R': F2L 1 algorithm 2 actions" });
  fireEvent.click(notation);
  const dialog = screen.getByRole('dialog', { name: 'F2L 1 algorithm' });
  expect(within(dialog).getAllByRole('link').map(link => link.textContent)).toEqual(['Train', 'Explore']);
  const explore = new URL(within(dialog).getByRole('link', { name: 'Explore' }).getAttribute('href')!, location.origin);
  const train = new URL(within(dialog).getByRole('link', { name: 'Train' }).getAttribute('href')!, location.origin);
  expect(explore.pathname).toBe('/explorer/');
  expect(explore.searchParams.get('alg')).toBe("R U2 R'");
  expect(explore.searchParams.get('setup')).not.toBe('');
  expect(train.pathname).toBe('/trainer/');
  expect(train.searchParams.get('case')).toBe('F2L-1');
  expect(train.searchParams.get('alg')).toBe("R U2 R'");
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close algorithm actions' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
test('exploring a pattern passes its algorithm with an explicitly empty setup', () => {
  render(<AlgorithmActions caseKey="Patterns-1" label="Checkerboard" algorithm="M2 E2 S2" close={() => {}} />);
  const explore = new URL(screen.getByRole('link', { name: 'Explore' }).getAttribute('href')!, location.origin);
  expect(explore.searchParams.get('alg')).toBe('M2 E2 S2');
  expect(explore.searchParams.get('setup')).toBe('');
});
test('database omits generation percentages while preserving searchable generated choices', () => {
  const originalCount = algorithms.length, categoryCount = categories.length;
  algorithms.push(
    { category: 'COLL', id: '1', algorithm: 'R', options: ['R', 'U'], roles: { Recommended: 'R', Alternate: 'U' } },
    { category: 'COLL', id: '2', algorithm: 'R', options: ['R', 'F'], roles: { Recommended: 'R', 'R/U Preferred': 'F' } },
    { category: 'WV', id: '1', algorithm: 'R', options: ['R', '', 'U'], roles: { Recommended: 'R', Alternate: '', 'R/U Preferred': 'U' }, provisional: [''] },
  );
  categories.push('COLL', 'WV');
  localStorage.setItem('cuberplus-custom-algorithms', '{"COLL-1":["F","L","D"]}');
  try {
    render(<Database />);
    expect(screen.queryByRole('heading', { name: 'Generated algorithms' })).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'PLL' } });
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'WV' } });
    expect(Array.from(screen.getByRole('article').querySelectorAll('.badge')).map(badge => badge.textContent))
      .toEqual(['Recommended', 'Alternate', 'R/U Preferred']);
  } finally { algorithms.splice(originalCount); categories.splice(categoryCount); }
});
test('embedded cases do not show global algorithm generation progress', () => {
  render(<Database caseKey="F2L-1" />);
  expect(screen.queryByRole('progressbar')).toBeNull();
});
test('favorite search reveals only saved algorithms and preserves favorite storage', async () => {
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(["PLL-1:R U2 R'"]));
  render(<Database />);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search cases or algorithms' }), { target: { value: 'PLL-1' } });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getByRole('article').getAttribute('id')).toBe('PLL-1');
  expect(screen.queryByRole('checkbox', { name: 'Favorites only' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'favorite PLL-1' } });
  expect(document.querySelectorAll('.database-algorithm')).toHaveLength(1);
  expect(screen.getByText("R U2 R'")).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Unfavorite PLL 1 algorithm 2' }));
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  expect(localStorage.getItem('cuberplus-database-favorites')).toBe('[]');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  fireEvent.click(screen.getByRole('button', { name: 'F2L' }));
  expect(document.querySelectorAll('.database-group')).toHaveLength(3);
  expect(Array.from(document.querySelectorAll('.database-category-title')).map(title => title.textContent)).toEqual([
    expect.stringContaining('F2L (First Two Layers)'), expect.stringContaining('AF2L (First Two Layers - Advanced)'), expect.stringContaining('OF2L (First Two Layers - Other)'),
  ]);
});
test('PLL search accepts spaces, hyphens, and the perm suffix', () => {
  const originalCount = algorithms.length;
  algorithms.push(...['Ja', 'Jb'].map(id => ({ category: 'PLL' as const, id, algorithm: "R U R'", options: ["R U R'"] })));
  localStorage.setItem('cuberplus-custom-algorithms', '{"PLL-Ja":[]}');
  try {
    render(<Database />);
    const search = screen.getByRole('searchbox');
    for (const value of ['J perm', 'PLL J', 'PLL-J']) {
      fireEvent.change(search, { target: { value } });
      expect(screen.getAllByRole('article').map(article => article.id)).toEqual(['PLL-Ja', 'PLL-Jb']);
    }
    expect(screen.getByRole('navigation', { name: 'Algorithm categories' }).querySelectorAll('button')).toHaveLength(3);
  } finally { algorithms.splice(originalCount); }
});
test('a case hash clears finding filters and reveals the linked case', async () => {
  render(<Database />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'no matching case' } });
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  await act(async () => { history.replaceState(null, '', '/database/#OLL-1'); dispatchEvent(new HashChangeEvent('hashchange')); });
  expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('');
  expect(await screen.findByRole('article', { name: 'OLL 1' })).toBeDefined();
});
test('background catalog updates preserve a search made after following a case link', () => {
  history.replaceState(null, '', '/database/#OLL-1');
  render(<Database />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'PLL' } });
  act(() => saveCustomAlgorithms({ 'F2L-1': ['F'] }));
  expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('PLL');
  expect(screen.getAllByRole('article').map(article => article.id)).toEqual(['PLL-1']);
});
test('Un-Favorite All respects cancellation and preserves custom algorithms and Unlearn selections', async () => {
  const custom = { 'F2L-1': ["F R U R' U' F'"] }, unlearn = ["F2L-1:R U2 R'"];
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify(custom));
  localStorage.setItem('cuberplus-unlearn-algorithms', JSON.stringify(unlearn));
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(["F2L-1:R U R'", "PLL-1:R U R'"]));
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    render(<Database />); await openGroup(); openTools();
    fireEvent.click(screen.getByRole('button', { name: 'Un-Favorite All' }));
    expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 1' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Un-Favorite All' }));
    expect(localStorage.getItem('cuberplus-database-favorites')).toBe('[]');
    expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual(custom);
    expect(JSON.parse(localStorage.getItem('cuberplus-unlearn-algorithms')!)).toEqual(unlearn);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Un-Favorite All' }).disabled).toBe(true);
  } finally { confirm.mockRestore(); }
});
test('bulk custom deletion respects cancellation and removes only custom preference references', () => {
  const custom = { 'F2L-1': ['custom', "R U R'"], 'OLL-1': ['another'] };
  const builtIn = "F2L-1:R U R'";
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify(custom));
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify([builtIn, 'F2L-1:custom']));
  localStorage.setItem('cuberplus-unlearn-algorithms', JSON.stringify([builtIn, 'OLL-1:another']));
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    render(<Database />); openTools();
    fireEvent.click(screen.getByRole('button', { name: 'Remove all custom algorithms' }));
    expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual(custom);
    fireEvent.click(screen.getByRole('button', { name: 'Remove all custom algorithms' }));
    expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual({});
    expect(JSON.parse(localStorage.getItem('cuberplus-database-favorites')!)).toEqual([builtIn]);
    expect(JSON.parse(localStorage.getItem('cuberplus-unlearn-algorithms')!)).toEqual([builtIn]);
    expect(screen.getByText('All custom algorithms removed.')).toBeDefined();
  } finally { confirm.mockRestore(); }
});
test.each([['good', 'All 1 custom algorithms validated'], ['bad', 'Failed: F2L-1: bad']])('bulk engine validation reports %s without altering saved algorithms', async (algorithm, message) => {
  const custom = JSON.stringify({ 'F2L-1': [algorithm] });
  localStorage.setItem('cuberplus-custom-algorithms', custom);
  render(<Database />); openTools();
  fireEvent.click(screen.getByRole('button', { name: 'Re-validate all custom algorithms' }));
  expect(await screen.findByText(text => text.includes(message))).toBeDefined();
  expect(loadCube).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('cuberplus-custom-algorithms')).toBe(custom);
});
test('custom algorithms for deduplicated cases survive saves and remain available for validation and removal', async () => {
  const custom = { 'OF2L-36': ['legacy'] };
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify(custom));
  render(<Database />); openTools();
  fireEvent.click(screen.getByRole('button', { name: 'Re-validate all custom algorithms' }));
  expect(await screen.findByText(text => text.includes('Failed: OF2L-36: legacy'))).toBeDefined();
  await act(async () => saveCustomAlgorithms({ ...readCustomAlgorithms(), 'F2L-1': ['new'] }));
  expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual({ ...custom, 'F2L-1': ['new'] });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Remove all custom algorithms' }));
    expect(localStorage.getItem('cuberplus-custom-algorithms')).toBe('{}');
  } finally { confirm.mockRestore(); }
});
test('an embedded case shows only that case and ignores page hashes without scrolling the parent', async () => {
  history.replaceState(null, '', '/timer/#PLL-1');
  render(<Database caseKey="OLL-1" />);
  await screen.findByRole('img', { name: 'OLL 1 case' });
  expect(document.querySelectorAll('.database-case')).toHaveLength(1);
  expect(document.querySelector('header')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Un-Favorite All' })).toBeNull();
  fireEvent(window, new HashChangeEvent('hashchange'));
  expect(scrollIntoView).not.toHaveBeenCalled();
});
async function openGroup(category = 'F2L') {
  const group = Array.from(document.querySelectorAll<HTMLElement>('.database-group')).find(group =>
    group.querySelector('.database-category-title')!.textContent!.startsWith(category))!;
  const toggle = group.querySelector('.database-group-toggle')!;
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
  const subgroup = within(group).queryByText(/Oriented Edge|Unoriented Edge|Dot|Line|Angle|Cross|Corners/)?.closest('details');
  if (subgroup) { subgroup.open = true; fireEvent(subgroup, new Event('toggle')); }
  await screen.findByRole('img', { name: `${category} 1 case` });
  return group;
}

test.each(['F2L', 'AF2L', 'OF2L', 'OLL', 'PLL'])('a direct %s link renders and reveals only its group without loading a cube', async category => {
  history.replaceState(null, '', `/database/#${category}-1`);
  render(<Database />);
  const image = await screen.findByRole('img', { name: `${category} 1 case` });
  const target = image.closest('article')!;
  expect(target.closest('.database-group')!.querySelector('.database-group-toggle')!.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelectorAll('details[open]')).toHaveLength(0);
  expect(document.querySelectorAll('.database-case')).toHaveLength(1);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  expect(target.classList.contains('database-case--linked')).toBe(true);
  expect(loadCube).not.toHaveBeenCalled();
});
test('collapsed groups do not render case rows or run cube algorithms on page load', async () => {
  render(<Database />);
  expect(document.querySelectorAll('.database-group')).toHaveLength(5);
  expect(document.querySelector<HTMLDetailsElement>('.database-tools')!.open).toBe(false);
  expect(document.querySelectorAll('.database-case')).toHaveLength(0);
  const group = await openGroup();
  expect(group.querySelector('.database-property')).toBeNull();
  expect(group.querySelector('.database-group-content > article')).not.toBeNull();
  expect(within(group).getByText("R U R'")).toBeDefined();
  expect(within(group).getByText("R U2 R'")).toBeDefined();
  expect(loadCube).not.toHaveBeenCalled();
});
test('categories with multiple subgroups keep their subgroup headings and disclosure controls', async () => {
  const length = algorithms.length;
  algorithms.push({ ...algorithms[0], id: '2', group: 'other' });
  localStorage.setItem('cuberplus-custom-algorithms', '{}');
  try {
    render(<Database />);
    const group = await openGroup();
    expect(group.querySelectorAll('.database-property')).toHaveLength(2);
    expect(within(group).getByText('Other').closest('details')!.open).toBe(false);
  } finally { algorithms.splice(length); }
});
test('every algset has independent help that works while its cases are collapsed', async () => {
  render(<Database />);
  const groups = Array.from(document.querySelectorAll('.database-group'));
  for (const group of groups) {
    const help = group.querySelector('.info-tip')!;
    expect(help).not.toBeNull();
    expect(help.closest('.database-group-toggle')).toBeNull();
  }
  const toggle = groups[0].querySelector('.database-group-toggle')!;
  fireEvent.click(groups[0].querySelector('.info-tip')!);
  expect((await screen.findByRole('tooltip')).textContent).toBe('Solves a first-two-layer corner/edge pair.');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
});
test('search expands groups but still allows collapsing them and reopens them for a new query', async () => {
  render(<Database />);
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'F2L' } });
  await screen.findByRole('img', { name: 'F2L 1 case' });
  const toggle = document.querySelector('.database-group-toggle')!;
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('img', { name: 'F2L 1 case' })).toBeNull();
  fireEvent.change(search, { target: { value: 'F2L 1' } });
  await screen.findByRole('img', { name: 'F2L 1 case' });
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});
test('OLLCP reveals edge shapes before OLL numbers, and deep links reveal both ancestors', async () => {
  const length = algorithms.length, categoryCount = categories.length;
  categories.push('OLLCP');
  for (const [index, group] of ['oll-1', 'oll-2', 'oll-21', 'oll-27'].entries()) {
    algorithms.push({ category: 'OLLCP', id: String(index + 1), group, algorithm: 'R', options: ['R'] });
  }
  localStorage.setItem('cuberplus-custom-algorithms', '{"OLLCP-1":[]}');
  try {
    render(<Database />);
    const group = Array.from(document.querySelectorAll<HTMLElement>('.database-group'))
      .find(group => group.querySelector('.database-category-title')!.textContent!.startsWith('OLLCP'))!;
    fireEvent.click(group.querySelector('.database-group-toggle')!);
    expect(group.querySelectorAll('.database-property')).toHaveLength(2);
    const dot = within(group).getByText('Dot').closest('details')!;
    dot.open = true; fireEvent(dot, new Event('toggle'));
    expect(within(dot).getByText('OLL-1')).toBeDefined();
    expect(within(dot).getByText('OLL-2')).toBeDefined();
    expect(screen.queryByRole('img', { name: 'OLLCP 1 case' })).toBeNull();
    history.replaceState(null, '', '/database/#OLLCP-3');
    fireEvent(window, new HashChangeEvent('hashchange'));
    const image = await screen.findByRole('img', { name: 'OLLCP 3 case' });
    const subgroup = image.closest('details')!;
    expect(subgroup.querySelector('summary')!.textContent).toContain('OLL-21');
    expect(subgroup.open).toBe(true);
    expect(subgroup.parentElement!.closest('details')!.open).toBe(true);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'OLLCP Dot' } });
    await screen.findByRole('img', { name: 'OLLCP 1 case' });
    expect(document.querySelectorAll('.database-case')).toHaveLength(2);
    expect(screen.queryByRole('img', { name: 'OLLCP 3 case' })).toBeNull();
  } finally { algorithms.splice(length); categories.splice(categoryCount); }
});
test('hash changes reveal the requested case while unknown fragments do nothing', async () => {
  render(<Database />);
  for (const hash of ['#PLL-1', '#unknown']) {
    history.replaceState(null, '', `/database/${hash}`);
    fireEvent(window, new HashChangeEvent('hashchange'));
  }
  await screen.findByRole('img', { name: 'PLL 1 case' });
  expect(document.getElementById('PLL-1')!.closest('.database-group')!.querySelector('.database-group-toggle')!.getAttribute('aria-expanded')).toBe('true');
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});
test('only the first three curated algorithms appear until that case is expanded', async () => {
  render(<Database />);
  const group = await openGroup();
  expect(Array.from(group.querySelectorAll('.database-algorithm p'), node => node.textContent)).toEqual(["R U R'", "R U2 R'", "R U' R'"]);
  const expand = within(group).getByRole('button', { name: 'Show all F2L 1 algorithms' });
  expect(expand.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(expand);
  expect(group.querySelectorAll('.database-algorithm')).toHaveLength(5);
  fireEvent.click(within(group).getByRole('button', { name: 'Favorite F2L 1 algorithm 4' }));
  fireEvent.click(within(group).getByRole('button', { name: 'Unlearn F2L 1 algorithm 5' }));
  const other = await openGroup('PLL');
  expect(other.querySelectorAll('.database-algorithm')).toHaveLength(3);
  fireEvent.click(within(group).getByRole('button', { name: 'Show fewer F2L 1 algorithms' }));
  expect(group.querySelectorAll('.database-algorithm')).toHaveLength(3);
  fireEvent.click(within(group).getByRole('button', { name: 'Show all F2L 1 algorithms' }));
  expect(within(group).getByRole('button', { name: 'Unfavorite F2L 1 algorithm 4' }).getAttribute('aria-pressed')).toBe('true');
  expect(within(group).getByRole('button', { name: 'Keep F2L 1 algorithm 5' }).getAttribute('aria-pressed')).toBe('true');
  expect(loadCube).not.toHaveBeenCalled();
});
test('cases with three or fewer algorithms need no expand control', async () => {
  render(<Database />);
  const group = await openGroup('OLL');
  expect(group.querySelectorAll('.database-algorithm')).toHaveLength(2);
  expect(within(group).queryByRole('button', { name: /Show all/ })).toBeNull();
});
test('starred algorithms move first and remain visible when collapsed and after reloading', async () => {
  const view = render(<Database />);
  const group = await openGroup();
  fireEvent.click(within(group).getByRole('button', { name: 'Show all F2L 1 algorithms' }));
  fireEvent.click(within(group).getByRole('button', { name: 'Favorite F2L 1 algorithm 4' }));
  expect(group.querySelector('.database-algorithm p')!.textContent).toBe('R2 U R2');
  fireEvent.click(within(group).getByRole('button', { name: 'Unlearn F2L 1 algorithm 4' }));
  expect(JSON.parse(localStorage.getItem('cuberplus-unlearn-algorithms')!)).toEqual(['F2L-1:R2 U R2']);
  fireEvent.click(within(group).getByRole('button', { name: 'Show fewer F2L 1 algorithms' }));
  expect(group.querySelectorAll('.database-algorithm')).toHaveLength(3);
  expect(group.querySelector('.database-algorithm p')!.textContent).toBe('R2 U R2');
  view.unmount(); render(<Database />);
  const reloaded = await openGroup();
  expect(reloaded.querySelector('.database-algorithm p')!.textContent).toBe('R2 U R2');
  fireEvent.click(within(reloaded).getByRole('button', { name: 'Unfavorite F2L 1 algorithm 4' }));
  expect(Array.from(reloaded.querySelectorAll('.database-algorithm p'), node => node.textContent)).toEqual(["R U R'", "R U2 R'", "R U' R'"]);
});
test('featured choices stay first and keep their badges when an extra algorithm is favorited', async () => {
  const entry = algorithms.find(entry => entry.category === 'F2L')!;
  entry.featured = entry.options.slice(0, 3);
  localStorage.setItem('cuberplus-custom-algorithms', '{}');
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(['F2L-1:R2 U R2']));
  try {
    render(<Database />);
    const group = await openGroup();
    const badges = () => Array.from(group.querySelectorAll('.database-algorithm .badge'), node => node.textContent);
    expect(badges()).toEqual(['Alternate', 'R/U Preferred', 'Alternative']);
    expect(within(group).queryByText('R2 U R2')).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: 'Show all F2L 1 algorithms' }));
    expect(badges()).toEqual(['Alternate', 'R/U Preferred', 'Alternative']);
    expect(group.querySelectorAll('.database-algorithm')[3].textContent).toBe('R2 U R2');
    expect(within(group).getByRole('button', { name: 'Unfavorite F2L 1 algorithm 4' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'favorite F2L-1' } });
    expect(group.querySelectorAll('.database-algorithm')).toHaveLength(1);
    expect(badges()).toEqual([]);
  } finally { delete entry.featured; }
});
test('favorites and unlearn flags persist and can be toggled independently', async () => {
  const view = render(<Database />); await openGroup();
  fireEvent.click(screen.getByRole('button', { name: 'Favorite F2L 1 algorithm 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Favorite F2L 1 algorithm 2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Unlearn F2L 1 algorithm 2' }));
  view.unmount(); render(<Database />); await openGroup();
  expect(screen.getByRole('button', { name: 'Keep F2L 1 algorithm 2' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 1' }));
  expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 2' }).getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem('cuberplus-database-favorites')!)).toEqual(["F2L-1:R U2 R'"]);
  fireEvent.click(screen.getByRole('button', { name: 'Keep F2L 1 algorithm 2' }));
  expect(JSON.parse(localStorage.getItem('cuberplus-unlearn-algorithms')!)).toEqual([]);
});
test.each(['invalid JSON', '{}', 'null', '42'])('malformed saved favorites are ignored: %s', async saved => {
  localStorage.setItem('cuberplus-database-favorites', saved); render(<Database />); await openGroup();
  expect(screen.getByRole('button', { name: 'Favorite F2L 1 algorithm 1' })).toBeDefined();
});
test('blocked storage keeps stars usable and explains that they are not saved', async () => {
  const read = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Blocked'); });
  const save = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
  try {
    render(<Database />); await openGroup();
    fireEvent.click(screen.getByRole('button', { name: 'Favorite F2L 1 algorithm 1' }));
    expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 1' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('alert').textContent).toContain('could not be saved');
  } finally { read.mockRestore(); save.mockRestore(); }
});
test('legacy favorites and cross-tab preference updates are retained', async () => {
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(['F2L-1']));
  render(<Database />); await openGroup();
  expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 1' })).toBeDefined();
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(["F2L-1:R U2 R'"]));
  fireEvent(window, new StorageEvent('storage', { key: 'cuberplus-database-favorites' }));
  expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 2' })).toBeDefined();
});
test('manual algorithms are validated on submit, saved, and can be favorited after remount', async () => {
  const view = render(<Database />);
  expect(screen.getByRole('button', { name: 'Add your own algorithm' }).closest<HTMLDetailsElement>('details')?.open).toBe(false);
  openTools();
  expect(screen.getByRole('button', { name: 'Add your own algorithm' }).closest('details')?.className).toBe('database-tools');
  fireEvent.click(screen.getByRole('button', { name: 'Add your own algorithm' }));
  fireEvent.change(screen.getByLabelText('Algorithm'), { target: { value: 'bad' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add algorithm' }));
  expect((await screen.findByRole('status')).textContent).toContain('does not match');
  fireEvent.change(screen.getByLabelText('Algorithm'), { target: { value: "F R U R' U' F'" } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add algorithm' })));
  expect(screen.getByText('Algorithm added.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Favorite F2L 1 algorithm 6' }));
  view.unmount(); render(<Database />); await openGroup();
  fireEvent.click(screen.getByRole('button', { name: 'Show all F2L 1 algorithms' }));
  expect(screen.getByText("F (R U R' U') F'")).toBeDefined();
  expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 6' })).toBeDefined();
});
test('the add-algorithm form has an explicit close button that does not save the draft', async () => {
  render(<Database />);
  openTools();
  fireEvent.click(screen.getByRole('button', { name: 'Add your own algorithm' }));
  fireEvent.change(screen.getByLabelText('Algorithm'), { target: { value: "F R U R' U' F'" } });
  fireEvent.click(screen.getByRole('button', { name: 'Close add algorithm' }));
  expect(screen.queryByLabelText('Algorithm')).toBeNull();
  expect(screen.getByRole('button', { name: 'Add your own algorithm' }).getAttribute('aria-expanded')).toBe('false');
  expect(localStorage.getItem('cuberplus-custom-algorithms')).toBeNull();
  expect(loadCube).not.toHaveBeenCalled();
});
test('deleting a custom algorithm persists, cleans up only its preferences and preserves other cases', async () => {
  const algorithm = "F R U R' U' F'", remaining = "B R U R' U' B'";
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify({ 'F2L-1': [algorithm, remaining], 'PLL-1': [algorithm] }));
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify([`F2L-1:${algorithm}`, "F2L-1:R U R'", `PLL-1:${algorithm}`]));
  localStorage.setItem('cuberplus-unlearn-algorithms', JSON.stringify([`F2L-1:${algorithm}`, "F2L-1:R U2 R'", `PLL-1:${algorithm}`]));
  const view = render(<Database />);
  const group = await openGroup();
  const remove = within(group).getByRole('button', { name: 'Delete F2L 1 algorithm 6' });
  expect(remove.nextElementSibling!.getAttribute('aria-label')).toBe('Keep F2L 1 algorithm 6');
  fireEvent.click(remove);
  expect(within(group).queryByText("F (R U R' U') F'")).toBeNull();
  expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual({ 'F2L-1': [remaining], 'PLL-1': [algorithm] });
  expect(JSON.parse(localStorage.getItem('cuberplus-database-favorites')!)).toEqual(["F2L-1:R U R'", `PLL-1:${algorithm}`]);
  expect(JSON.parse(localStorage.getItem('cuberplus-unlearn-algorithms')!)).toEqual(["F2L-1:R U2 R'", `PLL-1:${algorithm}`]);
  view.unmount(); render(<Database />);
  const reloaded = await openGroup();
  fireEvent.click(within(reloaded).getByRole('button', { name: 'Show all F2L 1 algorithms' }));
  expect(reloaded.querySelectorAll('.database-algorithm')).toHaveLength(6);
  expect(within(reloaded).queryByText("F (R U R' U') F'")).toBeNull();
  const other = await openGroup('PLL');
  expect(within(other).getByText("F (R U R' U') F'")).toBeDefined();
  expect(loadCube).not.toHaveBeenCalled();
});
test('built-in algorithms cannot be deleted even if duplicated in custom storage', async () => {
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify({ 'F2L-1': ["R U R'"] }));
  render(<Database />);
  const group = await openGroup();
  expect(within(group).queryByRole('button', { name: /^Delete / })).toBeNull();
  expect(within(group).getByText("R U R'")).toBeDefined();
});
test('a failed delete retains the algorithm and preferences and reports the failure', async () => {
  const algorithm = "F R U R' U' F'";
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify({ 'F2L-1': [algorithm] }));
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify([`F2L-1:${algorithm}`]));
  localStorage.setItem('cuberplus-unlearn-algorithms', JSON.stringify([`F2L-1:${algorithm}`]));
  render(<Database />); await openGroup();
  const save = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Delete F2L 1 algorithm 6' }));
    expect(screen.getByRole('status').textContent).toBe('Algorithm could not be deleted.');
    expect(screen.getByRole('button', { name: 'Unfavorite F2L 1 algorithm 6' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Keep F2L 1 algorithm 6' })).toBeDefined();
    expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual({ 'F2L-1': [algorithm] });
  } finally { save.mockRestore(); }
});
test('deleting the last custom algorithm removes its case entry without changing built-ins', async () => {
  localStorage.setItem('cuberplus-custom-algorithms', JSON.stringify({ 'F2L-1': ["F R U R' U' F'"] }));
  render(<Database />);
  const group = await openGroup();
  fireEvent.click(within(group).getByRole('button', { name: 'Show all F2L 1 algorithms' }));
  fireEvent.click(within(group).getByRole('button', { name: 'Delete F2L 1 algorithm 6' }));
  expect(JSON.parse(localStorage.getItem('cuberplus-custom-algorithms')!)).toEqual({});
  expect(group.querySelectorAll('.database-algorithm')).toHaveLength(5);
  expect(within(group).queryByRole('button', { name: /^Delete / })).toBeNull();
});
test('database exposes the shared favorite discovery and learning actions', async () => {
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  render(<Database />);
  openTools();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Automatically find favorites' })));
  expect(screen.getByText(/Added 1 favorite/)).toBeDefined();
  expect(screen.getByRole('button', { name: 'Learn algorithms from solves' })).toBeDefined();
  jest.restoreAllMocks();
});
test('discovery and learning share one dismissible notification outside the action toolbar', async () => {
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  render(<Database />);
  openTools();
  const button = screen.getByRole('button', { name: 'Automatically find favorites' });
  const toolbar = button.parentElement!.parentElement!;
  await act(async () => fireEvent.click(button));
  const notice = screen.getByRole('complementary', { name: 'Algorithm notification' });
  expect(toolbar.contains(notice)).toBe(false);
  expect(within(notice).getByRole('status').textContent).toContain('Added 1 favorite');
  expect(within(notice).getByRole('alert').textContent).toContain('Missing favorites');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Learn algorithms from solves' })));
  expect(screen.getAllByRole('complementary', { name: 'Algorithm notification' })).toHaveLength(1);
  expect(within(notice).getByRole('status').textContent).toContain('Learned 0 algorithms');
  expect(within(notice).queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss algorithm notification' }));
  expect(screen.queryByRole('complementary', { name: 'Algorithm notification' })).toBeNull();
  jest.restoreAllMocks();
});
test('a failed discovery reports an actionable notification without changing favorites', async () => {
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  jest.mocked(discoverFavorites).mockRejectedValueOnce(new Error('Failed to analyze'));
  localStorage.setItem('cuberplus-database-favorites', JSON.stringify(["F2L-1:R U2 R'"]));
  render(<Database />);
  openTools();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Automatically find favorites' })));
  const notice = screen.getByRole('complementary', { name: 'Algorithm notification' });
  expect(within(notice).getByRole('alert').textContent).toContain('Your existing favorites have not changed');
  expect(JSON.parse(localStorage.getItem('cuberplus-database-favorites')!)).toEqual(["F2L-1:R U2 R'"]);
  jest.restoreAllMocks();
});
function openTools() { fireEvent.click(screen.getByText('Algorithm tools')); }
