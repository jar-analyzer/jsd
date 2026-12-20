import type { Expr } from '../../ast/ast.js';
import { expressionType } from '../../ast/types.js';
import {
  parseClassSignature,
  parseMethodDescriptor,
  parseSignature,
  type JType,
} from '../../classfile/types.js';
import { type Ctx, typeKey } from '../context.js';
import { adaptGenericValue, declaredFieldType, erasedObject } from './generic-values.js';
import { adaptCallArgument, adaptPrimitiveValue } from '../calls.js';
import { directCollectionCall } from '../collection-calls.js';
import { ctorHasOuterParam } from '../classgen/methodsig.js';

export function prepareExpression(
  e: Expr,
  ctx: Ctx,
  currentClass?: string,
  locals?: ReadonlyMap<number, JType>,
): Expr {
  if (e.kind === 'invoke' && !e.bootstrap) {
    const method = ctx.methodInfo(e.owner, e.name, e.descriptor)?.m;
    const generic = method?.signature ? parseSignature(method.signature) : undefined;
    const methodSignature = generic && !('kind' in generic) ? generic : undefined;
    const cls = ctx.lookup(e.owner);
    const delegation = e.name === '<init>' && e.owner === currentClass && e.target?.kind === 'this';
    const outerPrefix = delegation && cls && method && ctorHasOuterParam(cls, method) ? 1 : 0;
    const sourceParams =
      outerPrefix === 1 &&
      methodSignature &&
      methodSignature.params.length + outerPrefix === e.args.length
        ? methodSignature.params
        : undefined;
    const constructorVariables = new Set(
      sourceParams && methodSignature ? methodSignature.typeParams.map((type) => type.name) : [],
    );
    const receiver = e.target ? expressionType(e.target, (slot) => locals?.get(slot)) : undefined;
    const directCollection = directCollectionCall(e, ctx, currentClass);
    const descriptor = parseMethodDescriptor(e.descriptor);
    const raw = receiver?.kind === 'class' && !receiver.args?.length && !method?.signature;
    const superSignature =
      e.superCall && e.name === '<init>' && !cls && currentClass
        ? ctx.lookup(currentClass)?.signature
        : undefined;
    let superArguments: JType[] | undefined;
    if (superSignature) {
      try {
        const parent = parseClassSignature(superSignature).superType;
        if (parent.kind === 'class' && parent.name === e.owner) superArguments = parent.args;
      } catch {}
    }
    const args = e.args.map((arg, i) => {
      const parameter = sourceParams?.[i - outerPrefix];
      const actual = expressionType(arg, (slot) => locals?.get(slot));
      if (actual && superArguments?.some((type) => typeKey(type) === typeKey(actual))) {
        const erased = descriptor.params[i];
        if (erased?.kind === 'class' && erased.name === 'java/lang/Object') return arg;
      }
      if (
        parameter &&
        parameter.kind !== 'prim' &&
        !usesTypeVariable(parameter, constructorVariables)
      )
        return { kind: 'cast' as const, jtype: parameter, expr: arg };
      const formal = descriptor.params[i];
      const declared = methodSignature?.params[i];
      if (
        e.name !== '<init>' &&
        arg.kind === 'invoke' &&
        methodSignature?.typeParams.length &&
        declared?.kind === 'class' &&
        declared.args?.length &&
        formal?.kind === 'class' &&
        actual?.kind === 'class' &&
        formal.name === actual.name
      )
        return { kind: 'cast' as const, jtype: formal, expr: arg };
      return adaptCallArgument(
        arg,
        e.descriptor,
        i,
        ctx,
        e.owner,
        e.name,
        raw,
        !directCollection,
        actual,
      );
    });
    const member = ctx.innerClass(e.owner);
    const erasedArgs = args.some(
      (arg, i) =>
        erasedObject(descriptor.params[i]) &&
        erasedObject(expressionType(arg, (slot) => locals?.get(slot))),
    );
    if (erasedArgs && e.mode === 'static' && (!method || methodSignature?.typeParams.length)) {
      args.forEach((arg, i) => {
        const actual = expressionType(arg, (slot) => locals?.get(slot));
        const formal = descriptor.params[i];
        if (
          actual?.kind === 'class' &&
          actual.args?.some((a) => a.kind === 'wildcard') &&
          formal?.kind === 'class' &&
          formal.name === actual.name
        )
          args[i] = { kind: 'cast', jtype: formal, expr: arg };
      });
    }
    const ownerType: JType = { kind: 'class', name: e.owner };
    if (member?.outer && !(member.access & 0x0008))
      ownerType.owner = { kind: 'class', name: member.outer };
    const rawTarget =
      e.target &&
      ['local', 'cast', 'new'].includes(e.target.kind) &&
      sameRawReferenceType(receiver, ownerType);
    const eraseReceiver =
      !directCollection &&
      erasedArgs &&
      e.name !== '<init>' &&
      ((receiver?.kind === 'class' &&
        receiver.args?.some((a) => a.kind === 'wildcard' || a.kind === 'typevar')) ||
        methodSignature?.params.some((p) => p.kind === 'typevar'));
    const adaptedReference = args.some(
      (arg, i) => arg !== e.args[i] && arg.kind === 'cast' && arg.jtype.kind !== 'prim',
    );
    const target =
      e.target && !e.superCall && !rawTarget && (eraseReceiver || (!cls && adaptedReference))
        ? {
            kind: 'cast' as const,
            jtype: ownerType,
            expr: e.target,
          }
        : e.target;
    const ret = descriptor.ret;
    const genericResult = methodSignature && !sameRawReferenceType(methodSignature.ret, ret);
    const eraseResult =
      ret.kind !== 'prim' &&
      (!!genericResult || (!cls && (directCollection?.eraseResult || adaptedReference)));
    return { ...e, target, args, eraseResult };
  }
  if (e.kind === 'new') {
    const params = e.descriptor ? parseMethodDescriptor(e.descriptor).params : [];
    return {
      ...e,
      args: e.args.map((arg, i) => {
        const param = params[i];
        const actual = expressionType(arg, (slot) => locals?.get(slot));
        if (
          arg.kind === 'local' &&
          actual?.kind === 'class' &&
          actual.name === 'java/lang/Object' &&
          (param?.kind === 'array' ||
            (param?.kind === 'class' && param.name !== 'java/lang/Object'))
        ) {
          return { kind: 'cast' as const, jtype: param, expr: arg };
        }
        return adaptCallArgument(arg, e.descriptor, i, ctx, e.owner, '<init>', false, true, actual);
      }),
    };
  }
  if (e.kind === 'assign-expr' && e.target.kind === 'field') {
    const type = e.target.jtype ?? ctx.fieldTypeInfo(e.target.owner, e.target.name);
    const target = e.target.target;
    const declared = declaredFieldType(ctx, e.target.owner, e.target.name);
    if (declared && (!target || target.kind === 'this') && e.target.owner === currentClass)
      return { ...e, expr: adaptGenericValue(e.expr, declared, locals) };
    if (
      target &&
      declared &&
      (e.expr.kind === 'invoke' ||
        e.expr.kind === 'array-load' ||
        erasedObject(expressionType(e.expr, (slot) => locals?.get(slot))))
    ) {
      const receiver = expressionType(target, (slot) => locals?.get(slot));
      const { owner } = e.target;
      if (
        receiver?.kind === 'class' &&
        receiver.name === owner &&
        receiver.args?.length &&
        (declared.kind === 'typevar' || declared.kind === 'class')
      )
        return {
          ...e,
          target: {
            ...e.target,
            target: { kind: 'cast', jtype: { kind: 'class', name: owner }, expr: target },
          },
        };
    }
    if (type) return { ...e, expr: adaptPrimitiveValue(e.expr, type) };
  }
  if (e.kind === 'assign-expr' && e.target.kind === 'array') {
    const type = expressionType(e.target.array, (slot) => locals?.get(slot));
    if (type?.kind === 'array' && type.elem.kind === 'prim' && type.elem.name === 'boolean')
      return { ...e, expr: prepareReturnValue(e.expr, type.elem, locals) };
    if (type?.kind === 'array') return { ...e, expr: adaptGenericValue(e.expr, type.elem, locals) };
  }
  if (e.kind === 'binary' && (e.op === '==' || e.op === '!=')) {
    const literal =
      e.left.kind === 'class-literal'
        ? 'left'
        : e.right.kind === 'class-literal'
          ? 'right'
          : undefined;
    if (literal) {
      const other = expressionType(e[literal === 'left' ? 'right' : 'left'], (slot) =>
        locals?.get(slot),
      );
      if (
        other?.kind === 'class' &&
        other.name === 'java/lang/Class' &&
        other.args?.some((arg) => arg.kind !== 'wildcard' || arg.bound || arg.superBound)
      )
        return {
          ...e,
          [literal]: { kind: 'cast', jtype: { kind: 'class', name: other.name }, expr: e[literal] },
        };
    }
  }
  if (e.kind === 'array-init')
    return { ...e, values: e.values.map((value) => adaptConst(value, e.elemType)) };
  if (e.kind === 'concat') {
    const parts = e.parts.map((part, i) => {
      const type = e.partTypes?.[i];
      return type?.kind === 'prim' ? adaptPrimitiveValue(part, type) : part;
    });
    if (parts[0]?.kind !== 'const' || parts[0].ctype !== 'string')
      parts.unshift({ kind: 'const', ctype: 'string', value: '' });
    return { ...e, parts };
  }
  return e;
}

function usesTypeVariable(type: JType, names: ReadonlySet<string>): boolean {
  if (type.kind === 'typevar') return names.has(type.name);
  if (type.kind === 'array') return usesTypeVariable(type.elem, names);
  if (type.kind === 'class')
    return (
      !!(type.owner && usesTypeVariable(type.owner, names)) ||
      !!type.args?.some((arg) => usesTypeVariable(arg, names))
    );
  if (type.kind === 'wildcard')
    return (
      !!(type.bound && usesTypeVariable(type.bound, names)) ||
      !!(type.superBound && usesTypeVariable(type.superBound, names))
    );
  return false;
}

export function prepareReturnValue(
  expr: Expr,
  type?: JType,
  locals?: ReadonlyMap<number, JType>,
): Expr {
  if (type?.kind !== 'prim') return adaptGenericValue(expr, type, locals);
  const actual = expressionType(expr, (slot) => locals?.get(slot));
  if (
    type.name === 'boolean' &&
    actual?.kind === 'prim' &&
    actual.name !== 'boolean' &&
    !(expr.kind === 'const' && (expr.value === 0 || expr.value === 1))
  ) {
    expr = {
      kind: 'binary',
      op: '&',
      left: expr,
      right: { kind: 'const', ctype: 'int', value: 1 },
      jtype: { kind: 'prim', name: 'int' },
    };
  }
  return adaptPrimitiveValue(
    expr,
    type,
    expressionType(expr, (slot) => locals?.get(slot)),
  );
}

function adaptConst(v: Expr, targetType: JType): Expr {
  if (targetType.kind !== 'prim' || v.kind !== 'const' || v.ctype !== 'int') return v;
  if (targetType.name === 'boolean' && (v.value === 0 || v.value === 1)) {
    return { kind: 'const', ctype: 'boolean', value: v.value === 1 };
  }
  if (targetType.name === 'char') {
    const c = v.value as number;
    if (c >= 0x20 && c < 0x7f && c !== 0x5c && c !== 0x27) {
      return { kind: 'const', ctype: 'char', value: c, jtype: targetType };
    }
  }
  return v;
}

export function sameRawReferenceType(a: JType | undefined, b: JType | undefined): boolean {
  if (a?.kind === 'array' && b?.kind === 'array') {
    if (a.elem.kind === 'prim' && b.elem.kind === 'prim') return a.elem.name === b.elem.name;
    return sameRawReferenceType(a.elem, b.elem);
  }
  return (
    a?.kind === 'class' &&
    b?.kind === 'class' &&
    a.name === b.name &&
    !a.args?.length &&
    !b.args?.length
  );
}
