/** @jest-environment node */
import { puzzles } from 'cubing/puzzles';
import { lowercaseWideMoves } from '../../shared/cube/notation';
import { formatAlgorithm } from '../../src/database/formatAlgorithm';

test('wide moves use lowercase notation without changing amounts, ranges, compact groups or comments', () => {
  expect(lowercaseWideMoves("Rw2 Uw' [Fw, Bw] (Lw Dw)100000000 2-3Rw // Rw is a wide turn\nRw"))
    .toBe("r2 u' [f, b] (l d)100000000 2-3r // Rw is a wide turn\nr");
  expect(formatAlgorithm("Rw U Rw' Fw2")).toBe("r U r' f2");
});

test('lowercase aliases retain the exact cube transformation', async () => {
  const puzzle = await puzzles['3x3x3'].kpuzzle(), original = "Rw2 Uw' [Fw, Bw] Lw Dw";
  expect(puzzle.algToTransformation(lowercaseWideMoves(original)).isIdentical(puzzle.algToTransformation(original))).toBe(true);
});
