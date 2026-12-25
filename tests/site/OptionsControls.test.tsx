import { beforeEach, jest, test } from '@jest/globals';
import { useContext, type ContextType } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsContext, SettingsProvider } from '@cuberplus/navigation';
import Options from '../../src/Pages/Options/Options';
import { namedButton } from '../mocks/queries';

jest.mock('../../src/cloud/CloudOptions', () => ({ CloudOptions: () => null, CloudNotice: () => null }));
jest.mock('../../src/Pages/Options/ImportOptions', () => ({ ImportOptions: () => null }));
jest.mock('../../src/developer/DeveloperOptions', () => ({ DeveloperOptions: () => null }));
jest.mock('../../src/pwa/StreakReminderOptions', () => ({ StreakReminderOptions: () => null }));
jest.mock('../../src/Pages/Options/FluencyOptions', () => ({ FluencyOptions: () => null }));
jest.mock('../../timer/src/Components/FavoriteOptions', () => ({ FavoriteOptions: () => null }));
jest.mock('../../shared/Components/BreakReminderOptions', () => ({ BreakReminderOptions: () => null }));
jest.mock('../../shared/Components/CubeConnection', () => ({
  ...jest.requireActual<typeof import('../../shared/Components/CubeConnection')>('../../shared/Components/CubeConnection'),
  MyCubes: () => null,
}));

type Settings = ContextType<typeof SettingsContext>;
beforeEach(() => localStorage.clear());

function show(overrides: Partial<Settings> = {}) {
  const actions = {
    setPrecision: jest.fn<Settings['setPrecision']>(),
    setFontSize: jest.fn<Settings['setFontSize']>(),
    setSolveLimit: jest.fn<Settings['setSolveLimit']>(),
    setSharingMode: jest.fn<Settings['setSharingMode']>(),
    setHighlightAura: jest.fn<Settings['setHighlightAura']>(),
    setShowMinutes: jest.fn<Settings['setShowMinutes']>(),
    setAllSessions: jest.fn<Settings['setAllSessions']>(),
    setHighlightUnsolved: jest.fn<Settings['setHighlightUnsolved']>(),
    setShowConjoinedCases: jest.fn<Settings['setShowConjoinedCases']>(),
    setDisabledMistakes: jest.fn<Settings['setDisabledMistakes']>(),
    setTheme: jest.fn<Settings['setTheme']>(),
  };
  function BoundOptions() {
    const settings = useContext(SettingsContext);
    return <SettingsContext.Provider value={{ ...settings, ...overrides, ...actions }}><Options /></SettingsContext.Provider>;
  }
  render(<SettingsProvider><BoundOptions /></SettingsProvider>);
  return actions;
}

test('General controls dispatch correctly typed values without mounting unrelated tools', () => {
  const actions = show({ precision: 2, showMinutes: false, allSessions: true, highlightUnsolved: true, showConjoinedCases: false });
  fireEvent.click(namedButton('General'));
  for (const [label, value] of [
    ['Time precision', '3'], ['Font size', 'large'], ['Recent solves', '0'],
    ['Sharing', 'text'], ['Highlight aura', 'white'],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  expect(actions.setPrecision).toHaveBeenCalledWith(3);
  expect(actions.setFontSize).toHaveBeenCalledWith('large');
  expect(actions.setSolveLimit).toHaveBeenCalledWith(0);
  expect(actions.setSharingMode).toHaveBeenCalledWith('text');
  expect(actions.setHighlightAura).toHaveBeenCalledWith('white');
  for (const label of ['Show minutes', 'Show all sessions', 'Highlight solves that end unsolved', 'Show conjoined F2L cases in Analyzer']) {
    fireEvent.click(screen.getByLabelText(label));
  }
  expect(actions.setShowMinutes).toHaveBeenCalledWith(true);
  expect(actions.setAllSessions).toHaveBeenCalledWith(false);
  expect(actions.setHighlightUnsolved).toHaveBeenCalledWith(false);
  expect(actions.setShowConjoinedCases).toHaveBeenCalledWith(true);
  fireEvent.click(namedButton('Light theme'));
  expect(actions.setTheme).toHaveBeenCalledWith('light');
});

test('mixed mistake groups update only their own step preferences', () => {
  const actions = show({ disabledMistakes: ['extraLookF2l', 'slowSolve'] });
  fireEvent.click(namedButton('Mistakes'));
  const group = screen.getByRole('group', { name: 'Extra Look' });
  const controls = within(group).getAllByRole<HTMLInputElement>('checkbox');
  expect(controls.map(control => control.checked)).toEqual([false, true, false, true, true]);
  expect(controls[0].indeterminate).toBe(true);
  fireEvent.click(controls[0]);
  expect(actions.setDisabledMistakes).toHaveBeenLastCalledWith(['slowSolve']);
  fireEvent.click(controls[1]);
  expect(actions.setDisabledMistakes).toHaveBeenLastCalledWith(['extraLookF2l', 'slowSolve', 'extraLookCross']);
});
