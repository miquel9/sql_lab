import test from 'node:test'; import assert from 'node:assert/strict';
import DB from '../src/data/index.js'; import { buildBase, check } from '../src/engine/check.js'; import { Engine, serialize, deserialize, split } from '../src/engine/engine.js';
for (const db of DB) {
  const b = buildBase(db.script);
  test(`${db.id}: el script se crea sin errores`, () => assert.deepEqual(b.bad.map((r) => r.piece.text.slice(0, 60) + ' → ' + (r.error?.line ?? r.errors)), []));
  for (const ex of db.ex) for (const [i, s] of [ex.sol, ...(ex.alts ?? [])].entries()) test(`${db.id}/${ex.id} solución ${i}`, () => {
    const r = check(b.snap, ex, s); assert.ok(r.ok, JSON.stringify({ t: r.title, x: r.text, e: r.res?.error?.line ?? r.res?.errors?.map((e) => e.line + '@' + e.p), h: r.res?.error?.hint, f: r.tests?.filter((x) => !x.ok).map((x) => [x.n, x.why, x.err?.error?.line]), d: r.diff }, null, 1));
    if (ex.kind === 'query' && i === 0) { const e = new Engine(); e.restore(b.snap); const q = e.exec(split(s)[0]); assert.ok(q.rows.length > 0, 'la consulta no devuelve ninguna fila con los datos iniciales'); }
    if (ex.kind === 'code') { const e = new Engine(); e.restore(b.snap); if (ex.pre) e.run(ex.pre); const ref = new Engine(); void ref; }
  });
  test(`${db.id}: guardar y cargar`, () => { const s = deserialize(serialize(b.snap)); const e = new Engine(); e.restore(s); for (const t of e.st.tables.keys()) { const r = e.exec(split(`SELECT * FROM ${t}`)[0]); assert.ok(!r.error); } for (const ex of db.ex) { assert.ok(check(s, ex, ex.sol).ok, ex.id); } });
}
