/** @jest-environment jsdom */
import { jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AverageDetails, type AverageRow } from '../../timer/src/Components/AverageDialog';
import { formatSeconds } from '../../shared/display';

let root: Root, container: HTMLDivElement, scrollTop: number;
const rect = (top: number, height: number) => ({ top, bottom: top + height, height, width: 800, left: 0, right: 800, x: 0, y: top, toJSON() {} });
const rowsOf = (count: number): AverageRow<{ id: string }>[] => Array.from({ length: count }, (_, index) => ({
  solve: { id: `solve-${index + 1}` }, number: index + 1, time: count - index, turns: index,
  tps: index === 0 ? null : index / 10, trimmed: index === 0 ? 'worst' : index === count - 1 ? 'best' : null,
  date: Date.UTC(2026, 0, 1) + index * 1000, penalty: index === 0 ? 2 : 0,
}));
const rendered = () => Array.from(container.querySelectorAll<HTMLTableRowElement>('tbody tr[data-average-index]'));
const render = async (rows: AverageRow<{ id: string }>[], view = jest.fn(), showDate = false) => {
  await act(async () => root.render(createElement('dialog', { open: true, className: 'average-dialog' },
    createElement(AverageDetails, { rows, time: 12, precision: 2, view, showDate, heading: 'average-title',
      share: createElement('button', { onClick: () => view(rows[rows.length - 1].solve) }, `Share ${rows.length} solves`) }))));
  return view;
};
const scroll = async (position: number) => {
  scrollTop = position;
  await act(async () => {
    container.querySelector('dialog')!.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => setTimeout(resolve, 25));
  });
};
const key = async (button: HTMLButtonElement, shiftKey = false) => {
  await act(async () => {
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
  });
};

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  scrollTop = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'DIALOG') return rect(0, 460);
    if (this.tagName === 'TBODY') return rect(100 - scrollTop, 0);
    if (this.matches('tr[data-average-index]')) return rect(100 - scrollTop + Number(this.dataset["averageIndex"]) * 46, 46);
    return rect(0, 0);
  });
  globalThis.requestAnimationFrame = callback => window.setTimeout(() => callback(performance.now()), 0);
  globalThis.cancelAnimationFrame = id => window.clearTimeout(id);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

test.each([1000, 10000, 150000])('bounds %i rows and preserves the full extent, summary, sharing and last replay', async count => {
  const rows = rowsOf(count), view = await render(rows, jest.fn(), true);
  expect(rendered().length).toBeLessThan(50);
  expect(container.querySelector('h2')!.textContent).toBe(`Ao${count}: 12.00s`);
  expect(container.querySelector('table')!.getAttribute('aria-rowcount')).toBe(String(count + 1));
  expect(Array.from(container.querySelectorAll('thead tr:not(.average-sizing) th')).map(cell => cell.textContent)).toEqual(['Solve', 'Time', 'Turns', 'TPS', 'Date']);
  const latest = container.querySelector<HTMLTimeElement>('[aria-label="Average date"]')!;
  expect(latest.dateTime).toBe(new Date(rows[count - 1].date!).toISOString());
  expect(container.querySelector('.average-trimmed-worst')!.textContent).toBe(`(${formatSeconds(count)}s)`);
  expect(container.querySelector('.badge')!.textContent).toBe('+2');
  expect(container.querySelectorAll('.average-sizing button')).toHaveLength(0);
  const extent = () => Array.from(container.querySelectorAll<HTMLTableCellElement>('.average-spacer td'))
    .reduce((sum, cell) => sum + parseFloat(cell.style.height), rendered().length * 46);
  expect(extent()).toBe(count * 46);
  await scroll(count * 46 - 360);
  expect(rendered().length).toBeLessThan(50);
  expect(rendered().at(-1)!.getAttribute('aria-rowindex')).toBe(String(count + 1));
  expect(container.querySelector('.average-trimmed-best')!.textContent).toBe('(1.00s)');
  expect(extent()).toBe(count * 46);
  await act(async () => rendered().at(-1)!.querySelector('button')!.click());
  expect(view).toHaveBeenLastCalledWith(rows[count - 1].solve);
  await act(async () => container.querySelector<HTMLButtonElement>('.average-actions button')!.click());
  expect(view).toHaveBeenLastCalledWith(rows[count - 1].solve);
});

test('reserves the height of an offscreen wrapped penalty before scrolling to it', async () => {
  const canvasType = Object.getOwnPropertyDescriptor(globalThis, 'CanvasRenderingContext2D');
  Object.defineProperty(globalThis, 'CanvasRenderingContext2D', { configurable: true, value: class {} });
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '', measureText: (text: string) => ({ width: text.length * 8 }),
  } as CanvasRenderingContext2D);
  const computedStyle = getComputedStyle;
  jest.spyOn(globalThis, 'getComputedStyle').mockImplementation(element => {
    const style = computedStyle(element);
    style.font = '16px Arial';
    style.lineHeight = '24px';
    style.paddingLeft = style.paddingRight = '8px';
    style.borderBottomWidth = '1px';
    if (element.matches('.badge')) {
      style.font = '700 12px Arial';
      style.paddingLeft = style.paddingRight = '4px';
      style.marginLeft = '4px';
    }
    return style;
  });
  jest.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'DIALOG') return rect(0, 460);
    if (this.tagName === 'TBODY') return rect(100 - scrollTop, 0);
    const index = Number(this.closest<HTMLTableRowElement>('tr[data-average-index]')?.dataset['averageIndex']);
    if (this.matches('button.average-cell')) {
      const wrapped = index === 500 && this.parentElement!.matches('td:nth-of-type(1)');
      return { ...rect(0, wrapped ? 69 : 45), width: 86, right: 86 };
    }
    if (this.matches('tr[data-average-index]')) return rect(100 - scrollTop + index * 46, index === 500 ? 70 : 46);
    return rect(0, 0);
  });
  try {
    const rows = rowsOf(1000);
    rows[0].penalty = 0;
    rows[500].time = 12;
    rows[500].penalty = 2;
    await render(rows);
    const extent = () => Array.from(container.querySelectorAll<HTMLTableCellElement>('.average-spacer td'))
      .reduce((sum, cell) => sum + parseFloat(cell.style.height), rendered()
        .reduce((sum, row) => sum + (row.dataset['averageIndex'] === '500' ? 70 : 46), 0));
    expect(rendered().some(row => row.dataset['averageIndex'] === '500')).toBe(false);
    expect(extent()).toBe(46024);
    await scroll(500 * 46);
    expect(rendered().some(row => row.dataset['averageIndex'] === '500')).toBe(true);
    expect(extent()).toBe(46024);
    await scroll(46024 - 360);
    expect(rendered().at(-1)!.getAttribute('aria-rowindex')).toBe('1001');
    expect(extent()).toBe(46024);
  } finally {
    if (canvasType) Object.defineProperty(globalThis, 'CanvasRenderingContext2D', canvasType);
    else Reflect.deleteProperty(globalThis, 'CanvasRenderingContext2D');
  }
});

test.each([1000, 10000])('sorts all %i solves, retains row identity and clamps a replacement selection', async count => {
  const rows = rowsOf(count), middle = count / 2;
  rows[middle].time = 'DNF';
  const view = await render(rows);
  const timeSort = container.querySelectorAll<HTMLButtonElement>('thead button')[1];
  await act(async () => timeSort.click());
  expect(rendered()[0].querySelector('th')!.textContent).toBe(String(count));
  await act(async () => rendered()[0].querySelector('button')!.click());
  expect(view).toHaveBeenLastCalledWith(rows[count - 1].solve);
  await scroll(count * 46 - 360);
  expect(rendered().at(-1)!.querySelector('th')!.textContent).toBe(String(middle + 1));
  await act(async () => timeSort.click());
  expect(timeSort.parentElement!.getAttribute('aria-sort')).toBe('descending');
  await scroll(0);
  expect(rendered()[0].querySelector('th')!.textContent).toBe(String(middle + 1));
  await scroll(count * 46 - 360);
  await render(rowsOf(5));
  expect(rendered()).toHaveLength(5);
  expect(container.querySelector('.average-spacer')).toBeNull();
  expect(container.querySelector('.average-sizing')).toBeNull();
  expect(container.querySelector('table')!.hasAttribute('aria-rowcount')).toBe(false);
});

test.each([1000, 10000])('tabs across unmounted boundaries of %i solves and preserves focus while scrolling away', async count => {
  const rows = rowsOf(count);
  await render(rows, jest.fn(), true);
  const last = rendered().at(-1)!;
  const index = Number(last.dataset["averageIndex"]);
  const buttons = last.querySelectorAll('button');
  await key(buttons[buttons.length - 1]);
  expect(document.activeElement!.getAttribute('aria-label')).toBe(`Solve ${index + 2}, open replay`);
  await key(document.activeElement as HTMLButtonElement, true);
  expect(document.activeElement!.closest('tr')!.getAttribute('data-average-index')).toBe(String(index));
  expect(document.activeElement!.closest('td')!.classList.contains('text-nowrap')).toBe(true);
  const focused = document.activeElement;
  await scroll(count * .9 * 46);
  expect(document.activeElement).toBe(focused);
  expect(focused!.isConnected).toBe(true);
  expect(rendered().length).toBeLessThan(50);
  const firstVisible = rendered().find(row => Number(row.dataset["averageIndex"]) > 100)!;
  const firstIndex = Number(firstVisible.dataset["averageIndex"]);
  await key(firstVisible.querySelector('button')!, true);
  expect(document.activeElement!.closest('tr')!.getAttribute('data-average-index')).toBe(String(firstIndex - 1));
});

test.each([5, 999])('%i solves keep all cells, native replay buttons and existing trimmed styling', async count => {
  const rows = rowsOf(count), view = await render(rows);
  expect(rendered()).toHaveLength(count);
  expect(container.querySelector('.average-spacer')).toBeNull();
  expect(container.querySelector('table')!.hasAttribute('aria-rowcount')).toBe(false);
  expect(container.querySelectorAll('thead th')).toHaveLength(4);
  expect(rendered().every(row => row.querySelectorAll('button').length === 4)).toBe(true);
  await act(async () => rendered()[2].querySelector('td')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(view).toHaveBeenCalledWith(rows[2].solve);
  expect(document.activeElement).toBe(rendered()[2].querySelector('button'));
});
