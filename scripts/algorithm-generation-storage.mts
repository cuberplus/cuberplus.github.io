import { writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { EOL } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';

export function prepareGenerationWrite<Value>(file: URL, value: Value): URL {
  const temporary = new URL(file.href + '.tmp'), serialized = JSON.stringify(value);
  if (serialized === undefined) throw new Error('Generation output must be JSON serializable.');
  const json = serialized + EOL;
  writeFileSync(temporary, file.pathname.endsWith('.gz') ? gzipSync(json, { level: 1 }) : json);
  return temporary;
}

export async function writeGeneration<Value>(file: URL, value: Value): Promise<void> {
  const temporary = prepareGenerationWrite(file, value);
  for (let attempt = 0; ; attempt++) {
    try { await rename(temporary, file); return; }
    catch (failure) {
      const code = (failure as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '') || attempt >= 49) throw failure;
      await delay(Math.min(200, 20 * (attempt + 1)));
    }
  }
}
