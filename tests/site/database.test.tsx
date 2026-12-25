import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Database from '../../src/database/Database';
import { loadCube } from '../../timer/src/Core/puzzle';
import { algorithms } from '../../src/database/algorithms';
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

function openTools() { fireEvent.click(screen.getByText('Algorithm tools')); }
