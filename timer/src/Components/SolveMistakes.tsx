import { useContext, useEffect, useRef, useState } from 'react';
import { PageVisible, SettingsContext } from '@cuberplus/navigation';
import { formatSeconds } from '../../../shared/display';
import { MISTAKES, mistakeKey, mistakeLabel, rankedMistakes } from '../../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { StepName, type Solve as AnalyzedSolve } from '../../../smartcubeanalyzer/src/Models/Types';
import { type Solve } from '../Core/engine';
import type { Cube } from '../Core/puzzle';
import { useAlgorithmPreferences } from '../../../src/database/favorites';
import { algorithmTimeCost, nonFavoriteAlgorithms, unlearnAlgorithms, type AlgorithmUse } from '../Analysis/favoriteAlgorithms';
import { getAlgorithms } from '../../../src/database/customAlgorithms';
import { InfoTip } from '../../../shared/Components/InfoTip';
import { CFOP_STEPS } from '../Analysis/cfop';
import { dataTask, solveFeedback } from '../../../shared/workers/dataClient';
import { createDataWorker } from '../../../shared/workers/createDataWorker';
import { mistakeTrainingKey, potentialGain } from '../Analysis/mistakeSummary';
import { PracticeDialog } from '../../../src/trainer/PracticeDialog';
import { caseKeyLabel } from '../../../src/database/caseLabels';
import { TOOLTIPS } from '../../../shared/tooltips';

const emptyHistory: Solve[] = [];
export function SolveMistakes({ solve, cube, history = emptyHistory, brief = false, local = false }: { solve: Solve; cube: Cube; history?: Solve[] | (() => Promise<Solve[]>); brief?: boolean; local?: boolean }) {
  const feedback = useRef<HTMLElement>(null);
  const recognitionWorker = useRef<Worker>();
  const visible = useContext(PageVisible);
  const { disabledMistakes } = useContext(SettingsContext);
  const { favorites, unlearn, enabled, categories } = useAlgorithmPreferences();
  const [result, setResult] = useState<{ solve: Solve; analysis: AnalyzedSolve; nonFavorites: AlgorithmUse[]; unlearned: AlgorithmUse[]; observed: { step: string; caseKey: string }[] } | null>(null);
  const [failure, setFailure] = useState<Solve | null>(null);
  const [practice, setPractice] = useState<string | null>(null);
  const practiceButton = (key: string, label: string) => <button type="button" className="btn solve-mistake-chip text-start align-baseline" style={{ font: 'inherit' }} onClick={() => setPractice(key)}>
    <span>{label}</span><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false"><path d="m6 3 5 5-5 5" /></svg>
  </button>;
  const analysis = result?.solve === solve ? result.analysis : null;
  const nonFavorites = result?.solve === solve && !disabledMistakes.includes('nonFavorite') ? result.nonFavorites : [], unlearned = result?.solve === solve && !disabledMistakes.includes('unlearn') ? result.unlearned : [];
  const favoriteLabel = (use: typeof nonFavorites[number]) => `${CFOP_STEPS[use.step]}: Non-favorite algorithm (${caseKeyLabel(use.caseKey)})`;
  useEffect(() => () => { recognitionWorker.current?.terminate(); recognitionWorker.current = undefined; }, []);
  useEffect(() => {
    if (!visible || solve.status !== 'complete') return;
    let active = true;
    const recognition = dataTask({ type: 'algorithms', solve, catalog: getAlgorithms() }, undefined, recognitionWorker.current ??= createDataWorker());
    setFailure(null); setResult(null);
    async function analyze() {
      const feedback = async () => solveFeedback(solve, local && !brief ? emptyHistory : typeof history === 'function' ? await history() : history, () => active, local, brief);
      const [result, recognized] = await Promise.all([
        feedback(),
        recognition.promise,
      ]);
      if (!active || !('analysis' in result) || !result.analysis) return;
      const uses = 'algorithms' in recognized ? recognized.algorithms : [];
      const nonFavorites = enabled && !solve.imported ? nonFavoriteAlgorithms(solve, cube, favorites, categories, uses) : [];
      const unlearned = solve.imported ? [] : unlearnAlgorithms(solve, cube, unlearn, uses);
      const observed = uses.map(use => ({ step: CFOP_STEPS[use.step], caseKey: use.caseKey }));
      setResult({ solve, analysis: result.analysis, nonFavorites, unlearned, observed });
    }
    void analyze().catch(() => {
      if (active) { recognitionWorker.current?.terminate(); recognitionWorker.current = undefined; setFailure(solve); }
    });
    return () => { active = false; recognition.cancel(); };
  }, [solve, solve.status, solve.penalty, cube, history, favorites, enabled, categories, unlearn, visible, local]);
  const mistakes = analysis ? rankedMistakes(analysis).filter(mistake => !disabledMistakes.includes(mistake.kind)) : [];
  const trainingKey = (mistake: typeof mistakes[number]) => analysis ? mistakeTrainingKey(analysis, mistake, result?.observed) : null;
  const cost = (use: AlgorithmUse, avoid = false) => algorithmTimeCost(use, analysis?.steps[use.step], cube, avoid
    ? getAlgorithms().filter(entry => use.caseKeys.includes(`${entry.category}-${entry.id}`)).flatMap(entry =>
      entry.options.filter(algorithm => !unlearn.has(`${entry.category}-${entry.id}:${algorithm}`)))
    : [...favorites].filter(id => use.caseKeys.some(key => id.startsWith(`${key}:`))).map(id => id.slice(id.indexOf(':') + 1)));
  const algorithmCosts = [
    ...unlearned.map(use => ({ use, seconds: cost(use, true), label: `${CFOP_STEPS[use.step]}: Unlearn algorithm (${caseKeyLabel(use.caseKey)})` })),
    ...nonFavorites.map(use => ({ use, seconds: cost(use), label: favoriteLabel(use) })),
  ];
  const worst = [...algorithmCosts.map(item => ({ ...item, caseKey: item.use.caseKey })),
    ...mistakes.map(mistake => ({ seconds: mistake.estimatedSeconds ?? 0, label: mistakeLabel(mistake), caseKey: trainingKey(mistake) }))]
    .sort((a, b) => b.seconds - a.seconds)[0];
  const steps = [StepName.Cross, StepName.F2L_1, StepName.F2L_2, StepName.F2L_3, StepName.F2L_4, StepName.OLL, StepName.PLL];
  const totalGain = analysis ? potentialGain({ ...analysis, mistakes }, algorithmCosts.map(({ use, seconds }) => ({ step: steps[use.step], seconds }))) : 0;
  const loss = (seconds: number) => `~${formatSeconds(seconds)}s estimated loss`;
  return <section ref={feedback} className="mt-3 solve-mistakes" aria-label="Solve mistakes" aria-live="polite">
    <p className="mb-1">{solve.status !== 'complete' ? 'Incomplete solve - mistakes could not be fully assessed.' : failure === solve ? 'Solve mistakes could not be assessed.' : !analysis ? 'Analyzing solve mistakes...' : unlearned.length || nonFavorites.length || mistakes.length
      ? brief ? <><strong>Worst mistake: </strong>{worst.caseKey ? practiceButton(worst.caseKey, worst.label) : <span className="solve-mistake-chip is-static"><span>{worst.label}</span></span>}</>
        : <><strong>Potential time gain: </strong>~{formatSeconds(totalGain)}s <InfoTip>{TOOLTIPS.solveMistakes.estimatedLoss}</InfoTip></> : 'No clear mistakes detected.'}</p>
    {!brief && !!(unlearned.length || nonFavorites.length || mistakes.length) && <ul>
      {unlearned.map(use => <li key={`unlearn-${use.step}`}><strong>{practiceButton(use.caseKey, `${CFOP_STEPS[use.step]}: Unlearn algorithm (${caseKeyLabel(use.caseKey)})`)}</strong> ({loss(cost(use, true))})</li>)}
      {nonFavorites.map(use => <li key={`favorite-${use.step}`}><strong>{practiceButton(use.caseKey, favoriteLabel(use))}</strong>{' '}
        ({loss(cost(use))}) <a href={`/database/#${use.caseKey}`} target="_blank" rel="noopener noreferrer">Choose favorites</a>
      </li>)}
      {mistakes.map(mistake => <li key={mistakeKey(mistake)}>
      {trainingKey(mistake) ? <strong>{practiceButton(trainingKey(mistake)!, mistakeLabel(mistake))}</strong> :
        <strong><span className="solve-mistake-chip is-static"><span>{mistakeLabel(mistake)}</span></span></strong>} ({loss(mistake.estimatedSeconds ?? 0)}){' '}
      <InfoTip id={`replay-mistake-${mistakeKey(mistake)}`}>{MISTAKES[mistake.kind].rule}</InfoTip>
    </li>)}</ul>}
    {practice && <PracticeDialog key={practice} cube={cube} caseKey={practice} close={() => setPractice(null)} />}
  </section>;
}
