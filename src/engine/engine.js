import { OraError, err, unsupported, closest } from './errors.js';
import { Parser } from './parser.js';
import { mask } from './lexer.js';
import { ODate, cfg, coerce, typeText, fmtDate, numStr, toStr } from './values.js';
import { QueryMixin, Scope, fam } from './query.js';
import { DmlMixin } from './dml.js';
import { PlMixin } from './plsql.js';

const T = (n) => ({ t: 'VARCHAR2', n }), N = { t: 'NUMBER' };
const PLUS = /^(set\s+(?!constraints?\b|transaction\b)|desc(ribe)?\b|show\b|prompt\b|rem(ark)?\b|exec(ute)?\b|spool\b|column\b|clear\b|variable\b|print\b|whenever\b|define\b|undefine\b|pause\b|accept\b|start\s|@|host\b|connect\s|disconnect\b|exit\b|quit\b)/i;
const PLSQL = /^(create\s+(or\s+replace\s+)?((non)?editionable\s+)?(trigger|function|procedure|package|type)\b|declare\b|begin\b|<<)/i;

/** Parte un script en sentencias: [{start,end,text,kind}] */
export function split(src) {
  const m = mask(src), out = []; let i = 0; const n = src.length, slash = /^[ \t]*\/[ \t]*\r?$/gm;
  while (i < n) {
    const ws = /^(\s|;)*/.exec(m.slice(i))[0].length; i += ws; if (i >= n) break;
    const bol = m.lastIndexOf('\n', i - 1) + 1, eol = m.indexOf('\n', i) < 0 ? n : m.indexOf('\n', i), line = m.slice(bol, eol);
    if (/^[ \t]*\/[ \t]*\r?$/.test(line)) { i = eol + 1; continue; }
    const rest = m.slice(i);
    if (PLUS.test(rest)) { const e = src.slice(i, eol).trimEnd().length + i; out.push({ start: i, end: e, text: src.slice(i, e), kind: 'plus' }); i = eol + 1; continue; }
    slash.lastIndex = i; const sm = slash.exec(m), lim = sm ? sm.index : n;
    if (PLSQL.test(rest)) {
      let end = lim, noSlash = !sm; const chunk = src.slice(i, lim);
      try { const p = new Parser(chunk); const a = p.plUnit(); if (!a.err && !a.sub?.err && !(a.k === 'createProc' && a.err)) { const e = p.toks[p.i - 1].e; if (m.slice(i + e, lim).trim()) { end = i + e; noSlash = true; } } else throw a.err; } catch { const nx = /\n(?=create\s+(or\s+replace\s+)?(trigger|function|procedure|table|view|sequence|index)\b)/i.exec(m.slice(i + 6, lim)); if (nx) { end = i + 6 + nx.index; noSlash = true; } }
      const t = src.slice(i, end).trimEnd(); out.push({ start: i, end: i + t.length, text: t, kind: 'plsql', noSlash }); i = end; continue;
    }
    let e = m.indexOf(';', i); if (e < 0 || e > lim) e = lim; const t = src.slice(i, e).trimEnd(); out.push({ start: i, end: i + t.length, text: t, kind: 'sql', noSemi: m[e] !== ';' && !sm }); i = e + 1;
  }
  return out;
}

const cloneTable = (t) => ({ ...t, cols: t.cols.map((c) => ({ ...c })), cons: t.cons.map((c) => ({ ...c })), rows: new Map(t.rows) });
const freshState = () => ({ tables: new Map(), views: new Map(), triggers: new Map(), procs: new Map(), seqs: new Map(), indexes: new Map(), rowSeq: 0, sys: 8000, seq: 0 });

export class Engine {
  constructor() { this.user = 'ALUMNO'; this.st = freshState(); this.maxMs = 8000; this.resetSession(); this.version = 0; this.cmap = new WeakMap(); }
  resetSession() { this.undo = []; this.savepoints = []; this.consMode = new Map(); this.pending = new Set(); this.seqCur = new Map(); this.mut = []; this.viewStack = []; this.dmlDepth = 0; this.depth = 0; this.inSql = 0; this.callDepth = 0; this.rowcount = null; this.curExc = null; this.out = []; this.trace = null; this.txNo = 0; this.steps = 0; this.t0 = Date.now(); this.warn = null; }
  cached(o) { const c = this.cmap.get(o); return c && c.v === this.version ? c.c : null; }
  cache(o, c) { this.cmap.set(o, { v: this.version, c }); }
  tick(n = 1) { this.steps += n; if (this.steps > 20000) { this.steps = 0; if (Date.now() - this.t0 > this.maxMs) { const e = err('LAB-00002'); e.fatal = true; throw e; } } }
  print(s, nl) { const o = this.out; if (o.length > 5000) { const e = err('LAB-00002', [], undefined, 'Se han escrito más de 5000 líneas con DBMS_OUTPUT. ¿Hay un bucle infinito?'); e.fatal = true; throw e; } if (this.openLine) o[o.length - 1] += s; else o.push(s); this.openLine = !nl; }
  show(v) { return v === null || v === undefined ? 'NULL' : typeof v === 'string' ? `'${v.trimEnd()}'` : v instanceof ODate ? fmtDate(v, v.ms % 864e5 ? 'DD/MM/YYYY HH24:MI:SS' : 'DD/MM/YYYY') : String(toStr(v)); }

  // ───── instantáneas ─────
  snapshot() { const s = this.st, c = { ...s }; c.tables = new Map([...s.tables].map(([k, t]) => [k, cloneTable(t)])); for (const k of ['views', 'procs', 'indexes']) c[k] = new Map(s[k]); c.triggers = new Map([...s.triggers].map(([k, v]) => [k, { ...v }])); c.seqs = new Map([...s.seqs].map(([k, v]) => [k, { ...v }])); return { st: c, undo: this.undo.slice(), savepoints: this.savepoints.map((x) => ({ ...x })), consMode: new Map(this.consMode), pending: new Set(this.pending), seqCur: new Map(this.seqCur) }; }
  restore(s) { const keep = this.st; this.st = s.st; const c = this.snapshot(); this.st = keep; this.resetSession(); this.st = c.st; this.undo = s.undo.slice(); this.savepoints = s.savepoints.map((x) => ({ ...x })); this.consMode = new Map(s.consMode); this.pending = new Set(s.pending); this.seqCur = new Map(s.seqCur); this.version++; }
  get dirty() { return this.undo.length > 0; }

  // ───── transacciones ─────
  commit() {
    for (const k of this.pending) {
      const i = k.indexOf('.'), tn = k.slice(0, i), c = this.st.tables.get(tn)?.cons.find((x) => x.name === k.slice(i + 1)), e = c && this.validate(tn, c);
      if (e) { this.rollback(); const x = err('ORA-02091'); x.msg += `\n${e.line}`; x.hint = `${x.hint} Falla ${c.name} (tabla ${tn}): ${e.hint}`; throw x; }
    }
    this.undo = []; this.savepoints = []; this.pending.clear(); this.consMode.clear(); this.txNo++;
  }
  rollback() { this.undoTo(0); this.savepoints = []; this.pending.clear(); this.consMode.clear(); this.txNo++; }
  txn(n) {
    switch (n.k) {
      case 'commit': this.commit(); return 'Confirmación terminada (COMMIT). Los cambios ya son definitivos.';
      case 'rollback': {
        if (!n.to) { const k = this.undo.length; this.rollback(); return k ? 'Rollback terminado. Se han deshecho los cambios sin confirmar.' : 'Rollback terminado. No había cambios sin confirmar.'; }
        const i = this.savepoints.findLastIndex((x) => x.name === n.to); if (i < 0) throw err('ORA-01086', [n.to], n.p); this.undoTo(this.savepoints[i].n); this.savepoints.length = i + 1; return `Rollback hasta ${n.to} terminado.`;
      }
      case 'savepoint': this.savepoints = this.savepoints.filter((x) => x.name !== n.name); this.savepoints.push({ name: n.name, n: this.undo.length }); return `Punto de grabación ${n.name} creado.`;
      case 'setcons': {
        const all = [...this.st.tables.values()].flatMap((t) => t.cons.map((c) => ({ t, c }))); let L;
        if (n.names) L = n.names.map((x) => { const f = all.find((y) => y.c.name === x); if (!f) throw err('ORA-02443', [], n.p, `No existe ninguna restricción ${x}.`); if (!f.c.deferrable) throw err('ORA-02447', [], n.p, `${x} no se creó como DEFERRABLE.`); return f; }); else { L = all.filter((x) => x.c.deferrable); if (!L.length) this.warn?.('En esta base de datos no hay ninguna restricción DEFERRABLE, así que esto no tiene efecto.'); }
        if (!n.deferred) for (const { t, c } of L) if (this.pending.has(`${t.name}.${c.name}`)) { const e = this.validate(t.name, c); if (e) throw e; this.pending.delete(`${t.name}.${c.name}`); }
        if (n.names) for (const x of n.names) this.consMode.set(x, n.deferred); else { this.consMode.clear(); this.consMode.set('*', n.deferred); } return `Restricciones en modo ${n.deferred ? 'diferido: se comprobarán en el COMMIT' : 'inmediato'}.`;
      }
      case 'noop': return n.msg;
    }
  }

  // ───── secuencias ─────
  nextval(n) { const s = this.st.seqs.get(n); s.last = s.last === null ? s.start : s.last + s.inc; this.seqCur.set(n, s.last); return s.last; }
  identity(tn, j) { const c = this.st.tables.get(tn).cols[j]; c.ident = (c.ident ?? 0) + 1; return c.ident; }

  // ───── DDL ─────
  exists(name) { const s = this.st; return s.tables.has(name) || s.views.has(name) || s.procs.has(name) || s.seqs.has(name); }
  free(name, p) { if (this.exists(name)) throw err('ORA-00955', [], p, `Ya existe ${this.st.tables.has(name) ? 'una tabla' : this.st.views.has(name) ? 'una vista' : 'un objeto'} con el nombre ${name}. Bórrala antes con DROP, o usa otro nombre.`); }
  tab(name, p) { const t = this.st.tables.get(name); if (!t) throw this.st.views.has(name) ? err('ORA-00942', [`"${name}"`], p, `${name} es una vista, no una tabla.`) : this.noTable(name, p); return t; }
  sysName() { return `SYS_C00${++this.st.sys}`; }
  consName(c) { if (c.name) { for (const t of this.st.tables.values()) for (const x of t.cons) if (x.name === c.name) throw err('ORA-02264', [], c.p, `La restricción ${c.name} ya existe en la tabla ${t.name}. Los nombres de restricción no se pueden repetir en todo el esquema.`); } else { c.name = this.sysName(); c.gen = true; } }
  addCons(t, c0, check) {
    const c = { ...c0, enabled: c0.enabled !== false }; const pos = c.p;
    for (const x of c.cols ?? []) if (!t.cols.some((y) => y.name === x)) { const k = closest(x, t.cols.map((y) => y.name)); throw err('ORA-00904', [`"${x}"`], pos, k ? `¿Querías decir ${k}?` : `${t.name} no tiene la columna ${x}.`); }
    if (c.type === 'P' && t.cons.some((x) => x.type === 'P')) throw err('ORA-02260', [], pos, 'Si la clave primaria tiene varias columnas, defínela una sola vez al final: PRIMARY KEY (a, b).');
    if ((c.type === 'P' || c.type === 'U') && t.cons.some((x) => (x.type === 'P' || x.type === 'U') && x.cols.join() === c.cols.join())) throw err('ORA-02261', [], pos);
    if (c.type === 'C' && c.cond) { const s = new Scope(null, null); s.src.push({ alias: t.name, cols: t.cols }); if (/\(\s*select\b/i.test(c.text)) throw err('ORA-02251', [], pos, 'Un CHECK solo puede mirar la propia fila. Si necesitas consultar otras filas o tablas, hace falta un disparador.'); const used = new Set(); s.track = used; s.noAgg = true; this.cond(c.cond, s, { sql: true, check: true }); if (c.inline && [...this.condCols(c.cond)].some((x) => x !== c.cols[0] && t.cols.some((y) => y.name === x))) throw err('ORA-02438', [], pos, 'Si el CHECK compara varias columnas, ponlo separado por una coma, como restricción de tabla.'); c.cols = t.cols.filter((x) => this.condCols(c.cond).has(x.name)).map((x) => x.name); }
    if (c.type === 'R') {
      const p = c.ref === t.name ? t : this.st.tables.get(c.ref); if (!p) { const e = this.noTable(c.ref, pos); e.hint = `La tabla ${c.ref} todavía no existe. Crea antes la tabla a la que apunta la clave ajena. ${e.hint}`; throw e; } const pk = p.cons.find((x) => x.type === 'P');
      if (!c.refCols) { if (!pk) throw err('ORA-02268', ['la tabla referenciada no tiene ninguna clave primaria'], pos); c.refCols = pk.cols; } for (const x of c.refCols) if (!p.cols.some((y) => y.name === x)) throw err('ORA-00904', [`"${x}"`], pos, `${c.ref} no tiene la columna ${x}.`);
      if (c.refCols.length !== c.cols.length) throw err('ORA-02256', ['el número de columnas de referencia debe coincidir con las columnas referenciadas'], pos); if (!p.cons.some((x) => (x.type === 'P' || x.type === 'U') && x.cols.length === c.refCols.length && [...x.cols].sort().join() === [...c.refCols].sort().join())) throw err('ORA-02270', [], pos, `${c.ref}(${c.refCols.join(', ')}) no es clave primaria ni UNIQUE.${pk ? ` La clave primaria de ${c.ref} es (${pk.cols.join(', ')}).` : ''}`);
      c.cols.forEach((x, i) => { const col = t.cols.find((y) => y.name === x), r = p.cols.find((y) => y.name === c.refCols[i]); if (!col.type) col.type = r.type; else if (fam(col.type) !== fam(r.type) || (fam(r.type) === 'CHAR' && col.type.t !== r.type.t)) throw err('ORA-02267', [], pos, `${x} es ${typeText(col.type)} y ${c.ref}.${c.refCols[i]} es ${typeText(r.type)}. Tienen que ser del mismo tipo.`); });
    }
    this.consName(c); t.cons.push(c); if (c.type === 'P') for (const x of c.cols) { const k = t.cols.find((y) => y.name === x); if (!k.notNull) { k.notNull = true; k.pkNN = true; } } if (c.nn) t.cols.find((y) => y.name === c.cols[0]).notNull = true;
    if (check && c.enabled && !c.novalidate) { const e = this.validate(t.name, c); if (e) { t.cons.pop(); if (c.nn) t.cols.find((y) => y.name === c.cols[0]).notNull = false; const code = { C: 'ORA-02293', R: 'ORA-02298', P: 'ORA-02437', U: 'ORA-02299' }[c.type]; throw c.nn ? e : err(code, [`${this.user}.${c.name}`], pos, `Los datos que ya hay en ${t.name} no cumplen la restricción. ${e.hint}`); } if (c.type === 'P') { const nn = this.validate(t.name, { ...c, nn: true }); if (nn) { t.cons.pop(); throw nn; } } }
    return c;
  }
  condCols(n, s = new Set()) { if (n && typeof n === 'object') { if (n.k === 'col') s.add(n.path.at(-1)); else for (const k in n) if (typeof n[k] === 'object') this.condCols(n[k], s); } return s; }
  d_createTable(n) {
    this.free(n.name, n.np); const t = { name: n.name, cols: [], cons: [], rows: new Map(), seq: ++this.st.seq };
    if (n.q) { const q = this.compileQuery(n.q, null, { sql: true, tables: new Set() }); q.cols.forEach((c, i) => { if (c.anon && !n.qcols) throw err('ORA-00998', [], n.p); const nm = n.qcols?.[i] ?? c.name; if (t.cols.some((x) => x.name === nm)) throw err('ORA-00957', [], n.p); t.cols.push({ name: nm, type: c.type.t === 'VARCHAR2' && !c.type.n ? T(4000) : c.type.t === 'CHAR' && !c.type.n ? T(100) : c.type }); }); for (const r of q.run({ x: { cache: new Map() } })) t.rows.set(++this.st.rowSeq, r.out); this.st.tables.set(t.name, t); return `Tabla ${n.name} creada con ${t.rows.size} fila(s).`; }
    for (const c of n.cols) { if (t.cols.some((x) => x.name === c.name)) throw err('ORA-00957', [], c.p, `La columna ${c.name} aparece dos veces.`); if (!c.type && !n.cons.some((x) => x.type === 'R' && x.cols.includes(c.name))) throw err('ORA-02263', [], c.p); if (c.def) { const d = this.expr(c.def, null, { sql: true }); if (d.konst && d.t.t !== 'NULL') try { coerce(d.f({}), c.type, c.name); } catch { throw err('ORA-02262', ['se produjo un error al evaluar el valor por defecto de la columna'], c.p, `El DEFAULT de ${c.name} no vale para ${typeText(c.type)}.`); } } t.cols.push({ name: c.name, type: c.type, def: c.def, defText: c.defText, identity: c.identity, notNull: !!c.identity }); }
    for (const c of [...n.cons.filter((x) => x.type !== 'R'), ...n.cons.filter((x) => x.type === 'R')]) this.addCons(t, c); this.st.tables.set(t.name, t); return `Tabla ${n.name} creada.`;
  }
  refsTo(name) { const l = []; for (const t of this.st.tables.values()) for (const c of t.cons) if (c.type === 'R' && c.ref === name && t.name !== name) l.push({ t, c }); return l; }
  d_drop(n) {
    const s = this.st, map = { TABLE: s.tables, VIEW: s.views, TRIGGER: s.triggers, PROCEDURE: s.procs, FUNCTION: s.procs, SEQUENCE: s.seqs, INDEX: s.indexes }[n.what], o = map.get(n.name), es = { TABLE: 'Tabla', VIEW: 'Vista', TRIGGER: 'Disparador', PROCEDURE: 'Procedimiento', FUNCTION: 'Función', SEQUENCE: 'Secuencia', INDEX: 'Índice' }[n.what], fin = 'ón ó'.includes(es.slice(-1)) || /a$|ón$/.test(es) ? 'borrada' : 'borrado';
    if (!o || (o.kind && o.kind !== n.what)) { if (n.ie) return `${n.name} no existe, no se hace nada.`; throw n.what === 'TABLE' || n.what === 'VIEW' ? this.noTable(n.name, n.np) : n.what === 'TRIGGER' ? err('ORA-04080', [n.name], n.np) : n.what === 'SEQUENCE' ? err('ORA-02289', [], n.np) : n.what === 'INDEX' ? err('ORA-01418', [], n.np) : err('ORA-04043', [n.name], n.np); }
    if (n.what === 'TABLE') { const r = this.refsTo(n.name); if (r.length && !n.cascade) throw err('ORA-02449', [], n.np, `Apuntan a ${n.name}: ${r.map((x) => `${x.t.name} (${x.c.name})`).join(', ')}. Usa DROP TABLE ${n.name} CASCADE CONSTRAINTS o borra antes esas tablas.`); for (const { t, c } of r) t.cons = t.cons.filter((x) => x !== c); for (const [k, t] of s.triggers) if (t.table === n.name) s.triggers.delete(k); for (const [k, i] of s.indexes) if (i.table === n.name) s.indexes.delete(k); }
    if (n.what === 'VIEW') for (const [k, t] of s.triggers) if (t.table === n.name) s.triggers.delete(k); map.delete(n.name); return `${es} ${n.name} ${fin}.`;
  }
  findCons(t, r) { const c = r.pk ? t.cons.find((x) => x.type === 'P') : r.uk ? t.cons.find((x) => x.type === 'U' && x.cols.join() === r.uk.join()) : t.cons.find((x) => x.name === r.name); if (!c) throw err('ORA-02443', [], r.p, `Restricciones de ${t.name}: ${t.cons.map((x) => x.name).join(', ') || 'ninguna'}.`); return c; }
  dropCons(t, c, cascade, p) { if (c.type === 'P' || c.type === 'U') { const deps = []; for (const x of this.st.tables.values()) for (const k of x.cons) if (k.type === 'R' && k.ref === t.name && k.refCols.join() === c.cols.join()) deps.push([x, k]); if (deps.length && !cascade) throw err('ORA-02273', [], p, `La usan: ${deps.map(([x, k]) => `${x.name}.${k.name}`).join(', ')}. Añade CASCADE para borrar también esas claves ajenas.`); for (const [x, k] of deps) x.cons = x.cons.filter((y) => y !== k); } t.cons = t.cons.filter((x) => x !== c); if (c.nn || c.type === 'P') for (const x of c.cols) { const k = t.cols.find((y) => y.name === x); k.notNull = t.cons.some((y) => (y.nn || y.type === 'P') && y.cols.includes(x)); } }
  d_alterTable(n) {
    const t = this.tab(n.name, n.np), sn = this.snapshot(), many = t.rows.size > 0;
    try {
      for (const a of n.acts) switch (a.a) {
        case 'addCol': {
          const c = a.col; if (t.cols.some((x) => x.name === c.name)) throw err('ORA-01430', [], c.p); if (!c.type) throw err('ORA-02263', [], c.p); const nn = a.cons.some((x) => x.nn || x.type === 'P'); if (nn && many && !c.def) throw err('ORA-01758', [], c.p, `${t.name} ya tiene filas y quedarían con ${c.name} a NULL. Añade un DEFAULT, o crea la columna sin NOT NULL, rellénala y luego haz MODIFY.`);
          t.cols.push({ name: c.name, type: c.type, def: c.def, defText: c.defText }); const d = c.def && this.expr(c.def, null, { sql: true }); for (const [id, v] of t.rows) t.rows.set(id, [...v, d ? coerce(d.f({}), c.type, c.name) : null]); this.version++; for (const x of a.cons) this.addCons(t, x, true); break;
        }
        case 'modCol': {
          const c = a.col, j = t.cols.findIndex((x) => x.name === c.name); if (j < 0) throw err('ORA-00904', [`"${c.name}"`], c.p); const o = t.cols[j];
          if (c.type) { const vals = [...t.rows.values()].map((v) => v[j]).filter((x) => x !== null); if (vals.length && fam(c.type) !== fam(o.type)) throw err('ORA-01439', [], c.p); if (vals.length && c.type.t === 'NUMBER' && c.type.p !== undefined && (o.type.p === undefined || c.type.p < o.type.p || (c.type.s ?? 0) < (o.type.s ?? 0))) throw err('ORA-01440', [], c.p); if (fam(c.type) === 'CHAR' && vals.some((x) => (c.type.t === 'CHAR' ? x.trimEnd() : x).length > c.type.n)) throw err('ORA-01441', [], c.p); o.type = c.type; if (c.type.t === 'CHAR') for (const [id, v] of t.rows) if (v[j] !== null) { const w = v.slice(); w[j] = v[j].trimEnd().padEnd(c.type.n); t.rows.set(id, w); } }
          if (c.def) { o.def = c.def; o.defText = c.defText; } this.version++;
          if (c.nullable) { const k = t.cons.find((x) => x.nn && x.cols[0] === c.name); if (!o.notNull) throw err('ORA-01451', [], c.p); if (k) this.dropCons(t, k); } for (const x of a.cons) { if (x.nn && o.notNull) throw err('ORA-01442', [], c.p); this.addCons(t, x, true); } break;
        }
        case 'dropCol': for (const nm of a.names) {
          const j = t.cols.findIndex((x) => x.name === nm); if (j < 0) throw err('ORA-00904', [`"${nm}"`], n.p); if (t.cols.length === 1) throw err('ORA-12983', ['no se pueden borrar todas las columnas de una tabla'], n.p); const deps = [...this.st.tables.values()].flatMap((x) => x.cons.filter((k) => k.type === 'R' && k.ref === t.name && k.refCols.includes(nm)).map((k) => [x, k]));
          if (deps.length && !a.cascade) throw err('ORA-12992', ['no se puede borrar una columna de clave principal'], n.p, 'Otra tabla apunta a ella. Añade CASCADE CONSTRAINTS.'); if (!a.cascade && t.cons.some((k) => k.cols.length > 1 && k.cols.includes(nm))) throw err('ORA-12991', ['se hace referencia a la columna en una restricción de varias columnas'], n.p, 'Añade CASCADE CONSTRAINTS.');
          for (const [x, k] of deps) x.cons = x.cons.filter((y) => y !== k); t.cons = t.cons.filter((k) => !k.cols.includes(nm)); t.cols.splice(j, 1); for (const [id, v] of t.rows) t.rows.set(id, v.filter((_, i) => i !== j)); for (const x of t.cols) x.notNull = !!x.identity || t.cons.some((y) => (y.nn || y.type === 'P') && y.cols.includes(x.name)); this.version++;
        } break;
        case 'addCons': this.addCons(t, a.c, true); break;
        case 'dropCons': this.dropCons(t, this.findCons(t, a), a.cascade, a.p); break;
        case 'setCons': { const c = this.findCons(t, a); if (!a.en && c.type !== 'R' && c.type !== 'C') { const deps = [...this.st.tables.values()].flatMap((x) => x.cons.filter((k) => k.type === 'R' && k.ref === t.name && k.enabled && k.refCols.join() === c.cols.join())); if (deps.length && !a.cascade) throw err('ORA-02297', [`${this.user}.${c.name}`], a.p); for (const k of deps) k.enabled = false; } if (a.en && !a.nov) { const e = this.validate(t.name, c); if (e) throw err({ C: 'ORA-02293', R: 'ORA-02298', P: 'ORA-02437', U: 'ORA-02299' }[c.type], [`${this.user}.${c.name}`], a.p, `Hay datos que no la cumplen. ${e.hint}`); } c.enabled = a.en; if (c.nn) t.cols.find((x) => x.name === c.cols[0]).notNull = a.en; break; }
        case 'modCons': { const c = this.findCons(t, { name: a.name, p: n.p }); if (a.st.enabled !== undefined) c.enabled = a.st.enabled; if (a.st.deferred !== undefined) { if (!c.deferrable) throw err('ORA-02447', [], n.p); c.deferred = a.st.deferred; } break; }
        case 'allTrg': for (const x of this.st.triggers.values()) if (x.table === t.name) x.enabled = a.en; break;
        case 'renCol': { const c = t.cols.find((x) => x.name === a.from); if (!c) throw err('ORA-00904', [`"${a.from}"`], n.p); if (t.cols.some((x) => x.name === a.to)) throw err('ORA-00957', [], n.p); c.name = a.to; const r = (l) => l.map((x) => (x === a.from ? a.to : x)), ra = (x) => { if (Array.isArray(x)) return x.map(ra); if (!x || typeof x !== 'object') return x; if (x.k === 'col' && x.path.at(-1) === a.from) return { ...x, path: [...x.path.slice(0, -1), a.to] }; return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ra(v)])); }; for (const k of t.cons) { k.cols = r(k.cols); if (k.cond) { k.cond = ra(k.cond); k.text = k.text.replace(new RegExp(a.from, 'gi'), a.to.toLowerCase()); } } for (const x of this.st.tables.values()) for (const k of x.cons) if (k.type === 'R' && k.ref === t.name) k.refCols = r(k.refCols); break; }
        case 'renCons': this.findCons(t, { name: a.from, p: n.p }).name = a.to; break;
        case 'rename': this.free(a.to, n.p); this.st.tables.delete(t.name); for (const x of this.st.tables.values()) for (const k of x.cons) if (k.ref === t.name) k.ref = a.to; for (const k of t.cons) if (k.ref === t.name) k.ref = a.to; for (const x of this.st.triggers.values()) if (x.table === t.name) x.table = a.to; t.name = a.to; this.st.tables.set(a.to, t); break;
      }
    } catch (e) { this.restore({ ...sn }); throw e; }
    return `Tabla ${n.name} modificada.`;
  }
  d_truncate(n) { const t = this.tab(n.name, n.np), r = this.refsTo(n.name).filter((x) => x.c.enabled); if (r.length) throw err('ORA-02266', [], n.np, `Apuntan a ella: ${r.map((x) => x.t.name).join(', ')}. Usa DELETE.`); t.rows = new Map(); return `Tabla ${n.name} truncada (vaciada). TRUNCATE no se puede deshacer con ROLLBACK.`; }
  d_createView(n) {
    if (!(n.rep && this.st.views.has(n.name))) this.free(n.name, n.np); const v = { name: n.name, q: n.q, cols: n.cols, text: n.text, readOnly: n.readOnly, check: n.check, seq: ++this.st.seq }; const old = this.st.views.get(n.name);
    if (!n.force) { const c = this.compileQuery(n.q, null, { sql: true, tables: new Set() }); if (n.cols && n.cols.length !== c.cols.length) throw err('ORA-01730', ['número de nombres de columna especificado no válido'], n.np); const seen = new Set(); c.cols.forEach((x, i) => { const k = n.cols?.[i] ?? x.name; if (x.anon && !n.cols) throw err('ORA-00998', [], n.p, `La expresión ${x.label} necesita un alias dentro de la vista.`); if (seen.has(k)) throw err('ORA-00957', [], n.p, `La columna ${k} sale dos veces. Ponle un alias a una de ellas.`); seen.add(k); }); }
    this.st.views.set(n.name, v); return `Vista ${n.name} ${old ? 'reemplazada' : 'creada'}.`;
  }
  d_createSeq(n) { this.free(n.name, n.np); this.st.seqs.set(n.name, { name: n.name, start: n.start ?? 1, inc: n.inc, last: null }); return `Secuencia ${n.name} creada.`; }
  d_createIndex(n) { if (this.st.indexes.has(n.name)) throw err('ORA-00955', [], n.np); const t = this.tab(n.table, n.tp), s = new Scope(null, null); s.src.push({ alias: t.name, cols: t.cols }); n.cols.forEach((e) => this.expr(e, s, { sql: true })); const cols = n.cols.map((e) => (e.k === 'col' ? e.path.at(-1) : e)); if (t.cons.some((c) => (c.type === 'P' || c.type === 'U') && c.cols.join() === cols.join())) throw err('ORA-01408', [], n.p, 'La clave primaria y las UNIQUE ya crean su propio índice.'); if (n.uniq && cols.every((c) => typeof c === 'string')) { const e = this.validate(t.name, { type: 'U', cols, name: n.name }); if (e) throw err('ORA-01452', ['no se puede ejecutar CREATE UNIQUE INDEX; se han encontrado claves duplicadas'], n.p); } this.st.indexes.set(n.name, { name: n.name, table: n.table, uniq: n.uniq, cols }); return `Índice ${n.name} creado.`; }
  d_alterUnit(n) {
    if (n.what === 'TRIGGER') { const t = this.st.triggers.get(n.name); if (!t) throw err('ORA-04080', [n.name], n.np); if (n.act === 'RENAME') { this.st.triggers.delete(n.name); this.st.triggers.set(n.to, { ...t, name: n.to }); } else if (n.act !== 'COMPILE') { t.enabled = n.act === 'ENABLE'; return `Disparador ${n.name} ${t.enabled ? 'activado' : 'desactivado'}.`; } else { this.version++; const e = this.compileTrigger(t).errors; return `Disparador ${n.name} recompilado${e.length ? ' con errores' : ''}.`; } return `Disparador ${n.name} modificado.`; }
    const u = (n.what === 'VIEW' ? this.st.views : this.st.procs).get(n.name); if (!u) throw err('ORA-04043', [n.name], n.np); return `${n.name} recompilado.`;
  }
  createUnit(a, src, res) {
    if (a.k === 'createTrigger') {
      const old = this.st.triggers.get(a.name); if (old && !a.rep) throw err('ORA-04081', [a.name], a.np, 'Usa CREATE OR REPLACE TRIGGER para sustituirlo.'); const isT = this.st.tables.has(a.table), isV = this.st.views.has(a.table); if (!isT && !isV) throw this.noTable(a.table, a.tp);
      if (isT && a.timing === 'INSTEAD OF') throw err('ORA-25002', [], a.np); if (isV && a.timing !== 'INSTEAD OF' && a.timing !== 'COMPOUND') throw err('ORA-25001', [], a.np); if (old && old.table !== a.table) throw err('ORA-04095', [`el disparador '${a.name}' ya existe en otra tabla, no se puede reemplazar`], a.np);
      const cols = this.relCols(a.table); for (const e of a.events) e.cols?.forEach((c, i) => { if (!cols.some((x) => x.name === c)) { const k = closest(c, cols.map((x) => x.name)); throw err('ORA-00904', [`"${c}"`], e.colp[i], k ? `¿Querías decir ${k}?` : `${a.table} no tiene la columna ${c}.`); } });
      const tr = { name: a.name, table: a.table, ast: a, src, enabled: a.enabled, seq: ++this.st.seq }; this.version++; const c = this.compileTrigger(tr); if (c.fatal) throw c.fatal; this.st.triggers.set(a.name, tr); res.errors = c.errors; res.msg = `Disparador ${a.name} ${c.errors.length ? 'creado, pero CON ERRORES de compilación' : 'compilado correctamente'}.`; return;
    }
    const old = this.st.procs.get(a.name), w = a.kind === 'FUNCTION' ? 'Función' : 'Procedimiento'; if (old && !a.rep) throw err('ORA-00955', [], a.np, 'Usa CREATE OR REPLACE.'); if (!old || old.kind !== a.kind) { if (old) throw err('ORA-00955', [], a.np); this.free(a.name, a.np); }
    const u = { name: a.name, kind: a.kind, ast: a, src, seq: ++this.st.seq }; this.st.procs.set(a.name, u); this.version++; const c = this.compileProc(u); res.errors = c.errors; res.msg = `${w} ${a.name} ${c.errors.length ? 'cread' + (w === 'Función' ? 'a' : 'o') + ', pero CON ERRORES de compilación' : `compilad${w === 'Función' ? 'a' : 'o'} correctamente`}.`;
  }

  // ───── diccionario ─────
  unitErrors() { const l = []; for (const t of this.st.triggers.values()) for (const e of this.compileTrigger(t).errors) l.push({ name: t.name, type: 'TRIGGER', e, src: t.src }); for (const u of this.st.procs.values()) for (const e of this.compileProc(u).errors) l.push({ name: u.name, type: u.kind, e, src: u.src }); return l; }
  dict(name) {
    const s = this.st, n = name.replace(/^(ALL|DBA)_/, 'USER_'), own = !name.startsWith('USER_'), d = (cols, rows) => ({ cols: (own && n !== 'DUAL' ? [['OWNER', T(30)], ...cols] : cols).map(([a, t]) => ({ name: a, type: t })), rows: own && n !== 'DUAL' ? () => rows().map((r) => [this.user, ...r]) : rows }); const V = T(128);
    const st = (e) => (e.length ? 'INVALID' : 'VALID');
    switch (n) {
      case 'DUAL': return d([['DUMMY', T(1)]], () => [['X']]);
      case 'TAB': case 'CAT': return { cols: [{ name: 'TNAME', type: V }, { name: 'TABTYPE', type: V }], rows: () => [...[...s.tables.keys()].map((x) => [x, 'TABLE']), ...[...s.views.keys()].map((x) => [x, 'VIEW'])] };
      case 'USER_TABLES': return d([['TABLE_NAME', V], ['TABLESPACE_NAME', V], ['STATUS', V], ['NUM_ROWS', N]], () => [...s.tables.values()].map((t) => [t.name, 'USERS', 'VALID', t.rows.size]));
      case 'USER_VIEWS': return d([['VIEW_NAME', V], ['TEXT', T(4000)]], () => [...s.views.values()].map((v) => [v.name, v.text]));
      case 'USER_TAB_COLUMNS': return d([['TABLE_NAME', V], ['COLUMN_NAME', V], ['DATA_TYPE', V], ['DATA_LENGTH', N], ['DATA_PRECISION', N], ['DATA_SCALE', N], ['NULLABLE', T(1)], ['COLUMN_ID', N], ['DATA_DEFAULT', V]], () => [...s.tables.keys(), ...s.views.keys()].flatMap((t) => (this.relCols(t) ?? []).map((c, i) => [t, c.name, c.type.t, c.type.n ?? (c.type.t === 'DATE' ? 7 : 22), c.type.p ?? null, c.type.s ?? null, c.notNull ? 'N' : 'Y', i + 1, c.defText ?? null])));
      case 'USER_CONSTRAINTS': return d([['CONSTRAINT_NAME', V], ['CONSTRAINT_TYPE', T(1)], ['TABLE_NAME', V], ['SEARCH_CONDITION', T(4000)], ['R_CONSTRAINT_NAME', V], ['DELETE_RULE', V], ['STATUS', V], ['DEFERRABLE', V], ['DEFERRED', V], ['GENERATED', V]], () => [...s.tables.values()].flatMap((t) => t.cons.map((c) => [c.name, c.type, t.name, c.nn ? `"${c.cols[0]}" IS NOT NULL` : c.text ?? null, c.type === 'R' ? s.tables.get(c.ref)?.cons.find((x) => x.type !== 'R' && x.type !== 'C' && x.cols.join() === c.refCols.join())?.name ?? null : null, c.type === 'R' ? c.onDelete ?? 'NO ACTION' : null, c.enabled ? 'ENABLED' : 'DISABLED', c.deferrable ? 'DEFERRABLE' : 'NOT DEFERRABLE', c.deferred ? 'DEFERRED' : 'IMMEDIATE', c.gen ? 'GENERATED NAME' : 'USER NAME'])));
      case 'USER_CONS_COLUMNS': return d([['CONSTRAINT_NAME', V], ['TABLE_NAME', V], ['COLUMN_NAME', V], ['POSITION', N]], () => [...s.tables.values()].flatMap((t) => t.cons.flatMap((c) => c.cols.map((x, i) => [c.name, t.name, x, c.type === 'C' ? null : i + 1]))));
      case 'USER_TRIGGERS': return d([['TRIGGER_NAME', V], ['TRIGGER_TYPE', V], ['TRIGGERING_EVENT', V], ['TABLE_NAME', V], ['WHEN_CLAUSE', V], ['STATUS', V], ['TRIGGER_BODY', T(4000)]], () => [...s.triggers.values()].map((t) => [t.name, t.ast.timing === 'COMPOUND' ? 'COMPOUND' : t.ast.timing === 'INSTEAD OF' ? 'INSTEAD OF' : `${t.ast.timing} ${t.ast.row ? 'EACH ROW' : 'STATEMENT'}`, t.ast.events.map((e) => e.ev).join(' OR '), t.table, t.ast.whenText ?? null, t.enabled ? 'ENABLED' : 'DISABLED', t.src.slice(t.ast.bodyP)]));
      case 'USER_OBJECTS': return d([['OBJECT_NAME', V], ['OBJECT_TYPE', V], ['STATUS', V]], () => [...[...s.tables.keys()].map((x) => [x, 'TABLE', 'VALID']), ...[...s.views.values()].map((v) => { let ok = 'VALID'; try { this.viewQuery(v, {}); } catch { ok = 'INVALID'; } return [v.name, 'VIEW', ok]; }), ...[...s.triggers.values()].map((t) => [t.name, 'TRIGGER', st(this.compileTrigger(t).errors)]), ...[...s.procs.values()].map((u) => [u.name, u.kind, st(this.compileProc(u).errors)]), ...[...s.seqs.keys()].map((x) => [x, 'SEQUENCE', 'VALID']), ...[...s.indexes.keys()].map((x) => [x, 'INDEX', 'VALID'])]);
      case 'USER_SEQUENCES': return d([['SEQUENCE_NAME', V], ['INCREMENT_BY', N], ['LAST_NUMBER', N]], () => [...s.seqs.values()].map((q) => [q.name, q.inc, q.last === null ? q.start : q.last + q.inc]));
      case 'USER_INDEXES': return d([['INDEX_NAME', V], ['TABLE_NAME', V], ['UNIQUENESS', V]], () => [...s.indexes.values()].map((x) => [x.name, x.table, x.uniq ? 'UNIQUE' : 'NONUNIQUE']));
      case 'USER_SOURCE': return d([['NAME', V], ['TYPE', V], ['LINE', N], ['TEXT', T(4000)]], () => [...[...s.triggers.values()].map((t) => [t, 'TRIGGER']), ...[...s.procs.values()].map((u) => [u, u.kind])].flatMap(([u, k]) => u.src.split('\n').map((l, i) => [u.name, k, i + 1, l])));
      case 'USER_ERRORS': return d([['NAME', V], ['TYPE', V], ['LINE', N], ['POSITION', N], ['TEXT', T(4000)]], () => this.unitErrors().map(({ name: a, type, e, src }) => { const b = src.slice(0, e.p ?? 0).split('\n'); return [a, type, b.length, b.at(-1).length + 1, e.line]; }));
    }
    return null;
  }

  // ───── ejecución ─────
  parse(text) { const p = new Parser(text); return p.sqlStatement(); }
  runSql(a, res) {
    if (a.k === 'query') {
      if (a.body.into) throw err('ORA-01744', ['INTO inadecuado'], a.body.intoP, 'SELECT … INTO solo se puede usar dentro de un bloque PL/SQL (BEGIN … END).'); const cc = { sql: true, tables: new Set() }, q = this.compileQuery(a, null, cc); this.checkMut(cc.tables); const rows = q.run({ up: null, pl: null, x: { cache: new Map() } });
      res.kind = 'rows'; res.cols = q.cols.map((c) => ({ name: c.label && c.anon ? c.label : c.name, type: c.type })); res.rows = rows.map((r) => r.out); return;
    }
    if (a.k === 'insert' || a.k === 'update' || a.k === 'delete') { const n = this.compileDml(a, {}).run(null); res.kind = 'dml'; res.count = n; const w = { insert: 'insertada', update: 'actualizada', delete: 'eliminada' }[a.k]; res.msg = n === 1 ? `1 fila ${w}.` : `${n} filas ${w}s.`; return; }
    if (['commit', 'rollback', 'savepoint', 'setcons', 'noop'].includes(a.k)) { res.kind = 'txn'; res.msg = this.txn(a); return; }
    if (a.k === 'alterSession') { if (a.n === 'NLS_DATE_FORMAT') cfg.dateFmt = a.v; res.kind = 'txn'; res.msg = 'Sesión modificada.'; return; }
    if (this.dmlDepth > 0 || this.inSql) throw err(this.inSql ? 'ORA-14552' : 'ORA-04092', ['una operación DDL']); this.commit(); this.version++; res.kind = 'ddl'; res.msg = this[`d_${a.k}`](a); this.version++; this.txNo++;
  }
  dynamic(text, vals) {
    const res = {}; if (/^\s*(begin|declare)\b/i.test(text)) { const p = new Parser(text); const a = p.plUnit(); this.runAnon(a); return res; } if (/^\s*create\s+(or\s+replace\s+)?(trigger|procedure|function)/i.test(text)) { this.commit(); this.createUnit(new Parser(text).plUnit(), text, res); return res; }
    if (/;\s*$/.test(text)) throw err('ORA-00911', [';'], undefined, 'Dentro de EXECUTE IMMEDIATE la sentencia va SIN punto y coma final.'); const a = this.parse(text), binds = { names: [], vals }; if (a.k === 'query') { const q = this.compileQuery(a, null, { sql: true, tables: new Set(), binds }); return { cols: q.cols, rows: q.run({ x: { cache: new Map() } }).map((r) => r.out) }; }
    if (['insert', 'update', 'delete'].includes(a.k)) { this.compileDml(a, { binds }).run(null); return res; } this.runSql(a, res); return res;
  }
  plus(text, res) {
    const w = text.trim().replace(/;$/, '').split(/\s+/), c = w[0].toUpperCase(); res.kind = 'txn';
    if (/^DESC/.test(c)) { const nm = (w[1] ?? '').split('.').pop().toUpperCase(), cols = this.relCols(nm); if (!cols) { const u = this.st.procs.get(nm); if (u) { res.msg = u.src.split('\n')[0]; return; } const e = err('ORA-04043', [w[1] ?? ''], text.indexOf(w[1] ?? ''), this.noTable(nm).hint); throw e; } res.kind = 'rows'; res.cols = [{ name: 'Nombre', type: T() }, { name: '¿Nulo?', type: T() }, { name: 'Tipo', type: T() }]; res.rows = cols.map((x) => [x.name, x.notNull ? 'NOT NULL' : null, typeText(x.type)]); return; }
    if (/^EXEC/.test(c)) { const body = text.trim().replace(/^\S+\s+/, '').replace(/;\s*$/, ''), off = text.indexOf(body), p = new Parser(`BEGIN ${body}; END;`); try { this.runAnon(p.plUnit()); } catch (e) { if (e.p !== undefined) e.p += off - 6; throw e; } res.kind = 'plsql'; res.msg = 'Procedimiento PL/SQL terminado correctamente.'; return; }
    if (c === 'SHOW' && /^ERR/i.test(w[1] ?? '')) { const nm = w[3]?.toUpperCase(), l = this.unitErrors().filter((x) => (nm ? x.name === nm : x.name === this.lastUnit)); if (!l.length) { res.msg = 'No hay errores.'; return; } res.kind = 'rows'; res.cols = ['Unidad', 'Línea/Col', 'Error'].map((x) => ({ name: x, type: T() })); res.rows = l.map(({ name, e, src }) => { const b = src.slice(0, e.p ?? 0).split('\n'); return [name, `${b.length}/${b.at(-1).length + 1}`, e.line]; }); return; }
    if (c === 'PROMPT') { res.msg = text.trim().slice(7); return; } if (/^REM/.test(c)) { res.msg = ''; res.quiet = true; return; }
    if (c === 'SET' && /^serveroutput/i.test(w[1] ?? '')) { res.msg = 'SERVEROUTPUT: aquí los mensajes de DBMS_OUTPUT se ven siempre.'; return; } res.msg = `${c}: comando de SQL*Plus sin efecto aquí.`; res.quiet = true;
  }
  /** Ejecuta un trozo de split(). Nunca lanza: devuelve {kind,msg,rows,error,…} */
  exec(piece) {
    const res = { piece, warnings: [], kind: 'txn' }, seen = new Set(); this.out = []; this.openLine = false; this.trace = []; this.steps = 0; this.t0 = Date.now(); this.mut = []; this.viewStack = []; this.dmlDepth = this.depth = this.inSql = this.callDepth = 0; this.curExc = null; this.warn = (m) => { if (!seen.has(m)) { seen.add(m); res.warnings.push(m); } }; const t0 = performance.now(), wasDirty = this.dirty;
    try {
      if (piece.kind === 'plus') this.plus(piece.text, res);
      else if (piece.kind === 'plsql') {
        const p = new Parser(piece.text); const a = p.plUnit(); if (a.k === 'anon') { if (p.t.t !== 'eof') p.fail(''); this.runAnon(a); res.kind = 'plsql'; res.msg = 'Procedimiento PL/SQL terminado correctamente.'; }
        else { if (!a.err && a.sub !== null && p.t.t !== 'eof') p.fail(''); this.commit(); this.lastUnit = a.name; res.kind = 'ddl'; this.createUnit(a, piece.text, res); this.version++; }
        if (piece.noSlash) this.warn('En SQL Developer hace falta una línea con solo «/» después de cada bloque PL/SQL. Aquí lo he ejecutado igualmente.');
      } else this.runSql(this.parse(piece.text), res);
      if (res.kind === 'ddl' && wasDirty) this.warn('Esta sentencia hace COMMIT automático: los cambios que tenías pendientes han quedado confirmados.');
    } catch (e) {
      if (e instanceof RangeError) { res.error = err('LAB-00002', [], undefined, 'Demasiadas llamadas anidadas (recursión infinita).'); } else if (!(e instanceof OraError)) { console.error(e); res.error = err('LAB-00001', ['esto (fallo interno: ' + e.message + ')']); res.error.internal = e; } else res.error = e;
      this.mut = []; this.dmlDepth = this.depth = 0;
    }
    res.ms = performance.now() - t0; res.output = this.out; res.trace = this.trace; this.trace = null; this.warn = null; return res;
  }
  run(src) { return split(src).map((p) => this.exec(p)); }
  static textOf(v) { return v === null ? null : typeof v === 'number' ? numStr(v).replace(/^(-?),/, '$10,') : v instanceof ODate ? fmtDate(v, v.ts || v.ms % 864e5 ? 'DD/MM/YYYY HH24:MI:SS' : 'DD/MM/YYYY') : String(v); }
}
Object.assign(Engine.prototype, QueryMixin, DmlMixin, PlMixin);
void unsupported;

// ───── guardar / cargar ─────
export function serialize(snap) {
  return JSON.stringify(snap, (k, v) => (v instanceof Map ? { $m: [...v] } : v instanceof Set ? { $s: [...v] } : v instanceof ODate ? { $d: v.ms, ts: v.ts } : v instanceof OraError ? { $e: { code: v.code, msg: v.msg, p: v.p, hint: v.hint } } : v));
}
export function deserialize(txt) {
  return JSON.parse(txt, (k, v) => { if (v && typeof v === 'object') { if (v.$m) return new Map(v.$m); if (v.$s) return new Set(v.$s); if (v.$d !== undefined) return new ODate(v.$d, v.ts); if (v.$e) { const e = new OraError(v.$e.code, [], v.$e.p, v.$e.hint); e.msg = v.$e.msg; return e; } } return v; });
}
