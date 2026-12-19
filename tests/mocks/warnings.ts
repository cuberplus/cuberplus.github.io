import { format } from 'node:util';
import { emitWarning } from 'node:process';
import type { Solve, TimerEngine } from '../../timer/src/Core/engine';

interface TimerDiagnostic {
  reason: string;
  phase: TimerEngine['phase'];
  dnfReason: NonNullable<Solve['dnfReason']>;
  invalidateResult?: boolean;
}
type Diagnostic = TimerDiagnostic | readonly [message: string, ...details: unknown[]];
type CapturedDiagnostics = { warn: readonly (readonly unknown[])[]; error: readonly (readonly unknown[])[] };
const messages: { level: 'warn' | 'error'; args: readonly unknown[] }[] = [];
let expecting = false;

for (const level of ['warn', 'error'] as const) {
  const report = console[level].bind(console);
  Object.defineProperty(console, level, {
    configurable: false, writable: false,
    value: (...args: readonly unknown[]) => {
      messages.push({ level, args });
      report(...args);
      if (!expecting) {
        const failure = new Error(`Unexpected console warnings/errors:\n${format(...args)}`);
        emitWarning(failure);
        throw failure;
      }
    },
  });
}
Object.defineProperty(globalThis, 'console', { configurable: false, writable: false, value: console });

export async function expectDiagnostics(
  expected: { warn?: readonly Diagnostic[]; error?: readonly Diagnostic[] },
  action: () => void | Promise<void>,
): Promise<CapturedDiagnostics> {
  if (expecting) throw new Error('Expected diagnostic scopes cannot be nested.');
  const start = messages.length;
  expecting = true;
  try {
    await action();
    const captured = {
      warn: messages.slice(start).filter(entry => entry.level === 'warn').map(entry => entry.args),
      error: messages.slice(start).filter(entry => entry.level === 'error').map(entry => entry.args),
    };
    for (const level of ['warn', 'error'] as const) {
      const entries = expected[level] ?? [];
      expect(captured[level]).toHaveLength(entries.length);
      entries.forEach((entry, index) => {
        const call = captured[level][index]!;
        if (!('reason' in entry)) {
          expect(call).toEqual(entry);
          return;
        }
        const { reason, ...context } = entry;
        expect(call).toEqual([`[Timer diagnostics] ${reason}`, expect.any(String)]);
        const payload: unknown = typeof call[1] === 'string' ? JSON.parse(call[1]) : null;
        expect(payload).toMatchObject(context);
      });
    }
    messages.splice(start);
    return captured;
  } finally { expecting = false; }
}

function failOnUnexpectedMessages() {
  const unexpected = messages.splice(0);
  if (unexpected.length) throw new Error(`Unexpected console warnings/errors:\n${unexpected.map(entry => format(...entry.args)).join('\n')}`);
}

afterEach(failOnUnexpectedMessages);

afterAll(failOnUnexpectedMessages);
