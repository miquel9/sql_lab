// Bases de datos, historial de estados y guardado en el navegador.
import BUILTIN from '../data/index.js';
import { Engine, serialize, deserialize } from '../engine/engine.js';
import { buildBase } from '../engine/check.js';

const K = 'sqllab:', get = (k, d) => { try { return JSON.parse(localStorage.getItem(K + k)) ?? d; } catch { return d; } };
let warned = null; export const onQuota = (f) => { warned = f; };
const set = (k, v) => { localStorage.setItem(K + k, JSON.stringify(v)); };

export const prefs = get('prefs', { theme: 'light', db: 'biblioteca', side: 'tables', split: 44 });
export const savePrefs = () => { try { set('prefs', prefs); } catch { warned?.(); } };
export let own = get('own', []);
const saveOwn = () => { try { set('own', own); return true; } catch { warned?.(); return false; } };
export const all = () => [...own, ...BUILTIN];
export const byId = (id) => all().find((d) => d.id === id);

const baseCache = new Map();
export function base(d) { if (!baseCache.has(d.id)) baseCache.set(d.id, buildBase(d.script)); return baseCache.get(d.id); }
export function addOwn(name, script, desc = '') { const d = { id: 'mia-' + Date.now().toString(36), name, script, desc, own: true, ex: [] }; own = [d, ...own]; saveOwn(); return d; }
export function editOwn(d, name, script) { d.name = name; d.script = script; baseCache.delete(d.id); saveOwn(); }
export function removeOwn(d) { own = own.filter((x) => x !== d); baseCache.delete(d.id); saveOwn(); localStorage.removeItem(K + 'w:' + d.id); }

/** espacio de trabajo de una base: motor, pestañas e historial en árbol (nada se pierde al deshacer) */
export class Work {
  constructor(d) {
    this.db = d; this.en = new Engine(); this.en.maxMs = 3000; const w = get('w:' + d.id, null);
    if (w) { this.hist = w.hist; this.cur = w.cur; this.tabs = w.tabs; this.tab = w.tab; this.done = w.done ?? {}; this.n = w.n; try { this.en.restore(deserialize(this.node().s)); return; } catch (e) { console.error(e); } }
    this.hist = []; this.n = 0; this.cur = null; this.done ??= {}; this.tabs ??= null; this.en.restore(base(d).snap); this.push('Base recién creada', null, true);
    this.tabs ??= [{ id: 1, title: 'Hoja 1', text: '' }]; this.tab ??= 1;
  }
  node(...a) { const id = a.length ? a[0] : this.cur; return this.hist.find((x) => x.id === id); }
  push(label, parent = this.cur, base) { const s = serialize(this.en.snapshot()); this.hist.push({ id: ++this.n, label, parent, s, t: Date.now(), base, dirty: this.en.dirty }); const p = this.node(parent); if (p) p.next = this.n; this.cur = this.n; this.trim(60); }
  trim(max) { while (this.hist.length > max) { const i = this.hist.findIndex((x) => !x.name && !x.base && x.id !== this.cur); if (i < 0) break; const x = this.hist[i]; for (const y of this.hist) { if (y.parent === x.id) y.parent = x.parent; if (y.next === x.id) y.next = x.next; } this.hist.splice(i, 1); } }
  /** guarda el estado si ha cambiado algo desde el último */
  record(label) { if (serialize(this.en.snapshot()) === this.node().s) return false; this.push(label); return true; }
  go(id) { this.cur = id; this.en.restore(deserialize(this.node().s)); }
  get canUndo() { return !!this.node(this.node().parent); }
  get canRedo() { return !!this.node(this.node().next); }
  reset() { this.en.restore(base(this.db).snap); return this.record('Base restablecida'); }
  prevTables() { const p = this.node(this.node().parent); return p ? (p.st ??= null) ?? deserialize(p.s).st.tables : null; }
  save() {
    const w = { cur: this.cur, tabs: this.tabs, tab: this.tab, done: this.done, n: this.n };
    for (const max of [60, 25, 8, 2]) { this.trim(max); try { set('w:' + this.db.id, { ...w, hist: this.hist.map(({ st, ...x }) => x) }); return true; } catch { /* no cabe: se recorta el historial */ } } warned?.(); return false;
  }
}
export const backup = () => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(K)) o[k] = localStorage.getItem(k); } return JSON.stringify({ sqllab: 1, datos: o }); };
export function restoreBackup(txt) { const o = JSON.parse(txt); if (o.sqllab !== 1 || !o.datos) throw new Error('formato'); const ks = Object.entries(o.datos).filter(([k, v]) => k.startsWith(K) && typeof v === 'string'); for (const [, v] of ks) JSON.parse(v); const old = backup(); try { for (const k of Object.keys(localStorage)) if (k.startsWith(K)) localStorage.removeItem(k); for (const [k, v] of ks) localStorage.setItem(k, v); } catch (e) { for (const k of Object.keys(localStorage)) if (k.startsWith(K)) localStorage.removeItem(k); for (const [k, v] of Object.entries(JSON.parse(old).datos)) localStorage.setItem(k, v); throw e; } }
