import p1 from './parcial1.js';
import p2, { extra } from './parcial2.js';
for (const d of p1) if (extra[d.id]) d.ex.push(...extra[d.id]);
export default [...p2, ...p1];
