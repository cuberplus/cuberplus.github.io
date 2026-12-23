import { useEffect, useState } from 'react';
import { rankedMistakes } from '../../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { solveFeedback } from '../../../shared/workers/dataClient';
import { trainingLink } from '../../../src/trainer/cases';
import { caseKeyLabel } from '../../../src/database/caseLabels';
import { mistakeTrainingKey } from '../Analysis/mistakeSummary';
import { type TimerBreak } from '../Core/breakReminder';
import type { Solve } from '../Core/engine';
import { waterBreakPreviewCase, waterBreakPreviewAnalysis } from '../../../src/developer/waterBreakPreview';

export function BreakReminder({ timerBreak, history, drills, remaining }: {
  timerBreak: TimerBreak; history: Solve[]; drills: boolean; remaining: number;
}) {
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const showDrills = drills || !!waterBreakPreviewCase(timerBreak);
  useEffect(() => {
    let active = true;
    setSuggestion(null);
    setAnalyzing(false);
    if (!showDrills) return;
    setAnalyzing(true);
    void (async () => {
      const solve = history.find(solve => solve.id === timerBreak.solveId);
      const result = solve ? await solveFeedback(solve, history.filter(item => item.session === solve.session), () => active) :
        { analysis: await waterBreakPreviewAnalysis(timerBreak) };
      if (!active || !('analysis' in result) || !result.analysis) return;
      const analysis = result.analysis;
      for (const mistake of rankedMistakes(analysis)) {
        const key = mistakeTrainingKey(analysis, mistake);
        if (key) { setSuggestion(key); return; }
      }
    })().catch(() => {}).finally(() => { if (active) setAnalyzing(false); });
    return () => { active = false; };
  }, [timerBreak, showDrills, history]);
  return <section className="panel text-center p-4 d-grid justify-items-center gap-2" aria-labelledby="break-reminder-title" style={{ justifyItems: 'center' }}>
    <h2 id="break-reminder-title" className="mb-0" style={{ textWrap: 'balance' }}>Take a break!</h2>
    <p className="mb-0" style={{ maxInlineSize: '32ch', textWrap: 'pretty' }}>Stretch, hydrate, and reset.</p>
    <p className="h3" role="timer" aria-label="Break time remaining">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</p>
    {showDrills && (suggestion ? <a className="btn btn-outline-primary mt-2" href={trainingLink(suggestion)}>Practice {caseKeyLabel(suggestion)}</a> :
      analyzing && <p className="small text-secondary mb-0" role="status">Finding a practice case...</p>)}
  </section>;
}
