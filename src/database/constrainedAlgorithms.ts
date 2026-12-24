import type { GeneratedAlgorithms } from './advanced';
import { canonicalAlgorithm, compareAlgorithms } from '../../scrambler/src/cube/algorithmSearch';
import { allowsConstrainedAlgorithm, constrainedSearchProfile } from '../../scrambler/src/cube/constrainedSearch';

export function promoteConstrainedAlgorithm(previous: GeneratedAlgorithms, algorithm: string, optimal: boolean): GeneratedAlgorithms | undefined {
  const normalized = canonicalAlgorithm(algorithm), old = previous.ruPreferred;
  if (!allowsConstrainedAlgorithm(normalized)) throw new Error('Constrained algorithms must have no B turns and at most two F turns.');
  if (old !== undefined && compareAlgorithms(normalized, canonicalAlgorithm(old), 'shortest') >= 0) {
    if (normalized !== old || previous.ruPreferredProfile !== constrainedSearchProfile || !optimal || !previous.provisional?.ruPreferred) return;
  }
  const additional = [...new Set([...(previous.additional ?? []), ...(old === undefined || old === normalized ? [] : [old])])]
    .filter(value => value !== normalized);
  const provisional = { ...previous.provisional };
  if (optimal) delete provisional.ruPreferred; else provisional.ruPreferred = true;
  return { ...previous, ruPreferred: normalized, ruPreferredProfile: constrainedSearchProfile,
    additional: additional.length ? additional : undefined, provisional: Object.keys(provisional).length ? provisional : undefined };
}
