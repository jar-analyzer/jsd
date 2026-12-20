import { recoverInnerAccessor } from '../accessors.js';
import { annotatedType, hasTypeAnnotations } from '../type-annotations.js';
import { formatJavaBinary, formatJavaCall, indentJava } from './layout.js';
import { prepareExpression, sameRawReferenceType } from '../java/expressions.js';
import { expressionType } from '../../ast/types.js';
import { needsReferenceCastBridge } from '../java/reference-casts.js';
import { ctorHasOuterParam } from '../classgen/methodsig.js';
import { initialType } from '../java/types.js';
import { javaLiteral } from './literals.js';
import { AssignTarget, Expr, walkExpr } from '../../ast/ast.js';
import { parseMethodDescriptor, type JType } from '../../classfile/types.js';
import {
  PREC,
  RenderCtx,
  binPrec,
  lookupDeclared,
  renderBlock,
  resolve,
  outerOf,
} from './context.js';
import { typeStr, memberTypeStr, nestedDisplay, simpleOf } from './types.js';

export { escapeString } from './literals.js';

export function exprStr(
  e: Expr,
  rc: RenderCtx,
  prec = 0,
  valueRequired = true,
  enclosingCast?: JType,
): string {
  const prepared = prepareExpression(e, rc.ctx, rc.className, rc.declTypes);
  let [s, p] = exprPrec(prepared, rc);
  if (
    valueRequired &&
    prepared.kind === 'invoke' &&
    prepared.eraseResult &&
    !sameRawReferenceType(enclosingCast, parseMethodDescriptor(prepared.descriptor).ret)
  ) {
    const operand = p < PREC.unary ? `(${s})` : s;
    s = `(${typeStr(parseMethodDescriptor(prepared.descriptor).ret, rc)}) ${operand}`;
    p = PREC.cast;
  }
  rc.ctx?.budget.previewSource(s);
  return p < prec ? `(${s})` : s;
}

function exprPrec(e: Expr, rc: RenderCtx): [string, number] {
  switch (e.kind) {
    case 'this':
      return ['this', PREC.postfix];
    case 'super':
      return ['super', PREC.postfix];
    case 'outer-this':
      return [`${resolve(e.owner, rc)}.this`, PREC.postfix];
    case 'local': {
      const name = lookupDeclared(rc, e.slot) ?? e.name;
      return [name, PREC.postfix];
    }
    case 'const': {
      const literal = javaLiteral(e.ctype, e.value, e.rawBits);
      return [literal, literal.startsWith('-') ? PREC.unary : PREC.postfix];
    }
    case 'class-literal':
      return [`${typeStr(e.jtype, rc)}.class`, PREC.postfix];
    case 'binary': {
      const p = binPrec(e.op);
      const l = exprStr(e.left, rc, p);
      const r = exprStr(e.right, rc, p + 1);
      return [formatJavaBinary(l, e.op, r), p];
    }
    case 'unary': {
      switch (e.op) {
        case 'x++':
          return [`${exprStr(e.operand, rc, PREC.postfix)}++`, PREC.postfix];
        case 'x--':
          return [`${exprStr(e.operand, rc, PREC.postfix)}--`, PREC.postfix];
        case '++x':
          return [`++${exprStr(e.operand, rc, PREC.unary)}`, PREC.unary];
        case '--x':
          return [`--${exprStr(e.operand, rc, PREC.unary)}`, PREC.unary];
        case '!':
          return [`!${exprStr(e.operand, rc, PREC.unary)}`, PREC.unary];
        case '~':
          return [`~${exprStr(e.operand, rc, PREC.unary)}`, PREC.unary];
        case '-':
        case '+':
          return [`${e.op}${exprStr(e.operand, rc, PREC.unary + 1)}`, PREC.unary];
      }
      return ['~' + exprStr((e as { operand: Expr }).operand, rc, PREC.unary), PREC.unary];
    }
    case 'cast': {
      if (e.intersectionTypes) {
        let operand: Expr = e;
        for (let i = 0; i < e.intersectionTypes.length; i++) {
          if (operand.kind === 'cast') operand = operand.expr;
        }
        const actual = expressionType(operand, (slot) => rc.declTypes?.get(slot));
        if (e.intersectionTypes.some((type) => needsReferenceCastBridge(actual, type, rc.ctx)))
          operand = {
            kind: 'cast',
            jtype: { kind: 'class', name: 'java/lang/Object' },
            expr: operand,
          };
        return [
          `(${e.intersectionTypes.map((type) => typeStr(type, rc)).join(' & ')}) ${exprStr(operand, rc, PREC.unary)}`,
          PREC.cast,
        ];
      }
      const t = typeStr(e.jtype, rc);
      let operand = e.expr;
      while (
        operand.kind === 'cast' &&
        !hasTypeAnnotations(operand.jtype) &&
        sameRawReferenceType(e.jtype, operand.jtype)
      )
        operand = operand.expr;
      if (
        needsReferenceCastBridge(
          expressionType(operand, (slot) => rc.declTypes?.get(slot)),
          e.jtype,
          rc.ctx,
        )
      )
        operand = {
          kind: 'cast',
          jtype: { kind: 'class', name: 'java/lang/Object' },
          expr: operand,
        };
      const inner = exprStr(operand, rc, PREC.unary, true, e.jtype);
      return [`(${t}) ${inner}`, PREC.cast];
    }
    case 'instanceof': {
      const operand: Expr = needsReferenceCastBridge(
        expressionType(e.expr, (slot) => rc.declTypes?.get(slot)),
        e.checkType,
        rc.ctx,
      )
        ? { kind: 'cast', jtype: { kind: 'class', name: 'java/lang/Object' }, expr: e.expr }
        : e.expr;
      const l = exprStr(operand, rc, PREC.rel);
      const t = typeStr(e.checkType, rc);
      const bind = e.bindName ? ` ${e.bindName}` : '';
      return [`${l} instanceof ${t}${bind}`, PREC.rel];
    }
    case 'invoke': {
      if (rc.lambdaResolver) {
        const lam = rc.lambdaResolver(e);
        if (lam !== null) return [lam, PREC.lambda];
      }
      const typeArgs = e.typeArguments?.length
        ? `<${e.typeArguments.map((type) => typeStr(type, rc)).join(', ')}>`
        : '';
      const methodName = typeArgs + e.name;
      const args = e.args.map((a) => exprStr(a, rc, PREC.lambda));
      if (e.mode === 'static') {
        const cls = rc.ctx.lookup(e.owner);
        const method = cls?.methods.find(
          (method) => method.name === e.name && method.descriptor === e.descriptor,
        );
        const recovered =
          cls && method ? recoverInnerAccessor(rc.ctx, cls, method, e.args) : undefined;
        if (recovered)
          return exprPrec(prepareExpression(recovered, rc.ctx, rc.className, rc.declTypes), rc);
        if (e.owner === rc.className)
          return [
            formatJavaCall(
              typeArgs
                ? `${e.mode === 'static' ? resolve(e.owner, rc) : 'this'}.${methodName}`
                : e.name,
              args,
            ),
            PREC.postfix,
          ];
        return [formatJavaCall(`${resolve(e.owner, rc)}.${methodName}`, args), PREC.postfix];
      }
      if (e.superCall) {
        if (e.name === '<init>') {
          const inner = innerClassCtorInfo(e.owner, e.descriptor, rc);
          if (inner && e.args.length) {
            const first = e.args[0];
            const implicit =
              first.kind === 'local' && first.slot === 1 && rc.outerParameter === inner.outer;
            const prefix = implicit ? '' : exprStr(first, rc, PREC.postfix) + '.';
            return [formatJavaCall(prefix + typeArgs + 'super', args.slice(1)), PREC.postfix];
          }
          return [formatJavaCall(typeArgs + 'super', args), PREC.postfix];
        }
        if (rc.ctx.lookup(rc.className)?.interfaces.includes(e.owner)) {
          return [
            formatJavaCall(`${resolve(e.owner, rc)}.super.${methodName}`, args),
            PREC.postfix,
          ];
        }
        return [formatJavaCall(`super.${methodName}`, args), PREC.postfix];
      }
      if (e.name === '<init>') {
        const cls = rc.ctx.lookup(e.owner);
        const ctor = cls?.methods.find(
          (method) => method.name === '<init>' && method.descriptor === e.descriptor,
        );
        const first = e.args[0];
        const hiddenOuter =
          e.owner === rc.className &&
          e.target?.kind === 'this' &&
          cls &&
          ctor &&
          ctorHasOuterParam(cls, ctor) &&
          first?.kind === 'local' &&
          first.slot === 1;
        return [
          formatJavaCall(typeArgs + 'this', hiddenOuter ? args.slice(1) : args),
          PREC.postfix,
        ];
      }
      if (e.target) {
        if (e.target.kind === 'this' && e.owner === rc.className) {
          return [formatJavaCall(typeArgs ? `this.${methodName}` : e.name, args), PREC.postfix];
        }
        const ts = exprStr(e.target, rc, PREC.postfix);
        return [formatJavaCall(`${ts}.${methodName}`, args), PREC.postfix];
      }
      return [formatJavaCall(typeArgs ? `this.${methodName}` : e.name, args), PREC.postfix];
    }
    case 'new': {
      const typeArgs = e.typeArguments?.length
        ? `<${e.typeArguments.map((type) => typeStr(type, rc)).join(', ')}> `
        : '';
      const anon = rc.anonClasses?.get(e.owner);
      if (anon) {
        const cf = rc.ctx.lookup(e.owner);
        const superAnnotations = cf?.typeAnnotations?.filter(
          (entry) =>
            entry.targetType === 0x10 &&
            entry.index ===
              (cf.superName === anon.superType.name
                ? 65535
                : cf.interfaces.indexOf(anon.superType.name)),
        );
        const superDisplay = typeStr(
          e.annotatedType ?? annotatedType(anon.superType, superAnnotations, rc.ctx),
          rc,
        );
        const args = (anon.superArgIndices ?? []).map((index) =>
          exprStr(e.args[index], rc, PREC.lambda),
        );
        const captureValues = new Map<string, Expr>(rc.fieldValues);
        for (const capture of anon.captureFields ?? []) {
          const value = structuredClone(e.args[capture.index]);
          if (!value) throw new Error('Missing anonymous capture argument');
          walkExpr(value, (expr) => {
            if (expr.kind === 'this')
              Object.assign(expr, { kind: 'outer-this', owner: rc.className });
          });
          captureValues.set(e.owner + '#' + capture.name, {
            kind: 'raw',
            text: exprStr(value, rc, PREC.postfix),
            jtype: capture.type,
          });
        }
        const bodyLines = anon.renderMembers(captureValues);
        const body = indentJava(bodyLines.join('\n'), 1);
        return [
          `${formatJavaCall(`new ${typeArgs}${superDisplay}`, args)} {\n${body}\n}`,
          PREC.postfix - 2,
        ];
      }
      const local = rc.localClasses?.get(e.owner);
      if (local) {
        let args = e.args.map((a) => exprStr(a, rc, PREC.lambda));
        if (local.dropFirstArg && args.length > 0) args = args.slice(1);
        const qualified = e.outer ? `${exprStr(e.outer, rc, PREC.postfix)}.` : '';
        return [formatJavaCall(`${qualified}new ${local.simpleName}`, args), PREC.postfix - 1];
      }
      const innerCtor = innerClassCtorInfo(e.owner, e.descriptor, rc);
      if (innerCtor) {
        const first = e.args[0];
        let args = e.args.map((a) => exprStr(a, rc, PREC.lambda));
        let prefix = '';
        if (args.length > 0) {
          args = args.slice(1);
          if (first) {
            const outer = rc.ctx.innerClass(e.owner)?.outer;
            const eraseOuter =
              outer &&
              rc.ctx.lookup(e.owner)?.signature?.startsWith('<') &&
              !(e.annotatedType?.kind === 'class' && e.annotatedType.args?.length);
            if (eraseOuter)
              prefix = `${exprStr({ kind: 'cast', jtype: { kind: 'class', name: outer }, expr: first }, rc, PREC.postfix)}.`;
            else if (first.kind !== 'this') prefix = `${exprStr(first, rc, PREC.postfix)}.`;
          }
        }
        return [
          formatJavaCall(
            `${prefix}new ${typeArgs}${e.annotatedType ? memberTypeStr(e.annotatedType, innerCtor.simpleName, rc) : innerCtor.simpleName}`,
            args,
          ),
          PREC.postfix - 1,
        ];
      }
      const ownerDisplay = e.annotatedType ? typeStr(e.annotatedType, rc) : resolve(e.owner, rc);
      const args = e.args.map((a) => exprStr(a, rc, PREC.lambda));
      if (e.outer) {
        const os = exprStr(e.outer, rc, PREC.postfix);
        return [
          formatJavaCall(
            `${os}.new ${typeArgs}${e.annotatedType ? memberTypeStr(e.annotatedType, simpleOf(resolve(e.owner, rc)), rc) : simpleOf(ownerDisplay)}`,
            args,
          ),
          PREC.postfix - 1,
        ];
      }
      return [formatJavaCall(`new ${typeArgs}${ownerDisplay}`, args), PREC.postfix - 1];
    }
    case 'new-array': {
      if (e.annotatedType)
        return [
          `new ${typeStr(
            e.annotatedType,
            rc,
            e.dimsExprs.map((dimension) => `[${exprStr(dimension, rc, PREC.lambda)}]`),
          )}`,
          PREC.postfix - 1,
        ];
      const elem = typeStr(e.elemType, rc);
      let s = elem;
      for (const d of e.dimsExprs) s += `[${exprStr(d, rc, PREC.lambda)}]`;
      for (let i = e.dimsExprs.length; i < e.dims; i++) s += '[]';
      return [`new ${s}`, PREC.postfix - 1];
    }
    case 'array-init': {
      const elem = typeStr(e.elemType, rc);
      const vals = e.values.map((v) => exprStr(v, rc, PREC.lambda)).join(', ');
      return [
        `new ${e.annotatedType ? typeStr(e.annotatedType, rc) : elem + '[]'} { ${vals} }`,
        PREC.postfix - 1,
      ];
    }
    case 'array-length':
      return [`${exprStr(e.array, rc, PREC.postfix)}.length`, PREC.postfix];
    case 'array-load': {
      const arr = exprStr(e.array, rc, PREC.postfix);
      const idx = exprStr(e.index, rc, PREC.lambda);
      return [`${arr}[${idx}]`, PREC.postfix];
    }
    case 'field-get': {
      const captured =
        rc.fieldValues && enclosingTarget(e.target, rc) === e.owner
          ? rc.fieldValues.get(e.owner + '#' + e.name)
          : undefined;
      if (captured) return [exprStr(captured, rc, PREC.postfix), PREC.postfix];
      const fieldName = e.name;
      if (e.target) {
        const outer = enclosingTarget(e, rc);
        if (outer) return [`${resolve(outer, rc)}.this`, PREC.postfix];
        if (e.target.kind === 'this' && e.owner === rc.className) {
          return [`this.${fieldName}`, PREC.postfix];
        }
        const ts = fieldReceiver(e.target, e.owner, e.name, rc);
        return [`${ts}.${fieldName}`, PREC.postfix];
      }

      return [staticFieldName(e.owner, fieldName, rc), PREC.postfix];
    }
    case 'ternary': {
      const c = exprStr(e.cond, rc, PREC.ternary + 1);
      const t = exprStr(e.thenE, rc, PREC.ternary);
      const f = exprStr(e.elseE, rc, PREC.ternary);
      return [`${c} ? ${t} : ${f}`, PREC.ternary];
    }
    case 'bool':
      return [exprStr(e.inner, rc, PREC.postfix), PREC.postfix];
    case 'assign-expr': {
      const target = assignTargetStr(e.target, rc);
      if (e.op) {
        const ex = e.expr;
        if (
          ex.kind === 'binary' &&
          ex.op === e.op &&
          ((ex.left.kind === 'local' &&
            e.target.kind === 'local' &&
            ex.left.slot === (e.target as { slot: number }).slot) ||
            (ex.left.kind === 'this' &&
              e.target.kind === 'field' &&
              (e.target as { target?: Expr }).target?.kind === 'this'))
        ) {
          return [`${target} ${e.op}= ${exprStr(ex.right, rc, PREC.lambda)}`, PREC.assign];
        }
        return [`${target} ${e.op}= ${exprStr(ex, rc, PREC.lambda)}`, PREC.assign];
      }
      const val = exprStr(e.expr, rc, PREC.lambda);
      return [`${target} = ${val}`, PREC.assign];
    }
    case 'concat': {
      let s = '';
      let first = true;
      for (let i = 0; i < e.parts.length; i++) {
        const p = e.parts[i];
        const ps = exprStr(p, rc, first ? PREC.add : PREC.add + 1);
        s = first ? ps : `${s} + ${ps}`;
        first = false;
      }
      return [s, PREC.add];
    }
    case 'lambda': {
      const head =
        e.params.length === 1 && !e.params[0].jtype
          ? e.params[0].name
          : `(${e.params.map((p) => (p.jtype ? `${typeStr(p.jtype, rc)} ${p.name}` : p.name)).join(', ')})`;
      if (e.exprBody !== undefined) {
        return [`${head} -> ${exprStr(e.exprBody, rc, PREC.lambda)}`, PREC.lambda];
      }
      if (!e.body.length) return [`${head} -> {}`, PREC.lambda];
      const body = renderBlock(e.body, rc, 1).join('\n');
      return [`${head} -> {\n${body}\n}`, PREC.lambda];
    }
    case 'method-ref': {
      if (e.isNew) {
        return [`${resolve(e.owner, rc)}::new`, PREC.lambda];
      }
      if (e.target) {
        return [`${exprStr(e.target, rc, PREC.postfix)}::${e.name}`, PREC.lambda];
      }
      return [`${resolve(e.owner, rc)}::${e.name}`, PREC.lambda];
    }
    case 'monitor':
      return [`/* monitor(${exprStr(e.expr, rc, PREC.lambda)}) */`, PREC.postfix];
    case 'raw':
      return [e.text, PREC.postfix];
    case 'sb-chain': {
      const owner = e.jtype?.kind === 'class' ? resolve(e.jtype.name, rc) : 'StringBuilder';
      let s = `new ${owner}()`;
      for (const p of e.parts) s += `.append(${exprStr(p, rc, PREC.lambda)})`;
      return [s, PREC.postfix - 1];
    }
    case 'new-uninit':
      return [`/* new ${e.owner} */`, PREC.postfix];
  }
}

export function inferInitType(e: Expr, rc?: RenderCtx): JType | undefined {
  return initialType(e, rc?.ctx);
}

function enclosingTarget(expr: Expr | undefined, rc: RenderCtx): string | undefined {
  if (expr?.kind === 'this') return rc.className;
  if (expr?.kind === 'outer-this') return expr.owner;
  if (
    expr?.kind !== 'field-get' ||
    !expr.name.startsWith('this$') ||
    enclosingTarget(expr.target, rc) !== expr.owner
  )
    return;
  const outer = outerOf(rc, expr.owner);
  if (
    outer &&
    rc.ctx
      .lookup(expr.owner)
      ?.fields.some(
        (field) =>
          field.name === expr.name &&
          field.descriptor === `L${outer};` &&
          (field.synthetic || field.access & 0x1000),
      )
  )
    return outer;
}

function innerClassCtorInfo(
  owner: string,
  descriptor: string | undefined,
  rc: RenderCtx,
): { simpleName: string; outer: string } | null {
  const ic = rc.ctx.innerClass(owner);
  if (!ic?.outer || ic.access & 0x0008 || !descriptor?.startsWith(`(L${ic.outer};`)) return null;
  return { simpleName: ic.innerName ?? simpleOf(nestedDisplay(owner)), outer: ic.outer };
}

function assignTargetStr(t: AssignTarget, rc: RenderCtx): string {
  switch (t.kind) {
    case 'local':
      return lookupDeclared(rc, t.slot) ?? t.name;
    case 'field': {
      const fieldName = t.name;
      if (t.target) {
        if (t.target.kind === 'this' && t.owner === rc.className) return `this.${fieldName}`;
        return `${fieldReceiver(t.target, t.owner, t.name, rc)}.${fieldName}`;
      }

      return staticFieldName(t.owner, fieldName, rc);
    }
    case 'array':
      return `${exprStr(t.array, rc, PREC.postfix)}[${exprStr(t.index, rc, PREC.lambda)}]`;
  }
}

function fieldReceiver(target: Expr, owner: string, name: string, rc: RenderCtx): string {
  const type =
    target.kind === 'this' ? { kind: 'class', name: rc.className } : expressionType(target);
  if (type?.kind === 'class' && type.name !== owner) {
    const seen = new Set<string>();
    let current: string | null | undefined = type.name;
    while (current && current !== owner && !seen.has(current)) {
      seen.add(current);
      const cls = rc.ctx.lookup(current);
      if (!cls || cls.fields.some((f) => f.name === name))
        return exprStr(
          { kind: 'cast', jtype: { kind: 'class', name: owner }, expr: target },
          rc,
          PREC.postfix,
        );
      current = cls.superName;
    }
  }
  return exprStr(target, rc, PREC.postfix);
}

function staticFieldName(owner: string, name: string, rc: RenderCtx): string {
  const shadowed = [
    ...rc.slotNames.values(),
    ...rc.scopes.flatMap((scope) => [...scope.values()]),
  ].includes(name);
  return owner === rc.className && !shadowed ? name : `${resolve(owner, rc)}.${name}`;
}
