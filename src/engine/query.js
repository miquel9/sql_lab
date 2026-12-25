// Compilación y ejecución de expresiones y consultas (mixin de Engine).
import { err, unsupported, closest } from './errors.js';
import { ODate, Rec, FN, FN_HINT, AGG, cmpVal, sortCmp, keyOf, toNum, toStr, toDate, numR, parseDate, now, coerce, typeName } from './values.js';

export class Scope {
  constructor(parent, qi) { this.parent = parent; this.qi = qi; this.src = []; this.merged = new Map(); this.mode = 'raw'; this.aggs = []; this.oaggs = []; this.track = null; this.lo = 0; }
}
const NUM = { t: 'NUMBER' }, STR = { t: 'VARCHAR2' }, LIT = { t: 'CHAR', lit: true }, DAT = { t: 'DATE' }, BOOL = { t: 'BOOLEAN' }, NUL = { t: 'NULL' };
const fam = (t) => (t.t === 'CHAR' || t.t === 'VARCHAR2' || t.t === 'CLOB' ? 'CHAR' : t.t === 'DATE' || t.t === 'TIMESTAMP' ? 'DATE' : t.t);
const nullsOf = (n) => ({ id: null, v: new Array(n).fill(null) });
const not3 = (x) => (x === null ? null : !x);
const children = (n) => { const o = []; for (const k in n) { const v = n[k]; if (k === 'q' || v === null || typeof v !== 'object') continue; if (Array.isArray(v)) for (const x of v) { if (Array.isArray(x)) o.push(...x.filter(Boolean)); else if (x && typeof x === 'object') o.push(x.e && !x.k ? x.e : x); } else o.push(v); } return o; };
const isAgg = (n) => n.k === 'call' && n.name.length === 1 && AGG.has(n.name[0]);
const hasAgg = (n) => !!n && (isAgg(n) || children(n).some(hasAgg));
const hasNested = (n) => !!n && ((isAgg(n) && children(n).some(hasAgg)) || children(n).some(hasNested));
const hasSub = (n) => !!n && (n.k === 'sub' || n.k === 'exists' || !!n.q || children(n).some(hasSub));

export const QueryMixin = {
  // ───── resolución de nombres ─────
  findCol(path, s, p) {
    const name = path[path.length - 1], q = path.length > 1 ? path[path.length - 2] : null;
    for (let d = 0, sc = s; sc; sc = sc.parent, d++) {
      const hits = [];
      if (!q && sc.merged.has(name) && sc.lo === 0) { this.markOuter(s, sc); return { d, sc, merged: sc.merged.get(name), t: sc.merged.get(name)[0].t }; }
      for (let i = sc.lo; i < sc.src.length; i++) {
        const r = sc.src[i]; if (q && r.alias !== q) continue;
        const j = r.cols.findIndex((c) => c.name === name);
        if (q && j >= 0 && sc.merged.get(name)?.some((x) => x.i === i)) throw err(sc.merged.nat?.has(name) ? 'ORA-25155' : 'ORA-25154', [], p, `Quita el prefijo y escribe solo ${name}.`);
        if (j >= 0) hits.push({ i, j, t: r.cols[j].type });
      }
      if (hits.length > 1) throw err('ORA-00918', [`"${path.join('.')}"`], p, `${name} está en ${hits.map((h) => sc.src[h.i].alias).join(' y en ')}. Escribe ${sc.src[hits[0].i].alias}.${name}.`);
      if (hits.length) { this.markOuter(s, sc); return { d, sc, ...hits[0] }; }
    }
    return null;
  },
  markOuter(s, to) { for (let x = s; x && x !== to; x = x.parent) for (let q = x.qi; q; q = q.encl) q.corr = true; },
  colHint(path, s, cc) {
    const name = path[path.length - 1], q = path.length > 1 ? path[path.length - 2] : null; const srcs = []; for (let x = s; x; x = x.parent) srcs.push(...x.src);
    if (q) {
      const r = srcs.find((x) => x.alias === q);
      if (!r) {
        const byTab = srcs.find((x) => x.table === q); if (byTab) return `La tabla ${q} tiene el alias ${byTab.alias} en este FROM: tienes que escribir ${byTab.alias}.${name}.`;
        if (cc.trig && (q === cc.trig.new || q === cc.trig.old)) return `En el cuerpo del disparador se escribe con dos puntos: :${q}.${name}.`;
        return `«${q}» no es ninguna tabla ni alias visible aquí.${srcs.length ? ` Los que hay son: ${srcs.map((x) => x.alias).filter(Boolean).join(', ')}.` : ''}`;
      }
      const c = closest(name, r.cols.map((x) => x.name)); return c ? `¿Querías decir ${q}.${c}?` : `${q} tiene estas columnas: ${r.cols.map((x) => x.name).join(', ')}.`;
    }
    const c = closest(name, srcs.flatMap((x) => x.cols.map((y) => y.name))); if (c) return `¿Querías decir ${c}?`;
    if (srcs.length) return `Ninguna tabla del FROM tiene una columna ${name}. Si es un texto, le faltan las comillas simples: '${name}'.`;
  },
  canon(n, s) {
    if (n === null || typeof n !== 'object') return JSON.stringify(n);
    if (Array.isArray(n)) return `[${n.map((x) => this.canon(x, s)).join()}]`;
    if (n.k === 'col') { try { const h = this.findCol(n.path, s, n.p); if (h && !h.merged) return `#${h.d}.${h.i}.${h.j}`; if (h) return `#m${h.d}.${n.path.at(-1)}`; } catch { /* ambigua */ } return `@${n.path.join('.')}`; }
    return `{${Object.keys(n).filter((k) => !['p', 'paren', 'intoP', 'src'].includes(k)).map((k) => k + ':' + this.canon(n[k], s)).join()}}`;
  },

  // ───── expresiones ─────
  /** → { f:(frame)=>valor, t:tipo } */
  expr(n, s, cc) {
    if (s && s.mode !== 'raw' && s.keys && !isAgg(n) && n.k !== 'num' && n.k !== 'str' && s.keys.has(this.canon(n, s))) {
      if (s.mode === 'outer') throw err('ORA-00937', [], n.p);
      const m = s.mode; s.mode = 'raw'; try { return this.expr(n, s, cc); } finally { s.mode = m; }
    }
    switch (n.k) {
      case 'num': { const v = n.v; return { f: () => v, t: NUM, konst: true }; }
      case 'str': { const v = n.v === '' ? null : n.v; return { f: () => v, t: LIT, konst: true }; }
      case 'null': return { f: () => null, t: NUL, konst: true };
      case 'bool': return { f: () => n.v, t: BOOL };
      case 'date': { if (!/^\s*\d{1,4}-\d{1,2}-\d{1,2}\s*$/.test(n.v)) throw err('ORA-01861', [], n.p, 'Un literal DATE se escribe siempre DATE \'AAAA-MM-DD\', p. ej. DATE \'2026-10-31\'.'); let v; try { v = parseDate(n.v, 'YYYY-MM-DD'); } catch (e) { e.p = n.p; throw e; } return { f: () => v, t: DAT, konst: true }; }
      case 'ts': { const v = parseDate(n.v, 'YYYY-MM-DD HH24:MI:SS', true); return { f: () => v, t: { t: 'TIMESTAMP' } }; }
      case 'interval': { const u = { DAY: 1, HOUR: 1 / 24, MINUTE: 1 / 1440, SECOND: 1 / 86400 }[n.unit]; if (!u) throw unsupported(`INTERVAL … ${n.unit}`, n.p, 'Usa ADD_MONTHS para sumar meses o años.'); const v = Number(n.v) * u; return { f: () => v, t: NUM }; }
      case 'default': throw err('ORA-00936', [], n.p);
      case 'col': return this.colExpr(n, s, cc);
      case 'bind': return this.bindExpr(n, cc);
      case 'neg': { const e = this.expr(n.e, s, cc); return { f: (f) => { const v = toNum(e.f(f)); return v === null ? null : -v; }, t: NUM }; }
      case 'not': { const e = this.cond(n.e, s, cc); return { f: (f) => not3(e.f(f)), t: BOOL }; }
      case 'bin': return this.binExpr(n, s, cc);
      case 'isnull': { const e = this.expr(n.e, s, cc); return { f: n.not ? (f) => e.f(f) !== null : (f) => e.f(f) === null, t: BOOL }; }
      case 'like': {
        const e = this.expr(n.e, s, cc), p = this.expr(n.pat, s, cc), x = n.esc ? this.expr(n.esc, s, cc) : null; let lp, lr;
        return { t: BOOL, f: (f) => {
          const v = toStr(e.f(f)), pt = toStr(p.f(f)); if (v === null || pt === null) return null;
          if (pt !== lp) { const es = x ? x.f(f) : null; let r = ''; for (let i = 0; i < pt.length; i++) { const c = pt[i]; if (es && c === es) r += pt[++i].replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'); else r += c === '%' ? '[^]*' : c === '_' ? '[^]' : c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'); } lp = pt; lr = new RegExp(`^${r}$`, 'u'); }
          return lr.test(v) !== !!n.not;
        } };
      }
      case 'between': { const e = this.expr(n.e, s, cc), lo = this.expr(n.lo, s, cc), hi = this.expr(n.hi, s, cc), a = this.cmpFn('>=', e.t, lo.t), b = this.cmpFn('<=', e.t, hi.t); return { t: BOOL, f: (f) => { const v = e.f(f), x = a(v, lo.f(f)), y = b(v, hi.f(f)), r = x === false || y === false ? false : x === null || y === null ? null : true; return n.not ? not3(r) : r; } }; }
      case 'in': return this.inExpr(n, s, cc);
      case 'quant': return this.quantExpr(n, s, cc);
      case 'exists': { this.sqlOnly(cc, 'EXISTS', n.p); const q = this.subquery(n.q, s, cc); return { t: BOOL, f: (f) => q.rows(f).length > 0 }; }
      case 'sub': {
        this.sqlOnly(cc, 'una subconsulta', n.p); const q = this.subquery(n.q, s, cc); if (q.cols.length !== 1) throw err('ORA-00913', [], n.p, `Una subconsulta usada como valor debe devolver una sola columna; esta devuelve ${q.cols.length}.`);
        return { t: q.cols[0].type, f: (f) => { const r = q.rows(f); if (r.length > 1) throw err('ORA-01427', [], n.p); return r.length ? r[0].out[0] : null; } };
      }
      case 'tuple': throw err('ORA-01797', ['este operador debe ir seguido de ANY o ALL'], n.p, 'Una lista de columnas entre paréntesis solo se puede comparar con otra lista o con una subconsulta de igual número de columnas.');
      case 'case': return this.caseExpr(n, s, cc);
      case 'extract': { const e = this.expr(n.e, s, cc), g = { YEAR: (d) => d.getUTCFullYear(), MONTH: (d) => d.getUTCMonth() + 1, DAY: (d) => d.getUTCDate(), HOUR: (d) => d.getUTCHours(), MINUTE: (d) => d.getUTCMinutes(), SECOND: (d) => d.getUTCSeconds() }[n.field]; if (!g) throw err('ORA-00907', [], n.p, 'EXTRACT admite YEAR, MONTH, DAY, HOUR, MINUTE y SECOND.'); return { t: NUM, f: (f) => { const v = e.f(f); if (v === null) return null; if (!(v instanceof ODate)) throw err('ORA-30076', ['campo de extracción no válido para el origen de extracción'], n.p, 'EXTRACT necesita una fecha, no un texto. Conviértelo antes con TO_DATE.'); if (!v.ts && /HOUR|MINUTE|SECOND/.test(n.field)) throw err('ORA-30076', ['campo de extracción no válido para el origen de extracción'], n.p, `De una columna DATE no se puede extraer ${n.field}. Usa TO_CHAR(fecha, 'HH24').`); return g(v.d); } }; }
      case 'cast': { const e = this.expr(n.e, s, cc), t = cc.pl && n.type.t === 'NAMED' ? cc.pl.type(n.type) : n.type; return { t, f: (f) => { const v = e.f(f); return typeof v === 'string' && t.n && v.length > t.n ? v.slice(0, t.n) : coerce(v, t, 'CAST'); } }; }
      case 'attr': if (cc.pl || n.path[0] === 'SQL') return cc.pl.attr(n, cc); throw err('ORA-00911', ['%'], n.p);
      case 'call': return this.callExpr(n, s, cc);
      case 'field': case 'index': if (cc.pl) return cc.pl.access(n, s, cc); throw err('ORA-01747', [], n.p);
    }
    throw new Error('expr ' + n.k);
  },
  sqlOnly(cc, w, p) { if (!cc.sql) throw err('PLS-00103', ['"SELECT"', ''], p, `En PL/SQL no se puede usar ${w} dentro de una expresión o un IF. Guarda antes el resultado: SELECT … INTO variable FROM …; y luego compara la variable.`); },
  /** condición booleana */
  cond(n, s, cc) {
    const c = this.expr(n, s, cc);
    if (c.t.t !== 'BOOLEAN' && c.t.t !== 'NULL') { if (cc.sql) throw err('ORA-00920', [], n.p, 'Falta comparar con algo: columna = valor, columna IS NULL, columna IN (…)…'); throw err('PLS-00382', [], n.p, 'Aquí hace falta una condición (verdadero o falso).'); }
    return c;
  },
  colExpr(n, s, cc) {
    const path = n.path, name = path[path.length - 1];
    if (cc.whenTrg && path.length === 2 && (path[0] === cc.trig.new || path[0] === cc.trig.old)) return this.trgCol(path[0] === cc.trig.new, path[1], cc, n.p);
    if (name === 'NEXTVAL' || name === 'CURRVAL') {
      const q = path[path.length - 2]; if (!this.st.seqs.has(q)) throw err('ORA-02289', [], n.p, `No existe ninguna secuencia ${q}. Créala con CREATE SEQUENCE ${q};`);
      return { t: NUM, f: name === 'NEXTVAL' ? () => this.nextval(q) : () => { const v = this.seqCur.get(q); if (v === undefined) throw err('ORA-08002', [q], n.p); return v; } };
    }
    const h = s && this.findCol(path, s, n.p);
    if (h) {
      const { d, sc, i, j } = h;
      if (sc.mode !== 'raw') {
        if (sc.mode === 'outer') throw err('ORA-00937', [], n.p);
        let ok = false; for (const k of sc.keys) if (k === `#0.${i}.${j}` || (h.merged && k === `#m0.${name}`)) ok = true;
        if (!ok) throw err(sc.explicit ? 'ORA-00979' : 'ORA-00937', [], n.p, sc.explicit ? `${path.join('.')} no está en el GROUP BY. Añádela al GROUP BY o métela en una función de grupo (MAX, COUNT…).` : undefined);
      }
      if (sc.track) { if (h.merged) h.merged.forEach((m) => sc.track.add(m.i)); else sc.track.add(i); }
      if (h.merged) { const l = h.merged; return { t: h.t, f: (f) => { for (let k = d; k > 0; k--) f = f.up; for (const m of l) { const v = f.rows[m.i].v[m.j]; if (v !== null) return v; } return null; } }; }
      if (d === 0) return { t: h.t, f: (f) => f.rows[i].v[j] }; if (d === 1) return { t: h.t, f: (f) => f.up.rows[i].v[j] };
      return { t: h.t, f: (f) => { for (let k = d; k > 0; k--) f = f.up; return f.rows[i].v[j]; } };
    }
    if (cc.pl) { const r = cc.pl.resolve(n, cc); if (r) return r; }
    if (path.length === 1) {
      switch (name) {
        case 'SYSDATE': case 'CURRENT_DATE': if (cc.check) throw err('ORA-02436', [], n.p, 'Un CHECK no puede usar SYSDATE porque su resultado cambiaría con el tiempo. Hazlo con un disparador.'); return { t: DAT, f: now };
        case 'SYSTIMESTAMP': case 'CURRENT_TIMESTAMP': case 'LOCALTIMESTAMP': return { t: { t: 'TIMESTAMP' }, f: () => new ODate(now().ms, true) };
        case 'USER': return { t: STR, f: () => this.user };
        case 'ROWNUM': if (!s) break; if (s.track) s.track.add('rn'); return { t: NUM, f: (f) => f.rn };
        case 'INSERTING': case 'DELETING': case 'UPDATING': if (cc.trig) { const op = { INSERTING: 'INSERT', DELETING: 'DELETE', UPDATING: 'UPDATE' }[name]; return { t: BOOL, f: (f) => f.pl.trg.op === op }; } break;
      }
      if (name === 'SQLERRM' || name === 'SQLCODE') { if (cc.pl && !cc.sql) return name === 'SQLCODE' ? { t: NUM, f: () => this.curExc?.num ?? 0 } : { t: STR, f: () => this.curExc?.sqlerrm ?? 'ORA-0000: finalización normal y correcta' }; throw err('ORA-00904', [`"${name}"`], n.p, `${name} no se puede usar dentro de una sentencia SQL. Guárdalo antes en una variable.`); }
      if (this.st.procs.get(name)?.kind === 'FUNCTION') return this.callExpr({ ...n, k: 'call', name: path, args: [] }, s, cc);
    }
    if (name === 'ROWID' && s) { const i = path.length > 1 ? s.src.findIndex((x) => x.alias === path[0]) : 0; if (s.src[i]) return { t: STR, f: (f) => (f.rows[i].id === null ? null : 'AAAR' + String(f.rows[i].id).padStart(14, 'A')) }; }
    const hint = this.colHint(path, s, cc);
    if (cc.pl && !cc.sql) throw err('PLS-00201', [path.join('.')], n.p, hint ?? this.varHint(path, cc));
    if (!s && !cc.pl) throw err('ORA-00984', [], n.p);
    throw err('ORA-00904', [path.map((x) => `"${x}"`).join('.')], n.p, hint);
  },
  varHint(path, cc) { const c = closest(path[0], cc.pl.names()); return c ? `¿Querías decir ${c}?` : 'No hay ninguna variable, parámetro ni función con ese nombre. ¿Falta declararla antes del BEGIN?'; },
  bindExpr(n, cc) {
    if (cc.binds) { let i = cc.binds.names.indexOf(n.path[0]); if (i < 0) i = cc.binds.names.push(n.path[0]) - 1; return { t: STR, f: () => cc.binds.vals[i] ?? null }; }
    if (!cc.trig) throw cc.pl ? err('PLS-00049', [n.path.join('.')], n.p, 'Aquí no hay disparador: :NEW y :OLD solo existen dentro de uno. Las variables van sin «:».') : err('ORA-01008', ['no todas las variables han sido enlazadas'], n.p, 'Las variables «:x» no se usan aquí. Escribe el valor directamente.');
    if (cc.whenTrg) throw err('ORA-25000', [], n.p);
    const [w, c] = n.path; if (w !== cc.trig.new && w !== cc.trig.old) throw err('PLS-00049', [n.path.join('.')], n.p);
    if (!c) throw err('PLS-00049', [w], n.p, `Indica la columna: :${w}.columna. La fila entera no se puede usar como un registro.`);
    return this.trgCol(w === cc.trig.new, c, cc, n.p);
  },
  trgCol(isNew, c, cc, p) {
    if (!cc.trig.row) throw err('ORA-04082', [], p);
    const j = cc.trig.cols.findIndex((x) => x.name === c);
    if (j < 0) { const x = closest(c, cc.trig.cols.map((y) => y.name)); throw err('PLS-00049', [`${isNew ? 'NEW' : 'OLD'}.${c}`], p, `La tabla ${cc.trig.table} no tiene la columna ${c}.${x ? ` ¿Querías decir ${x}?` : ` Tiene: ${cc.trig.cols.map((y) => y.name).join(', ')}.`}`); }
    return { t: cc.trig.cols[j].type, trg: { isNew, j }, f: isNew ? (f) => f.pl.trg.new?.[j] ?? null : (f) => f.pl.trg.old?.[j] ?? null };
  },
  cmpFn(op, ta, tb) {
    const padc = ta.t === 'CHAR' && tb.t === 'CHAR';
    const t = { '=': (c) => c === 0, '<>': (c) => c !== 0, '<': (c) => c < 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '>=': (c) => c >= 0 }[op];
    return (a, b) => { if (a === null || b === null) return null; if (padc && typeof a === 'string' && typeof b === 'string') { a = a.trimEnd(); b = b.trimEnd(); } return t(cmpVal(a, b)); };
  },
  binExpr(n, s, cc) {
    const { op } = n;
    if (op === 'AND' || op === 'OR') {
      const a = this.cond(n.l, s, cc), b = this.cond(n.r, s, cc);
      return { t: BOOL, f: op === 'AND' ? (f) => { const x = a.f(f); if (x === false) return false; const y = b.f(f); return y === false ? false : x === null || y === null ? null : true; } : (f) => { const x = a.f(f); if (x === true) return true; const y = b.f(f); return y === true ? true : x === null || y === null ? null : false; } };
    }
    if (n.l.k === 'tuple') return this.inExpr({ ...n, k: 'in', e: n.l, ...(n.r.k === 'sub' ? { q: n.r.q } : { list: [n.r] }), not: op === '<>' }, s, cc);
    const a = this.expr(n.l, s, cc), b = this.expr(n.r, s, cc);
    if (op === '||') return { t: STR, f: (f) => { const x = toStr(a.f(f)), y = toStr(b.f(f)); return x === null ? y : y === null ? x : x + y; } };
    if ('+-*/'.includes(op)) {
      const da = fam(a.t) === 'DATE', db = fam(b.t) === 'DATE';
      if (da && db && op !== '-') throw err('ORA-00975', ['no se permite fecha + fecha'], n.p, 'Dos fechas solo se pueden restar (da los días entre ellas).');
      if ((da || db) && (op === '*' || op === '/')) throw err('ORA-00932', ['NUMBER', 'DATE'], n.p);
      return { t: da !== db ? DAT : NUM, f: (f) => {
        let x = a.f(f), y = b.f(f); if (x === null || y === null) return null;
        if (x instanceof ODate || y instanceof ODate) {
          if (x instanceof ODate && y instanceof ODate) return numR((x.ms - y.ms) / 864e5);
          if (op === '+') return x instanceof ODate ? new ODate(x.ms + Math.round(toNum(y) * 86400) * 1000) : new ODate(y.ms + Math.round(toNum(x) * 86400) * 1000);
          if (op === '-' && x instanceof ODate) return new ODate(x.ms - Math.round(toNum(y) * 86400) * 1000); throw err('ORA-00932', ['NUMBER', 'DATE'], n.p);
        }
        try { x = toNum(x); y = toNum(y); } catch (e) { e.p ??= cc.sql && !cc.pl ? n.p : undefined; throw e; }
        if (op === '/' && y === 0) throw err('ORA-01476', [], cc.pl ? undefined : n.p);
        return numR(op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y);
      } };
    }
    if (a.t.t === 'BOOLEAN' && b.t.t !== 'BOOLEAN' && cc.sql) throw err('ORA-00933', [], n.p);
    const fa = fam(a.t), fb = fam(b.t); if (!a.konst && !b.konst && ((fa === 'DATE' && fb === 'NUMBER') || (fa === 'NUMBER' && fb === 'DATE'))) throw err('ORA-00932', [fa, fb], n.p, 'Estás comparando una fecha con un número.');
    if ((n.r.k === 'null' || n.l.k === 'null') && this.warn) this.warn(`Has comparado con ${op} NULL. En SQL eso nunca es verdadero: usa IS NULL o IS NOT NULL.`);
    const c = this.cmpFn(op, a.t, b.t);
    return { t: BOOL, f: (f) => { try { return c(a.f(f), b.f(f)); } catch (e) { if (!cc.pl) e.p ??= n.p; throw e; } } };
  },
  caseExpr(n, s, cc) {
    const sj = n.subj && this.expr(n.subj, s, cc), ws = n.whens.map(([c, r]) => { const x = sj ? this.expr(c, s, cc) : this.cond(c, s, cc); return { c: x, eq: sj && this.cmpFn('=', sj.t, x.t), r: this.expr(r, s, cc) }; }), el = n.els && this.expr(n.els, s, cc);
    const ts = [...ws.map((w) => w.r.t), ...(el ? [el.t] : [])].filter((t) => t.t !== 'NULL'); const t = ts[0] ?? NUL, bad = ts.find((x) => fam(x) !== fam(t));
    if (bad) throw err('ORA-00932', [fam(t), fam(bad)], n.p, 'Todas las ramas del CASE tienen que devolver el mismo tipo de dato.');
    return { t: ts.length > 1 && t.lit ? STR : t, f: (f) => { const v = sj?.f(f); for (const w of ws) if (sj ? w.eq(v, w.c.f(f)) : w.c.f(f)) return w.r.f(f); return el ? el.f(f) : null; } };
  },
  tupleVals(e, s, cc) { return (e.k === 'tuple' ? e.items : [e]).map((x) => this.expr(x, s, cc)); },
  inExpr(n, s, cc) {
    const l = this.tupleVals(n.e, s, cc);
    const eqAll = (cs, a, b) => { let r = true; for (let i = 0; i < a.length; i++) { const x = cs[i](a[i], b[i]); if (x === false) return false; if (x === null) r = null; } return r; };
    const fold = (it) => { let r = false; for (const x of it) { if (x === true) { r = true; break; } if (x === null) r = null; } return n.not ? not3(r) : r; };
    if (n.q) {
      this.sqlOnly(cc, 'IN (SELECT …)', n.p); const q = this.subquery(n.q, s, cc); if (q.cols.length !== l.length) throw err(q.cols.length > l.length ? 'ORA-00913' : 'ORA-00947', [], n.p, `A la izquierda hay ${l.length} columna(s) y la subconsulta devuelve ${q.cols.length}.`);
      const cs = l.map((x, i) => this.cmpFn('=', x.t, q.cols[i].type));
      return { t: BOOL, f: (f) => { const v = l.map((x) => x.f(f)); return fold((function* () { for (const r of q.rows(f)) yield eqAll(cs, v, r.out); })()); } };
    }
    const items = n.list.map((e) => { const it = this.tupleVals(e, s, cc); if (it.length !== l.length) throw err('ORA-00947', [], n.p); return { it, cs: l.map((x, i) => this.cmpFn('=', x.t, it[i].t)) }; });
    return { t: BOOL, f: (f) => { const v = l.map((x) => x.f(f)); return fold((function* () { for (const o of items) yield eqAll(o.cs, v, o.it.map((x) => x.f(f))); })()); } };
  },
  quantExpr(n, s, cc) {
    const l = this.expr(n.l, s, cc); let vals, tt;
    if (n.q) { this.sqlOnly(cc, 'ANY/ALL (SELECT …)', n.p); const q = this.subquery(n.q, s, cc); if (q.cols.length !== 1) throw err('ORA-00913', [], n.p); tt = q.cols[0].type; vals = (f) => q.rows(f).map((r) => r.out[0]); } else { const it = n.list.map((e) => this.expr(e, s, cc)); tt = it[0].t; vals = (f) => it.map((x) => x.f(f)); }
    const c = this.cmpFn(n.op, l.t, tt);
    return { t: BOOL, f: (f) => { const v = l.f(f); let r = n.all; for (const x of vals(f)) { const y = c(v, x); if (y === !n.all) return y; if (y === null) r = null; } return r; } };
  },
  subquery(q, s, cc) {
    const c = this.compileQuery(q, s, cc), key = {};
    return { cols: c.cols, rows: (f) => { if (c.qi.corr) return c.run(f); let r = f.x.cache.get(key); if (!r) { r = c.run(f); f.x.cache.set(key, r); } return r; } };
  },
  callExpr(n, s, cc) {
    const nm = n.name[n.name.length - 1], full = n.name.join('.');
    if (cc.pl) { const r = cc.pl.call(n, s, cc); if (r) return r; }
    if (n.name.length === 1 && AGG.has(nm)) return this.aggExpr(n, s, cc);
    if (cc.trig && nm === 'UPDATING') { const a = this.expr(n.args[0].e, s, cc); return { t: BOOL, f: (f) => f.pl.trg.op === 'UPDATE' && !!f.pl.trg.cols?.has(a.f(f).toUpperCase()) }; }
    const u = this.st.procs.get(nm);
    if (u && (n.name.length === 1 || n.name[0] === this.user)) {
      if (u.kind !== 'FUNCTION') throw cc.sql ? err('ORA-06575', [nm], n.p, `${nm} es un procedimiento: no se puede usar dentro de una consulta o expresión. Llámalo con EXEC o desde un BEGIN … END.`) : err('PLS-00222', [nm], n.p, `${nm} es un procedimiento, no devuelve ningún valor.`);
      const c = this.plCall(nm, n.args, s, cc, n.p); return { t: c.ret ?? STR, f: cc.sql ? (f) => { this.inSql++; try { return c.f(f); } catch (e) { if (e.code === 'ORA-01403') return null; throw e; } finally { this.inSql--; } } : c.f };
    }
    if (full === 'DBMS_RANDOM.VALUE') { const a = n.args.map((x) => this.expr(x.e, s, cc)); return { t: NUM, f: (f) => (a.length ? a[0].f(f) + Math.random() * (a[1].f(f) - a[0].f(f)) : Math.random()) }; }
    if (full.startsWith('DBMS_UTILITY.FORMAT_ERROR')) return { t: STR, f: () => this.curExc?.line ?? null };
    const d = n.name.length === 1 && FN[nm];
    if (d) {
      if (nm === 'DECODE' && cc.pl && !cc.sql) throw err('PLS-00204', ['DECODE'], n.p, 'Usa CASE.');
      const a = n.args.map((x) => this.expr(x.e, s, cc)); if (a.length < d[0] || a.length > d[1]) throw cc.sql ? err('ORA-00909', [], n.p, `${nm} espera ${d[0] === d[1] ? d[0] : `entre ${d[0]} y ${d[1]}`} argumento(s) y le has dado ${a.length}.`) : err('PLS-00306', [nm], n.p);
      if (nm === 'NVL' && fam(a[0].t) === 'NUMBER' && fam(a[1].t) === 'CHAR' && !/^[\d.,\s-]+$/.test(n.args[1].e.v ?? 'x')) return { t: NUM, f: (f) => { const v = a[0].f(f); return v === null ? toNum(a[1].f(f)) : v; } };
      const fn = d[3], t = typeof d[2] === 'function' ? d[2](a.map((x) => x.t)) : d[2], one = a.length === 1 ? a[0].f : null;
      return { t: t.lit ? STR : t, f: one ? (f) => fn(one(f)) : (f) => fn(...a.map((x) => x.f(f))) };
    }
    if (nm === 'SYSDATE') throw err('ORA-00923', [], n.p, 'SYSDATE va sin paréntesis.');
    const hint = FN_HINT[nm] ?? (() => { const c = closest(nm, [...Object.keys(FN), ...AGG, ...[...this.st.procs.values()].filter((x) => x.kind === 'FUNCTION').map((x) => x.name)]); return c ? `¿Querías decir ${c}?` : 'No existe ninguna función con ese nombre.'; })();
    throw cc.pl && !cc.sql ? err('PLS-00201', [full], n.p, hint) : err('ORA-00904', [`"${full}"`], n.p, hint);
  },
  aggExpr(n, s, cc) {
    const nm = n.name[0];
    if (!s || !cc.sql) throw err('PLS-00204', [nm], n.p, `${nm} solo funciona dentro de un SELECT.`);
    if (s.mode === 'raw') throw err(s.inAgg ? 'ORA-00935' : s.noAgg ? 'ORA-00934' : 'ORA-00934', [], n.p);
    const outer = s.mode === 'outer', reg = outer ? s.oaggs : s.aggs, m = s.mode; if (!n.star && !n.args.length) throw err('ORA-00909', [], n.p, `${nm} necesita un argumento.`); if (n.star && nm !== 'COUNT') throw err('ORA-00936', [], n.p, `El asterisco solo vale con COUNT(*). ${nm} necesita una columna.`);
    s.mode = outer ? 'group' : 'raw'; const ia = s.inAgg; s.inAgg = !outer; let a = null, sep = null, ord = null;
    try { if (!n.star) a = this.expr(n.args[0].e, s, cc); if (nm === 'LISTAGG') { sep = n.args[1] ? this.expr(n.args[1].e, s, cc) : null; ord = n.within?.map((o) => ({ e: this.expr(o.e, s, cc), desc: o.desc })); } } finally { s.mode = m; s.inAgg = ia; }
    if ((nm === 'SUM' || nm === 'AVG') && fam(a.t) === 'DATE') throw err('ORA-00932', ['NUMBER', 'DATE'], n.p);
    const idx = reg.length; reg.push({ nm, a, distinct: n.distinct, sep, ord });
    return { t: nm === 'MIN' || nm === 'MAX' ? (a.t.lit ? STR : a.t) : nm === 'LISTAGG' ? STR : NUM, f: outer ? (f) => f.oa[idx] : (f) => f.a[idx] };
  },
  runAgg(g, list, fr, set) {
    if (!g.a) return list.length;
    let vs = []; for (const r of list) { set(r); const v = g.a.f(fr); if (v !== null) vs.push(g.ord ? { v, k: g.ord.map((o) => o.e.f(fr)) } : v); }
    if (g.ord) { vs.sort((x, y) => { for (let i = 0; i < g.ord.length; i++) { const c = nullCmp(x.k[i], y.k[i], g.ord[i]); if (c) return c; } return 0; }); vs = vs.map((x) => x.v); }
    if (g.distinct) { const seen = new Set(); vs = vs.filter((v) => { const k = keyOf(v); return seen.has(k) ? false : seen.add(k); }); }
    if (g.nm === 'COUNT') return vs.length; if (!vs.length) return null;
    switch (g.nm) {
      case 'SUM': return vs.reduce((a, b) => numR(a + toNum(b)), 0); case 'AVG': return numR(vs.reduce((a, b) => numR(a + toNum(b)), 0) / vs.length);
      case 'MIN': return vs.reduce((a, b) => (cmpVal(b, a) < 0 ? b : a)); case 'MAX': return vs.reduce((a, b) => (cmpVal(b, a) > 0 ? b : a));
      case 'LISTAGG': return vs.map(toStr).join(g.sep ? g.sep.f(fr) ?? '' : '');
      case 'MEDIAN': { const o = vs.map(toNum).sort((a, b) => a - b), h = o.length >> 1; return o.length % 2 ? o[h] : numR((o[h - 1] + o[h]) / 2); }
      default: { const m = vs.reduce((a, b) => a + toNum(b), 0) / vs.length, v = vs.length < 2 ? 0 : vs.reduce((a, b) => a + (toNum(b) - m) ** 2, 0) / (vs.length - 1); return numR(g.nm === 'STDDEV' ? Math.sqrt(v) : v); }
    }
  },

  // ───── FROM ─────
  source(n, s, cc) { // tabla, vista, CTE o vista en línea → {alias,cols,rows(fr)}
    if (n.k === 'subt') { const c = this.compileQuery(n.q, s.parent, cc, s.qi); this.nameCols(c, n.p); return { alias: n.alias ?? null, cols: c.cols, rows: (f) => c.run(f.up).map((r) => ({ id: null, v: r.out })) }; }
    const alias = n.alias ?? n.name, cte = cc.ctes?.get(n.name);
    if (cte) return { alias, table: n.name, cols: cte.cols, rows: (f) => { let r = f.x.cache.get(cte); if (!r) { r = cte.run(f).map((x) => ({ id: null, v: x.out })); f.x.cache.set(cte, r); } return r; } };
    const t = this.st.tables.get(n.name);
    if (t) { cc.tables?.add(n.name); return { alias, table: n.name, base: n.name, cols: t.cols, rows: () => { const o = []; for (const [id, v] of this.st.tables.get(n.name).rows) o.push({ id, v }); return o; } }; }
    const v = this.st.views.get(n.name);
    if (v) { const c = this.viewQuery(v, cc, n.p); return { alias, table: n.name, view: n.name, cols: c.cols, rows: (f) => c.run({ up: null, pl: null, x: f.x }).map((r) => ({ id: r.rid ?? null, v: r.out })) }; }
    const d = this.dict(n.name); if (d) return { alias, table: n.name, cols: d.cols, rows: () => d.rows().map((x) => ({ id: null, v: x })) };
    throw this.noTable(n.name, n.p);
  },
  noTable(name, p) {
    const c = closest(name, [...this.st.tables.keys(), ...this.st.views.keys()]);
    return err('ORA-00942', [`"${name}"`], p, c ? `¿Querías decir ${c}?` : `En esta base de datos no hay ninguna tabla ni vista llamada ${name}. Las que hay: ${[...this.st.tables.keys(), ...this.st.views.keys()].join(', ') || 'ninguna todavía'}.`);
  },
  viewQuery(v, cc, p) {
    let c = this.cached(v); if (!c) { if (this.viewStack.includes(v.name)) throw err('ORA-01731', ['definición de vista circular'], p); this.viewStack.push(v.name); try { const tables = new Set(); c = this.compileQuery(v.q, null, { sql: true, tables }); c = { ...c, tables, cols: c.cols.map((x, i) => ({ ...x, name: v.cols?.[i] ?? x.name })) }; } catch (e) { const x = err('ORA-04063', [`"${this.user}.${v.name}"`], p, `La vista ya no es válida. Motivo: ${e.line ?? e.message}`); throw x; } finally { this.viewStack.pop(); } this.cache(v, c); }
    for (const t of c.tables) cc.tables?.add(t); return c;
  },
  nameCols(c, p) { const seen = new Set(); for (const x of c.cols) { if (x.anon) continue; if (seen.has(x.name)) x.dup = true; seen.add(x.name); } void p; },
  from(n, s, cc) { // → { lo, hi, run(fr)->[tuplas] }
    if (n.k !== 'join') {
      const src = this.source(n, s, cc), i = s.src.length; if (src.alias && s.src.some((x) => x.alias === src.alias)) s.dupAlias = src.alias; s.src.push(src);
      return { lo: i, hi: i + 1, run: (f) => src.rows(f).map((r) => { const a = []; a[i] = r; return a; }) };
    }
    const l = this.from(n.l, s, cc), r = this.from(n.r, s, cc), lo = l.lo, hi = r.hi; let on = null;
    const pairs = []; let shared = n.using;
    if (n.natural) { const L = new Set(s.src.slice(l.lo, l.hi).flatMap((x) => x.cols.map((c) => c.name))); shared = [...new Set(s.src.slice(r.lo, r.hi).flatMap((x) => x.cols.map((c) => c.name)))].filter((c) => L.has(c)); if (!shared.length && this.warn) this.warn('NATURAL JOIN sin ninguna columna con el mismo nombre: se comporta como un producto cartesiano.'); }
    if (shared) for (const c of shared) {
      const find = (a, b) => { const m = s.merged.get(c)?.filter((x) => x.i >= a && x.i < b); if (m?.length) return m; const h = []; for (let i = a; i < b; i++) { const j = s.src[i].cols.findIndex((x) => x.name === c); if (j >= 0) h.push({ i, j, t: s.src[i].cols[j].type }); } if (h.length > 1) throw err('ORA-00918', [`"${c}"`], n.p); if (!h.length) throw err('ORA-00904', [`"${c}"`], n.p, `USING (${c}) necesita que ${c} esté en las dos tablas.`); return h; };
      const a = find(l.lo, l.hi), b = find(r.lo, r.hi); pairs.push({ a, b, eq: this.cmpFn('=', a[0].t, b[0].t) }); s.merged.set(c, n.type === 'RIGHT' ? [...b, ...a] : [...a, ...b]);
      if (n.natural) (s.merged.nat ??= new Set()).add(c);
    }
    if (n.on) { const o = s.lo; s.lo = lo; s.noAgg = true; const m = s.merged; if (lo > 0) s.merged = new Map(); try { on = this.cond(n.on, s, cc); } finally { s.lo = o; s.merged = m; s.noAgg = false; } }
    const get = (t, l2) => { for (const m of l2) { const v = t[m.i].v[m.j]; if (v !== null) return v; } return null; };
    const nul = (a, b) => { const o = []; for (let i = a; i < b; i++) o[i] = nullsOf(s.src[i].cols.length); return o; };
    return { lo, hi, run: (f) => {
      const L = l.run(f), R = r.run(f), out = [], usedR = n.type === 'RIGHT' || n.type === 'FULL' ? new Set() : null; const save = f.rows;
      for (const a of L) {
        let hit = false;
        for (let k = 0; k < R.length; k++) {
          this.tick(); const t = a.slice(); for (let i = r.lo; i < r.hi; i++) t[i] = R[k][i];
          let ok = true; for (const p of pairs) if (p.eq(get(t, p.a), get(t, p.b)) !== true) { ok = false; break; }
          if (ok && on) { f.rows = t; ok = on.f(f) === true; }
          if (ok) { hit = true; usedR?.add(k); out.push(t); }
        }
        if (!hit && (n.type === 'LEFT' || n.type === 'FULL')) { const t = a.slice(), z = nul(r.lo, r.hi); for (let i = r.lo; i < r.hi; i++) t[i] = z[i]; out.push(t); }
      }
      if (usedR) R.forEach((b, k) => { if (!usedR.has(k)) { const t = nul(l.lo, l.hi); for (let i = r.lo; i < r.hi; i++) t[i] = b[i]; out.push(t); } });
      f.rows = save; return out;
    } };
  },

  // ───── SELECT ─────
  compileSelect(q, parent, cc, qi, order) {
    try { return this.compileSelect0(q, parent, cc, qi, order); } catch (e) {
      const m = e.code === 'ORA-00904' && /^"([^".]+)"/.exec(e.msg); if (m && q.items.some((i) => i.alias === m[1])) e.hint = `${m[1]} es un alias del SELECT. En Oracle un alias solo se puede usar en el ORDER BY; en WHERE, GROUP BY y HAVING hay que repetir la expresión.`;
      throw e;
    }
  },
  compileSelect0(q, parent, cc, qi, order) {
    const s = new Scope(parent, qi), froms = q.from.map((n) => this.from(n, s, cc));
    const conj = []; if (q.where) { const split = (n) => (n.k === 'bin' && n.op === 'AND' ? [...split(n.l), ...split(n.r)] : [n]); s.noAgg = true; for (const n of split(q.where)) { s.track = new Set(); const c = this.cond(n, s, cc); conj.push({ c, need: s.track, late: hasSub(n) || s.track.has('rn') }); } s.track = null; s.noAgg = false; }
    const keys = (q.group ?? []).map((g) => { if (g.k === 'num') this.warn?.('GROUP BY con un número no agrupa por posición: en Oracle es una constante. Escribe la columna.'); if (g.k === 'sub') throw err('ORA-22818', ['no se permiten expresiones de subconsulta aquí'], g.p); return this.expr(g, s, cc); });
    const ordE = (order ?? []).map((o) => ({ ...o }));
    const items = [];
    for (const it of q.items) {
      if (!it.star) { items.push(it); continue; }
      const list = []; if (!it.tbl) for (const c of s.merged.keys()) list.push({ e: { k: 'col', path: [c], p: it.p }, alias: c });
      let any = false; s.src.forEach((src, i) => { if (it.tbl && src.alias !== it.tbl) return; any = true; for (const [j, c] of src.cols.entries()) if (it.tbl || !s.merged.has(c.name)) list.push({ raw: { i, j }, name: c.name, type: c.type, e: { k: 'col', path: src.alias ? [src.alias, c.name] : [c.name], p: it.p } }); });
      if (!any) throw err('ORA-00904', [`"${it.tbl}"`], it.p, this.colHint([it.tbl, '*'], s, cc)); items.push(...list);
    }
    // ORDER BY: alias y posiciones de la lista SELECT
    for (const o of ordE) {
      if (o.e.k === 'num') { if (!Number.isInteger(o.e.v) || o.e.v < 1 || o.e.v > items.length) throw err('ORA-01785', [], o.e.p); o.pos = o.e.v - 1; } else if (o.e.k === 'col' && o.e.path.length === 1) { const i = items.findIndex((x) => x.alias === o.e.path[0]); if (i >= 0) o.pos = i; }
    }
    const extra = ordE.filter((o) => o.pos === undefined).map((o) => o.e), all = [...items.map((x) => x.e), q.having, ...extra];
    const nested = [...items.map((x) => x.e), ...extra].some(hasNested), grouped = !!q.group || !!q.having || all.some(hasAgg);
    if (nested && !q.group) throw err('ORA-00978', [], items.find((x) => hasNested(x.e))?.p);
    if (grouped) { s.keys = new Set((q.group ?? []).map((g) => this.canon(g, s))); s.explicit = !!q.group; s.mode = 'group'; }
    const having = q.having && this.cond(q.having, s, cc); if (nested) s.mode = 'outer';
    const outs = items.map((it) => {
      if (it.raw && !grouped) { const { i, j } = it.raw; if (s.track) s.track.add(i); return { f: (f) => f.rows[i].v[j], t: it.type }; }
      const c = this.expr(it.e, s, cc); if (c.t.t === 'BOOLEAN') throw err('ORA-00923', [], it.p, 'Una condición no se puede mostrar como columna. Usa CASE WHEN … THEN … ELSE … END.'); return c;
    });
    const canonItems = q.distinct ? items.map((x) => this.canon(x.e, s)) : null;
    const sks = ordE.map((o) => { if (o.pos !== undefined) return null; if (canonItems) { const i = canonItems.indexOf(this.canon(o.e, s)); if (i < 0) throw err('ORA-01791', [], o.e.p); o.pos = i; return null; } return this.expr(o.e, s, cc); });
    s.mode = 'raw'; if (s.dupAlias) { /* alias repetido: Oracle solo protesta al usarlo */ }
    const cols = items.map((it, i) => { const nm = it.alias ?? it.name ?? (it.e.k === 'col' ? it.e.path.at(-1) : null); return { name: nm ?? (it.src ?? 'EXPR').replace(/\s+/g, '').toUpperCase(), type: outs[i].t.lit ? { t: 'CHAR', n: undefined } : outs[i].t, anon: nm === null, label: it.alias ?? it.name ?? it.src }; });
    const single = !grouped && !q.distinct && s.src.length === 1, en = this;
    const early = conj.filter((c) => !c.late), late = conj.filter((c) => c.late);
    const simple = single && q.from[0].k === 'table' ? { base: s.src[0].base ?? s.src[0].view, map: items.map((x) => (x.e.k === 'col' ? x.e.path.at(-1) : null)) } : null;
    return { cols, simple, scope: s, run(up) {
      const f = { up, pl: up?.pl ?? null, x: up?.x ?? { cache: new Map() }, rows: null, rn: 0 };
      let acc = null, have = new Set(), done = new Set();
      froms.forEach((fr) => {
        for (let i = fr.lo; i < fr.hi; i++) have.add(i);
        const now2 = early.filter((c) => !done.has(c) && [...c.need].every((x) => have.has(x))); now2.forEach((c) => done.add(c));
        const R = fr.run(f), out = [];
        for (const a of acc ?? [null]) for (const b of R) { en.tick(); let t = b; if (a) { t = a.slice(); for (let i = fr.lo; i < fr.hi; i++) t[i] = b[i]; } f.rows = t; let ok = true; for (const c of now2) if (c.c.f(f) !== true) { ok = false; break; } if (ok) out.push(t); }
        acc = out;
      });
      let rows = acc;
      if (late.length) { let k = 0; rows = rows.filter((t) => { f.rows = t; f.rn = k + 1; for (const c of late) if (c.c.f(f) !== true) return false; k++; return true; }); }
      const emit = (r) => { const out = outs.map((o) => o.f(f)); return { out, sk: sks.map((e, i) => (e ? e.f(f) : out[ordE[i].pos])), rid: r }; };
      let res;
      if (!grouped) res = rows.map((t, i) => { f.rows = t; f.rn = i + 1; return emit(single ? t[0].id : null); });
      else {
        const gs = new Map(); if (!q.group) gs.set('', { rep: rows[0] ?? s.src.map((x) => nullsOf(x.cols.length)), list: rows });
        else for (const t of rows) { f.rows = t; const k = keys.map((e) => keyOf(e.f(f))).join('\u0001'); const g = gs.get(k); if (g) g.list.push(t); else gs.set(k, { rep: t, list: [t] }); }
        let G = []; for (const g of gs.values()) { f.a = s.aggs.map((a) => en.runAgg(a, g.list, f, (r) => { f.rows = r; })); f.rows = g.rep; g.a = f.a; if (!having || having.f(f) === true) G.push(g); }
        if (nested) { f.oa = s.oaggs.map((a) => en.runAgg(a, G, f, (g) => { f.rows = g.rep; f.a = g.a; })); res = [emit(null)]; } else res = G.map((g) => { f.rows = g.rep; f.a = g.a; return emit(null); });
      }
      if (q.distinct) { const seen = new Set(); res = res.filter((r) => { const k = r.out.map(keyOf).join('\u0001'); return seen.has(k) ? false : seen.add(k); }); }
      return res;
    } };
  },
  compileBody(b, parent, cc, qi, order) {
    if (b.k === 'select') return this.compileSelect(b, parent, cc, qi, order);
    if (b.k === 'subq') return this.compileQuery(b.q, parent, cc, qi);
    const l = this.compileBody(b.l, parent, cc, qi), r = this.compileBody(b.r, parent, cc, qi);
    if (l.cols.length !== r.cols.length) throw err('ORA-01789', [], b.p, `La primera consulta devuelve ${l.cols.length} columna(s) y la segunda ${r.cols.length}.`);
    l.cols.forEach((c, i) => { const a = fam(c.type), z = fam(r.cols[i].type); if (a !== z && a !== 'NULL' && z !== 'NULL') throw err('ORA-01790', [], b.p, `La columna ${i + 1} es ${a} en una consulta y ${z} en la otra.`); });
    const k = (x) => x.out.map(keyOf).join('\u0001'), uniq = (a) => { const s = new Set(); return a.filter((x) => { const y = k(x); return s.has(y) ? false : s.add(y); }); };
    return { cols: l.cols.map((c, i) => (c.type.t === 'NULL' ? { ...c, type: r.cols[i].type } : c)), set: true, run(f) {
      const a = l.run(f), z = r.run(f); if (b.op === 'UNION') return b.all ? [...a, ...z] : uniq([...a, ...z]);
      const S = new Set(z.map(k)); return uniq(a.filter((x) => S.has(k(x)) === (b.op === 'INTERSECT')));
    } };
  },
  compileQuery(q, parent, cc, encl) {
    const qi = { corr: false, encl }; if (q.with?.length) { const m = new Map(cc.ctes); cc = { ...cc, ctes: m }; for (const w of q.with) { const c = this.compileQuery(w.q, null, cc); m.set(w.name, { cols: c.cols.map((x, i) => ({ ...x, name: w.cols?.[i] ?? x.name })), run: (f) => c.run({ up: null, pl: f.pl, x: f.x }) }); } }
    const isSel = q.body.k === 'select', b = this.compileBody(q.body, parent, cc, qi, isSel ? q.order : null); let ord = q.order;
    if (ord && !isSel) { // sobre el resultado de UNION…
      const s = new Scope(null, qi); s.src.push({ alias: null, cols: b.cols }); ord = ord.map((o) => { if (o.e.k === 'num') { if (o.e.v < 1 || o.e.v > b.cols.length) throw err('ORA-01785', [], o.e.p); return { ...o, pos: o.e.v - 1 }; } return { ...o, c: this.expr(o.e, s, cc) }; });
    }
    const lim = q.fetch && this.expr(q.fetch, null, cc), off = q.offset && this.expr(q.offset, null, cc);
    if (!ord && !lim && !off) return { ...b, qi };
    return { ...b, qi, run: (f) => {
      let r = b.run(f); if (!isSel && ord) { const fr = { up: null, pl: f?.pl, x: f?.x }; r = r.map((x) => { fr.rows = [{ id: null, v: x.out }]; return { ...x, sk: ord.map((o) => (o.c ? o.c.f(fr) : x.out[o.pos])) }; }); }
      const cmp = (x, y) => { for (let i = 0; i < ord.length; i++) { const c = nullCmp(x.sk[i], y.sk[i], ord[i]); if (c) return c; } return 0; };
      if (ord) r = r.map((x, i) => [x, i]).sort((a, z) => cmp(a[0], z[0]) || a[1] - z[1]).map((x) => x[0]);
      const o = off ? toNum(off.f(f)) : 0; if (lim || off) { let e = lim ? o + toNum(lim.f(f)) : r.length; if (q.ties && ord) while (e < r.length && e > 0 && cmp(r[e - 1], r[e]) === 0) e++; r = r.slice(o, e); } return r;
    } };
  },
};
function nullCmp(a, b, o) {
  if (a === null || b === null) { if (a === b) return 0; const first = o.nulls ? o.nulls === 'FIRST' : o.desc; return (a === null) === first ? -1 : 1; }
  const c = sortCmp(a, b); return o.desc ? -c : c;
}
export { hasAgg, hasSub, fam, typeName, Rec, toDate };
