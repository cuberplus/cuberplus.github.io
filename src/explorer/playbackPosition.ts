import type { AlgIndexer, ExperimentalLeafIndex, ExperimentalMillisecondTimestamp, TwistyPlayer } from 'cubing/twisty';
import type { ExplorerSnapshot } from './solverTypes';

export interface PlaybackPosition { index: number; fraction: number }
export function capturePlaybackPosition(indexer: AlgIndexer, timestamp: ExperimentalMillisecondTimestamp, atEnd: boolean): PlaybackPosition {
  if (atEnd) return { index: indexer.numAnimatedLeaves(), fraction: 0 };
  const index = indexer.timestampToIndex(timestamp), duration = indexer.moveDuration(index);
  return { index, fraction: duration ? Math.max(0, Math.min(1, (timestamp - indexer.indexToMoveStartTimestamp(index)) / duration)) : 0 };
}
export function restorePlaybackPosition(indexer: AlgIndexer, position: PlaybackPosition): ExperimentalMillisecondTimestamp {
  if (position.index >= indexer.numAnimatedLeaves()) return indexer.algDuration() as number as ExperimentalMillisecondTimestamp;
  const index = position.index as ExperimentalLeafIndex;
  return (indexer.indexToMoveStartTimestamp(index) + indexer.moveDuration(index) * position.fraction) as ExperimentalMillisecondTimestamp;
}

export async function snapshotPlayback(player: TwistyPlayer, setup: string, moves: string): Promise<ExplorerSnapshot> {
  player.pause();
  const indexer = await player.experimentalModel.indexer.get(), count = indexer.numAnimatedLeaves();
  player.timestamp = restorePlaybackPosition(indexer, { index: count, fraction: 0 });
  return { setup, moves, count };
}
