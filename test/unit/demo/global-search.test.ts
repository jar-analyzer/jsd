import test from 'node:test';
import assert from 'node:assert/strict';
import { describeClasses } from '../../../docs/class-index.js';
import { searchBatch, searchLines, SourceSearch } from '../../../docs/source-search.js';
import { Workspace } from '../../../docs/workspace.js';
import { decompileClassSetDetailed, parseClass } from '../../../src/index.js';
import { classBytes } from '../../support/class-builder.js';

const client = (decompile = decompileClassSetDetailed) => ({
  async runBatches(action: string, batches: Iterable<any>, update: (value: any) => void) {
    assert.equal(action, 'search');
    for (const batch of batches) update(searchBatch(batch, decompile));
  },
});

test('global results preserve line numbers, exact spelling and multiple hits per line', () => {
  const source = 'A.b\n\n  A.b a.b $A.b Axb\nA.B';
  const result = searchLines(source, 'a.b', { wholeWord: true }, 4);
  assert.deepEqual(result, {
    limited: false,
    hits: [
      { line: 1, before: '', text: 'A.b', after: '' },
      { line: 3, before: '', text: 'A.b', after: ' a.b $A.b Axb' },
      { line: 3, before: 'A.b ', text: 'a.b', after: ' $A.b Axb' },
      { line: 4, before: '', text: 'A.B', after: '' },
    ],
  });
  assert.equal(searchLines(source, 'a.b', { matchCase: true }, 10).hits.length, 1);
});

test('search covers unopened nested classes once and leaves tabs and selection alone', async () => {
  const state = new Workspace();
  state.replace(
    describeClasses(
      [
        ['a.jar', new Uint8Array()],
        ['a.jar/A.class', classBytes('A', [])],
        ['a.jar/A$B.class', classBytes('A$B', [{ name: 'nestedMatch', code: [4, 172] }], 'A')],
        ['Else.class', classBytes('Else', [])],
        ['Bad.class', new Uint8Array([1])],
      ],
      parseClass,
    ),
  );
  const current = await state.select('Else.class', async (files: any) =>
    decompileClassSetDetailed(new Map(files)),
  );
  const search = new SourceSearch(state);
  const calls: string[][] = [];
  const runner = client((files) => {
    calls.push([...files.keys()]);
    return decompileClassSetDetailed(files);
  });
  const matches: string[] = [];
  const stats = await search.run(runner, 'nestedMatch', {}, (_p: any, batch: any[]) => {
    for (const result of batch) if (result.hits.length) matches.push(result.path);
  });
  assert.deepEqual(stats, {
    total: 3,
    scanned: 3,
    count: 1,
    partial: 0,
    skipped: 1,
    limited: false,
  });
  assert.deepEqual(matches, ['a.jar/A.class']);
  assert.deepEqual(calls, [['a.jar/A.class', 'a.jar/A$B.class'], ['Bad.class']]);
  assert.equal(state.current, current);
  assert.deepEqual(state.tabs, ['Else.class']);
  calls.length = 0;
  await search.run(runner, 'other', {}, () => {});
  assert.deepEqual(calls, [['Bad.class']]);
});

test('global search keeps scanning past failures and reports partial and truncated results', () => {
  const result = searchBatch(
    {
      query: 'x',
      options: {},
      remaining: 1,
      cacheSpace: 0,
      jobs: [
        { path: 'error.class', files: [] },
        { path: 'partial.class', cached: { source: 'x', status: 'partial' } },
        { path: 'more.class', cached: { source: 'x', status: 'success' } },
        { path: 'last.class', files: [] },
      ],
    },
    () => {
      throw new Error('invalid');
    },
  );
  assert.equal(result.length, 3);
  assert.equal(result[0].skipped, true);
  assert.equal(result[1].partial, true);
  assert.equal(result[1].limited, false);
  assert.equal(result[2].limited, true);
  assert.deepEqual(result[2].hits, []);
});

test('adding a class invalidates stale search batches and source family caches', async () => {
  const state = new Workspace();
  state.replace(
    Array.from({ length: 22 }, (_, i) => [
      'X' + i + '.class',
      new Uint8Array([i]),
      { name: 'X' + i },
    ]),
  );
  await state.select('X0.class', async () => ({ sources: [{ name: 'X0', source: 'x' }] }));
  const search = new SourceSearch(state);
  const runner = {
    async runBatches(_: string, batches: Iterable<any>, update: (value: any) => void) {
      const iterator = batches[Symbol.iterator]();
      assert.equal(iterator.next().value.jobs.length, 16);
      state.add([['X0$Inner.class', new Uint8Array([1]), { name: 'X0$Inner', enclosing: 'X0' }]]);
      update([{ path: 'X0.class', hits: [{}] }]);
      assert.equal(iterator.next().done, true);
    },
  };
  const result = await search.run(runner, 'x', {}, () => assert.fail('stale search results'));
  assert.equal(result.scanned, 0);
  assert.equal(state.cache.has('X0.class'), false);
  assert.equal(state.families.get('X0.class').length, 2);
});

test('global search caps all batches together and stops at the first extra hit', async () => {
  const state = new Workspace();
  state.replace(Array.from({ length: 40 }, (_, i) => [i + '.class', new Uint8Array([i])]));
  for (const path of state.files.keys())
    state.cache.set(path, { source: 'x'.repeat(50), status: 'success' });
  const progress: number[] = [];
  const result = await new SourceSearch(state).run(client(), 'x', {}, (stats: any) =>
    progress.push(stats.count),
  );
  assert.deepEqual(progress, [800, 1000]);
  assert.equal(result.limited, true);
  assert.equal(result.scanned, 21);
});

test('expanding an archive reuses unchanged source groups and invalidates changed ones', async () => {
  const state = new Workspace();
  state.replace(
    describeClasses(
      [
        ['A.class', classBytes('A', [])],
        ['B.class', classBytes('B', [])],
        ['lib.jar', new Uint8Array([1])],
      ],
      parseClass,
    ),
  );
  const original = new SourceSearch(state);
  await original.run(client(), 'class', {}, () => {});
  await state.expandArchive('lib.jar', async () => [
    ['B.class', classBytes('B', []), { name: 'B' }],
  ]);
  state.add([
    ['A$Nested.class', classBytes('A$Nested', [], 'A'), { name: 'A$Nested', enclosing: 'A' }],
  ]);
  const next = new SourceSearch(state, original);
  const calls: string[][] = [];
  const result = await next.run(
    client((files) => {
      calls.push([...files.keys()]);
      return decompileClassSetDetailed(files);
    }),
    'Nested',
    {},
    () => {},
  );
  assert.deepEqual(calls, [['A.class', 'A$Nested.class'], ['lib.jar/B.class']]);
  assert.equal(result.count, 1);
  assert.equal(result.scanned, 3);
});

test('source scope filters packages and dependencies before sending jobs to the worker', async () => {
  const state = new Workspace();
  const entries = [
    ['A.class', 'org/demo/A'],
    ['p/B.class', 'org/demos/B'],
    ['BOOT-INF/lib/util.jar/org/demo/C.class', 'org/demo/C'],
    ['BOOT-INF/classes/org/demo/model/D.class', 'org/demo/model/D'],
  ];
  state.replace(entries.map(([path, name]) => [path, new Uint8Array(), { name }]));
  const seen: string[] = [];
  const runner = client((files) => {
    seen.push(...files.keys());
    return { status: 'success', sources: [{ name: 'C', source: 'x' }], diagnostics: [] };
  });
  const search = new SourceSearch(state);
  const scoped = await search.run(
    runner,
    'x',
    { scope: 'org.demo', excludeLibraries: true },
    () => {},
  );
  assert.equal(scoped.total, 2);
  assert.deepEqual(seen, [entries[0][0], entries[3][0]]);
  const extra = await search.run(runner, 'x', { scope: 'p/B.class, util.jar/' }, () => {});
  assert.equal(extra.count, 2);
  assert.deepEqual(seen.slice(2), [entries[1][0], entries[2][0]]);
  const empty = await search.run(runner, 'x', { scope: 'missing.package' }, () =>
    assert.fail('empty scope'),
  );
  assert.equal(empty.total, 0);
});

test('a custom match limit applies across batches with exact end detection', async () => {
  const state = new Workspace();
  state.replace(Array.from({ length: 42 }, (_, i) => [i + '.class', new Uint8Array()]));
  for (const path of state.files.keys())
    state.cache.set(path, { source: 'x'.repeat(50), status: 'success' });
  const search = new SourceSearch(state);
  for (const limit of [1, 1001, 2001, 2100, 3000]) {
    const result = await search.run(client(), 'x', { limit }, () => {});
    assert.equal(result.count, Math.min(limit, 2100));
    assert.equal(result.limited, limit < 2100);
  }
});
