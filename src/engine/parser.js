import { lex } from './lexer.js';
import { err, unsupported } from './errors.js';

const RES = new Set(`ACCESS ADD ALL ALTER AND ANY AS ASC AUDIT BETWEEN BY CHAR CHECK CLUSTER COLUMN COMMENT COMPRESS CONNECT CREATE CURRENT DATE DECIMAL DEFAULT DELETE DESC DISTINCT DROP ELSE EXCLUSIVE EXISTS FILE FLOAT FOR FROM GRANT GROUP HAVING IDENTIFIED IMMEDIATE IN INCREMENT INDEX INITIAL INSERT INTEGER INTERSECT INTO IS LEVEL LIKE LOCK LONG MAXEXTENTS MINUS MODE MODIFY NOAUDIT NOCOMPRESS NOT NOWAIT NULL NUMBER OF OFFLINE ON ONLINE OPTION OR ORDER PCTFREE PRIOR PUBLIC RAW RENAME RESOURCE REVOKE ROW ROWID ROWNUM ROWS SELECT SESSION SET SHARE SIZE SMALLINT START SUCCESSFUL SYNONYM SYSDATE TABLE THEN TO TRIGGER UID UNION UNIQUE UPDATE USER VALIDATE VALUES VARCHAR VARCHAR2 VIEW WHENEVER WHERE WITH`.split(' '));
const NOALIAS = new Set([...RES, ...`JOIN INNER LEFT RIGHT FULL CROSS NATURAL USING FETCH OFFSET EXCEPT LIMIT RETURNING BULK LOOP WHEN END LOG PIVOT`.split(' ')]);
const PLSTOP = new Set('END ELSE ELSIF WHEN EXCEPTION THEN LOOP IF BEGIN DECLARE'.split(' '));
export const isReserved = (u) => RES.has(u);

export class Parser {
  constructor(src, toks) { this.src = src; this.toks = toks ?? lex(src); this.i = 0; this.pl = false; }
  get t() { return this.toks[this.i]; }
  peek(k = 1) { return this.toks[Math.min(this.i + k, this.toks.length - 1)]; }
  isT(t, ...ks) { return t.t === 'id' && !t.q && ks.includes(t.u); }
  is(...ks) { return this.isT(this.t, ...ks); }
  isOp(v) { return this.t.t === 'op' && this.t.v === v; }
  acc(...ks) { if (this.is(...ks)) { this.last = this.t.u; this.i++; return true; } return false; }
  accOp(v) { if (this.isOp(v)) { this.i++; return true; } return false; }
  /** acepta una secuencia de palabras completa o nada */
  seq(...ks) { for (let k = 0; k < ks.length; k++) if (!this.isT(this.peek(k), ks[k])) return false; this.i += ks.length; return true; }
  sym(t = this.t) { return t.t === 'eof' ? '"fin de fichero"' : `"${this.src.slice(t.p, t.e).toUpperCase()}"`; }
  fail(code, hint, t = this.t, args) {
    if (this.pl) throw err('PLS-00103', [this.sym(t), this.expecting ? ` cuando se esperaba ${this.expecting}` : ''], t.p, hint ?? this.plHint(t));
    throw err(code, args ?? [], t.p, hint);
  }
  plHint(t) {
    const prev = this.toks[this.i - 1];
    if (t.t === 'op' && t.v === '=') return 'En PL/SQL se asigna con := (el = solo compara).';
    if (this.isT(t, 'ELSEIF', 'ELIF')) return 'En PL/SQL se escribe ELSIF, sin la segunda E.';
    if (t.t === 'eof') return 'El bloque no está terminado. Comprueba que cada IF tiene su END IF;, cada LOOP su END LOOP; y cada BEGIN su END;.';
    if (this.isT(t, 'CREATE')) return 'Falta cerrar el bloque anterior con END; y una línea con solo una barra ( / ) antes de este CREATE.';
    if (prev && prev.t !== 'op') return `Mira justo antes de este punto: lo más habitual es que falte un «;» al final de la instrucción anterior, después de ${this.sym(prev)}.`;
    return 'Oracle ha llegado aquí y no esperaba esto. El fallo suele estar en esta palabra o en la inmediatamente anterior.';
  }
  need(k, code = 'ORA-00905', hint) { if (!this.acc(k)) { this.expecting = k; this.fail(code, hint); } }
  needOp(v, code, hint) {
    if (this.accOp(v)) return;
    this.expecting = `«${v}»`;
    this.fail(code ?? (v === ')' ? 'ORA-00907' : v === '(' ? 'ORA-00906' : v === ',' ? 'ORA-00917' : 'ORA-00933'), hint);
  }
  ident(code = 'ORA-00904', what = '') {
    const t = this.t;
    if (t.t !== 'id') { this.expecting = 'un identificador'; this.fail(code, undefined, t, [this.sym(t)]); }
    if (!t.q && RES.has(t.u) && !(this.pl && !['SELECT', 'FROM', 'WHERE', 'INTO', 'TABLE', 'IS', 'THEN'].includes(t.u)))
      this.fail(code, `${t.u} es una palabra reservada de Oracle: no se puede usar como nombre${what}.`, t, [this.sym(t)]);
    if (t.u.length > 128) throw err('ORA-00972', [], t.p);
    this.i++; return t.u;
  }
  name(code = 'ORA-00903') { // [esquema.]nombre
    let n = this.ident(code);
    if (this.isOp('.') && this.peek().t === 'id') { this.i++; n = this.ident(code); }
    return n;
  }
  idList() { this.needOp('('); const l = []; do l.push(this.ident()); while (this.accOp(',')); this.needOp(')'); return l; }
  sql(fn) { const s = this.pl; this.pl = false; try { return fn(); } finally { this.pl = s; } }

  // ───────────── expresiones ─────────────
  expr() { return this.or(); }
  or() { let l = this.and(); while (this.is('OR')) { const p = this.t.p; this.i++; l = { k: 'bin', op: 'OR', l, r: this.and(), p }; } return l; }
  and() { let l = this.not(); while (this.is('AND')) { const p = this.t.p; this.i++; l = { k: 'bin', op: 'AND', l, r: this.not(), p }; } return l; }
  not() { if (this.is('NOT')) { const p = this.t.p; this.i++; return { k: 'not', e: this.not(), p }; } return this.cond(); }
  cond() {
    if (this.is('EXISTS') && this.peek().v === '(') {
      const p = this.t.p; this.i += 2;
      const q = this.sql(() => this.query()); this.needOp(')'); return { k: 'exists', q, p };
    }
    let l = this.addv();
    for (;;) {
      const p = this.t.p;
      if (this.acc('IS')) {
        const not = this.acc('NOT');
        if (!this.acc('NULL')) this.fail('ORA-00908', 'Después de IS va NULL o NOT NULL.');
        l = { k: 'isnull', e: l, not, p }; continue;
      }
      const not = this.is('NOT') && this.isT(this.peek(), 'LIKE', 'IN', 'BETWEEN') && !!++this.i;
      if (this.acc('LIKE')) {
        const pat = this.addv(); let esc = null; if (this.acc('ESCAPE')) esc = this.addv();
        l = { k: 'like', e: l, pat, esc, not, p }; continue;
      }
      if (this.acc('BETWEEN')) {
        const lo = this.addv(); this.need('AND', 'ORA-00905', 'BETWEEN se escribe: valor BETWEEN mínimo AND máximo.');
        l = { k: 'between', e: l, lo, hi: this.addv(), not, p }; continue;
      }
      if (this.acc('IN')) {
        this.needOp('(', 'ORA-00906', 'Después de IN va un paréntesis: IN (valor1, valor2) o IN (SELECT …).');
        if (this.is('SELECT', 'WITH')) { const q = this.sql(() => this.query()); this.needOp(')'); l = { k: 'in', e: l, q, not, p }; }
        else { const list = []; do list.push(this.expr()); while (this.accOp(',')); this.needOp(')'); l = { k: 'in', e: l, list, not, p }; }
        continue;
      }
      if (this.t.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(this.t.v)) {
        const op = this.t.v; this.i++;
        if (this.isOp('=')) this.fail('ORA-00936', 'En SQL y PL/SQL la igualdad es un solo =.');
        if (this.is('ANY', 'SOME', 'ALL') && this.peek().v === '(') {
          const all = this.t.u === 'ALL'; this.i += 2;
          if (this.is('SELECT', 'WITH')) { const q = this.sql(() => this.query()); this.needOp(')'); l = { k: 'quant', op, l, q, all, p }; }
          else { const list = []; do list.push(this.expr()); while (this.accOp(',')); this.needOp(')'); l = { k: 'quant', op, l, list, all, p }; }
          continue;
        }
        l = { k: 'bin', op, l, r: this.addv(), p }; continue;
      }
      return l;
    }
  }
  addv() {
    let l = this.mul();
    while (this.t.t === 'op' && ['+', '-', '||'].includes(this.t.v)) { const { v: op, p } = this.t; this.i++; l = { k: 'bin', op, l, r: this.mul(), p }; }
    return l;
  }
  mul() {
    let l = this.pow();
    for (;;) {
      const { v: op, p } = this.t;
      if (this.t.t === 'op' && (op === '*' || op === '/')) { this.i++; l = { k: 'bin', op, l, r: this.pow(), p }; }
      else if (this.pl && this.is('MOD')) { this.i++; l = { k: 'call', name: ['MOD'], args: [{ e: l }, { e: this.pow() }], p }; }
      else return l;
    }
  }
  pow() { const l = this.unary(); if (this.isOp('**')) { const p = this.t.p; this.i++; return { k: 'call', name: ['POWER'], args: [{ e: l }, { e: this.pow() }], p }; } return l; }
  unary() {
    const p = this.t.p;
    if (this.accOp('-')) return { k: 'neg', e: this.unary(), p };
    if (this.accOp('+')) return this.unary();
    return this.prim();
  }
  prim() {
    const t = this.t, p = t.p;
    if (t.t === 'num') { this.i++; return { k: 'num', v: t.v, p }; }
    if (t.t === 'str') { this.i++; return { k: 'str', v: t.v, p }; }
    if (t.t === 'bind') {
      this.i++; const path = [t.u];
      if (this.accOp('.')) { if (this.t.t !== 'id') this.fail('ORA-01747'); path.push(this.t.u); this.i++; }
      return { k: 'bind', path, p };
    }
    if (this.accOp('(')) {
      if (this.is('SELECT', 'WITH')) { const q = this.sql(() => this.query()); this.needOp(')'); return { k: 'sub', q, p }; }
      if (this.isOp('(')) {
        const s = this.i;
        let k = 0; while (this.peek(k).v === '(' && this.peek(k).t === 'op') k++;
        if (this.isT(this.peek(k), 'SELECT')) {
          try { const q = this.sql(() => this.query()); this.needOp(')'); return { k: 'sub', q, p }; } catch { this.i = s; }
        }
      }
      const e = this.expr();
      if (this.isOp(',')) { const items = [e]; while (this.accOp(',')) items.push(this.expr()); this.needOp(')'); return { k: 'tuple', items, p }; }
      this.needOp(')');
      return { ...e, paren: true };
    }
    if (t.t !== 'id') { this.expecting = 'una expresión'; this.fail('ORA-00936'); }
    if (!t.q) {
      const nx = this.peek();
      switch (t.u) {
        case 'NULL': this.i++; return { k: 'null', p };
        case 'TRUE': case 'FALSE': if (this.pl) { this.i++; return { k: 'bool', v: t.u === 'TRUE', p }; } break;
        case 'DATE': if (nx.t === 'str') { this.i += 2; return { k: 'date', v: nx.v, p }; } break;
        case 'TIMESTAMP': if (nx.t === 'str') { this.i += 2; return { k: 'ts', v: nx.v, p }; } break;
        case 'INTERVAL': if (nx.t === 'str') {
          this.i += 2; const unit = this.t.u; this.i++; if (this.accOp('(')) { this.i++; this.needOp(')'); }
          return { k: 'interval', v: nx.v, unit, p };
        } break;
        case 'CASE': return this.caseExpr();
        case 'SELECT': this.fail('ORA-00936', 'Una subconsulta tiene que ir entre paréntesis: (SELECT …).'); break;
        case 'CAST': if (nx.v === '(') { this.i += 2; const e = this.expr(); this.need('AS'); const type = this.type(); this.needOp(')'); return { k: 'cast', e, type, p }; } break;
        case 'EXTRACT': if (nx.v === '(') { this.i += 2; const field = this.t.u; this.i++; this.need('FROM', 'ORA-00923', 'EXTRACT se escribe: EXTRACT(MONTH FROM fecha).'); const e = this.expr(); this.needOp(')'); return { k: 'extract', field, e, p }; } break;
        case 'TRIM': if (nx.v === '(' && (this.isT(this.peek(2), 'LEADING', 'TRAILING', 'BOTH') || this.isT(this.peek(3), 'FROM'))) {
          this.i += 2; let side = 'BOTH', ch = null; if (this.is('LEADING', 'TRAILING', 'BOTH')) { side = this.t.u; this.i++; }
          if (!this.is('FROM')) ch = this.expr(); this.need('FROM'); const e = this.expr(); this.needOp(')');
          return { k: 'call', name: [{ LEADING: 'LTRIM', TRAILING: 'RTRIM', BOTH: 'TRIM' }[side]], args: ch ? [{ e }, { e: ch }] : [{ e }], p };
        } break;
      }
      if (RES.has(t.u) && !['USER', 'SYSDATE', 'ROWNUM', 'ROWID', 'LEVEL', 'UID', 'CHAR', 'DATE'].includes(t.u)) {
        if (this.pl) { this.expecting = 'una expresión'; this.fail(); }
        if (nx.v !== '.' ) this.fail('ORA-00936', nx.t === 'op' && ['=', '<', '>', ',', ')'].includes(nx.v) ? `${t.u} es una palabra reservada: no puede ser el nombre de una columna.` : undefined);
      }
    }
    const path = [t.u]; this.i++;
    while (this.isOp('.') && (this.peek().t === 'id' || this.peek().v === '*')) {
      if (this.peek().v === '*') break;
      this.i++; path.push(this.t.u); this.i++;
    }
    let e;
    if (this.isOp('%') && this.peek().t === 'id') { this.i++; const attr = this.t.u; this.i++; return { k: 'attr', path, attr, p }; }
    if (this.isOp('(')) {
      if (this.peek().v === '+' && this.peek(2).v === ')') throw unsupported('la unión externa antigua con (+)', this.t.p, 'Usa la forma estándar, que es la que veis en clase: LEFT JOIN … ON …');
      e = this.callArgs({ k: 'call', name: path, p });
    } else e = { k: 'col', path, p };
    while (this.isOp('.') && this.peek().t === 'id') { this.i++; const f = this.t.u; this.i++; e = { k: 'field', e, name: f, p }; if (this.isOp('(')) e = this.callArgs({ k: 'index', e, p }); }
    return e;
  }
  callArgs(n) {
    this.needOp('('); n.args = [];
    if (this.isOp('*') && this.peek().v === ')') { this.i += 2; n.star = true; }
    else if (!this.accOp(')')) {
      if (this.acc('DISTINCT', 'UNIQUE')) n.distinct = true; else this.acc('ALL');
      do {
        let nm = null;
        if (this.t.t === 'id' && this.peek().v === '=>') { nm = this.t.u; this.i += 2; }
        n.args.push({ name: nm, e: this.is('SELECT') ? this.fail('ORA-00936', 'Una subconsulta como argumento necesita su propio paréntesis.') : this.expr() });
      } while (this.accOp(','));
      this.needOp(')');
    }
    if (this.seq('WITHIN', 'GROUP')) { this.needOp('('); this.need('ORDER'); this.need('BY'); n.within = this.orderItems(); this.needOp(')'); }
    if (this.is('OVER') && this.peek().v === '(') throw unsupported('las funciones analíticas (OVER)', this.t.p, 'No entran en los ejercicios de tus exámenes: usa GROUP BY con subconsultas.');
    return n;
  }
  caseExpr() {
    const p = this.t.p; this.i++;
    const subj = this.is('WHEN') ? null : this.expr(), whens = [];
    while (this.acc('WHEN')) { const c = this.expr(); this.need('THEN'); whens.push([c, this.expr()]); }
    if (!whens.length) this.fail('ORA-00905');
    const els = this.acc('ELSE') ? this.expr() : null;
    this.need('END', 'ORA-00905', 'El CASE se cierra con END.');
    return { k: 'case', subj, whens, els, p };
  }

  // ───────────── consultas ─────────────
  query(top = false) {
    const p = this.t.p, w = [];
    if (this.acc('WITH')) do {
      const name = this.ident(); const cols = this.isOp('(') ? this.idList() : null;
      this.need('AS'); this.needOp('('); const q = this.query(); this.needOp(')'); w.push({ name, cols, q });
    } while (this.accOp(','));
    const body = this.setExpr(); const q = { k: 'query', with: w, body, p };
    if (this.acc('ORDER')) { this.need('BY', 'ORA-00924'); q.order = this.orderItems(); }
    if (this.acc('OFFSET')) { q.offset = this.expr(); this.acc('ROWS', 'ROW'); }
    if (this.acc('FETCH')) {
      if (!this.acc('FIRST', 'NEXT')) this.fail('ORA-00905');
      q.fetch = this.is('ROW', 'ROWS') ? { k: 'num', v: 1 } : this.addv(); if (this.acc('PERCENT')) throw unsupported('FETCH … PERCENT', this.t.p);
      if (!this.acc('ROWS', 'ROW')) this.fail('ORA-00905');
      if (this.acc('WITH')) { this.need('TIES'); q.ties = true; } else this.need('ONLY');
    }
    if (this.is('LIMIT')) this.fail('ORA-00933', 'LIMIT es de MySQL/PostgreSQL. En Oracle: FETCH FIRST n ROWS ONLY.');
    if (this.acc('FOR')) {
      this.need('UPDATE'); q.forUpdate = true;
      if (this.acc('OF')) do { this.ident(); if (this.accOp('.')) this.ident(); } while (this.accOp(','));
      this.acc('NOWAIT');
    }
    return q;
  }
  setExpr() {
    let l = this.setTerm();
    while (this.is('UNION', 'INTERSECT', 'MINUS', 'EXCEPT')) {
      const p = this.t.p; let op = this.t.u; this.i++; if (op === 'EXCEPT') op = 'MINUS';
      const all = this.acc('ALL'); l = { k: 'setop', op, all, l, r: this.setTerm(), p };
    }
    return l;
  }
  setTerm() {
    if (this.accOp('(')) { const q = this.query(); this.needOp(')'); return q.with.length || q.order || q.fetch ? { k: 'subq', q } : q.body; }
    return this.select();
  }
  select() {
    const p = this.t.p; this.need('SELECT', 'ORA-00928');
    const s = { k: 'select', items: [], p, distinct: this.acc('DISTINCT', 'UNIQUE') };
    if (!s.distinct) this.acc('ALL');
    do {
      if (this.is('FROM')) this.fail('ORA-00936', 'Sobra una coma justo antes del FROM.');
      if (this.isOp('*')) { s.items.push({ star: true, p: this.t.p }); this.i++; continue; }
      if (this.t.t === 'id' && this.peek().v === '.' && this.peek(2).v === '*') { s.items.push({ star: true, tbl: this.t.u, p: this.t.p }); this.i += 3; continue; }
      const st = this.t.p, e = this.expr(); let alias = null;
      const end = this.toks[this.i - 1].e;
      if (this.acc('AS')) { alias = this.t.t === 'str' ? this.fail('ORA-00923', 'Un alias con espacios va entre comillas DOBLES: AS "Mi alias". Las simples son para textos.') : this.ident('ORA-00923', ' ni alias'); }
      else if (this.t.t === 'id' && (this.t.q || !NOALIAS.has(this.t.u)) && !this.is('INTO', 'BULK')) { alias = this.t.u; this.i++; }
      else if (this.t.t === 'str') this.fail('ORA-00923', 'Un alias con espacios va entre comillas DOBLES: "Mi alias". Las simples son para textos.');
      s.items.push({ e, alias, src: this.src.slice(st, end), p: st });
    } while (this.accOp(','));
    if (this.is('BULK', 'INTO')) {
      if (this.acc('BULK')) { this.need('COLLECT'); s.bulk = true; }
      s.intoP = this.t.p; this.need('INTO'); s.into = this.targets();
    }
    this.need('FROM', 'ORA-00923', this.t.t === 'eof' ? 'Falta el FROM. Si solo quieres evaluar una expresión, usa FROM DUAL.' : undefined);
    s.from = []; do s.from.push(this.fromItem()); while (this.accOp(','));
    if (this.acc('WHERE')) s.where = this.expr();
    if (this.is('CONNECT', 'START')) throw unsupported('las consultas jerárquicas (CONNECT BY)', this.t.p);
    for (let k = 0; k < 2; k++) {
      if (this.acc('GROUP')) {
        this.need('BY', 'ORA-00924'); s.group = [];
        if (this.is('ROLLUP', 'CUBE', 'GROUPING')) throw unsupported('ROLLUP / CUBE', this.t.p);
        do s.group.push(this.expr()); while (this.accOp(','));
        s.group = s.group.flatMap((g) => (g.k === 'tuple' ? g.items : [g]));
      }
      if (this.acc('HAVING')) s.having = this.expr();
    }
    if (this.is('WHERE') ) this.fail('ORA-00933', s.where ? 'Ya hay un WHERE. Une las condiciones con AND.' : 'El WHERE va antes del GROUP BY.');
    return s;
  }
  targets() { const l = []; do l.push(this.prim()); while (this.accOp(',')); return l; }
  orderItems() {
    const l = [];
    do {
      const e = this.expr(); let desc = false, nulls = null;
      if (this.acc('DESC')) desc = true; else this.acc('ASC');
      if (this.acc('NULLS')) { nulls = this.t.u; if (!this.acc('FIRST', 'LAST')) this.fail('ORA-00905'); }
      l.push({ e, desc, nulls });
    } while (this.accOp(','));
    return l;
  }
  fromItem() {
    let l = this.fromPrim();
    for (;;) {
      const p = this.t.p; let type = 'INNER', natural = false;
      if (this.seq('CROSS', 'JOIN')) { l = { k: 'join', type: 'CROSS', l, r: this.fromPrim(), p }; continue; }
      if (this.is('NATURAL')) { natural = true; this.i++; }
      if (this.is('LEFT', 'RIGHT', 'FULL')) {
        type = this.t.u; this.i++;
        if (this.is('NATURAL')) this.fail('ORA-00905', 'El orden correcto es NATURAL LEFT JOIN, con NATURAL delante.');
        this.acc('OUTER'); this.need('JOIN');
      }
      else if (this.acc('INNER')) this.need('JOIN');
      else if (!this.acc('JOIN')) { if (natural) this.fail('ORA-00905'); return l; }
      const n = { k: 'join', type, natural, l, r: this.fromPrim(), p };
      if (!natural) {
        if (!this.is('ON', 'USING') && this.is('JOIN', 'LEFT', 'RIGHT', 'INNER', 'FULL', 'NATURAL')) { // a JOIN (b JOIN c ON..) ON..
          const sv = n.r; n.r = this.joinTail(sv);
        }
        if (this.acc('ON')) n.on = this.expr();
        else if (this.acc('USING')) n.using = this.idList();
        else this.fail('ORA-00905', 'Después de JOIN tabla falta la condición: ON a.col = b.col (o USING (col)).');
      }
      l = n;
    }
  }
  joinTail(l) {
    const p = this.t.p; let type = 'INNER';
    if (this.is('LEFT', 'RIGHT', 'FULL')) { type = this.t.u; this.i++; this.acc('OUTER'); } else this.acc('INNER');
    this.need('JOIN'); const n = { k: 'join', type, l, r: this.fromPrim(), p };
    if (this.acc('ON')) n.on = this.expr(); else n.using = (this.need('USING'), this.idList());
    return n;
  }
  fromPrim() {
    const p = this.t.p; let n;
    if (this.accOp('(')) {
      let k = 0; while (this.peek(k).v === '(') k++;
      if (this.isT(this.peek(k), 'SELECT', 'WITH')) { n = { k: 'subt', q: this.query(), p }; this.needOp(')'); }
      else { const j = this.fromItem(); this.needOp(')'); return j; }
    } else n = { k: 'table', name: this.name('ORA-00903'), p };
    if (this.is('AS')) this.fail('ORA-00933', 'En Oracle el alias de una tabla va SIN «AS»: FROM Taxi t. (AS solo vale para columnas.)');
    if (this.t.t === 'id' && (this.t.q || !NOALIAS.has(this.t.u))) { n.alias = this.t.u; this.i++; }
    return n;
  }

  // ───────────── DML ─────────────
  insert() {
    const p = this.t.p; this.i++;
    if (this.is('ALL', 'FIRST')) throw unsupported('INSERT ALL', this.t.p);
    this.need('INTO', 'ORA-00925'); const s = { k: 'insert', p, tp: this.t.p, table: this.name() };
    if (this.t.t === 'id' && !this.is('VALUES', 'SELECT', 'WITH', 'DEFAULT')) { s.alias = this.t.u; this.i++; }
    if (this.isOp('(') && !this.isT(this.peek(), 'SELECT', 'WITH')) {
      this.i++; s.cols = []; s.colp = [];
      do { s.colp.push(this.t.p); let c = this.ident(); if (this.accOp('.')) c = this.ident(); s.cols.push(c); } while (this.accOp(',')); this.needOp(')', 'ORA-00917');
    }
    if (this.acc('VALUES')) {
      if (!this.isOp('(')) { if (this.pl) { s.rec = this.expr(); return this.returning(s); } this.fail('ORA-00906'); }
      this.i++; s.values = []; s.valp = [];
      do { s.valp.push(this.t.p); if (this.acc('DEFAULT')) s.values.push({ k: 'default' }); else s.values.push(this.expr()); } while (this.accOp(','));
      this.needOp(')', 'ORA-00917', 'Falta una coma entre valores o el «)» final.');
      if (this.isOp(',')) this.fail('ORA-00933', 'En el Oracle de clase no se pueden insertar varias filas con un solo VALUES. Escribe un INSERT por fila.');
    } else if (this.is('SELECT', 'WITH') || this.isOp('(')) s.q = this.query();
    else this.fail('ORA-00926');
    return this.returning(s);
  }
  returning(s) {
    if (this.acc('RETURNING', 'RETURN')) {
      s.ret = []; do s.ret.push(this.expr()); while (this.accOp(','));
      if (this.acc('BULK')) { this.need('COLLECT'); s.retBulk = true; }
      this.need('INTO', 'ORA-00925'); s.retInto = this.targets();
    }
    return s;
  }
  whereDml(s) {
    if (this.acc('WHERE')) { if (this.seq('CURRENT', 'OF')) s.currentOf = this.ident(); else s.where = this.expr(); }
    return this.returning(s);
  }
  update() {
    const p = this.t.p; this.i++; const s = { k: 'update', p, tp: this.t.p, table: this.name(), sets: [] };
    if (this.t.t === 'id' && !this.is('SET')) { if (this.is('AS')) this.fail('ORA-00971', 'En Oracle el alias de tabla va sin AS.'); s.alias = this.t.u; this.i++; }
    this.need('SET', 'ORA-00971');
    do {
      if (this.isOp('(')) {
        const cp = this.t.p, cols = this.idList(); this.needOp('=', 'ORA-00927'); this.needOp('(');
        const q = this.query(); this.needOp(')'); s.sets.push({ cols, q, p: cp });
      } else {
        const cp = this.t.p; let c = this.ident('ORA-00904'); if (this.accOp('.')) c = this.ident('ORA-00904');
        if (this.isOp(':=')) this.fail('ORA-00927', 'En un UPDATE se asigna con =, no con :=.');
        this.needOp('=', 'ORA-00927'); s.sets.push({ cols: [c], e: this.acc('DEFAULT') ? { k: 'default' } : this.expr(), p: cp });
      }
    } while (this.accOp(','));
    if (this.is('AND')) this.fail('ORA-00933', 'Para cambiar varias columnas sepáralas con comas, no con AND.');
    return this.whereDml(s);
  }
  del() {
    const p = this.t.p; this.i++;
    if (this.isOp('*')) this.fail('ORA-00903', 'DELETE no lleva «*»: DELETE FROM tabla WHERE …');
    this.acc('FROM'); const s = { k: 'delete', p, tp: this.t.p, table: this.name() };
    if (this.t.t === 'id' && !this.is('WHERE', 'RETURNING')) { if (NOALIAS.has(this.t.u)) this.fail('ORA-00933'); s.alias = this.t.u; this.i++; }
    return this.whereDml(s);
  }
  txn() { // COMMIT / ROLLBACK / SAVEPOINT / SET CONSTRAINTS | TRANSACTION
    const p = this.t.p;
    if (this.acc('COMMIT')) { this.acc('WORK'); return { k: 'commit', p }; }
    if (this.acc('ROLLBACK')) { this.acc('WORK'); if (this.acc('TO')) { this.acc('SAVEPOINT'); return { k: 'rollback', to: this.ident(), p }; } return { k: 'rollback', p }; }
    if (this.acc('SAVEPOINT')) return { k: 'savepoint', name: this.ident(), p };
    this.need('SET');
    if (this.acc('TRANSACTION')) { while (this.t.t !== 'eof' && !this.isOp(';')) this.i++; return { k: 'noop', msg: 'Transacción definida.', p }; }
    if (!this.acc('CONSTRAINTS', 'CONSTRAINT')) this.fail('ORA-00922');
    let names = null; if (!this.acc('ALL')) { names = []; do names.push(this.name('ORA-00904')); while (this.accOp(',')); }
    if (!this.acc('DEFERRED', 'IMMEDIATE')) this.fail('ORA-00905', 'Va DEFERRED o IMMEDIATE.');
    return { k: 'setcons', names, deferred: this.last === 'DEFERRED', p };
  }
  dml() {
    if (this.is('SELECT', 'WITH') || this.isOp('(')) return this.query(true);
    if (this.is('INSERT')) return this.insert();
    if (this.is('UPDATE')) return this.update();
    if (this.is('DELETE')) return this.del();
    if (this.is('MERGE')) throw unsupported('MERGE', this.t.p, 'Hazlo con un UPDATE y, si SQL%ROWCOUNT = 0, un INSERT.');
    return null;
  }

  // ───────────── tipos y DDL ─────────────
  type(param = false) {
    const t = this.t, p = t.p; if (t.t !== 'id') this.fail('ORA-00902');
    const len = (req, d) => {
      if (param && this.isOp('(')) this.fail('ORA-00907', 'En los parámetros (y en el RETURN) el tipo va SIN longitud: VARCHAR2, NUMBER, CHAR… o tabla.columna%TYPE.');
      if (this.accOp('(')) { const v = this.t.v; if (this.t.t !== 'num') this.fail('ORA-00906'); this.i++; this.acc('BYTE', 'CHAR'); this.needOp(')'); return v; }
      if (req && !param) { this.expecting = '«(»'; this.fail('ORA-00906'); } return d;
    };
    if (this.peek().v !== '.' && this.peek().v !== '%') {
      this.i++;
      switch (t.u) {
        case 'VARCHAR2': case 'VARCHAR': case 'NVARCHAR2': case 'STRING': return { t: 'VARCHAR2', n: len(true, param ? 32767 : undefined) };
        case 'CHAR': case 'CHARACTER': case 'NCHAR': return { t: 'CHAR', n: len(false, param ? undefined : 1) };
        case 'NUMBER': case 'DECIMAL': case 'NUMERIC': case 'DEC': {
          let pr, sc; if (param) len(false);
          if (this.accOp('(')) { pr = this.isOp('*') ? 38 : this.t.v; this.i++; sc = 0; if (this.accOp(',')) { const ng = this.accOp('-'); sc = ng ? -this.t.v : this.t.v; this.i++; } this.needOp(')'); }
          else if (t.u !== 'NUMBER') { pr = 38; sc = 0; }
          return { t: 'NUMBER', p: pr, s: sc };
        }
        case 'INTEGER': case 'INT': case 'SMALLINT': return { t: 'NUMBER', p: 38, s: 0, lbl: 'INTEGER' };
        case 'PLS_INTEGER': case 'BINARY_INTEGER': case 'SIMPLE_INTEGER': if (this.pl) return { t: 'NUMBER', p: 10, s: 0 }; break;
        case 'NATURAL': case 'POSITIVE': if (this.pl) return { t: 'NUMBER', p: 10, s: 0 }; break;
        case 'FLOAT': case 'REAL': case 'BINARY_FLOAT': case 'BINARY_DOUBLE': len(false); return { t: 'NUMBER', lbl: 'FLOAT' };
        case 'DOUBLE': this.need('PRECISION'); return { t: 'NUMBER', lbl: 'FLOAT' };
        case 'DATE': return { t: 'DATE' };
        case 'TIMESTAMP': len(false); if (this.acc('WITH')) { this.acc('LOCAL'); this.need('TIME'); this.need('ZONE'); } return { t: 'TIMESTAMP' };
        case 'CLOB': case 'NCLOB': case 'LONG': return { t: 'CLOB' };
        case 'BOOLEAN': if (this.pl) return { t: 'BOOLEAN' }; break;
        case 'SYS_REFCURSOR': throw unsupported('SYS_REFCURSOR', p);
      }
      if (this.pl) return { t: 'NAMED', name: t.u, p };
      throw err('ORA-00902', [], p, { TEXT: 'TEXT no existe en Oracle. Usa VARCHAR2(n) o CLOB.', DATETIME: 'En Oracle es DATE (ya incluye la hora).', BOOLEAN: 'En las tablas de Oracle no hay BOOLEAN (en las versiones habituales). Usa CHAR(1) o NUMBER(1) con un CHECK.', TIME: 'En Oracle no hay TIME: usa DATE, que incluye la hora.' }[t.u] ?? `«${t.v}» no es un tipo de Oracle. Los habituales: VARCHAR2(n), CHAR(n), NUMBER(p,s), DATE.`);
    }
    const path = []; do { path.push(this.t.u); this.i++; } while (this.accOp('.'));
    this.needOp('%'); const a = this.t.u;
    if (!this.acc('TYPE', 'ROWTYPE')) this.fail('ORA-00902', 'Después de % va TYPE o ROWTYPE.');
    if (!this.pl) throw err('ORA-00902', [], p, '%TYPE y %ROWTYPE solo se pueden usar en PL/SQL, no al crear tablas.');
    return { t: 'REF', path, a, p };
  }
  consState(c) {
    for (;;) {
      if (this.seq('NOT', 'DEFERRABLE')) c.deferrable = false;
      else if (this.acc('DEFERRABLE')) c.deferrable = true;
      else if (this.acc('INITIALLY')) { if (!this.acc('DEFERRED', 'IMMEDIATE')) this.fail('ORA-00905'); c.deferred = this.last === 'DEFERRED'; if (c.deferred && c.deferrable === undefined) c.deferrable = true; }
      else if (this.acc('ENABLE')) c.enabled = true; else if (this.acc('DISABLE')) c.enabled = false;
      else if (this.acc('VALIDATE', 'NOVALIDATE')) c.novalidate = this.last === 'NOVALIDATE';
      else return c;
    }
  }
  references(c) {
    c.type = 'R'; c.ref = this.name(); if (this.isOp('(')) c.refCols = this.idList();
    while (this.acc('ON')) {
      if (this.is('UPDATE')) this.fail('ORA-00905', 'Oracle no tiene ON UPDATE. Es SQL estándar (y en el examen de papel es válido), pero en Oracle solo existe ON DELETE CASCADE / ON DELETE SET NULL. La actualización en cascada se hace con un disparador.');
      this.need('DELETE');
      if (this.acc('CASCADE')) c.onDelete = 'CASCADE'; else if (this.acc('SET')) { this.need('NULL', 'ORA-00905', 'Oracle solo admite ON DELETE SET NULL.'); c.onDelete = 'SET NULL'; }
      else this.fail('ORA-00905', 'Oracle solo admite ON DELETE CASCADE y ON DELETE SET NULL. Si no pones nada, el borrado se rechaza (NO ACTION).');
    }
    return c;
  }
  colCons(col, list) {
    for (;;) {
      const p = this.t.p; let name = null, had = false; if (this.acc('CONSTRAINT')) { name = this.ident('ORA-02250'); had = true; }
      let c = null;
      if (this.seq('NOT', 'NULL')) { c = { type: 'C', nn: true, cols: [col.name] }; col.notNull = true; }
      else if (this.acc('NULL')) { col.nullable = true; continue; }
      else if (this.seq('PRIMARY', 'KEY')) c = { type: 'P', cols: [col.name] };
      else if (this.acc('UNIQUE')) c = { type: 'U', cols: [col.name] };
      else if (this.acc('CHECK')) { this.needOp('('); const s = this.t.p, e = this.expr(); c = { type: 'C', cond: e, text: this.src.slice(s, this.t.p).trim(), cols: [col.name], inline: true }; this.needOp(')'); }
      else if (this.acc('REFERENCES')) c = this.references({ cols: [col.name] });
      else if (this.is('FOREIGN')) this.fail('ORA-00907', 'En la propia columna se escribe directamente REFERENCES tabla(col). FOREIGN KEY (col) REFERENCES … va aparte, separado por coma.');
      else if (had) this.fail('ORA-00904', 'Después de CONSTRAINT nombre va el tipo: NOT NULL, PRIMARY KEY, UNIQUE, CHECK (…) o REFERENCES …');
      else return;
      c.name = name; c.p = p; list.push(this.consState(c));
    }
  }
  tableCons() {
    const p = this.t.p; let name = null; if (this.acc('CONSTRAINT')) name = this.ident('ORA-02250'); let c;
    if (this.seq('PRIMARY', 'KEY')) c = { type: 'P', cols: this.idList() };
    else if (this.acc('UNIQUE')) c = { type: 'U', cols: this.idList() };
    else if (this.acc('CHECK')) { this.needOp('('); const s = this.t.p, e = this.expr(); c = { type: 'C', cond: e, text: this.src.slice(s, this.t.p).trim() }; this.needOp(')'); }
    else if (this.seq('FOREIGN', 'KEY')) { const cols = this.idList(); this.need('REFERENCES'); c = this.references({ cols }); }
    else this.fail('ORA-00904', 'Aquí se esperaba PRIMARY KEY, UNIQUE, CHECK o FOREIGN KEY.');
    c.name = name; c.p = p; return this.consState(c);
  }
  isTableCons() { return this.is('CONSTRAINT') || (this.is('PRIMARY', 'FOREIGN') && this.isT(this.peek(), 'KEY')) || (this.is('UNIQUE', 'CHECK') && this.peek().v === '('); }
  colDef(cons, modify) {
    const c = { p: this.t.p, name: this.ident('ORA-00904') };
    if (!modify || !(this.is('NOT', 'NULL', 'DEFAULT', 'CONSTRAINT', 'CHECK', 'UNIQUE', 'PRIMARY', 'REFERENCES') || this.isOp(')') || this.isOp(',') || this.t.t === 'eof')) c.type = this.type();
    if (this.is('AUTO_INCREMENT')) this.fail('ORA-00907', 'AUTO_INCREMENT es de MySQL. En Oracle usa una secuencia o GENERATED AS IDENTITY.');
    if (this.acc('GENERATED')) { c.always = !this.acc('BY'); if (c.always) this.acc('ALWAYS'); else { this.need('DEFAULT'); if (this.acc('ON')) this.need('NULL'); } this.need('AS'); if (!this.acc('IDENTITY')) throw unsupported('las columnas virtuales', this.t.p); if (this.accOp('(')) { while (!this.isOp(')') && this.t.t !== 'eof') this.i++; this.needOp(')'); } c.identity = true; c.notNull = true; }
    if (this.acc('DEFAULT')) { if (this.acc('ON')) this.need('NULL'); const s = this.t.p; c.def = this.addv(); c.defText = this.src.slice(s, this.t.p).trim(); }
    this.colCons(c, cons);
    if (this.is('DEFAULT')) this.fail('ORA-00907', 'DEFAULT va antes de las restricciones: columna tipo DEFAULT valor NOT NULL.');
    return c;
  }
  createTable(p) {
    const s = { k: 'createTable', np: this.t.p, name: this.name(), cols: [], cons: [], p };
    if (this.acc('AS')) { s.q = this.query(); return s; }
    this.needOp('(');
    const names = []; let only = true;
    do {
      if (this.isOp(')')) this.fail('ORA-00904', 'Sobra la coma de antes del «)».', this.t, ['']);
      if (this.isTableCons()) s.cons.push(this.tableCons());
      else if (this.t.t === 'id' && (this.peek().v === ',' || this.peek().v === ')')) { names.push(this.ident()); }
      else { s.cols.push(this.colDef(s.cons)); only = false; }
    } while (this.accOp(','));
    this.needOp(')', 'ORA-00907', this.t.t === 'id' ? `Puede que falte una coma antes de ${this.sym()}.` : undefined);
    if (this.is('AS') && only) { this.i++; s.q = this.query(); s.qcols = names; return s; }
    if (names.length) throw err('ORA-02263', [], p, `Falta el tipo de dato de la columna ${names[0]}.`);
    while (this.is('TABLESPACE', 'PCTFREE', 'STORAGE', 'ORGANIZATION', 'LOGGING', 'NOLOGGING')) { this.i += 2; if (this.isOp('(')) { while (!this.accOp(')')) this.i++; } }
    return s;
  }
  alterTable(p) {
    const s = { k: 'alterTable', np: this.t.p, name: this.name(), acts: [], p };
    for (;;) {
      if (this.acc('ADD')) {
        const paren = this.accOp('('); if (!paren) this.acc('COLUMN') && this.fail('ORA-00904', 'En Oracle es ALTER TABLE t ADD columna tipo, sin la palabra COLUMN.', this.toks[this.i - 1], ['"COLUMN"']);
        do { if (this.isTableCons()) s.acts.push({ a: 'addCons', c: this.tableCons() }); else { const cons = []; s.acts.push({ a: 'addCol', col: this.colDef(cons), cons }); } } while (paren && this.accOp(','));
        if (paren) this.needOp(')');
      } else if (this.acc('MODIFY')) {
        if (this.acc('CONSTRAINT')) { const n = this.ident(); s.acts.push({ a: 'modCons', name: n, st: this.consState({}) }); }
        else { const paren = this.accOp('('); do { const cons = []; s.acts.push({ a: 'modCol', col: this.colDef(cons, true), cons }); } while (paren && this.accOp(',')); if (paren) this.needOp(')'); }
      } else if (this.acc('DROP')) {
        if (this.acc('COLUMN')) { const n = this.ident(); s.acts.push({ a: 'dropCol', names: [n], cascade: this.seq('CASCADE', 'CONSTRAINTS') }); }
        else if (this.isOp('(')) { const n = this.idList(); s.acts.push({ a: 'dropCol', names: n, cascade: this.seq('CASCADE', 'CONSTRAINTS') }); }
        else s.acts.push({ a: 'dropCons', ...this.consRef(), cascade: this.acc('CASCADE') });
      } else if (this.acc('ENABLE', 'DISABLE')) {
        const en = this.last === 'ENABLE';
        if (this.seq('ALL', 'TRIGGERS')) s.acts.push({ a: 'allTrg', en });
        else { const nov = this.acc('NOVALIDATE'); this.acc('VALIDATE'); s.acts.push({ a: 'setCons', en, nov, ...this.consRef(), cascade: this.acc('CASCADE') }); }
      } else if (this.acc('RENAME')) {
        if (this.acc('TO')) s.acts.push({ a: 'rename', to: this.ident() });
        else if (this.acc('COLUMN')) { const f = this.ident(); this.need('TO'); s.acts.push({ a: 'renCol', from: f, to: this.ident() }); }
        else { this.need('CONSTRAINT'); const f = this.ident(); this.need('TO'); s.acts.push({ a: 'renCons', from: f, to: this.ident() }); }
      } else break;
    }
    if (!s.acts.length) this.fail(this.is('ALTER') ? 'ORA-01735' : 'ORA-00905', 'Las opciones son ADD, MODIFY, DROP, RENAME, ENABLE y DISABLE.');
    return s;
  }
  consRef() {
    const p = this.t.p;
    if (this.acc('CONSTRAINT')) return { name: this.ident('ORA-02250'), p };
    if (this.seq('PRIMARY', 'KEY')) return { pk: true, p };
    if (this.acc('UNIQUE')) return { uk: this.idList(), p };
    this.fail('ORA-00905', 'Indica CONSTRAINT nombre, PRIMARY KEY o UNIQUE (columnas).');
  }
  /** Una sentencia SQL suelta (sin PL/SQL). */
  sqlStatement() {
    const p = this.t.p, d = this.dml(); let s = d;
    if (!s) {
      if (this.is('COMMIT', 'ROLLBACK', 'SAVEPOINT', 'SET')) s = this.txn();
      else if (this.acc('CREATE')) s = this.create(p);
      else if (this.acc('DROP')) s = this.drop(p);
      else if (this.acc('ALTER')) s = this.alter(p);
      else if (this.acc('TRUNCATE')) { this.need('TABLE', 'ORA-03290'); s = { k: 'truncate', np: this.t.p, name: this.name(), p }; this.acc('CASCADE'); }
      else if (this.acc('RENAME')) { const f = this.ident(); this.need('TO'); s = { k: 'alterTable', name: f, np: p, acts: [{ a: 'rename', to: this.ident() }], p }; }
      else if (this.is('GRANT', 'REVOKE', 'COMMENT', 'ANALYZE', 'LOCK', 'PURGE')) {
        const w = this.t.u; while (this.t.t !== 'eof') this.i++;
        s = { k: 'noop', msg: w === 'COMMENT' ? 'Comentario creado.' : `${w}: aceptado, pero aquí solo hay un usuario y no tiene efecto.`, p };
      } else {
        const t = this.t; const w = t.u ?? '';
        const kws = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'DROP', 'COMMIT', 'ROLLBACK', 'BEGIN', 'DECLARE'];
        const near = w && kws.find((k) => k !== w && Math.abs(k.length - w.length) <= 1 && [...k].filter((c, i) => w.includes(c)).length >= k.length - 1);
        this.fail('ORA-00900', near ? `¿Querías escribir ${near}?` : ['IF', 'FOR', 'WHILE', 'LOOP', 'END', 'EXCEPTION', 'RETURN'].includes(w) ? `${w} es PL/SQL: tiene que ir dentro de un bloque BEGIN … END;` : 'Esto no empieza como ninguna sentencia SQL.');
      }
    }
    if (this.t.t !== 'eof') {
      if (s.k === 'createTable') this.fail('ORA-00922');
      this.fail('ORA-00933', this.is('WHERE') && s.k === 'insert' ? 'INSERT … VALUES no lleva WHERE. Si quieres cambiar una fila que ya existe, usa UPDATE.' : undefined);
    }
    return s;
  }
  create(p) {
    const rep = this.seq('OR', 'REPLACE'); const force = this.acc('FORCE') || (this.seq('NO', 'FORCE') && false);
    if (this.is('GLOBAL', 'TEMPORARY', 'PRIVATE')) throw unsupported('las tablas temporales', this.t.p);
    if (this.acc('TABLE')) { if (rep) throw err('ORA-00922', [], p, 'CREATE OR REPLACE no vale para tablas. Haz DROP TABLE antes.'); return this.createTable(p); }
    if (this.acc('VIEW')) {
      const s = { k: 'createView', rep, force, np: this.t.p, name: this.name(), p }; if (this.isOp('(')) s.cols = this.idList();
      this.need('AS'); const st = this.t.p; s.q = this.query();
      if (this.acc('WITH')) { if (this.acc('READ')) { this.need('ONLY'); s.readOnly = true; } else { s.textEnd = this.toks[this.i - 1].p; this.need('CHECK'); this.need('OPTION'); s.check = true; if (this.acc('CONSTRAINT')) this.ident(); } }
      s.text = this.src.slice(st).trim(); return s;
    }
    if (this.acc('SEQUENCE')) {
      const s = { k: 'createSeq', np: this.t.p, name: this.name(), start: undefined, inc: 1, p };
      const num = () => { const ng = this.accOp('-'); const v = this.t.v; this.i++; return ng ? -v : v; };
      for (;;) { if (this.acc('START')) { this.need('WITH'); s.start = num(); } else if (this.acc('INCREMENT')) { this.need('BY'); s.inc = num(); } else if (this.acc('MAXVALUE', 'MINVALUE', 'CACHE')) num(); else if (!this.acc('NOCACHE', 'NOCYCLE', 'CYCLE', 'NOMAXVALUE', 'NOMINVALUE', 'ORDER', 'NOORDER')) break; }
      return s;
    }
    const uniq = this.acc('UNIQUE'); this.acc('BITMAP');
    if (this.acc('INDEX')) { const s = { k: 'createIndex', uniq, np: this.t.p, name: this.name(), p }; this.need('ON', 'ORA-00969'); s.tp = this.t.p; s.table = this.name(); this.needOp('('); s.cols = []; do { const e = this.expr(); s.cols.push(e); this.acc('ASC', 'DESC'); } while (this.accOp(',')); this.needOp(')'); return s; }
    if (this.is('ASSERTION')) throw err('ORA-00901', [], this.t.p, 'CREATE ASSERTION es SQL estándar, pero Oracle no lo tiene: esa restricción se implementa con disparadores.');
    if (this.is('PACKAGE', 'TYPE', 'USER', 'ROLE', 'SYNONYM', 'PUBLIC', 'MATERIALIZED', 'DOMAIN', 'SCHEMA')) throw unsupported(`CREATE ${this.t.u}`, this.t.p);
    this.fail('ORA-00901', '¿CREATE qué? Aquí puedes crear TABLE, VIEW, TRIGGER, PROCEDURE, FUNCTION, SEQUENCE e INDEX.');
  }
  drop(p) {
    const what = this.t.u; if (!this.acc('TABLE', 'VIEW', 'TRIGGER', 'PROCEDURE', 'FUNCTION', 'SEQUENCE', 'INDEX')) this.fail('ORA-00950');
    const ie = this.seq('IF', 'EXISTS'); const s = { k: 'drop', what, ie, np: this.t.p, name: this.name(), p };
    if (this.acc('CASCADE')) { this.need('CONSTRAINTS', 'ORA-00905', 'En Oracle es CASCADE CONSTRAINTS.'); s.cascade = true; }
    this.acc('PURGE'); return s;
  }
  alter(p) {
    if (this.acc('TABLE')) return this.alterTable(p);
    if (this.acc('SESSION')) { this.need('SET'); const n = this.t.u; this.i++; this.needOp('='); const v = this.t.v; this.i++; return { k: 'alterSession', n, v, p }; }
    if (this.acc('TRIGGER', 'PROCEDURE', 'FUNCTION', 'VIEW')) {
      const what = this.last, s = { k: 'alterUnit', what, np: this.t.p, name: this.name(), p };
      if (this.acc('ENABLE', 'DISABLE')) s.act = this.last; else if (this.acc('COMPILE')) { s.act = 'COMPILE'; this.acc('DEBUG'); }
      else if (this.acc('RENAME')) { this.need('TO'); s.act = 'RENAME'; s.to = this.ident(); } else this.fail('ORA-00922'); return s;
    }
    throw unsupported(`ALTER ${this.t.u}`, this.t.p);
  }

  // ───────────── PL/SQL ─────────────
  /** CREATE TRIGGER/PROCEDURE/FUNCTION o bloque anónimo. Devuelve el AST y dónde acaba. */
  plUnit() {
    const p = this.t.p;
    if (this.acc('CREATE')) {
      const rep = this.seq('OR', 'REPLACE'); this.acc('EDITIONABLE', 'NONEDITIONABLE');
      if (this.acc('TRIGGER')) return this.trigger(rep, p);
      if (this.is('PACKAGE', 'TYPE')) throw unsupported(this.t.u === 'TYPE' ? 'CREATE TYPE' : 'los paquetes (PACKAGE)', this.t.p, 'Crea los procedimientos y funciones sueltos con CREATE PROCEDURE / CREATE FUNCTION.');
      const kind = this.t.u; this.i++; const s = { k: 'createProc', rep, kind, np: this.t.p, name: this.name('ORA-04050'), p };
      s.bodyTok = this.i; this.pl = true;
      try { s.sub = this.subprogram(kind, s.name); } catch (e) { s.sub = null; s.err = e; }
      return s;
    }
    this.pl = true; const b = this.block(true); this.needOp(';', undefined, 'El END final del bloque lleva punto y coma: END;'); return { k: 'anon', b, p };
  }
  subprogram(kind, name) {
    const s = { kind, name, params: [], p: this.t.p };
    if (this.accOp('(')) {
      do {
        const pr = { p: this.t.p, name: this.ident(), mode: 'IN' };
        if (this.acc('IN')) pr.mode = this.acc('OUT') ? 'IN OUT' : 'IN'; else if (this.acc('OUT')) pr.mode = 'OUT';
        this.acc('NOCOPY'); pr.type = this.type(true); if (this.accOp(':=') || this.acc('DEFAULT')) pr.def = this.expr(); s.params.push(pr);
      } while (this.accOp(',')); this.needOp(')');
    }
    if (kind === 'FUNCTION') { this.need('RETURN', undefined, 'Una función declara qué devuelve: FUNCTION nombre(…) RETURN tipo IS'); s.ret = this.type(true); while (this.acc('DETERMINISTIC', 'RESULT_CACHE', 'PARALLEL_ENABLE')); }
    else if (this.is('RETURN')) this.fail('', 'Un procedimiento no devuelve nada con RETURN tipo. Usa un parámetro OUT o crea una FUNCTION.');
    if (this.isOp(';')) return s;
    if (!this.acc('IS', 'AS')) { this.expecting = 'IS o AS'; this.fail(''); }
    if (this.is('DECLARE')) this.fail('', 'En procedimientos y funciones no se escribe DECLARE: las variables van directamente entre IS y BEGIN.');
    s.decls = this.decls(); s.b = this.body(); this.endName(); this.needOp(';'); return s;
  }
  endName() { if (this.t.t === 'id' && !this.isOp(';')) this.i++; }
  trigger(rep, p) {
    const s = { k: 'createTrigger', rep, np: this.t.p, name: this.name('ORA-04070'), p, events: [], old: 'OLD', new: 'NEW', enabled: true };
    if (this.acc('BEFORE', 'AFTER')) s.timing = this.last; else if (this.acc('INSTEAD')) { this.need('OF', 'ORA-00905'); s.timing = 'INSTEAD OF'; } else if (this.acc('FOR')) s.timing = 'COMPOUND'; else this.fail('ORA-04071', 'Después del nombre va BEFORE, AFTER, INSTEAD OF (o FOR si es COMPOUND TRIGGER).');
    do {
      if (this.acc('INSERT', 'DELETE')) s.events.push({ ev: this.last });
      else if (this.acc('UPDATE')) { const e = { ev: 'UPDATE' }; if (this.acc('OF')) { e.cols = []; e.colp = []; do { e.colp.push(this.t.p); e.cols.push(this.ident()); } while (this.accOp(',')); } s.events.push(e); }
      else if (this.is('LOGON', 'CREATE', 'DROP', 'ALTER', 'DDL', 'SERVERERROR', 'STARTUP')) throw unsupported('los disparadores de DDL o de sistema', this.t.p);
      else this.fail('ORA-04073', 'El evento tiene que ser INSERT, UPDATE [OF columna] o DELETE. Varios eventos se unen con OR, no con comas.');
    } while (this.acc('OR'));
    if (this.isOp(',') || this.is('AND')) this.fail('ORA-00969', 'Los eventos se unen con OR: INSERT OR UPDATE OR DELETE.');
    this.need('ON', 'ORA-00969'); s.tp = this.t.p; s.table = this.name();
    for (;;) {
      if (this.acc('REFERENCING')) { while (this.is('OLD', 'NEW', 'PARENT')) { const w = this.t.u; this.i++; this.acc('AS'); const n = this.ident(); if (w === 'OLD') s.old = n; else if (w === 'NEW') s.new = n; } }
      else if (this.is('FOR') && this.isT(this.peek(), 'EACH')) { this.i += 2; if (this.acc('ROW')) s.row = true; else if (this.is('STATEMENT')) this.fail('ORA-00905', 'En Oracle no se escribe FOR EACH STATEMENT: un disparador es de sentencia simplemente si NO pones FOR EACH ROW.'); else this.fail('ORA-00905'); }
      else if (this.acc('FOLLOWS', 'PRECEDES')) { s.follows = this.last === 'FOLLOWS' ? [] : s.follows; do { const n = this.ident(); s.follows?.push(n); } while (this.accOp(',')); }
      else if (this.acc('ENABLE')) s.enabled = true; else if (this.acc('DISABLE')) s.enabled = false;
      else if (this.is('WHEN')) { s.whenP = this.t.p; this.i++; this.needOp('(', 'ORA-00906', 'La condición del WHEN va siempre entre paréntesis: WHEN (NEW.libros <> 0).'); const a = this.t.p; s.when = this.expr(); s.whenText = this.src.slice(a, this.t.p).trim(); this.needOp(')'); }
      else break;
    }
    if (s.timing === 'INSTEAD OF') s.row = true;
    if (this.is('IS', 'AS')) this.fail('ORA-04079', 'Un disparador no lleva IS ni AS: después de la cabecera va directamente DECLARE o BEGIN.');
    s.bodyP = this.t.p;
    this.pl = true;
    try {
      if (s.timing === 'COMPOUND') s.compound = this.compound(s.name);
      else {
        if (this.is('COMPOUND')) this.fail('', 'Un COMPOUND TRIGGER empieza con FOR evento ON tabla, no con BEFORE ni AFTER.');
        if (!this.is('BEGIN', 'DECLARE')) this.fail('');
        s.b = this.block(true); this.needOp(';', undefined, 'El END final del disparador lleva punto y coma: END;');
      }
    } catch (e) { s.err = e; }
    return s;
  }
  compound(name) {
    this.need('COMPOUND'); this.need('TRIGGER'); const c = { decls: this.decls(true), secs: {} };
    while (this.is('BEFORE', 'AFTER', 'INSTEAD')) {
      const p = this.t.p, tm = this.t.u; this.i++; let lv;
      if (this.acc('STATEMENT')) lv = 'STATEMENT'; else if (this.seq('EACH', 'ROW')) lv = 'EACH ROW'; else this.fail('', 'Las secciones son BEFORE STATEMENT, BEFORE EACH ROW, AFTER EACH ROW y AFTER STATEMENT.');
      if (!this.acc('IS', 'AS')) { this.expecting = 'IS'; this.fail(''); } const decls = this.decls(), b = this.body(true);
      const hint = `La sección se cierra repitiendo su nombre: END ${tm} ${lv};`;
      this.need(tm, undefined, hint); if (lv === 'STATEMENT') this.need('STATEMENT', undefined, hint); else { this.need('EACH', undefined, hint); this.need('ROW', undefined, hint); }
      this.needOp(';'); if (c.secs[`${tm} ${lv}`]) this.fail('', `La sección ${tm} ${lv} está repetida.`); c.secs[`${tm} ${lv}`] = { decls, b, p };
    }
    if (!Object.keys(c.secs).length) this.fail('', 'Un COMPOUND TRIGGER necesita al menos una sección (BEFORE STATEMENT IS BEGIN … END BEFORE STATEMENT;).');
    this.need('END'); this.endName(); this.needOp(';'); return c;
  }
  /** [<<lbl>>] [DECLARE decls] BEGIN … END [lbl]  (sin el «;») */
  block(end) {
    const p = this.t.p; let label = null; if (this.accOp('<<')) { label = this.ident(); this.needOp('>>'); }
    const decls = this.acc('DECLARE') ? this.decls() : []; const b = this.body(); b.label = label; this.endName(); return { k: 'block', decls, b, p, label };
  }
  body() {
    const p = this.t.p; this.need('BEGIN', undefined, this.is('IF', 'FOR', 'SELECT', 'UPDATE', 'INSERT', 'DELETE') ? 'Aquí todavía estás en la zona de declaraciones: falta el BEGIN antes de las instrucciones.' : undefined);
    const stmts = this.stmts(true), handlers = [];
    if (this.acc('EXCEPTION')) {
      if (!this.is('WHEN')) this.need('WHEN');
      while (this.acc('WHEN')) { const h = { names: [], p: this.t.p }; do { const n = [this.ident()]; if (this.accOp('.')) n.push(this.ident()); h.names.push({ n: n.at(-1), p: this.toks[this.i - 1].p }); } while (this.acc('OR')); this.need('THEN'); h.stmts = this.stmts(true); handlers.push(h); }
    }
    this.need('END'); return { stmts, handlers, p, endP: this.toks[this.i - 1].p };
  }
  stmts(req) {
    const l = [];
    while (!(this.is('END', 'ELSE', 'ELSIF', 'WHEN', 'EXCEPTION') || this.t.t === 'eof')) l.push(this.stmt());
    if (!l.length && req) { this.expecting = 'una instrucción'; this.fail('', this.t.t === 'eof' ? undefined : 'Un bloque no puede estar vacío. Si no quieres hacer nada, escribe NULL;'); }
    return l;
  }
  semi(after) { if (!this.accOp(';')) { this.expecting = '«;»'; this.fail('', after); } }
  stmt() {
    const t = this.t, p = t.p; const st = (o) => ({ ...o, p });
    if (this.isOp('<<')) {
      const lb = this.toks[this.i + 1].u, s = this.i; this.i += 1; this.ident(); this.needOp('>>');
      if (this.is('FOR', 'WHILE', 'LOOP')) return { ...this.stmt(), label: lb }; this.i = s; const b = this.block(); this.semi(); return b;
    }
    if (t.t === 'id' && !t.q) switch (t.u) {
      case 'NULL': this.i++; this.semi(); return st({ k: 'null' });
      case 'BEGIN': case 'DECLARE': { const b = this.block(); this.semi(); return b; }
      case 'IF': {
        this.i++; const conds = [], th = 'Después de la condición del IF va THEN.'; let els = null;
        const one = () => { const c = this.expr(); this.need('THEN', undefined, this.isOp(':=') ? 'Para comparar se usa =, no :=.' : this.is('LOOP', 'BEGIN') || this.t.t === 'id' ? th : undefined); conds.push([c, this.stmts(true)]); };
        one(); while (this.acc('ELSIF')) one(); if (this.acc('ELSE')) els = this.stmts(true);
        this.need('END'); this.need('IF', undefined, 'Un IF se cierra con END IF; (separado).'); this.semi(); return st({ k: 'if', conds, els });
      }
      case 'CASE': {
        this.i++; const subj = this.is('WHEN') ? null : this.expr(), whens = []; while (this.acc('WHEN')) { const c = this.expr(); this.need('THEN'); whens.push([c, this.stmts(true)]); }
        const els = this.acc('ELSE') ? this.stmts(true) : null; this.need('END'); this.need('CASE', undefined, 'Como instrucción, el CASE se cierra con END CASE;'); this.semi(); return st({ k: 'casest', subj, whens, els });
      }
      case 'LOOP': { this.i++; return this.loopEnd(st({ k: 'loop' })); }
      case 'WHILE': { this.i++; const c = this.expr(); this.need('LOOP'); return this.loopEnd(st({ k: 'while', c })); }
      case 'FOR': {
        this.i++; const v = this.ident(); this.need('IN'); const rev = this.acc('REVERSE');
        if (this.isOp('(') && this.isT(this.peek(), 'SELECT', 'WITH')) { this.i++; const q = this.sql(() => this.query()); this.needOp(')'); this.need('LOOP'); return this.loopEnd(st({ k: 'forq', v, q })); }
        if (this.is('SELECT')) this.fail('', 'El SELECT de un FOR va entre paréntesis: FOR r IN (SELECT …) LOOP.');
        const a = this.addv();
        if (this.accOp('..')) { const b = this.addv(); this.need('LOOP'); return this.loopEnd(st({ k: 'forn', v, a, b, rev })); }
        if (a.k !== 'col' && a.k !== 'call') this.fail(''); this.need('LOOP'); return this.loopEnd(st({ k: 'forc', v, c: (a.path ?? a.name).at(-1), args: a.args ?? [], cp: a.p }));
      }
      case 'EXIT': case 'CONTINUE': { this.i++; let label = null; if (this.t.t === 'id' && !this.is('WHEN')) label = this.ident(); const c = this.acc('WHEN') ? this.expr() : null; this.semi(); return st({ k: t.u === 'EXIT' ? 'exit' : 'continue', c, label }); }
      case 'RETURN': { this.i++; const e = this.isOp(';') ? null : this.expr(); this.semi(); return st({ k: 'return', e }); }
      case 'RAISE': { this.i++; let n = null; if (!this.isOp(';')) { n = this.ident(); if (this.accOp('.')) n = this.ident(); if (this.isOp('(')) this.fail('', 'Para lanzar un error con mensaje usa RAISE_APPLICATION_ERROR(-20001, \'mensaje\');'); } this.semi(); return st({ k: 'raise', n }); }
      case 'GOTO': throw unsupported('GOTO', p);
      case 'PRAGMA': this.fail('', 'PRAGMA va en la zona de declaraciones, antes del BEGIN.'); break;
      case 'EXECUTE': { this.i++; this.need('IMMEDIATE'); const e = this.expr(); let into = null, using = []; if (this.acc('INTO')) into = this.targets(); if (this.acc('USING')) do { this.acc('IN'); using.push(this.expr()); } while (this.accOp(',')); this.semi(); return st({ k: 'execimm', e, into, using }); }
      case 'OPEN': { this.i++; const c = this.ident(); if (this.is('FOR')) throw unsupported('OPEN … FOR (cursores dinámicos)', p); const args = this.isOp('(') ? this.callArgs({}).args : []; this.semi(); return st({ k: 'open', c, args }); }
      case 'FETCH': { this.i++; const c = this.ident(); const bulk = this.acc('BULK') && (this.need('COLLECT'), true); this.need('INTO', undefined, 'FETCH cursor INTO variable;'); const into = this.targets(); if (this.acc('LIMIT')) throw unsupported('FETCH … LIMIT', p); this.semi(); return st({ k: 'fetch', c, into, bulk }); }
      case 'CLOSE': { this.i++; const c = this.ident(); this.semi(); return st({ k: 'close', c }); }
      case 'FORALL': throw unsupported('FORALL', p, 'Usa un FOR … LOOP normal.');
      case 'SELECT': case 'WITH': case 'INSERT': case 'UPDATE': case 'DELETE': case 'MERGE': {
        const s = this.sql(() => { const pl = this.dml(); if (!this.isOp(';')) this.fail('ORA-00933'); return pl; }); this.semi(); return { k: 'sql', s, p };
      }
      case 'COMMIT': case 'ROLLBACK': case 'SAVEPOINT': case 'SET': { const s = this.sql(() => this.txn()); this.semi(); return { k: 'txn', s, p }; }
      case 'CREATE': case 'DROP': case 'ALTER': case 'TRUNCATE': this.fail('', t.u === 'CREATE' && this.isT(this.peek(), 'OR', 'TRIGGER', 'PROCEDURE', 'FUNCTION') ? undefined : 'En PL/SQL no se puede poner DDL directamente. Se haría con EXECUTE IMMEDIATE \'…\'.'); break;
      case 'ELSEIF': this.fail(''); break;
    }
    if (t.t !== 'id' && t.t !== 'bind') { this.expecting = 'una instrucción'; this.fail(''); }
    if (t.t === 'id' && !t.q && PLSTOP.has(t.u)) this.fail('');
    const e = this.prim();
    if (this.accOp(':=')) { const r = this.expr(); this.semi(); return st({ k: 'assign', l: e, r }); }
    if (e.k === 'col' || e.k === 'call' || e.k === 'field' || e.k === 'index') { if (this.accOp(';')) return st({ k: 'callst', e }); }
    this.expecting = '«:=», «(» o «;»'; this.fail('');
  }
  loopEnd(s) {
    s.body = this.stmts(true); this.need('END'); this.need('LOOP', undefined, 'Un bucle se cierra con END LOOP;'); if (this.t.t === 'id') this.i++; this.semi(); return s;
  }
  decls(compound) {
    const l = [];
    for (;;) {
      if (this.is('BEGIN', 'END') || this.t.t === 'eof') return l;
      if (compound && this.is('BEFORE', 'AFTER', 'INSTEAD')) return l;
      const p = this.t.p;
      if (this.is('DECLARE')) this.fail('', 'Aquí no se escribe DECLARE: las variables van directamente.');
      if (this.acc('PRAGMA')) {
        const n = this.ident(); if (n === 'AUTONOMOUS_TRANSACTION') throw unsupported('PRAGMA AUTONOMOUS_TRANSACTION', p, 'Tu práctica 4 dice que queda fuera de la asignatura.');
        if (n === 'EXCEPTION_INIT') { this.needOp('('); const x = this.ident(); this.needOp(','); const ng = this.accOp('-'); const v = this.t.v; this.i++; this.needOp(')'); l.push({ k: 'exinit', x, code: ng ? -v : v, p }); } else if (this.isOp('(')) while (!this.accOp(')')) this.i++;
        this.semi(); continue;
      }
      if (this.is('PROCEDURE', 'FUNCTION') ) { const kind = this.t.u; this.i++; const name = this.ident(); const s = this.subprogram(kind, name); if (!s.b) { this.semi(); l.push({ k: 'fwd', p }); } else l.push({ k: 'sub', s, name, p }); continue; }
      if (this.acc('CURSOR')) {
        const c = { k: 'cursor', name: this.ident(), params: [], p };
        if (this.accOp('(')) { do { const pr = { name: this.ident(), mode: 'IN' }; this.acc('IN'); pr.type = this.type(true); if (this.accOp(':=') || this.acc('DEFAULT')) pr.def = this.expr(); c.params.push(pr); } while (this.accOp(',')); this.needOp(')'); }
        this.need('IS'); c.q = this.sql(() => this.query()); this.semi(); l.push(c); continue;
      }
      if (this.acc('TYPE')) {
        const name = this.ident(); this.need('IS');
        if (this.acc('RECORD')) { this.needOp('('); const fields = []; do { const f = { name: this.ident() }; f.type = this.type(); if (this.seq('NOT', 'NULL')); if (this.accOp(':=') || this.acc('DEFAULT')) f.def = this.expr(); fields.push(f); } while (this.accOp(',')); this.needOp(')'); l.push({ k: 'type', name, type: { t: 'RECDEF', fields }, p }); }
        else if (this.acc('TABLE')) { this.need('OF'); const of = this.type(); this.seq('NOT', 'NULL'); let idx = false; if (this.acc('INDEX')) { this.need('BY'); this.type(); idx = true; } l.push({ k: 'type', name, type: { t: 'TABDEF', of, idx }, p }); }
        else if (this.acc('VARRAY')) { this.needOp('('); const max = this.t.v; this.i++; this.needOp(')'); this.need('OF'); l.push({ k: 'type', name, type: { t: 'TABDEF', of: this.type(), idx: false, max }, p }); }
        else if (this.is('REF')) throw unsupported('REF CURSOR', this.t.p); else this.fail('');
        this.semi(); continue;
      }
      if (this.acc('SUBTYPE')) { const name = this.ident(); this.need('IS'); const type = this.type(); this.semi(); l.push({ k: 'type', name, type, p }); continue; }
      const name = this.ident();
      if (this.acc('EXCEPTION')) { this.semi(); l.push({ k: 'exc', name, p }); continue; }
      const v = { k: 'var', name, p, constant: this.acc('CONSTANT') };
      if (this.isOp(':=')) this.fail('', `Falta el tipo de la variable: ${name} NUMBER := …`);
      v.type = this.type(); if (this.seq('NOT', 'NULL')) v.notNull = true;
      if (this.accOp(':=') || this.acc('DEFAULT')) v.init = this.expr(); this.semi(this.isOp('=') ? 'El valor inicial se da con := (o DEFAULT).' : undefined); l.push(v);
    }
  }
}
