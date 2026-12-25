const q = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : /^\d{4}-\d\d-\d\d$/.test(v) ? `DATE '${v}'` : /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(v) ? `TO_DATE('${v}','YYYY-MM-DD HH24:MI')` : `'${v.replace(/'/g, "''")}'`);
export const ins = (t, cols, rows) => rows.map((r) => `INSERT INTO ${t} (${cols}) VALUES (${r.map(q).join(', ')});`).join('\n') + '\n';
