import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectClass,
  instructionRows,
  attributes,
  flags,
  displayValue,
} from '../../../docs/bytecode-model.js';
import { parseClass, internal } from '../../../src/index.js';
import { classBytes, moduleBytes } from '../../support/class-builder.js';
import { DynamicClassBuilder, indy } from '../../support/dynamic-class-builder.js';

const inspect = (bytes: Uint8Array) => inspectClass(bytes, { parseClass, internal });
const decode = (bytes: number[]) =>
  instructionRows(
    { code: Uint8Array.from(bytes), lineNumbers: [{ startPc: 0, line: 42 }] },
    internal.decodeBytecode,
  );

test('constant pool snapshots preserve JVM indexes, package tags and two-slot values', () => {
  const builder = new DynamicClassBuilder();
  const name = builder.utf8('app/data');
  const pkg = builder.entry(20, 0, name);
  const module = builder.entry(19, 0, name);
  const long = builder.entry(5, 127, 255, 255, 255, 255, 255, 255, 255);
  builder.entries.push([]);
  const double = builder.entry(6, 128, 0, 0, 0, 0, 0, 0, 0);
  builder.entries.push([]);
  const str = builder.string('price\u0000"\n');
  const bytes = builder.build([0xb1], '()V');
  const { cp } = parseClass(bytes);
  const slots = cp.snapshot();
  assert.equal(slots[0], undefined);
  assert.equal(slots[pkg]?.tag, 20);
  assert.equal(slots[module]?.tag, 19);
  assert.deepEqual(cp.constVal(pkg), { type: 'package', value: 'app/data' });
  assert.equal(slots[long + 1], undefined);
  assert.equal(slots[double + 1], undefined);
  const entry = slots[name];
  if (entry?.tag === 1) entry.str = 'changed';
  assert.equal(cp.utf8(name), 'app/data');
  const { constants } = inspect(bytes);
  assert.equal(constants[pkg].type, 'Package');
  assert.equal(constants[module].type, 'Module');
  assert.equal(constants[long].value, '9223372036854775807');
  assert.equal(constants[double].value, '-0');
  assert.equal(constants[str].value, JSON.stringify('price\u0000"\n'));
});

test('inspection works without emitted Java and retains module and class attributes', () => {
  const cls = inspect(moduleBytes());
  assert.equal(cls.java, '9');
  assert.equal(cls.constants[5].value, 'm');
  assert.equal(cls.constants[5].type, 'Module');
  assert.equal(flags(cls.access, 'class'), '0x8000 ACC_MODULE');
  assert.deepEqual(cls.unknownAttrs, ['Module']);
  const inner = inspect(classBytes('Outer$Member', [], 'Outer'));
  assert.equal(inner.java, '8');
  assert.deepEqual(attributes(inner), [['InnerClasses', inner.innerClasses]]);
  assert.throws(() => inspect(Uint8Array.of(0, 0, 0, 0)), /not a class/);
});

test('invokedynamic resolves its bootstrap, descriptor, member handle and cp index', () => {
  const builder = new DynamicClassBuilder();
  const handle = builder.handle('demo/Link', 'bootstrap', '()V');
  const site = builder.dynamic(18, builder.bootstrap(handle), 'run', '()V');
  const cls = inspect(builder.build([...indy(site), 177], '()V'));
  const [row] = instructionRows(cls.methods[0].code, internal.decodeBytecode);
  assert.equal(row.cpIndex, site);
  assert.equal(row.opcode, 'invokedynamic');
  assert.match(cls.constants[site].value, /BootstrapMethods\[0\].*run \(\)V/);
  assert.equal(cls.constants[cls.constants[site].refs[0]].type, 'NameAndType');
  assert.match(cls.constants[handle].value, /demo\/Link\.bootstrap/);
  assert.ok(attributes(cls).some(([name]: [string]) => name === 'BootstrapMethods'));
});

test('bytecode rows preserve wide locals, signed operands, line entries and zero targets', () => {
  const rows = decode([0xc4, 0x84, 1, 2, 255, 255, 0x10, 0x80, 0xa7, 255, 248]);
  assert.deepEqual(
    rows.map((r: any) => [r.pc, r.opcode, r.operands]),
    [
      [0, 'wide iinc', '258, -1'],
      [6, 'bipush', '-128'],
      [8, 'goto', ''],
    ],
  );
  assert.equal(rows[0].line, 42);
  assert.equal(rows[0].bytes, 'c4 84 01 02 ff ff');
  assert.equal(rows[1].line, undefined);
  assert.deepEqual(rows[2].targets, [{ label: '', target: 0 }]);
  assert.throws(() => decode([0xc4, 0xff]), /invalid wide/);
});

test('switch data retains case keys and default destinations', () => {
  const [row] = decode([
    0xab, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0, 1, 255, 255, 255, 255, 0, 0, 0, 0, 0xb1,
  ]);
  assert.equal(row.opcode, 'lookupswitch');
  assert.deepEqual(row.targets, [
    { label: '-1', target: 0 },
    { label: 'default', target: 20 },
  ]);
});

test('member access bits depend on context and nested metadata supports long constants', () => {
  assert.equal(flags(0xe0, 'method'), '0x00e0 ACC_SYNCHRONIZED ACC_BRIDGE ACC_VARARGS');
  assert.equal(flags(0xc0, 'field'), '0x00c0 ACC_VOLATILE ACC_TRANSIENT');
  assert.equal(flags(0x20, 'class'), '0x0020 ACC_SUPER');
  assert.match(displayValue({ value: 9007199254740993n }), /9007199254740993/);
});
