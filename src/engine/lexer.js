import { err } from './errors.js';

const ID0 = /[\p{L}_]/u, IDN = /[\p{L}\p{N}_$#]/u;
const OPS = [':=', '**', '||', '<>', '!=', '^=', '<=', '>=', '=>', '..', '<<', '>>'];

/** Copia del texto con comentarios en blanco y el contenido de las cadenas tapado (misma longitud). */
export function mask(text) {
  let o = '', i = 0;
  const n = text.length, blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (c === '-' && d === '-') { let j = text.indexOf('\n', i); if (j < 0) j = n; o += blank(text.slice(i, j)); i = j; }
    else if (c === '/' && d === '*') { let j = text.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; o += blank(text.slice(i, j)); i = j; }
    else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && !(text[j] === c && text[j + 1] !== c)) j += text[j] === c ? 2 : 1;
      j = Math.min(n, j + 1);
      o += text.slice(i, j).replace(/[^\n'"]/g, 'x'); i = j;
    } else { o += c; i++; }
  }
  return o;
}

export function lex(src) {
  const out = [], n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && d === '-') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
    const p = i;
    if ((c === 'q' || c === 'Q') && d === "'") {
      const o = src[i + 2], cl = { '[': ']', '(': ')', '{': '}', '<': '>' }[o] ?? o;
      const j = src.indexOf(cl + "'", i + 3);
      if (j < 0) throw err('ORA-01756', [], p);
      out.push({ t: 'str', v: src.slice(i + 3, j), p, e: j + 2 }); i = j + 2; continue;
    }
    if (c === "'") {
      let v = ''; i++;
      for (;;) {
        if (i >= n) throw err('ORA-01756', [], p);
        if (src[i] === "'") { if (src[i + 1] === "'") { v += "'"; i += 2; continue; } i++; break; }
        v += src[i++];
      }
      out.push({ t: 'str', v, p, e: i }); continue;
    }
    if (c === '\u2018' || c === '\u2019' || c === '\u201c' || c === '\u201d' || c === '`')
      throw err('ORA-00911', [c], p, 'Es una comilla tipográfica o un acento, seguramente copiada de un PDF o de Word. Cámbiala por la comilla simple normal: \'');
    if (c === '"') {
      const j = src.indexOf('"', i + 1);
      if (j < 0) throw err('ORA-01740', [], p);
      const v = src.slice(i + 1, j);
      out.push({ t: 'id', v, u: v, q: true, p, e: j + 1 }); i = j + 1; continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(d ?? ''))) {
      const m = /^(\d+(\.(?!\.)\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      i += m[0].length;
      out.push({ t: 'num', v: Number(m[0]), p, e: i }); continue;
    }
    if (ID0.test(c)) {
      while (i < n && IDN.test(src[i])) i++;
      const v = src.slice(p, i);
      out.push({ t: 'id', v, u: v.toUpperCase(), p, e: i }); continue;
    }
    if (c === ':' && (ID0.test(d ?? '') || /\d/.test(d ?? ''))) {
      i++; const s = i; while (i < n && IDN.test(src[i])) i++;
      out.push({ t: 'bind', u: src.slice(s, i).toUpperCase(), p, e: i }); continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS.includes(two)) { i += 2; out.push({ t: 'op', v: two === '!=' || two === '^=' ? '<>' : two, p, e: i }); continue; }
    if ('+-*/(),.;=<>%@:[]'.includes(c)) { i++; out.push({ t: 'op', v: c, p, e: i }); continue; }
    throw err('ORA-00911', [c], p, c === '&' ? 'El «&» en SQL Developer pide un valor por pantalla. Aquí escribe el valor directamente.' : undefined);
  }
  out.push({ t: 'eof', p: n, e: n });
  return out;
}
