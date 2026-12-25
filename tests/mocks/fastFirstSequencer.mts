import type { Test } from '@jest/test-result';
import type JestSequencer from '@jest/test-sequencer';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';

const { default: Sequencer } = createRequire(import.meta.url)('@jest/test-sequencer') as { default: typeof JestSequencer };

export default class FastFirstSequencer extends Sequencer {
  override async sort(tests: Test[]): Promise<Test[]> {
    const sizes = new Map(tests.map(test => [test.path, statSync(test.path).size]));
    // Give cold transformer startup headroom without excluding any file or setup time.
    return (await super.sort(tests)).sort((left, right) =>
      sizes.get(left.path)! - sizes.get(right.path)! || left.path.localeCompare(right.path));
  }
}
