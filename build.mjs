// Junta todo en un único fichero HTML que se abre con doble clic.
import { build } from 'esbuild'; import { writeFileSync } from 'node:fs';
const r = await build({ entryPoints: ['src/ui/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2022', write: false, outdir: 'x', charset: 'utf8', legalComments: 'none', loader: { '.woff2': 'dataurl' } });
const js = r.outputFiles.find((f) => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--'), css = r.outputFiles.find((f) => f.path.endsWith('.css')).text;
const html = `<!DOCTYPE html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>SQL Lab</title>\n<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='5' fill='%231f4a3d'/%3E%3Cpath d='M6 8c0-1.400 2.700-2.500 6-2.500s6 1.100 6 2.500-2.700 2.500-6 2.500S6 9.400 6 8zv8c0 1.400 2.700 2.500 6 2.500s6-1.100 6-2.500V8M6 12c0 1.400 2.700 2.500 6 2.500s6-1.100 6-2.500' fill='none' stroke='white' stroke-width='1.600'/%3E%3C/svg%3E">\n<style>${css}</style>\n</head>\n<body>\n<div id="app"></div>\n<script>${js}</script>\n</body>\n</html>\n`;
// index.html es la web publicada; SQL Lab.html, la misma copia para abrir en local
for (const f of ['index.html', 'SQL Lab.html']) writeFileSync(f, html);
console.log('index.html', (html.length / 1024).toFixed(0) + ' KB');
