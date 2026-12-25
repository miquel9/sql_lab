import test from 'node:test'; import assert from 'node:assert/strict';
import DB from '../src/data/index.js'; import { buildBase, check } from '../src/engine/check.js'; import { Engine } from '../src/engine/engine.js'; import { dump } from '../src/engine/dump.js';
for (const d of DB) test('volcado de ' + d.id, () => {
  const e = new Engine(); e.restore(buildBase(d.script).snap);
  e.run("CREATE VIEW vv AS SELECT 1 a FROM DUAL WITH READ ONLY;\nCREATE VIEW v2 (b) AS SELECT a FROM vv;\nCREATE SEQUENCE ss;\nCREATE OR REPLACE FUNCTION ff RETURN NUMBER IS BEGIN RETURN 1; END;\n/"); if (d.ex.find((x) => x.kind === 'code')) e.run(d.ex.find((x) => x.kind === 'code').sol);
  const s1 = dump(e.st), b = buildBase(s1); assert.deepEqual(b.bad.map((r) => r.piece.text + (r.error?.line ?? r.errors[0].line)), []);
  const f = new Engine(); f.restore(b.snap); const norm = (x) => x.replace(/\s+/g, ' '); assert.equal(norm(dump(f.st)), norm(s1));
  for (const ex of d.ex.filter((x) => x.kind === 'query')) assert.ok(check(b.snap, ex, ex.sol).ok);
});
