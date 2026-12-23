/** @jest-environment node */
import { Alg, Move } from 'cubing/alg';
import { puzzles } from 'cubing/puzzles';
import { mirrorAlgorithm, reverseAlgorithm, rotateAlgorithm, rotationMoves } from '../../src/explorer/algorithmOperations';
import { lowercaseWideMoves } from '../../shared/cube/notation';

test('left/right mirroring handles faces, slices, wide turns and rotations', () => {
  expect(mirrorAlgorithm(new Alg("R U R' U'")).toString()).toBe("L' U' L U");
  expect(mirrorAlgorithm(new Alg('R L U D F B M E S x y z')).toString()).toBe("L' R' U' D' F' B' M E' S' x y' z'");
  const alg = new Alg("2-3Rw r2' Lw [R U, [F: M E' S]] x y z");
  expect(mirrorAlgorithm(mirrorAlgorithm(alg)).isIdentical(new Alg(lowercaseWideMoves(alg.toString())))).toBe(true);
});

test.each(["R U2 R' F", '(R U)3 (F B)2\'', '[R U, F D]', '[R: [U, F]]', 'R // keep this comment\nU'])(
  'reversing %s keeps turn directions, including nested notation and comments', source => {
    const moves = (alg: Alg) => Array.from(alg.expand().childAlgNodes()).filter((node): node is Move => node instanceof Move).map(move => move.toString());
    const alg = new Alg(source), result = new Alg(reverseAlgorithm(alg).toString());
    expect(moves(result)).toEqual(moves(alg).reverse());
    expect(moves(reverseAlgorithm(result))).toEqual(moves(alg));
  },
);

test.each(rotationMoves)('rotation %s rewrites all cube move families without changing the conjugated effect', async axis => {
  const puzzle = await puzzles['3x3x3'].kpuzzle();
  const alg = new Alg("[R U' F2, D L B] M E S r Uw Lw x y z");
  const rotated = rotateAlgorithm(alg, axis);
  expect(puzzle.algToTransformation(rotated).isIdentical(puzzle.algToTransformation(new Alg(`[${axis}: ${alg.toString()}]`)))).toBe(true);
  expect(rotateAlgorithm(rotateAlgorithm(rotateAlgorithm(rotated, axis), axis), axis).isIdentical(new Alg(lowercaseWideMoves(alg.toString())))).toBe(true);
});

test('repetition counts remain compact rather than expanding during edits', () => {
  const alg = new Alg("(R U R' U')100000000");
  expect(mirrorAlgorithm(alg).toString()).toBe("(L' U' L U)100000000");
  expect(reverseAlgorithm(alg).toString()).toBe("(U' R' U R)100000000");
  expect(rotateAlgorithm(alg, 'x').toString()).toBe("(R F R' F')100000000");
});
