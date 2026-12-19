import type { Solve } from '../Core/engine';
import { cfopKey } from './cfop';

export const ANALYSIS_VERSION = 7;
export const analysisKey = (solve: Solve) => JSON.stringify([cfopKey(solve), solve.penalty, solve.duration, solve.session, solve.inspection, solve.createdAt, solve.timingBasis]);
