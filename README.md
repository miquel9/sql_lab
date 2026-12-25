# SQL Lab

Entorno para practicar SQL y PL/SQL (incluidos disparadores) sin instalar Oracle. Funciona entero en el navegador, sin servidor y sin conexión.

- Errores explicados en español, con la línea marcada.
- Traza de los disparadores paso a paso, con los valores de `:OLD` y `:NEW`.
- Deshacer cualquier ejecución, incluso un `DROP TABLE` o un `COMMIT`, y restablecer la base con un botón.
- Siete bases de datos con ejercicios y comprobación automática.

## Usarlo

Descarga `index.html` y ábrelo con doble clic.

## Añadir una base de datos

- **Desde la app:** pulsa el nombre de la base, arriba, y elige «Crear una base nueva…» para pegar un script o «Abrir un fichero .sql…». Se guarda en tu navegador.
- **Para que venga incluida, y con ejercicios:** añádela en `src/data/parcial1.js` o `src/data/parcial2.js` siguiendo las que ya hay y ejecuta `npm run build`.

## No es Oracle

Es un motor propio que imita su comportamiento, así que puede haber diferencias. Lo que Oracle tiene y aquí falta (paquetes, `MERGE`, funciones `OVER`, `CONNECT BY`…) da un error que empieza por `LAB`.

## Desarrollo

```
npm install
npm run build   # genera index.html
npm test
```

La letra es Atkinson Hyperlegible, con licencia OFL (`src/ui/licencias`).
