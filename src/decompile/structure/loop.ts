import { Expr, Stmt } from '../../ast/ast.js';
import { StructFail } from './types.js';
import type { LoopInfo, WalkCtx, Breakable } from './types.js';
import { negate } from './conditions.js';
import { dominatesP } from './stmtstrip.js';
import type { Structurer } from './index.js';

function inductionSlot(s: Stmt): number | null {
  if (s.kind !== 'expr') return null;
  const e = s.expr;
  if (e.kind === 'unary' && (e.op === 'x++' || e.op === 'x--') && e.operand.kind === 'local')
    return e.operand.slot;
  if (e.kind === 'assign-expr' && e.target.kind === 'local') {
    const ex = e.expr;
    if (
      ex.kind === 'binary' &&
      ex.op === '+' &&
      ex.left.kind === 'local' &&
      ex.left.slot === (e.target as { slot: number }).slot &&
      ex.right.kind === 'const' &&
      (ex.right.ctype === 'int' || ex.right.ctype === 'long')
    ) {
      return (e.target as { slot: number }).slot;
    }
  }
  return null;
}

function condInvolvesSlot(cond: Expr, slot: number): boolean {
  if (cond.kind !== 'binary' || !['<', '<=', '>', '>=', '!=', '=='].includes(cond.op)) return false;
  let found = false;
  const walk = (e: Expr): void => {
    if (!e || typeof e !== 'object') return;
    if (e.kind === 'local' && e.slot === slot) found = true;
    switch (e.kind) {
      case 'binary':
        walk(e.left);
        walk(e.right);
        break;
      case 'unary':
        walk(e.operand);
        break;
      case 'cast':
        walk(e.expr);
        break;
      default:
        break;
    }
  };
  walk(cond.left);
  walk(cond.right);
  return found;
}

function stmtAssignsSlot(s: Stmt, slot: number): boolean {
  if (s.kind !== 'expr') return false;
  const e = s.expr;
  if (e.kind === 'assign-expr' && e.target.kind === 'local')
    return (e.target as { slot: number }).slot === slot;
  if (
    e.kind === 'unary' &&
    ['x++', 'x--', '++x', '--x'].includes(e.op) &&
    e.operand.kind === 'local'
  )
    return e.operand.slot === slot;
  return false;
}

function stmtTerminates(s: Stmt, loopLabel?: string, inSwitch = false): boolean {
  switch (s.kind) {
    case 'break':
      return s.label ? s.label === loopLabel : !inSwitch;
    case 'continue':
    case 'return':
    case 'throw':
      return true;
    case 'if':
      return (
        !!s.elseS &&
        blockTerminates(s.thenS, loopLabel, inSwitch) &&
        blockTerminates(s.elseS, loopLabel, inSwitch)
      );
    case 'label':
      return stmtTerminates(s.inner, loopLabel, inSwitch);
    case 'switch':
      return (
        s.cases.length > 0 &&
        s.cases.some((c) => c.hasDefault) &&
        s.cases.every((c) => blockTerminates(c.body, loopLabel, true))
      );
    default:
      return false;
  }
}

function blockTerminates(body: Stmt[], loopLabel?: string, inSwitch = false): boolean {
  const last = body[body.length - 1];
  return last ? stmtTerminates(last, loopLabel, inSwitch) : false;
}

export const loopPart: ThisType<Structurer> &
  Pick<Structurer, 'handleLoop' | 'makeLoopBreakable' | 'loopAfter' | 'recoverFor'> = {
  handleLoop(
    loop: LoopInfo,
    enterAt: number,
    nodes: Set<number>,
    follow: Set<number>,
    wctx: WalkCtx,
    stmts: Stmt[],
  ): number {
    const header = loop.header;
    const loopNodes = new Set([...loop.blocks].filter((x) => nodes.has(x)));
    this.structuredLoops.add(header);
    if (this.t(header).t === 'switch') {
      const join = this.cfg.ipdom[header];
      if (join >= 0 && !loopNodes.has(join)) {
        const pending = [...this.cfg.blocks[header].succs];
        const seen = new Set<number>();
        while (pending.length) {
          const block = pending.pop()!;
          if (
            block === join ||
            block === header ||
            seen.has(block) ||
            !nodes.has(block) ||
            !dominatesP(this.cfg, header, block)
          )
            continue;
          seen.add(block);
          loopNodes.add(block);
          pending.push(...this.cfg.blocks[block].succs);
        }
      }
    }

    let sharedExit = -1;
    if (this.t(header).t === 'none') {
      const forwards = new Set<number>();
      let jumps = 0;
      for (const block of loopNodes)
        for (const successor of this.cfg.blocks[block].succs) {
          if (loopNodes.has(successor) || !nodes.has(successor)) continue;
          const term = this.t(successor);
          if (term.t === 'throw' || term.t === 'return') continue;
          if (term.t === 'goto' && !this.sim.stmts[successor].length) {
            forwards.add(term.target);
            jumps++;
          } else forwards.add(successor);
        }
      if (jumps > 1 && forwards.size === 1) sharedExit = [...forwards][0];
    }
    if (!loop.handlerBackEdge) {
      const bodyClosure = new Set<number>();
      const stack: number[] = [];
      for (const b of loopNodes) if (b !== header) stack.push(b);
      while (stack.length) {
        const x = stack.pop()!;
        for (const sc of this.cfg.blocks[x].succs) {
          if (
            sc < 0 ||
            sc === header ||
            sc === sharedExit ||
            (sc === this.cfg.ipdom[header] && !loop.blocks.has(sc)) ||
            loopNodes.has(sc) ||
            bodyClosure.has(sc) ||
            !nodes.has(sc) ||
            this.claimed[sc]
          )
            continue;
          bodyClosure.add(sc);
          stack.push(sc);
        }
      }
      if (bodyClosure.size) {
        const headerSide = new Set<number>();
        const stack2: number[] = [];
        for (const s of this.cfg.blocks[header].succs) {
          if (s < 0 || s === header || loopNodes.has(s) || s === enterAt) continue;
          if (!headerSide.has(s)) {
            headerSide.add(s);
            stack2.push(s);
          }
        }
        while (stack2.length) {
          const x = stack2.pop()!;
          for (const sc of this.cfg.blocks[x].succs) {
            if (sc < 0 || sc === header || headerSide.has(sc) || !nodes.has(sc)) continue;
            headerSide.add(sc);
            stack2.push(sc);
          }
        }
        for (const x of bodyClosure) {
          if (!headerSide.has(x) && dominatesP(this.cfg, header, x)) loopNodes.add(x);
        }
      }
    }

    const exitSet = new Set<number>();
    for (const bl of loopNodes) {
      for (const s of this.cfg.blocks[bl].succs) {
        if (!loopNodes.has(s) && nodes.has(s)) exitSet.add(s);
      }
    }
    let after = -1;
    const ipd = this.cfg.ipdom[header];
    if (ipd >= 0 && nodes.has(ipd) && !loopNodes.has(ipd) && !this.claimed[ipd]) after = ipd;
    else if (exitSet.size === 1) after = [...exitSet][0];
    else if (exitSet.size > 1) after = Math.min(...exitSet);
    const loopExits = new Set<number>([...exitSet, ...follow]);

    const headerTerm = this.t(header);
    const bodyBackSrcs = loop.backSrcs.filter((u) => loopNodes.has(u));
    const backSrc = bodyBackSrcs.length
      ? bodyBackSrcs.reduce((a, b) =>
          this.cfg.blocks[b].startPc > this.cfg.blocks[a].startPc ? b : a,
        )
      : loop.backSrcs[0];

    if (enterAt !== header) {
      const et = this.t(enterAt);
      if (et.t === 'if') {
        const ifT = et as { t: 'if'; cond: Expr; jumpB: number; fallB: number };
        const entersBody = ifT.jumpB === header || this.reaches(ifT.jumpB, header, loopNodes);
        if (entersBody || this.reaches(ifT.fallB, header, loopNodes)) {
          const cond = entersBody ? ifT.cond : negate(ifT.cond);
          const bodyEntry = entersBody ? ifT.jumpB : ifT.fallB;
          this.claimed[enterAt] = true;
          const whileStmt: Stmt = { kind: 'while', cond, body: [] };
          const brk = this.makeLoopBreakable(
            whileStmt,
            loopExits,
            [header, enterAt, backSrc],
            after,
          );
          const wctx2: WalkCtx = {
            implicitEnds: new Set([`${backSrc}->${header}`]),
            breakables: [...wctx.breakables, brk],
          };
          const bodySet = new Set([...loopNodes].filter((x) => x !== enterAt));
          (whileStmt as { body: Stmt[] }).body = this.walk(
            bodyEntry,
            bodySet,
            new Set([...loopExits]),
            wctx2,
          );
          stmts.push(whileStmt);
          this.claimed[header] = true;
          return this.loopAfter(header, ifT, nodes, loopNodes, exitSet, after);
        }
      }
      if (enterAt === backSrc && this.t(backSrc).t === 'goto') {
        if (headerTerm.t === 'switch') {
          const stmt: Stmt = { kind: 'while', cond: null, body: [] };
          const brk = this.makeLoopBreakable(stmt, loopExits, [header], after);
          stmt.body = this.walk(header, loopNodes, loopExits, {
            implicitEnds: new Set(),
            breakables: [...wctx.breakables, brk],
          });
          if (after >= 0 && !blockTerminates(stmt.body, stmt.label))
            stmt.body.push({ kind: 'break' });
          stmts.push(stmt);
          return after;
        }
        const wStmt: Stmt = { kind: 'while', cond: null, body: [] };
        const brk = this.makeLoopBreakable(wStmt, loopExits, [header, backSrc], after);
        const wctx2: WalkCtx = {
          implicitEnds: new Set([`${backSrc}->${header}`]),
          breakables: [...wctx.breakables, brk],
        };
        const bodySet = new Set([...loopNodes].filter((x) => x !== backSrc));
        (wStmt as { body: Stmt[] }).body = this.walk(
          header,
          bodySet,
          new Set([...loopExits]),
          wctx2,
        );
        this.claimed[backSrc] = true;
        this.claimed[header] = true;
        stmts.push(wStmt);
        return after;
      }
      throw new StructFail(`loop entered at non-header B${enterAt}`);
    }

    if (headerTerm.t === 'if' && (headerTerm as { jumpB: number }).jumpB !== header) {
      const ifT = headerTerm as { t: 'if'; cond: Expr; jumpB: number; fallB: number };
      const jumpIn = loopNodes.has(ifT.jumpB);
      const fallIn = loopNodes.has(ifT.fallB);
      if (jumpIn !== fallIn) {
        const bodyEntry = jumpIn ? ifT.jumpB : ifT.fallB;
        const cond = jumpIn ? ifT.cond : negate(ifT.cond);
        const prelude = this.sim.stmts[header];
        const splitExit =
          wctx.breakables.length === 0 &&
          after >= 0 &&
          exitSet.size === 1 &&
          follow.has(ipd) &&
          this.cfg.ipdom[after] === ipd &&
          dominatesP(this.cfg, header, after) &&
          [...loopNodes].some((x) => x !== header && this.cfg.blocks[x].succs.includes(ipd));
        const testInside = prelude.length > 0 || splitExit;
        const rec = testInside ? null : this.recoverFor(header, backSrc, cond, stmts);
        const stmt: Stmt = rec ?? { kind: 'while', cond: testInside ? null : cond, body: [] };
        const conditionalTail = this.t(backSrc).t === 'if' && this.sim.stmts[backSrc].length > 0;
        const brk = this.makeLoopBreakable(
          stmt,
          loopExits,
          conditionalTail ? [header] : [header, backSrc],
          splitExit ? ipd : after,
        );
        const wctx2: WalkCtx = {
          implicitEnds: new Set([`${backSrc}->${header}`]),
          breakables: [...wctx.breakables, brk],
        };
        if (this.sim.stmts[backSrc].length > 0) brk.continueTargets?.delete(backSrc);
        const bodySet = new Set([...loopNodes].filter((x) => x !== header));
        const body = this.walk(bodyEntry, bodySet, new Set([...loopExits]), wctx2);
        this.claimed[header] = true;
        if (testInside) {
          const onExit = splitExit ? this.walk(after, nodes, follow, wctx) : [];
          body.unshift(...prelude, {
            kind: 'if',
            cond: negate(cond),
            thenS: [...onExit, { kind: 'break' }],
          });
        }
        stmt.body = body;
        stmts.push(stmt);
        this.claimed[backSrc] = true;
        if (splitExit) return -1;
        return this.loopAfter(header, ifT, nodes, loopNodes, exitSet, after);
      }
    }

    const condBlock = backSrc;
    const condTerm = this.t(condBlock);
    if (
      condTerm.t === 'if' &&
      bodyBackSrcs.length > 0 &&
      bodyBackSrcs.every((source) => source === condBlock)
    ) {
      const cT = condTerm as { t: 'if'; cond: Expr; jumpB: number; fallB: number };
      const jumpsBack = cT.jumpB === header || cT.jumpB === backSrc;
      const fallsBack = cT.fallB === header;
      if (jumpsBack || fallsBack) {
        const cond = jumpsBack ? cT.cond : negate(cT.cond);
        const doStmt: Stmt = { kind: 'do-while', cond, body: [] };
        const brk = this.makeLoopBreakable(doStmt, loopExits, [header, condBlock], after);
        const wctx2: WalkCtx = {
          implicitEnds: new Set([`${condBlock}->${header}`]),
          breakables: [...wctx.breakables, brk],
        };
        const selfLoop = condBlock === header;
        const exitAfterCond = cT.jumpB === header ? cT.fallB : cT.jumpB;
        const stop = new Set<number>([condBlock, ...loopExits]);
        if (exitAfterCond >= 0) stop.add(exitAfterCond);
        const bodySet = new Set<number>();
        if (selfLoop) {
          bodySet.add(header);
        } else {
          const pending = [header];
          while (pending.length) {
            const block = pending.pop()!;
            if (block < 0 || bodySet.has(block) || stop.has(block) || !nodes.has(block)) continue;
            bodySet.add(block);
            for (const succ of this.cfg.blocks[block].succs) pending.push(succ);
          }
        }
        if (exitAfterCond >= 0) {
          loopExits.add(exitAfterCond);
          brk.exits.add(exitAfterCond);
          if (brk.naturalExit === undefined || brk.naturalExit < 0) brk.naturalExit = exitAfterCond;
          if (after < 0) after = exitAfterCond;
        }
        let updates = selfLoop ? [] : this.sim.stmts[condBlock];
        const update = updates[0];
        if (
          updates.length === 1 &&
          update.kind === 'expr' &&
          update.expr.kind === 'assign-expr' &&
          cond.kind === 'binary' &&
          cond.left.kind === 'local' &&
          inductionSlot(update) === cond.left.slot
        ) {
          doStmt.cond = { ...cond, left: update.expr };
          updates = [];
        }
        brk.updateBlocks = undefined;
        if (updates.length) brk.continueTargets?.delete(condBlock);
        const body = selfLoop
          ? [...this.sim.stmts[header]]
          : this.walk(header, bodySet, stop, wctx2);
        if (updates.length) body.push(...updates);
        this.claimed[condBlock] = true;
        this.claimed[header] = true;
        (doStmt as { body: Stmt[] }).body = body;
        stmts.push(doStmt);
        return this.loopAfter(header, cT, nodes, loopNodes, exitSet, after);
      }
    }
    if (headerTerm.t === 'switch') {
      const stmt: Stmt = { kind: 'while', cond: null, body: [] };
      const brk = this.makeLoopBreakable(stmt, loopExits, [header], after);
      stmt.body = this.walk(header, loopNodes, loopExits, {
        implicitEnds: new Set(),
        breakables: [...wctx.breakables, brk],
      });
      if (after >= 0 && !blockTerminates(stmt.body, stmt.label)) stmt.body.push({ kind: 'break' });
      stmts.push(stmt);
      return after;
    }
    const wStmt: Stmt = { kind: 'while', cond: null, body: [] };
    const brk = this.makeLoopBreakable(wStmt, loopExits, [header], after);
    if (this.cfg.blocks[backSrc].preds.length > 1) brk.updateBlocks = new Set([backSrc]);
    const body = this.walk(header, loopNodes, loopExits, {
      implicitEnds: new Set(),
      breakables: [...wctx.breakables, brk],
    });
    this.claimed[backSrc] = true;
    this.claimed[header] = true;
    (wStmt as { body: Stmt[] }).body = body;
    stmts.push(wStmt);
    return after;
  },

  makeLoopBreakable(
    stmt: Stmt,
    exits: Set<number>,
    continueTargets: number[],
    naturalExit: number,
  ): Breakable {
    const continuations = continueTargets.filter(
      (block, index) =>
        index === 0 ||
        this.t(block).t === 'if' ||
        this.sim.stmts[block].every((stmt) => inductionSlot(stmt) !== null),
    );
    return {
      kind: 'loop',
      exits: new Set([...exits].filter((x) => x >= 0)),
      naturalExit,
      continueTargets: new Set(continuations),
      updateBlocks: new Set(continueTargets.slice(1)),
      stmt: stmt as { label?: string },
    };
  },

  loopAfter(
    header: number,
    ifT: { jumpB: number; fallB: number },
    nodes: Set<number>,
    loopNodes: Set<number>,
    exitSet: Set<number>,
    fallback: number,
  ): number {
    const jumpIn = loopNodes.has(ifT.jumpB);
    const out = jumpIn ? ifT.fallB : ifT.jumpB;
    if (out >= 0 && nodes.has(out) && !this.claimed[out]) return out;
    if (fallback >= 0) return fallback;
    return -1;
  },

  recoverFor(
    header: number,
    backSrc: number,
    cond: Expr,
    outerStmts: Stmt[],
  ): Extract<Stmt, { kind: 'for' }> | null {
    const updStmts = this.sim.stmts[backSrc];
    if (!updStmts.length) return null;
    const last = updStmts[updStmts.length - 1];
    const updSlot = inductionSlot(last);
    if (updSlot === null) return null;
    if (!condInvolvesSlot(cond, updSlot)) return null;
    if (!outerStmts.length) return null;
    const initLast = outerStmts[outerStmts.length - 1];
    if (
      initLast.kind !== 'expr' ||
      initLast.expr.kind !== 'assign-expr' ||
      initLast.expr.target.kind !== 'local'
    )
      return null;
    if ((initLast.expr.target as { slot: number }).slot !== updSlot) return null;
    const initExpr = initLast.expr.expr;
    if (initExpr.kind !== 'const' || (initExpr.ctype !== 'int' && initExpr.ctype !== 'long'))
      return null;
    for (const bl of this.loops.get(header)?.blocks ?? []) {
      for (let i = 0; i < this.sim.stmts[bl].length; i++) {
        const st = this.sim.stmts[bl][i];
        if (bl === backSrc && i === updStmts.length - 1) continue;
        if (stmtAssignsSlot(st, updSlot)) return null;
      }
    }
    outerStmts.pop();
    updStmts.pop();
    return { kind: 'for', init: [initLast], cond, update: [last], body: [] };
  },
};
