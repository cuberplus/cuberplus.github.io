import type { CustomAlgorithms } from '../database/customAlgorithms';

export const solveSteps = ['Cross', 'F2L', 'OLL', 'PLL'] as const;
export type SolveStep = typeof solveSteps[number] | 'Cube';
export type CrossColor = 0 | 1 | 2 | 3 | 4 | 5;
export interface ExplorerSolveRequest { setup: string; step: SolveStep; custom?: CustomAlgorithms; cross?: CrossColor }
export interface ExplorerSolution { algorithm: string; label?: string; qtmOptimal: boolean; cross?: CrossColor }
export type ExplorerSolveResponse = { type: 'result'; solution: ExplorerSolution } | { type: 'error'; message: string };
export interface ExplorerSnapshot { setup: string; moves: string; count: number }
