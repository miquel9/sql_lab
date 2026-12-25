import test from 'node:test'; import assert from 'node:assert/strict';
class LS { get length() { return Object.keys(this).length; } key(i) { return Object.keys(this)[i]; } getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; } setItem(k, v) { this[k] = String(v); } removeItem(k) { delete this[k]; } }
Object.defineProperty(globalThis, 'localStorage', { value: new LS(), configurable: true });
const { Work, byId, backup, restoreBackup } = await import('../src/ui/store.js');
test('guardar, copiar y recuperar', () => {
  const w = new Work(byId('biblioteca')); w.en.run('DELETE FROM Autor;'); w.record('x'); w.tabs[0].text = 'hola'; w.save(); const b = backup();
  localStorage.removeItem('sqllab:w:biblioteca'); assert.equal(new Work(byId('biblioteca')).en.st.tables.get('AUTOR').rows.size, 4);
  restoreBackup(b); const r = new Work(byId('biblioteca')); assert.equal(r.en.st.tables.get('AUTOR').rows.size, 0); assert.equal(r.tabs[0].text, 'hola'); assert.ok(r.en.dirty); r.go(r.node().parent); assert.equal(r.en.st.tables.get('AUTOR').rows.size, 4);
  assert.throws(() => restoreBackup('{"sqllab":1,"datos":{"sqllab:x":"{"}}')); assert.ok(localStorage.getItem('sqllab:w:biblioteca'));
});
test('el historial se recorta sin perder los puntos con nombre', () => { const w = new Work(byId('taxis')); w.en.run('DELETE FROM Revision;'); w.record('a'); w.node().name = 'mío'; for (let i = 0; i < 80; i++) { w.en.run(`UPDATE Taxi SET km_rev = ${i + 1};`); w.record('u' + i); } assert.ok(w.hist.length <= 60); assert.ok(w.hist.some((x) => x.name === 'mío')); while (w.canUndo) w.go(w.node().parent); assert.ok(w.node().base); });
