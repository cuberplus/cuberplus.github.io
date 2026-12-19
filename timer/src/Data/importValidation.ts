import { CrossColor, MethodName, StepName } from '../../../smartcubeanalyzer/src/Models/Types';
import type { Solve } from '../Core/engine';
import { SOLVED } from '../Core/puzzle';

export function validImported(solve: Solve): boolean {
  const data = solve.imported;
  const number = (value: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const text = (value: string, max = 1000) => typeof value === 'string' && value.length <= max;
  return !!data && ['cubeast', 'acubemy'].includes(data.source) && text(data.id, 100) && !!data.id &&
    text(data.rawSourceId ?? '', 100) && text(data.rawSource ?? '', 100) &&
    text(data.date, 100) && Number.isFinite(Date.parse(data.date)) && data.date === solve.createdAt &&
    (data.endDate === undefined || (text(data.endDate, 100) && Number.isFinite(Date.parse(data.endDate)))) &&
    Object.values(MethodName).includes(data.method) && Object.values(CrossColor).includes(data.crossColor) &&
    text(data.scramble) && data.scramble === solve.scramble && text(data.session, / - (Acubemy|Cubeast)$/.test(data.session) ? 110 : 100) && text(data.firstF2LPair ?? '', 100) &&
    (['isCorrupt', 'isFullStep', 'isMistake'] as const).every(key => typeof data[key] === 'boolean') &&
    (data.dnf === undefined || typeof data.dnf === 'boolean') &&
    (data.fluency === undefined || typeof data.fluency === 'number' && Number.isFinite(data.fluency)) &&
    (data.fluencyVersion === undefined || Number.isInteger(data.fluencyVersion) && data.fluencyVersion > 0) &&
    [data.time, data.tps, data.turns, data.recognitionTime, data.executionTime, data.preAufTime, data.postAufTime].every(number) &&
    (data.inspectionTime === null || number(data.inspectionTime)) &&
    Array.isArray(data.steps) && data.steps.length <= 9 && data.steps.every(step => !!step &&
      Object.values(StepName).includes(step.name) && text(step.moves, 10000) && text(step.case, 200) &&
      (step.turnGaps === undefined || Array.isArray(step.turnGaps) && step.turnGaps.length <= 10000 && step.turnGaps.every(number)) &&
      [step.time, step.executionTime, step.recognitionTime, step.preAufTime, step.postAufTime, step.turns, step.tps].every(number)) &&
    (solve.moves.length > 0 || solve.startFacelets === SOLVED) && solve.status !== 'active';
}
