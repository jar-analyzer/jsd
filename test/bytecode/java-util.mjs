import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decompileClassSetDetailed } from '../../dist/jsd.min.js';
import { root } from '../support/paths.mjs';
import { run } from '../support/process.mjs';
import { assertGeneratedSources } from '../support/roundtrip-checks.mjs';

const completeClasses = [
  'AbstractCollection',
  'AbstractList',
  'AbstractMap',
  'AbstractQueue',
  'AbstractSet',
  'ArrayDeque',
  'ArrayList',
  'ArrayPrefixHelpers',
  'Arrays',
  'ArraysParallelSortHelpers',
  'ComparableTimSort',
  'EnumMap',
  'Formatter',
  'HashMap',
  'HashSet',
  'Hashtable',
  'IdentityHashMap',
  'ImmutableCollections',
  'Map',
  'OptionalDouble',
  'OptionalInt',
  'OptionalLong',
  'PriorityQueue',
  'ResourceBundle',
  'ReverseOrderDequeView',
  'ReverseOrderListView',
  'ReverseOrderSortedMapView',
  'ReverseOrderSortedSetView',
  'SequencedCollection',
  'ServiceLoader',
  'SortedSet',
  'Stack',
  'TimSort',
  'TreeSet',
  'Vector',
  'WeakHashMap',
];

const targets = [
  ['AbstractSequentialList', 'addAll', '(ILjava/util/Collection;)Z'],
  ['Calendar', 'setFieldsComputed', '(I)V'],
  ['Collections', 'replaceAll', '(Ljava/util/List;Ljava/lang/Object;Ljava/lang/Object;)Z'],
  ['Currency', 'initStatic', '()V'],
  ['TimerThread', 'mainLoop', '()V'],
  [
    'TreeMap',
    'computeIfAbsent',
    '(Ljava/lang/Object;Ljava/util/function/Function;)Ljava/lang/Object;',
  ],
  ['TreeMap', 'compute', '(Ljava/lang/Object;Ljava/util/function/BiFunction;)Ljava/lang/Object;'],
  [
    'TreeMap',
    'merge',
    '(Ljava/lang/Object;Ljava/lang/Object;Ljava/util/function/BiFunction;)Ljava/lang/Object;',
  ],
  ['TreeMap', 'put', '(Ljava/lang/Object;Ljava/lang/Object;Z)Ljava/lang/Object;'],
];
const runtimeClasses = [
  'OptionalInt',
  'OptionalLong',
  'OptionalDouble',
  'AbstractCollection',
  'ArrayDeque',
  'TimSort',
  'ComparableTimSort',
  'ArraysParallelSortHelpers',
  'ArrayPrefixHelpers',
];

function probe(owner, patch) {
  const result = spawnSync(
    'java',
    [
      '-Xmx256m',
      '-Djava.util.concurrent.ForkJoinPool.common.parallelism=2',
      ...(patch ? ['--patch-module', 'java.base=' + patch] : []),
      '-cp',
      'probe',
      'RuntimeChecks',
      owner,
      patch ? 'file' : 'jrt',
    ],
    { cwd: work, encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' },
  );
  const label = owner + (patch ? ' (recompiled)' : ' (original)');
  assert.equal(result.status, 0, label + ': ' + (result.error ?? result.stderr));
  assert.ok(result.stdout.trim(), label + ': no output');
  return result.stdout;
}

const work = mkdtempSync(join(tmpdir(), 'jsd-java-util-'));
try {
  assert.equal(new Set(completeClasses).size, 36);
  const methodOwners = new Set(targets.map(([owner]) => owner));
  const names = new Set([...methodOwners, ...completeClasses]);
  run('java', [join(root, 'test/bytecode/fixtures/RuntimeClasses.java'), ...names], {
    cwd: work,
    timeout: 30000,
    killSignal: 'SIGKILL',
  });
  const files = readdirSync(work)
    .filter((path) => path.endsWith('.class'))
    .sort()
    .map((path) => [path, readFileSync(join(work, path))]);
  const family = (name) =>
    files.filter(([path]) => path === name + '.class' || path.startsWith(name + '$'));
  const report = decompileClassSetDetailed(new Map([...methodOwners].flatMap(family)), {
    methodLocations: true,
  });
  assert.equal(report.status, 'success', JSON.stringify(report.diagnostics));
  for (const [owner, name, descriptor] of targets) {
    const id = owner + '.' + name + descriptor;
    const source = report.sources.find((s) => s.name === 'java/util/' + owner);
    assert.ok(source, id);
    const method = source.methodLocations.find(
      (m) => m.owner === source.name && m.name === name && m.descriptor === descriptor,
    );
    assert.ok(method, id);
    assert.equal(source.source.slice(method.offset, method.offset + method.length), name, id);
    console.log('PASS java.util.' + id);
  }
  const sourceDir = join('src', 'java', 'util');
  mkdirSync(join(work, sourceDir), { recursive: true });
  const sources = [];
  for (const owner of completeClasses) {
    const inputs = new Map(family(owner));
    assert.ok(inputs.has(owner + '.class'), owner + ': missing runtime class');
    const result = decompileClassSetDetailed(inputs);
    assert.equal(result.status, 'success', JSON.stringify(result.diagnostics));
    assertGeneratedSources(result.sources);
    assert.deepEqual(
      result.sources.map((source) => source.name),
      ['java/util/' + owner],
    );
    const path = join(sourceDir, owner + '.java');
    writeFileSync(join(work, path), result.sources[0].source);
    sources.push(path);
  }
  run(
    'javac',
    ['--patch-module', 'java.base=src', '-encoding', 'UTF-8', '-d', 'classes', ...sources],
    { cwd: work, timeout: 120000, killSignal: 'SIGKILL' },
  );
  const classDir = join(work, 'classes', 'java', 'util');
  const compiled = new Set(readdirSync(classDir));
  for (const owner of completeClasses) assert.ok(compiled.has(owner + '.class'), owner);
  console.log('PASS java.util full-source compilation (' + sources.length + ' classes)');
  run('javac', ['-d', 'probe', join(root, 'test/bytecode/fixtures/RuntimeChecks.java')], {
    cwd: work,
    timeout: 30000,
  });
  const errors = [];
  for (const owner of runtimeClasses) {
    const patch = join('patches', owner);
    const dir = join(work, patch, 'java', 'util');
    mkdirSync(dir, { recursive: true });
    for (const file of compiled) {
      if (file === owner + '.class' || (file.startsWith(owner + '$') && file.endsWith('.class')))
        copyFileSync(join(classDir, file), join(dir, file));
    }
    const patched = new Set(readdirSync(dir));
    for (const [file] of family(owner)) assert.ok(patched.has(file), file + ': missing patch');
    try {
      const original = probe(owner);
      const recovered = probe(owner, patch);
      if (original !== recovered) {
        let offset = 0;
        while (original[offset] === recovered[offset]) offset++;
        assert.fail(
          owner +
            ': runtime output changed at ' +
            offset +
            ', expected ' +
            JSON.stringify(original.slice(offset, offset + 48)) +
            ', got ' +
            JSON.stringify(recovered.slice(offset, offset + 48)),
        );
      }
      console.log('PASS java.util.' + owner + ' runtime');
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'java.util runtime mismatches');
} finally {
  rmSync(work, { recursive: true, force: true });
}
