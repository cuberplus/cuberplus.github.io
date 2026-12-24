/** @jest-environment node */
import { webcrypto } from 'node:crypto';
import type { Snapshot } from '../../src/sharing/snapshot';
const mockOAuth = jest.fn(), mockValidate = jest.fn(async (value: Snapshot) => {
  if (new Set(value.rows.map(row => row.solve.id)).size !== value.rows.length) throw new Error('Duplicate solve IDs in backup.');
  return value;
});
jest.mock('../../src/cloud/providers', () => ({ googleOAuth: async () => ({ initTokenClient: mockOAuth }) }));
jest.mock('../../src/sharing/snapshot', () => ({
  ...jest.requireActual('../../src/sharing/snapshot'), MAX_SHARE_BYTES: 1024 * 1024,
  validateSnapshot: (value: Snapshot) => mockValidate(value),
}));
type Catalog = { format: 'cuberplus-catalog-v1'; solves: Record<string, Snapshot['rows'][number]['solve']> };
type Manifest = {
  format: 'cuberplus-share-v2'; catalogs: { id: string; resourceKey?: string }[];
  rows: { solve: string; catalog: number; trimmed: string | null }[];
};
type Stored = { id: string; name: string; resourceKey: string; mimeType?: string; appProperties: Record<string, string>; public: boolean; data: Catalog | Manifest | Snapshot | string };
let drive: typeof import('../../src/sharing/drive'), request: jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>;
let files: Map<string, Stored>, sequence: number;
const json = (value: object, status = 200) => new Response(JSON.stringify(value), { status, headers: { ETag: '"current-revision"' } });
const fetchURL = (input: RequestInfo | URL) => input instanceof Request ? input.url : input.toString();
const selection = (first: number, count: number): Snapshot => ({
  format: 'cuberplus-share-v1', kind: count === 1 ? 'solve' : 'average', time: 12,
  rows: Array.from({ length: count }, (_, index) => ({
    number: first + index, time: 12, turns: 1, tps: 1, trimmed: null,
    solve: {
      version: 1, id: `shared-${index + 1}`, session: 'Shared', device: '', reason: '', timingBasis: 'host',
      createdAt: new Date(1700000000000 + (first + index) * 1000).toISOString(),
      scramble: 'R', startFacelets: 'fixture', duration: 12000, status: 'complete',
      moves: [{ move: "R'", elapsed: 0, hostTime: 0, localTimestamp: null, cubeTimestamp: null }],
    },
  })),
});
const catalogs = () => [...files.values()].filter(file => file.appProperties['cuberplusCatalog']);
beforeEach(() => {
  jest.resetModules(); jest.clearAllMocks(); files = new Map(); sequence = 0;
  Object.assign(globalThis, { __GOOGLE_CLIENT_ID__: 'public-client', __GOOGLE_DRIVE_API_KEY__: 'public-api-key' });
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://cuberplus.com' } });
  mockOAuth.mockImplementation((options: { callback: (response: object) => void }) => ({
    requestAccessToken: () => options.callback({ access_token: 'publisher-token', scope: 'https://www.googleapis.com/auth/drive.file', expires_in: 3600 }),
  }));
  request = jest.fn(async (address, init = {}) => {
    const url = new URL(fetchURL(address)), method = init.method ?? 'GET', id = url.pathname.match(/\/files\/([^/]+)/)?.[1];
    if (method === 'POST' && url.pathname.endsWith('/files')) {
      const file: Stored = { id: `file-${++sequence}`, resourceKey: 'resource-key', public: false, ...JSON.parse(init.body as string) };
      files.set(file.id, file); return json(file);
    }
    if (method === 'GET' && url.pathname.endsWith('/files')) {
      const query = url.searchParams.get('q')!;
      return json({ files: [...files.values()].filter(file => Object.keys(file.appProperties).some(key => query.includes(key))).map(({ id, name, resourceKey, mimeType, appProperties }) => ({ id, name, resourceKey, mimeType, appProperties })) });
    }
    const file = files.get(id!);
    if (!file) return json({}, 404);
    if (method === 'PATCH') { file.data = new Headers(init.headers).get('Content-Type')?.startsWith('text/plain') ? init.body as string : JSON.parse(init.body as string); return json({ id }); }
    if (method === 'POST' && url.pathname.endsWith('/permissions')) { file.public = true; return json({ id: 'public-permission' }); }
    if (method === 'DELETE') { files.delete(id!); return new Response(null, { status: 204 }); }
    if (url.searchParams.get('alt') === 'media') {
      const status = (init.headers as Record<string, string>)?.['Authorization'] || file.public ? 200 : 403;
      return typeof file.data === 'string' ? new Response(file.data, { status }) : json(file.data, status);
    }
    return json({ id, name: file.name, resourceKey: file.resourceKey });
  });
  globalThis.fetch = request;
  drive = jest.requireActual<typeof drive>('../../src/sharing/drive');
});
test('Blitz results publish as public Drive text files and appear in shared-data cleanup', async () => {
    await drive.connectSharing();
    const text = 'CuberPlus Blitz\n12.34s\nhttps://cuberplus.com';
    const result = await drive.publishText(text);
    expect(files.get(result.id)).toMatchObject({ data: text, public: true, appProperties: { cuberplusShare: 'v1' } });
    expect((await drive.listShares()).map(file => file.id)).toEqual([result.id]);
    await drive.deleteSharedData();
    expect(files.size).toBe(0);
  });
  test('failed Drive text publication removes the unfinished file', async () => {
    await drive.connectSharing();
    const normal = request.getMockImplementation()!;
    request.mockImplementation((url, init) => fetchURL(url).endsWith('/permissions') ? Promise.resolve(json({}, 403)) : normal(url, init));
    await expect(drive.publishText('Blitz result https://cuberplus.com')).rejects.toThrow();
    expect(files.size).toBe(0);
  });
test('overlapping ao1000 shares store 1001 solves, not 2000, and both resolve their original rows', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 1000));
  expect(first.title).toBe('Ao1000 - 12.000');
  const secondSelection = selection(2, 1000); secondSelection.rows[0].trimmed = 'best';
  const second = await drive.publishShare(secondSelection);
  expect(catalogs().map(file => Object.keys((file.data as Catalog).solves).length)).toEqual([1000, 1]);
  const manifests = [...files.values()].filter(file => file.appProperties['cuberplusShare']);
  expect(manifests).toHaveLength(2);
  expect((manifests[0].data as Manifest).rows.every(row => typeof row.solve === 'string')).toBe(true);
  expect(await drive.readShare(first)).toMatchObject({ rows: selection(1, 1000).rows.map(({ number, time, solve }) => ({ number, time, solve: { createdAt: solve.createdAt } })) });
  const read = await drive.readShare(second);
  expect(read.rows).toHaveLength(1000);
  expect(read.rows[0]).toMatchObject({ number: 2, trimmed: 'best', solve: { createdAt: secondSelection.rows[0].solve.createdAt } });
  await drive.deleteShare(first.id);
  expect(catalogs()).toHaveLength(2);
  expect((await drive.readShare(second)).rows).toHaveLength(1000);
});
test('repeated and concurrent publications reuse catalog data; edited versions preserve older results', async () => {
  await drive.connectSharing();
  const source = selection(1, 1);
  const [first, duplicate] = await Promise.all([drive.publishShare(source), drive.publishShare(source)]);
  expect(first.id).not.toBe(duplicate.id);
  expect(drive.shareUrl(first)).not.toBe(drive.shareUrl(duplicate));
  expect(catalogs()).toHaveLength(1);
  const edited = structuredClone(source); edited.rows[0].solve.penalty = 2000; edited.rows[0].time = 14;
  const second = await drive.publishShare(edited);
  expect(catalogs()).toHaveLength(2);
  expect((await drive.readShare(first)).rows[0].time).toBe(12);
  expect((await drive.readShare(second)).rows[0]).toMatchObject({ time: 14, solve: { penalty: 2000 } });
});
test('publishing uses separate file permission and verifies manifests and catalogs anonymously without credentials', async () => {
  await drive.connectSharing();
  const file = await drive.publishShare(selection(1, 1));
  expect(mockOAuth.mock.calls[0][0].scope).toBe('https://www.googleapis.com/auth/drive.file');
  const creates = request.mock.calls.filter(([url, init]) => fetchURL(url).endsWith('/files') && init?.method === 'POST');
  expect(creates.map(([, init]) => JSON.parse(init!.body as string).appProperties)).toEqual([{ cuberplusCatalog: 'v1' }, {
    cuberplusShare: 'v2', cuberplusTitle: 'Single - 12.000', cuberplusCount: '1',
  }]);
  expect(creates.every(([, init]) => !JSON.parse(init!.body as string).parents)).toBe(true);
  const anonymous = request.mock.calls.filter(([url]) => fetchURL(url).includes('key=public-api-key'));
  expect(anonymous).toHaveLength(2);
  expect(anonymous.every(([, init]) => init?.credentials === 'omit' && !(init.headers as Record<string, string>)['Authorization'])).toBe(true);
  expect(anonymous[0][1]?.headers).toEqual({ 'X-Goog-Drive-Resource-Keys': `${file.id}/resource-key` });
  expect(drive.shareUrl(file)).toBe(`https://cuberplus.com/share/?id=${file.id}&resourceKey=resource-key`);
  expect(request.mock.calls.map(([url]) => url).join(' ')).not.toContain('appDataFolder');
});
test('failed anonymous verification deletes the new link, retains reusable catalog data, and permits retry', async () => {
  await drive.connectSharing();
  const normal = request.getMockImplementation()!;
  request.mockImplementation((url, init) => fetchURL(url).includes('key=') ? Promise.resolve(json({}, 403)) : normal(url, init));
  await expect(drive.publishShare(selection(1, 1))).rejects.toThrow('unavailable');
  expect(files.size).toBe(1); expect(catalogs()).toHaveLength(1);
  request.mockImplementation(normal);
  await drive.publishShare(selection(1, 1));
  expect(catalogs()).toHaveLength(1);
});
test('cleanup failures identify the option that also removes orphan catalog files', async () => {
  await drive.connectSharing();
  const normal = request.getMockImplementation()!;
  request.mockImplementation((url, init) => init?.method === 'PATCH' || init?.method === 'DELETE' ? Promise.resolve(json({}, 403)) : normal(url, init));
  await expect(drive.publishShare(selection(1, 1))).rejects.toThrow('Options > Cloud backup > Shared solves > Delete all shared data');
});
test('signed-out reading preserves legacy links and rejects oversized, revoked, missing or changed data', async () => {
  request.mockResolvedValueOnce(json(selection(1, 1)));
  expect(await drive.readShare({ id: 'legacy-file' })).toEqual(selection(1, 1));
  expect(mockOAuth).not.toHaveBeenCalled();
  expect(request.mock.calls[0][1]).toMatchObject({ credentials: 'omit' });
  expect(request.mock.calls[0][1]?.headers).toBeUndefined();
  request.mockResolvedValueOnce(new Response('x'.repeat(1024 * 1024 + 1)));
  await expect(drive.readShare({ id: 'public-file' })).rejects.toThrow('too large');
  await expect(drive.readShare({ id: 'gone' })).rejects.toThrow('revoked');
  await expect(drive.readShare({ id: '../private' })).rejects.toThrow('Invalid');
  await drive.connectSharing();
  const file = await drive.publishShare(selection(1, 1));
  const catalog = catalogs()[0].data as Catalog;
  Object.values(catalog.solves)[0].duration = 99999;
  await expect(drive.readShare(file)).rejects.toThrow('changed');
});
test('management lists links, not catalogs, supports pagination, and explicitly deletes all public data', async () => {
  await drive.connectSharing();
  await drive.publishShare(selection(1, 1));
  const shares = await drive.listShares();
  expect(shares).toHaveLength(1); expect(shares[0].name).not.toContain('catalog');
  request.mockResolvedValueOnce(json({ files: [shares[0]], nextPageToken: 'next' })).mockResolvedValueOnce(json({ files: [] }));
  expect(await drive.listShares()).toEqual(shares);
  expect(request.mock.calls.at(-1)![0]).toContain('pageToken=next');
  await drive.deleteSharedData();
  expect(files.size).toBe(0);
  drive.disconnectSharing();
  await expect(drive.deleteShare('one')).rejects.toThrow('expired');
});
test('removing a link and solve compacts shared batches without changing remaining results', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 3));
  const second = await drive.publishShare(selection(2, 2));
  const before = await drive.readShare(second), original = catalogs()[0].id;
  files.get(second.id)!.name = 'Renamed.json.txt';
  await drive.deleteShareAndSolves(first.id);
  expect(files.has(first.id)).toBe(false);
  expect(files.has(original)).toBe(false);
  expect(catalogs()).toHaveLength(1);
  expect(Object.keys((catalogs()[0].data as Catalog).solves)).toHaveLength(2);
  expect(await drive.readShare(second)).toEqual(before);
  const rewrite = request.mock.calls.filter(([url, init]) => fetchURL(url).includes(`/files/${second.id}?uploadType=media`) && init?.method === 'PATCH').at(-1);
  expect(rewrite?.[1]?.headers).toMatchObject({ 'If-Match': '"current-revision"' });
});
test('cleanup also removes older orphaned batches and preserves independent legacy snapshots', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 1));
  const second = await drive.publishShare(selection(2, 1));
  const legacy: Stored = { id: 'legacy', name: 'Old.json', resourceKey: 'key', mimeType: 'application/json',
    appProperties: { cuberplusShare: 'v1' }, public: true, data: selection(3, 1) };
  files.set(legacy.id, legacy);
  await drive.deleteShare(first.id);
  expect(catalogs()).toHaveLength(2);
  await drive.deleteShareAndSolves(second.id);
  expect(catalogs()).toHaveLength(0);
  expect([...files.keys()]).toEqual(['legacy']);
  expect(await drive.readShare(legacy)).toEqual(legacy.data);
});
test('removing one of identical links preserves its recordings and serializes a later publication', async () => {
  await drive.connectSharing();
  const source = selection(1, 1);
  const first = await drive.publishShare(source), second = await drive.publishShare(source);
  const original = catalogs()[0].id;
  await drive.deleteShareAndSolves(first.id);
  expect(catalogs()[0].id).toBe(original);
  expect(await drive.readShare(second)).toEqual(source);
  const [, next] = await Promise.all([drive.deleteShareAndSolves(second.id), drive.publishShare(source)]);
  expect(files.has(original)).toBe(false);
  expect(catalogs()).toHaveLength(1);
  expect(await drive.readShare(next)).toEqual(source);
});
test('failed compaction leaves remaining links intact and cleanup can be retried after link deletion', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 3)), second = await drive.publishShare(selection(2, 2));
  const before = await drive.readShare(second), original = catalogs()[0].id;
  const normal = request.getMockImplementation()!;
  request.mockImplementation((url, init) => fetchURL(url).includes(`/files/${second.id}?uploadType=media`) && init?.method === 'PATCH'
    ? Promise.resolve(json({}, 412)) : normal(url, init));
  await expect(drive.deleteShareAndSolves(first.id)).rejects.toThrow('link was removed');
  expect(files.has(first.id)).toBe(false);
  expect(files.has(original)).toBe(true);
  expect(await drive.readShare(second)).toEqual(before);
  request.mockImplementation(normal);
  await drive.deleteShareAndSolves(first.id);
  expect(files.has(original)).toBe(false);
  expect(catalogs()).toHaveLength(1);
  expect(await drive.readShare(second)).toEqual(before);
});
test('cleanup stops on malformed remaining references rather than deleting their catalogs', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 1)), second = await drive.publishShare(selection(1, 1));
  (files.get(second.id)!.data as Manifest).rows[0].catalog = 999;
  await expect(drive.deleteShareAndSolves(first.id)).rejects.toThrow('Invalid shared solve references');
  expect(catalogs()).toHaveLength(1);
  expect(files.has(second.id)).toBe(true);
});
test('cleanup rejects malformed catalog IDs before removing any stored recordings', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 1)), second = await drive.publishShare(selection(1, 1));
  (files.get(second.id)!.data as Manifest).catalogs[0].id = '';
  await expect(drive.deleteShareAndSolves(first.id)).rejects.toThrow('Invalid shared solve references');
  expect(catalogs()).toHaveLength(1);
});
test('cleanup retains old batches when a newly added link still references them', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 3)), second = await drive.publishShare(selection(2, 2));
  const original = catalogs()[0].id, late = structuredClone(files.get(second.id)!);
  late.id = 'late-link';
  const normal = request.getMockImplementation()!;
  request.mockImplementation(async (url, init) => {
    const response = await normal(url, init);
    if (fetchURL(url).includes(`/files/${second.id}?uploadType=media`) && init?.method === 'PATCH') files.set(late.id, late);
    return response;
  });
  await expect(drive.deleteShareAndSolves(first.id)).rejects.toThrow('Shared links changed');
  expect(files.has(original)).toBe(true);
  expect((await drive.readShare(second)).rows).toHaveLength(2);
  expect((await drive.readShare(late)).rows).toHaveLength(2);
});
test('replacement catalogs are publicly readable before remaining manifests are changed', async () => {
  await drive.connectSharing();
  const first = await drive.publishShare(selection(1, 3)), second = await drive.publishShare(selection(2, 2));
  const before = await drive.readShare(second), original = catalogs()[0].id;
  const normal = request.getMockImplementation()!;
  request.mockImplementation((url, init) => {
    const address = new URL(fetchURL(url)), id = address.pathname.split('/').at(-1)!;
    return address.searchParams.has('key') && id !== original && files.get(id)?.appProperties['cuberplusCatalog']
      ? Promise.resolve(json({}, 403)) : normal(url, init);
  });
  await expect(drive.deleteShareAndSolves(first.id)).rejects.toThrow('unavailable');
  expect(files.has(original)).toBe(true);
  expect(await drive.readShare(second)).toEqual(before);
});
test('result titles use milliseconds, read legacy summaries, and keep unreadable links manageable', async () => {
  await drive.connectSharing();
  const single = selection(1, 1); single.time = 10.345;
  const current = await drive.publishShare(single);
  expect(current.title).toBe('Single - 10.345');
  const legacy = { ...selection(2, 5), time: 12.234 };
  files.set('legacy', { id: 'legacy', name: 'Old average.json', resourceKey: 'key',
    appProperties: { cuberplusShare: 'v1' }, public: true, data: legacy });
  files.set('broken', { id: 'broken', name: 'Unreadable.json', resourceKey: 'key',
    appProperties: { cuberplusShare: 'v1' }, public: true, data: 'invalid JSON' });
  request.mockClear();
  const listed = await drive.listShares(true);
  expect(listed).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: current.id, title: 'Single - 10.345', solveCount: 1 }),
    expect.objectContaining({ id: 'legacy', title: 'Ao5 - 12.234', solveCount: 5 }),
    expect.objectContaining({ id: 'broken', titleError: expect.any(String) }),
  ]));
  const reads = request.mock.calls.filter(([url]) => new URL(fetchURL(url)).searchParams.get('alt') === 'media');
  expect(reads.map(([url]) => new URL(fetchURL(url)).pathname.split('/').at(-1))).toEqual(['legacy', 'broken']);
});
