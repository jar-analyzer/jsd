const tags = {
  1: 'Utf8',
  3: 'Integer',
  4: 'Float',
  5: 'Long',
  6: 'Double',
  7: 'Class',
  8: 'String',
  9: 'Fieldref',
  10: 'Methodref',
  11: 'InterfaceMethodref',
  12: 'NameAndType',
  15: 'MethodHandle',
  16: 'MethodType',
  17: 'Dynamic',
  18: 'InvokeDynamic',
  19: 'Module',
  20: 'Package',
};

export function displayValue(value) {
  if (Object.is(value, -0)) return '-0';
  if (value == null) return '—';
  if (typeof value !== 'object') return String(value);
  return JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? String(item) : item));
}

function constantInfo(cp, entry, index) {
  const info = { index, type: tags[entry.tag], refs: [] };
  const refText = ({ owner, name, descriptor }) => owner + '.' + name + ' ' + descriptor;
  try {
    switch (entry.tag) {
      case 1:
        info.value = JSON.stringify(entry.str);
        break;
      case 7:
      case 19:
      case 20:
        info.refs = [entry.nameIdx];
        info.value = cp.className(index);
        break;
      case 8:
        info.refs = [entry.utf8Idx];
        info.value = JSON.stringify(cp.utf8(entry.utf8Idx));
        break;
      case 9:
      case 10:
      case 11:
        info.refs = [entry.classIdx, entry.natIdx];
        info.value = refText(cp.memberRef(index));
        break;
      case 12: {
        info.refs = [entry.nameIdx, entry.descIdx];
        const { name, descriptor } = cp.nat(index);
        info.value = name + ' ' + descriptor;
        break;
      }
      case 15:
        info.refs = [entry.refIdx];
        info.value = 'kind ' + entry.kind + ' · ' + refText(cp.methodHandle(index).ref);
        break;
      case 16:
        info.refs = [entry.descIdx];
        info.value = cp.methodType(index);
        break;
      case 17:
      case 18: {
        info.refs = [entry.natIdx];
        const { bsm, name, descriptor } = cp.dynamic(index);
        info.value = 'BootstrapMethods[' + bsm + '] · ' + name + ' ' + descriptor;
        break;
      }
      default:
        info.value = displayValue(cp.constVal(index).value);
    }
  } catch (error) {
    info.error = error.message;
  }
  return info;
}

export function inspectClass(bytes, { parseClass, internal }) {
  const { cp, ...cls } = parseClass(bytes);
  const constants = cp.snapshot().map((slot, i) => slot && constantInfo(cp, slot, i));
  const java =
    internal.MAJOR_TO_JAVA[cls.majorVersion] ??
    (cls.majorVersion >= 49 ? cls.majorVersion - 44 : null);
  return { ...cls, java, constants };
}

export function flags(access, kind) {
  const shared = { 1: 'PUBLIC', 16: 'FINAL', 4096: 'SYNTHETIC' };
  const member = { 2: 'PRIVATE', 4: 'PROTECTED', 8: 'STATIC' };
  const extra = {
    class: {
      32: 'SUPER',
      512: 'INTERFACE',
      1024: 'ABSTRACT',
      8192: 'ANNOTATION',
      16384: 'ENUM',
      32768: 'MODULE',
    },
    field: { ...member, 64: 'VOLATILE', 128: 'TRANSIENT', 16384: 'ENUM' },
    method: {
      ...member,
      32: 'SYNCHRONIZED',
      64: 'BRIDGE',
      128: 'VARARGS',
      256: 'NATIVE',
      1024: 'ABSTRACT',
      2048: 'STRICT',
    },
  };
  const names = Object.entries({ ...shared, ...extra[kind] })
    .filter(([bit]) => access & bit)
    .map(([, name]) => 'ACC_' + name);
  return ['0x' + access.toString(16).padStart(4, '0'), ...names].join(' ');
}

export function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
}

export function instructionRows(code, decode) {
  if (code.code.length > 65535) throw new Error('Invalid Code length: ' + code.code.length);
  const lines = new Map(code.lineNumbers.map(({ startPc, line }) => [startPc, line]));
  const types = ['boolean', 'char', 'float', 'double', 'byte', 'short', 'int', 'long'];
  return decode(code.code).map((ins) => {
    const {
      pc,
      size,
      cpIndex,
      imm,
      local,
      iincVal,
      count,
      dims,
      atype,
      branch,
      switchCases,
      switchDefault,
    } = ins;
    const operands = [imm, local, iincVal, count, dims].filter((n) => n !== undefined);
    if (atype !== undefined) operands.push(atype + ' (' + types[atype - 4] + ')');
    const targets = [];
    if (branch !== undefined) targets.push({ label: '', target: branch });
    if (switchCases)
      targets.push(...switchCases.map(({ value, target }) => ({ label: String(value), target })), {
        label: 'default',
        target: switchDefault,
      });
    return {
      pc,
      line: lines.get(pc),
      cpIndex,
      opcode: (code.code[pc] === 0xc4 ? 'wide ' : '') + ins.name,
      bytes: hex(code.code.subarray(pc, pc + size)),
      operands: operands.join(', '),
      targets,
    };
  });
}

export function attributes(item) {
  return Object.entries({
    SourceFile: item.sourceFile,
    Signature: item.signature,
    Exceptions: item.thrown,
    MethodParameters: item.methodParameters,
    AnnotationDefault: item.annotationDefault,
    Annotations: item.annotations,
    [item.maxStack === undefined ? 'TypeAnnotations' : 'Code.TypeAnnotations']:
      item.typeAnnotations,
    ParameterAnnotations: item.paramAnnotations,
    Synthetic: item.synthetic,
    Deprecated: item.deprecated,
    EnclosingMethod: item.enclosing,
    InnerClasses: item.innerClasses,
    NestHost: item.nestHost,
    NestMembers: item.nestMembers,
    PermittedSubclasses: item.permitted,
    Record: item.recordComponents,
    BootstrapMethods: item.bootstrapMethods,
    ExceptionTable: item.exceptions,
    LineNumberTable: item.lineNumbers,
    LocalVariableTable: item.localVars,
    LocalVariableTypeTable: item.localVarTypes,
    StackMapTable: item.stackMapFrames,
  }).filter(
    ([, value]) => value != null && value !== false && (!Array.isArray(value) || value.length),
  );
}
