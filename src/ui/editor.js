import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { sql, SQLDialect } from '@codemirror/lang-sql';
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentUnit, indentService } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { setDiagnostics, lintGutter } from '@codemirror/lint';
import { tags as T } from '@lezer/highlight';

const Oracle = SQLDialect.define({
  keywords: 'add after all alter and any as asc before begin between body bulk by cascade case check close collect column comment commit compound constraint constraints continue create cross current cursor declare default deferrable deferred delete desc disable distinct drop each else elsif enable end escape exception exec execute exists exit fetch first for foreign found from full function goto grant group having if immediate in index initially inner insert instead intersect into is isopen join key last left like limit loop minus modify natural next not notfound null nulls of on only open or order out outer pragma primary procedure raise references rename replace return returning reverse right rollback row rowcount rownum rows rowtype savepoint select sequence serveroutput set show some start statement subtype table then to transaction trigger truncate type union unique update using values view when where while with work'.trim(),
  types: 'binary_integer boolean char clob date float integer int nchar number numeric nvarchar2 pls_integer real smallint timestamp varchar varchar2',
  builtin: 'inserting updating deleting new old dbms_output put_line put raise_application_error no_data_found too_many_rows dup_val_on_index zero_divide value_error invalid_number invalid_cursor cursor_already_open others sqlcode sqlerrm sysdate systimestamp dual user nvl nvl2 decode coalesce nullif to_char to_date to_number upper lower initcap substr instr length trim ltrim rtrim lpad rpad round trunc mod abs ceil floor power sqrt sign greatest least add_months months_between last_day next_day extract count sum avg min max',
  doubleQuotedStrings: false, caseInsensitiveIdentifiers: true, operatorChars: '*+-%<>!=&|~^/:', specialVar: '', identifierQuotes: '"',
});
const style = HighlightStyle.define([{ tag: [T.keyword, T.operatorKeyword], class: 'c-kw' }, { tag: T.typeName, class: 'c-ty' }, { tag: [T.standard(T.name), T.special(T.name)], class: 'c-fn' }, { tag: T.string, class: 'c-st' }, { tag: [T.number, T.bool, T.null], class: 'c-nu' }, { tag: [T.lineComment, T.blockComment], class: 'c-co' }]);
let schema = {}; const lang = new Compartment();
const langExt = () => sql({ dialect: Oracle, schema, upperCaseKeywords: true });

/** columnas tras «:NEW.» y «:OLD.»: las de la tabla del disparador que se está escribiendo */
function newOld(cx) {
  const m = cx.matchBefore(/:(new|old)\.[\p{L}\p{N}_]*/iu); if (!m) return null;
  const before = cx.state.sliceDoc(0, m.from), on = [...before.matchAll(/\bon\s+([\p{L}\p{N}_$#]+)\s*(?:for\s+each|compound|declare|begin|when|referencing|$)/giu)].pop(); const cols = on && Object.entries(schema).find(([k]) => k.toLowerCase() === on[1].toLowerCase())?.[1]; if (!cols) return null;
  return { from: m.from + m.text.indexOf('.') + 1, options: cols.map((c) => ({ label: c, type: 'property' })) };
}
export function setSchema(view, s) { schema = s; view.dispatch({ effects: lang.reconfigure(langExt()) }); }
const common = (label) => [lineNumbers(), highlightSpecialChars(), history(), drawSelection(), bracketMatching(), closeBrackets(), indentUnit.of('  '), indentService.of((c, pos) => { const l = c.lineAt(pos, -1); return /^\s*/.exec(l.text)[0].length; }), syntaxHighlighting(style), highlightActiveLine(), highlightActiveLineGutter(), lang.of(langExt()), EditorState.languageData.of(() => [{ autocomplete: newOld }]), autocompletion({ activateOnTypingDelay: 150 }), EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }), keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab])];
export function makeState(text, { run, change }) { return EditorState.create({ doc: text, extensions: [keymap.of([{ key: 'Mod-Enter', run: () => (run('one'), true) }, { key: 'F5', run: () => (run('all'), true), preventDefault: true }]), lintGutter(), common('Editor SQL'), EditorView.updateListener.of((u) => { if (u.docChanged) change(u.state.doc.toString()); })] }); }
export const makeEditor = (parent, state) => new EditorView({ parent, state });
export const simpleEditor = (parent, text) => new EditorView({ parent, state: EditorState.create({ doc: text, extensions: common('Script SQL') }) });
export function mark(view, list) { const n = view.state.doc.length; view.dispatch(setDiagnostics(view.state, list.map((d) => ({ ...d, from: Math.min(d.from, n), to: Math.min(Math.max(d.to, d.from), n), severity: 'error' })))); }
export function jump(view, pos) { pos = Math.min(pos, view.state.doc.length); view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) }); view.focus(); }
export function insert(view, text) { const r = view.state.selection.main, d = view.state.doc, pre = r.from && d.sliceString(r.from - 1, r.from) !== '\n' ? '\n\n' : ''; view.dispatch({ changes: { from: r.from, to: r.to, insert: pre + text }, selection: { anchor: r.from + pre.length }, scrollIntoView: true }); view.focus(); }
