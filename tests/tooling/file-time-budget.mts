import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export function enforceFileBudget(file: string) {
  after(() => {
    const elapsed = process.uptime() * 1000, name = basename(fileURLToPath(file));
    console.info(`[test file] ${name}: ${(elapsed / 1000).toFixed(3)}s`);
    assert.ok(elapsed < 5000, `${name} exceeded the 5s test-file budget (${(elapsed / 1000).toFixed(3)}s).`);
  });
}
