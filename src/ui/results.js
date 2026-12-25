import { h, icon } from './dom.js';
import { Engine } from '../engine/engine.js';
const T = Engine.textOf;
export const cell = (v, cls = '') => (v === null ? h('td.null', { class: cls }, 'NULL') : h('td', { class: (typeof v === 'number' ? 'num ' : '') + cls }, typeof v === 'string' ? v.trimEnd() || '␣' : T(v)));
export function grid(cols, rows, { max = 500, cls = '' } = {}) {
  const tb = h('tbody'); let n = 0; const more = h('button.link', { onclick: () => add() }); const add = () => { for (const r of rows.slice(n, n + max)) tb.append(h('tr', r.map((v) => cell(v)))); n = Math.min(rows.length, n + max); more.textContent = `Ver más filas (quedan ${rows.length - n})`; more.hidden = n >= rows.length; }; add();
  return h('div.gridwrap', { class: cls }, h('div.scroll', { tabIndex: 0 }, h('table.grid', h('thead', h('tr', cols.map((c) => h('th', { class: c.type?.t === 'NUMBER' ? 'num' : '' }, c.name)))), tb)), rows.length ? null : h('p.none', 'Ninguna fila'), more);
}
const lineAt = (s, p) => s.slice(0, p).split('\n').length;
/** fragmento de código con la línea del error señalada */
function excerpt(src, p, first = 1) {
  const L = src.split('\n'), n = lineAt(src, p) - 1, col = p - (src.lastIndexOf('\n', p - 1) + 1), a = Math.max(0, n - 1), b = Math.min(L.length, n + 2);
  return h('pre.code', L.slice(a, b).map((l, i) => { const me = a + i === n; return h('div', { class: me ? 'bad' : '' }, h('span.ln', a + i + first), me ? [l.slice(0, col), h('mark', l.slice(col).match(/^[\p{L}\p{N}_$#:.]+|^./u)?.[0] ?? ' '), l.slice(col + (l.slice(col).match(/^[\p{L}\p{N}_$#:.]+|^./u)?.[0].length ?? 0))] : l); }));
}
const KIND = { trigger: 'el disparador', procedure: 'el procedimiento', function: 'la función', anon: 'el bloque' };
/** tarjeta de error. ctx: { base: línea inicial, src: texto, unit(name), jump(p) } */
export function errorCard(e, { text = '', first = 1, unit, jump } = {}) {
  const fr = (e.frames ?? []).filter((f) => f.unit), u = fr[0], us = u && unit?.(u.unit);
  return h('div.err', h('div.etop', h('strong', e.msg ? e.msg[0].toUpperCase() + e.msg.slice(1) : e.line), h('span.ecode', e.code)), e.hint ? h('p.ehint', e.hint) : null,
    e.p !== undefined && text ? h('div', excerpt(text, e.p, first), jump && h('button.link', { onclick: () => jump(e.p) }, `Ir a la línea ${lineAt(text, e.p) + first - 1}`)) : null,
    fr.map((f, i) => { const s = i === 0 ? us : unit?.(f.unit); return h('div.frame', h('p', `${i ? 'Llamado desde' : 'Ha saltado dentro de'} ${KIND[f.kind] ?? ''} `.replace('de el ', 'del '), h('b', f.unit)), s && f.p !== undefined ? excerpt(s, f.p) : null); }));
}
function values(cols, a, cls, other) { return h('tr', { class: cls }, h('th', cls === 'old' ? ':OLD' : ':NEW'), cols.map((c, j) => (a ? cell(a[j], other && T(a[j]) !== T(other[j]) ? 'chg' : '') : h('td.null', 'NULL')))); }
const OP = { INSERT: 'inserta en', UPDATE: 'modifica', DELETE: 'borra de' };
/** qué ha pasado: sentencias, disparadores y valores :OLD y :NEW */
export function trace(tr, colsOf) {
  if (!tr.some((x) => x.t === 'trg')) return null;
  const shown = tr.slice(0, 80);
  return h('details.trace', { open: true }, h('summary', 'Qué ha pasado, paso a paso'), h('ol', shown.map((x) => {
    const pad = { style: `--d:${x.depth}` };
    if (x.t === 'dml') return h('li.dml', { ...pad, class: x.failed ? 'ko' : '' }, h('span', h('b', x.op), ` ${OP[x.op] ?? ''} `, h('b', x.table), x.failed ? ' y falla' : `: ${x.n} ${x.n === 1 ? 'fila' : 'filas'}`, x.cause ? ` (${x.cause})` : ''));
    if (x.t === 'exc') return h('li.ko', pad, x.line); if (x.t !== 'trg') return null;
    const cols = colsOf(x.table), vals = x.row && cols && (x.old || x.new); const moved = x.before && x.new && x.before.some((v, j) => T(v) !== T(x.new[j]));
    return h('li.trg', { ...pad, class: x.err ? 'ko' : x.skipped ? 'skip' : '' }, h('span', h('b.tname', x.name), ` ${x.timing} ${x.op} ${x.row ? 'de fila' : 'de sentencia'}`, x.skipped ? ': no se ejecuta porque la condición WHEN no se cumple' : '', x.err ? h('em', ' ' + x.err) : '', moved ? ' y cambia :NEW' : ''), vals ? h('div.scroll', h('table.grid.on', h('thead', h('tr', h('th'), cols.map((c) => h('th', { class: c.type?.t === 'NUMBER' ? 'num' : '' }, c.name)))), h('tbody', values(cols, x.old, 'old', x.new), values(cols, x.new, 'new', x.old)))) : null);
  }), tr.length > shown.length ? h('li.rest', `… y ${tr.length - shown.length} pasos más`) : null));
}
const short = (s) => { const t = s.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim() || s.trim(); return t.length > 110 ? t.slice(0, 108) + '…' : t; };
export const bad = (r) => !!(r.error || r.errors?.length);
/** una sentencia ejecutada */
export function card(r, o) {
  const first = o.lineOf(r.piece.start), ctx = { text: r.piece.text, first, unit: o.unit, jump: (p) => o.jump(r.piece.start + p) }, ko = bad(r), errs = r.error ? r.error.all ?? [r.error] : r.errors ?? [];
  return h('section.card', { class: ko ? 'ko' : '' }, h('header', h('span.st', { 'aria-label': ko ? 'Error' : 'Correcto' }, icon(ko ? 'x' : 'check')), h('button.stmt', { title: 'Ir a esta sentencia', onclick: () => o.jump(r.piece.start) }, short(r.piece.text)), h('span.ms', `línea ${first}`)),
    r.msg && r.kind !== 'rows' ? h('p.msg', { class: ko ? 'warn' : '' }, r.msg) : null, errs.map((e) => errorCard(e, ctx)),
    r.rows && !r.error ? [grid(r.cols, r.rows), r.rows.length ? h('p.msg', `${r.rows.length} ${r.rows.length === 1 ? 'fila' : 'filas'}`) : null] : null,
    r.output?.length ? h('div.out', h('h4', 'DBMS_OUTPUT'), h('pre', r.output.join('\n'))) : null, r.warnings.map((w) => h('p.warnmsg', icon('warn'), w)), trace(r.trace ?? [], o.colsOf));
}
const quiet = (r) => !bad(r) && !r.rows && !r.output?.length && !r.warnings.length && !(r.trace ?? []).some((x) => x.t === 'trg');
export function results(rs, o) {
  const out = []; for (let i = 0; i < rs.length;) { let j = i; while (j < rs.length && quiet(rs[j])) j++; if (j - i > 4) { const g = rs.slice(i, j); out.push(h('details.group', h('summary', icon('check'), `${g.length} sentencias correctas seguidas`), h('ul', g.map((r) => h('li', h('button.stmt', { onclick: () => o.jump(r.piece.start) }, short(r.piece.text)), h('span', r.msg ?? '')))))); i = j; } else { out.push(card(rs[i], o)); i++; } }
  const k = rs.filter(bad).length; return [rs.length > 1 ? h('p.sum', { class: k ? 'ko' : 'ok' }, k ? `${k} de ${rs.length} sentencias con error` : `${rs.length} sentencias, todas correctas`) : null, ...out];
}
/** resultado de comprobar un ejercicio */
export function checkView(r, o) {
  const d = r.diff, tests = r.tests;
  return h('section.check', { class: r.ok ? 'ok' : 'ko' }, h('h3', icon(r.ok ? 'check' : 'x'), r.title), r.text ? h('p', r.text) : null, r.res ? (r.res.error ? r.res.error.all ?? [r.res.error] : r.res.errors).map((e) => errorCard(e, { text: r.res.piece.text, first: o.lineOf(r.res.piece.start), unit: o.unit, jump: (p) => o.jump(r.res.piece.start + p) })) : null,
    d?.missing?.length ? [h('h4', `Faltan ${d.missing.length} fila(s) que la solución sí da`), grid(r.cols, d.missing, { max: 8 })] : null, d?.extra?.length ? [h('h4', d.dup ? 'Filas repetidas' : `Sobran ${d.extra.length} fila(s) que tu código da de más`), grid(r.ucols, d.extra, { max: 8 })] : null,
    r.variant ? h('details', h('summary', 'Ver los datos con los que falla'), r.variant.map((t) => h('div', h('h4', t.name), grid(t.cols, t.rows, { max: 30 })))) : null,
    tests ? h('ul.tests', tests.map((t) => h('li', { class: t.ok ? 'ok' : 'ko' }, h('div.tn', icon(t.ok ? 'check' : 'x'), h('span', t.n)), t.ok ? null : h('div.why', h('p', t.why), t.run ? h('pre.code', t.run) : null, t.err ? errorCard(t.err.error, { unit: o.unit }) : null, t.exp ? h('div.cmp', h('div', h('h4', 'Tendría que quedar'), grid(t.exp.cols, t.exp.rows)), h('div', h('h4', 'Con tu código queda'), grid(t.act.cols, t.act.rows))) : null, t.expText ? h('div.cmp', h('div', h('h4', 'Tendría que escribir'), h('pre.code', t.expText.join('\n'))), h('div', h('h4', 'Tu código escribe'), h('pre.code', t.actText.join('\n') || '(nada)'))) : null)))) : null);
}
/** tabla con las filas nuevas, cambiadas y borradas desde el estado anterior */
export function dataTable(t, prev) {
  const old = prev?.rows ?? new Map(), sameCols = prev && prev.cols.map((c) => c.name).join() === t.cols.map((c) => c.name).join(), body = [];
  for (const [id, v] of t.rows) { const p = sameCols ? old.get(id) : null; if (!sameCols) body.push(h('tr', v.map((x) => cell(x)))); else if (!p) body.push(h('tr.ins', { title: 'Fila nueva' }, v.map((x) => cell(x)))); else body.push(h('tr', v.map((x, j) => { const ch = T(x) !== T(p[j]); const c = cell(x, ch ? 'chg' : ''); if (ch) c.prepend(h('s', T(p[j]).trimEnd() || 'NULL')); return c; }))); }
  if (sameCols) for (const [id, v] of old) if (!t.rows.has(id)) body.push(h('tr.del', { title: 'Fila borrada' }, v.map((x) => cell(x))));
  return h('div.gridwrap', h('div.scroll', { tabIndex: 0 }, h('table.grid', h('thead', h('tr', t.cols.map((c) => h('th', { class: c.type?.t === 'NUMBER' ? 'num' : '' }, c.name)))), h('tbody', body.slice(0, 1000)))), body.length ? null : h('p.none', 'La tabla está vacía'));
}
export function changes(t, prev) { if (!prev) return t.rows.size ? 0 : 0; let n = 0; for (const [id, v] of t.rows) { const p = prev.rows.get(id); if (!p || p.some((x, j) => T(x) !== T(v[j]))) n++; } for (const id of prev.rows.keys()) if (!t.rows.has(id)) n++; return n; }
