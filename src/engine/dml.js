// INSERT / UPDATE / DELETE, restricciones y disparo de triggers (mixin de Engine).
import { err, closest } from './errors.js';
import { coerce, keyOf, copyVal, cmpVal } from './values.js';
import { Scope } from './query.js';

const kv = (t, vals, cols) => { const k = []; let nulls = 0; for (const c of cols) { const j = t.cols.findIndex((x) => x.name === c); let v = vals[j]; if (v === null) nulls++; if (typeof v === 'string' && t.cols[j].type.t === 'CHAR') v = v.trimEnd(); k.push(keyOf(v)); } return { k: k.join('\u0001'), nulls }; };

export const DmlMixin = {
  // ───── almacenamiento con deshacer ─────
  put(tn, v) { const t = this.st.tables.get(tn), id = ++this.st.rowSeq; t.rows.set(id, v); this.undo.push(['i', tn, id]); return id; },
  set(tn, id, v) { const t = this.st.tables.get(tn); this.undo.push(['u', tn, id, t.rows.get(id)]); t.rows.set(id, v); },
  rem(tn, id) { const t = this.st.tables.get(tn); this.undo.push(['d', tn, id, t.rows.get(id)]); t.rows.delete(id); },
  undoTo(n) {
    const sort = new Set();
    while (this.undo.length > n) { const [k, tn, id, v] = this.undo.pop(), t = this.st.tables.get(tn); if (!t) continue; if (k === 'i') t.rows.delete(id); else { t.rows.set(id, v); if (k === 'd') sort.add(t); } }
    for (const t of sort) t.rows = new Map([...t.rows].sort((a, b) => a[0] - b[0]));
  },
  // ───── disparadores ─────
  trgCtx(op, table, cols) {
    const L = [];
    for (const tr of this.st.triggers.values()) {
      if (tr.table !== table || !tr.enabled) continue; if (!tr.ast.events.some((e) => e.ev === op && (op !== 'UPDATE' || !e.cols || !cols || e.cols.some((c) => cols.has(c))))) continue; L.push(tr);
    }
    L.sort((a, b) => (a.ast.follows?.includes(b.name) ? 1 : b.ast.follows?.includes(a.name) ? -1 : a.seq - b.seq));
    return { op, table, cols, L: L.map((tr) => ({ tr, act: null })) };
  },
  has(ctx, timing, row) { return ctx.L.some(({ tr }) => (tr.ast.timing === 'COMPOUND' ? !tr.ast.compound || !!tr.ast.compound.secs[`${timing} ${row ? 'EACH ROW' : 'STATEMENT'}`] : tr.ast.timing === timing && !!tr.ast.row === row)); },
  fire(ctx, timing, row, old, nw) {
    for (const e of ctx.L) {
      const { tr } = e, a = tr.ast, comp = a.timing === 'COMPOUND'; let sec = null;
      if (comp) { if (a.compound) { sec = `${timing} ${row ? 'EACH ROW' : 'STATEMENT'}`; if (!a.compound.secs[sec]) continue; } } else if (a.timing !== timing || !!a.row !== row) continue;
      const c = this.compileTrigger(tr); if (c.errors.length) throw err('ORA-04098', [`${this.user}.${tr.name}`], undefined, `${tr.name} tiene un error de compilación: ${c.errors[0].line}. Corrígelo, o bórralo con DROP TRIGGER ${tr.name};`);
      this.tick(20); const trg = { op: ctx.op, cols: ctx.cols, old, new: nw };
      const node = this.traceAdd({ t: 'trg', name: tr.name, table: ctx.table, timing, row, op: ctx.op, old: old && [...old], before: nw && [...nw] });
      if (c.when && c.when({ pl: { trg }, x: { cache: new Map() } }) !== true) { if (node) node.skipped = true; continue; }
      this.depth++;
      try { if (comp) { e.act ??= c.start(trg); e.act.trg = trg; c.secs[sec](e.act); } else c.run(trg); }
      catch (x) { if (x.frames) { x.frames.push({ kind: 'trigger', unit: tr.name, p: x.ps?.get(tr.name) }); if (node) node.err = x.line; } throw x; }
      finally { this.depth--; if (node) node.new = nw && [...nw]; }
    }
  },
  traceAdd(o) { if (!this.trace || this.trace.length > 600) return null; o.depth = this.depth; this.trace.push(o); return o; },
  /** marco común de una sentencia: atomicidad, disparadores de sentencia y comprobación final */
  stmt(op, tn, cols, fn, cause) {
    if (this.inSql && !cause) throw err('ORA-14551'); if (this.dmlDepth >= 50) throw err('ORA-00036');
    const sp = this.undo.length, pend = new Set(this.pending), node = this.traceAdd({ t: 'dml', op, table: tn, cause }); this.dmlDepth++; this.depth++;
    try {
      const c = this.trgCtx(op, tn, cols), touched = []; this.fire(c, 'BEFORE', false, null, null); fn(c, touched); this.endChecks(op, tn, touched);
      if (node) node.n = touched.length; this.fire(c, 'AFTER', false, null, null); return touched;
    } catch (e) { this.undoTo(sp); this.pending = pend; if (node) node.failed = true; throw e; } finally { this.dmlDepth--; this.depth--; }
  },
  mutating(tn, fn) { this.mut.push(tn); try { return fn(); } finally { this.mut.pop(); } },
  checkMut(tables) { for (const t of tables) if (this.mut.includes(t)) throw err('ORA-04091', [`${this.user}.${t}`]); },
  // ───── restricciones de fila ─────
  isDef(c) { return c.deferrable && (this.consMode.get(c.name) ?? this.consMode.get('*') ?? !!c.deferred); },
  rowChecks(t, v, old) {
    t.cols.forEach((c, j) => { if (c.notNull && v[j] === null) throw old ? err('ORA-01407', [`"${this.user}"."${t.name}"."${c.name}"`]) : err('ORA-01400', [`"${this.user}"."${t.name}"."${c.name}"`]); });
    for (const c of t.cons) {
      if (c.type !== 'C' || !c.cond || !c.enabled) continue;
      if (this.checkCon(t, c, v)) continue; if (this.isDef(c)) { this.pending.add(`${t.name}.${c.name}`); continue; }
      throw this.checkErr(t, c, v);
    }
  },
  checkErr(t, c, v) { const names = t.cols.filter((x) => new RegExp(`(^|[^\\p{L}\\p{N}_$#])${x.name.replace(/[$#]/g, '\\$&')}($|[^\\p{L}\\p{N}_$#])`, 'iu').test(c.text)); return err('ORA-02290', [`${this.user}.${c.name}`], undefined, `La restricción exige: ${c.text}. La fila tiene ${names.map((x) => `${x.name} = ${this.show(v[t.cols.indexOf(x)])}`).join(', ')}.`); },
  checkCon(t, c, v) {
    let k = this.cached(c); if (!k) { const s = new Scope(null, null); s.src.push({ alias: t.name, cols: t.cols }); k = this.expr(c.cond, s, { sql: true, check: true }); this.cache(c, k); }
    return k.f({ rows: [{ id: 0, v }], x: { cache: new Map() } }) !== false;
  },
  uniqueCheck(tn, ids) {
    const t = this.st.tables.get(tn);
    for (const c of [...t.cons.filter((x) => (x.type === 'P' || x.type === 'U') && x.enabled), ...[...this.st.indexes.values()].filter((x) => x.uniq && x.table === tn && x.cols.every((y) => typeof y === 'string')).map((x) => ({ name: x.name, cols: x.cols }))]) {
      const want = new Map(); for (const id of ids) { const v = t.rows.get(id); if (!v) continue; const { k, nulls } = kv(t, v, c.cols); if (nulls === c.cols.length) continue; if (want.has(k)) { this.dup(t, c, v); continue; } want.set(k, id); }
      if (!want.size) continue; for (const [id, v] of t.rows) { this.tick(); const w = want.get(kv(t, v, c.cols).k); if (w !== undefined && w !== id) this.dup(t, c, v); }
    }
  },
  dup(t, c, v) { if (this.isDef(c)) { this.pending.add(`${t.name}.${c.name}`); return; } throw err('ORA-00001', [`${this.user}.${c.name}`], undefined, `Ya hay una fila en ${t.name} con ${c.cols.map((x) => `${x} = ${this.show(v[t.cols.findIndex((y) => y.name === x)])}`).join(', ')}, y ${c.type === 'P' ? 'es la clave primaria' : 'no se puede repetir'}.`); },
  parentKeys(c) { const p = this.st.tables.get(c.ref), s = new Set(); if (p) for (const v of p.rows.values()) s.add(kv(p, v, c.refCols).k); return s; },
  fkErr(t, c, v) { return err('ORA-02291', [`${this.user}.${c.name}`], undefined, `En ${c.ref} no hay ninguna fila con ${c.refCols.map((x, i) => `${x} = ${this.show(v[t.cols.findIndex((y) => y.name === c.cols[i])])}`).join(', ')}, y ${t.name} apunta a ella. Inserta antes la fila en ${c.ref}${c.deferrable ? ', o empieza la transacción con SET CONSTRAINTS ALL DEFERRED' : ''}.`); },
  endChecks(op, tn, touched) {
    const t = this.st.tables.get(tn);
    if (op === 'UPDATE') this.uniqueCheck(tn, touched.map((x) => x.id));
    if (op !== 'DELETE') for (const c of t.cons) {
      if (c.type !== 'R' || !c.enabled) continue; let keys = null;
      for (const { id } of touched) { const v = t.rows.get(id); if (!v) continue; const { k, nulls } = kv(t, v, c.cols); if (nulls) continue; keys ??= this.parentKeys(c); if (!keys.has(k)) { if (this.isDef(c)) { this.pending.add(`${tn}.${c.name}`); break; } throw this.fkErr(t, c, v); } }
    }
    if (op !== 'INSERT') for (const ch of this.st.tables.values()) for (const c of ch.cons) {
      if (c.type !== 'R' || c.ref !== tn || !c.enabled) continue; const lost = new Map(); for (const { old } of touched) if (old) { const { k, nulls } = kv(t, old, c.refCols); if (!nulls) lost.set(k, old); } if (!lost.size) continue;
      for (const k of this.parentKeys(c)) lost.delete(k); if (!lost.size) continue;
      let n = 0, key = null; for (const v of ch.rows.values()) { const x = kv(ch, v, c.cols); if (!x.nulls && lost.has(x.k)) { n++; key ??= lost.get(x.k); } }
      if (n) { if (this.isDef(c)) { this.pending.add(`${ch.name}.${c.name}`); continue; } throw err('ORA-02292', [`${this.user}.${c.name}`], undefined, `Hay ${n} fila(s) en ${ch.name} que apuntan a ${c.refCols.map((x) => `${x} = ${this.show(key[t.cols.findIndex((y) => y.name === x)])}`).join(', ')} de ${tn}. Bórralas antes, o define la clave ajena con ON DELETE CASCADE / SET NULL.`); }
    }
  },
  /** comprobación completa de una restricción sobre toda la tabla; devuelve el error o null */
  validate(tn, c) {
    const t = this.st.tables.get(tn); if (!t) return null;
    if (c.nn) { const j = t.cols.findIndex((x) => x.name === c.cols[0]); for (const v of t.rows.values()) if (v[j] === null) return err('ORA-02296', [`${this.user}.${c.name}`]); return null; }
    if (c.type === 'C') { for (const v of t.rows.values()) if (!this.checkCon(t, c, v)) return this.checkErr(t, c, v); return null; }
    if (c.type === 'R') { const keys = this.parentKeys(c); for (const v of t.rows.values()) { const { k, nulls } = kv(t, v, c.cols); if (!nulls && !keys.has(k)) return this.fkErr(t, c, v); } return null; }
    const seen = new Set(); for (const v of t.rows.values()) { const { k, nulls } = kv(t, v, c.cols); if (nulls === c.cols.length) continue; if (seen.has(k)) return err('ORA-00001', [`${this.user}.${c.name}`], undefined, `Hay filas repetidas en ${tn} (${c.cols.join(', ')}).`); seen.add(k); } return null;
  },
  // ───── ejecución física ─────
  insertRows(tn, rows, viaValues, cause) {
    const t = this.st.tables.get(tn);
    return this.stmt('INSERT', tn, null, (c, touched) => {
      const ar = this.has(c, 'AFTER', true), one = (v) => {
        v = v.map((x, j) => coerce(x, t.cols[j].type, `"${this.user}"."${tn}"."${t.cols[j].name}"`)); this.fire(c, 'BEFORE', true, null, v);
        v = v.map((x, j) => coerce(x, t.cols[j].type, `"${this.user}"."${tn}"."${t.cols[j].name}"`)); this.rowChecks(t, v); const id = this.put(tn, v); this.uniqueCheck(tn, [id]); touched.push({ id, nw: v });
        if (ar) this.mutating(tn, () => this.fire(c, 'AFTER', true, null, v));
      };
      if (viaValues) one(rows[0]); else this.mutating(tn, () => rows.forEach(one));
    }, cause);
  },
  updateRows(tn, cols, list, cause) { // list: [{id, set:Map(j→v)}]
    const t = this.st.tables.get(tn);
    return this.stmt('UPDATE', tn, cols, (c, touched) => this.mutating(tn, () => {
      for (const { id, set } of list) {
        const old = t.rows.get(id); if (!old) continue; let v = old.slice(); for (const [j, x] of set) v[j] = coerce(x, t.cols[j].type, `"${this.user}"."${tn}"."${t.cols[j].name}"`);
        this.fire(c, 'BEFORE', true, old, v); v = v.map((x, j) => coerce(x, t.cols[j].type, `"${this.user}"."${tn}"."${t.cols[j].name}"`)); this.rowChecks(t, v, old); this.set(tn, id, v); touched.push({ id, old, nw: v }); this.fire(c, 'AFTER', true, old, v);
      }
    }), cause);
  },
  deleteRows(tn, ids, cause) {
    const t = this.st.tables.get(tn);
    return this.stmt('DELETE', tn, null, (c, touched) => this.mutating(tn, () => {
      for (const id of ids) {
        const old = t.rows.get(id); if (!old) continue; this.fire(c, 'BEFORE', true, old, null); this.rem(tn, id); touched.push({ id, old });
        for (const ch of this.st.tables.values()) for (const k of ch.cons) {
          if (k.type !== 'R' || k.ref !== tn || !k.enabled || !k.onDelete) continue; const pk = kv(t, old, k.refCols); if (pk.nulls) continue;
          const hit = [...ch.rows].filter(([, v]) => kv(ch, v, k.cols).k === pk.k).map(([i]) => i); if (!hit.length) continue; const why = `ON DELETE ${k.onDelete} de ${k.name}`;
          if (k.onDelete === 'CASCADE') this.deleteRows(ch.name, hit, why); else { const js = k.cols.map((x) => ch.cols.findIndex((y) => y.name === x)); this.updateRows(ch.name, new Set(k.cols), hit.map((i) => ({ id: i, set: new Map(js.map((j) => [j, null])) })), why); }
        }
        this.fire(c, 'AFTER', true, old, null);
      }
    }), cause);
  },
  // ───── compilación ─────
  dmlTarget(n, cc) {
    const name = n.table, alias = n.alias ?? name, t = this.st.tables.get(name); if (t) { cc.tables.add(name); return { base: name, t, alias, cols: t.cols, map: t.cols.map((_, j) => j), rows: () => [...this.st.tables.get(name).rows].map(([id, v]) => ({ id, v })) }; }
    const v = this.st.views.get(name); if (!v) { if (this.dict(name)) throw err('ORA-01031', [], n.tp); throw this.noTable(name, n.tp); }
    const q = this.viewQuery(v, cc, n.tp), op = n.k.toUpperCase(), io = [...this.st.triggers.values()].some((x) => x.table === name && x.enabled && x.ast.timing === 'INSTEAD OF' && x.ast.events.some((e) => e.ev === op)), rows = () => q.run({ up: null, pl: null, x: { cache: new Map() } }).map((r) => ({ id: r.rid ?? null, v: r.out }));
    if (io) return { view: name, alias, cols: q.cols, map: q.cols.map((_, j) => j), rows, instead: true };
    if (v.readOnly) throw err('ORA-42399', [], n.tp); const s = q.simple, b = s && this.st.tables.get(s.base);
    if (!b) throw err('ORA-01732', [], n.tp, 'La vista tiene JOIN, GROUP BY, DISTINCT o funciones, así que Oracle no sabe qué filas tocar. Para poder modificarla crea un disparador INSTEAD OF.');
    return { base: s.base, t: b, alias, cols: q.cols, map: s.map.map((c) => (c === null ? -1 : b.cols.findIndex((x) => x.name === c))), rows, check: v.check ? (ids) => { const ok = new Set(rows().map((r) => r.id)); if (ids.some((i) => b.rows.has(i) && !ok.has(i))) throw err('ORA-01402'); } : null };
  },
  colIdx(tg, name, p) { const j = tg.cols.findIndex((c) => c.name === name); if (j < 0) { const c = closest(name, tg.cols.map((x) => x.name)); throw err('ORA-00904', [`"${name}"`], p, c ? `¿Querías decir ${c}?` : `${tg.base ?? tg.view} tiene estas columnas: ${tg.cols.map((x) => x.name).join(', ')}.`); } if (tg.map[j] < 0) throw err('ORA-01733', [], p); return j; },
  compileDml(n, cc) {
    cc = { ...cc, sql: true, tables: cc.tables ?? new Set() }; const c = this[`c_${n.k}`](n, cc);
    let ret = null; if (n.ret) { if (!cc.pl) throw err('ORA-00933', [], n.p, 'RETURNING … INTO solo se puede usar dentro de PL/SQL.'); const s = new Scope(null, null); s.src.push({ alias: c.tg.alias, cols: c.tg.t.cols }); const es = n.ret.map((e) => this.expr(e, s, cc)), into = cc.pl.into(n.retInto, es.map((e) => ({ type: e.t })), n.retBulk, n.p); ret = (f, touched) => { const rows = touched.map((x) => { const fr = { rows: [{ id: x.id, v: x.nw ?? x.old }], pl: f.pl, x: f.x }; return es.map((e) => e.f(fr)); }); if (!n.retBulk && rows.length > 1) throw err('ORA-01422'); if (n.retBulk || rows.length) into(f, n.retBulk ? rows : rows[0]); }; }
    return { tables: cc.tables, op: n.k, run: (f) => { this.checkMut(cc.tables); f = { up: null, pl: f?.pl ?? null, x: { cache: new Map() } }; const t = c.run(f); c.tg.check?.(t.map((x) => x.id)); ret?.(f, t); this.rowcount = t.length; return t.length; } };
  },
  insteadOf(tg, op, cols, list) {
    const c = this.trgCtx(op, tg.view, cols), sp = this.undo.length, node = this.traceAdd({ t: 'dml', op, table: tg.view, view: true }); this.depth++;
    try { for (const { old, nw } of list) this.fire(c, 'INSTEAD OF', true, old, nw); if (node) node.n = list.length; return list; } catch (e) { this.undoTo(sp); throw e; } finally { this.depth--; }
  },
  c_insert(n, cc) {
    const tg = this.dmlTarget(n, cc), js = n.cols ? n.cols.map((c, i) => this.colIdx(tg, c, n.colp[i])) : tg.cols.map((_, j) => j); if (new Set(js).size < js.length) throw err('ORA-00957', [], n.p);
    const defs = new Map(); if (tg.t) tg.t.cols.forEach((c, j) => { if (c.def) defs.set(j, this.expr(c.def, null, { sql: true })); });
    const full = (vals, given, f) => { if (tg.instead) { const r = tg.cols.map(() => null); js.forEach((j, i) => { r[j] = coerce(vals[i], tg.cols[j].type, tg.cols[j].name); }); return r; } const b = tg.t.cols.map(() => undefined); js.forEach((j, i) => { if (given[i]) b[tg.map[j]] = vals[i]; }); return b.map((v, j) => (v !== undefined ? v : tg.t.cols[j].identity ? this.identity(tg.base, j) : defs.has(j) ? defs.get(j).f(f) : null)); };
    const cnt = (k, p) => { if (k > js.length) throw err('ORA-00913', [], p, `${tg.base ?? tg.view}: esperaba ${js.length} valores (${js.map((j) => tg.cols[j].name).join(', ')}) y hay ${k}.`); if (k < js.length) throw err('ORA-00947', [], p, `${tg.base ?? tg.view}: esperaba ${js.length} valores (${js.map((j) => tg.cols[j].name).join(', ')}) y hay ${k}.`); };
    if (n.rec) { const e = this.expr(n.rec, null, cc); return { tg, run: (f) => { const r = e.f(f), v = Object.values(r?.v ?? {}); cnt(v.length, n.p); return this.insertRows(tg.base, [v.map(copyVal)], true); } }; }
    if (n.values) {
      cnt(n.values.length, n.valp[Math.min(js.length, n.values.length - 1)]); const es = n.values.map((e) => (e.k === 'default' ? null : this.expr(e, null, cc))), given = es.map(Boolean);
      return { tg, run: (f) => {
        const vals = es.map((e, i) => { if (!e) return null; const c = tg.cols[js[i]]; try { return coerce(e.f(f), c.type, `"${this.user}"."${tg.base ?? tg.view}"."${c.name}"`); } catch (x) { if (!cc.pl) x.p ??= n.valp[i]; if (x.code === 'ORA-01722') x.hint = `${c.name} es numérica y le has dado un texto que no es un número.`; throw x; } });
        const r = full(vals, given, f); return tg.instead ? this.insteadOf(tg, 'INSERT', null, [{ old: null, nw: r }]) : this.insertRows(tg.base, [r], true);
      } };
    }
    const q = this.compileQuery(n.q, null, cc); cnt(q.cols.length, n.q.p); const given = js.map(() => true);
    return { tg, run: (f) => { const rows = (tg.base ? this.mutating(tg.base, () => q.run(f)) : q.run(f)).map((r) => full(r.out, given, f)); return tg.instead ? this.insteadOf(tg, 'INSERT', null, rows.map((nw) => ({ old: null, nw }))) : this.insertRows(tg.base, rows, false); } };
  },
  targets(n, tg, cc) {
    const s = new Scope(null, null); s.src.push({ alias: tg.alias, table: tg.base ?? tg.view, cols: tg.cols }); let w = null, cur = null; if (n.where) { s.noAgg = true; w = this.cond(n.where, s, cc); } if (n.currentOf) cur = cc.pl.currentOf(n.currentOf, n.p);
    return { s, pick: (f) => { if (cur) { const id = cur(f); return tg.rows().filter((r) => r.id === id); } const fr = { up: f, pl: f.pl, x: f.x, rows: null }; return tg.rows().filter((r) => { this.tick(); fr.rows = [r]; return !w || w.f(fr) === true; }); } };
  },
  c_update(n, cc) {
    const tg = this.dmlTarget(n, cc), T = this.targets(n, tg, cc), cols = new Set(), sets = n.sets.map((x) => {
      const js = x.cols.map((c) => this.colIdx(tg, c, x.p)); js.forEach((j) => { const nm = tg.base ? tg.t.cols[tg.map[j]].name : tg.cols[j].name; if (cols.has(nm)) throw err('ORA-00957', [], x.p); cols.add(nm); });
      if (x.q) { const q = this.subquery(x.q, T.s, cc); if (q.cols.length !== js.length) throw err(q.cols.length > js.length ? 'ORA-00913' : 'ORA-00947', [], x.p); return (fr) => { const r = q.rows(fr); if (r.length > 1) throw err('ORA-01427', [], x.p); return js.map((j, i) => [j, r.length ? r[0].out[i] : null]); }; }
      if (x.e.k === 'default') { const d = tg.t.cols[tg.map[js[0]]].def, e = d && this.expr(d, null, { sql: true }); return (fr) => [[js[0], e ? e.f(fr) : null]]; } const e = this.expr(x.e, T.s, cc);
      return (fr) => { try { return [[js[0], e.f(fr)]]; } catch (z) { if (z.code === 'ORA-01722' && x.e.k === 'bin' && x.e.op === '+') z.hint = 'En Oracle «+» solo suma números. Para unir textos se usa ||: SET nombre = nombre || \'-EXP\'.'; throw z; } };
    });
    return { tg, run: (f) => {
      const calc = () => T.pick(f).map((r) => { const fr = { up: f, pl: f.pl, x: f.x, rows: [r] }; return { r, set: sets.flatMap((s) => s(fr)) }; }), L = tg.base ? this.mutating(tg.base, calc) : calc();
      if (tg.instead) return this.insteadOf(tg, 'UPDATE', cols, L.map(({ r, set }) => { const nw = r.v.slice(); for (const [j, v] of set) nw[j] = coerce(v, tg.cols[j].type, tg.cols[j].name); return { old: r.v, nw }; }));
      return this.updateRows(tg.base, cols, L.map(({ r, set }) => ({ id: r.id, set: new Map(set.map(([j, v]) => [tg.map[j], v])) })));
    } };
  },
  c_delete(n, cc) {
    const tg = this.dmlTarget(n, cc), T = this.targets(n, tg, cc);
    return { tg, run: (f) => { const L = tg.base ? this.mutating(tg.base, () => T.pick(f)) : T.pick(f); return tg.instead ? this.insteadOf(tg, 'DELETE', null, L.map((r) => ({ old: r.v, nw: null }))) : this.deleteRows(tg.base, L.map((r) => r.id)); } };
  },
};
export { kv, cmpVal };
