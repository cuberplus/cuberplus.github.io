import catalog from './advancedCatalog.json';
import generated from './advancedSolutions.json';

export const advancedCategories = ['COLL', 'WV', 'VLS', 'ZBLL', 'ZBLS', 'OLLCP', 'SV'] as const;
export type AdvancedCategory = typeof advancedCategories[number];
export interface AdvancedCase {
  category: AdvancedCategory; id: string; name: string; algorithm: string;
  setup: string; source: string; group: string;
}
export interface GeneratedAlgorithms {
  shortest?: string; ruPreferred?: string;
  additional?: string[]; ruPreferredProfile?: string;
  provisional?: Partial<Record<'shortest' | 'ruPreferred', boolean>>;
}
export const advancedCatalog = catalog as AdvancedCase[];
export const advancedSolutions: Record<string, GeneratedAlgorithms> = generated;
export const isAdvancedCategory = (category: string): category is AdvancedCategory =>
  advancedCategories.some(value => value === category);
