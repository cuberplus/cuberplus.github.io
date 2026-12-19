import { expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { residentSolves, runDataTask } from '../../shared/workers/dataTasks';
import { markMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { CalculateWindowSize } from '../../smartcubeanalyzer/src/Helpers/CubeHelpers';

test('CSV workers prepare the selected session recent window while retaining other sessions for records and replay', async () => {
    const header = 'id,date,dnf,time,solving_method,session_name,step_0_name,step_0_time,step_0_recognition_time,step_0_execution_time,step_0_slice_turns,step_0_moves';
    const rows = ['Practice', 'Practice', 'Other'].map((session, i) => `${i},2026-01-0${i + 1} 12:00:00 UTC,false,12000,CFOP,${session},Cross,1000,200,800,4,"R U R' U'"`);
    const result = await runDataTask({ type: 'parse', csv: [header, ...rows].join('\r\n'), solveLimit: 1, sessions: ['Practice'] });
    if (!('solves' in result)) throw new Error('Expected parsed solves');
    expect(result.solves).toHaveLength(3);
    expect(result.solves[1].steps.some(step => !!step.moves)).toBe(true);
    expect([result.solves[0], result.solves[2]].every(solve => solve.steps.some(step => !!step.moves))).toBe(true);
});

test('CSV workers classify only the recent window while retaining all recordings for native replay', async () => {
    const csv = readFileSync(join('smartcubeanalyzer', 'public', 'demo', 'cfop-small.csv'), 'utf8');
    const recent = await runDataTask({ type: 'parse', csv, solveLimit: 2 });
    const all = await runDataTask({ type: 'parse', csv, solveLimit: 0 });
    if (!('solves' in recent) || !('solves' in all)) throw new Error('Expected parsed solves');
    expect(recent.solves).toHaveLength(467);
    expect(recent.solves.map(({ id, time, date, dnf }) => ({ id, time, date, dnf })))
        .toEqual(all.solves.map(({ id, time, date, dnf }) => ({ id, time, date, dnf })));
    const older = recent.solves.slice(0, -2);
    expect(older.every(solve => !solve.mistakeContext && !solve.mistakes && !!solve.recording?.solution && solve.steps.some(step => !!step.moves))).toBe(true);
    expect(recent.solves.slice(-2).filter(solve => !solve.isCorrupt && !solve.dnf).every(solve => !!solve.mistakeContext)).toBe(true);
    expect(all.solves.slice(0, -2).some(solve => solve.steps.some(step => !!step.moves))).toBe(true);
    expect(all.solves.filter(solve => !!solve.mistakeContext).length).toBeGreaterThan(2);
});

test('CSV workers read file previews with exactly the same result as text previews', async () => {
    const csv = readFileSync(join('smartcubeanalyzer', 'public', 'demo', 'cfop-small.csv'), 'utf8');
    const file = new File([csv], 'preview.csv', { type: 'text/csv' });
    const text = await runDataTask({ type: 'parse', csv, resident: true });
    const preview = await runDataTask({ type: 'parse', file, resident: true });
    expect(preview).toEqual(text);
});
test('resident previews defer scoring to chart preparation without changing its complete result', async () => {
    const csv = readFileSync(join('smartcubeanalyzer', 'public', 'demo', 'cfop-small.csv'), 'utf8');
    await runDataTask({ type: 'parse', csv, resident: true, solveLimit: 0 });
    const prepared = residentSolves;
    expect(prepared.every(solve => !solve.mistakeContext)).toBe(true);
    markMistakes(prepared, CalculateWindowSize(prepared.length));
    const original = await runDataTask({ type: 'parse', csv, solveLimit: 0 });
    expect(original).toEqual({ solves: prepared });
});

test('resident deletions wait for an in-flight load so deleted solves cannot return', async () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
    let finishRead!: (csv: string) => void, finishTask!: () => void;
    const text = new Promise<string>(resolve => { finishRead = resolve; });
    const completed = new Promise<void>(resolve => { finishTask = resolve; });
    const file = new File([], 'pending.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => text });
    const worker: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: { taskId?: number; result?: object }): void } = {
        onmessage: null,
        postMessage(message) { if (message.taskId === 991 && message.result) finishTask(); }
    };
    Object.defineProperty(globalThis, 'self', { value: worker, configurable: true });
    try {
        await import('../../shared/workers/dataWorker');
        worker.onmessage?.(new MessageEvent('message', { data: { type: 'parse', taskId: 991, file, resident: true } }));
        await Promise.resolve();
        worker.onmessage?.(new MessageEvent('message', { data: { type: 'remove', ids: ['cubeast:deleted'] } }));
        finishRead('id,date,dnf,time,solving_method\ncubeast:deleted,2026-01-01 12:00:00 UTC,false,12000,CFOP\ncubeast:kept,2026-01-02 12:00:00 UTC,false,13000,CFOP');
        await completed;
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(residentSolves.map(solve => solve.id)).toEqual(['cubeast:kept']);
    } finally {
        if (previous) Object.defineProperty(globalThis, 'self', previous);
        else Reflect.deleteProperty(globalThis, 'self');
    }
});
