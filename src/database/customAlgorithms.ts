import { algorithms, categories, updateAdvancedAlgorithms, type AlgorithmCase } from './algorithms';
import type { GeneratedAlgorithms } from './advanced';
import { lowercaseWideMoves } from '../../shared/cube/notation';

export const CUSTOM_ALGORITHMS_KEY = 'cuberplus-custom-algorithms';
export const CATALOG_CHANGED = 'cuberplus-algorithm-catalog';
export type CustomAlgorithms = Record<string, string[]>;
let saved: string | null | undefined = null, catalog = algorithms;

export function readCustomAlgorithms(): CustomAlgorithms {
  try {
    const value = JSON.parse(localStorage.getItem(CUSTOM_ALGORITHMS_KEY) ?? '{}') as CustomAlgorithms | null;
    return Object.fromEntries(Object.entries(value ?? {}).flatMap(([key, options]) => {
      return categories.some(category => key.startsWith(`${category}-`)) && /^[A-Za-z0-9]+-[A-Za-z0-9]+$/.test(key) && Array.isArray(options) ? [[key, [...new Set(options.filter(alg =>
        typeof alg === 'string' && alg.trim().length > 0 && alg.length <= 1000).map(lowercaseWideMoves))]]] : [];
    }));
  } catch { return {}; }
}
export function getAlgorithms(): AlgorithmCase[] {
  let value: string | null;
  try { value = localStorage.getItem(CUSTOM_ALGORITHMS_KEY); } catch { return catalog; }
  if (value !== saved) {
    saved = value;
    const custom = readCustomAlgorithms();
    catalog = algorithms.map(entry => ({ ...entry,
      options: [...new Set([...entry.options, ...(custom[`${entry.category}-${entry.id}`] ?? [])])],
    }));
  }
  return catalog;
}
export function saveCustomAlgorithms(custom: CustomAlgorithms): void {
  localStorage.setItem(CUSTOM_ALGORITHMS_KEY, JSON.stringify(Object.fromEntries(Object.entries(custom)
    .map(([key, options]) => [key, [...new Set(options.map(lowercaseWideMoves))]]))));
  window.dispatchEvent(new Event(CATALOG_CHANGED));
}
export function updateGeneratedAlgorithms(solutions: Record<string, GeneratedAlgorithms>): void {
  updateAdvancedAlgorithms(solutions); saved = undefined;
  window.dispatchEvent(new Event(CATALOG_CHANGED));
}
