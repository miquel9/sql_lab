// Comprobación de ejercicios comparando con la solución de referencia.
import { Engine, split } from './engine.js';
import { keyOf } from './values.js';

const fail = (rs) => rs.find((r) => r.error);
export function buildBase(script) {
  const e = new Engine(), res = e.run(script), bad = res.filter((r) => r.error || r.errors?.length); if (e.dirty) try { e.commit(); } catch { e.rollback(); }
  return { snap: e.snapshot(), bad, res };
}
const at = (snap) => { const e = new Engine(); e.maxMs = 4000; e.restore(snap); return e; };
const rowKey = (r) => r.map((v) => keyOf(typeof v === 'string' ? v.trimEnd() : v)).join('\u0001');

/** variante de los datos: quita filas al azar (y sus huérfanas) y pone a NULL algún valor opcional */
function vary(snap, seed) {
  let s = seed * 7919 + 17; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; const e = at(snap), T = [...e.st.tables.values()], p = 0.12 + (seed % 5) * 0.12;
  for (const t of T) for (const [id, v] of t.rows) { if (rnd() < p) { t.rows.delete(id); continue; } const w = v.slice(); let ch = false; t.cols.forEach((c, j) => { if (!c.notNull && !t.cons.some((k) => k.type !== 'C' && k.type !== 'R' && k.cols.includes(c.name)) && rnd() < 0.1) { w[j] = null; ch = true; } }); if (ch) t.rows.set(id, w); }
  for (let again = true; again;) { again = false; for (const t of T) for (const c of t.cons) { if (c.type !== 'R') continue; const keys = e.parentKeys(c), js = c.cols.map((x) => t.cols.findIndex((y) => y.name === x)); for (const [id, v] of t.rows) { if (js.some((j) => v[j] === null)) continue; const k = js.map((j) => keyOf(t.cols[j].type.t === 'CHAR' ? v[j].trimEnd() : v[j])).join('\u0001'); if (!keys.has(k)) { t.rows.delete(id); again = true; } } } }
  return e.snapshot();
}
function cmpRows(sol, usr, ordered) {
  if (sol.cols.length !== usr.cols.length) return { why: `Tu consulta devuelve ${usr.cols.length} columna(s) y se piden ${sol.cols.length} (${sol.cols.map((c) => c.name.toLowerCase()).join(', ')}).` };
  const a = sol.rows.map(rowKey), b = usr.rows.map(rowKey), cnt = new Map(); a.forEach((k) => cnt.set(k, (cnt.get(k) ?? 0) + 1)); const extra = []; b.forEach((k, i) => { const n = cnt.get(k) ?? 0; if (n) cnt.set(k, n - 1); else extra.push(usr.rows[i]); }); const missing = []; sol.rows.forEach((r, i) => { const n = cnt.get(a[i]) ?? 0; if (n) { cnt.set(a[i], n - 1); missing.push(r); } });
  if (extra.length || missing.length) { const as = new Set(a), dup = !missing.length && extra.every((r) => as.has(rowKey(r))); return { why: dup ? 'Salen filas repetidas. Seguramente falta un DISTINCT.' : 'El resultado no es el mismo.', extra, missing, dup }; }
  if (ordered && a.some((k, i) => k !== b[i])) return { why: 'Las filas son correctas, pero no están en el orden que se pide. Revisa el ORDER BY.' }; return null;
}
const tablesOf = (e) => [...e.st.tables.values()].map((t) => ({ name: t.name, cols: t.cols, rows: [...t.rows.values()] }));

export function check(base, ex, code) {
  const pieces = split(code);
  if (ex.kind === 'query') {
    const sel = pieces.filter((p) => /^\s*(\(|select\b|with\b)/i.test(p.text)).pop(); if (!sel) return { ok: false, title: 'No hay ninguna consulta que comprobar', text: 'Escribe un SELECT en esta pestaña.' };
    const runOn = (snap) => { const e = at(snap); return [e.exec(split(ex.sol)[0]), e.exec(sel)]; }; const [s, u] = runOn(base); if (u.error) return { ok: false, title: 'Tu consulta da un error', res: u };
    const ordered = /order\s+by/i.test(ex.sol); const d = cmpRows(s, u, ordered); if (d) return { ok: false, title: 'Todavía no es correcta', text: d.why, diff: d, cols: s.cols, ucols: u.cols };
    for (let i = 1; i <= 40; i++) { const v = vary(base, i), [s2, u2] = runOn(v); if (s2.error) continue; if (u2.error) return { ok: false, title: 'Funciona con estos datos, pero falla con otros', text: 'He probado tu consulta con otros datos y da un error.', res: u2, variant: tablesOf(at(v)) }; const d2 = cmpRows(s2, u2, ordered); if (d2) return { ok: false, title: 'Coincide con estos datos, pero falla con otros', text: `${d2.why} He quitado filas y puesto valores a NULL, y ahí tu consulta ya no da lo mismo que la solución.`, diff: d2, cols: s2.cols, ucols: u2.cols, variant: tablesOf(at(v)) }; }
    return { ok: true, title: 'Correcta', text: 'Da el mismo resultado que la solución con los datos de la base y con 40 variantes (menos filas, valores a NULL…).' };
  }
  if (ex.kind === 'dml') {
    const own = pieces.filter((p) => /^\s*(insert|update|delete)\b/i.test(p.text)); if (!own.length) return { ok: false, title: 'No hay ninguna sentencia que comprobar', text: 'Escribe el INSERT, UPDATE o DELETE en esta pestaña.' };
    for (let i = 0; i <= 25; i++) { const snap = i ? vary(base, i) : base, a = at(snap), b = at(snap); a.run(ex.sol); let bad; for (const p of own) { const r = b.exec(p); if (r.error) { bad = r; break; } } if (bad) return { ok: false, title: 'Tu sentencia da un error', res: bad }; for (const n of ex.tables) { const q = split(`SELECT * FROM ${n}`)[0], x = a.exec(q), y = b.exec(q), d = cmpRows(x, y, false); if (d) return { ok: false, title: i ? 'Coincide con estos datos, pero falla con otros' : 'Todavía no es correcta', text: `La tabla ${n} no queda igual que con la solución.`, diff: d, cols: x.cols, ucols: y.cols, variant: i ? tablesOf(at(snap)) : null }; } }
    return { ok: true, title: 'Correcta', text: 'Deja las tablas igual que la solución, con estos datos y con 25 variantes.' };
  }
  // código: se crean los objetos y se pasan pruebas; lo esperado lo dice la solución de referencia
  const mk = (text, mine) => { const e = at(base); if (ex.pre) e.run(ex.pre); const probs = []; let n = 0; for (const p of split(text)) { if (mine && !/^\s*(create|alter)\b/i.test(p.text)) continue; const nm = /^\s*create\s+(?:or\s+replace\s+)?(?:\w+\s+)*?(?:table|view|trigger|procedure|function|sequence)\s+"?([\p{L}\p{N}_$#]+)/iu.exec(p.text)?.[1]?.toUpperCase(); if (mine && nm && ex.skip?.includes(nm)) continue; const r = e.exec(p); n++; if (r.error || r.errors?.length) probs.push(r); } return { e, probs, n }; };
  const ref = mk(ex.sol, false), me = mk(code, true); if (!me.n) return { ok: false, title: 'No hay nada que comprobar', text: 'Escribe en esta pestaña los CREATE que pide el ejercicio.' }; if (me.probs.length) return { ok: false, title: 'No compila', res: me.probs[0] };
  const rs = ref.e.snapshot(), ms = me.e.snapshot(), out = [];
  for (const t of ex.tests) {
    const go = (snap) => { const e = at(snap), r = e.run(t.run), f = fail(r), text = r.flatMap((x) => x.output); return { f, text, probes: f && !t.app ? [] : (t.probe ?? []).map((q) => e.exec(split(q)[0])) }; }; const a = go(rs), b = go(ms), o = { n: t.n, run: t.run, ok: true };
    if (!!a.f !== !!b.f) { o.ok = false; o.why = a.f ? 'Había que rechazarlo y lo has aceptado.' : 'Tenía que funcionar y ha dado un error.'; o.err = b.f; } else if (a.f) { if (t.app && !b.f.error.app) { o.ok = false; o.err = b.f; o.why = b.f.error.code === 'ORA-04091' ? 'Se rechaza, pero por una tabla mutante y no por tu regla.' : 'Se rechaza, pero no con tu mensaje de RAISE_APPLICATION_ERROR.'; } else o.got = b.f.error.line; }
    else { for (let i = 0; i < a.probes.length; i++) { const x = a.probes[i], y = b.probes[i]; if (y.error) { o.ok = false; o.why = 'La comprobación da un error.'; o.err = y; break; } const d = cmpRows(x, y, /order\s+by/i.test(t.probe[i])); if (d) { o.ok = false; o.why = 'El resultado final no es el esperado.'; o.exp = x; o.act = y; break; } } if (o.ok && ex.out && a.text.map((x) => x.trimEnd()).join('\n') !== b.text.map((x) => x.trimEnd()).join('\n')) { o.ok = false; o.why = 'Lo que escribe por pantalla no coincide.'; o.expText = a.text; o.actText = b.text; } }
    out.push(o);
  }
  const k = out.filter((x) => x.ok).length; return { ok: k === out.length, title: k === out.length ? 'Correcto: pasa todas las pruebas' : `Pasa ${k} de ${out.length} pruebas`, tests: out };
}
