import type { AlgorithmCase } from './algorithms';
import images from './caseImages.json';
import { locations } from '../../shared/cube/cubeLocations';

const acronyms = new Set(['F2L', 'AF2L', 'OF2L', 'OLL', 'PLL', 'COLL', 'WV', 'SV', 'VLS', 'ZBLL', 'ZBLS', 'OLLCP']);
export function caseGroupLabel(group: string): string {
  return group.replace(/([a-z])-(?=[a-z])/gi, '$1 ').replace(/[a-z][a-z0-9]*/gi,
    word => acronyms.has(word.toUpperCase()) ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1).toLowerCase());
}

function ollGroup(facelets: string): string {
  const edges = [1, 3, 5, 7].filter(i => facelets[i] === 'U');
  return edges.length === 0 ? 'Dot' : edges.length === 4 ? 'Cross' :
    edges.length === 2 && edges[0] + edges[1] === 8 ? 'Line' : 'Angle';
}

export function caseGroupPath(entry: AlgorithmCase): string[] {
  const group = caseGroup(entry);
  const image = images[`${entry.category}-${entry.id}` as keyof typeof images];
  return entry.category === 'OLLCP' && image ? [ollGroup(image.facelets), group] : [group];
}

export function caseGroup(entry: AlgorithmCase): string {
  if (entry.group !== undefined) return entry.group || 'Cases';
  if (entry.category === 'Patterns') return 'Create from solved';
  const { facelets } = images[`${entry.category}-${entry.id}` as keyof typeof images] ?? {};
  if (!facelets) return '';
  if (entry.category === 'OLL') return ollGroup(facelets);
  if (entry.category === 'PLL') {
    if (['H', 'Ua', 'Ub', 'Z'].includes(entry.id)) return 'Solved corners';
    return ['E', 'Na', 'Nb', 'V', 'Y'].includes(entry.id) ? 'Diagonal corners' : 'Adjacent corners';
  }
  const target = locations.EDGES[[8, 9, 11, 10][(entry.pair ?? 4) - 4]];
  const colors = target.map(i => 'URFDLB'[Math.floor(i / 9)]);
  const position = locations.EDGES.find(stickers => stickers.every(i => colors.includes(facelets[i])));
  // The F/B sticker faces U/D in the U/D layers, but F/B in the middle layer.
  const sticker = position?.find(i => facelets[i] === colors.find(color => 'FB'.includes(color)));
  const inUDLayer = position?.some(i => [0, 3].includes(Math.floor(i / 9)));
  return sticker !== undefined && (inUDLayer ? [0, 3] : [2, 5]).includes(Math.floor(sticker / 9)) ? 'Oriented edge' : 'Unoriented edge';
}
const groups = ['Oriented edge', 'Unoriented edge', 'Dot', 'Line', 'Angle', 'Cross', 'Adjacent corners', 'Diagonal corners', 'Solved corners'];
export function compareCases(a: AlgorithmCase, b: AlgorithmCase) {
  const first = caseGroupPath(a), second = caseGroupPath(b);
  return groups.indexOf(first[0]) - groups.indexOf(second[0]) ||
    (a.category === 'OLLCP' && b.category === 'OLLCP' ? first[1]?.localeCompare(second[1] ?? '', undefined, { numeric: true }) ?? 0 : 0) ||
    a.id.localeCompare(b.id, undefined, { numeric: true });
}
