import { renderInitializer } from './initializer.js';
import { hoistMethodLocals } from './members.js';
import { annotatedType, declarationAnnotations } from '../type-annotations.js';
import { annotationStr } from './annotations.js';
import { enclosingClass, isAnonymousClass } from '../../classfile/names.js';
import { DecompileLimitError } from '../budget.js';
import { errorMessage } from '../diagnostics.js';
import { Acc, ClassFile, MethodInfo } from '../../classfile/model.js';
import { JType, parseFieldDescriptor, parseMethodDescriptor } from '../../classfile/types.js';
import { Expr, Stmt, walkStmt } from '../../ast/ast.js';
import { resolveLambda } from '../lambdas.js';
import { decompileMethod } from '../method.js';
import { RenderCtx, renderStmts, renderStmtsHeader, typeStr } from '../printer/index.js';
import {
  anonymousBaseType,
  buildMethodSig,
  ctorHasOuterParam,
  safeSig,
  typeParamStr,
} from './methodsig.js';
import type { ClassGenerator } from './index.js';

export const anonPart: ThisType<ClassGenerator> &
  Pick<ClassGenerator, 'buildAnonInfo' | 'methodRenderCtxFor' | 'methodHeaderFor'> = {
  buildAnonInfo(): void {
    const enclosing = this.cls.name;
    for (const [name, cf] of this.ctx.classes) {
      if (!isAnonymousClass(cf)) continue;
      let parent = enclosingClass(cf);
      const seen = new Set<string>();
      while (parent && parent !== enclosing && !seen.has(parent)) {
        seen.add(parent);
        const owner = this.ctx.lookup(parent);
        if (!owner || !isAnonymousClass(owner)) break;
        parent = enclosingClass(owner);
      }
      if (parent !== enclosing) continue;
      const ctor = cf.methods.find((mm) => mm.name === '<init>');
      if (!ctor && cf.access & Acc.Synthetic) continue;
      const dropFirstArg = ctor ? ctorHasOuterParam(cf, ctor) : false;
      const captureFields: { name: string; index: number; type: JType }[] = [];
      const superArgIndices: number[] = [];
      const ctorBody = ctor ? decompileMethod(this.ctx, cf, ctor) : null;
      const slots = new Map<number, number>();
      let slot = 1;
      for (const [index, type] of (ctor
        ? parseMethodDescriptor(ctor.descriptor).params
        : []
      ).entries()) {
        slots.set(slot, index);
        slot += type.kind === 'prim' && ['long', 'double'].includes(type.name) ? 2 : 1;
      }
      const initializers: Stmt[] = [];
      if (!ctorBody || ctorBody.failed)
        throw new Error(`Anonymous constructor could not be restored: ${cf.name}`);
      let beforeSuper = true;
      for (const stmt of ctorBody.stmts) {
        if (stmt.kind === 'return' && !stmt.expr) continue;
        if (stmt.kind === 'expr') {
          const expr = stmt.expr;
          if (
            beforeSuper &&
            dropFirstArg &&
            expr.kind === 'invoke' &&
            expr.mode === 'static' &&
            expr.owner === 'java/util/Objects' &&
            expr.name === 'requireNonNull' &&
            expr.descriptor === '(Ljava/lang/Object;)Ljava/lang/Object;' &&
            expr.args.length === 1 &&
            expr.args[0].kind === 'local' &&
            expr.args[0].slot === 1
          )
            continue;
          if (expr.kind === 'invoke' && expr.name === '<init>' && expr.superCall) {
            beforeSuper = false;
            const superConstructor = this.ctx.methodInfo(expr.owner, '<init>', expr.descriptor)?.m;
            for (const arg of expr.args) {
              if (
                cf.access & Acc.Enum &&
                superConstructor &&
                (superConstructor.synthetic || superConstructor.access & Acc.Synthetic) &&
                arg.kind === 'const' &&
                arg.ctype === 'null'
              )
                continue;
              if (arg.kind !== 'local' || !slots.has(arg.slot))
                throw new Error(`Unsupported anonymous superclass argument: ${cf.name}`);
              superArgIndices.push(slots.get(arg.slot)!);
            }
            continue;
          }
          if (
            expr.kind === 'assign-expr' &&
            expr.target.kind === 'field' &&
            expr.target.owner === cf.name &&
            expr.target.target?.kind === 'this'
          ) {
            const target = expr.target;
            const field = cf.fields.find((f) => f.name === target.name);
            if (
              field &&
              (field.synthetic || field.access & Acc.Synthetic) &&
              expr.expr.kind === 'local' &&
              slots.has(expr.expr.slot)
            ) {
              if (!field.name.startsWith('this$'))
                captureFields.push({
                  name: field.name,
                  index: slots.get(expr.expr.slot)!,
                  type: parseFieldDescriptor(field.descriptor),
                });
              continue;
            }
          }
        }
        initializers.push(stmt);
      }
      const renderMembers = (captureValues: ReadonlyMap<string, Expr>): string[] => {
        const lines: string[] = [];
        const bodyInitializers = structuredClone(initializers);
        for (const f of cf.fields) {
          if (
            captureFields.some((capture) => capture.name === f.name) ||
            f.synthetic ||
            f.access & Acc.Synthetic
          )
            continue;
          const t = f.signature ? safeSig(f.signature) : null;
          const mods = [
            [Acc.Public, 'public'],
            [Acc.Private, 'private'],
            [Acc.Protected, 'protected'],
            [Acc.Static, 'static'],
            [Acc.Final, 'final'],
            [Acc.Volatile, 'volatile'],
            [Acc.Transient, 'transient'],
          ] as const;
          const prefix = mods
            .filter(([flag]) => f.access & flag)
            .map(([, text]) => text)
            .join(' ');
          const constant = f.access & Acc.Static && f.constantValue ? this.constValueStr(f) : null;
          lines.push(
            ...declarationAnnotations(f.annotations, f.typeAnnotations, 0x13).map((ann) =>
              annotationStr(ann, this),
            ),
          );
          lines.push(
            '',
            `${prefix ? prefix + ' ' : ''}${typeStr(annotatedType(t && 'kind' in t ? t : parseFieldDescriptor(f.descriptor), f.typeAnnotations, this.ctx), this.renderCtxForTypes())} ${f.name}${constant !== null ? ' = ' + constant : ''};`,
          );
        }
        if (bodyInitializers.length && ctor) {
          const rc = this.methodRenderCtxFor(cf, ctor);
          rc.fieldValues = captureValues;
          lines.push(
            ...renderInitializer(hoistMethodLocals(rc, ctor, bodyInitializers), rc, false),
          );
        }
        for (const mm of cf.methods) {
          if (mm.name === '<clinit>') {
            const body = decompileMethod(this.ctx, cf, mm);
            if (body?.failed) throw new Error(body.failed);
            const stmts = body?.stmts.filter((s) => s.kind !== 'return') ?? [];
            if (stmts.length) {
              const rc = this.methodRenderCtxFor(cf, mm);
              lines.push(...renderInitializer(hoistMethodLocals(rc, mm, stmts), rc, true));
            }
            continue;
          }
          if (mm.name === '<init>' || mm.synthetic || (mm.access & 0x0040) !== 0) continue;
          if (
            (mm.access & 0x1000) !== 0 &&
            (mm.name.startsWith('access$') || mm.name.startsWith('lambda$'))
          )
            continue;
          const body = decompileMethod(this.ctx, cf, mm);
          if ((!body && !(mm.access & Acc.Native)) || body?.failed) continue;
          const mrc = this.methodRenderCtxFor(cf, mm);
          mrc.fieldValues = captureValues;
          mrc.scopes.push(new Map());
          try {
            const header = this.methodHeaderFor(cf, mm, mrc);
            lines.push(
              '',
              ...declarationAnnotations(mm.annotations, mm.typeAnnotations, 0x14).map((ann) =>
                annotationStr(ann, this),
              ),
            );
            if (header) {
              if (mm.access & Acc.Native) lines.push(header + ';');
              else if (body)
                lines.push(
                  ...renderStmtsHeader(header, hoistMethodLocals(mrc, mm, body.stmts), mrc),
                );
            }
          } catch (e) {
            if (e instanceof DecompileLimitError) throw e;
            this.ctx.diagnostics.add({
              code: 'ANONYMOUS_METHOD_RENDER_FAILED',
              severity: 'error',
              stage: 'render',
              className: cf.name,
              methodName: mm.name,
              descriptor: mm.descriptor,
              message: errorMessage(e),
            });
          }
        }
        return lines;
      };
      this.anonClasses.set(name, {
        superType: anonymousBaseType(cf),
        captureFields,
        superArgIndices,
        renderMembers,
      });
    }
    for (const [name, cf] of this.ctx.classes) {
      const inner = cf.innerClasses.find((entry) => entry.inner === name);
      if (!cf.enclosing || cf.enclosing.class !== enclosing || !inner?.innerName) continue;
      const innerName = inner.innerName;
      const lctor = cf.methods.find((mm) => mm.name === '<init>');
      const hasOuterRef = lctor
        ? ctorHasOuterParam(cf, lctor)
        : cf.fields.some((f) => f.name === 'this$0');
      this.localClasses.set(name, { simpleName: innerName, dropFirstArg: hasOuterRef });
    }
  },

  methodRenderCtxFor(cf: ClassFile, mm: MethodInfo): RenderCtx {
    const rc: RenderCtx = {
      ctx: this.ctx,
      className: cf.name,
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
    const sig = buildMethodSig(this.ctx, cf, mm);
    rc.returnType = sig.ret;
    sig.slots.forEach((slot, i) => {
      rc.slotNames.set(slot, sig.params[i].name);
      rc.declared.add(slot);
      rc.scopes[0].set(slot, sig.params[i].name);
      if (sig.params[i].type) rc.slotTypes.set(slot, sig.params[i].type);
    });
    for (const lv of mm.code?.localVars ?? []) {
      if (!rc.slotNames.has(lv.index)) rc.slotNames.set(lv.index, lv.name);
      try {
        rc.slotTypes.set(lv.index, parseFieldDescriptor(lv.descriptor));
      } catch {}
    }
    return rc;
  },

  methodHeaderFor(cf: ClassFile, mm: MethodInfo, rc: RenderCtx): string {
    const sig = buildMethodSig(this.ctx, cf, mm);
    const mods: string[] = [];
    if (mm.access & 0x0001) mods.push('public');
    if (mm.access & Acc.Private) mods.push('private');
    if (mm.access & Acc.Protected) mods.push('protected');
    if (mm.access & Acc.Static) mods.push('static');
    if (mm.access & Acc.Native) mods.push('native');
    if (mm.access & Acc.Strict) mods.push('strictfp');
    if (mm.access & Acc.Synchronized) mods.push('synchronized');
    if (mm.access & 0x0010 && mm.name !== '<init>') mods.push('final');
    if (
      cf.access & 0x0200 &&
      !(mm.access & 0x0400) &&
      !(mm.access & 0x0008) &&
      !(mm.access & 0x0002)
    )
      mods.push('default');
    let header = mods.join(' ');
    if (sig.typeParams.length)
      header += `${header ? ' ' : ''}<${sig.typeParams
        .map((param) =>
          typeParamStr(
            param,
            (type) => typeStr(type, rc),
            (ann) => annotationStr(ann, this),
          ),
        )
        .join(', ')}>`;
    const ret = sig.ret;
    header += `${header ? ' ' : ''}${typeStr(ret, rc)} ${mm.name}`;
    header += `(${sig.receiver ? `${typeStr(sig.receiver, rc)} ${sig.receiverName}${sig.params.length ? ', ' : ''}` : ''}${sig.params
      .map((p, i) => {
        const annotations = declarationAnnotations(
          mm.paramAnnotations[i] ?? [],
          mm.typeAnnotations?.filter((ann) => ann.index === i),
          0x16,
        )
          .map((ann) => annotationStr(ann, this))
          .join(' ');
        return `${annotations ? annotations + ' ' : ''}${p.varargs ? typeStr(p.type, rc).replace(/\[\]$/, '...') : typeStr(p.type, rc)} ${p.name}`;
      })
      .join(', ')})`;
    if (sig.thrown.length) header += ` throws ${sig.thrown.map((t) => typeStr(t, rc)).join(', ')}`;
    return header;
  },
};
