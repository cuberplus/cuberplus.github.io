import { basename } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export function reportFileTiming(file: string) {
  after(() => {
    const elapsed = process.uptime() * 1000, name = basename(fileURLToPath(file));
    console.info(`[test file] ${name}: ${(elapsed / 1000).toFixed(3)}s`);
    if (elapsed >= 5000) console.info(`${name} is above the advisory 5s target (${(elapsed / 1000).toFixed(3)}s); timing does not block validation.`);
  });
}
