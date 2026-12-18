/** @jest-environment jsdom */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImportOptions } from '../../src/Pages/Options/ImportOptions';
import { FluencyOptions } from '../../src/Pages/Options/FluencyOptions';
import { TOOLTIPS } from '../../shared/tooltips';
import type { DataProgress, DataResult } from '../../shared/workers/dataTasks';

let mockProgress: (progress: DataProgress) => void, mockResolve: (result: DataResult) => void, mockReject: (error: Error) => void;
const mockCancel = jest.fn();
const mockTask = jest.fn();
jest.mock('../../shared/workers/dataClient', () => ({
  dataTask: (task: object, progress: (value: DataProgress) => void) => {
    mockTask(task);
    mockProgress = progress;
    return { promise: new Promise<DataResult>((resolve, reject) => { mockResolve = resolve; mockReject = reject; }), cancel: mockCancel };
  },
}));
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  mockCancel.mockClear();
  mockTask.mockClear();
});
test('Fluency controls explain the calculation and fill only missing scores with accessible progress', async () => {
  const changed = jest.fn();
  window.addEventListener('timer-solves-changed', changed);
  const view = render(<FluencyOptions />);
  try {
    const option = screen.getByRole('checkbox', { name: 'Show Fluency' });
    const help = screen.getByRole('button', { name: TOOLTIPS.options.fluency });
    expect(option.parentElement!.parentElement!.contains(help)).toBe(true);
    fireEvent.focus(help);
    expect(screen.getByRole('tooltip').textContent).toContain('Fluency (0-100%)');
    const button = screen.getByRole('button', { name: 'Calculate missing Fluency' });
    expect(option.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(mockTask).toHaveBeenCalledWith({ type: 'reanalyze', onlyMissingFluency: true });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText('Fluency calculation progress').hasAttribute('value')).toBe(false);
    const progress = { processed: 50, total: 100, analyzed: 25, skipped: 25, failed: 0, remainingMs: 2000 };
    act(() => mockProgress(progress));
    expect(screen.getByLabelText('Fluency calculation progress').getAttribute('value')).toBe('50');
    await act(async () => mockResolve({ ...progress, processed: 100, analyzed: 30, skipped: 70, remainingMs: 0 }));
    expect(screen.getByRole('status').textContent).toContain('Calculated Fluency for 30 solves');
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(changed.mock.calls[0][0].detail).toEqual({ reanalyzed: true });
  } finally { view.unmount(); window.removeEventListener('timer-solves-changed', changed); }
});
test('failed Fluency calculations announce retained work and allow a retry', async () => {
  render(<FluencyOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Calculate missing Fluency' }));
  await act(async () => mockReject(new Error('Local save failed')));
  expect(screen.getByRole('alert').textContent).toContain('Local save failed');
  expect(screen.getByRole('alert').textContent).toContain('Completed batches were retained.');
  expect((screen.getByRole('button', { name: 'Calculate missing Fluency' }) as HTMLButtonElement).disabled).toBe(false);
});
test('CSV import shows reading, measured progress and saving until the worker has persisted the solves', async () => {
  render(<ImportOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Import solves', exact: true }));
  const input = screen.getByLabelText('Import solve CSV files');
  fireEvent.change(input, { target: { files: [new File(['csv'], 'solves.csv')] } });
  expect(screen.queryByRole('dialog')).toBeNull();
  const notice = screen.getByRole('status', { name: 'Solve import' });
  expect(notice.classList.contains('export-notification')).toBe(true);
  expect(screen.getByLabelText('Import activity')).not.toBeNull();
  expect(screen.getByLabelText('Import progress').hasAttribute('value')).toBe(false);
  expect(notice.textContent).toContain('Reading CSV files...');
  expect(screen.queryByText('Cancel')).toBeNull();
  act(() => mockProgress({ processed: 50, total: 100, analyzed: 45, skipped: 5, failed: 0, remainingMs: 2000 }));
  expect(screen.getByLabelText('Import progress').getAttribute('value')).toBe('50');
  expect(screen.getByRole('status').textContent).toContain('50 / 100 solves');
  act(() => mockProgress({ processed: 100, total: 100, analyzed: 95, skipped: 5, failed: 0, remainingMs: 0 }));
  expect(notice.textContent).toContain('Still working; keep this tab open.');
  expect(screen.getByLabelText('Import progress').hasAttribute('value')).toBe(false);
  act(() => mockProgress({ processed: 100, total: 100, analyzed: 95, skipped: 5, failed: 0, remainingMs: null, saved: 50, savingTotal: 95 }));
  expect(notice.textContent).toContain('50 / 95');
  expect(screen.getByLabelText('Import progress').getAttribute('value')).toBe('50');
  await act(async () => mockResolve({ added: 95, duplicates: 5 }));
  expect(notice.classList.contains('export-notification--done')).toBe(true);
  expect(screen.queryByLabelText('Import activity')).toBeNull();
  expect(notice.textContent).toContain('Imported 95 solves; skipped 5 duplicates.');
});
test('dismissing an import notification does not cancel the save or enable duplicate imports', async () => {
  render(<ImportOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Import solves', exact: true }));
  const input = screen.getByLabelText('Import solve CSV files') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['csv'], 'solves.csv')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss solve import' }));
  expect(screen.queryByRole('status')).toBeNull();
  expect(input.disabled).toBe(true);
  expect(mockCancel).not.toHaveBeenCalled();
  await act(async () => mockResolve({ added: 1, duplicates: 0 }));
  expect(input.disabled).toBe(false);
  expect(screen.getByRole('status').textContent).toContain('Imported 1 solves');
});
test('a failed import closes progress and leaves import enabled for retry', async () => {
  render(<ImportOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Import solves', exact: true }));
  fireEvent.change(screen.getByLabelText('Import solve CSV files'), { target: { files: [new File([], 'invalid.csv')] } });
  await act(async () => mockReject(new Error('Invalid CSV')));
  expect(screen.getByRole('alert').textContent).toContain('Invalid CSV');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((screen.getByLabelText('Import solve CSV files') as HTMLInputElement).disabled).toBe(false);
});
test('settings displays worker progress and estimated remaining time, then announces updated saved analysis', async () => {
  const changed = jest.fn();
  window.addEventListener('timer-solves-changed', changed);
  const { unmount } = render(<ImportOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Import solves', exact: true }));
  try {
    fireEvent.click(screen.getByText('Re-analyze all solves'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.hasAttribute('open')).toBe(true);
    const progress = { processed: 50, total: 100, analyzed: 49, skipped: 1, failed: 0, remainingMs: 2000 };
    act(() => mockProgress(progress));
    expect(screen.getByLabelText('Reanalysis progress').getAttribute('value')).toBe('50');
    expect(screen.getByRole('status').textContent).toContain('About 2 seconds remaining');
    expect((screen.getByText('Re-analyze all solves') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockCancel).toHaveBeenCalledTimes(1);
    await act(async () => mockResolve({ ...progress, processed: 100, analyzed: 99, remainingMs: 0 }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Re-analyzed 99 solves'));
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(changed.mock.calls[0][0].detail).toEqual({ reanalyzed: true });
  } finally { unmount(); window.removeEventListener('timer-solves-changed', changed); }
});
