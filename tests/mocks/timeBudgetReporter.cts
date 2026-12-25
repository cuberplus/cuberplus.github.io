import type { TestResult } from '@jest/test-result';

module.exports = class TimeBudgetReporter {
  private slowFiles: string[] = [];
  private files = 0;
  onTestResult(test: { path: string }, result: TestResult) {
    const elapsed = result.perfStats.end - result.perfStats.start;
    if (elapsed >= 5000) this.slowFiles.push(`${test.path}: ${(elapsed / 1000).toFixed(3)}s`);
    // Reclaim disposed environments without paying for a full collection after every file.
    if (++this.files % 8 === 0) (globalThis as typeof globalThis & { gc?: () => void }).gc?.();
  }
  onRunComplete() {
    if (this.slowFiles.length) console.info(`Test files above the advisory 5s target:\n${this.slowFiles.join('\n')}`);
  }
  getLastError(): Error | undefined {
    return undefined;
  }
};
