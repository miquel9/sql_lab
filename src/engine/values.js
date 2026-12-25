import { err } from './errors.js';

export class ODate {
  constructor(ms, ts = false) { this.ms = ms; this.ts = ts; }
  get d() { return new Date(this.ms); }
}
export class Rec { constructor(v, type) { this.v = v; this.type = type; } }
export class Coll { constructor(type, init = true) { this.type = type; this.init = init; this.m = new Map(); } }
export const copyVal = (v) => {
  if (v instanceof Rec) { const o = {}; for (const k in v.v) o[k] = copyVal(v.v[k]); return new Rec(o, v.type); }
  if (v instanceof Coll) { const c = new Coll(v.type, v.init); for (const [k, x] of v.m) c.m.set(k, copyVal(x)); return c; }
  return v;
};

export const cfg = { dateFmt: 'DD/MM/RR', now: null };
const MON = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const DAY = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
const EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const pad = (n, l = 2) => String(n).padStart(l, '0');
const FMT = /(FM|"[^"]*"|YYYY|RRRR|YY|RR|YEAR|MONTH|MON|MM|DDD|DD|DAY|DY|D|HH24|HH12|HH|MI|SSSSS|SS|FF\d?|AM|PM|IW|WW|Q|[^A-Za-z"]+|[A-Za-z]+)/gi;
const caseLike = (tok, s) => (tok === tok.toUpperCase() ? s : tok[0] === tok[0].toUpperCase() ? s[0] + s.slice(1).toLowerCase() : s.toLowerCase());

export const now = () => {
  if (cfg.now) return new ODate(cfg.now);
  const d = new Date(); return new ODate(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
};
const isoWeek = (d) => { const t = new Date(d); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); };
const doy = (d) => Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1;

export function fmtDate(v, fmt = cfg.dateFmt) {
  const d = v.d; let o = '', fm = false;
  for (const tok of fmt.match(FMT) ?? []) {
    const u = tok.toUpperCase(), Y = d.getUTCFullYear(), num = (n, l) => (fm ? String(n) : pad(n, l)), nm = (s, l) => caseLike(tok, fm ? s : s.padEnd(l));
    if (u === 'FM') fm = !fm;
    else if (tok[0] === '"') o += tok.slice(1, -1);
    else if (u === 'YYYY' || u === 'RRRR') o += num(Y, 4);
    else if (u === 'YY' || u === 'RR') o += pad(Y % 100);
    else if (u === 'MM') o += num(d.getUTCMonth() + 1); else if (u === 'MONTH') o += nm(MON[d.getUTCMonth()], 10); else if (u === 'MON') o += caseLike(tok, MON[d.getUTCMonth()].slice(0, 3));
    else if (u === 'DD') o += num(d.getUTCDate()); else if (u === 'DDD') o += num(doy(d), 3); else if (u === 'DAY') o += nm(DAY[d.getUTCDay()], 9); else if (u === 'DY') o += caseLike(tok, DAY[d.getUTCDay()].slice(0, 3)); else if (u === 'D') o += d.getUTCDay() || 7;
    else if (u === 'HH24') o += num(d.getUTCHours()); else if (u === 'HH' || u === 'HH12') o += num(d.getUTCHours() % 12 || 12); else if (u === 'MI') o += num(d.getUTCMinutes()); else if (u === 'SS') o += num(d.getUTCSeconds());
    else if (u === 'SSSSS') o += d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(); else if (u.startsWith('FF')) o += '000';
    else if (u === 'AM' || u === 'PM') o += d.getUTCHours() < 12 ? 'AM' : 'PM'; else if (u === 'Q') o += Math.floor(d.getUTCMonth() / 3) + 1; else if (u === 'IW') o += pad(isoWeek(d)); else if (u === 'WW') o += pad(Math.ceil(doy(d) / 7));
    else if (/^[A-Za-z]/.test(tok)) throw err('ORA-01821', ['formato de fecha no reconocido'], undefined, `«${tok}» no es una máscara de fecha válida.`);
    else o += tok;
  }
  return o;
}
export function parseDate(s, fmt = cfg.dateFmt, ts = false) {
  s = s.trim(); let i = 0; const n0 = now().d; let Y = n0.getUTCFullYear(), M = n0.getUTCMonth() + 1, D = 1, h = 0, m = 0, sec = 0, pm = null;
  const num = (max) => { const r = new RegExp(`^\\d{1,${max}}`).exec(s.slice(i)); if (!r) throw err(i >= s.length ? 'ORA-01840' : 'ORA-01858'); i += r[0].length; return r[0]; };
  const toks = (fmt.match(FMT) ?? []).filter((t) => t.toUpperCase() !== 'FM');
  for (const tok of toks) {
    const u = tok.toUpperCase();
    if (i >= s.length) { if (/^[^A-Za-z]/.test(tok) || /^(HH|MI|SS|AM|PM|FF)/.test(u)) continue; throw err('ORA-01840'); }
    if (/^(YYYY|RRRR)$/.test(u)) { const y = num(4); Y = +y; if (u === 'RRRR' && y.length <= 2) Y = +y < 50 ? 2000 + +y : 1900 + +y; if (Y === 0) throw err('ORA-01841', ['el año (completo) debe estar entre -4713 y +9999 y no ser 0']); }
    else if (u === 'YY') Y = Math.floor(n0.getUTCFullYear() / 100) * 100 + +num(2);
    else if (u === 'RR') { const y = num(4); Y = y.length > 2 ? +y : +y < 50 ? 2000 + +y : 1900 + +y; }
    else if (u === 'MM') { if (!/\d/.test(s[i])) { const k = monthAt(s.slice(i)); if (!k) throw err('ORA-01843'); M = k[0]; i += k[1]; } else { M = +num(2); if (M < 1 || M > 12) throw err('ORA-01843'); } }
    else if (u === 'MON' || u === 'MONTH') { const k = monthAt(s.slice(i)); if (!k) throw err('ORA-01843'); M = k[0]; i += k[1]; }
    else if (u === 'DD') { D = +num(2); if (D < 1 || D > 31) throw err('ORA-01847'); }
    else if (u === 'HH24') { h = +num(2); if (h > 23) throw err('ORA-01850', ['la hora debe estar entre 0 y 23']); } else if (u === 'HH' || u === 'HH12') { h = +num(2); if (h < 1 || h > 12) throw err('ORA-01849', ['la hora debe estar entre 1 y 12']); if (pm === null) pm = undefined; } else if (u === 'MI') { m = +num(2); if (m > 59) throw err('ORA-01851', ['los minutos deben estar entre 0 y 59']); } else if (u === 'SS') { sec = +num(2); if (sec > 59) throw err('ORA-01852', ['los segundos deben estar entre 0 y 59']); }
    else if (u === 'AM' || u === 'PM') { pm = s.slice(i, i + 2).toUpperCase() === 'PM'; i += 2; } else if (/^FF/.test(u)) num(9);
    else if (tok[0] === '"') i += tok.length - 2;
    else if (/^[A-Za-z]/.test(tok)) throw err('ORA-01821', ['formato de fecha no reconocido']);
    else for (const c of tok) { if (/\s/.test(c)) { while (/\s/.test(s[i] ?? '')) i++; } else if (i < s.length) { if (/[A-Za-z0-9]/.test(s[i])) { if (/\d/.test(s[i])) continue; throw err('ORA-01861'); } i++; } }
  }
  if (i < s.length) throw err('ORA-01830');
  if (pm !== null && pm !== undefined) h = (h % 12) + (pm ? 12 : 0);
  if (D > new Date(Date.UTC(Y, M, 0)).getUTCDate()) throw err('ORA-01839');
  const dt = new Date(Date.UTC(2000, M - 1, D, h, m, sec)); dt.setUTCFullYear(Y, M - 1, D); return new ODate(dt.getTime(), ts);
}
function monthAt(s) {
  const u = s.toUpperCase();
  for (let k = 0; k < 12; k++) if (u.startsWith(MON[k])) return [k + 1, MON[k].length];
  for (let k = 0; k < 12; k++) if (u.startsWith(MON[k].slice(0, 3)) || u.startsWith(EN[k])) return [k + 1, 3];
  return null;
}

// ───────────── conversiones ─────────────
export const numR = (x) => (Number.isInteger(x) ? x : Number(x.toPrecision(15)));
export function numStr(n) {
  if (Math.abs(n) >= 1e21 || (n !== 0 && Math.abs(n) < 1e-7)) return n.toExponential().toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2');
  return String(n).replace(/^(-?)0\./, '$1.').replace('.', ',');
}
export const toNum = (v) => {
  if (v === null || typeof v === 'number') return v;
  if (typeof v === 'string') { const t = v.trim(); if (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t.replace(',', '.')); throw err('ORA-01722'); }
  throw err('ORA-00932', ['NUMBER', typeName(v)]);
};
export const typeName = (v) => (v instanceof ODate ? 'DATE' : typeof v === 'number' ? 'NUMBER' : typeof v === 'string' ? 'CHAR' : typeof v === 'boolean' ? 'BOOLEAN' : v instanceof Rec ? 'RECORD' : v instanceof Coll ? 'TABLE' : 'NULL');
export const toStr = (v) => {
  if (v === null || typeof v === 'string') return v;
  if (typeof v === 'number') return numStr(v);
  if (v instanceof ODate) return fmtDate(v);
  throw err('PLS-00382', [], undefined, typeof v === 'boolean' ? 'Un BOOLEAN no se puede convertir en texto: usa un IF o un CASE.' : v instanceof Rec ? 'Es un registro completo. Accede a un campo: registro.campo.' : undefined);
};
export const toDate = (v) => {
  if (v === null || v instanceof ODate) return v;
  if (typeof v === 'string') return parseDate(v);
  throw err('ORA-00932', ['DATE', typeName(v)]);
};
export function cmpVal(a, b) {
  if (typeof a === 'number' || typeof b === 'number') { a = toNum(a); b = toNum(b); return a < b ? -1 : a > b ? 1 : 0; }
  if (a instanceof ODate || b instanceof ODate) { a = toDate(a).ms; b = toDate(b).ms; return a - b; }
  if (typeof a === 'boolean' && typeof b === 'boolean') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  throw err('PLS-00306', ['=']);
}
const coll = new Intl.Collator('es', { sensitivity: 'variant' });
export const sortCmp = (a, b) => (typeof a === 'string' && typeof b === 'string' ? coll.compare(a, b) : cmpVal(a, b));
export const keyOf = (v) => (v === null ? 'n' : typeof v === 'number' ? 'd' + v : v instanceof ODate ? 't' + v.ms : typeof v === 'boolean' ? 'b' + v : 's' + v);

export function typeText(t) {
  if (t.lbl) return t.lbl;
  if (t.t === 'NUMBER') return t.p ? `NUMBER(${t.p}${t.s ? ',' + t.s : ''})` : 'NUMBER';
  if (t.t === 'CHAR' || t.t === 'VARCHAR2') return t.n ? `${t.t}(${t.n})` : t.t;
  return t.t;
}
/** Convierte un valor al tipo declarado. `col` = nombre de columna (SQL) o null (variable PL/SQL). */
export function coerce(v, t, col) {
  if (v === null || v === undefined) return null;
  switch (t.t) {
    case 'NUMBER': {
      let n;
      try { n = toNum(v); } catch (e) { if (col || e.code !== 'ORA-01722') throw e; throw err('ORA-06502', [': error de conversión de carácter a número']); }
      if (t.p !== undefined) {
        const f = 10 ** (t.s ?? 0); n = numR(Math.sign(n) * Math.round(numR(Math.abs(n) * f)) / f);
        if (Math.abs(n) >= 10 ** (t.p - (t.s ?? 0))) throw col ? err('ORA-01438', [col]) : err('ORA-06502', [': precisión numérica demasiado grande'], undefined, `El valor ${numStr(n)} no cabe en ${typeText(t)}.`);
      }
      return n;
    }
    case 'VARCHAR2': case 'CHAR': {
      let s = toStr(v); if (s === '') return null; const len = s === null ? 0 : s.length;
      if (t.n && len > t.n) {
        if (col) throw err('ORA-12899', [col, len, t.n]);
        throw err('ORA-06502', [': buffer de cadenas de caracteres demasiado pequeño'], undefined, `El texto «${s.trimEnd()}» mide ${len} y la variable es ${typeText(t)}.${/ $/.test(s) ? ' Ojo: las columnas CHAR se rellenan con espacios hasta su longitud.' : ''}`);
      }
      return t.t === 'CHAR' && t.n ? s.padEnd(t.n) : s;
    }
    case 'CLOB': return toStr(v) || null;
    case 'DATE': { const d = toDate(v); return d.ts ? new ODate(d.ms) : d; }
    case 'TIMESTAMP': { const d = toDate(v); return new ODate(d.ms, true); }
    case 'BOOLEAN': if (typeof v !== 'boolean') throw err('PLS-00382'); return v;
    case 'REC': if (!(v instanceof Rec)) throw err('PLS-00382'); { const o = {}, ks = Object.keys(v.v); if (ks.length !== t.fields.length) throw err('PLS-00382'); t.fields.forEach((f, i) => { o[f.name] = coerce(copyVal(v.v[f.name] !== undefined ? v.v[f.name] : v.v[ks[i]]), f.type, null); }); return new Rec(o, t); }
    case 'TAB': if (!(v instanceof Coll)) throw err('PLS-00382'); return copyVal(v);
  }
  return v;
}

// ───────────── funciones ─────────────
const S = (v) => toStr(v), N = (v) => toNum(v);
const nn = (f) => (...a) => (a.some((x) => x === null) ? null : f(...a));
const e0 = (s) => (s === '' ? null : s);
function fmtNum(n, f) {
  let u = f.toUpperCase(), fm = false; if (u.startsWith('FM')) { fm = true; u = u.slice(2); }
  const sg = /^S/.test(u) ? 'S' : /MI$/.test(u) ? 'MI' : ''; u = u.replace(/^S|MI$/g, ''); const pre = /^[L$€]/.exec(u); if (pre) u = u.slice(1); const post = /[L€]$/.exec(u); if (post) u = u.slice(0, -1);
  if (!/^[09.,DG]*$/.test(u)) throw err('ORA-01481', ['modelo de formato numérico no válido']);
  const [ip, dp = ''] = u.split(/[.D]/), dl = dp.length, a = Math.abs(n), r = (Math.round(numR(a * 10 ** dl)) / 10 ** dl).toFixed(dl), [ri, rd] = r.split('.');
  const slots = ip.replace(/[,G]/g, ''); const z = slots.indexOf('0'); const min = z < 0 ? 0 : slots.length - z; let d = ri === '0' && dl && !min ? '' : ri.padStart(min, '0');
  if (d.length > slots.length) return '#'.repeat(f.length + 1);
  let o = '', k = d.length - 1; for (let j = ip.length - 1; j >= 0; j--) { if (/[,G]/.test(ip[j])) { if (k >= 0) o = (ip[j] === 'G' ? '.' : ',') + o; } else if (k >= 0) o = d[k--] + o; }
  let frac = dl ? rd : ''; if (fm && dl) { const keep = dp.lastIndexOf('0') + 1; frac = frac.slice(0, keep) + frac.slice(keep).replace(/0+$/, ''); }
  o += dl ? (/D/.test(u) ? ',' : '.') + frac : ''; o = (pre ? (pre[0] === 'L' ? '€' : pre[0]) : '') + o + (post ? '€' : '');
  const neg = n < 0; o = sg === 'S' ? (neg ? '-' : '+') + o : sg === 'MI' ? o + (neg ? '-' : ' ') : (neg ? '-' : fm ? '' : ' ') + o;
  return fm ? o.trim() : o.padStart(ip.length + (dl ? dl + 1 : 0) + 1);
}
const addMonths = (d, n) => { const x = d.d, day = x.getUTCDate(), last = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); const y = x.getUTCFullYear(), m = x.getUTCMonth() + Math.trunc(n); const l = last(y, m); const dd = day === last(y, x.getUTCMonth()) ? l : Math.min(day, l); return new ODate(Date.UTC(y, m, dd) + (d.ms % 864e5 + 864e5) % 864e5); };
const truncD = (d, f = 'DD') => { const x = d.d, y = x.getUTCFullYear(), m = x.getUTCMonth(), dd = x.getUTCDate(); f = f.toUpperCase(); return new ODate(/^(Y|R)/.test(f) ? Date.UTC(y, 0, 1) : /^M(M|ON)/.test(f) ? Date.UTC(y, m, 1) : f === 'Q' ? Date.UTC(y, m - (m % 3), 1) : /^(D|DY|DAY|IW)$/.test(f) ? Date.UTC(y, m, dd - ((x.getUTCDay() + 6) % 7)) : /^HH/.test(f) ? d.ms - (d.ms % 36e5) : f === 'MI' ? d.ms - (d.ms % 6e4) : Date.UTC(y, m, dd)); };
const rx = (p, f) => new RegExp(p.replace(/\[:alpha:\]/g, 'A-Za-zÀ-ÿ').replace(/\[:digit:\]/g, '0-9').replace(/\[:alnum:\]/g, 'A-Za-z0-9À-ÿ').replace(/\[:space:\]/g, '\\s').replace(/\[:upper:\]/g, 'A-ZÀ-Þ').replace(/\[:lower:\]/g, 'a-zß-ÿ'), f);
const V = { t: 'VARCHAR2' }, NU = { t: 'NUMBER' }, DA = { t: 'DATE' }, BO = { t: 'BOOLEAN' }, same = (ts) => ts[0];
const R = (n, d) => { const f = 10 ** d; return numR(Math.sign(n) * Math.round(numR(Math.abs(n) * f)) / f); };
const strf = (s, l, p, left) => { l = Math.trunc(l); if (l <= 0) return null; if (s.length >= l) return s.slice(0, l); const x = p.repeat(Math.ceil((l - s.length) / p.length)).slice(0, l - s.length); return left ? x + s : s + x; };
/** nombre → [mínArgs, máxArgs, tipo resultado, función] */
export const FN = {
  UPPER: [1, 1, same, nn((s) => S(s).toUpperCase())], LOWER: [1, 1, same, nn((s) => S(s).toLowerCase())],
  INITCAP: [1, 1, same, nn((s) => S(s).toLowerCase().replace(/[\p{L}\p{N}]+/gu, (w) => w[0].toUpperCase() + w.slice(1)))],
  LENGTH: [1, 1, NU, nn((s) => S(s).length)],
  SUBSTR: [2, 3, V, nn((s, p, l) => { s = S(s); p = Math.trunc(N(p)); if (p < 0) { p = s.length + p; if (p < 0) return null; } else if (p > 0) p--; return e0(l === undefined ? s.slice(p) : N(l) < 1 ? '' : s.slice(p, p + Math.trunc(N(l)))); })],
  INSTR: [2, 4, NU, nn((s, b, p = 1, o = 1) => { s = S(s); b = S(b); if (p < 0) return s.lastIndexOf(b, s.length + p) + 1; let i = p - 2; for (let k = 0; k < o; k++) { i = s.indexOf(b, i + 1); if (i < 0) return 0; } return i + 1; })],
  TRIM: [1, 2, V, nn((s, c = ' ') => FN.LTRIM[3](FN.RTRIM[3](s, c), c))],
  LTRIM: [1, 2, V, nn((s, c = ' ') => { s = S(s); let i = 0; while (i < s.length && c.includes(s[i])) i++; return e0(s.slice(i)); })],
  RTRIM: [1, 2, V, nn((s, c = ' ') => { s = S(s); let i = s.length; while (i > 0 && c.includes(s[i - 1])) i--; return e0(s.slice(0, i)); })],
  LPAD: [2, 3, V, nn((s, l, p = ' ') => strf(S(s), N(l), S(p), true))], RPAD: [2, 3, V, nn((s, l, p = ' ') => strf(S(s), N(l), S(p), false))],
  REPLACE: [2, 3, V, (s, a, b = null) => (s === null ? null : a === null ? S(s) : e0(S(s).split(S(a)).join(b === null ? '' : S(b))))],
  TRANSLATE: [3, 3, V, nn((s, a, b) => e0([...S(s)].map((c) => { const i = a.indexOf(c); return i < 0 ? c : b[i] ?? ''; }).join('')))],
  CONCAT: [2, 2, V, (a, b) => e0((S(a) ?? '') + (S(b) ?? ''))], CHR: [1, 1, V, nn((n) => String.fromCharCode(N(n)))], ASCII: [1, 1, NU, nn((s) => S(s).charCodeAt(0))], REVERSE: [1, 1, V, nn((s) => [...S(s)].reverse().join(''))],
  ROUND: [1, 2, same, nn((n, d) => (n instanceof ODate ? new ODate(Math.round(n.ms / 864e5) * 864e5) : R(N(n), d === undefined ? 0 : N(d))))],
  TRUNC: [1, 2, same, nn((n, d) => { if (n instanceof ODate) return truncD(n, d); const f = 10 ** (d === undefined ? 0 : N(d)); return numR(Math.trunc(numR(N(n) * f)) / f); })],
  MOD: [2, 2, NU, nn((a, b) => { a = N(a); b = N(b); return b === 0 ? a : numR(a % b); })],
  ABS: [1, 1, NU, nn((n) => Math.abs(N(n)))], CEIL: [1, 1, NU, nn((n) => Math.ceil(N(n)))], FLOOR: [1, 1, NU, nn((n) => Math.floor(N(n)))], POWER: [2, 2, NU, nn((a, b) => numR(N(a) ** N(b)))],
  SQRT: [1, 1, NU, nn((n) => { if (N(n) < 0) throw err('ORA-01428', ['el argumento está fuera de rango']); return numR(Math.sqrt(N(n))); })], SIGN: [1, 1, NU, nn((n) => Math.sign(N(n)))], EXP: [1, 1, NU, nn((n) => numR(Math.exp(N(n))))], LN: [1, 1, NU, nn((n) => numR(Math.log(N(n))))], LOG: [2, 2, NU, nn((b, n) => numR(Math.log(N(n)) / Math.log(N(b))))],
  GREATEST: [1, 99, same, nn((...a) => a.reduce((x, y) => (cmpVal(y, x) > 0 ? y : x)))], LEAST: [1, 99, same, nn((...a) => a.reduce((x, y) => (cmpVal(y, x) < 0 ? y : x)))],
  NVL: [2, 2, same, (a, b) => (a === null ? b : a)], NVL2: [3, 3, (t) => t[1], (a, b, c) => (a === null ? c : b)], COALESCE: [2, 99, same, (...a) => a.find((x) => x !== null) ?? null],
  NULLIF: [2, 2, same, (a, b) => (a !== null && b !== null && cmpVal(a, b) === 0 ? null : a)],
  DECODE: [3, 99, (t) => t[2], (e, ...r) => { let i = 0; for (; i + 1 < r.length; i += 2) if ((e === null && r[i] === null) || (e !== null && r[i] !== null && cmpVal(e, r[i]) === 0)) return r[i + 1]; return i < r.length ? r[i] : null; }],
  TO_CHAR: [1, 3, V, nn((v, f) => (v instanceof ODate ? fmtDate(v, f) : f === undefined ? S(v) : fmtNum(N(v), f)))],
  TO_DATE: [1, 3, DA, nn((s, f) => { if (s instanceof ODate) s = S(s); return parseDate(S(s), f); })], TO_TIMESTAMP: [1, 3, { t: 'TIMESTAMP' }, nn((s, f) => parseDate(S(s), f, true))],
  TO_NUMBER: [1, 3, NU, nn((s, f) => N(f && typeof s === 'string' ? s.replace(/[^\d.,eE+-]/g, '').replace(/[,G](?=\d{3}(\D|$))/g, '') : s))],
  ADD_MONTHS: [2, 2, DA, nn((d, n) => addMonths(toDate(d), N(n)))], LAST_DAY: [1, 1, DA, nn((d) => { d = toDate(d); const x = d.d; return new ODate(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0) + d.ms % 864e5); })],
  MONTHS_BETWEEN: [2, 2, NU, nn((a, b) => { const x = toDate(a).d, y = toDate(b).d, m = (x.getUTCFullYear() - y.getUTCFullYear()) * 12 + x.getUTCMonth() - y.getUTCMonth(), l = (d) => d.getUTCDate() === new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return x.getUTCDate() === y.getUTCDate() || (l(x) && l(y)) ? m : numR(m + (x.getUTCDate() - y.getUTCDate() + ((x % 864e5) - (y % 864e5)) / 864e5) / 31); })],
  NEXT_DAY: [2, 2, DA, nn((d, w) => { const pl = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); const k = DAY.findIndex((x) => pl(x).startsWith(pl(S(w).toUpperCase()).slice(0, 3))); if (k < 0) throw err('ORA-01846', ['día de la semana no válido']); d = toDate(d); return new ODate(d.ms + (((k - d.d.getUTCDay() + 6) % 7) + 1) * 864e5); })],
  REGEXP_LIKE: [2, 3, BO, nn((s, p, f = '') => rx(p, f.replace(/[^i]/g, '')).test(S(s)))], REGEXP_REPLACE: [2, 3, V, (s, p, r = null) => (s === null ? null : e0(S(s).replace(rx(p, 'g'), (r ?? '').replace(/\\(\d)/g, '$$$1'))))], REGEXP_SUBSTR: [2, 2, V, nn((s, p) => rx(p).exec(S(s))?.[0] ?? null)], REGEXP_COUNT: [2, 2, NU, nn((s, p) => (S(s).match(rx(p, 'g')) ?? []).length)],
};
export const AGG = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'LISTAGG', 'STDDEV', 'VARIANCE', 'MEDIAN']);
export const FN_HINT = { SUBSTRING: 'En Oracle es SUBSTR(texto, inicio, longitud).', LEN: 'En Oracle es LENGTH.', CHAR_LENGTH: 'En Oracle es LENGTH.', NOW: 'En Oracle es SYSDATE, sin paréntesis.', GETDATE: 'En Oracle es SYSDATE, sin paréntesis.', CURDATE: 'En Oracle es TRUNC(SYSDATE).', IFNULL: 'En Oracle es NVL(valor, sustituto).', ISNULL: 'En Oracle es NVL(valor, sustituto), o la condición IS NULL.', YEAR: 'En Oracle: EXTRACT(YEAR FROM fecha).', MONTH: 'En Oracle: EXTRACT(MONTH FROM fecha).', DAY: 'En Oracle: EXTRACT(DAY FROM fecha).', DATEDIFF: 'En Oracle las fechas se restan: fecha2 - fecha1 da los días.', CEILING: 'En Oracle es CEIL.', IF: 'En SQL usa CASE WHEN … THEN … ELSE … END.', LEFT: 'En Oracle es SUBSTR(texto, 1, n).', AVERAGE: 'Es AVG.', STR_TO_DATE: 'En Oracle es TO_DATE.' };
