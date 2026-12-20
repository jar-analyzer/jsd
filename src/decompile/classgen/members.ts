import { renderInitializer } from './initializer.js';
import { typeKey } from '../context.js';
import { recoverInnerAccessor } from '../accessors.js';
import { annotatedType, declarationAnnotations } from '../type-annotations.js';
import { javaLiteral } from '../printer/literals.js';
import { separateNamedLocals } from '../patterns/hoist.js';
import { uniqueName } from '../java/scope.js';
import { Stmt, walkStmt } from '../../ast/ast.js';
import { Acc, FieldInfo, MethodInfo } from '../../classfile/model.js';
import {
  JType,
  parseFieldDescriptor,
  parseMethodDescriptor,
  parseSignature,
} from '../../classfile/types.js';
import { resolveLambda } from '../lambdas.js';
import { decompileMethod } from '../method.js';
import {
  hoistWideScopeLocals,
  markExternalForDecls,
  firstReadExpectsBoolean,
} from '../patterns/index.js';
import { RenderCtx, renderStmts, exprStr, typeStr, simpleOf } from '../printer/index.js';
import { annotationStr, annValStr } from './annotations.js';
import {
  buildMethodSig,
  sigType,
  typeParamStr,
  isSyntheticField,
  innerStripCtor,
  safeIdent,
} from './methodsig.js';
import type { MethodSigInfo } from './methodsig.js';
import type { ClassGenerator } from './index.js';

const PRIM_INT: JType = { kind: 'prim', name: 'int' };

function isPrimBoolT(t: JType | undefined): boolean {
  return !!t && t.kind === 'prim' && t.name === 'boolean';
}

function declTypeOf(
  ctx: import('../context.js').Ctx,
  m: MethodInfo,
  slot: number,
  stmts: Stmt[],
  fallback?: JType,
): JType | undefined {
  const t = ctx.slotInferredType(m, slot) ?? fallback;
  if (isPrimBoolT(t) && !readExpectsBool(ctx, m, slot, stmts)) return PRIM_INT;
  return t;
}

function readExpectsBool(
  ctx: import('../context.js').Ctx,
  m: MethodInfo,
  slot: number,
  stmts: Stmt[],
): boolean {
  let retBool = false;
  try {
    const ret = parseMethodDescriptor(m.descriptor).ret;
    retBool = ret.kind === 'prim' && ret.name === 'boolean';
  } catch {
    retBool = false;
  }
  return firstReadExpectsBoolean(stmts, slot, {
    retIsBoolean: retBool,
    slotIsBoolean: (s) => s !== slot && isPrimBoolT(ctx.slotInferredType(m, s)),
    fieldIsBoolean: (owner, name) => isPrimBoolT(ctx.fieldTypeInfo(owner, name)),
    ctorParamBoolean: () => false,
  });
}

export function hoistMethodLocals(rc: RenderCtx, m: MethodInfo, stmts: Stmt[]): Stmt[] {
  const catchNames = new Set<string>();
  for (const stmt of stmts)
    walkStmt(stmt, (s) => {
      if (s.kind === 'try')
        for (const c of s.catches)
          if (c.varSlot !== undefined && c.varName) catchNames.add(`${c.varSlot}:${c.varName}`);
    });
  const lvtNames = new Map<number, Set<string>>();
  for (const lv of m.code?.localVars ?? []) {
    if (catchNames.has(`${lv.index}:${lv.name}`)) continue;
    let names = lvtNames.get(lv.index);
    if (!names) lvtNames.set(lv.index, (names = new Set()));
    names.add(lv.name);
  }
  const aliases = separateNamedLocals(stmts, lvtNames, rc.declared);
  for (const [slot, origin] of aliases) {
    const entry = m.code?.localVars.find(
      (lv) => lv.index === origin.slot && lv.name === origin.name,
    );
    if (!entry) continue;
    const type = rc.ctx.slotTypeGeneric(m, origin.slot, entry.start);
    if (type) rc.slotTypes.set(slot, type);
    rc.slotNames.set(slot, origin.name);
  }
  const hoistable = (slot: number): boolean => {
    if (rc.declared.has(slot)) return false;
    if (slot >= 1000) return true;
    const names = lvtNames.get(slot);
    return !names || names.size <= 1;
  };
  markExternalForDecls(stmts);
  const hoisted = hoistWideScopeLocals(
    stmts,
    (slot) => {
      if (aliases.has(slot)) return rc.slotTypes.get(slot);
      const names = lvtNames.get(slot);
      const entries = m.code?.localVars.filter(
        (entry) => entry.index === slot && names?.has(entry.name),
      );
      if (!entries?.length) return declTypeOf(rc.ctx, m, slot, stmts, rc.slotTypes.get(slot));
      const type = rc.ctx.slotTypeGeneric(m, slot, entries[0].start);
      if (
        (type?.kind === 'typevar' || type?.kind === 'array') &&
        !m.code?.localVars.some((entry) => entry.index === slot && !names?.has(entry.name)) &&
        entries.every((entry) => {
          const other = rc.ctx.slotTypeGeneric(m, slot, entry.start);
          return other && typeKey(other) === typeKey(type);
        })
      )
        return type;
      return parseFieldDescriptor(entries[0].descriptor);
    },
    hoistable,
  );
  for (const d of hoisted.decls) {
    if (d.kind !== 'local-decl' || d.slot === undefined) continue;
    d.name = uniqueName(rc, d.name);
    rc.scopes[0].set(d.slot, d.name);
    rc.declared.add(d.slot);
  }
  return [...hoisted.decls, ...stmts];
}

export const membersPart: ThisType<ClassGenerator> &
  Pick<
    ClassGenerator,
    | 'renderMembers'
    | 'renderField'
    | 'shouldSkipMethod'
    | 'renderMethod'
    | 'enumConstantArgs'
    | 'filterClinit'
    | 'methodHeader'
    | 'methodRenderCtx'
    | 'constValueStr'
  > = {
  renderMembers(): void {
    const isRecord = this.isRecord;
    const recordFieldNames = new Set(this.cls.recordComponents.map((c) => c.name));
    const enumConsts: FieldInfo[] = [];
    this.out.push('');
    if (this.isEnum) {
      for (const f of this.cls.fields) {
        if ((f.access & Acc.Enum) !== 0 && (f.access & Acc.Static) !== 0) enumConsts.push(f);
      }
      if (enumConsts.length) {
        const ctorArgs = this.enumConstantArgs();
        const names = enumConsts
          .map((f) => {
            const args = ctorArgs.get(f.name);
            const annotations = f.annotations
              .map((a) => annotationStr(a, this))
              .filter(Boolean)
              .join(' ');
            return `${annotations ? annotations + ' ' : ''}${f.name}${args ?? ''}`;
          })
          .join(', ');
        this.out.push(`    ${names};`);
        this.out.push('');
      }
    }
    for (const f of this.cls.fields) {
      if (f.access & Acc.Enum) continue;
      if (recordFieldNames.has(f.name) && (f.access & 0x0002) !== 0 && isRecord) continue;
      if (isSyntheticField(f, this.cls)) continue;
      this.renderField(f);
    }
    for (const m of this.cls.methods) {
      if (this.shouldSkipMethod(m)) continue;
      this.renderMethod(m);
    }
  },

  renderField(f: FieldInfo): void {
    const a = f.access;
    if (isSyntheticField(f, this.cls)) return;
    const mods: string[] = [];
    if (a & Acc.Public) mods.push('public');
    if (a & Acc.Private) mods.push('private');
    if (a & Acc.Protected) mods.push('protected');
    if (a & Acc.Static) mods.push('static');
    if (a & Acc.Final) mods.push('final');
    if (a & Acc.Volatile) mods.push('volatile');
    if (a & Acc.Transient) mods.push('transient');
    let t = sigType(f.signature);
    if (!t) {
      try {
        t = parseFieldDescriptor(f.descriptor);
      } catch {
        t = { kind: 'class', name: 'java/lang/Object' };
      }
    }
    t = annotatedType(t, f.typeAnnotations, this.ctx);
    for (const ann of declarationAnnotations(f.annotations, f.typeAnnotations, 0x13)) {
      const s = annotationStr(ann, this);
      if (s) this.out.push('    ' + s);
    }
    let line = `    ${mods.join(' ')}${mods.length ? ' ' : ''}${this.renderType(t)} ${f.name}`;
    if (
      f.constantValue !== undefined &&
      (a & (Acc.Static | Acc.Final)) === (Acc.Static | Acc.Final)
    ) {
      const cv = this.constValueStr(f);
      if (cv !== null) line += ` = ${cv}`;
    }
    this.out.push(line + ';');
  },

  shouldSkipMethod(m: MethodInfo): boolean {
    if (m.name === '<clinit>') return false;
    const a = m.access;
    const synthetic = m.synthetic || (a & Acc.Synthetic) !== 0;
    if (synthetic && m.name.startsWith('access$'))
      return recoverInnerAccessor(this.ctx, this.cls, m) !== undefined;
    if (synthetic && m.name.startsWith('lambda$')) return true;
    if (synthetic && this.isEnum && m.name === '<init>') return true;
    if (
      m.name === '$deserializeLambda$' &&
      m.descriptor === '(Ljava/lang/invoke/SerializedLambda;)Ljava/lang/Object;' &&
      (a & 0x100a) === 0x100a
    )
      return true;
    if ((a & Acc.Bridge) !== 0 || m.synthetic) {
      if (m.name.startsWith('lambda$')) return true;
      if (m.name.startsWith('$SWITCH_TABLE$')) return true;
      if ((a & Acc.Bridge) !== 0) return true;
      if (m.synthetic && m.name !== '<init>') return true;
    }
    if (synthetic && m.name.startsWith('$SWITCH_TABLE$')) return true;
    if (this.isEnum && (m.name === 'values' || m.name === 'valueOf') && a & Acc.Static) {
      if (m.name === 'values' && m.descriptor === '()[L' + this.cls.name + ';') return true;
      if (m.name === 'valueOf' && m.descriptor === `(Ljava/lang/String;)L${this.cls.name};`)
        return true;
    }
    if (this.isRecord && (m.access & 0x0000) === 0) {
    }
    return false;
  },

  renderMethod(m: MethodInfo): void {
    if (m.name === '<clinit>') {
      const body = decompileMethod(this.ctx, this.cls, m);
      if (!body) return;
      if (body.failed) {
        this.out.push('    /* <clinit> failed: ' + body.failed + ' */');
        this.methodMarks?.add(m, this.out.length, 4, 6);
        this.out.push('    static {');
        this.out.push('        /* decompilation failed');
        this.out.push('       ' + (body.disasm ?? '').split('\n').join('\n           '));
        this.out.push('        */');
        this.out.push('    }');
        return;
      }
      let stmts = this.filterClinit(body.stmts);
      if (stmts.length && stmts[stmts.length - 1].kind === 'return') stmts = stmts.slice(0, -1);
      if (!stmts.length) return;
      const clrc = this.methodRenderCtx(m, stmts);
      stmts = hoistMethodLocals(clrc, m, stmts);
      clrc.scopes.push(new Map());
      this.methodMarks?.add(m, this.out.length + 1, 4, 6);
      this.out.push(
        ...renderInitializer(stmts, clrc, true).map((line) => (line ? '    ' + line : '')),
      );
      this.out.push('');
      return;
    }
    const sig = this.methodSignature(m);
    const paramRc = this.methodRenderCtx(m);
    for (const ann of declarationAnnotations(m.annotations, m.typeAnnotations, 0x14)) {
      const s = annotationStr(ann, this);
      if (s) this.out.push('    ' + s);
    }
    const { header, offset, length } = this.methodHeader(m, sig, paramRc);
    const declare = (suffix: string) => {
      this.methodMarks?.add(m, this.out.length, 4 + offset, length);
      this.out.push(`    ${header}${suffix}`);
    };
    const isAbstract = (m.access & Acc.Abstract) !== 0 || (m.access & Acc.Native) !== 0 || !m.code;
    if (isAbstract) {
      const defaultValue = m.annotationDefault
        ? ` default ${annValStr(m.annotationDefault, this)}`
        : '';
      declare(`${defaultValue};`);
      this.out.push('');
      return;
    }
    const body = decompileMethod(this.ctx, this.cls, m);
    if (!body) {
      declare(';');
      this.out.push('');
      return;
    }
    if (body.failed) {
      declare(' {');
      this.out.push('        /* METHOD BODY DECOMPILATION FAILED: ' + body.failed);
      this.out.push('           ' + (body.disasm ?? '').split('\n').join('\n           '));
      this.out.push('        */');
      this.out.push('        throw new UnsupportedOperationException("decompilation failed");');
      this.out.push('    }');
      this.out.push('');
      return;
    }
    let stmts = body.stmts;
    if (m.name === '<init>' && this.cls.majorVersion >= 69) {
      const terminates = (list: Stmt[]): boolean => {
        const last = list[list.length - 1];
        return (
          last?.kind === 'throw' ||
          (last?.kind === 'if' && !!last.elseS && terminates(last.thenS) && terminates(last.elseS))
        );
      };
      const flatten = (list: Stmt[]): Stmt[] =>
        list.flatMap((s) => {
          if (s.kind !== 'if' || !s.elseS) return [s];
          if (terminates(s.thenS)) return [{ ...s, elseS: undefined }, ...flatten(s.elseS)];
          if (terminates(s.elseS))
            return [
              {
                ...s,
                cond: { kind: 'unary', op: '!', operand: s.cond },
                thenS: s.elseS,
                elseS: undefined,
              } as Stmt,
              ...flatten(s.thenS),
            ];
          return [s];
        });
      stmts = flatten(stmts);
    }
    if (
      this.isRecord &&
      (m.name === 'toString' || m.name === 'hashCode' || m.name === 'equals') &&
      stmts.length === 1 &&
      stmts[0].kind === 'return' &&
      stmts[0].expr &&
      (stmts[0].expr as { kind?: string }).kind === 'raw'
    ) {
      return;
    }
    const mrc0 = this.methodRenderCtx(m, stmts);
    stmts = hoistMethodLocals(mrc0, m, stmts);
    if (m.name === '<init>' && this.cls.majorVersion < 69) {
      const superIdx = stmts.findIndex(
        (st) =>
          st.kind === 'expr' &&
          st.expr.kind === 'invoke' &&
          st.expr.name === '<init>' &&
          (st.expr as { superCall?: boolean }).superCall,
      );
      if (superIdx > 0) {
        const [superStmt] = stmts.splice(superIdx, 1);
        stmts.unshift(superStmt);
      }
    }
    if (innerStripCtor(m, this.cls)) {
      stmts = stmts.filter((st) => {
        if (st.kind !== 'expr') return true;
        const e = st.expr;
        const target = e.kind === 'assign-expr' ? e.target : undefined;
        if (
          e.kind === 'assign-expr' &&
          target?.kind === 'field' &&
          target.owner === this.cls.name &&
          target.target?.kind === 'this' &&
          target.name.startsWith('this$') &&
          e.expr.kind === 'local' &&
          e.expr.slot === 1 &&
          this.cls.fields.some(
            (f) => f.name === target.name && (f.synthetic || f.access & Acc.Synthetic),
          )
        )
          return false;
        if (
          e.kind === 'invoke' &&
          e.name === 'requireNonNull' &&
          e.owner === 'java/util/Objects' &&
          e.args.length === 1 &&
          e.args[0].kind === 'local' &&
          (e.args[0] as { slot?: number }).slot === 1
        )
          return false;
        return true;
      });
    }
    if ((this.isEnum || this.isRecord) && m.name === '<init>') {
      while (
        stmts.length &&
        stmts[0].kind === 'expr' &&
        stmts[0].expr.kind === 'invoke' &&
        (stmts[0].expr as { superCall?: boolean }).superCall &&
        ['java/lang/Enum', 'java/lang/Record'].includes((stmts[0].expr as { owner: string }).owner)
      ) {
        stmts.shift();
      }
    }
    const mrc = mrc0;
    mrc.scopes.push(new Map());
    declare(' {');
    this.out.push(...renderStmts(stmts, mrc, 2));
    this.out.push('    }');
    this.out.push('');
  },

  enumConstantArgs(): Map<string, string> {
    const out = new Map<string, string>();
    const clinit = this.cls.methods.find((x) => x.name === '<clinit>');
    if (!clinit?.code) return out;
    const body = decompileMethod(this.ctx, this.cls, clinit);
    if (!body || body.failed) return out;
    const mrc = this.methodRenderCtx(clinit);
    mrc.scopes.push(new Map());
    for (const stmt of body.stmts) {
      if (stmt.kind !== 'expr' || stmt.expr.kind !== 'assign-expr') continue;
      const { target, expr } = stmt.expr;
      if (target.kind !== 'field' || target.owner !== this.cls.name || expr.kind !== 'new')
        continue;
      const args = expr.args
        .slice(2)
        .map((a) => exprStr(a, mrc, 0))
        .join(', ');
      const anonymous = this.anonClasses.get(expr.owner);
      const members = anonymous?.renderMembers(new Map());
      out.set(target.name, `(${args})${members ? ` {\n${members.join('\n')}\n}` : ''}`);
    }
    return out;
  },

  filterClinit(stmts: Stmt[]): Stmt[] {
    const enumConsts = new Set<string>();
    if (this.isEnum) {
      for (const f of this.cls.fields) {
        if ((f.access & Acc.Enum) !== 0 && (f.access & Acc.Static) !== 0) enumConsts.add(f.name);
      }
    }
    return stmts.filter((s) => {
      if (s.kind === 'expr' && s.expr.kind === 'assign-expr') {
        const t = s.expr.target;
        if (
          t.kind === 'field' &&
          t.owner === this.cls.name &&
          this.cls.fields.some((f) => f.name === t.name && isSyntheticField(f, this.cls))
        )
          return false;
        if (t.kind === 'field' && enumConsts.has(t.name)) return false;
      }
      return true;
    });
  },

  methodHeader(m: MethodInfo, sig: MethodSigInfo, rc: RenderCtx) {
    const a = m.access;
    const mods: string[] = [];
    const isCtor = m.name === '<init>';
    if (isCtor && this.isEnum) {
    } else if (isCtor && this.isRecord) {
      if (a & Acc.Public) mods.push('public');
    } else {
      if (this.isInterface) {
        if (a & Acc.Abstract) {
        }
        if (a & Acc.Private) mods.push('private');
        if (a & Acc.Static) mods.push('static');
        if (a & Acc.Strict) mods.push('strictfp');
        if (!(a & Acc.Abstract) && !(a & Acc.Static) && !(a & Acc.Private) && m.code)
          mods.push('default');
      } else {
        if (a & Acc.Public) mods.push('public');
        if (a & Acc.Private) mods.push('private');
        if (a & Acc.Protected) mods.push('protected');
        if (a & Acc.Static) mods.push('static');
        if (a & Acc.Final && !isCtor) mods.push('final');
        if (a & Acc.Abstract) mods.push('abstract');
        if (a & Acc.Native) mods.push('native');
        if (a & Acc.Strict) mods.push('strictfp');
        if (a & 0x0020 && !isCtor) mods.push('synchronized');
      }
    }
    let header = mods.join(' ');
    const constructorAnnotations = sig.constructorAnnotations
      ?.map((ann) => annotationStr(ann, this))
      .join(' ');
    if (constructorAnnotations) header += `${header ? ' ' : ''}${constructorAnnotations}`;
    if (sig.typeParams.length) {
      header += `${header ? ' ' : ''}<${sig.typeParams
        .map((tp) =>
          typeParamStr(
            tp,
            (t) => typeStr(t, rc),
            (ann) => annotationStr(ann, this),
          ),
        )
        .join(', ')}>`;
    }
    const name = isCtor ? this.memberName(simpleOf(this.ctx.className(this.cls.name))) : m.name;
    header += header ? ' ' : '';
    if (!isCtor) header += `${typeStr(sig.ret, rc)} `;
    const offset = header.length;
    header += name;
    const params = sig.params;
    header += `(${sig.receiver ? `${typeStr(sig.receiver, rc)} ${sig.receiverName}${params.length ? ', ' : ''}` : ''}${params
      .map((p, i) => {
        const t = p.type;
        const annotationOffset = Math.max(0, m.paramAnnotations.length - params.length);
        const annotations = declarationAnnotations(
          m.paramAnnotations[i + annotationOffset] ?? [],
          m.typeAnnotations?.filter((entry) => entry.index === i),
          0x16,
        ).map((a) => annotationStr(a, this));
        return `${annotations.length ? annotations.join(' ') + ' ' : ''}${p.varargs ? typeStr(t, rc).replace(/\[\]$/, '...') : typeStr(t, rc)} ${p.name}`;
      })
      .join(', ')})`;
    if (sig.thrown.length) {
      header += ` throws ${sig.thrown.map((t) => typeStr(t, rc)).join(', ')}`;
    }
    return { header, offset, length: name.length };
  },

  methodRenderCtx(m: MethodInfo, stmts?: Stmt[]): RenderCtx {
    const rc: RenderCtx = {
      ctx: this.ctx,
      className: this.cls.name,
      slotNames: new Map(),
      declared: new Set(),
      slotTypes: new Map(),
      refs: this.refs,
      nameResolver: this.nameResolver,
      lambdaResolver: (e) => resolveLambda(e, rc),
      scopes: [new Map()],
      anonClasses: this.anonClasses,
      localClasses: this.localClasses,
    };
    const sig = this.methodSignature(m);
    rc.returnType = sig.ret;
    for (const thrown of sig.thrown) {
      if (thrown.kind !== 'typevar') continue;
      const bound = sig.typeParams.find((param) => param.name === thrown.name)?.classBound;
      if (bound?.kind === 'class') (rc.thrownVariables ??= new Map()).set(bound.name, thrown);
    }
    if (innerStripCtor(m, this.cls)) {
      const outer = parseMethodDescriptor(m.descriptor).params[0];
      if (outer.kind === 'class') rc.outerParameter = outer.name;
      const name = `${typeStr(outer, rc)}.this`;
      rc.slotNames.set(1, name);
      rc.declared.add(1);
      rc.scopes[0].set(1, name);
      rc.slotTypes.set(1, outer);
    }
    sig.slots.forEach((slot, i) => {
      rc.slotNames.set(slot, sig.params[i].name);
      rc.declared.add(slot);
      rc.scopes[0].set(slot, sig.params[i].name);
      if (sig.params[i].type) rc.slotTypes.set(slot, sig.params[i].type);
    });
    for (const lv of m.code?.localVars ?? []) {
      if (!rc.slotNames.has(lv.index)) {
        rc.slotNames.set(lv.index, safeIdent(lv.name, `var${lv.index}`));
      }
      try {
        const t = parseFieldDescriptor(lv.descriptor);
        rc.slotTypes.set(lv.index, t);
      } catch {}
    }
    rc.slotLvtTypes = new Map();
    for (const lv of m.code?.localVars ?? []) {
      try {
        const t = parseFieldDescriptor(lv.descriptor);
        let list = rc.slotLvtTypes.get(lv.index);
        if (!list) rc.slotLvtTypes.set(lv.index, (list = []));
        if (!list.some((x) => JSON.stringify(x) === JSON.stringify(t))) list.push(t);
      } catch {}
    }
    for (const lv of m.code?.localVarTypes ?? []) {
      try {
        const sig2 = parseSignature(lv.descriptor);
        if (sig2 && 'kind' in sig2) {
          rc.slotTypes.set(lv.index, sig2 as never);
        }
      } catch {}
    }
    for (const slot of this.ctx.knownSlots(m)) {
      if (!rc.slotTypes.has(slot)) {
        const t = stmts ? declTypeOf(this.ctx, m, slot, stmts) : this.ctx.slotInferredType(m, slot);
        if (t) {
          rc.slotTypes.set(slot, t);
          if (!rc.slotNames.has(slot)) rc.slotNames.set(slot, `var${slot}`);
        }
      }
    }
    return rc;
  },

  constValueStr(f: FieldInfo): string | null {
    const cv = f.constantValue;
    if (!cv) return null;
    const t = parseFieldDescriptor(f.descriptor);
    const kind = t.kind === 'prim' ? t.name : cv.tag;
    return javaLiteral(kind, kind === 'boolean' ? cv.value === 1 : cv.value, cv.rawBits);
  },
};
