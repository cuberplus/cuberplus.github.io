/** @jest-environment node */
import { Alg } from 'cubing/alg';
import { puzzles } from 'cubing/puzzles';
import { TreeAlgIndexer, type ExperimentalLeafIndex, type ExperimentalMillisecondTimestamp, type TwistyPlayer } from 'cubing/twisty';
import { capturePlaybackPosition, restorePlaybackPosition, snapshotPlayback } from '../../src/explorer/playbackPosition';

const puzzle = puzzles['3x3x3'].kpuzzle();
test('editing keeps the same move and fractional progress even when preceding move durations change', async () => {
  const before = new TreeAlgIndexer(await puzzle, new Alg('R2 U F'));
  const index = 1 as ExperimentalLeafIndex;
  const timestamp = (before.indexToMoveStartTimestamp(index) + before.moveDuration(index) / 2) as ExperimentalMillisecondTimestamp;
  const saved = capturePlaybackPosition(before, timestamp, false);
  const after = new TreeAlgIndexer(await puzzle, new Alg('F U R2'));
  expect(capturePlaybackPosition(after, restorePlaybackPosition(after, saved), false)).toEqual(saved);
  expect(saved).toEqual({ index: 1, fraction: .5 });
});
test('an old end remains at the same move boundary when the new sequence is longer', async () => {
  const before = new TreeAlgIndexer(await puzzle, new Alg('R U'));
  const saved = capturePlaybackPosition(before, before.algDuration() as number as ExperimentalMillisecondTimestamp, true);
  const after = new TreeAlgIndexer(await puzzle, new Alg('R U F B'));
  expect(restorePlaybackPosition(after, saved)).toBe(after.indexToMoveStartTimestamp(2 as ExperimentalLeafIndex));
});
test.each(['R', ''])('shortening to "%s" clamps the previous playback position to the new end', async source => {
  const after = new TreeAlgIndexer(await puzzle, new Alg(source));
  expect(restorePlaybackPosition(after, { index: 3, fraction: .5 })).toBe(after.algDuration());
});

test('solving at a paused position snapshots all moves and jumps to their end', async () => {
  const indexer = new TreeAlgIndexer(await puzzle, new Alg('(R U)2 F'));
  const timestamp = indexer.indexToMoveStartTimestamp(2 as ExperimentalLeafIndex);
  const player = { pause: jest.fn(), timestamp, experimentalModel: {
    indexer: { get: async () => indexer }, detailedTimelineInfo: { get: async () => ({ timestamp, atEnd: false }) },
  } } as unknown as TwistyPlayer;
  expect(await snapshotPlayback(player, 'B', '(R U)2 F')).toEqual({ setup: 'B', moves: '(R U)2 F', count: 5 });
  expect(player.timestamp).toBe(indexer.algDuration());
  expect(player.pause).toHaveBeenCalled();
});

test('a solver snapshot at the end preserves existing notation comments', async () => {
  const moves = "R // recorded solve\nU", indexer = new TreeAlgIndexer(await puzzle, new Alg(moves));
  const timestamp = indexer.algDuration();
  const player = { pause: jest.fn(), timestamp, experimentalModel: {
    indexer: { get: async () => indexer }, detailedTimelineInfo: { get: async () => ({ timestamp, atEnd: true }) },
  } } as unknown as TwistyPlayer;
  expect(await snapshotPlayback(player, '', moves)).toEqual({ setup: '', moves, count: 2 });
});

test.each(['[R, U]', '[R: U F]', "(R U)3'", '[R, [F, U]]', 'R . U F'])('solving %s from mid-playback uses its full ending state', async moves => {
  const indexer = new TreeAlgIndexer(await puzzle, new Alg(moves)), index = 3 as ExperimentalLeafIndex;
  const timestamp = indexer.indexToMoveStartTimestamp(index);
  const player = { pause: jest.fn(), timestamp, experimentalModel: {
    indexer: { get: async () => indexer }, detailedTimelineInfo: { get: async () => ({ timestamp, atEnd: false }) },
  } } as unknown as TwistyPlayer;
  const snapshot = await snapshotPlayback(player, '', moves);
  expect(snapshot.count).toBe(indexer.numAnimatedLeaves());
  expect(player.timestamp).toBe(indexer.algDuration());
  expect((await puzzle).defaultPattern().applyAlg(snapshot.moves).isIdentical(indexer.patternAtIndex(snapshot.count as ExperimentalLeafIndex))).toBe(true);
});

test('solving after a huge repeated sequence stays compact without expanding its moves', async () => {
  const moves = '(R U)100000000', indexer = new TreeAlgIndexer(await puzzle, new Alg(moves));
  const timestamp = indexer.indexToMoveStartTimestamp(100000001 as ExperimentalLeafIndex);
  const player = { pause: jest.fn(), timestamp, experimentalModel: {
    indexer: { get: async () => indexer }, detailedTimelineInfo: { get: async () => ({ timestamp, atEnd: false }) },
  } } as unknown as TwistyPlayer;
  const snapshot = await snapshotPlayback(player, '', moves);
  expect(snapshot.moves).toBe(moves);
  expect(snapshot.count).toBe(200000000);
  expect(player.timestamp).toBe(indexer.algDuration());
});
