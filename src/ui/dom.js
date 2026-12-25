/** h('div.clase', {onclick, title…}, hijos…) — el texto siempre va como texto, nunca como HTML */
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.'), e = document.createElement(tag || 'div'); if (cls.length) e.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props.nodeType || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const k in props ?? {}) { const v = props[k]; if (v === undefined || v === null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className += ' ' + v; else if (k in e && !k.startsWith('aria') && k !== 'role') e[k] = v; else e.setAttribute(k, v === true ? '' : v); }
  e.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false)); return e;
}
export const put = (el, ...kids) => { el.replaceChildren(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false)); return el; };
export const $ = (s) => document.querySelector(s);
const ICON = { play: 'M7 5l11 7-11 7z', all: 'M4 5l8 7-8 7zM12 5l8 7-8 7z', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3', reset: 'M4 4v6h6M4.5 10A8 8 0 1112 20a8 8 0 01-7-4', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', check: 'M5 12.5l4.5 4.5L19 7.5', down: 'M6 9l6 6 6-6', right: 'M9 6l6 6-6 6', sun: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M16 12a4 4 0 11-8 0 4 4 0 018 0z', db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3', save: 'M6 4h12v16l-6-4-6 4z', help: 'M9 9a3 3 0 115 2.2c-1 .8-2 1.3-2 2.8M12 17.5v.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z', warn: 'M12 4l9 16H3zM12 10v4M12 17v.5' };
export function icon(n) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic' + (n === 'play' || n === 'all' ? ' fill' : '')); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[n]); s.append(p); return s; }
let tt; export function toast(msg, act) { document.querySelector('.toast')?.remove(); clearTimeout(tt); const t = h('div.toast', { role: 'status' }, h('span', msg), act && h('button', { onclick: () => { t.remove(); act[1](); } }, act[0])); document.body.append(t); tt = setTimeout(() => t.remove(), act ? 7000 : 3500); }
export function menu(btn, build) {
  const old = document.querySelector('.menu'); if (old) { const same = old.btn === btn; old.close(); if (same) return; }
  const m = h('div.menu'); m.btn = btn; const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !m.contains(e.target) && !btn.contains(e.target)) m.close(); };
  m.close = () => { m.remove(); btn.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', off, true); removeEventListener('keydown', off, true); if (m.contains(document.activeElement)) btn.focus(); };
  put(m, build(m.close)); document.body.append(m); btn.setAttribute('aria-expanded', 'true'); const r = btn.getBoundingClientRect(); m.style.top = r.bottom + 6 + 'px'; m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.maxHeight = innerHeight - r.bottom - 20 + 'px'; addEventListener('pointerdown', off, true); addEventListener('keydown', off, true);
}
export function dialog(title, body, actions, cls = '') {
  const d = h('dialog', { class: cls, 'aria-label': title }), close = () => { d.close(); d.remove(); }; d.addEventListener('cancel', () => setTimeout(() => d.remove())); 
  d.append(h('div.dhead', h('h2', title), h('button.ibtn', { 'aria-label': 'Cerrar', onclick: close }, icon('x'))), h('div.dbody', body), actions ? h('div.dfoot', actions(close)) : ''); document.body.append(d); d.showModal(); return close;
}
export function confirmBox(title, text, label, fn, danger) { dialog(title, h('p', text), (c) => [h('button.btn', { onclick: c }, 'Cancelar'), h('button.btn', { class: danger ? 'danger' : 'pri', onclick: () => { c(); fn(); } }, label)], 'small'); }
export function download(name, text) { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
/** abre un fichero de texto; SQL Developer suele guardar en Windows-1252 */
export function pick(accept, fn) { const i = h('input', { type: 'file', accept, onchange: async () => { const f = i.files[0]; if (!f) return; const b = await f.arrayBuffer(); let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('windows-1252').decode(b); } fn(t.replace(/\r\n?/g, '\n'), f.name); } }); i.click(); }
