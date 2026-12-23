import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { BreakReminder } from '../../timer/src/Components/BreakReminder';
import { solveFeedback } from '../../shared/workers/dataClient';
import { parseCsv } from '../../smartcubeanalyzer/src/Data/CsvParser';
import { StepName } from '../../smartcubeanalyzer/src/Models/Types';
import type { Solve } from '../../timer/src/Core/engine';
import { waterBreakPreviewAnalysis, waterBreakPreviewSolve } from '../../src/developer/waterBreakPreview';
import { mistakeTrainingKey } from '../../timer/src/Analysis/mistakeSummary';
import { rankedMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import * as storage from '../../timer/src/Data/storage';

jest.mock('../../shared/workers/dataClient', () => ({ solveFeedback: jest.fn() }));
const solve: Solve = {
  version: 1, id: 'slow', session: 'Default', createdAt: '2026-11-16T12:00:00Z', device: 'test',
  scramble: 'R', startFacelets: '', duration: 30000, status: 'complete', reason: '', timingBasis: 'host', moves: [],
};
const timerBreak = { until: Date.now() + 120000, solveId: solve.id, reason: 'Slower than your average.' };
beforeEach(() => jest.clearAllMocks());
afterEach(() => { cleanup(); jest.restoreAllMocks(); });
const preview = (id: string) => ({ until: Date.now() + 120000, solveId: `developer-break:PLL-${id}:test`, reason: 'PLL recognition mistake.' });

test('developer PLL Gc produces a real extra-look mistake without saving synthetic solves', async () => {
  const save = jest.spyOn(storage, 'saveSolves');
  const analysis = (await waterBreakPreviewAnalysis(preview('Gc')))!;
  const mistake = rankedMistakes(analysis).find(mistake => mistake.kind === 'extraLookPll');
  expect(mistake).toBeDefined();
  expect(mistakeTrainingKey(analysis, mistake!)).toBe('PLL-Gc');
  expect(save).not.toHaveBeenCalled();
});

test('sample and production water breaks render identical mistake and practice controls', async () => {
  const timerBreak = preview('Gc'), analysis = (await waterBreakPreviewAnalysis(timerBreak))!;
  const sample = (await waterBreakPreviewSolve(timerBreak))!;
  const rendered = render(<BreakReminder timerBreak={timerBreak} history={[]} drills={false} remaining={120} />);
  const link = await screen.findByRole('link', { name: 'Practice PLL Gc' });
  expect(link.getAttribute('href')).toBe('/trainer/?case=PLL-Gc');
  expect(screen.queryByText(/Mistake to practice:/)).toBeNull();
  const sampleHTML = rendered.container.innerHTML;
  expect(solveFeedback).not.toHaveBeenCalled();
  rendered.unmount();
  jest.mocked(solveFeedback).mockResolvedValue({ analysis });
  const real = { ...timerBreak, solveId: 'real-solve' };
  const production = render(<BreakReminder timerBreak={real} history={[{ ...sample, id: real.solveId }]} drills remaining={120} />);
  await screen.findByRole('link', { name: 'Practice PLL Gc' });
  expect(production.container.innerHTML).toBe(sampleHTML);
});
test('ordinary breaks have no drill or disable action and do not request analysis', () => {
  render(<BreakReminder timerBreak={timerBreak} history={[solve]} drills={false} remaining={120} />);
  expect(screen.getByRole('heading', { name: 'Take a break!' })).toBeDefined();
  expect(screen.queryByText('Solving resumes when the countdown ends.')).toBeNull();
  expect(screen.getByRole('timer').textContent).toBe('2:00');
  expect(screen.getByText('Stretch, hydrate, and reset.')).toBeDefined();
  expect(screen.queryByText(timerBreak.reason)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(solveFeedback).not.toHaveBeenCalled();
});
test('opt-in suggestions link directly to the case for the highest-cost supported mistake', async () => {
  const [analysis] = parseCsv('id,date,dnf,time,solving_method\nslow,2026-11-16 12:00:00,false,30000,CFOP', ',');
  const step = { time: 10, recognitionTime: 4, executionTime: 6, preAufTime: 0, postAufTime: 0, turns: 14, tps: 2, moves: '' };
  analysis.steps = [{ ...step, name: StepName.OLL, case: '27', recognitionTime: 9 }, { ...step, name: StepName.PLL, case: 'T', recognitionTime: 1 }];
  analysis.mistakes = [{ kind: 'slowSolve', estimatedSeconds: 20 }, { kind: 'extraLookCross', step: StepName.Cross, estimatedSeconds: 15 },
    { kind: 'ollRecognition', estimatedSeconds: 2 }, { kind: 'pllRecognition', estimatedSeconds: 6 }];
  jest.mocked(solveFeedback).mockResolvedValue({ analysis } as Awaited<ReturnType<typeof solveFeedback>>);
  render(<BreakReminder timerBreak={timerBreak} history={[solve]} drills remaining={95} />);
  expect((await screen.findByRole('link')).getAttribute('href')).toBe('/trainer/?case=PLL-T');
  expect(screen.getByRole('link').classList.contains('btn')).toBe(true);
});
test('breaks without a trainable mistake do not invent a practice suggestion from recognition time', async () => {
  const [analysis] = parseCsv('id,date,dnf,time,solving_method\nslow,2026-11-16 12:00:00,false,30000,CFOP', ',');
  analysis.steps = [{ name: StepName.PLL, case: 'T', time: 10, recognitionTime: 9, executionTime: 1, preAufTime: 0, postAufTime: 0, turns: 14, tps: 2, moves: '' }];
  analysis.mistakes = [{ kind: 'slowSolve', estimatedSeconds: 20 }];
  jest.mocked(solveFeedback).mockResolvedValue({ analysis });
  render(<BreakReminder timerBreak={timerBreak} history={[solve]} drills remaining={95} />);
  await waitFor(() => expect(screen.queryByText('Finding a practice case...')).toBeNull());
  expect(screen.queryByRole('link')).toBeNull();
});
test('failed analysis leaves the timer break active without inventing a drill', async () => {
  jest.mocked(solveFeedback).mockRejectedValue(new Error('worker unavailable'));
  render(<BreakReminder timerBreak={timerBreak} history={[solve]} drills remaining={90} />);
  await waitFor(() => expect(screen.queryByText('Finding a practice case...')).toBeNull());
  expect(screen.getByRole('timer').textContent).toBe('1:30');
  expect(screen.queryByRole('button')).toBeNull();
});
