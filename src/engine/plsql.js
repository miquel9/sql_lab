// Compilador/intérprete de PL/SQL.
import { OraError, err, unsupported, closest } from './errors.js';
import { Rec, Coll, copyVal, coerce, toNum, toStr, typeText } from './values.js';

const PRE = { NO_DATA_FOUND: 100, TOO_MANY_ROWS: -1422, ZERO_DIVIDE: -1476, DUP_VAL_ON_INDEX: -1, VALUE_ERROR: -6502, INVALID_NUMBER: -1722, INVALID_CURSOR: -1001, CURSOR_ALREADY_OPEN: -6511, CASE_NOT_FOUND: -6592, COLLECTION_IS_NULL: -6531, SUBSCRIPT_BEYOND_COUNT: -6533, ROWTYPE_MISMATCH: -6504, PROGRAM_ERROR: -6501, STORAGE_ERROR: -6500, TIMEOUT_ON_RESOURCE: -51, LOGIN_DENIED: -1017 };
const FATAL_TRG = new Set(['ORA-04082', 'ORA-04084', 'ORA-04085', 'ORA-04077', 'ORA-25000']);
const NUM = { t: 'NUMBER' }, BOOL = { t: 'BOOLEAN' }, STR = { t: 'VARCHAR2' };
const upAct = (f, k) => { let a = f.pl; while (k-- > 0) a = a.up; return a; };
const recType = (cols) => ({ t: 'REC', fields: cols.map((c) => ({ name: c.name, type: c.type })) });
const initVal = (t) => (t.t === 'REC' ? new Rec(Object.fromEntries(t.fields.map((x) => [x.name, initVal(x.type)])), t) : t.t === 'TAB' ? new Coll(t, !!t.idx) : null);
const raised = (sym) => { if (sym.code) { const e = err('ORA-' + String(Math.abs(sym.code)).padStart(5, '0'), []); e.sym = sym; return e; } const e = err('ORA-06510', [], undefined, `Has lanzado la excepción ${sym.name} con RAISE y ningún bloque EXCEPTION la recoge.`); e.sym = sym; return e; };

export class PlScope {
  constructor(en, parent, fn, cc) { this.en = en; this.parent = parent; this.fn = fn; this.m = new Map(); this.cc = { ...cc, pl: this, sql: false }; this.inLoop = parent?.fn === fn ? parent.inLoop : false; this.inHandler = parent?.fn === fn ? parent.inHandler : false; }
  child() { return new PlScope(this.en, this, this.fn, this.cc); }
  slot() { return this.fn.n++; }
  add(name, sym, p) { if (this.m.has(name)) throw err('PLS-00371', [name], p); sym.name = name; this.m.set(name, sym); return sym; }
  lookup(name) { let up = 0; for (let s = this; s; s = s.parent) { const y = s.m.get(name); if (y) return { sym: y, up }; if (s.parent && s.parent.fn !== s.fn) up++; } return null; }
  names() { const l = []; for (let s = this; s; s = s.parent) for (const [k, v] of s.m) if (v.kind !== 'type') l.push(k); return [...l, ...[...this.en.st.procs.keys()], 'DBMS_OUTPUT', 'RAISE_APPLICATION_ERROR']; }
  sqlcc() { return { ...this.cc, sql: true, tables: new Set() }; }

  // ───── tipos ─────
  type(t) {
    if (t.t === 'NAMED') { const h = this.lookup(t.name); if (h?.sym.kind === 'type') return h.sym.type; const c = closest(t.name, ['VARCHAR2', 'NUMBER', 'INTEGER', 'BOOLEAN', 'DATE', 'CHAR', 'PLS_INTEGER']); throw err('PLS-00201', [t.name], t.p, this.en.st.tables.has(t.name) ? `${t.name} es una tabla. Para una fila completa usa ${t.name}%ROWTYPE.` : c ? `¿Querías decir ${c}?` : 'No existe ese tipo de dato.'); }
    if (t.t === 'RECDEF') return { t: 'REC', fields: t.fields.map((f) => ({ name: f.name, type: this.type(f.type) })) };
    if (t.t === 'TABDEF') return { t: 'TAB', of: this.type(t.of), idx: t.idx, max: t.max };
    if (t.t !== 'REF') return t;
    let path = t.path; const en = this.en, h = this.lookup(path[0]);
    if (t.a === 'ROWTYPE') { if (h?.sym.kind === 'cursor') return recType(h.sym.q.cols); if (path[0] === en.user) path = path.slice(1); const c = en.relCols(path[0]); if (!c) throw err('PLS-00201', [path.join('.')], t.p, en.noTable(path[0]).hint); return recType(c); }
    if (h && h.sym.type && !en.st.tables.has(path[0])) { let ty = h.sym.type; for (const x of path.slice(1)) { ty = ty.fields?.find((f) => f.name === x)?.type; if (!ty) throw err('PLS-00302', [x], t.p); } return ty; }
    if (path.length === 3) path = path.slice(1); if (path.length < 2) throw err('PLS-00201', [path[0]], t.p, '%TYPE se usa con tabla.columna%TYPE o con otra variable.');
    const cs = en.relCols(path[0]); if (!cs) throw err('PLS-00201', [path.join('.')], t.p, en.noTable(path[0]).hint);
    const c = cs.find((x) => x.name === path[1]); if (!c) { const k = closest(path[1], cs.map((x) => x.name)); throw err('PLS-00302', [path[1]], t.p, `La tabla ${path[0]} no tiene la columna ${path[1]}.${k ? ` ¿Querías decir ${k}?` : ''}`); } return c.type;
  }

  // ───── lectura de variables ─────
  resolve(n, cc) {
    const path = n.path; let h = this.lookup(path[0]), i = 1; if (!h) return null;
    if (h.sym.kind === 'label' && path.length > 1) { h = h.sym.scope.lookup(path[1]); i = 2; if (!h) return null; }
    const { sym, up } = h;
    if (sym.kind === 'sub') return path.length === 1 ? this.call({ ...n, name: path, args: [] }, null, cc) : null;
    if (sym.kind === 'cursor') { if (cc.sql) return null; throw err('PLS-00201', [path.join('.')], n.p, `${path[0]} es un cursor: no se puede leer directamente. Haz FETCH ${path[0]} INTO variable, o recórrelo con FOR r IN ${path[0]} LOOP.`); }
    if (sym.kind === 'exc' || sym.kind === 'type') { if (cc.sql) return null; throw err('PLS-00382', [], n.p, `${path[0]} es ${sym.kind === 'exc' ? 'una excepción' : 'un tipo'}, no una variable.`); }
    let f = up === 0 ? (x) => x.pl.v[sym.slot] : (x) => upAct(x, up).v[sym.slot], t = sym.type;
    for (; i < path.length; i++) {
      const k = path[i];
      if (t.t === 'REC') { const fd = t.fields.find((x) => x.name === k); if (!fd) { const c = closest(k, t.fields.map((x) => x.name)); throw err('PLS-00302', [k], n.p, `${path[0]} tiene estos campos: ${t.fields.map((x) => x.name).join(', ')}.${c ? ` ¿Querías decir ${c}?` : ''}`); } const g = f; f = (x) => g(x)?.v[k] ?? null; t = fd.type; }
      else if (t.t === 'TAB') return this.method(f, t, k, [], n.p); else { if (cc.sql) return null; throw err('PLS-00302', [k], n.p, `${path[0]} es una variable simple (${typeText(t)}), no tiene campos.`); }
    }
    return { f, t };
  }
  method(f, t, k, a, p) {
    const keys = (c) => [...c.m.keys()].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)), chk = (c) => { if (!c?.init) throw err('ORA-06531'); return c; }, g = (x) => chk(f(x));
    switch (k) {
      case 'COUNT': return { t: NUM, f: (x) => g(x).m.size }; case 'FIRST': return { t: NUM, f: (x) => keys(g(x))[0] ?? null }; case 'LAST': return { t: NUM, f: (x) => keys(g(x)).at(-1) ?? null };
      case 'EXISTS': return { t: BOOL, f: (x) => f(x).m.has(a[0].f(x)) }; case 'NEXT': return { t: NUM, f: (x) => { const i = a[0].f(x); return keys(g(x)).find((y) => y > i) ?? null; } }; case 'PRIOR': return { t: NUM, f: (x) => { const i = a[0].f(x); return keys(g(x)).filter((y) => y < i).at(-1) ?? null; } };
      case 'EXTEND': return { st: true, f: (x) => { const c = g(x); let n = a[0] ? a[0].f(x) : 1; while (n-- > 0) c.m.set((keys(c).at(-1) ?? 0) + 1, initVal(t.of)); } }; case 'DELETE': return { st: true, f: (x) => { const c = g(x); if (a.length) c.m.delete(a[0].f(x)); else c.m.clear(); } }; case 'TRIM': return { st: true, f: (x) => { const c = g(x); let n = a[0] ? a[0].f(x) : 1; while (n-- > 0) c.m.delete(keys(c).at(-1)); } };
    }
    throw err('PLS-00302', [k], p, 'Las colecciones tienen COUNT, FIRST, LAST, NEXT, PRIOR, EXISTS, EXTEND, TRIM y DELETE.');
  }
  index(b, a) { return { t: b.t.of, f: (x) => { const c = b.f(x); if (!c?.init) throw err('ORA-06531'); const i = a.f(x); if (!c.m.has(i)) throw b.t.idx ? err('ORA-01403', [], undefined, `La colección no tiene ningún elemento en la posición ${i}.`) : err('ORA-06533'); return c.m.get(i); } }; }
  access(n, s, cc) {
    const b = this.en.expr(n.e, s, cc); if (n.k === 'index') return this.index(b, this.en.expr(n.args[0].e, s, cc));
    if (b.t.t !== 'REC') throw err('PLS-00302', [n.name], n.p); const fd = b.t.fields.find((x) => x.name === n.name); if (!fd) throw err('PLS-00302', [n.name], n.p); return { t: fd.type, f: (x) => b.f(x).v[n.name] };
  }
  call(n, s, cc) {
    const h = this.lookup(n.name[0]); if (!h) return null; const { sym, up } = h;
    if (sym.kind === 'type' && sym.type.t === 'TAB') { const a = n.args.map((x) => this.en.expr(x.e, s, cc)); return { t: sym.type, f: (x) => { const c = new Coll(sym.type, true); a.forEach((e, i) => c.m.set(i + 1, coerce(e.f(x), sym.type.of, null))); return c; } }; }
    if (sym.kind === 'sub') { if (cc.sql) throw err('PLS-00231', [`la función '${sym.name}' no se puede utilizar en SQL`], n.p, 'Una función declarada dentro del bloque no se puede usar en un SELECT. Créala con CREATE FUNCTION o guarda antes el resultado en una variable.'); const c = this.en.routineCall(sym, n.args, s, cc, n.p, (f) => upAct(f, up)); return { t: c.ret, f: c.f, proc: !c.ret }; }
    if (sym.kind === 'var') {
      let path = n.name, meth = null; const last = path.at(-1); if (path.length > 1 && ['EXISTS', 'NEXT', 'PRIOR', 'EXTEND', 'DELETE', 'TRIM', 'COUNT', 'FIRST', 'LAST'].includes(last)) { meth = last; path = path.slice(0, -1); }
      const b = this.resolve({ path, p: n.p }, { ...cc, sql: false }); if (!b || b.t.t !== 'TAB') { if (cc.sql) return null; throw err('PLS-00224', [`el objeto '${n.name.join('.')}' debe ser de tipo función o matriz para utilizarse de esta forma`], n.p); }
      const a = n.args.map((x) => this.en.expr(x.e, s, cc)); return meth ? this.method(b.f, b.t, meth, a, n.p) : this.index(b, a[0]);
    }
    if (sym.kind === 'cursor') throw err('PLS-00222', [n.name[0]], n.p); return null;
  }
  attr(n, cc) {
    const { path, attr } = n, en = this.en;
    if (path[0] === 'SQL') { const g = { ROWCOUNT: [NUM, () => en.rowcount], FOUND: [BOOL, () => (en.rowcount === null ? null : en.rowcount > 0)], NOTFOUND: [BOOL, () => (en.rowcount === null ? null : en.rowcount === 0)], ISOPEN: [BOOL, () => false] }[attr]; if (!g) throw err('PLS-00302', [attr], n.p); return { t: g[0], f: g[1] }; }
    if (attr === 'TYPE' || attr === 'ROWTYPE') throw err('PLS-00103', [`"${attr}"`, ''], n.p, '%TYPE y %ROWTYPE solo se usan al declarar variables.');
    void cc; const c = this.cursor(path[0], n.p), need = (f) => { const x = c.get(f); if (!x?.open) throw err('ORA-01001'); return x; };
    const g = { FOUND: [BOOL, (f) => need(f).found], NOTFOUND: [BOOL, (f) => { const v = need(f).found; return v === null ? null : !v; }], ROWCOUNT: [NUM, (f) => need(f).n], ISOPEN: [BOOL, (f) => !!c.get(f)?.open] }[attr]; if (!g) throw err('PLS-00302', [attr], n.p, 'Los atributos de cursor son %FOUND, %NOTFOUND, %ROWCOUNT y %ISOPEN.'); return { t: g[0], f: g[1] };
  }
  cursor(name, p) { const h = this.lookup(name); if (!h || h.sym.kind !== 'cursor') throw err('PLS-00201', [name], p, `No hay ningún cursor llamado ${name}. Se declara con CURSOR ${name} IS SELECT …;`); const { sym, up } = h; return { sym, get: (f) => upAct(f, up).v[sym.slot], set: (f, v) => { upAct(f, up).v[sym.slot] = v; }, act: (f) => upAct(f, up) }; }
  currentOf(name, p) { const c = this.cursor(name, p); return (f) => { const x = c.get(f); if (!x?.open || !x.cur) throw err('ORA-01410', ['ROWID no válido'], undefined, 'WHERE CURRENT OF necesita un cursor abierto y con una fila ya leída con FETCH.'); return x.cur.rid; }; }
  openCursor(c, args, p) {
    const { sym } = c, ps = sym.params; if (args.length > ps.length || ps.some((x, i) => !args[i] && !x.def)) throw err('PLS-00306', [sym.name], p, `El cursor ${sym.name} espera ${ps.length} parámetro(s).`); const a = args.map((x) => this.en.expr(x.e, null, this.cc));
    return (f) => { if (c.get(f)?.open) throw err('ORA-06511'); const vals = ps.map((x, i) => coerce(a[i] ? a[i].f(f) : x.def.f(f), x.type, null)), act = c.act(f); ps.forEach((x, i) => { act.v[x.slot] = vals[i]; }); this.en.checkMut(sym.tables); const cur = { open: true, rows: sym.q.run({ pl: act, x: { cache: new Map() } }), pos: 0, n: 0, found: null, cur: null }; c.set(f, cur); return cur; };
  }

  // ───── escritura ─────
  lval(n) {
    const en = this.en;
    if (n.k === 'bind') {
      const { trig } = this.cc; if (!trig) throw err('PLS-00049', [n.path.join('.')], n.p, 'Las variables PL/SQL se escriben sin «:».'); const c = en.bindExpr(n, this.cc);
      if (!c.trg.isNew) throw err('ORA-04085', [], n.p); if (!trig.canSet) throw err('ORA-04084', [], n.p); const { j } = c.trg, nm = trig.cols[j].name;
      return { t: c.t, set: (f, v) => { if (!f.pl.trg.new) throw err('ORA-04084', [], undefined, 'En un DELETE no existe :NEW.'); try { f.pl.trg.new[j] = coerce(v, c.t, null); } catch (e) { e.hint = `Al asignar :NEW.${nm}: ${e.hint ?? ''}`; throw e; } } };
    }
    if (n.k === 'col') {
      const h = this.lookup(n.path[0]); if (!h) { if (this.cc.trig && [this.cc.trig.new, this.cc.trig.old].includes(n.path[0])) throw err('PLS-00201', [n.path.join('.')], n.p, `Le faltan los dos puntos: :${n.path.join('.')}`); throw err('PLS-00201', [n.path.join('.')], n.p, en.varHint(n.path, this.cc)); }
      const { sym, up } = h; if (sym.kind !== 'var' || sym.ro) throw err('PLS-00363', [n.path.join('.')], n.p, sym.ro); const last = n.path.at(-1), r = this.resolve(n, this.cc);
      if (n.path.length === 1) return { t: sym.type, set: (f, v) => { if (v === null && sym.notNull) throw err('ORA-06502', [''], undefined, `${sym.name} se declaró NOT NULL.`); try { upAct(f, up).v[sym.slot] = v === null ? initVal(sym.type) : coerce(v, sym.type, null); } catch (e) { if (e.hint) e.hint = `Al asignar ${sym.name}: ${e.hint}`; throw e; } } };
      const b = this.resolve({ path: n.path.slice(0, -1), p: n.p }, this.cc); return { t: r.t, set: (f, v) => { b.f(f).v[last] = coerce(v, r.t, null); } };
    }
    if (n.k === 'call' || n.k === 'index') { const b = n.k === 'index' ? en.expr(n.e, null, this.cc) : this.resolve({ path: n.name, p: n.p }, this.cc); if (!b || b.t.t !== 'TAB') throw err('PLS-00363', [(n.name ?? ['']).join('.')], n.p); const i = en.expr(n.args[0].e, null, this.cc); return { t: b.t.of, set: (f, v) => { const c = b.f(f), k = i.f(f); if (!c.init) throw err('ORA-06531'); if (!b.t.idx && !c.m.has(k)) throw err('ORA-06533', [], undefined, 'Haz .EXTEND antes de asignar una posición nueva.'); c.m.set(k, coerce(v, b.t.of, null)); } }; }
    if (n.k === 'field') { const t = this.access(n, null, this.cc).t, isC = n.e.k === 'call' ? this.lval(n.e) : null, b = en.expr(n.e, null, this.cc); return { t, set: (f, v) => { let r; try { r = b.f(f); } catch (e) { if (!isC || e.code !== 'ORA-01403') throw e; isC.set(f, initVal(b.t)); r = b.f(f); } r.v[n.name] = coerce(v, t, null); } }; }
    throw err('PLS-00363', ['expresión'], n.p);
  }
  into(targets, cols, bulk, p) {
    const L = targets.map((x) => this.lval(x));
    if (bulk) { if (L.length === 1 && L[0].t.of?.t === 'REC') return (f, rows) => { const c = new Coll(L[0].t, true); rows.forEach((r, i) => c.m.set(i + 1, new Rec(Object.fromEntries(L[0].t.of.fields.map((x, j) => [x.name, coerce(r[j], x.type, null)])), L[0].t.of))); L[0].set(f, c); }; if (L.some((x) => x.t.t !== 'TAB')) throw err('PLS-00497', ['no se pueden mezclar una sola fila y varias filas (BULK) en la lista INTO'], p); return (f, rows) => L.forEach((l, j) => { const c = new Coll(l.t, true); rows.forEach((r, i) => c.m.set(i + 1, coerce(r[j], l.t.of, null))); l.set(f, c); }); }
    if (L.length === 1 && L[0].t.t === 'REC') { const t = L[0].t; if (t.fields.length !== cols.length) throw err(cols.length > t.fields.length ? 'ORA-00913' : 'ORA-00947', [], p, `El registro tiene ${t.fields.length} campos y la consulta devuelve ${cols.length} columnas.`); return (f, r) => L[0].set(f, new Rec(Object.fromEntries(t.fields.map((x, i) => [x.name, r[i]])), t)); }
    if (L.length !== cols.length) throw err(cols.length > L.length ? 'ORA-00913' : 'ORA-00947', [], p, `El SELECT devuelve ${cols.length} columna(s) y el INTO tiene ${L.length} variable(s).`); return (f, r) => L.forEach((l, i) => l.set(f, r[i]));
  }

  // ───── declaraciones ─────
  declare(ds) {
    const inits = [], en = this.en, bad = (e, p) => { if (!(e instanceof OraError) || !this.cc.errors) throw e; e.p ??= p; this.cc.errors.push(e); };
    for (const d of ds) {
      try {
        if (d.k === 'var') {
          const t = this.type(d.type); let init = null; if (d.init) init = en.expr(d.init, null, this.cc); if (d.notNull && !init) throw err('PLS-00218', [], d.p); if (d.constant && !init) throw err('PLS-00322', [`la declaración de la constante '${d.name}' debe contener una asignación de inicialización`], d.p);
          const sym = this.add(d.name, { kind: 'var', slot: this.slot(), type: t, notNull: d.notNull, ro: d.constant ? `${d.name} es una constante (CONSTANT).` : null }, d.p);
          inits.push((f) => { f.pl.cp = d.p; try { f.pl.v[sym.slot] = init ? coerce(init.f(f), t, null) : initVal(t); } catch (e) { if (e.hint) e.hint = `Al iniciar ${d.name}: ${e.hint}`; throw e; } });
        } else if (d.k === 'exc') this.add(d.name, { kind: 'exc' }, d.p);
        else if (d.k === 'exinit') { const h = this.lookup(d.x); if (h?.sym.kind !== 'exc') throw err('PLS-00201', [d.x], d.p); h.sym.code = d.code; }
        else if (d.k === 'type') this.add(d.name, { kind: 'type', type: this.type(d.type) }, d.p);
        else if (d.k === 'cursor') {
          const s = this.child(), params = d.params.map((x) => { const y = { slot: this.slot(), type: s.type(x.type), def: x.def && en.expr(x.def, null, this.cc) }; s.add(x.name, { kind: 'var', slot: y.slot, type: y.type, ro: 'Es un parámetro del cursor.' }); return y; }), cc = s.sqlcc(), slot = this.slot(), sym = this.add(d.name, { kind: 'cursor', slot, params, get q() { if (!this.okq) throw err('PLS-00341', [d.name]); return this.okq; } }, d.p); sym.okq = en.compileQuery(d.q, null, cc); sym.tables = cc.tables; inits.push((f) => { f.pl.v[slot] = null; });
        } else if (d.k === 'sub') { const sym = this.add(d.name, { kind: 'sub' }, d.p); en.compileRoutine(d.s, this, sym); }
      } catch (e) { bad(e, d.p); }
    }
    return inits;
  }

  // ───── bloques e instrucciones ─────
  block(b, decls = []) {
    const s = this.child(); if (b.label) s.m.set(b.label, { kind: 'label', scope: s, name: b.label }); const inits = s.declare(decls), body = s.stmts(b.stmts), hs = []; const seen = new Set();
    b.handlers.forEach((h, i) => { const hsc = s.child(); hsc.inHandler = true; const ms = h.names.map((x) => { try { if (seen.has(x.n)) throw err('PLS-00483', [x.n], x.p); seen.add(x.n); if (x.n === 'OTHERS') { if (i < b.handlers.length - 1) throw err('PLS-00370', [], x.p); return () => true; } const y = s.lookup(x.n)?.sym; if (y?.kind === 'exc') return (e) => e.sym === y || (y.code && e.num === y.code); if (PRE[x.n] !== undefined) return (e) => e.num === PRE[x.n]; const c = closest(x.n, [...Object.keys(PRE), ...s.names()]); throw err('PLS-00201', [x.n], x.p, c ? `¿Querías decir ${c}?` : 'Esa excepción no está declarada (nombre EXCEPTION;) ni es una de las predefinidas.'); } catch (e) { if (!this.cc.errors) throw e; this.cc.errors.push(e); return () => false; } }); hs.push({ ms, run: hsc.stmts(h.stmts) }); });
    const en = this.en;
    return (f) => {
      for (const i of inits) i(f);
      if (!hs.length) return body(f);
      try { return body(f); } catch (e0) {
        const e = e0 instanceof RangeError ? err('ORA-06500', ['PL/SQL: error de almacenamiento']) : e0; if (!(e instanceof OraError) || e.fatal) throw e; const h = hs.find((x) => x.ms.some((m) => m(e))); if (!h) throw e;
        en.traceAdd({ t: 'exc', line: e.line }); const prev = en.curExc; en.curExc = e; try { return h.run(f); } finally { en.curExc = prev; }
      }
    };
  }
  stmts(list) {
    const L = []; for (const st of list) { try { L.push([st.p, this.stmt(st)]); } catch (e) { if (!(e instanceof OraError) || !this.cc.errors) throw e; e.p ??= st.p; this.cc.errors.push(e); } }
    const en = this.en, n = L.length; return (f) => { for (let i = 0; i < n; i++) { en.tick(3); f.pl.cp = L[i][0]; const r = L[i][1](f); if (r !== undefined) return r; } return undefined; };
  }
  loop(body, label) { const s = this.child(); s.inLoop = true; if (label) s.m.set(label, { kind: 'label', scope: s, name: label }); return { s, run: (st) => { const b = s.stmts(st); return (f) => { this.en.tick(3); const r = b(f); if (r === undefined || r.s === 'ret') return r; if (r.l && r.l !== label) return r; return r.s === 'exit' ? { s: 'brk' } : undefined; }; } }; }
  stmt(n) {
    const en = this.en, cc = this.cc, ex = (e) => en.expr(e, null, cc), cond = (e) => en.cond(e, null, cc);
    switch (n.k) {
      case 'null': return () => undefined;
      case 'block': return this.block({ ...n.b, label: n.label }, n.decls);
      case 'assign': {
        const l = this.lval(n.l), r = ex(n.r); const a = l.t.t, b = r.t.t;
        if ((a === 'BOOLEAN') !== (b === 'BOOLEAN') && b !== 'NULL') throw err('PLS-00382', [], n.r.p); if ((a === 'REC') !== (b === 'REC') && b !== 'NULL') throw err('PLS-00382', [], n.r.p, b === 'REC' ? 'El valor es un registro completo; asigna uno de sus campos.' : undefined); if (r.proc) throw err('PLS-00222', [n.r.name?.[0]], n.p);
        return (f) => { l.set(f, r.f(f)); };
      }
      case 'if': { const cs = n.conds.map(([c, s]) => [cond(c), this.child().stmts(s)]), els = n.els && this.child().stmts(n.els); return (f) => { for (const [c, s] of cs) if (c.f(f) === true) return s(f); return els ? els(f) : undefined; }; }
      case 'casest': { const sj = n.subj && ex(n.subj), ws = n.whens.map(([c, s]) => { const x = sj ? ex(c) : cond(c); return [x, this.stmts(s), sj && en.cmpFn('=', sj.t, x.t)]; }), els = n.els && this.stmts(n.els); return (f) => { const v = sj?.f(f); for (const [c, s, eq] of ws) if (sj ? eq(v, c.f(f)) : c.f(f)) return s(f); if (els) return els(f); throw err('ORA-06592'); }; }
      case 'loop': { const l = this.loop(null, n.label), b = l.run(n.body); return (f) => { for (;;) { const r = b(f); if (r) { if (r.s === 'brk') return undefined; return r; } } }; }
      case 'while': { const l = this.loop(null, n.label), c = cond(n.c), b = l.run(n.body); return (f) => { while (c.f(f) === true) { const r = b(f); if (r) { if (r.s === 'brk') return undefined; return r; } } return undefined; }; }
      case 'forn': { const a = ex(n.a), z = ex(n.b), l = this.loop(null, n.label), slot = this.slot(); l.s.add(n.v, { kind: 'var', slot, type: NUM, ro: `${n.v} es el índice del FOR: lo cambia el propio bucle.` }); const b = l.run(n.body); return (f) => { const x = toNum(a.f(f)), y = toNum(z.f(f)); if (x === null || y === null) throw err('ORA-06502', ['']); for (let i = n.rev ? y : x; n.rev ? i >= x : i <= y; i += n.rev ? -1 : 1) { f.pl.v[slot] = i; const r = b(f); if (r) { if (r.s === 'brk') return undefined; return r; } } return undefined; }; }
      case 'forq': case 'forc': {
        let open, cols, tables, cSlot = null; const l = this.loop(null, n.label), slot = this.slot();
        if (n.k === 'forq') { const c2 = this.sqlcc(), q = en.compileQuery(n.q, null, c2); cols = q.cols; tables = c2.tables; open = (f) => { en.checkMut(tables); return { open: true, rows: q.run({ pl: f.pl, x: { cache: new Map() } }), pos: 0, n: 0 }; }; }
        else { const c = this.cursor(n.c, n.cp); cols = c.sym.q.cols; open = this.openCursor(c, n.args, n.cp); cSlot = c; }
        const t = recType(cols); l.s.add(n.v, { kind: 'var', slot, type: t }); const b = l.run(n.body);
        return (f) => { const c = open(f); try { for (const r of c.rows) { c.cur = r; c.n++; c.found = true; f.pl.v[slot] = new Rec(Object.fromEntries(t.fields.map((x, i) => [x.name, r.out[i]])), t); const z = b(f); if (z) { if (z.s === 'brk') return undefined; return z; } } } finally { cSlot?.set(f, null); } return undefined; };
      }
      case 'exit': case 'continue': { if (!this.inLoop) throw err('PLS-00376', [], n.p); const c = n.c && cond(n.c), sig = { s: n.k === 'exit' ? 'exit' : 'cont', l: n.label }; return (f) => (!c || c.f(f) === true ? sig : undefined); }
      case 'return': {
        if (this.fn.ret) { if (!n.e) throw err('PLS-00503', [], n.p); const e = ex(n.e), t = this.fn.ret; if ((t.t === 'BOOLEAN') !== (e.t.t === 'BOOLEAN') && e.t.t !== 'NULL') throw err('PLS-00382', [], n.p); return (f) => ({ s: 'ret', v: coerce(e.f(f), t, null) }); }
        if (n.e) throw err('PLS-00372', [], n.p); return () => ({ s: 'ret' });
      }
      case 'raise': {
        if (!n.n) { if (!this.inHandler) throw err('PLS-00367', [], n.p); return () => { throw en.curExc; }; }
        const y = this.lookup(n.n)?.sym; if (y?.kind === 'exc') return () => { throw raised(y); }; const c = PRE[n.n]; if (c !== undefined) return () => { throw err('ORA-' + String(c === 100 ? 1403 : -c).padStart(5, '0'), ['']); }; throw err('PLS-00201', [n.n], n.p, `Declara la excepción antes del BEGIN: ${n.n} EXCEPTION;`);
      }
      case 'open': { const o = this.openCursor(this.cursor(n.c, n.p), n.args, n.p); return (f) => { o(f); }; }
      case 'close': { const c = this.cursor(n.c, n.p); return (f) => { if (!c.get(f)?.open) throw err('ORA-01001'); c.set(f, null); }; }
      case 'fetch': { const c = this.cursor(n.c, n.p), set = this.into(n.into, c.sym.q.cols, n.bulk, n.p); return (f) => { const x = c.get(f); if (!x?.open) throw err('ORA-01001'); if (n.bulk) { set(f, x.rows.slice(x.pos).map((r) => r.out)); x.n = x.pos = x.rows.length; x.found = false; return; } const r = x.rows[x.pos]; if (!r) { x.found = false; return; } x.pos++; x.n++; x.found = true; x.cur = r; set(f, r.out); }; }
      case 'sql': return this.sql(n.s, n.p);
      case 'txn': return () => { if (n.s.k !== 'noop' && en.dmlDepth > 0) throw err('ORA-04092', [n.s.k === 'setcons' ? 'SET CONSTRAINTS' : n.s.k.toUpperCase()]); en.txn(n.s); };
      case 'callst': return this.callst(n);
      case 'execimm': { const e = ex(n.e), us = n.using.map(ex); return (f) => { const text = toStr(e.f(f)); const r = en.dynamic(text, us.map((u) => u.f(f))); if (n.into) { if (!r.rows) throw err('ORA-06504'); if (!r.rows.length) throw err('ORA-01403'); if (r.rows.length > 1) throw err('ORA-01422'); this.into(n.into, r.cols, false, n.p)(f, r.rows[0]); } }; }
    }
    throw new Error('stmt ' + n.k);
  }
  sql(s, p) {
    const en = this.en, cc = this.sqlcc();
    if (s.k !== 'query') { const d = en.compileDml(s, cc); return (f) => { d.run(f); }; }
    let b = s.body; if (b.k !== 'select' || !b.into) throw err('PLS-00428', [], p); const q = en.compileQuery(s, null, cc), set = this.into(b.into, q.cols, b.bulk, b.intoP);
    return (f) => { en.checkMut(cc.tables); const r = q.run({ pl: f.pl, x: { cache: new Map() } }); if (b.bulk) { en.rowcount = r.length; set(f, r.map((x) => x.out)); return; } en.rowcount = Math.min(r.length, 1); if (!r.length) throw err('ORA-01403'); if (r.length > 1) throw err('ORA-01422', [], undefined, `Este SELECT … INTO ha devuelto ${r.length} filas y solo cabe una. Afina el WHERE o recórrelas con FOR r IN (SELECT …) LOOP.`); set(f, r[0].out); };
  }
  callst(n) {
    const en = this.en, e = n.e, name = e.path ?? e.name; if (e.k === 'field' || e.k === 'index') { const r = en.expr(e, null, this.cc); if (r.st) return (f) => { r.f(f); }; throw err('PLS-00221', [e.name], n.p); } const args = e.args ?? [], full = name.join('.'), a = () => args.map((x) => en.expr(x.e, null, this.cc));
    if (name[0] === 'DBMS_OUTPUT') { const v = a(); switch (name[1]) { case 'PUT_LINE': if (v.length !== 1) throw err('PLS-00306', ['PUT_LINE'], n.p, 'PUT_LINE recibe un solo texto. Une los trozos con ||.'); if (v[0].t.t === 'BOOLEAN' || v[0].t.t === 'REC') throw err('PLS-00306', ['PUT_LINE'], n.p, v[0].t.t === 'REC' ? 'No se puede imprimir un registro entero. Imprime sus campos.' : 'No se puede imprimir un BOOLEAN directamente.'); return (f) => { en.print(toStr(v[0].f(f)) ?? '', true); }; case 'PUT': return (f) => { en.print(toStr(v[0].f(f)) ?? '', false); }; case 'NEW_LINE': return () => { en.print('', true); }; case 'ENABLE': case 'DISABLE': return () => undefined; } throw err('PLS-00302', [name[1] ?? ''], n.p, '¿Querías decir DBMS_OUTPUT.PUT_LINE?'); }
    if (full === 'RAISE_APPLICATION_ERROR') { const v = a(); if (v.length < 2) throw err('PLS-00306', [full], n.p, "Se usa así: RAISE_APPLICATION_ERROR(-20001, 'mensaje');"); return (f) => { const c = toNum(v[0].f(f)), m = toStr(v[1].f(f)) ?? ''; if (!(c <= -20000 && c >= -20999)) throw err('ORA-21000', [String(c)]); const x = new OraError(`ORA${c}`, [m], undefined, 'Es el error que lanza tu propio código con RAISE_APPLICATION_ERROR. La operación se ha rechazado y no ha cambiado nada.'); x.msg = m; x.app = true; throw x; }; }
    if (full === 'COMMIT') return () => undefined;
    const h = this.lookup(name[0]); if (h) { const r = this.call({ ...e, name, args }, null, this.cc); if (r && (r.st || r.proc)) return (f) => { r.f(f); }; if (h.sym.kind === 'cursor') throw err('PLS-00221', [name[0]], n.p, `${name[0]} es un cursor. Se usa con OPEN, FETCH y CLOSE.`); throw err('PLS-00221', [full], n.p, h.sym.kind === 'sub' ? 'Es una función: guarda su resultado en una variable, x := f(…);' : `${full} es una variable. ¿Falta «:= valor»?`); }
    const u = en.st.procs.get(name.at(-1)); if (u) { if (u.kind === 'FUNCTION') throw err('PLS-00221', [full], n.p, 'Es una función: guarda su resultado en una variable, x := f(…);'); const c = en.plCall(name.at(-1), args, null, this.cc, n.p); return (f) => { c.f(f); }; }
    const c = closest(name.at(-1), [...en.st.procs.keys(), 'DBMS_OUTPUT', 'RAISE_APPLICATION_ERROR', 'PUT_LINE']); throw err('PLS-00201', [full], n.p, c === 'PUT_LINE' ? '¿Querías decir DBMS_OUTPUT.PUT_LINE?' : c ? `¿Querías decir ${c}?` : 'No existe ningún procedimiento con ese nombre.');
  }
}

export const PlMixin = {
  cols(t) { return t; },
  relCols(name) { return this.st.tables.get(name)?.cols ?? (this.st.views.has(name) ? this.viewQuery(this.st.views.get(name), {}).cols : this.dict(name)?.cols) ?? null; },
  /** compila un subprograma local (parent) o almacenado (parent=null) y rellena `sym` */
  compileRoutine(s, parent, sym, cc) {
    const fn = { n: 0, ret: null }, sc = new PlScope(this, parent, fn, parent ? parent.cc : cc); sc.inLoop = sc.inHandler = false; sym.kind ??= 'sub'; sym.ret = fn.ret = s.kind === 'FUNCTION' ? sc.type(s.ret) : null;
    sym.params = s.params.map((x) => { const t = sc.type(x.type), y = { name: x.name, mode: x.mode, type: t, slot: sc.slot(), def: x.def && this.expr(x.def, null, sc.cc) }; sc.add(x.name, { kind: 'var', slot: y.slot, type: t, ro: x.mode === 'IN' ? `${x.name} es un parámetro IN, de solo lectura. Copia su valor en una variable, o decláralo OUT / IN OUT.` : null }, x.p); return y; });
    const body = sc.block(s.b, s.decls); sym.run = (act) => { const r = body({ pl: act, x: { cache: new Map() } }); if (fn.ret && r?.s !== 'ret') throw err('ORA-06503'); return r?.v ?? null; }; return sym;
  },
  /** llamada a un subprograma: (sym puede compilarse más tarde) */
  routineCall(sym, args, s, cc, p, upOf) {
    const ps = sym.params, map = ps.map(() => null); let pos = 0; const sig = `${sym.name}(${ps.map((x) => `${x.name} ${x.mode} ${typeText(x.type)}`).join(', ')})`;
    for (const a of args) { const i = a.name ? ps.findIndex((x) => x.name === a.name) : pos++; if (i < 0 || i >= ps.length || map[i]) throw err(cc.sql ? 'ORA-06553' : 'PLS-00306', cc.sql ? [`PLS-306: número o tipos de argumentos erróneos al llamar a '${sym.name}'`] : [sym.name], p, `La definición es ${sig}.`); map[i] = a.e; }
    const b = ps.map((x, i) => { if (!map[i]) { if (x.def) return null; throw err(cc.sql ? 'ORA-06553' : 'PLS-00306', cc.sql ? [`PLS-306: número o tipos de argumentos erróneos al llamar a '${sym.name}'`] : [sym.name], p, `Falta el parámetro ${x.name}. La definición es ${sig}.`); } if (x.mode === 'IN') return { v: this.expr(map[i], s, cc) }; if (!cc.pl || cc.sql) throw err('PLS-00363', ['parámetro ' + x.name], p, `${x.name} es ${x.mode}: hay que pasarle una variable desde un bloque PL/SQL.`); return { v: x.mode === 'IN OUT' ? this.expr(map[i], s, cc) : null, l: cc.pl.lval(map[i]) }; });
    return { ret: sym.ret, f: (f) => {
      const up = upOf ? upOf(f) : null, act = { v: [], up, trg: up?.trg, cp: p }; ps.forEach((x, i) => { act.v[x.slot] = b[i]?.v ? coerce(copyVal(b[i].v.f(f)), x.type, null) : b[i] ? initVal(x.type) : null; }); ps.forEach((x, i) => { if (!b[i]) act.v[x.slot] = x.def.f({ pl: act }); });
      if (++this.callDepth > 400) { this.callDepth = 0; const e = err('LAB-00002', [], undefined, 'El subprograma se llama a sí mismo sin fin (recursión infinita).'); e.fatal = true; throw e; }
      let r; try { r = sym.run(act); } catch (e) { if (e.frames && sym.unit) { e.frames.push({ kind: sym.unit.kind, unit: sym.unit.name, p: e.p !== undefined && !e.frames.length ? e.p : act.cp }); if (e.frames.length === 1) e.p = undefined; } throw e; } finally { this.callDepth--; }
      ps.forEach((x, i) => { if (b[i]?.l) b[i].l.set(f, act.v[x.slot]); }); return r;
    } };
  },
  compileProc(u) {
    let c = this.cached(u); if (c) return c; c = { errors: [], name: u.name, unit: u, params: [], ret: null }; this.cache(u, c); const s = u.ast.sub; if (!s) { c.errors.push(u.ast.err); return c; }
    try { this.compileRoutine(s, null, c, { errors: c.errors }); } catch (e) { if (!(e instanceof OraError)) throw e; c.errors.push(e); } return c;
  },
  plCall(name, args, s, cc, p) {
    const u = this.st.procs.get(name), c = this.compileProc(u), k = this.routineCall(c, args, s, cc, p); return { ret: c.ret, f: (f) => { if (c.errors.length) throw err('ORA-06575', [name], undefined, `${name} tiene un error de compilación: ${c.errors[0].line}`); return k.f(f); } };
  },
  compileTrigger(tr) {
    let c = this.cached(tr); if (c) return c; const a = tr.ast; c = { errors: [] }; this.cache(tr, c); if (a.err) { c.errors.push(a.err); return c; }
    const cols = this.relCols(tr.table); if (!cols) { c.errors.push(this.noTable(tr.table, a.tp)); return c; }
    const comp = a.timing === 'COMPOUND', trig = { table: tr.table, cols, old: a.old, new: a.new, row: !!a.row, canSet: a.timing === 'BEFORE' && !!a.row }, base = { errors: c.errors };
    try {
      if (a.when) { if (!a.row) throw err('ORA-04077', [], a.whenP); if (/\bSELECT\b/i.test(a.whenText)) throw err('ORA-02251', [], a.whenP, 'El WHEN de un disparador no puede llevar subconsultas. Mete la condición en el cuerpo con SELECT … INTO y un IF.'); c.when = this.cond(a.when, null, { sql: true, trig: { ...trig, row: true }, whenTrg: true }).f; }
      const wrap = (run) => (act) => { try { run({ pl: act, x: { cache: new Map() } }); } catch (e) { if (e.frames && !e.frames.length && e.p !== undefined) { act.cp = e.p; e.p = undefined; } if (e.frames) e.trgP = e.frames.length ? e.trgP : act.cp; if (e.frames) (e.ps ??= new Map()).set(tr.name, act.cp); throw e; } };
      if (!comp) { const sc = new PlScope(this, null, { n: 0, ret: null }, { ...base, trig }), run = wrap(sc.block({ ...a.b.b }, a.b.decls)); c.run = (trg) => run({ v: [], up: null, trg, cp: a.b.p }); }
      else {
        const sc = new PlScope(this, null, { n: 0, ret: null }, { ...base, trig: { ...trig, row: false } }), inits = sc.declare(a.compound.decls); c.secs = {}; c.start = (trg) => { const act = { v: [], up: null, trg, cp: a.bodyP }; for (const i of inits) i({ pl: act }); return act; };
        for (const [k, x] of Object.entries(a.compound.secs)) { const s2 = new PlScope(this, sc, sc.fn, { ...sc.cc, trig: { ...trig, row: k.endsWith('ROW'), canSet: k === 'BEFORE EACH ROW' } }); c.secs[k] = wrap(s2.block(x.b, x.decls)); }
      }
    } catch (e) { if (!(e instanceof OraError)) throw e; c.errors.push(e); }
    c.fatal = c.errors.find((e) => FATAL_TRG.has(e.code)); return c;
  },
  runAnon(ast) {
    const errors = [], sc = new PlScope(this, null, { n: 0, ret: null }, { errors }), run = sc.block({ ...ast.b.b, label: ast.b.label }, ast.b.decls); if (errors.length) { const e = errors[0]; e.all = errors; e.compile = true; throw e; }
    const act = { v: [], up: null, cp: ast.p }, sp = this.undo.length, pend = new Set(this.pending), tx = this.txNo;
    try { run({ pl: act, x: { cache: new Map() } }); } catch (e) { if (this.txNo === tx) { this.undoTo(sp); this.pending = pend; } else this.undoTo(0); if (e.frames) e.frames.push({ kind: 'anon', p: act.cp }); throw e; }
  },
};
void STR; void unsupported;
