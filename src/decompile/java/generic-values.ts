import type { Expr } from '../../ast/ast.js';
import { expressionType } from '../../ast/types.js';
import type { JType } from '../../classfile/types.js';
import { type Ctx, typeKey } from '../context.js';
import { sigType } from '../classgen/methodsig.js';

export function declaredFieldType(ctx: Ctx, owner: string, name: string): JType | undefined {
  const signature = ctx.lookup(owner)?.fields.find((field) => field.name === name)?.signature;
  return sigType(signature) ?? undefined;
}

function component(type: JType): JType {
  return type.kind === 'array' ? component(type.elem) : type;
}

function erase(type: JType): JType {
  if (type.kind === 'array') return { kind: 'array', elem: erase(type.elem) };
  if (type.kind === 'class') return { kind: 'class', name: type.name };
  return type;
}

export function erasedObject(type: JType | undefined): boolean {
  if (!type) return false;
  const base = component(type);
  return base.kind === 'class' && base.name === 'java/lang/Object';
}

export function adaptGenericValue(
  expr: Expr,
  type: JType | undefined,
  locals?: ReadonlyMap<number, JType>,
): Expr {
  if (!type || type.kind === 'prim' || (expr.kind === 'const' && expr.ctype === 'null'))
    return expr;
  const target = component(type);
  const actual = expressionType(expr, (slot) => locals?.get(slot));
  if (target.kind === 'typevar' && (!actual || typeKey(actual) !== typeKey(type)))
    return { kind: 'cast', jtype: type, expr };
  if (!actual || target.kind !== 'class' || !target.args?.length) return expr;
  const source = component(actual);
  if (source.kind !== 'class') return expr;
  const captured = source.args?.some((arg) => arg.kind === 'wildcard');
  const differentVariables = target.args.some((arg, i) => {
    const from = source.args?.[i];
    return arg.kind === 'typevar' && from?.kind === 'typevar' && from.name !== arg.name;
  });
  const inferredResult =
    expr.kind === 'invoke' &&
    !expr.bootstrap &&
    source.name === target.name &&
    (expr.mode === 'static' || target.args.some((arg) => arg.kind === 'wildcard'));
  const erasedField =
    expr.kind === 'field-get' &&
    !source.args?.length &&
    (source.name !== target.name || target.args.some((arg) => arg.kind === 'typevar'));
  const unchecked =
    inferredResult ||
    erasedField ||
    (captured && source.name === target.name) ||
    differentVariables;
  if (unchecked && !target.args.every((a) => a.kind === 'wildcard' && !a.bound && !a.superBound))
    return { kind: 'cast', jtype: erase(type), expr };
  return expr;
}
