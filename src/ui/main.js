import { h, put, $, icon, toast, menu, dialog, confirmBox, download, pick } from './dom.js';
import { prefs, savePrefs, all, byId, base, addOwn, editOwn, removeOwn, Work, onQuota, backup, restoreBackup } from './store.js';
import { makeEditor, makeState, simpleEditor, setSchema, mark, jump, insert } from './editor.js';
import { results, checkView, dataTable, changes, bad } from './results.js';
import { split } from '../engine/engine.js';
import { typeText } from '../engine/values.js';
import { check } from '../engine/check.js';
import { dump, tableDDL } from '../engine/dump.js';
import TPL from './templates.js';
import './style.css';

let W, view, states = new Map(), panel = 'res', dataSel = null, saveT, exList = false;
let quotaMsg = false; onQuota(() => { if (!quotaMsg) { quotaMsg = true; toast('No queda sitio para guardar en el navegador. Haz una copia de seguridad desde «Más».'); } });
const later = () => { clearTimeout(saveT); saveT = setTimeout(() => W.save(), 400); };
const nice = (n) => (n === n.toUpperCase() ? n.toLowerCase().replace(/^\p{L}/u, (c) => c.toUpperCase()) : n), low = (n) => (n === n.toUpperCase() ? n.toLowerCase() : n);
const tab = () => W.tabs.find((t) => t.id === W.tab), exOf = (t) => t?.ex && W.db.ex.find((e) => e.id === t.ex);
const act = (cls, ic, label, fn, title) => h('button.btn', { class: cls, onclick: fn, title }, ic && icon(ic), h('span', label));

// ───── armazón ─────
function shell() {
  document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.style.setProperty('--side', (prefs.sideW ?? 340) + 'px');
  put($('#app'), h('header.top', h('h1', 'SQL Lab'), h('button.dbbtn', { id: 'dbbtn', 'aria-haspopup': 'true', title: 'Cambiar de base de datos', onclick: (e) => menu(e.currentTarget, dbMenu) }), h('div.tx', { id: 'tx' }), h('div.grow'),
    h('div.acts', h('button.tb', { id: 'undo', onclick: () => step('undo'), title: 'Deshacer la última ejecución, aunque sea un DROP o un COMMIT' }, icon('undo'), h('span', 'Deshacer')), h('button.tb', { id: 'redo', title: 'Volver a aplicar lo que has deshecho', onclick: () => step('redo') }, icon('redo'), h('span', 'Rehacer')), h('button.tb', { id: 'reset', onclick: reset, title: 'Dejar la base como recién creada' }, icon('reset'), h('span', 'Restablecer base')), h('button.tb', { 'aria-haspopup': 'true', onclick: (e) => menu(e.currentTarget, moreMenu) }, h('i', 'Más'), icon('down')))),
  h('div.body', h('aside', h('div.tabs', { role: 'tablist', id: 'sidetabs' }), h('div.side', { id: 'side' })), h('div.vbar', { role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Cambiar el ancho del panel', onpointerdown: dragSide, onkeydown: (e) => { const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (d) { e.preventDefault(); setSide((prefs.sideW ?? 340) + d); } } }),
    h('main', h('div.etabs', { id: 'etabs' }), h('div.edwrap', { id: 'edwrap' }, h('div.ebar', act('pri', 'play', 'Ejecutar', () => run('one'), 'La sentencia donde está el cursor, o lo seleccionado (Ctrl+Intro)'), act('', 'all', 'Ejecutar todo', () => run('all'), 'Toda la hoja, como un script (F5)'), h('span', { id: 'chk' }), h('div.grow'), h('button.btn.flat', { 'aria-haspopup': 'true', onclick: (e) => menu(e.currentTarget, tplMenu) }, 'Plantillas', icon('down'))), h('div.ed', { id: 'ed' })),
      h('div.bar', { id: 'bar', role: 'separator', tabIndex: 0, 'aria-orientation': 'horizontal', 'aria-label': 'Cambiar el tamaño del editor', onpointerdown: drag, onkeydown: (e) => { const d = { ArrowUp: -4, ArrowDown: 4 }[e.key]; if (d) { e.preventDefault(); setSplit(prefs.split + d); } } }), h('div.bottom', h('div.tabs', { role: 'tablist', id: 'btabs' }), h('div.pane', { id: 'pane', tabIndex: -1 })))));
  view = makeEditor($('#ed'), makeState('', hooks)); setSplit(prefs.split);
}
function setSplit(p) { prefs.split = Math.max(18, Math.min(82, p)); $('#edwrap').style.flexBasis = prefs.split + '%'; savePrefs(); }
function setSide(w) { prefs.sideW = Math.round(Math.max(230, Math.min(innerWidth * 0.5, w))); document.documentElement.style.setProperty('--side', prefs.sideW + 'px'); savePrefs(); }
function dragSide(e) { const b = e.currentTarget; b.setPointerCapture(e.pointerId); const mv = (x) => setSide(x.clientX); b.addEventListener('pointermove', mv); b.addEventListener('pointerup', () => b.removeEventListener('pointermove', mv), { once: true }); }
function drag(e) { const m = $('main').getBoundingClientRect(), top = $('#edwrap').getBoundingClientRect().top, b = e.currentTarget; b.setPointerCapture(e.pointerId); const mv = (x) => setSplit(((x.clientY - top) / m.height) * 100); b.addEventListener('pointermove', mv); b.addEventListener('pointerup', () => b.removeEventListener('pointermove', mv), { once: true }); }
const hooks = { run: (k) => run(k), change: (txt) => { const t = tab(); if (t) { t.text = txt; later(); } } };
function tabs(el, list, cur, pickFn) { put(el, list.map(([k, l, n]) => h('button', { role: 'tab', 'aria-selected': String(k === cur), onclick: () => pickFn(k) }, l, n ? h('span.n', n) : null))); }

// ───── cambiar de base ─────
function openDb(id) {
  if (W) { clearTimeout(saveT); W.save(); } const d = byId(id) ?? byId('biblioteca'); W = new Work(d); prefs.db = d.id; savePrefs(); states = new Map(); dataSel = null; exList = false; W.last = null; showTab(W.tab); refresh(); render();
}
function dbMenu(close) {
  const row = (d) => h('button.dbrow', { class: d.id === W.db.id ? 'on' : '', onclick: () => { close(); openDb(d.id); } }, h('b', d.name), h('em', d.own ? '' : d.origin.replace('Basada en el examen', 'Adaptada del')), h('span', d.own ? 'Creada por ti' : d.desc)); const mine = all().filter((d) => d.own), rest = all().filter((d) => !d.own); const it = (l, f) => h('button.mi', { onclick: () => { close(); f(); } }, l);
  return [mine.length ? [h('h3', 'Tus bases'), mine.map(row)] : null, h('h3', 'Segundo parcial'), rest.filter((d) => d.part === 2).map(row), h('h3', 'Primer parcial'), rest.filter((d) => d.part !== 2).map(row), h('hr'), it('Crear una base nueva…', () => dbForm()), it('Abrir un fichero .sql…', () => pick('.sql,.txt', (t, n) => dbForm(null, n.replace(/\.[^.]+$/, ''), t)))];
}
function moreMenu(close) {
  const it = (l, f) => h('button.mi', { onclick: () => { close(); f(); } }, l), dark = prefs.theme === 'dark';
  return [h('h3', W.db.name), W.db.own ? it('Editar el script…', () => dbForm(W.db)) : null, it('Duplicar tal como está ahora…', () => dbForm(null, `${W.db.name} (copia)`, dump(W.en.st))), it('Exportar a .sql', () => download(`${W.db.name}.sql`, dump(W.en.st))), W.db.own ? it('Eliminar esta base…', () => confirmBox('Eliminar la base', `Se borrará «${W.db.name}» con sus hojas y su historial. No se puede deshacer.`, 'Eliminar', () => { const d = W.db; clearTimeout(saveT); W = null; removeOwn(d); openDb('biblioteca'); }, true)) : null,
    h('h3', 'Copia de seguridad'), it('Guardar todo en un fichero', () => { W.save(); download('sql-lab-copia.json', backup()); }), it('Recuperar una copia…', () => pick('.json', (t) => { let ok; try { ok = JSON.parse(t).sqllab === 1; } catch { ok = false; } if (!ok) return toast('Ese fichero no es una copia de SQL Lab.'); confirmBox('Recuperar la copia', 'Se sustituirá todo lo que tienes ahora por lo que hay en la copia.', 'Recuperar', () => { try { clearTimeout(saveT); restoreBackup(t); W = null; location.reload(); } catch { toast('No se ha podido recuperar la copia. Todo sigue como estaba.'); } }, true); })),
    h('hr'), it(dark ? 'Usar tema claro' : 'Usar tema oscuro', () => { prefs.theme = dark ? 'light' : 'dark'; document.documentElement.dataset.theme = prefs.theme; savePrefs(); }), it('Cómo funciona', help)];
}
function dbForm(d, name = '', script = '') {
  const nm = h('input', { type: 'text', id: 'dbname', value: d?.name ?? name, placeholder: 'Por ejemplo, Hospital', autocomplete: 'off' }), box = h('div.sed'), msg = h('div', { id: 'dbmsg', role: 'alert' }); let ed, force = false;
  const go = (close) => {
    const n = nm.value.trim(), txt = ed.state.doc.toString(); if (!n) { put(msg, h('p.formerr', 'Ponle un nombre a la base.')); nm.focus(); return; }
    const b = base({ id: 'tmp' + Math.random(), script: txt }), probs = b.bad.filter((r) => !(/^\s*drop\b/i.test(r.piece.text) && /ORA-0(0942|2289|4043|4080|1418)/.test(r.error?.code ?? '')));
    if (probs.length && !force) { mark(ed, probs.map((r) => { const e = r.error ?? r.errors[0]; const p = r.piece.start + (e.p ?? 0); return { from: p, to: p + 1, message: `${e.line}\n${e.hint ?? ''}` }; })); const lineOf = (p) => ed.state.doc.lineAt(Math.min(p, ed.state.doc.length)).number; put(msg, h('p.formerr', `${probs.length} sentencia(s) del script dan error. Corrígelas o crea la base sin ellas.`), h('ul.probs', probs.slice(0, 20).map((r) => { const e = r.error ?? r.errors[0], p = r.piece.start + (e.p ?? 0); return h('li', h('button.link', { onclick: () => jump(ed, p) }, `Línea ${lineOf(p)}`), ` ${e.line}`, e.hint ? h('span', ` ${e.hint}`) : null); })), h('button.btn', { onclick: () => { force = true; go(close); } }, d ? 'Guardar sin esas sentencias' : 'Crear sin esas sentencias')); return; }
    close(); if (d) { editOwn(d, n, txt); if (W.db.id === d.id) { W.reset(); W.save(); W = null; } openDb(d.id); toast('Base actualizada. Tu estado anterior sigue en el Historial.'); } else { const x = addOwn(n, txt); openDb(x.id); toast(`Base «${n}» creada.`); }
  };
  dialog(d ? 'Editar la base' : 'Nueva base de datos', [h('label', { htmlFor: 'dbname' }, 'Nombre'), nm, h('p.lab', 'Script con los CREATE TABLE y los INSERT'), box, msg], (c) => [h('button.btn', { onclick: c }, 'Cancelar'), h('button.btn.pri', { onclick: () => { force = false; go(c); } }, d ? 'Guardar cambios' : 'Crear base')], 'wide'); ed = simpleEditor(box, d?.script ?? script); nm.focus();
}
const tplMenu = (close) => TPL.map(([n, t, code]) => h('button.dbrow', { onclick: () => { close(); insert(view, code); } }, h('b', n), h('span', t)));

// ───── hojas ─────
function showTab(id) {
  const t = W.tabs.find((x) => x.id === id) ?? W.tabs[0]; if (W.shown) states.set(W.shown, view.state); W.tab = W.shown = t.id; view.setState(states.get(t.id) ?? makeState(t.text, hooks)); schema(); renderTabs(); renderEx(); later();
}
function newTab(o = {}) { const id = Math.max(0, ...W.tabs.map((t) => t.id)) + 1; let n = 1; while (W.tabs.some((t) => t.title === `Hoja ${n}`)) n++; W.tabs.push({ id, title: `Hoja ${n}`, text: '', ...o }); showTab(id); view.focus(); }
function closeTab(t) { const i = W.tabs.indexOf(t); if (t.text === undefined) return; W.tabs.splice(i, 1); states.delete(t.id); if (!W.tabs.length) W.tabs.push({ id: t.id + 1, title: 'Hoja 1', text: '' }); if (W.tab === t.id) { W.shown = null; showTab((W.tabs[i] ?? W.tabs.at(-1)).id); } else renderTabs(); later(); if (t.text.trim()) toast(`Hoja «${t.title}» cerrada.`, ['Recuperar', () => { W.tabs.splice(i, 0, t); showTab(t.id); }]); }
function rename(t, el) { const i = h('input.ren', { value: t.title, 'aria-label': 'Nombre de la hoja' }); let done = false; const end = (ok) => { if (done) return; done = true; if (ok && i.value.trim()) t.title = i.value.trim(); renderTabs(); later(); }; i.onblur = () => end(true); i.onkeydown = (e) => { if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }; el.replaceWith(i); i.select(); }
function renderTabs() { put($('#etabs'), W.tabs.map((t) => h('div.et', { class: t.id === W.tab ? 'on' : '' }, h('button', { onclick: () => t.id !== W.tab && (showTab(t.id), t.ex ? (exList = false, prefs.side = 'ex') : null, panel === 'sol' && !t.ex ? (panel = 'res') : null, render()), ondblclick: (e) => rename(t, e.currentTarget), title: 'Doble clic para cambiar el nombre' }, t.title), h('button.ibtn.sm', { 'aria-label': `Cerrar ${t.title}`, onclick: () => closeTab(t) }, icon('x')))), h('button.ibtn', { 'aria-label': 'Hoja nueva', title: 'Hoja nueva', onclick: () => newTab() }, icon('plus'))); $('#etabs .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }

// ───── ejercicios ─────
function renderEx() { put($('#chk'), exOf(tab()) ? act('chk', 'check', 'Comprobar', doCheck, 'Compara tu código con la solución. No toca tu base.') : null); }
const solution = (ex) => h('div.sol', h('pre.code', ex.sol), ex.alts?.map((a) => [h('h4', 'También vale'), h('pre.code', a)]), ex.note ? h('p', ex.note) : null);
function openEx(ex) { const t = W.tabs.find((x) => x.ex === ex.id); if (t) showTab(t.id); else { const b = W.tabs.length === 1 && !W.tabs[0].ex && !W.tabs[0].text.trim() ? W.tabs[0] : null; if (b) { b.title = ex.title; b.ex = ex.id; showTab(b.id); } else newTab({ title: ex.title, ex: ex.id }); } exList = false; panel = 'res'; prefs.side = 'ex'; W.last = null; render(); $('#side').scrollTop = 0; view.focus(); }
function doCheck() {
  const ex = exOf(tab()), code = view.state.doc.toString(); let r; try { r = check(base(W.db).snap, ex, code); } catch (e) { console.error(e); r = { ok: false, title: 'No he podido comprobarlo', text: 'Ha fallado la comprobación, no tu código. Pruébalo a mano con Ejecutar.' }; }
  W.done[ex.id] = r.ok ? 'ok' : W.done[ex.id] === 'ok' ? 'ok' : 'try'; W.last = [checkView(r, ctx()), h('p.msg', 'La comprobación usa una copia limpia de la base, así que la tuya no ha cambiado.')]; mark(view, r.res ? diag(r.res) : []); panel = 'res'; render(); $('#pane').scrollTop = 0; later();
}

// ───── ejecutar ─────
const diag = (r) => (r.error ? r.error.all ?? [r.error] : r.errors ?? []).map((e) => { const p = r.piece.start + (e.p ?? 0), w = e.p === undefined ? r.piece.text.length : r.piece.text.slice(e.p).match(/^[\p{L}\p{N}_$#:.]+/u)?.[0].length ?? 1; return { from: p, to: p + w, message: `${e.line}${e.hint ? '\n' + e.hint : ''}` }; });
function ctx() { const doc = view.state.doc, sheet = W.tab, src = new Map([...W.en.st.triggers.values(), ...W.en.st.procs.values()].map((x) => [x.name, x.src])), cols = new Map([...W.en.st.tables.values()].map((t) => [t.name, t.cols])); return { lineOf: (p) => doc.lineAt(Math.min(p, doc.length)).number, jump: (p) => { if (W.tab !== sheet && W.tabs.some((t) => t.id === sheet)) showTab(sheet); jump(view, p); }, unit: (n) => src.get(n), colsOf: (n) => cols.get(n) }; }
function run(kind) {
  const doc = view.state.doc.toString(), sel = view.state.selection.main; let ps;
  if (kind === 'all') ps = split(doc); else if (!sel.empty) ps = split(doc.slice(sel.from, sel.to)).map((p) => ({ ...p, start: p.start + sel.from, end: p.end + sel.from })); else { const l = split(doc); ps = l.filter((p) => sel.head >= p.start && sel.head <= p.end); if (!ps.length) { const ln = view.state.doc.lineAt(sel.head).number; ps = l.filter((p) => p.end <= sel.head && view.state.doc.lineAt(Math.max(p.start, p.end - 1)).number >= ln - 1).slice(-1); } if (!ps.length) ps = l.filter((p) => p.start >= sel.head).slice(0, 1); if (!ps.length) ps = l.slice(-1); ps = ps.slice(0, 1); }
  if (!ps.length) { W.last = [h('p.none', 'No hay nada que ejecutar. Escribe una sentencia en el editor.')]; panel = 'res'; render(); return; }
  const c0 = ctx(), rs = ps.map((p) => W.en.exec(p)), c1 = ctx(); const c = { ...c1, unit: (n) => c1.unit(n) ?? c0.unit(n), colsOf: (n) => c1.colsOf(n) ?? c0.colsOf(n) };
  const chg = rs.filter((r) => !bad(r) && r.kind !== 'rows'), label = (chg[0] ?? rs[0]).piece.text.replace(/\s+/g, ' ').trim().slice(0, 70) + (chg.length > 1 ? ` y ${chg.length - 1} más` : ''); const changed = W.record(label); mark(view, rs.flatMap(diag)); W.last = results(rs, c); panel = 'res'; if (changed) refresh(); render(); $('#pane').scrollTop = 0; later();
  if (rs.length > 1) document.querySelector('#pane .card.ko')?.scrollIntoView({ block: 'nearest' });
}
function step(d) { const n = W.node(), id = d === 'undo' ? n.parent : n.next; if (!W.node(id)) return; if (d === 'undo') W.node(id).next = n.id; go(id, d === 'undo' ? `Deshecho: ${n.label}` : `Rehecho: ${W.node(id).label}`); }
function go(id, msg) { W.go(id); panel = 'data'; refresh(); render(); later(); toast(msg); }
function reset() { if (!W.reset()) return toast('La base ya está como recién creada.'); W.last = null; panel = 'data'; refresh(); render(); later(); toast('Base restablecida. Tus hojas no se han tocado.', ['Deshacer', () => step('undo')]); }
function endTx(k) { const p = split(k + ';')[0], r = W.en.exec(p); W.record(k); W.last = bad(r) ? results([r], { ...ctx(), lineOf: () => 1, jump() {} }) : null; panel = bad(r) ? 'res' : 'data'; refresh(); render(); later(); if (!bad(r)) toast(k === 'COMMIT' ? 'Cambios confirmados.' : 'Cambios descartados.'); }

// ───── pintar ─────
function schema() { const s = {}; for (const t of W.en.st.tables.values()) s[nice(t.name)] = t.cols.map((c) => low(c.name)); for (const v of W.en.st.views.values()) s[nice(v.name)] = (v.cols ?? []).map((c) => low(c.name ?? c)); setSchema(view, s); }
function refresh() { schema(); }
function render() {
  put($('#dbbtn'), h('b', W.db.name), icon('down')); document.title = `${W.db.name} · SQL Lab`; const dirty = W.en.dirty;
  put($('#tx'), dirty ? [h('span.pend', 'Cambios sin confirmar'), h('button.btn', { onclick: () => endTx('COMMIT') }, 'COMMIT'), h('button.btn', { onclick: () => endTx('ROLLBACK') }, 'ROLLBACK')] : null); $('#undo').disabled = !W.canUndo; $('#redo').disabled = !W.canRedo;
  tabs($('#sidetabs'), [['tables', 'Tablas'], ...(W.db.ex.length ? [['ex', 'Ejercicios']] : []), ['hist', 'Historial']], sideTab(), (k) => { if (k === 'ex' && sideTab() === 'ex') exList = true; prefs.side = k; savePrefs(); render(); }); put($('#side'), { tables: sideTables, ex: sideEx, hist: sideHist }[sideTab()]());
  const prev = W.prevTables(), T = [...W.en.st.tables.values()], ch = T.filter((t) => changes(t, prev?.get(t.name))).length; tabs($('#btabs'), [['res', 'Resultado'], ['data', 'Datos', ch ? `${ch} con cambios` : ''], ...(exOf(tab()) ? [['sol', 'Solución']] : [])], panel, (k) => { panel = k; render(); });
  if (panel === 'sol' && !exOf(tab())) panel = 'res';
  if (panel === 'sol') put($('#pane'), solution(exOf(tab()))); else if (panel === 'res') put($('#pane'), W.last ?? h('div.empty', h('p', 'Aquí sale el resultado de lo que ejecutes.'), h('p', h('kbd', 'Ctrl'), ' ', h('kbd', 'Intro'), ' ejecuta la sentencia donde está el cursor. ', h('kbd', 'F5'), ' ejecuta la hoja entera.')));
  else { const with_ = T.filter((t) => changes(t, prev?.get(t.name))); let s = T.find((t) => t.name === dataSel); if (!s || (with_.length && !with_.includes(s) && W.seen !== W.cur)) s = with_[0] ?? s ?? T[0]; W.seen = W.cur; dataSel = s?.name; put($('#pane'), !T.length ? h('p.none', 'Esta base no tiene tablas.') : [h('div.chips', T.map((t) => { const n = changes(t, prev?.get(t.name)); return h('button', { 'aria-pressed': String(t === s), class: n ? 'has' : '', onclick: () => { dataSel = t.name; render(); } }, nice(t.name), h('span.n', t.rows.size)); })), dataTable(s, prev?.get(s.name)), changes(s, prev?.get(s.name)) ? h('p.legend', h('span.lg.ins', 'nueva'), h('span.lg.chg', 'modificada'), h('span.lg.del', 'borrada'), 'respecto al estado anterior') : null]); }
}
const sideTab = () => (prefs.side === 'ex' && !W.db.ex.length ? 'tables' : prefs.side);
const code = (title, text) => dialog(title, h('pre.code', text), (c) => [h('button.btn', { onclick: c }, 'Cerrar'), h('button.btn.pri', { onclick: () => { c(); newTab({ title, text }); } }, 'Abrir en una hoja')], 'wide');
/** una relación escrita como en los enunciados: R(a: tipo, …), CP, CAj, VNN, Uni */
function relation(t) {
  const set = (c) => ['{', c.map(low).join(', '), '}'], key = (k, ...b) => h('div.k', h('dt', k), h('dd', b)), pk = t.cons.find((c) => c.type === 'P'), fk = t.cons.filter((c) => c.type === 'R'), uq = t.cons.filter((c) => c.type === 'U'), nn = t.cols.filter((c) => c.notNull && !pk?.cols.includes(c.name)).map((c) => c.name), ck = t.cons.filter((c) => c.type === 'C' && !c.nn);
  return h('section.rel', { id: 'rel-' + t.name }, h('p.def', h('button.rname', { title: 'Ver sus datos', onclick: () => { dataSel = t.name; panel = 'data'; W.seen = W.cur; render(); } }, nice(t.name)), ' (', t.cols.map((c, i) => [h('span', { class: pk?.cols.includes(c.name) ? 'at pk' : 'at' }, low(c.name)), h('span.ty', ': ' + typeText(c.type).toLowerCase()), i < t.cols.length - 1 ? ', ' : '']), ')'),
    h('dl', pk ? key('CP', set(pk.cols)) : null, uq.map((c) => key('Uni', set(c.cols))), nn.length ? key('VNN', set(nn)) : null, fk.map((c) => key('CAj', set(c.cols), ' → ', h('button.ref', { onclick: () => document.getElementById('rel-' + c.ref)?.scrollIntoView({ block: 'start' }) }, nice(c.ref)), c.onDelete ? h('small', ` al borrar: ${c.onDelete === 'CASCADE' ? 'en cascada' : 'a nulos'}`) : null)), ck.map((c) => key('RI', h('span', { title: c.name }, c.text)))),
    h('p.ra', `${t.rows.size} ${t.rows.size === 1 ? 'fila' : 'filas'}`, h('button.link', { onclick: () => code(nice(t.name), tableDDL(t)) }, 'Ver CREATE')));
}
const schemaView = () => { const T = [...W.en.st.tables.values()]; return T.length ? T.map(relation) : h('p.none', 'No hay tablas. Escribe un CREATE TABLE o usa «Restablecer base».'); };
function sideTables() {
  const st = W.en.st, unit = (list, title, on) => (list.length ? [h('h3', title), list.map((u) => h('button.unit', { onclick: () => on(u) }, h('span', nice(u.name)), status(u)))] : null);
  const status = (u) => { if (u.q) return null; const e = (u.table ? W.en.compileTrigger(u) : W.en.compileProc(u)).errors; return e?.length ? h('span.tag.ko', 'no compila') : u.enabled === false ? h('span.tag', 'desactivado') : u.table ? h('span.tag', `en ${nice(u.table)}`) : null; };
  return [unit([...st.triggers.values()], 'Disparadores', unitDlg), unit([...st.procs.values()], 'Procedimientos y funciones', unitDlg), unit([...st.views.values()], 'Vistas', (v) => code(nice(v.name), `CREATE OR REPLACE VIEW ${nice(v.name)} AS\n${v.text};`)), st.seqs.size ? [h('h3', 'Secuencias'), [...st.seqs.values()].map((s) => h('p.unit', nice(s.name)))] : null, st.triggers.size + st.procs.size + st.views.size + st.seqs.size ? h('h3', 'Tablas') : null, schemaView()];
}
const unitDlg = (u) => code(nice(u.name), `${u.src.trim()}\n/\n`);
function sideEx() {
  const cur = exOf(tab()); if (cur && !exList) return h('article.ex', h('button.link', { onclick: () => { exList = true; render(); } }, 'Todos los ejercicios'), h('h2', cur.title), cur.text.split('\n\n').map((p) => h('p', p)), h('h3', 'Esquema'), schemaView());
  const item = (e) => h('button.exi', { 'aria-current': cur === e ? 'true' : null, onclick: () => openEx(e) }, h('span', e.title), W.done[e.id] === 'ok' ? h('span.okm', { title: 'Lo tienes bien' }, 'hecho') : null); const co = W.db.ex.filter((e) => e.kind === 'code'), q = W.db.ex.filter((e) => e.kind !== 'code'); return [q.length ? [h('h3', 'Consultas y manipulación'), q.map(item)] : null, co.length ? [h('h3', 'Disparadores y PL/SQL'), co.map(item)] : null];
}
const hour = (t) => { const d = new Date(t), n = new Date(); return (d.toDateString() === n.toDateString() ? '' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) + ' ') + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); };
function sideHist() {
  const nm = h('input', { type: 'text', placeholder: 'Nombre del punto', 'aria-label': 'Nombre del punto de guardado' });
  return [h('p.note', 'Pulsa cualquier momento para dejar la base como estaba entonces. Volver atrás no borra nada.'), h('form.save', { onsubmit: (e) => { e.preventDefault(); W.node().name = nm.value.trim() || `Punto de las ${hour(Date.now())}`; render(); later(); toast('Estado guardado.'); } }, nm, h('button.btn', icon('save'), 'Guardar')), h('ol.hist', [...W.hist].reverse().map((x) => h('li', h('button', { 'aria-current': x.id === W.cur ? 'true' : null, onclick: () => x.id !== W.cur && go(x.id, `Has vuelto a: ${x.name ?? x.label}`) }, x.name ? h('b', x.name) : null, h('span.hl', x.label), h('span.ht', hour(x.t), x.dirty ? ', sin confirmar' : '')))))];
}
function help() {
  const li = (a, b) => h('li', h('b', a), ' ', b);
  dialog('Cómo funciona', h('div.help', h('ul', li('Ejecutar (Ctrl+Intro)', 'lanza la sentencia donde está el cursor, o lo que tengas seleccionado.'), li('Ejecutar todo (F5)', 'lanza la hoja entera, de arriba abajo.'), li('Deshacer', 'devuelve la base a como estaba antes de la última ejecución, aunque fuera un DROP TABLE o un COMMIT.'), li('Restablecer base', 'la deja como recién creada. Tus hojas de código no se tocan.'), li('Comprobar', 'prueba tu código de un ejercicio en una copia limpia y te dice qué caso falla.')),
    h('h3', 'Esto no es Oracle'), h('p', 'Es un motor hecho para practicar que imita a Oracle: mismos códigos de error, tablas mutantes, orden de los disparadores, restricciones diferidas y COMMIT automático en CREATE y DROP. Si algo existe en Oracle pero aquí no está, el error empieza por LAB. Ese error no significa que tu código esté mal.'), h('p', 'No están: paquetes, CREATE TYPE, MERGE, funciones OVER, CONNECT BY, ROLLUP, el (+) antiguo, FORALL, REF CURSOR y disparadores de DDL.'), h('h3', 'Dónde se guarda'), h('p', 'En este navegador. Si borras sus datos, se pierde. Desde «Más» puedes guardar una copia de seguridad.')), null);
}
addEventListener('keydown', (e) => { if (e.key === 'F5' && !e.defaultPrevented) { e.preventDefault(); if (!document.querySelector('dialog[open]')) run('all'); } });
addEventListener('pagehide', () => { if (W) W.save(); });
shell(); openDb(prefs.db);
