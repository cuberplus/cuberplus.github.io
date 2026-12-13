import type { Solve } from './engine';

export const solveEndDate = (solve: Solve): Date => new Date(solve.summary?.end ?? solve.imported?.endDate ?? Date.parse(solve.createdAt) + (solve.moves.at(-1)?.elapsed ?? solve.duration));
