import test from 'node:test';
import assert from 'node:assert/strict';
import { decompileClassFile, decompileClassSetDetailed } from '../../../src/index.js';
import { classBytes } from '../../support/class-builder.js';

test('method locations identify overloads and nested members without debug information', () => {
  const methods = [
    { name: 'value', descriptor: '(I)I', code: [0x1a, 0xac] },
    { name: 'value', descriptor: '(Ljava/lang/String;JZ)I', code: [4, 0xac] },
  ];
  const files = new Map([
    ['p/Owner.class', classBytes('p/Owner', methods)],
    ['p/Owner$Nested.class', classBytes('p/Owner$Nested', methods, 'p/Owner')],
    ['p/Owner$Nested$Leaf.class', classBytes('p/Owner$Nested$Leaf', methods, 'p/Owner$Nested')],
    ['p/Owner$Second.class', classBytes('p/Owner$Second', methods, 'p/Owner')],
  ]);
  const options = {
    banner: 'value(int) 🚀\nvalue(String)',
    javaFormat: { lineWidth: 24, indentSize: 2 },
  };
  const plain = decompileClassSetDetailed(files, options);
  const report = decompileClassSetDetailed(files, { ...options, methodLocations: true });
  const output = report.sources[0];
  assert.equal(report.status, 'success');
  assert.equal(plain.sources[0].methodLocations, undefined);
  assert.equal(output.source, plain.sources[0].source);
  const locations = output.methodLocations!;
  assert.equal(locations.length, 8);
  assert.equal(new Set(locations.map((location) => location.offset)).size, 8);
  const wanted = [...output.source.matchAll(/\bvalue\s*\(/g)].slice(2).map((match) => match.index);
  assert.deepEqual(
    locations.map((location) => location.offset),
    wanted,
  );
  for (const path of files.keys()) {
    const owner = path.slice(0, -6);
    const members = locations.filter((location) => location.owner === owner);
    assert.deepEqual(
      members.map((member) => member.descriptor),
      methods.map((method) => method.descriptor),
    );
    for (const { offset, length, name } of members) {
      assert.equal(name, 'value');
      assert.equal(output.source.slice(offset, offset + length), name);
    }
  }
});

test('only methods with source declarations receive links, including renamed constructors', () => {
  const bytes = classBytes('Demo', [
    { name: '<init>', descriptor: '()V', access: 1, code: [0xb1] },
    { name: '<clinit>', descriptor: '()V', access: 8, code: [0xb1] },
    { name: 'lambda$hidden', access: 0x1009, code: [3, 0xac] },
    { name: 'bridge', access: 0x1041, code: [3, 0xac] },
    { name: '函数', code: [4, 0xac] },
  ]);
  const result = decompileClassFile(bytes, { methodLocations: true });
  assert.deepEqual(
    result.methodLocations?.map(({ name, offset, length }) => [
      name,
      result.source.slice(offset, offset + length),
    ]),
    [
      ['<init>', 'Demo'],
      ['函数', '函数'],
    ],
  );
});
