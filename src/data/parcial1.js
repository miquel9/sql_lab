import { ins } from './util.js';

const taxis = {
  id: 'taxis', name: 'Cooperativa de taxis', origin: 'Examen 23/11/2026', part: 1,
  desc: 'Taxis, taxistas, talleres y revisiones. Es el esquema de tu primer parcial de este curso.',
  script: `-- Cooperativa de taxis (primer parcial, 23/11/2026)
CREATE TABLE Taxi (
   matrícula  VARCHAR2(8)  CONSTRAINT pk_taxi PRIMARY KEY,
   tfno       VARCHAR2(9)  CONSTRAINT uk_taxi_tfno UNIQUE,
   km_rev     NUMBER(6)    CONSTRAINT nn_taxi_km NOT NULL);

CREATE TABLE Taxista (
   dni        VARCHAR2(9)  CONSTRAINT pk_taxista PRIMARY KEY,
   nombre     VARCHAR2(40) CONSTRAINT nn_taxista_nombre NOT NULL,
   tfno       VARCHAR2(9),
   dirección  VARCHAR2(60),
   edad       NUMBER(3));

CREATE TABLE Taller (
   codt         VARCHAR2(5)  CONSTRAINT pk_taller PRIMARY KEY,
   nombre       VARCHAR2(40),
   tfno         VARCHAR2(9),
   responsable  VARCHAR2(40) CONSTRAINT nn_taller_resp NOT NULL);

CREATE TABLE Conduce (
   dni        VARCHAR2(9)  CONSTRAINT fk_conduce_taxista REFERENCES Taxista (dni),
   matrícula  VARCHAR2(8)  CONSTRAINT nn_conduce_mat NOT NULL
                           CONSTRAINT fk_conduce_taxi REFERENCES Taxi (matrícula),
   fecha      DATE,
   h_inicio   DATE         CONSTRAINT nn_conduce_ini NOT NULL,
   h_fin      DATE,
   CONSTRAINT pk_conduce PRIMARY KEY (dni, fecha));

CREATE TABLE Revision (
   codt       VARCHAR2(5)  CONSTRAINT nn_revision_codt NOT NULL
                           CONSTRAINT fk_revision_taller REFERENCES Taller (codt),
   matrícula  VARCHAR2(8)  CONSTRAINT fk_revision_taxi REFERENCES Taxi (matrícula),
   fecha      DATE,
   CONSTRAINT pk_revision PRIMARY KEY (matrícula, fecha));

${ins('Taxi', 'matrícula, tfno, km_rev', [['1111AAA', '600000001', 50000], ['2222BBB', '600000002', 75000], ['3333CCC', '600000003', 30000], ['4444DDD', null, 120000], ['5555EEE', '600000005', 15000]])}
${ins('Taxista', 'dni, nombre, tfno, dirección, edad', [['10000001A', 'Marta López Gil', '611000001', 'C/ Colón 4', 41], ['10000002B', 'Luis Pérez Soler', '963000002', 'C/ Xàtiva 12', 35], ['10000003C', 'Ana López Vidal', '611000003', null, 52], ['10000004D', 'Jordi Ferrer Mas', null, 'Av. Blasco Ibáñez 20', 29], ['10000005E', 'Carmen Ruiz Pla', '611000005', 'C/ Sagunt 8', 47], ['10000006F', 'Pau Navarro Ros', '963000003', 'C/ Cuba 31', 33]])}
${ins('Taller', 'codt, nombre, tfno, responsable', [['T01', 'Mecánicas Turia', '963000001', 'Vicente Ruiz Mora'], ['T02', 'AutoXúquer', '963000002', 'Elena García Tur'], ['T03', 'Taller Montgó', '963000003', 'Ramón Gil Peris'], ['T04', 'Neumáticos Sud', null, 'Isabel Ruiz Cano']])}
${ins('Conduce', 'dni, matrícula, fecha, h_inicio, h_fin', [
    ['10000001A', '1111AAA', '2026-10-01', '2026-10-01 08:00', '2026-10-01 16:00'], ['10000001A', '1111AAA', '2026-10-02', '2026-10-02 08:00', '2026-10-02 16:00'], ['10000001A', '2222BBB', '2026-10-05', '2026-10-05 08:00', '2026-10-05 15:00'], ['10000001A', '3333CCC', '2026-11-03', '2026-11-03 09:00', '2026-11-03 17:00'],
    ['10000002B', '1111AAA', '2026-10-01', '2026-10-01 16:30', '2026-10-01 23:30'], ['10000002B', '2222BBB', '2026-10-02', '2026-10-02 16:00', '2026-10-02 23:00'], ['10000002B', '2222BBB', '2026-10-06', '2026-10-06 08:00', '2026-10-06 16:00'], ['10000002B', '3333CCC', '2026-09-28', '2026-09-28 08:00', '2026-09-28 14:00'],
    ['10000003C', '3333CCC', '2026-10-15', '2026-10-15 07:00', '2026-10-15 15:00'], ['10000003C', '3333CCC', '2025-10-20', '2025-10-20 07:00', '2025-10-20 15:00'], ['10000003C', '1111AAA', '2026-09-10', '2026-09-10 07:00', '2026-09-10 15:00'],
    ['10000004D', '4444DDD', '2026-10-10', '2026-10-10 10:00', '2026-10-10 18:00'], ['10000004D', '4444DDD', '2026-10-11', '2026-10-11 10:00', null], ['10000005E', '4444DDD', '2026-10-12', '2026-10-12 08:00', '2026-10-12 16:00']])}
${ins('Revision', 'codt, matrícula, fecha', [['T01', '1111AAA', '2026-01-10'], ['T02', '1111AAA', '2026-01-18'], ['T02', '1111AAA', '2026-01-27'], ['T01', '2222BBB', '2026-01-15'], ['T02', '2222BBB', '2026-03-02'], ['T03', '3333CCC', '2026-01-09'], ['T03', '3333CCC', '2026-02-11'], ['T04', '4444DDD', '2026-05-20'], ['T01', '1111AAA', '2025-01-12']])}
COMMIT;
`,
  ex: [
    { id: 'tx1', kind: 'query', pts: '0,25', title: 'Taxistas «López» en octubre', text: "Obtener la matrícula de los taxis y el nombre de los taxistas que los condujeron durante el mes de octubre de 2026, siempre y cuando el nombre de esos taxistas contenga la palabra 'López'. Los resultados deben mostrarse ordenados por el nombre del taxista.",
      sol: "SELECT DISTINCT C.matrícula, T.nombre\nFROM Taxista T JOIN Conduce C ON T.dni = C.dni\nWHERE T.nombre LIKE '%López%'\n  AND EXTRACT(MONTH FROM C.fecha) = 10\n  AND EXTRACT(YEAR FROM C.fecha) = 2026\nORDER BY T.nombre;",
      alts: ["SELECT DISTINCT C.matrícula, T.nombre\nFROM Taxista T, Conduce C\nWHERE T.dni = C.dni\n  AND T.nombre LIKE '%López%'\n  AND C.fecha BETWEEN '01/10/2026' AND '31/10/2026'\nORDER BY T.nombre;"] },
    { id: 'tx2', kind: 'query', pts: '0,35', title: 'Taxis no revisados por «Ruiz»', text: "Obtener la matrícula de los taxis, así como el dni y el nombre de los taxistas que los han conducido, siempre y cuando no hayan sido revisados en ningún taller cuyo responsable contenga el apellido 'Ruiz' en su nombre.",
      sol: "SELECT DISTINCT C.matrícula, T.dni, T.nombre\nFROM Conduce C JOIN Taxista T ON C.dni = T.dni\nWHERE NOT EXISTS (\n  SELECT *\n  FROM Revision R JOIN Taller TL ON R.codt = TL.codt\n  WHERE R.matrícula = C.matrícula\n    AND TL.responsable LIKE '%Ruiz%');",
      alts: ["SELECT DISTINCT Ta.matrícula, T.dni, T.nombre\nFROM Taxi Ta JOIN Conduce C ON Ta.matrícula = C.matrícula\n  JOIN Taxista T ON C.dni = T.dni\nWHERE Ta.matrícula NOT IN (\n  SELECT R.matrícula\n  FROM Revision R JOIN Taller TL ON R.codt = TL.codt\n  WHERE TL.responsable LIKE '%Ruiz%');"], note: 'Hace falta DISTINCT: un taxista puede haber conducido el mismo taxi varios días. Ojo: la solución del PDF tiene alguna errata (usa T.matrícula, que no existe en Taxista).' },
    { id: 'tx3', kind: 'query', pts: '0,5', title: 'Quién ha conducido más cada taxi', text: 'Obtener, para los taxis que han sido conducidos por más de un taxista, la matrícula del taxi, su teléfono y el dni y nombre del taxista que más veces lo ha conducido.',
      sol: 'SELECT Ta.matrícula, Ta.tfno, T.dni, T.nombre\nFROM Taxi Ta JOIN Conduce C ON Ta.matrícula = C.matrícula\n  JOIN Taxista T ON C.dni = T.dni\nWHERE (SELECT COUNT(DISTINCT C2.dni)\n       FROM Conduce C2\n       WHERE C2.matrícula = Ta.matrícula) > 1\nGROUP BY Ta.matrícula, Ta.tfno, T.dni, T.nombre\nHAVING COUNT(C.fecha) = (SELECT MAX(COUNT(C3.fecha))\n                         FROM Conduce C3\n                         WHERE C3.matrícula = Ta.matrícula\n                         GROUP BY C3.dni);' },
    { id: 'tx4', kind: 'query', pts: '0,75', title: 'Han conducido todos los del taller T01', text: "Obtener el DNI y el nombre de los taxistas que han conducido todos los taxis que han sido revisados alguna vez en el taller de código 'T01'.",
      sol: "SELECT T.dni, T.nombre\nFROM Taxista T\nWHERE NOT EXISTS (\n  SELECT *\n  FROM Revision R\n  WHERE R.codt = 'T01'\n    AND NOT EXISTS (\n      SELECT *\n      FROM Conduce C\n      WHERE C.dni = T.dni AND C.matrícula = R.matrícula))\n  AND EXISTS (SELECT * FROM Revision R WHERE R.codt = 'T01');",
      alts: ["SELECT T.dni, T.nombre\nFROM Taxista T\nWHERE (SELECT COUNT(DISTINCT R.matrícula)\n       FROM Revision R JOIN Conduce C ON C.matrícula = R.matrícula\n       WHERE R.codt = 'T01' AND C.dni = T.dni)\n    = (SELECT COUNT(DISTINCT R2.matrícula) FROM Revision R2 WHERE R2.codt = 'T01')\n  AND 0 < (SELECT COUNT(*) FROM Revision R3 WHERE R3.codt = 'T01');"], note: 'El «todos» se escribe como «no existe ninguno que no». El EXISTS final evita que salgan todos los taxistas cuando T01 no ha revisado nada.' },
    { id: 'tx5', kind: 'query', pts: '0,4', title: 'Taxis con 3 o más revisiones en enero', text: 'Obtener la matrícula del taxi, los km_rev del taxi y el número de veces que ha sido revisado durante el mes de enero de 2026, si al menos ha ido a revisión 3 veces en ese periodo.',
      sol: 'SELECT Ta.matrícula, Ta.km_rev, COUNT(R.fecha) AS num_revisiones\nFROM Taxi Ta JOIN Revision R ON Ta.matrícula = R.matrícula\nWHERE EXTRACT(MONTH FROM R.fecha) = 1\n  AND EXTRACT(YEAR FROM R.fecha) = 2026\nGROUP BY Ta.matrícula, Ta.km_rev\nHAVING COUNT(R.fecha) >= 3;' },
    { id: 'tx6', kind: 'query', pts: '0,65', title: 'Taxistas y revisiones de cada taxi', text: 'Obtener, para cada uno de los taxis presentes en la base de datos, la matrícula, el teléfono, el número de taxistas distintos que lo han conducido y el número de revisiones que ha pasado.',
      sol: 'SELECT Ta.matrícula, Ta.tfno,\n  COUNT(DISTINCT C.dni) AS num_taxistas,\n  COUNT(DISTINCT R.fecha) AS num_revisiones\nFROM Taxi Ta\n  LEFT JOIN Conduce C ON Ta.matrícula = C.matrícula\n  LEFT JOIN Revision R ON Ta.matrícula = R.matrícula\nGROUP BY Ta.matrícula, Ta.tfno;',
      alts: ['SELECT Ta.matrícula, Ta.tfno,\n  (SELECT COUNT(DISTINCT C.dni) FROM Conduce C WHERE C.matrícula = Ta.matrícula) AS num_taxistas,\n  (SELECT COUNT(*) FROM Revision R WHERE R.matrícula = Ta.matrícula) AS num_revisiones\nFROM Taxi Ta;'], note: 'Al unir dos tablas hijas a la vez las filas se multiplican: por eso los dos COUNT llevan DISTINCT.' },
    { id: 'tx7', kind: 'query', pts: '0,75', title: 'Quien ha llevado más taxis distintos', text: 'Obtener el DNI, el nombre y el número de taxis distintos conducidos por el taxista o taxistas que hayan conducido el mayor número de taxis distintos.',
      sol: 'SELECT T.dni, T.nombre, COUNT(DISTINCT C.matrícula) AS num_taxis\nFROM Taxista T JOIN Conduce C ON T.dni = C.dni\nGROUP BY T.dni, T.nombre\nHAVING COUNT(DISTINCT C.matrícula) = (\n  SELECT MAX(COUNT(DISTINCT C2.matrícula))\n  FROM Conduce C2\n  GROUP BY C2.dni);' },
    { id: 'tx8', kind: 'dml', pts: '0,35', title: 'Añadir -EXP a algunos nombres', text: "Actualizar el nombre de los taxistas añadiendo '-EXP' a su nombre, de aquellos taxistas cuyo teléfono no coincida con el teléfono de ningún taller que haya revisado algún taxi.", tables: ['TAXISTA'],
      sol: "UPDATE Taxista T\nSET T.nombre = T.nombre || '-EXP'\nWHERE NOT EXISTS (\n  SELECT *\n  FROM Taller TL JOIN Revision R ON TL.codt = R.codt\n  WHERE TL.tfno = T.tfno);", note: "La solución del PDF escribe T.nombre+'-EXP'. En Oracle eso da ORA-01722: para unir textos se usa ||. Además, con NOT IN los taxistas sin teléfono NO se actualizan (NULL NOT IN … nunca es verdadero) y con NOT EXISTS sí. Aquí se comprueba la versión NOT EXISTS." },
  ],
};

const natacion = {
  id: 'natacion', name: 'Liga de natación', origin: 'Examen 17/11/2025', part: 1, desc: 'Clubes, nadadores, competiciones y pruebas.',
  script: `-- Liga de natación (primer parcial, 17/11/2025)
-- El enunciado pide también acciones al MODIFICAR (ON UPDATE). Oracle no las tiene.
CREATE TABLE Entrenador (
   dni     CHAR(9)      CONSTRAINT pk_entrenador PRIMARY KEY,
   nombre  VARCHAR2(50) CONSTRAINT nn_entrenador_nombre NOT NULL,
   edad    NUMBER(3));

CREATE TABLE Club (
   id_club     CHAR(4)      CONSTRAINT pk_club PRIMARY KEY,
   nomclub     VARCHAR2(50) CONSTRAINT nn_club_nom NOT NULL CONSTRAINT uk_club_nom UNIQUE,
   entrenador  CHAR(9)      CONSTRAINT fk_club_entrenador REFERENCES Entrenador (dni) ON DELETE SET NULL,
   sede        VARCHAR2(50));

CREATE TABLE Nadador (
   dni     CHAR(9)      CONSTRAINT pk_nadador PRIMARY KEY,
   nombre  VARCHAR2(50),
   genero  VARCHAR2(10) CONSTRAINT nn_nadador_gen NOT NULL,
   edad    NUMBER(3)    CONSTRAINT nn_nadador_edad NOT NULL,
   club    CHAR(4)      CONSTRAINT fk_nadador_club REFERENCES Club (id_club) ON DELETE SET NULL);

CREATE TABLE Competicion (
   id_comp    CHAR(4)      CONSTRAINT pk_competicion PRIMARY KEY,
   nombre     VARCHAR2(50) CONSTRAINT nn_comp_nombre NOT NULL,
   temporada  VARCHAR2(9)  CONSTRAINT nn_comp_temp NOT NULL,
   fecha      DATE,
   sede       VARCHAR2(50));

CREATE TABLE Prueba (
   id_prueba    CHAR(4)      CONSTRAINT pk_prueba PRIMARY KEY,
   competicion  CHAR(4)      CONSTRAINT nn_prueba_comp NOT NULL
                             CONSTRAINT fk_prueba_comp REFERENCES Competicion (id_comp) ON DELETE CASCADE,
   genero       VARCHAR2(10) CONSTRAINT nn_prueba_gen NOT NULL,
   distancia    NUMBER(5)    CONSTRAINT nn_prueba_dist NOT NULL,
   estilo       VARCHAR2(15) CONSTRAINT nn_prueba_est NOT NULL);

CREATE TABLE Compite (
   nadador  CHAR(9)     CONSTRAINT fk_compite_nadador REFERENCES Nadador (dni) ON DELETE CASCADE,
   prueba   CHAR(4)     CONSTRAINT fk_compite_prueba REFERENCES Prueba (id_prueba) ON DELETE CASCADE,
   nserie   NUMBER(2),
   ncalle   NUMBER(2),
   tiempo   NUMBER(6,2),
   CONSTRAINT pk_compite PRIMARY KEY (nadador, prueba));

${ins('Entrenador', 'dni, nombre, edad', [['20000001A', 'Rosa Martí', 45], ['20000002B', 'Sergi Bou', 38], ['20000003C', 'Nuria Cebrián', 51]])}
${ins('Club', 'id_club, nomclub, entrenador, sede', [['C001', 'CN Turia', '20000001A', 'Piscina Benicalap'], ['C002', 'Delfines Alzira', '20000002B', 'Piscina Alzira'], ['C003', 'Marítim Dénia', null, 'Piscina Dénia'], ['C004', 'CN Morella', null, null]])}
${ins('Nadador', 'dni, nombre, genero, edad, club', [['30000001A', 'Laia Sanchis', 'Femenino', 19, 'C001'], ['30000002B', 'Berta Oliver', 'Femenino', 22, 'C002'], ['30000003C', 'Irene Moll', 'Femenino', 17, 'C003'], ['30000004D', 'Hugo Ribes', 'Masculino', 21, 'C001'], ['30000005E', 'Álex Peiró', 'Masculino', 17, 'C002'], ['30000006F', 'Biel Costa', 'Masculino', 24, 'C003'], ['30000007G', 'Noa Prats', 'Femenino', 20, null]])}
${ins('Competicion', 'id_comp, nombre, temporada, fecha, sede', [['K001', 'Trofeo Otoño', '2025-2026', '2025-10-18', 'Piscina Benicalap'], ['K002', 'Copa Invierno', '2025-2026', '2025-12-13', 'Piscina Alzira'], ['K003', 'Copa Femenina', '2025-2026', '2026-01-17', 'Piscina Dénia']])}
${ins('Prueba', 'id_prueba, competicion, genero, distancia, estilo', [['P001', 'K001', 'Femenino', 100, 'Libre'], ['P002', 'K001', 'Masculino', 100, 'Libre'], ['P003', 'K001', 'Masculino', 200, 'Braza'], ['P004', 'K002', 'Femenino', 100, 'Espalda'], ['P005', 'K002', 'Masculino', 100, 'Espalda'], ['P006', 'K002', 'Mixto', 200, 'Libre'], ['P007', 'K003', 'Femenino', 50, 'Libre']])}
${ins('Compite', 'nadador, prueba, nserie, ncalle, tiempo', [['30000001A', 'P001', 1, 4, 58.31], ['30000002B', 'P001', 1, 5, 57.9], ['30000003C', 'P001', 1, 3, 61.02], ['30000001A', 'P004', 1, 4, 65.4], ['30000007G', 'P004', 1, 5, 57.9], ['30000004D', 'P002', 1, 4, 52.1], ['30000004D', 'P003', 1, 4, 135.77], ['30000005E', 'P002', 1, 5, 53.44], ['30000005E', 'P005', 1, 4, 59.03], ['30000006F', 'P002', 1, 3, 55.2], ['30000002B', 'P006', 1, 2, 128.6], ['30000006F', 'P006', 1, 3, 121.15], ['30000003C', 'P007', 1, 4, 27.8]])}
COMMIT;
`,
  ex: [
    { id: 'na1', kind: 'query', pts: '0,25', title: 'Nadadores de clubes sin entrenador', text: 'Obtener, para los nadadores que pertenecen a un club sin entrenador, el dni y el nombre del nadador ordenado por el dni.', sol: 'SELECT N.dni, N.nombre\nFROM Nadador N JOIN Club C ON N.club = C.id_club\nWHERE C.entrenador IS NULL\nORDER BY N.dni;', alts: ['SELECT n.dni, n.nombre\nFROM Nadador n\nWHERE n.club IN (SELECT c.id_club FROM Club c WHERE c.entrenador IS NULL)\nORDER BY n.dni;'] },
    { id: 'na2', kind: 'query', pts: '0,25', title: 'Los más jóvenes', text: 'Obtener el dni y el nombre del nadador/a o nadadores/as más jóvenes.', sol: 'SELECT dni, nombre\nFROM Nadador\nWHERE edad = (SELECT MIN(edad) FROM Nadador);' },
    { id: 'na3', kind: 'query', pts: '0,5', title: 'Entrenadores sin club', text: 'Obtener el nombre de los entrenadores/as que no entrenan en ningún club.', sol: 'SELECT E.nombre\nFROM Entrenador E\nWHERE NOT EXISTS (SELECT *\n                  FROM Club C\n                  WHERE C.entrenador = E.dni);', alts: ['SELECT E.nombre\nFROM Entrenador E\nWHERE E.dni NOT IN (SELECT C.entrenador\n                    FROM Club C\n                    WHERE C.entrenador IS NOT NULL);'], note: 'Con NOT IN hay que quitar los NULL de la subconsulta: si hay uno solo, no sale ninguna fila.' },
    { id: 'na4', kind: 'query', pts: '0,75', title: 'Mejor tiempo femenino en 100 m', text: "Obtener el dni y el nombre de la nadadora o nadadoras con mejor (menor) tiempo en cualquier prueba de género 'Femenino' de 100 metros.", sol: "SELECT DISTINCT N.dni, N.nombre\nFROM Nadador N JOIN Compite C ON N.dni = C.nadador\n  JOIN Prueba P ON C.prueba = P.id_prueba\nWHERE P.genero = 'Femenino' AND P.distancia = 100\n  AND C.tiempo = (SELECT MIN(C2.tiempo)\n                  FROM Compite C2 JOIN Prueba P2 ON C2.prueba = P2.id_prueba\n                  WHERE P2.genero = 'Femenino' AND P2.distancia = 100);" },
    { id: 'na5', kind: 'query', pts: '1', title: 'Todas las masculinas de una competición', text: "Obtener los dnis y los nombres de los nadadores que han competido en todas las pruebas de género 'Masculino' realizadas en una competición.", sol: "SELECT DISTINCT N.dni, N.nombre\nFROM Nadador N, Competicion C\nWHERE NOT EXISTS (\n    SELECT * FROM Prueba P\n    WHERE P.competicion = C.id_comp AND P.genero = 'Masculino'\n      AND NOT EXISTS (\n        SELECT * FROM Compite Co\n        WHERE Co.nadador = N.dni AND Co.prueba = P.id_prueba))\n  AND EXISTS (\n    SELECT * FROM Prueba P\n    WHERE P.competicion = C.id_comp AND P.genero = 'Masculino');", alts: ["SELECT N.dni, N.nombre\nFROM Nadador N\nWHERE EXISTS (\n  SELECT * FROM Competicion C\n  WHERE (SELECT COUNT(*) FROM Prueba P\n         WHERE P.competicion = C.id_comp AND P.genero = 'Masculino')\n      = (SELECT COUNT(*) FROM Prueba P, Compite Co\n         WHERE P.competicion = C.id_comp AND Co.nadador = N.dni\n           AND Co.prueba = P.id_prueba AND P.genero = 'Masculino')\n    AND (SELECT COUNT(*) FROM Prueba P\n         WHERE P.competicion = C.id_comp AND P.genero = 'Masculino') > 0);"] },
    { id: 'na6', kind: 'query', pts: '0,75', title: 'Nadadores y pruebas de cada club', text: 'Obtener para todos los clubes de la base de datos, el nombre del club, el número de nadadores y nadadoras que pertenecen a ese club y el número de pruebas distintas en las que han competido sus nadadores y nadadoras.', sol: 'SELECT C.nomclub, COUNT(DISTINCT N.dni) AS "Nadadores",\n  COUNT(DISTINCT O.prueba) AS "Pruebas"\nFROM Club C LEFT JOIN Nadador N ON C.id_club = N.club\n  LEFT JOIN Compite O ON N.dni = O.nadador\nGROUP BY C.nomclub;' },
    { id: 'na7', kind: 'code', pts: '0,5', title: 'Crear la tabla Club', text: 'Escribe la sentencia en SQL para crear la tabla Club del esquema. Elige la longitud de los atributos que consideres adecuada.\n\nClub(id_club, nomclub, entrenador, sede)  CP: {id_club}  Uni: {nomclub}  VNN: {nomclub}  CAj: {entrenador} → Entrenador(dni), borrado a nulos.\n\nPara probarla aquí llámala CLUB2 (CLUB ya existe).', needs: 'CLUB2',
      sol: 'CREATE TABLE Club2 (\n  id_club    CHAR(10) CONSTRAINT pk_club2 PRIMARY KEY,\n  nomclub    VARCHAR2(50) CONSTRAINT nn_club2 NOT NULL CONSTRAINT uk_club2 UNIQUE,\n  entrenador CHAR(9) CONSTRAINT fk_club2 REFERENCES Entrenador (dni) ON DELETE SET NULL,\n  sede       VARCHAR2(100));', note: 'El examen es de SQL estándar y por eso pide también ON UPDATE SET NULL. Oracle no lo admite, así que aquí se deja fuera.',
      tests: [{ n: 'Insertar un club normal', run: "INSERT INTO Club2 VALUES ('A1','Club A','20000001A','Sede A');", probe: ['SELECT COUNT(*) FROM Club2'] }, { n: 'Clave primaria repetida', run: "INSERT INTO Club2 VALUES ('A1','Club A',NULL,NULL);\nINSERT INTO Club2 VALUES ('A1','Club B',NULL,NULL);" }, { n: 'Nombre repetido', run: "INSERT INTO Club2 VALUES ('A1','Club A',NULL,NULL);\nINSERT INTO Club2 VALUES ('A2','Club A',NULL,NULL);" }, { n: 'Nombre nulo', run: "INSERT INTO Club2 VALUES ('A1',NULL,NULL,NULL);" }, { n: 'Entrenador inexistente', run: "INSERT INTO Club2 VALUES ('A1','Club A','99999999X',NULL);" }, { n: 'Club sin entrenador ni sede', run: "INSERT INTO Club2 VALUES ('A1','Club A',NULL,NULL);" }, { n: 'Borrar el entrenador lo pone a nulos', run: "INSERT INTO Club2 VALUES ('A1','Club A','20000003C',NULL);\nDELETE FROM Entrenador WHERE dni = '20000003C';", probe: ['SELECT entrenador FROM Club2'] }] },
  ],
};

const aeropuerto = {
  id: 'aeropuerto', name: 'Aeropuerto', origin: 'Examen 16/12/2024', part: 1, desc: 'Compañías de bajo coste, aviones, pilotos y vuelos.',
  script: `-- Aeropuerto (parcial UD2, 16/12/2024)
CREATE TABLE Compañia (
   cod_comp  CHAR(4)      CONSTRAINT pk_compañia PRIMARY KEY,
   nombre    VARCHAR2(20),
   telefono  CHAR(9)      CONSTRAINT nn_comp_tel NOT NULL);

CREATE TABLE Avion (
   cod_avion  CHAR(8)      CONSTRAINT pk_avion PRIMARY KEY,
   modelo     VARCHAR2(15),
   plazas     NUMBER(4),
   fecha_rev  DATE         CONSTRAINT nn_avion_rev NOT NULL,
   cod_comp   CHAR(4)      CONSTRAINT nn_avion_comp NOT NULL
                           CONSTRAINT fk_avion_comp REFERENCES Compañia (cod_comp));

CREATE TABLE Piloto (
   cod_piloto   CHAR(6)      CONSTRAINT pk_piloto PRIMARY KEY,
   nombre       VARCHAR2(20) CONSTRAINT nn_piloto_nom NOT NULL,
   direccion    VARCHAR2(40),
   telefono     CHAR(9)      CONSTRAINT nn_piloto_tel NOT NULL,
   horas_vuelo  NUMBER(8,2)  CONSTRAINT nn_piloto_horas NOT NULL);

CREATE TABLE Personal_cabina (
   cod_personal  CHAR(6)      CONSTRAINT pk_personal PRIMARY KEY,
   nombre        VARCHAR2(20) CONSTRAINT nn_personal_nom NOT NULL,
   direccion     VARCHAR2(40),
   telefono      CHAR(9)      CONSTRAINT nn_personal_tel NOT NULL);

CREATE TABLE Destino (
   aeropuerto  VARCHAR2(20),
   ciudad      VARCHAR2(10),
   pais        VARCHAR2(10) CONSTRAINT nn_destino_pais NOT NULL,
   CONSTRAINT pk_destino PRIMARY KEY (aeropuerto, ciudad));

CREATE TABLE Vuelo (
   cod_vuelo     CHAR(8)     CONSTRAINT pk_vuelo PRIMARY KEY,
   cod_avion     CHAR(8)     CONSTRAINT fk_vuelo_avion REFERENCES Avion (cod_avion),
   cod_piloto    CHAR(6)     CONSTRAINT nn_vuelo_piloto NOT NULL
                             CONSTRAINT fk_vuelo_piloto REFERENCES Piloto (cod_piloto),
   fecha_salida  DATE,
   duracion      NUMBER(5,1),
   aeropuerto    VARCHAR2(20),
   ciudad        VARCHAR2(10),
   CONSTRAINT fk_vuelo_destino FOREIGN KEY (aeropuerto, ciudad) REFERENCES Destino (aeropuerto, ciudad));

CREATE TABLE Asistencia_vuelo (
   cod_personal  CHAR(6) CONSTRAINT fk_asis_personal REFERENCES Personal_cabina (cod_personal),
   cod_vuelo     CHAR(8) CONSTRAINT fk_asis_vuelo REFERENCES Vuelo (cod_vuelo),
   funcion       VARCHAR2(15),
   CONSTRAINT pk_asistencia PRIMARY KEY (cod_personal, cod_vuelo));

${ins('Compañia', 'cod_comp, nombre, telefono', [['VLG', 'Vueling', '900000001'], ['RYR', 'Ryanair', '900000002'], ['VOE', 'Volotea', '900000003']])}
${ins('Avion', 'cod_avion, modelo, plazas, fecha_rev, cod_comp', [['AV000001', 'A320', 180, '2024-10-01', 'VLG'], ['AV000002', 'A320', 180, '2024-09-12', 'VLG'], ['AV000003', 'A319', 144, '2024-08-30', 'VLG'], ['AV000004', 'A321', 220, '2024-11-02', 'VLG'], ['AV000005', 'A320', 180, '2024-07-15', 'VLG'], ['AV000006', 'ATR72', 70, '2024-06-20', 'VLG'], ['AV000007', 'B737', 189, '2024-10-10', 'RYR'], ['AV000008', 'B737', 189, '2024-05-04', 'RYR'], ['AV000009', 'ATR42', 48, '2024-10-22', 'VOE']])}
${ins('Piloto', 'cod_piloto, nombre, direccion, telefono, horas_vuelo', [['PI0001', 'Marc Soler', 'C/ Major 3', '610000001', 5400], ['PI0002', 'Lucía Grau', null, '610000002', 8200.5], ['PI0003', 'Óscar Vila', 'C/ Nou 9', '610000003', 1500], ['PI0004', 'Inés Marco', 'Av. Port 14', '610000004', 8200.5]])}
${ins('Personal_cabina', 'cod_personal, nombre, direccion, telefono', [['PC0001', 'Teresa Llop', null, '620000001'], ['PC0002', 'Andrés Bosch', 'C/ Sant Pere 2', '620000002'], ['PC0003', 'Blanca Roig', null, '620000003'], ['PC0004', 'David Esteve', 'C/ Lluna 7', '620000004']])}
${ins('Destino', 'aeropuerto, ciudad, pais', [['El Prat', 'Barcelona', 'España'], ['Orly', 'París', 'Francia'], ['Charles de Gaulle', 'París', 'Francia'], ['Fiumicino', 'Roma', 'Italia'], ['Gatwick', 'Londres', 'R. Unido'], ['Keflavik', 'Reikiavik', 'Islandia']])}
${ins('Vuelo', 'cod_vuelo, cod_avion, cod_piloto, fecha_salida, duracion, aeropuerto, ciudad', [['VU000001', 'AV000001', 'PI0001', '2024-12-01', 65, 'El Prat', 'Barcelona'], ['VU000002', 'AV000007', 'PI0001', '2024-12-02', 125, 'Orly', 'París'], ['VU000003', 'AV000009', 'PI0001', '2024-12-03', 70, 'El Prat', 'Barcelona'], ['VU000004', 'AV000004', 'PI0002', '2024-12-03', 260, 'Keflavik', 'Reikiavik'], ['VU000005', 'AV000007', 'PI0002', '2024-12-04', 150, 'Gatwick', 'Londres'], ['VU000006', 'AV000006', 'PI0003', '2024-12-05', 185, 'Orly', 'París']])}
${ins('Asistencia_vuelo', 'cod_personal, cod_vuelo, funcion', [['PC0001', 'VU000001', 'Sobrecargo'], ['PC0002', 'VU000001', 'Auxiliar'], ['PC0001', 'VU000004', 'Sobrecargo'], ['PC0002', 'VU000004', 'Auxiliar'], ['PC0003', 'VU000004', 'Auxiliar'], ['PC0004', 'VU000005', 'Sobrecargo'], ['PC0001', 'VU000005', 'Auxiliar'], ['PC0003', 'VU000005', 'Auxiliar'], ['PC0002', 'VU000006', 'Sobrecargo']])}
COMMIT;
`,
  ex: [
    { id: 'ae1', kind: 'query', pts: '0,25', title: 'Personal sin dirección', text: 'Obtener el código y el nombre del personal de cabina del que se desconoce su dirección. Muestra el resultado ordenado por orden alfabético.', sol: 'SELECT cod_personal, nombre\nFROM Personal_cabina\nWHERE direccion IS NULL\nORDER BY nombre;' },
    { id: 'ae2', kind: 'query', pts: '0,35', title: 'Pilotos en aviones de más de 100 plazas', text: 'Obtener el código y el nombre de los pilotos que han volado en un avión con más de 100 plazas.', sol: 'SELECT DISTINCT p.cod_piloto, p.nombre\nFROM Piloto p\n  JOIN Vuelo v ON p.cod_piloto = v.cod_piloto\n  JOIN Avion a ON v.cod_avion = a.cod_avion\nWHERE a.plazas > 100;', alts: ['SELECT cod_piloto, nombre\nFROM Piloto P\nWHERE EXISTS (SELECT *\n              FROM Vuelo V, Avion A\n              WHERE P.cod_piloto = V.cod_piloto\n                AND V.cod_avion = A.cod_avion\n                AND A.plazas > 100);'] },
    { id: 'ae3', kind: 'query', pts: '0,35', title: 'Compañías con más de 5 aviones', text: 'Obtener el código y el nombre de las compañías que tienen más de 5 aviones.', sol: 'SELECT C.cod_comp, C.nombre\nFROM Compañia C JOIN Avion A ON C.cod_comp = A.cod_comp\nGROUP BY C.cod_comp, C.nombre\nHAVING COUNT(*) > 5;', alts: ['SELECT c.cod_comp, c.nombre\nFROM Compañia C\nWHERE (SELECT COUNT(*) FROM Avion A WHERE C.cod_comp = A.cod_comp) > 5;'] },
    { id: 'ae4', kind: 'query', pts: '0,25', title: 'Ciudades sin vuelos', text: 'Obtener la ciudad que no ha sido destino de ningún vuelo.', sol: 'SELECT DISTINCT ciudad\nFROM Destino D\nWHERE NOT EXISTS (SELECT *\n                  FROM Vuelo V\n                  WHERE D.ciudad = V.ciudad);', alts: ['SELECT ciudad FROM Destino\nMINUS\nSELECT ciudad FROM Vuelo;', 'SELECT DISTINCT ciudad\nFROM Destino\nWHERE ciudad NOT IN (SELECT ciudad FROM Vuelo WHERE ciudad IS NOT NULL);'] },
    { id: 'ae5', kind: 'query', pts: '0,45', title: 'Compañías de los pilotos con más horas', text: 'Obtener el código y el nombre de las compañías para las que han volado los pilotos con más horas de vuelo (el piloto con más horas de vuelo puede haber volado o no alguna vez).', sol: 'SELECT DISTINCT c.cod_comp, c.nombre\nFROM Compañia c\n  JOIN Avion a ON c.cod_comp = a.cod_comp\n  JOIN Vuelo v ON a.cod_avion = v.cod_avion\n  JOIN Piloto p ON v.cod_piloto = p.cod_piloto\nWHERE p.horas_vuelo = (SELECT MAX(horas_vuelo) FROM Piloto);' },
    { id: 'ae6', kind: 'query', pts: '0,6', title: 'Pilotos que han volado para todas', text: 'Obtener el código y el nombre de los pilotos que han volado para todas las compañías, asumiendo que existe alguna compañía en la base de datos.', sol: 'SELECT p.cod_piloto, p.nombre\nFROM Piloto p\nWHERE NOT EXISTS (\n  SELECT *\n  FROM Compañia c\n  WHERE NOT EXISTS (\n    SELECT *\n    FROM Avion a JOIN Vuelo v ON a.cod_avion = v.cod_avion\n    WHERE a.cod_comp = c.cod_comp\n      AND v.cod_piloto = p.cod_piloto));', alts: ['SELECT P.cod_piloto, P.nombre\nFROM Piloto P\nWHERE (SELECT COUNT(*) FROM Compañia)\n    = (SELECT COUNT(DISTINCT A.cod_comp)\n       FROM Avion A, Vuelo V\n       WHERE A.cod_avion = V.cod_avion AND V.cod_piloto = P.cod_piloto);'] },
    { id: 'ae7', kind: 'query', pts: '0,75', title: 'Aviones y vuelos de cada compañía', text: 'Para todas las compañías, obtener su nombre, el número de aviones que tiene la compañía y el número de vuelos que han realizado.', sol: 'SELECT C.nombre, COUNT(DISTINCT A.cod_avion) AS num_aviones,\n  COUNT(V.cod_vuelo) AS num_vuelos\nFROM Compañia C LEFT JOIN Avion A ON C.cod_comp = A.cod_comp\n  LEFT JOIN Vuelo V ON A.cod_avion = V.cod_avion\nGROUP BY C.cod_comp, C.nombre;', alts: ['SELECT C.nombre,\n  (SELECT COUNT(*) FROM Avion A WHERE A.cod_comp = C.cod_comp) AS num_aviones,\n  (SELECT COUNT(*) FROM Vuelo V JOIN Avion A ON A.cod_avion = V.cod_avion\n   WHERE A.cod_comp = C.cod_comp) AS num_vuelos\nFROM Compañia C;'], note: 'La alternativa /*2*/ del PDF, C LEFT JOIN (Avion JOIN Vuelo), no cuenta los aviones que no han volado nunca. Pruébala aquí y verás que da otro resultado.' },
    { id: 'ae8', kind: 'query', pts: '0,75', title: 'Vuelos con más personal', text: 'Obtener el código de vuelo y la ciudad de destino del vuelo o vuelos con mayor número de personal de cabina asignados, indicando el número de personal de cabina asignado.', sol: 'SELECT V.cod_vuelo, V.ciudad, COUNT(*) AS num_personal\nFROM Vuelo V JOIN Asistencia_vuelo A ON V.cod_vuelo = A.cod_vuelo\nGROUP BY V.cod_vuelo, V.ciudad\nHAVING COUNT(*) = (SELECT MAX(COUNT(*))\n                   FROM Asistencia_vuelo A\n                   GROUP BY A.cod_vuelo);' },
    { id: 'ae9', kind: 'code', pts: '0,25', title: 'Vista vuelo_largo', text: 'Crea una vista "vuelo_largo" con toda la información de los vuelos de más de 180 minutos de duración.', sol: 'CREATE VIEW vuelo_largo AS\nSELECT *\nFROM Vuelo\nWHERE duracion > 180;', tests: [{ n: 'Contenido de la vista', run: '', probe: ['SELECT * FROM vuelo_largo ORDER BY cod_vuelo'] }, { n: 'Se actualiza al añadir un vuelo largo', run: "INSERT INTO Vuelo VALUES ('VU000099','AV000001','PI0001',DATE '2024-12-20',181,'Orly','París');", probe: ['SELECT * FROM vuelo_largo ORDER BY cod_vuelo'] }] },
  ],
};

const tours = {
  id: 'tours', name: 'Agencia de viajes', origin: 'Examen 04/12/2023', part: 1, desc: 'Países, ciudades, hoteles, tours y clientes.',
  script: `-- Agencia de viajes (primer parcial, 04/12/2023)
CREATE TABLE Pais (
   cod_pais  VARCHAR2(10) CONSTRAINT pk_pais PRIMARY KEY,
   nombre    VARCHAR2(15) CONSTRAINT nn_pais_nom NOT NULL,
   info      VARCHAR2(150));

CREATE TABLE Ciudad (
   cod_ciu   VARCHAR2(10) CONSTRAINT pk_ciudad PRIMARY KEY,
   nombre    VARCHAR2(15) CONSTRAINT nn_ciudad_nom NOT NULL,
   info      VARCHAR2(150),
   cod_pais  VARCHAR2(10) CONSTRAINT nn_ciudad_pais NOT NULL
                          CONSTRAINT fk_ciudad_pais REFERENCES Pais (cod_pais));

CREATE TABLE Tour (
   cod_to         VARCHAR2(5)  CONSTRAINT pk_tour PRIMARY KEY,
   descripcion    VARCHAR2(50) CONSTRAINT nn_tour_desc NOT NULL,
   fecha_salida   DATE         CONSTRAINT nn_tour_sal NOT NULL,
   fecha_llegada  DATE,
   precio         NUMBER(8,2)  CONSTRAINT nn_tour_precio NOT NULL,
   capacidad      NUMBER(4));

CREATE TABLE Hotel (
   cod_hotel  VARCHAR2(10) CONSTRAINT pk_hotel PRIMARY KEY,
   nombre     VARCHAR2(20) CONSTRAINT nn_hotel_nom NOT NULL,
   categoria  NUMBER(1)    CONSTRAINT nn_hotel_cat NOT NULL
                           CONSTRAINT ck_hotel_cat CHECK (categoria IN (1,2,3,4,5)),
   cod_ciu    VARCHAR2(10) CONSTRAINT nn_hotel_ciu NOT NULL
                           CONSTRAINT fk_hotel_ciu REFERENCES Ciudad (cod_ciu));

CREATE TABLE Visita (
   cod_to         VARCHAR2(5)  CONSTRAINT fk_visita_tour REFERENCES Tour (cod_to),
   cod_ciu        VARCHAR2(10) CONSTRAINT fk_visita_ciu REFERENCES Ciudad (cod_ciu),
   fecha_llegada  DATE         CONSTRAINT nn_visita_lle NOT NULL,
   fecha_salida   DATE         CONSTRAINT nn_visita_sal NOT NULL,
   cod_hotel      VARCHAR2(10) CONSTRAINT fk_visita_hotel REFERENCES Hotel (cod_hotel),
   CONSTRAINT pk_visita PRIMARY KEY (cod_to, cod_ciu));

CREATE TABLE Cliente (
   dni        VARCHAR2(10) CONSTRAINT pk_cliente PRIMARY KEY,
   nombre     VARCHAR2(50) CONSTRAINT nn_cliente_nom NOT NULL,
   edad       NUMBER(3)    CONSTRAINT nn_cliente_edad NOT NULL,
   direccion  VARCHAR2(30) CONSTRAINT nn_cliente_dir NOT NULL,
   cod_ciu    VARCHAR2(10) CONSTRAINT nn_cliente_ciu NOT NULL
                           CONSTRAINT fk_cliente_ciu REFERENCES Ciudad (cod_ciu));

CREATE TABLE Viaja (
   cod_to       VARCHAR2(5)  CONSTRAINT fk_viaja_tour REFERENCES Tour (cod_to),
   dni_cliente  VARCHAR2(10) CONSTRAINT fk_viaja_cliente REFERENCES Cliente (dni),
   CONSTRAINT pk_viaja PRIMARY KEY (cod_to, dni_cliente));

${ins('Pais', 'cod_pais, nombre, info', [['ES', 'España', null], ['IT', 'Italia', 'Arte y pasta'], ['PE', 'Perú', 'Montaña y selva'], ['JP', 'Japón', null]])}
${ins('Ciudad', 'cod_ciu, nombre, info, cod_pais', [['VLC', 'Valencia', null, 'ES'], ['ROM', 'Roma', null, 'IT'], ['FLO', 'Florencia', null, 'IT'], ['CUZ', 'Cuzco', null, 'PE'], ['LIM', 'Lima', null, 'PE'], ['TYO', 'Tokio', null, 'JP']])}
${ins('Tour', 'cod_to, descripcion, fecha_salida, fecha_llegada, precio, capacidad', [['T1', 'Italia clásica', '2024-04-10', '2024-04-17', 900, 3], ['T2', 'Perú: aventura en los Andes', '2024-06-01', '2024-06-15', 2400, 2], ['T3', 'Gran aventura en la selva', '2024-07-05', '2024-07-20', 1900, 10], ['T4', 'Roma exprés', '2024-05-03', '2024-05-05', 350, 20], ['T5', 'Japón esencial', '2024-10-01', '2024-10-12', 3100, 12]])}
${ins('Hotel', 'cod_hotel, nombre, categoria, cod_ciu', [['H1', 'Roma Palace', 5, 'ROM'], ['H2', 'Hostal Trevi', 2, 'ROM'], ['H3', 'Duomo Inn', 3, 'FLO'], ['H4', 'Inca Lodge', 5, 'CUZ'], ['H5', 'Miraflores', 4, 'LIM'], ['H6', 'Shinjuku Bay', 4, 'TYO']])}
${ins('Visita', 'cod_to, cod_ciu, fecha_llegada, fecha_salida, cod_hotel', [['T1', 'ROM', '2024-04-10', '2024-04-14', 'H1'], ['T1', 'FLO', '2024-04-14', '2024-04-17', 'H3'], ['T2', 'LIM', '2024-06-01', '2024-06-04', 'H5'], ['T2', 'CUZ', '2024-06-04', '2024-06-15', 'H4'], ['T4', 'ROM', '2024-05-03', '2024-05-05', 'H2'], ['T5', 'TYO', '2024-10-01', '2024-10-12', 'H6']])}
${ins('Cliente', 'dni, nombre, edad, direccion, cod_ciu', [['40000001A', 'Amparo Gil', 71, 'C/ Pau 1', 'VLC'], ['40000002B', 'Joan Riera', 34, 'C/ Mar 5', 'VLC'], ['40000003C', 'Giulia Conti', 28, 'Via Appia 3', 'ROM'], ['40000004D', 'Tomás Ibars', 80, 'C/ Alta 7', 'VLC'], ['40000005E', 'Yuki Mori', 45, 'Ginza 2', 'TYO']])}
${ins('Viaja', 'cod_to, dni_cliente', [['T1', '40000001A'], ['T2', '40000001A'], ['T1', '40000002B'], ['T4', '40000002B'], ['T2', '40000003C'], ['T5', '40000005E']])}
COMMIT;
`,
  ex: [
    { id: 'to1', kind: 'query', pts: '0,4', title: 'Tours de aventura sin visitas', text: "Obtener el código y la descripción de aquellos tours que contengan la palabra 'aventura' en su descripción y que no tengan visitas.", sol: "SELECT t.cod_to, t.descripcion\nFROM Tour t\nWHERE t.descripcion LIKE '%aventura%'\n  AND NOT EXISTS (SELECT * FROM Visita v WHERE t.cod_to = v.cod_to);", alts: ["SELECT t.cod_to, t.descripcion\nFROM Tour t\nWHERE descripcion LIKE '%aventura%'\n  AND t.cod_to NOT IN (SELECT cod_to FROM Visita);"] },
    { id: 'to2', kind: 'query', pts: '0,5', title: 'El cliente más viejo que ha viajado', text: 'Obtener el dni, nombre y edad del cliente más viejo de los que han realizado algún viaje.', sol: 'SELECT DISTINCT C.dni, C.nombre, C.edad\nFROM Cliente C, Viaja V\nWHERE C.dni = V.dni_cliente\n  AND C.edad = (SELECT MAX(C1.edad)\n                FROM Cliente C1, Viaja V1\n                WHERE C1.dni = V1.dni_cliente);' },
    { id: 'to3', kind: 'query', pts: '0,6', title: 'Países más caros que la media', text: 'Obtener los países que tienen un promedio de precio de tours ofrecidos que es superior al promedio general de precio de todos los tours. Muestra el nombre del país y el promedio de precio de los tours.', sol: 'SELECT P.nombre, AVG(T.precio)\nFROM Pais P, Ciudad Ci, Visita V, Tour T\nWHERE P.cod_pais = Ci.cod_pais AND Ci.cod_ciu = V.cod_ciu\n  AND V.cod_to = T.cod_to\nGROUP BY P.cod_pais, P.nombre\nHAVING AVG(T.precio) > (SELECT AVG(precio) FROM Tour);' },
    { id: 'to4', kind: 'query', pts: '0,7', title: 'Ciudades más visitadas', text: 'Obtener de las ciudades que se visitan en un mínimo de dos tours, aquella o aquellas que son más visitadas. Para estas ciudades se desea obtener su nombre, el código del país al que pertenece y el número de tours que la visitan.', sol: 'SELECT C.nombre, C.cod_pais, COUNT(V.cod_to)\nFROM Ciudad C, Visita V\nWHERE C.cod_ciu = V.cod_ciu\nGROUP BY C.cod_ciu, C.cod_pais, C.nombre\nHAVING COUNT(V.cod_to) = (SELECT MAX(COUNT(V1.cod_to))\n                          FROM Visita V1\n                          GROUP BY V1.cod_ciu\n                          HAVING COUNT(V1.cod_to) > 1);' },
    { id: 'to5', kind: 'query', pts: '0,7', title: 'Siempre algún hotel de 5 estrellas', text: 'Obtener los DNIs y nombres de los clientes tales que todos los tours en los que han viajado incluyen algún hotel de categoría 5.', sol: 'SELECT Cl.dni, Cl.nombre\nFROM Cliente Cl\nWHERE NOT EXISTS (\n    SELECT *\n    FROM Viaja V\n    WHERE V.dni_cliente = Cl.dni\n      AND NOT EXISTS (\n        SELECT *\n        FROM Visita Vi, Hotel H\n        WHERE Vi.cod_to = V.cod_to\n          AND H.cod_hotel = Vi.cod_hotel\n          AND H.categoria = 5))\n  AND EXISTS (SELECT * FROM Viaja V2 WHERE V2.dni_cliente = Cl.dni);' },
    { id: 'to6', kind: 'query', pts: '0,5', title: 'Gasto medio de cada cliente', text: 'Obtener para todos los clientes de la base de datos, el promedio de precio de los tours que han reservado.', sol: 'SELECT Cl.dni, AVG(T.precio)\nFROM Cliente Cl LEFT JOIN Viaja V ON Cl.dni = V.dni_cliente\n  LEFT JOIN Tour T ON V.cod_to = T.cod_to\nGROUP BY Cl.dni;', alts: ['SELECT C.dni, (SELECT AVG(T.precio) FROM Viaja V, Tour T\n               WHERE V.cod_to = T.cod_to AND C.dni = V.dni_cliente)\nFROM Cliente C;'] },
    { id: 'to7', kind: 'code', pts: '0,4', title: 'Crear la tabla COMENTARIOS', text: 'Escribe la sentencia SQL necesaria para crear la tabla COMENTARIOS:\n\nCOMENTARIOS (cod_com: char(5), cod_to: char(5), dni_cliente: char(10), texto: char(100), fecha: date, puntuacion: number)\nCP: {cod_com}\nCA: {cod_to, dni_cliente} → VIAJA(cod_to, dni_cliente)\nVNN: {cod_to, dni_cliente}\nRI: puntuación entre [1, 5]\n\nEn esta base de datos los códigos son VARCHAR2, así que usa VARCHAR2 en la clave ajena.',
      sol: 'CREATE TABLE Comentarios (\n  cod_com     VARCHAR2(5) PRIMARY KEY,\n  cod_to      VARCHAR2(5) NOT NULL,\n  dni_cliente VARCHAR2(10) NOT NULL,\n  texto       VARCHAR2(100),\n  fecha       DATE,\n  puntuacion  NUMBER CHECK (puntuacion BETWEEN 1 AND 5),\n  FOREIGN KEY (cod_to, dni_cliente) REFERENCES Viaja (cod_to, dni_cliente));', note: 'La solución del PDF usa el tipo TEXT y deja cod_com sin tipo. En Oracle ninguna de las dos cosas compila.',
      tests: [{ n: 'Insertar un comentario válido', run: "INSERT INTO Comentarios VALUES ('C1','T1','40000001A','Genial',DATE '2024-05-01',5);", probe: ['SELECT COUNT(*) FROM Comentarios'] }, { n: 'Código repetido', run: "INSERT INTO Comentarios VALUES ('C1','T1','40000001A','a',NULL,5);\nINSERT INTO Comentarios VALUES ('C1','T1','40000001A','b',NULL,4);" }, { n: 'Cliente que no ha hecho ese tour', run: "INSERT INTO Comentarios VALUES ('C1','T5','40000001A','a',NULL,5);" }, { n: 'Puntuación 6', run: "INSERT INTO Comentarios VALUES ('C1','T1','40000001A','a',NULL,6);" }, { n: 'Puntuación 0', run: "INSERT INTO Comentarios VALUES ('C1','T1','40000001A','a',NULL,0);" }, { n: 'Tour nulo', run: "INSERT INTO Comentarios VALUES ('C1',NULL,'40000001A','a',NULL,3);" }] },
    { id: 'to8', kind: 'code', pts: '0,2', title: 'Vista TOUR_OPINIONES', text: "Crea la vista TOUR_OPINIONES, que muestre la descripción del tour, el nombre del cliente que dejó la opinión y el texto del comentario, pero solo para los comentarios con una puntuación de 4 o más.\n\nAl comprobar ya existe la tabla COMENTARIOS (cod_com, cod_to, dni_cliente, texto, fecha, puntuacion). Si quieres probar a mano, créala antes con el ejercicio anterior.",
      pre: "CREATE TABLE Comentarios (cod_com VARCHAR2(5) PRIMARY KEY, cod_to VARCHAR2(5) NOT NULL, dni_cliente VARCHAR2(10) NOT NULL, texto VARCHAR2(100), fecha DATE, puntuacion NUMBER CHECK (puntuacion BETWEEN 1 AND 5), FOREIGN KEY (cod_to, dni_cliente) REFERENCES Viaja (cod_to, dni_cliente));", skip: ['COMENTARIOS'],
      sol: 'CREATE VIEW Tour_opiniones AS\nSELECT T.descripcion, Cl.nombre, C.texto\nFROM Tour T, Cliente Cl, Comentarios C\nWHERE T.cod_to = C.cod_to\n  AND Cl.dni = C.dni_cliente\n  AND C.puntuacion >= 4;', tests: [{ n: 'Solo salen las puntuaciones de 4 o más', run: "INSERT INTO Comentarios VALUES ('C1','T1','40000001A','Genial',NULL,5);\nINSERT INTO Comentarios VALUES ('C2','T1','40000002B','Bien',NULL,4);\nINSERT INTO Comentarios VALUES ('C3','T4','40000002B','Regular',NULL,3);", probe: ['SELECT * FROM Tour_opiniones ORDER BY 3'] }] },
  ],
};
export default [taxis, natacion, aeropuerto, tours];
