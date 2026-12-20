import { AssignTarget, Expr, Stmt } from '../../ast/ast.js';
import type { JType } from '../../classfile/types.js';
import { parseMethodDescriptor } from '../../classfile/types.js';
import type { CFG } from '../../bytecode/cfg.js';
import type { Ctx } from '../context.js';
import { anonSupertype } from '../java/types.js';
import { negate } from './conditions.js';

export function inferInitTypeSimple(e: Expr, ctx?: Ctx): JType | null {
  if (e.kind === 'new') return anonSupertype(e.owner, ctx) ?? { kind: 'class', name: e.owner };
  if (e.kind === 'invoke') {
    try {
      const ret = parseMethodDescriptor(e.descriptor).ret;
      return ret.kind === 'prim' && ret.name === 'void' ? null : ret;
    } catch {
      return null;
    }
  }
  if (e.kind === 'cast') return e.jtype;
  if (e.kind === 'local' || e.kind === 'field-get') return (e as { jtype?: JType }).jtype ?? null;
  return null;
}

export function removeFromTree(list: Stmt[], target: Stmt): void {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] === target) {
      list.splice(i, 1);
      continue;
    }
    const st = list[i];
    switch (st.kind) {
      case 'if':
        removeFromTree(st.thenS, target);
        if (st.elseS) removeFromTree(st.elseS, target);
        break;
      case 'while':
      case 'do-while':
        removeFromTree(st.body, target);
        break;
      case 'for':
        removeFromTree(st.init, target);
        removeFromTree(st.update, target);
        removeFromTree(st.body, target);
        break;
      case 'foreach':
        removeFromTree(st.body, target);
        break;
      case 'switch':
        for (const c of st.cases) removeFromTree(c.body, target);
        break;
      case 'try':
        removeFromTree(st.body, target);
        for (const c of st.catches) removeFromTree(c.body, target);
        if (st.finallyS) removeFromTree(st.finallyS, target);
        break;
      case 'sync':
        removeFromTree(st.body, target);
        break;
      case 'label':
        removeFromTree([st.inner], target);
        break;
      default:
        break;
    }
  }
}

export function dominatesP(cfg: CFG, a: number, b: number): boolean {
  let x = b;
  const seen = new Set<number>();
  while (x !== -1 && !seen.has(x)) {
    if (x === a) return true;
    seen.add(x);
    x = cfg.idom[x];
  }
  return false;
}

function isMonitorExit(s: Stmt, slot?: number): boolean {
  if (s.kind !== 'expr' || s.expr.kind !== 'monitor') return false;
  const m = (s.expr as { expr: Expr }).expr;
  if (m.kind !== 'local') return false;
  return slot === undefined || m.slot === slot;
}

export function stripResourceCloses(
  body: Stmt[],
  resSlot: number,
  protectedRanges: { start: number; end: number }[] = [],
): Stmt[] {
  const isClose = (s: Stmt): boolean =>
    s.kind === 'expr' &&
    s.expr.kind === 'invoke' &&
    s.expr.name === 'close' &&
    s.expr.descriptor === '()V' &&
    !protectedRanges.some(
      (range) =>
        s.expr.kind === 'invoke' &&
        s.expr.bytecodeOffset !== undefined &&
        s.expr.bytecodeOffset >= range.start &&
        s.expr.bytecodeOffset < range.end,
    ) &&
    s.expr.target?.kind === 'local' &&
    (s.expr.target as { slot: number }).slot === resSlot;
  const mentionsResNull = (e: Expr): boolean => {
    if (!e || typeof e !== 'object') return false;
    if (e.kind === 'binary' && (e.op === '==' || e.op === '!=')) {
      const l = e.left as { kind?: string; slot?: number };
      const r = e.right as { kind?: string; slot?: number };
      return (
        (l.kind === 'local' && l.slot === resSlot) || (r.kind === 'local' && r.slot === resSlot)
      );
    }
    return false;
  };
  const isGuardedClose = (s: Stmt): boolean =>
    s.kind === 'if' &&
    !s.elseS &&
    s.thenS.length === 1 &&
    isClose(s.thenS[0]) &&
    mentionsResNull(s.cond);
  const strip = (list: Stmt[]): Stmt[] => {
    const out: Stmt[] = [];
    for (const s of list) {
      if (isClose(s)) continue;
      if (isGuardedClose(s)) continue;
      switch (s.kind) {
        case 'if':
          s.thenS = strip(s.thenS);
          if (s.elseS) s.elseS = strip(s.elseS);
          if (!s.thenS.length && s.elseS && s.elseS.length) {
            s.cond = negate(s.cond);
            s.thenS = s.elseS;
            delete s.elseS;
          } else if (s.elseS && !s.elseS.length) {
            delete s.elseS;
          } else if (!s.thenS.length && (!s.elseS || !s.elseS.length)) {
            continue;
          }
          break;
        case 'while':
        case 'do-while':
          s.body = strip(s.body);
          break;
        case 'for':
          s.body = strip(s.body);
          break;
        case 'foreach':
          s.body = strip(s.body);
          break;
        case 'switch':
          for (const c of s.cases) c.body = strip(c.body);
          break;
        case 'try':
          s.body = strip(s.body);
          for (const c of s.catches) c.body = strip(c.body);
          if (s.finallyS) s.finallyS = strip(s.finallyS);
          break;
        case 'sync':
          s.body = strip(s.body);
          break;
        case 'label': {
          const inner = strip([s.inner]);
          if (!inner.length) continue;
          s.inner = inner[0];
          break;
        }
        default:
          break;
      }
      out.push(s);
    }
    return out;
  };
  return strip(body);
}

export function stripCloseDiamonds(body: Stmt[], resSlot: number, pSlot: number): Stmt[] {
  const isClose = (s: Stmt): boolean =>
    s.kind === 'expr' &&
    s.expr.kind === 'invoke' &&
    s.expr.name === 'close' &&
    s.expr.target?.kind === 'local' &&
    (s.expr.target as { slot: number }).slot === resSlot;
  const isEdge = (s: Stmt): boolean => s.kind === 'continue' || s.kind === 'break';
  const isCloseSeq = (list: Stmt[]): boolean =>
    (list.length === 1 && isClose(list[0])) ||
    (list.length === 2 && isClose(list[0]) && isEdge(list[1]));
  const isSuppressedTry = (s: Stmt): boolean => {
    if (s.kind !== 'try' || !s.catches.length) return false;
    if (!isCloseSeq(s.body)) return false;
    return s.catches.every(
      (c) =>
        (c.body.length === 1 || (c.body.length === 2 && isEdge(c.body[1]))) &&
        c.body[0].kind === 'expr' &&
        c.body[0].expr.kind === 'invoke' &&
        c.body[0].expr.name === 'addSuppressed' &&
        c.body[0].expr.target?.kind === 'local' &&
        (c.body[0].expr.target as { slot: number }).slot === pSlot,
    );
  };
  const armEdge = (list: Stmt[]): Stmt | null =>
    list.length === 2 && isEdge(list[1]) ? list[1] : null;
  const isDiamondCore = (s: Stmt): boolean => {
    if (s.kind !== 'if' || !s.elseS) return false;
    const plainArm = (list: Stmt[]): boolean => isCloseSeq(list);
    const tryArm = (list: Stmt[]): boolean => list.length === 1 && isSuppressedTry(list[0]);
    return (plainArm(s.thenS) && tryArm(s.elseS)) || (tryArm(s.thenS) && plainArm(s.elseS));
  };
  const isDiamond = (s: Stmt): boolean => {
    if (isDiamondCore(s)) return true;
    if (s.kind === 'if' && !s.elseS && s.thenS.length === 1) return isDiamondCore(s.thenS[0]);
    return false;
  };
  const diamondEdge = (s: Stmt): Stmt | null => {
    const core = isDiamondCore(s)
      ? s
      : s.kind === 'if' && s.elseS === undefined && s.thenS.length === 1
        ? s.thenS[0]
        : null;
    if (!core || core.kind !== 'if' || !core.elseS) return null;
    return (
      armEdge(core.thenS) ??
      armEdge(core.elseS) ??
      (core.elseS.length === 1 && core.elseS[0].kind === 'try'
        ? core.elseS[0].body.length === 2
          ? core.elseS[0].body[1]
          : core.elseS[0].catches[0]?.body.length === 2
            ? core.elseS[0].catches[0].body[1]
            : null
        : null)
    );
  };
  const strip = (list: Stmt[]): Stmt[] => {
    const out: Stmt[] = [];
    for (const s of list) {
      if (isDiamond(s)) {
        const e = diamondEdge(s);
        if (e) out.push(e);
        continue;
      }
      switch (s.kind) {
        case 'if':
          s.thenS = strip(s.thenS);
          if (s.elseS) s.elseS = strip(s.elseS);
          if (!s.thenS.length && s.elseS && s.elseS.length) {
            s.cond = negate(s.cond);
            s.thenS = s.elseS;
            delete s.elseS;
          } else if (s.elseS && !s.elseS.length) {
            delete s.elseS;
          } else if (!s.thenS.length && (!s.elseS || !s.elseS.length)) {
            continue;
          }
          break;
        case 'while':
        case 'do-while':
          s.body = strip(s.body);
          break;
        case 'for':
          s.body = strip(s.body);
          break;
        case 'foreach':
          s.body = strip(s.body);
          break;
        case 'switch':
          for (const c of s.cases) c.body = strip(c.body);
          break;
        case 'try':
          s.body = strip(s.body);
          for (const c of s.catches) c.body = strip(c.body);
          if (s.finallyS) s.finallyS = strip(s.finallyS);
          break;
        case 'sync':
          s.body = strip(s.body);
          break;
        case 'label': {
          const inner = strip([s.inner]);
          if (!inner.length) continue;
          s.inner = inner[0];
          break;
        }
        default:
          break;
      }
      out.push(s);
    }
    return out;
  };
  return strip(body);
}

export function stripMonitorExits(body: Stmt[], slot: number): Stmt[] {
  const strip = (list: Stmt[]): Stmt[] => {
    const out: Stmt[] = [];
    for (const st of list) {
      if (isMonitorExit(st, slot)) continue;
      switch (st.kind) {
        case 'if':
          st.thenS = strip(st.thenS);
          if (st.elseS) st.elseS = strip(st.elseS);
          break;
        case 'while':
        case 'do-while':
          st.body = strip(st.body);
          break;
        case 'for':
          st.body = strip(st.body);
          break;
        case 'foreach':
          st.body = strip(st.body);
          break;
        case 'switch':
          for (const c of st.cases) c.body = strip(c.body);
          break;
        case 'try':
          st.body = strip(st.body);
          for (const c of st.catches) c.body = strip(c.body);
          if (st.finallyS) st.finallyS = strip(st.finallyS);
          break;
        case 'sync':
          st.body = strip(st.body);
          break;
        case 'label': {
          const inner = strip([st.inner]);
          if (!inner.length) continue;
          st.inner = inner[0];
          break;
        }
        default:
          break;
      }
      out.push(st);
    }
    return out;
  };
  return strip(body);
}

export function stripTrailingDeep(body: Stmt[], fin: Stmt[]): Stmt[] {
  if (!fin.length) return body;
  for (const st of body) {
    switch (st.kind) {
      case 'if':
        st.thenS = stripTrailingDeep(st.thenS, fin);
        if (st.elseS) st.elseS = stripTrailingDeep(st.elseS, fin);
        break;
      case 'while':
      case 'do-while':
        st.body = stripTrailingDeep(st.body, fin);
        break;
      case 'for':
        st.body = stripTrailingDeep(st.body, fin);
        break;
      case 'foreach':
        st.body = stripTrailingDeep(st.body, fin);
        break;
      case 'switch':
        for (const c of st.cases) c.body = stripTrailingDeep(c.body, fin);
        break;
      case 'try':
        st.body = stripTrailingDeep(st.body, fin);
        for (const c of st.catches) c.body = stripTrailingDeep(c.body, fin);
        break;
      case 'sync':
        st.body = stripTrailingDeep(st.body, fin);
        break;
      default:
        break;
    }
  }
  return stripTrailing(body, fin);
}

function stripTrailing(body: Stmt[], fin: Stmt[]): Stmt[] {
  if (!fin.length) return body;
  if (body.length >= fin.length) {
    const tail = body.slice(body.length - fin.length);
    let ok = true;
    for (let i = 0; i < fin.length; i++) {
      if (JSON.stringify(normalizeStmt(tail[i])) !== JSON.stringify(normalizeStmt(fin[i])))
        ok = false;
    }
    if (ok) return body.slice(0, body.length - fin.length);
  }
  if (
    body.length >= fin.length + 1 &&
    ['return', 'break', 'continue', 'throw'].includes(body[body.length - 1].kind)
  ) {
    const mid = body.slice(body.length - 1 - fin.length, body.length - 1);
    let ok = true;
    for (let i = 0; i < fin.length; i++) {
      if (JSON.stringify(normalizeStmt(mid[i])) !== JSON.stringify(normalizeStmt(fin[i])))
        ok = false;
    }
    if (ok) return [...body.slice(0, body.length - 1 - fin.length), body[body.length - 1]];
  }
  return body;
}

function normalizeStmt(s: Stmt): unknown {
  switch (s.kind) {
    case 'expr': {
      const e = s.expr;
      if (e.kind === 'assign-expr' && e.target.kind === 'local') {
        return { a: normalizeTarget(e.target), op: e.op ?? null, e: normalizeExpr(e.expr) };
      }
      return { x: normalizeExpr(e) };
    }
    case 'if':
      return {
        i: normalizeExpr(s.cond),
        t: s.thenS.map(normalizeStmt),
        ...(s.elseS ? { e: s.elseS.map(normalizeStmt) } : {}),
      };
    case 'return':
      return { r: s.expr ? normalizeExpr(s.expr) : null };
    case 'throw':
      return { w: normalizeExpr(s.expr) };
    case 'while':
      return {
        s: s.kind,
        label: s.label ?? null,
        c: s.cond ? normalizeExpr(s.cond) : null,
        b: s.body.map(normalizeStmt),
      };
    case 'do-while':
      return {
        s: s.kind,
        label: s.label ?? null,
        c: normalizeExpr(s.cond),
        b: s.body.map(normalizeStmt),
      };
    case 'for':
      return {
        s: s.kind,
        label: s.label ?? null,
        i: s.init.map(normalizeStmt),
        c: s.cond ? normalizeExpr(s.cond) : null,
        u: s.update.map(normalizeStmt),
        b: s.body.map(normalizeStmt),
      };
    case 'foreach':
      return {
        s: s.kind,
        label: s.label ?? null,
        ty: typeKey(s.varJType),
        v: s.varName,
        slot: s.varSlot ?? null,
        it: normalizeExpr(s.iterable),
        b: s.body.map(normalizeStmt),
      };
    case 'switch':
      return {
        s: s.kind,
        sub: normalizeExpr(s.subject),
        sm: s.stringMode ?? false,
        em: s.enumMode ? { c: s.enumMode.enumClass, l: s.enumMode.labels } : null,
        pm: s.patternMode ?? false,
        c: s.cases.map((c) => ({
          l: c.labels,
          d: c.hasDefault ?? false,
          b: c.body.map(normalizeStmt),
        })),
      };
    case 'try':
      return {
        s: s.kind,
        b: s.body.map(normalizeStmt),
        c: s.catches.map((c) => ({
          t: c.type,
          at: c.annotatedTypes?.map(typeKey),
          sl: c.varSlot ?? null,
          b: c.body.map(normalizeStmt),
        })),
        r:
          s.resources?.map((r) => ({
            t: typeKey(r.jtype),
            n: r.name,
            sl: r.slot,
            i: r.init ? normalizeExpr(r.init) : null,
          })) ?? [],
        ...(s.finallyS ? { f: s.finallyS.map(normalizeStmt) } : {}),
      };
    case 'sync':
      return { s: s.kind, m: normalizeExpr(s.monitor), b: s.body.map(normalizeStmt) };
    case 'label':
      return { s: s.kind, l: s.label, n: normalizeStmt(s.inner) };
    case 'local-decl':
      return {
        s: s.kind,
        t: typeKey(s.jtype),
        n: s.name,
        sl: s.slot ?? null,
        ...(s.init ? { i: normalizeExpr(s.init) } : {}),
      };
    case 'assert':
      return { s: s.kind, c: normalizeExpr(s.cond), m: s.msg ? normalizeExpr(s.msg) : null };
    case 'break':
    case 'continue':
      return { s: s.kind, ...(s.label ? { l: s.label } : {}) };
    case 'bad':
      return { s: s.kind, t: s.text };
  }
}

function normalizeExpr(e: Expr): unknown {
  if (!e || typeof e !== 'object') return null;
  switch (e.kind) {
    case 'const':
      return { c: e.ctype, v: String(e.value), bits: e.rawBits ?? null };
    case 'local':
      return { l: e.slot, ty: e.jtype ? typeKey(e.jtype) : null };
    case 'this':
      return { t: 1 };
    case 'invoke':
      return {
        i: e.name,
        o: e.owner,
        d: e.descriptor,
        m: e.mode,
        sc: e.superCall ?? false,
        el: e.eraseResult ?? false,
        erased: e.erasedLambda ?? false,
        boot: e.bootstrap
          ? { n: e.bootstrap.name, i: e.bootstrap.index, it: e.bootstrap.interfaces ?? [] }
          : null,
        t: e.target ? normalizeExpr(e.target) : null,
        a: e.args.map(normalizeExpr),
      };
    case 'field-get':
      return {
        f: e.name,
        o: e.owner,
        ty: e.jtype ? typeKey(e.jtype) : null,
        t: e.target ? normalizeExpr(e.target) : null,
      };
    case 'binary':
      return {
        b: e.op,
        nan: e.nanResult ?? null,
        fc: e.floatingComparison ?? false,
        l: normalizeExpr(e.left),
        r: normalizeExpr(e.right),
      };
    case 'unary':
      return { u: e.op, e: normalizeExpr(e.operand) };
    case 'array-load':
      return {
        al: 1,
        ty: e.jtype ? typeKey(e.jtype) : null,
        a: normalizeExpr(e.array),
        i: normalizeExpr(e.index),
      };
    case 'cast':
      return { cast: typeKey(e.jtype), e: normalizeExpr(e.expr) };
    case 'monitor':
      return { m: normalizeExpr((e as { expr: Expr }).expr) };
    case 'assign-expr':
      return { as: normalizeTarget(e.target), op: e.op ?? null, v: normalizeExpr(e.expr) };
    case 'ternary':
      return {
        q: normalizeExpr(e.cond),
        ty: e.jtype ? typeKey(e.jtype) : null,
        a: normalizeExpr(e.thenE),
        b: normalizeExpr(e.elseE),
      };
    case 'bool':
      return { bl: normalizeExpr(e.inner) };
    case 'instanceof':
      return { io: normalizeExpr(e.expr), ty: typeKey(e.checkType), bind: e.bindName ?? null };
    case 'new':
      return {
        nw: e.owner,
        d: e.descriptor ?? null,
        a: e.args.map(normalizeExpr),
        o: e.outer ? normalizeExpr(e.outer) : null,
      };
    case 'new-array':
      return { na: typeKey(e.elemType), dims: e.dims, d: e.dimsExprs.map(normalizeExpr) };
    case 'array-init':
      return { ai: typeKey(e.elemType), v: e.values.map(normalizeExpr) };
    case 'array-length':
      return { len: normalizeExpr(e.array) };
    case 'super':
      return { sp: 1 };
    case 'outer-this':
      return { ot: e.owner };
    case 'class-literal':
      return { cl: typeKey(e.jtype) };
    case 'method-ref':
      return {
        mr: e.name,
        o: e.owner,
        d: e.descriptor,
        k: e.kindRef ?? null,
        t: e.target ? normalizeExpr(e.target) : null,
        n: e.isNew ? 1 : 0,
      };
    case 'lambda':
      return {
        lb: e.params.map((p) => (p.jtype ? typeKey(p.jtype) : null)),
        e: e.exprBody ? normalizeExpr(e.exprBody) : null,
        b: e.body.map(normalizeStmt),
      };
    case 'concat':
      return {
        cc: e.parts.map(normalizeExpr),
        ty: e.jtype ? typeKey(e.jtype) : null,
        t: e.partTypes?.map((t) => (t ? typeKey(t) : null)) ?? null,
      };
    case 'sb-chain':
      return { sb: e.parts.map(normalizeExpr), ty: e.jtype ? typeKey(e.jtype) : null };
    case 'raw':
      return { rw: e.text };
    case 'new-uninit':
      return { nu: e.owner, u: e.uid };
    default:
      return { k: (e as unknown as { kind: string }).kind };
  }
}

function normalizeTarget(t: AssignTarget): unknown {
  switch (t.kind) {
    case 'local':
      return { l: t.slot, ty: t.jtype ? typeKey(t.jtype) : null };
    case 'field':
      return {
        f: t.name,
        o: t.owner,
        ty: t.jtype ? typeKey(t.jtype) : null,
        t: t.target ? normalizeExpr(t.target) : null,
      };
    case 'array':
      return { ar: normalizeExpr(t.array), i: normalizeExpr(t.index) };
  }
}

function typeKey(t: JType): string {
  switch (t.kind) {
    case 'prim':
      return t.name;
    case 'class':
      return `${t.owner ? `${typeKey(t.owner)}$` : ''}${t.name}${t.args?.length ? `<${t.args.map(typeKey).join(',')}>` : ''}`;
    case 'array':
      return typeKey(t.elem) + '[]';
    case 'typevar':
      return t.name;
    case 'wildcard':
      return t.bound ? `+${typeKey(t.bound)}` : t.superBound ? `-${typeKey(t.superBound)}` : '*';
    default:
      return '?';
  }
}
