import type { TestResult } from '@jest/test-result';

module.exports = class TimeBudgetReporter {
  private failures: string[] = [];
  private files = 0;
  onTestResult(test: { path: string }, result: TestResult) {
    const elapsed = result.perfStats.end - result.perfStats.start;
    if (elapsed >= 5000) this.failures.push(`${test.path}: ${(elapsed / 1000).toFixed(3)}s`);
    // Reclaim disposed environments without paying for a full collection after every file.
    if (++this.files % 8 === 0) (globalThis as typeof globalThis & { gc?: () => void }).gc?.();
  }
  onRunComplete() {
    if (this.failures.length) console.info(`Test files must finish below 5s:\n${this.failures.join('\n')}`);
  }
  getLastError(): Error | undefined {
    return this.failures.length ? new Error(`Test files exceeded the 5s budget:\n${this.failures.join('\n')}`) : undefined;
  }
};
