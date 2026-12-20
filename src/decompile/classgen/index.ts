import { declarationAnnotations, annotatedType, annotatedTypeParams } from '../type-annotations.js';
import { formatJavaSource } from '../format/index.js';
import { OutputLines } from '../budget.js';
import type { AnonInfo } from '../printer/context.js';
import {
  diagnosticStatus,
  type DecompileDiagnostic,
  type DecompileStatus,
} from '../diagnostics.js';
import { Acc, ClassFile, FieldInfo, MethodInfo } from '../../classfile/model.js';
import { JType, parseClassSignature, parseFieldDescriptor } from '../../classfile/types.js';
import { Ctx } from '../context.js';
import { isAnonymousClass } from '../../classfile/names.js';
import { simpleOf, typeStr, exprStr, RenderCtx } from '../printer/index.js';
import {
  MethodSigInfo,
  buildMethodSig,
  sigType,
  typeParamStr,
  ctorHasOuterParam,
} from './methodsig.js';
import { annotationStr } from './annotations.js';
import { anonPart } from './anon.js';
import { membersPart } from './members.js';
import { MethodLocations, type MethodLocation } from './method-locations.js';

export { buildMethodSig } from './methodsig.js';
export { annotationStr } from './annotations.js';
export type { MethodSigInfo } from './methodsig.js';

export interface ClassSource {
  name: string;
  path: string;
  source: string;
  status: DecompileStatus;
  diagnostics: DecompileDiagnostic[];
  nestedIn?: string;
  methodLocations?: MethodLocation[];
}

export type NestedSource = Pick<ClassSource, 'source' | 'methodLocations'>;

export function generateClass(
  ctx: Ctx,
  cls: ClassFile,
  standalone: boolean,
  nestedBodies: NestedSource[] = [],
  ownNested: Set<string> = new Set(),
): ClassSource {
  const gen = new ClassGenerator(ctx, cls, standalone, nestedBodies, ownNested);
  return gen.generate();
}

export class ClassGenerator {
  out: string[];
  methodMarks?: MethodLocations;
  refs = new Set<string>();
  nameResolver: (internal: string) => string = (n) => this.ctx.className(n);
  anonClasses = new Map<string, AnonInfo>();
  localClasses = new Map<string, { simpleName: string; dropFirstArg: boolean }>();
  isEnum = false;
  isInterface = false;
  isAnnotation = false;
  isRecord = false;
  methodSignatureCache = new Map<string, MethodSigInfo>();

  constructor(
    readonly ctx: Ctx,
    readonly cls: ClassFile,
    readonly standalone: boolean,
    readonly nestedBodies: NestedSource[] = [],
    readonly ownNested: Set<string> = new Set(),
  ) {
    this.out = new OutputLines(ctx.budget);
  }

  generate(): ClassSource {
    this.ctx.budget.check();
    const simple0 = this.cls.name.slice(
      Math.max(this.cls.name.lastIndexOf('/'), this.cls.name.lastIndexOf('$')) + 1,
    );
    if (isAnonymousClass(this.cls)) {
      this.ctx.diagnostics.add({
        code: 'MISSING_ENCLOSING_CLASS',
        severity: 'warning',
        stage: 'render',
        className: this.cls.name,
        message: 'Anonymous classes require their enclosing class for source generation',
      });
      return {
        name: this.cls.name,
        path: `_${simple0}.skip`,
        source: `/* anonymous class ${this.cls.name} requires enclosing class */\n`,
        status: 'partial',
        diagnostics: this.ctx.diagnostics.snapshot(),
      };
    }
    this.nameResolver = this.buildResolver();
    this.buildAnonInfo();
    this.nameResolver = (n) => this.ctx.className(n);
    this.renderBody();
    const imports = this.computeImports();
    this.out = new OutputLines(this.ctx.budget);

    this.nameResolver = this.buildResolver();
    this.refs = new Set();
    this.buildAnonInfo();
    const head = new OutputLines(this.ctx.budget);
    const pkg = this.cls.name.includes('/')
      ? this.cls.name.slice(0, this.cls.name.lastIndexOf('/')).replace(/\//g, '.')
      : '';
    if (this.standalone) {
      head.push(...this.bannerLines(), '');
      if (pkg) head.push(`package ${pkg};`, '');
      if (imports.length) head.push(...imports.map((i) => `import ${i};`), '');
    }
    if (this.ctx.opts.methodLocations) this.methodMarks = new MethodLocations(this.cls.name);
    this.renderBody();
    let body = [...head, ...this.out].join('\n');
    if (this.nestedBodies.length) {
      const i = body.lastIndexOf('}');
      const indent = this.standalone ? '' : '    ';
      const nestedText = this.nestedBodies
        .map((b) =>
          b.source
            .split('\n')
            .map((l) => (l ? indent + '    ' + l : l))
            .join('\n'),
        )
        .join('\n');
      body = body.slice(0, i) + nestedText + '\n' + indent + body.slice(i);
    }
    this.ctx.budget.previewSource(body);
    const source = formatJavaSource(body + '\n', this.ctx.opts.javaFormat, this.ctx.budget);
    const methodLocations = this.methodMarks?.resolve(source, head, this.out, this.nestedBodies);
    this.ctx.budget.check();
    if (this.standalone) this.ctx.budget.outputChars(source.length);
    const simple = this.memberName(simpleOf(this.ctx.className(this.cls.name)));
    return {
      name: this.cls.name,
      path: (pkg ? pkg.replace(/\./g, '/') + '/' : '') + simple + '.java',
      source,
      ...(methodLocations && { methodLocations }),
      status: diagnosticStatus(this.ctx.diagnostics.snapshot()),
      diagnostics: this.ctx.diagnostics.snapshot(),
    };
  }

  bannerLines(): string[] {
    const banner = this.ctx.opts.banner;
    if (banner === false) return [];
    const text = typeof banner === 'string' && banner.trim() ? banner.trim() : null;
    if (text) {
      return ['/*', ...text.split('\n').map((l) => ` * ${l}`.trimEnd()), ' */'];
    }
    return [
      '/*',
      ' * Decompiled with jar-analyzer jsd',
      ' *',
      ' * jsd: a pure JavaScript Java bytecode decompiler',
      ' */',
    ];
  }

  computeImports(): string[] {
    const bySimple = new Map<string, string[]>();
    for (const r of this.refs) {
      const display = this.ctx.className(r);
      const simple = simpleOf(display);
      if (/^\d+$/.test(simple)) continue;
      if (this.ownNested.has(r)) continue;
      if (this.localClasses.has(r)) continue;
      if (!bySimple.has(simple)) bySimple.set(simple, []);
      bySimple.get(simple)!.push(display);
    }
    const imports: string[] = [];
    for (const [simple, names] of bySimple) {
      const unique = [...new Set(names)];
      if (unique.length > 1) continue;
      const full = unique[0];
      if (full.startsWith('java.lang.') && !full.slice('java.lang.'.length).includes('.')) continue;
      const pkg = this.cls.name.includes('/')
        ? this.cls.name.slice(0, this.cls.name.lastIndexOf('/')).replace(/\//g, '.')
        : '';
      const importPkg = full.includes('.') ? full.slice(0, full.lastIndexOf('.')) : '';
      const typeIsNested =
        full.slice(pkg ? 0 : 0, full.lastIndexOf('.')).includes('.') &&
        !/[A-Z]/.test(full.slice(full.lastIndexOf('.') + 1));
      void typeIsNested;
      if (importPkg === pkg && !full.slice(pkg.length + 1).includes('.')) continue;
      if (full === this.ctx.className(this.cls.name)) continue;
      imports.push(full);
      void simple;
    }
    imports.sort();
    return imports;
  }

  buildResolver(): (internal: string) => string {
    const bySimple = new Map<string, Set<string>>();
    for (const r of this.refs) {
      const display = this.ctx.className(r);
      const simple = simpleOf(display);
      if (!bySimple.has(simple)) bySimple.set(simple, new Set());
      bySimple.get(simple)!.add(display);
    }
    const selfSimple = simpleOf(this.ctx.className(this.cls.name));
    void selfSimple;
    return (internal: string) => {
      const display = this.ctx.className(internal);
      this.refs.add(internal);
      const simple = simpleOf(display);
      if (/^\d+$/.test(simple)) return display;
      if (this.ownNested.has(internal))
        return this.ctx.innerClass(internal)?.outer === this.cls.name ? simple : display;
      const lc = this.localClasses.get(internal);
      if (lc) return lc.simpleName;
      const candidates = bySimple.get(simple);
      if (candidates && candidates.size > 1) return display;

      if (!this.standalone && display !== this.ctx.className(this.cls.name)) return display;
      if (display === this.ctx.className(this.cls.name)) {
        const member = this.ctx.innerClass(this.cls.name);
        if (
          !this.standalone &&
          member?.outer &&
          member.access & Acc.Static &&
          this.cls.superName !== 'java/lang/Object'
        )
          return display;
        return simple;
      }
      const pkg = this.cls.name.includes('/')
        ? this.cls.name.slice(0, this.cls.name.lastIndexOf('/'))
        : '';
      if (
        pkg &&
        internal.startsWith(pkg + '/') &&
        !internal.slice(pkg.length + 1).includes('/') &&
        !internal.slice(pkg.length + 1).includes('$')
      ) {
        return simple;
      }
      return simple;
    };
  }

  renderBody(): void {
    this.renderClassAnnotations();
    const header = this.classHeader();
    this.out.push(header + ' {');
    this.renderMembers();
    this.renderDynamicConstants();
    this.out.push('}');
  }

  renderDynamicConstants(): void {
    for (const { name, handleName, params } of this.ctx.dynamicConcats.get(this.cls)?.values() ??
      []) {
      const declarations = params.map((type, i) => `${this.renderType(type)} arg${i}`).join(', ');
      const args = params.map((_, i) => `arg${i}`).join(', ');
      this.out.push(`
    private static java.lang.String ${name}(${declarations}) {
        try {
            return (java.lang.String) ${handleName}().invokeExact(${args});
        } catch (java.lang.RuntimeException | java.lang.Error error) {
            throw error;
        } catch (java.lang.Throwable error) {
            throw new java.lang.AssertionError(error);
        }
    }
`);
    }

    for (const { name, handleName, selector } of this.ctx.dynamicSwitches.get(this.cls)?.values() ??
      []) {
      this.out.push(`
    private static int ${name}(${this.renderType(selector)} value, int restart) {
        try {
            return (int) ${handleName}().invokeExact(value, restart);
        } catch (java.lang.RuntimeException | java.lang.Error error) {
            throw error;
        } catch (java.lang.Throwable error) {
            throw new java.lang.AssertionError(error);
        }
    }
`);
    }
    for (const { name, expr, type } of this.ctx.dynamicConstants.get(this.cls)?.values() ?? []) {
      const state = name + '$State';
      const t = this.renderType(type);
      const value = exprStr(expr, this.renderCtxForTypes());
      this.out.push(`
    ${this.isInterface ? '' : 'private static '}class ${state} {
        static java.lang.Object value;
        static java.lang.Error error;
        static boolean resolved;
    }
    private static ${t} ${name}() {
        synchronized (${state}.class) {
            if (${state}.error != null) throw ${state}.error;
            if (!${state}.resolved) {
                try {
                    ${state}.value = ${value};
                    ${state}.resolved = true;
                } catch (java.lang.Throwable cause) {
                    ${state}.error = cause instanceof java.lang.Error ? (java.lang.Error) cause : new java.lang.BootstrapMethodError(cause);
                    throw ${state}.error;
                }
            }
            return (${t}) ${state}.value;
        }
    }
`);
    }
  }

  classHeader(): string {
    let a = this.cls.access;
    const icSelf = this.cls.innerClasses.find((x) => x.inner === this.cls.name);
    if (icSelf && !this.standalone) a |= icSelf.access & 0x0008 ? 0x0008 : 0;
    if (!this.standalone && !icSelf?.outer && this.cls.enclosing) {
      const lc = this.cls.methods.find((mm) => mm.name === '<init>');
      if (!lc || !ctorHasOuterParam(this.cls, lc)) {
        a |= 0x0008;
      }
    }
    if (icSelf && !this.standalone) {
      const visibility = Acc.Private | Acc.Protected | Acc.Public;
      a = (a & ~visibility) | (icSelf.access & visibility);
    }
    if (icSelf && !this.standalone && icSelf.access & 0x0010) a |= 0x0010;
    if (icSelf && !this.standalone && icSelf.access & 0x0400) a |= 0x0400;
    this.isEnum = (a & Acc.Enum) !== 0;
    this.isInterface = (a & Acc.Interface) !== 0;
    this.isAnnotation = (a & Acc.Annotation) !== 0;
    this.isRecord = this.cls.recordComponents.length > 0;
    const mods: string[] = [];
    const isEnumCls = (a & Acc.Enum) !== 0;
    if (a & Acc.Public) mods.push('public');
    else if (a & Acc.Private) mods.push('private');
    else if (a & Acc.Protected) mods.push('protected');
    if (a & Acc.Final && !isEnumCls) mods.push('final');
    if (a & Acc.Abstract && !isEnumCls) mods.push('abstract');
    if (a & Acc.Static && !this.standalone && !isEnumCls) mods.push('static');
    if (a & Acc.Strict) mods.push('strictfp');
    if (this.cls.permitted.length && !isEnumCls) mods.push('sealed');
    else if (
      !(a & Acc.Final) &&
      !isEnumCls &&
      !this.isRecord &&
      [this.cls.superName, ...this.cls.interfaces].some(
        (parent) => parent && this.ctx.lookup(parent)?.permitted.includes(this.cls.name),
      )
    )
      mods.push('non-sealed');
    const simple = simpleOf(this.ctx.className(this.cls.name));
    const displayName = this.memberName(simple);

    let header = mods.join(' ');
    if (this.isAnnotation) header += (header ? ' ' : '') + '@interface';
    else if (this.isInterface) header += (header ? ' ' : '') + 'interface';
    else if (this.isEnum) header += (header ? ' ' : '') + 'enum';
    else if (this.isRecord) header += (header ? ' ' : '') + 'record';
    else header += (header ? ' ' : '') + 'class';
    header += ` ${displayName}`;

    let sig: ReturnType<typeof parseClassSignature> | undefined;
    if (this.cls.signature) {
      try {
        sig = parseClassSignature(this.cls.signature);
      } catch {}
    }
    if (sig)
      sig.typeParams = annotatedTypeParams(
        sig.typeParams,
        this.cls.typeAnnotations,
        0x00,
        this.ctx,
      );
    if (sig && 'typeParams' in sig && sig.typeParams.length) {
      header += `<${sig.typeParams
        .map((tp) =>
          typeParamStr(
            tp,
            (t) => this.renderType(t),
            (ann) => annotationStr(ann, this),
          ),
        )
        .join(', ')}>`;
    }

    if (this.isRecord) {
      const comps = this.cls.recordComponents.map((c) => {
        const t = sigType(c.signature) ?? parseFieldDescriptor(c.descriptor);
        const field = this.cls.fields.find((f) => f.name === c.name);
        const annotations = [...c.annotations, ...(field?.annotations ?? [])];
        const rendered = [
          ...new Set(
            declarationAnnotations(annotations, c.typeAnnotations, 0x13).map((a) =>
              annotationStr(a, this),
            ),
          ),
        ]
          .filter(Boolean)
          .join(' ');
        return `${rendered ? rendered + ' ' : ''}${this.renderType(annotatedType(t, c.typeAnnotations, this.ctx))} ${c.name}`;
      });
      header += `(${comps.join(', ')})`;
    }

    const superName = this.cls.superName;
    if (
      !this.isEnum &&
      !this.isRecord &&
      !this.isInterface &&
      superName &&
      (superName !== 'java/lang/Object' ||
        this.cls.typeAnnotations?.some((a) => a.targetType === 0x10 && a.index === 65535))
    ) {
      header += ` extends ${this.renderType(
        annotatedType(
          sig?.superType ?? { kind: 'class', name: superName },
          this.cls.typeAnnotations?.filter((a) => a.targetType === 0x10 && a.index === 65535),
          this.ctx,
        ),
      )}`;
    }
    if (this.isInterface && superName && superName !== 'java/lang/Object') {
    }
    const ifaces = this.cls.interfaces.filter((i) => i !== 'java/lang/annotation/Annotation');
    if (ifaces.length) {
      const kw = this.isInterface ? ' extends' : ' implements';
      header +=
        kw +
        ' ' +
        ifaces
          .map((i) => {
            const type = sig?.interfaces.find((t) => t.kind === 'class' && t.name === i);
            return this.renderType(
              annotatedType(
                type ?? { kind: 'class', name: i },
                this.cls.typeAnnotations?.filter(
                  (a) => a.targetType === 0x10 && a.index === this.cls.interfaces.indexOf(i),
                ),
                this.ctx,
              ),
            );
          })
          .join(', ');
    }
    if (this.cls.permitted.length && !isEnumCls) {
      header += ' permits ' + this.cls.permitted.map((i) => this.resolve(i)).join(', ');
    }
    return header;
  }

  memberName(simple: string): string {
    const local = this.localClasses.get(this.cls.name);
    if (local && !this.standalone) return local.simpleName;
    const ic = this.cls.innerClasses.find((x) => x.inner === this.cls.name);
    if (!this.standalone && ic?.innerName) return ic.innerName;
    return ic?.innerName ?? simple;
  }

  renderType(t: JType): string {
    return typeStr(t, this.renderCtxForTypes());
  }

  renderCtxForTypes(): RenderCtx {
    return {
      ctx: this.ctx,
      className: this.cls.name,
      slotNames: new Map(),
      declared: new Set(),
      slotTypes: new Map(),
      refs: this.refs,
      nameResolver: this.nameResolver,
      scopes: [new Map()],
    };
  }

  resolve(internal: string): string {
    this.refs.add(internal);
    return this.nameResolver(internal);
  }

  renderClassAnnotations(): void {
    for (const ann of this.cls.annotations) {
      this.out.push(annotationStr(ann, this));
    }
  }

  methodSignature(m: MethodInfo): MethodSigInfo {
    const cached = this.methodSignatureCache.get(m.name + m.descriptor);
    if (cached) return cached;
    const info = buildMethodSig(this.ctx, this.cls, m);
    this.methodSignatureCache.set(m.name + m.descriptor, info);
    return info;
  }
}

export interface ClassGenerator {
  buildAnonInfo(): void;
  methodRenderCtxFor(cf: ClassFile, mm: MethodInfo): RenderCtx;
  methodHeaderFor(cf: ClassFile, mm: MethodInfo, rc: RenderCtx): string;
  renderMembers(): void;
  renderField(f: FieldInfo): void;
  shouldSkipMethod(m: MethodInfo): boolean;
  renderMethod(m: MethodInfo): void;
  enumConstantArgs(): Map<string, string>;
  filterClinit(stmts: import('../../ast/ast.js').Stmt[]): import('../../ast/ast.js').Stmt[];
  methodHeader(
    m: MethodInfo,
    sig: MethodSigInfo,
    rc: RenderCtx,
  ): { header: string; offset: number; length: number };
  methodRenderCtx(m: MethodInfo, stmts?: import('../../ast/ast.js').Stmt[]): RenderCtx;
  constValueStr(f: FieldInfo): string | null;
}

Object.assign(ClassGenerator.prototype, anonPart, membersPart);
