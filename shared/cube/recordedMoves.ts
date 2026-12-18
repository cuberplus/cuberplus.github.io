import type { Solve } from '../../smartcubeanalyzer/src/Models/Types';

export const AUF_MOVES = new Set(['U', "U'", 'U2', "U2'", "U3", "U3'"]);
export const ROTATIONS = new Set(['x', 'y', 'z'].flatMap(face => ['', "'", '2', "2'", '3', "3'"].map(suffix => face + suffix)));
const ACUBEMY_AUF_REMAP_CUTOFF_UTC = new Date('2025-10-21T13:00:00.000Z');
type FaceLetter = 'U' | 'D' | 'L' | 'R' | 'F' | 'B';

export function aufMovesForFace(face: FaceLetter): Set<string> {
  return new Set([face, `${face}'`, `${face}2`, `${face}2'`, `${face}3`, `${face}3'`]);
}

export function getAufMovesForSolve(solve: Pick<Solve, 'source' | 'date' | 'crossColor'>): Set<string> {
  if (solve.source !== 'acubemy' || !(solve.date instanceof Date) || !(solve.date < ACUBEMY_AUF_REMAP_CUTOFF_UTC)) return AUF_MOVES;
  const aufFace = ({ White: 'D', Yellow: 'U', Orange: 'R', Red: 'L', Green: 'B', Blue: 'F', Unknown: 'U' } as const)[solve.crossColor];
  return aufMovesForFace(aufFace);
}

export function tokenizeMoves(raw: string | undefined | null): string[] {
  const normalized = raw?.trim().replace(/^"(.*)"$/, "$1").trim() ?? "";
  return normalized ? normalized.split(/\s+/) : [];
}

export function rawTurnCount(raw: string | undefined | null): number {
  return tokenizeMoves(raw).reduce((count, token) => {
    const turn = /^([RLUDFBrludfbMES]w?)(\d+)?'?(?:\[[^\]]*\])?$/.exec(token);
    return count + (turn ? Number(turn[2] ?? 1) : 0);
  }, 0);
}

export function isAdjustmentOnly(moves: string, auf: Set<string>): boolean {
  if (auf === AUF_MOVES && /[RFLDBMESrludfbmesw]/.test(moves)) return false;
  const tokens = tokenizeMoves(moves);
  return tokens.length > 0 && tokens.every(move => ROTATIONS.has(move.toLowerCase()) || auf.has(move.replace(/\d+/, '')));
}

export type MoveTiming = { move: string; timestamp: number };

/** Parses Cubeast format "U[100] R[200]" into MoveTiming[], filtering out rotations. */
export function parseRecordedMoves(raw: string, includeRotations = false): MoveTiming[] {
  const result: MoveTiming[] = [];
  if (!raw) return result;
  // Avoid allocating token and timestamp strings for every move in a full export.
  const len = raw.length;
  let i = 0;
  while (i < len) {
    while (i < len && raw.charCodeAt(i) <= 32) i++;
    const start = i;
    while (i < len && raw.charCodeAt(i) > 32) i++;
    if (i === start || raw.charCodeAt(i - 1) !== 93) continue;
    let open = i - 2;
    let digits = 0;
    for (let c = raw.charCodeAt(open); open > start && c !== 91; c = raw.charCodeAt(--open)) {
      if (c < 48 || c > 57) { digits = -1; break; }
      digits++;
    }
    if (digits <= 0 || open <= start || raw.charCodeAt(open) !== 91) continue;
    let timestamp = 0;
    for (let d = open + 1; d < i - 1; d++) timestamp = timestamp * 10 + (raw.charCodeAt(d) - 48);
    const move = raw.slice(start, open);
    const firstChar = move.charCodeAt(0) | 32;
    if (!includeRotations && firstChar >= 120 && firstChar <= 122 && ROTATIONS.has(move.toLowerCase())) continue;
    result.push({ move, timestamp });
  }
  return result;
}
