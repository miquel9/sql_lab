import { ins } from './util.js';

const CONTADOR = `CREATE OR REPLACE TRIGGER t_contador
AFTER INSERT OR DELETE OR UPDATE OF scod, fecha_dev ON Prestamo
FOR EACH ROW
BEGIN
  -- lo que había antes deja de contar
  IF (DELETING OR UPDATING) AND :OLD.fecha_dev IS NULL THEN
    UPDATE Socio SET libros = libros - 1 WHERE scod = :OLD.scod;
  END IF;
  -- lo que hay ahora pasa a contar
  IF (INSERTING OR UPDATING) AND :NEW.fecha_dev IS NULL THEN
    UPDATE Socio SET libros = libros + 1 WHERE scod = :NEW.scod;
  END IF;
END;
/`;
const LIB = ['SELECT scod, libros FROM Socio ORDER BY scod'];

const biblioteca = {
  id: 'biblioteca', name: 'Biblioteca', origin: 'Prácticas 3 y 4', part: 2, desc: 'El esquema de las prácticas: socios, libros, autores y préstamos.',
  script: `-- Biblioteca (practica4_Crearbiblioteca.sql)
CREATE TABLE Socio (
   scod       CHAR(5)       CONSTRAINT cp_socio PRIMARY KEY,
   nombre     VARCHAR2(60)  CONSTRAINT nombre_socio_nulo NOT NULL,
   direccion  VARCHAR2(50),
   tel        VARCHAR2(20),
   libros     NUMBER(3)     DEFAULT 0
                            CONSTRAINT libros_nulo NOT NULL,
   -- Restricción 5 (máximo tres libros) y cota inferior del contador
   CONSTRAINT ck_libros CHECK (libros BETWEEN 0 AND 3));

CREATE TABLE Libro (
   lcod       CHAR(5)       CONSTRAINT cp_libro PRIMARY KEY,
   titulo     VARCHAR2(100) CONSTRAINT titulo_nulo NOT NULL,
   tematica   VARCHAR2(100) CONSTRAINT tematica_nulo NOT NULL,
   -- Restricción 3
   CONSTRAINT ck_tematica
      CHECK (tematica IN ('física','electricidad','mecánica','óptica')));

CREATE TABLE Autor (
   lcod       CHAR(5)       CONSTRAINT ca_autor_libro
                               REFERENCES Libro (lcod)
                               ON DELETE CASCADE
                               DEFERRABLE INITIALLY IMMEDIATE,
   autor      VARCHAR2(40),
   CONSTRAINT cp_autor PRIMARY KEY (lcod, autor));

CREATE TABLE Prestamo (
   lcod       CHAR(5)       CONSTRAINT ca_pre_libro
                               REFERENCES Libro (lcod)
                               DEFERRABLE INITIALLY IMMEDIATE,
   fecha_pre  DATE,
   scod       CHAR(5)       CONSTRAINT scod_nulo NOT NULL
                            CONSTRAINT ca_pre_socio
                               REFERENCES Socio (scod)
                               DEFERRABLE INITIALLY IMMEDIATE,
   fecha_dev  DATE,
   CONSTRAINT cp_prestamo PRIMARY KEY (lcod, fecha_pre),
   -- Restricción 4
   CONSTRAINT ck_fechas_prestamo
      CHECK (fecha_dev IS NULL OR fecha_dev > fecha_pre));

INSERT INTO Libro (lcod, titulo, tematica) VALUES ('L1','Mecánica clásica','mecánica');
INSERT INTO Libro (lcod, titulo, tematica) VALUES ('L2','Óptica moderna','óptica');
INSERT INTO Libro (lcod, titulo, tematica) VALUES ('L3','Circuitos','electricidad');
INSERT INTO Libro (lcod, titulo, tematica) VALUES ('L4','Física cuántica','física');

INSERT INTO Autor (lcod, autor) VALUES ('L1','Goldstein');
INSERT INTO Autor (lcod, autor) VALUES ('L2','Hecht');
INSERT INTO Autor (lcod, autor) VALUES ('L4','Cohen-Tannoudji');
INSERT INTO Autor (lcod, autor) VALUES ('L4','Diu');

INSERT INTO Socio (scod, nombre, direccion, tel, libros)
   VALUES ('s02','Pep Server','C/ Pau 2','962222222',0);
COMMIT;

SET CONSTRAINTS ALL DEFERRED;
INSERT INTO Prestamo (lcod, fecha_pre, scod, fecha_dev)
   VALUES ('L1', DATE '2026-09-15', 's01', DATE '2026-10-01');
INSERT INTO Prestamo (lcod, fecha_pre, scod, fecha_dev)
   VALUES ('L2', DATE '2026-10-20', 's01', NULL);
INSERT INTO Prestamo (lcod, fecha_pre, scod, fecha_dev)
   VALUES ('L3', DATE '2026-11-05', 's01', NULL);
INSERT INTO Socio (scod, nombre, direccion, tel, libros)
   VALUES ('s01','Ana Ferrer','C/ Major 1','961111111',2);
COMMIT;
`,
  ex: [
    { id: 'bi1', kind: 'code', title: 'Mantener el dato derivado «libros»', text: 'Práctica 4, apartado 4.3.\n\nPrograma los disparadores necesarios para que Socio.libros contenga siempre el número de libros que el socio tiene prestados ahora mismo (préstamos con fecha_dev a NULL).\n\nPiensa en todas las operaciones que lo cambian: prestar, devolver, anular una devolución, borrar un préstamo y cambiar el socio de un préstamo.',
      sol: CONTADOR, tests: [
        { n: 'Prestar un libro suma 1', run: "INSERT INTO Prestamo VALUES ('L1', DATE '2026-12-01', 's02', NULL);", probe: LIB },
        { n: 'Devolver un libro resta 1', run: "UPDATE Prestamo SET fecha_dev = DATE '2026-12-01' WHERE lcod = 'L2';", probe: LIB },
        { n: 'Anular una devolución vuelve a sumar', run: "UPDATE Prestamo SET fecha_dev = NULL WHERE lcod = 'L1';", probe: LIB },
        { n: 'Borrar un préstamo vigente resta 1', run: "DELETE FROM Prestamo WHERE lcod = 'L3';", probe: LIB },
        { n: 'Borrar un préstamo ya devuelto no cambia nada', run: "DELETE FROM Prestamo WHERE lcod = 'L1';", probe: LIB },
        { n: 'Insertar un préstamo histórico (ya devuelto) no cambia nada', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-01-01', 's02', DATE '2026-02-01');", probe: LIB },
        { n: 'Pasar un préstamo a otro socio', run: "UPDATE Prestamo SET scod = 's02' WHERE lcod = 'L2';", probe: LIB },
        { n: 'Corregir la fecha de una devolución ya hecha no cambia nada', run: "UPDATE Prestamo SET fecha_dev = DATE '2026-10-05' WHERE lcod = 'L1';", probe: LIB },
        { n: 'Devolver varios a la vez con un solo UPDATE', run: "UPDATE Prestamo SET fecha_dev = DATE '2026-12-10' WHERE scod = 's01' AND fecha_dev IS NULL;", probe: LIB }] },
    { id: 'bi2', kind: 'code', title: 'Alta de socio con libros distinto de cero', text: 'Práctica 4, apartado 4.4.\n\nPrograma un disparador que rechace el alta de un socio con un número de libros distinto de cero. Usa BEFORE INSERT orientado a la tupla, la condición en la cláusula WHEN y RAISE_APPLICATION_ERROR en el cuerpo.',
      sol: "CREATE OR REPLACE TRIGGER t_alta_socio\nBEFORE INSERT ON Socio\nFOR EACH ROW\nWHEN (NEW.libros <> 0)\nBEGIN\n  RAISE_APPLICATION_ERROR(-20001, 'Un socio nuevo no puede tener libros prestados');\nEND;\n/", tests: [{ n: 'Alta con 0 libros', run: "INSERT INTO Socio VALUES ('s03','Nou',NULL,NULL,0);", probe: LIB }, { n: 'Alta sin indicar libros (vale el DEFAULT 0)', run: "INSERT INTO Socio (scod, nombre) VALUES ('s03','Nou');", probe: LIB }, { n: 'Alta con 2 libros', run: "INSERT INTO Socio VALUES ('s03','Nou',NULL,NULL,2);", app: true }, { n: 'Modificar los libros de un socio existente sí se puede', run: "UPDATE Socio SET libros = 1 WHERE scod = 's02';", probe: LIB }] },
    { id: 'bi3', kind: 'code', title: 'Máximo 3 libros, usando el contador', text: 'Práctica 4, apartado 4.5, primera parte.\n\nPrograma un disparador que se apoye en Socio.libros: al prestar un libro o al anular una devolución, comprueba cuántos libros tiene el socio y rechaza la operación con un mensaje comprensible si superaría los tres.\n\nEl disparador T_CONTADOR (ejercicio anterior) ya está creado cuando se comprueba. No lo repitas con otro nombre.',
      pre: CONTADOR, skip: ['T_CONTADOR'], sol: "CREATE OR REPLACE TRIGGER t_max_libros\nBEFORE INSERT OR UPDATE OF fecha_dev, scod ON Prestamo\nFOR EACH ROW\nWHEN (NEW.fecha_dev IS NULL)\nDECLARE\n  v_libros Socio.libros%TYPE;\nBEGIN\n  -- solo si este préstamo no contaba ya para este socio\n  IF INSERTING OR :OLD.fecha_dev IS NOT NULL OR :OLD.scod <> :NEW.scod THEN\n    SELECT libros INTO v_libros\n    FROM Socio\n    WHERE scod = :NEW.scod;\n    IF v_libros >= 3 THEN\n      RAISE_APPLICATION_ERROR(-20002,\n        'El socio ' || :NEW.scod || ' ya tiene tres libros en préstamo');\n    END IF;\n  END IF;\nEND;\n/",
      tests: [{ n: 'Tercer libro de s01', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);", probe: LIB }, { n: 'Cuarto libro de s01', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);\nINSERT INTO Prestamo VALUES ('L1', DATE '2026-12-02', 's01', NULL);", app: true }, { n: 'Anular una devolución teniendo ya tres', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);\nUPDATE Prestamo SET fecha_dev = NULL WHERE lcod = 'L1';", app: true }, { n: 'Registrar un préstamo histórico teniendo tres', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);\nINSERT INTO Prestamo VALUES ('L1', DATE '2026-01-01', 's01', DATE '2026-02-01');", probe: LIB }, { n: 'Devolver un libro teniendo tres', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);\nUPDATE Prestamo SET fecha_dev = DATE '2026-12-20' WHERE lcod = 'L2';", probe: LIB }] },
    { id: 'bi4', kind: 'code', title: 'Máximo 3 libros con COMPOUND TRIGGER', text: 'Práctica 4, apartado 4.5, segunda parte.\n\nPrograma la misma regla SIN usar Socio.libros: hay que contar los préstamos vigentes en Prestamo. Desde un disparador de fila eso da tabla mutante, así que usa un disparador compuesto y consulta en AFTER STATEMENT.\n\nAquí no hay ningún otro disparador creado.',
      sol: "CREATE OR REPLACE TRIGGER t_max_libros_c\nFOR INSERT OR UPDATE OF fecha_dev, scod ON Prestamo\nCOMPOUND TRIGGER\n  AFTER STATEMENT IS\n    v_malos NUMBER;\n  BEGIN\n    SELECT COUNT(*) INTO v_malos\n    FROM (SELECT scod\n          FROM Prestamo\n          WHERE fecha_dev IS NULL\n          GROUP BY scod\n          HAVING COUNT(*) > 3);\n    IF v_malos > 0 THEN\n      RAISE_APPLICATION_ERROR(-20003, 'Un socio no puede tener más de tres libros');\n    END IF;\n  END AFTER STATEMENT;\nEND t_max_libros_c;\n/", note: 'Es la versión más corta: revisa todos los socios. Otra opción es guardar los scod afectados en AFTER EACH ROW y comprobar solo esos en AFTER STATEMENT.',
      tests: [{ n: 'Tercer libro de s01', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);", probe: ['SELECT COUNT(*) FROM Prestamo'] }, { n: 'Cuarto libro de s01', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);\nINSERT INTO Prestamo VALUES ('L1', DATE '2026-12-02', 's01', NULL);", app: true }, { n: 'Dos préstamos de golpe con INSERT … SELECT', run: "INSERT INTO Prestamo SELECT lcod, DATE '2026-12-03', 's01', NULL FROM Libro WHERE lcod IN ('L1','L4');", app: true }, { n: 'Anular una devolución teniendo ya tres', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's01', NULL);\nUPDATE Prestamo SET fecha_dev = NULL WHERE lcod = 'L1';", app: true }, { n: 'Prestar a otro socio', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's02', NULL);", probe: ['SELECT COUNT(*) FROM Prestamo'] }] },
    { id: 'bi5', kind: 'code', title: 'Un libro no se presta dos veces a la vez', text: 'Restricción implícita A de la práctica 3.\n\nImpide que un libro esté prestado dos veces a la vez, es decir, que haya dos préstamos del mismo libro con fecha_dev a NULL. Debe funcionar también si una sola sentencia inserta varias filas.',
      sol: "CREATE OR REPLACE TRIGGER t_libro_libre\nAFTER INSERT OR UPDATE ON Prestamo\nDECLARE\n  v_rep NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_rep\n  FROM (SELECT lcod\n        FROM Prestamo\n        WHERE fecha_dev IS NULL\n        GROUP BY lcod\n        HAVING COUNT(*) > 1);\n  IF v_rep > 0 THEN\n    RAISE_APPLICATION_ERROR(-20004, 'Ese libro ya está prestado');\n  END IF;\nEND;\n/", note: 'Un disparador de sentencia (sin FOR EACH ROW) sí puede consultar su propia tabla. No hace falta que sea compuesto.',
      tests: [{ n: 'Prestar un libro libre', run: "INSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's02', NULL);", probe: ['SELECT COUNT(*) FROM Prestamo'] }, { n: 'Prestar un libro ya prestado', run: "INSERT INTO Prestamo VALUES ('L2', DATE '2026-12-01', 's02', NULL);", app: true }, { n: 'Dos préstamos del mismo libro en una sentencia', run: "INSERT INTO Prestamo SELECT 'L4', fecha_pre, 's02', NULL FROM Prestamo WHERE lcod IN ('L1','L2');", app: true }, { n: 'Prestar un libro que ya se devolvió', run: "INSERT INTO Prestamo VALUES ('L1', DATE '2026-12-01', 's02', NULL);", probe: ['SELECT COUNT(*) FROM Prestamo'] }] },
    { id: 'bi6', kind: 'code', title: 'Función libros_prestados', text: 'Crea la función LIBROS_PRESTADOS(p_scod) que devuelva cuántos libros tiene prestados ahora mismo ese socio, contándolos en Prestamo. Si el socio no existe, debe devolver -1.\n\nDeclara el parámetro como Socio.scod%TYPE.',
      sol: "CREATE OR REPLACE FUNCTION libros_prestados (p_scod IN Socio.scod%TYPE)\nRETURN NUMBER IS\n  v_scod Socio.scod%TYPE;\n  v_n    NUMBER;\nBEGIN\n  SELECT scod INTO v_scod FROM Socio WHERE scod = p_scod;\n  SELECT COUNT(*) INTO v_n\n  FROM Prestamo\n  WHERE scod = p_scod AND fecha_dev IS NULL;\n  RETURN v_n;\nEXCEPTION\n  WHEN NO_DATA_FOUND THEN\n    RETURN -1;\nEND;\n/",
      tests: [{ n: 'Socio con dos libros', run: '', probe: ["SELECT libros_prestados('s01') FROM DUAL"] }, { n: 'Socio sin libros', run: '', probe: ["SELECT libros_prestados('s02') FROM DUAL"] }, { n: 'Socio inexistente', run: '', probe: ["SELECT libros_prestados('zz') FROM DUAL"] }, { n: 'Después de devolver uno', run: "UPDATE Prestamo SET fecha_dev = DATE '2026-12-01' WHERE lcod = 'L2';", probe: ["SELECT libros_prestados('s01') FROM DUAL"] }] },
    { id: 'bi7', kind: 'code', title: 'Procedimiento devolver_libro', text: 'Crea el procedimiento DEVOLVER_LIBRO(p_lcod, p_fecha) que registre la devolución del préstamo vigente de ese libro. Si el libro no está prestado, debe lanzar un error de aplicación (-20000 … -20999).\n\nPista: SQL%ROWCOUNT te dice cuántas filas ha tocado el UPDATE.',
      sol: "CREATE OR REPLACE PROCEDURE devolver_libro (\n  p_lcod  IN Prestamo.lcod%TYPE,\n  p_fecha IN DATE) IS\nBEGIN\n  UPDATE Prestamo\n  SET fecha_dev = p_fecha\n  WHERE lcod = p_lcod AND fecha_dev IS NULL;\n  IF SQL%ROWCOUNT = 0 THEN\n    RAISE_APPLICATION_ERROR(-20010, 'El libro ' || p_lcod || ' no está prestado');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Devolver un libro prestado', run: "EXEC devolver_libro('L2', DATE '2026-12-01')", probe: ['SELECT * FROM Prestamo ORDER BY lcod, fecha_pre'] }, { n: 'Devolver un libro que no está prestado', run: "EXEC devolver_libro('L4', DATE '2026-12-01')", app: true }, { n: 'Devolverlo dos veces', run: "EXEC devolver_libro('L2', DATE '2026-12-01')\nEXEC devolver_libro('L2', DATE '2026-12-02')", app: true }] },
    { id: 'bi8', kind: 'code', title: 'Listado con cursor', text: "Crea el procedimiento LISTA_PRESTAMOS que recorra con un cursor los socios ordenados por código y escriba con DBMS_OUTPUT.PUT_LINE:\n\n· una línea por socio con su nombre\n· debajo, una línea por cada libro que tiene prestado ahora, ordenados por título, con el formato «- título»\n· si no tiene ninguno, la línea «- ninguno»", out: true,
      sol: "CREATE OR REPLACE PROCEDURE lista_prestamos IS\n  CURSOR c_libros (p_scod Socio.scod%TYPE) IS\n    SELECT l.titulo\n    FROM Prestamo p JOIN Libro l ON l.lcod = p.lcod\n    WHERE p.scod = p_scod AND p.fecha_dev IS NULL\n    ORDER BY l.titulo;\n  v_n NUMBER;\nBEGIN\n  FOR s IN (SELECT scod, nombre FROM Socio ORDER BY scod) LOOP\n    DBMS_OUTPUT.PUT_LINE(s.nombre);\n    v_n := 0;\n    FOR l IN c_libros(s.scod) LOOP\n      DBMS_OUTPUT.PUT_LINE('- ' || l.titulo);\n      v_n := v_n + 1;\n    END LOOP;\n    IF v_n = 0 THEN\n      DBMS_OUTPUT.PUT_LINE('- ninguno');\n    END IF;\n  END LOOP;\nEND;\n/",
      tests: [{ n: 'Listado con los datos iniciales', run: 'EXEC lista_prestamos' }, { n: 'Con otro socio y otro préstamo', run: "INSERT INTO Socio (scod, nombre) VALUES ('s00','Zoe');\nINSERT INTO Prestamo VALUES ('L4', DATE '2026-12-01', 's02', NULL);\nEXEC lista_prestamos" }] },
    { id: 'bi9', kind: 'code', title: 'INSTEAD OF sobre una vista', text: 'Al comprobar existe esta vista:\n\nCREATE VIEW Libro_autor AS\n  SELECT l.lcod, l.titulo, l.tematica, a.autor\n  FROM Libro l JOIN Autor a ON a.lcod = l.lcod;\n\nPrograma un disparador para que INSERT INTO Libro_autor funcione: si el libro no existe lo crea, y en cualquier caso añade el autor.',
      pre: 'CREATE VIEW Libro_autor AS\n  SELECT l.lcod, l.titulo, l.tematica, a.autor\n  FROM Libro l JOIN Autor a ON a.lcod = l.lcod;', skip: ['LIBRO_AUTOR'],
      sol: 'CREATE OR REPLACE TRIGGER t_libro_autor\nINSTEAD OF INSERT ON Libro_autor\nFOR EACH ROW\nDECLARE\n  v_n NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_n FROM Libro WHERE lcod = :NEW.lcod;\n  IF v_n = 0 THEN\n    INSERT INTO Libro (lcod, titulo, tematica)\n    VALUES (:NEW.lcod, :NEW.titulo, :NEW.tematica);\n  END IF;\n  INSERT INTO Autor (lcod, autor) VALUES (:NEW.lcod, :NEW.autor);\nEND;\n/',
      tests: [{ n: 'Libro nuevo con autor', run: "INSERT INTO Libro_autor VALUES ('L5','Termodinámica','física','Callen');", probe: ['SELECT * FROM Libro ORDER BY 1', 'SELECT * FROM Autor ORDER BY 1, 2'] }, { n: 'Segundo autor de un libro que ya existe', run: "INSERT INTO Libro_autor VALUES ('L1','Mecánica clásica','mecánica','Poole');", probe: ['SELECT * FROM Libro ORDER BY 1', 'SELECT * FROM Autor ORDER BY 1, 2'] }] },
  ],
};

const TOT = ['SELECT num, total FROM Pedido ORDER BY num'];
const pedidos = {
  id: 'pedidos', name: 'Distribuidora de bebidas', origin: 'Basada en el examen 19/01/2024', part: 2, desc: 'Productos, pedidos con total derivado, stock y devoluciones. Pensada para practicar disparadores.',
  script: `-- Distribuidora de bebidas (basada en el enunciado del 19/01/2024, simplificada)
CREATE TABLE Cliente (
   nif     VARCHAR2(9)  CONSTRAINT pk_cliente PRIMARY KEY,
   nombre  VARCHAR2(40) CONSTRAINT nn_cli_nombre NOT NULL,
   email   VARCHAR2(60));

CREATE TABLE Producto (
   codp    NUMBER(4)    CONSTRAINT pk_producto PRIMARY KEY,
   nombre  VARCHAR2(40) CONSTRAINT nn_prod_nombre NOT NULL,
   tipo    VARCHAR2(10) CONSTRAINT nn_prod_tipo NOT NULL
                        CONSTRAINT ck_prod_tipo CHECK (tipo IN ('refresco','alcohol','snack')),
   precio  NUMBER(6,2)  CONSTRAINT nn_prod_precio NOT NULL
                        CONSTRAINT ck_prod_precio CHECK (precio > 0),
   stock   NUMBER(6)    DEFAULT 0 CONSTRAINT nn_prod_stock NOT NULL
                        CONSTRAINT ck_prod_stock CHECK (stock >= 0));

CREATE TABLE Pedido (
   num            NUMBER(6)   CONSTRAINT pk_pedido PRIMARY KEY,
   nif            VARCHAR2(9) CONSTRAINT nn_ped_nif NOT NULL
                              CONSTRAINT fk_ped_cli REFERENCES Cliente (nif),
   fecha          DATE,
   fecha_entrega  DATE,
   -- dato derivado: suma de unidades * precio de sus líneas
   total          NUMBER(9,2) DEFAULT 0 CONSTRAINT nn_ped_total NOT NULL);

CREATE TABLE Linea (
   num       NUMBER(6) CONSTRAINT fk_lin_ped REFERENCES Pedido (num) ON DELETE CASCADE,
   codp      NUMBER(4) CONSTRAINT fk_lin_prod REFERENCES Producto (codp),
   unidades  NUMBER(4) CONSTRAINT nn_lin_uni NOT NULL CONSTRAINT ck_lin_uni CHECK (unidades > 0),
   CONSTRAINT pk_linea PRIMARY KEY (num, codp));

CREATE TABLE Devolucion (
   num      NUMBER(6)   CONSTRAINT pk_devolucion PRIMARY KEY
                        CONSTRAINT fk_dev_ped REFERENCES Pedido (num),
   fecha    DATE        CONSTRAINT nn_dev_fecha NOT NULL,
   importe  NUMBER(9,2) CONSTRAINT nn_dev_importe NOT NULL);

CREATE TABLE Historico_precio (
   codp         NUMBER(4),
   fecha        DATE,
   precio_ant   NUMBER(6,2),
   precio_nuevo NUMBER(6,2));

${ins('Cliente', 'nif, nombre, email', [['50000001A', 'Bar Central', 'central@bar.es'], ['50000002B', 'Casa Pepa', 'pepa@casa.es'], ['50000003C', 'Kiosko Sol', null]])}
${ins('Producto', 'codp, nombre, tipo, precio, stock', [[1, 'Cola 33cl', 'refresco', 0.6, 500], [2, 'Limonada 1,5l', 'refresco', 1.2, 200], [3, 'Cerveza 33cl', 'alcohol', 0.8, 300], [4, 'Vino tinto', 'alcohol', 4.5, 40], [5, 'Patatas fritas', 'snack', 1, 10]])}
${ins('Pedido', 'num, nif, fecha, fecha_entrega, total', [[100, '50000001A', '2026-11-02', '2026-11-05', 92], [101, '50000002B', '2026-11-10', '2026-11-13', 24], [102, '50000001A', '2026-11-20', '2026-11-22', 0]])}
${ins('Linea', 'num, codp, unidades', [[100, 1, 100], [100, 3, 40], [101, 2, 20]])}
COMMIT;
`,
  ex: [
    { id: 'pe1', kind: 'code', title: 'Total del pedido (dato derivado)', text: 'Programa los disparadores sobre Linea para que Pedido.total sea siempre la suma de unidades × precio de sus líneas. Contempla insertar, borrar y modificar líneas.\n\nPara simplificar, supón que el precio de los productos no cambia.',
      sol: 'CREATE OR REPLACE TRIGGER t_total\nAFTER INSERT OR DELETE OR UPDATE ON Linea\nFOR EACH ROW\nDECLARE\n  v_precio Producto.precio%TYPE;\nBEGIN\n  IF DELETING OR UPDATING THEN\n    SELECT precio INTO v_precio FROM Producto WHERE codp = :OLD.codp;\n    UPDATE Pedido SET total = total - :OLD.unidades * v_precio WHERE num = :OLD.num;\n  END IF;\n  IF INSERTING OR UPDATING THEN\n    SELECT precio INTO v_precio FROM Producto WHERE codp = :NEW.codp;\n    UPDATE Pedido SET total = total + :NEW.unidades * v_precio WHERE num = :NEW.num;\n  END IF;\nEND;\n/',
      tests: [{ n: 'Añadir una línea', run: 'INSERT INTO Linea VALUES (102, 2, 10);', probe: TOT }, { n: 'Cambiar las unidades', run: 'UPDATE Linea SET unidades = 50 WHERE num = 100 AND codp = 1;', probe: TOT }, { n: 'Cambiar el producto de una línea', run: 'UPDATE Linea SET codp = 5 WHERE num = 101;', probe: TOT }, { n: 'Mover una línea a otro pedido', run: 'UPDATE Linea SET num = 102 WHERE num = 100 AND codp = 3;', probe: TOT }, { n: 'Borrar una línea', run: 'DELETE FROM Linea WHERE num = 100 AND codp = 3;', probe: TOT }, { n: 'Modificar varias líneas a la vez', run: 'UPDATE Linea SET unidades = unidades * 2;', probe: TOT }] },
    { id: 'pe2', kind: 'code', title: 'Control de stock', text: 'Al insertar una línea hay que descontar sus unidades del stock del producto. Si no hay suficientes, rechaza la operación con un error de aplicación que diga cuántas quedan.',
      sol: "CREATE OR REPLACE TRIGGER t_stock\nBEFORE INSERT ON Linea\nFOR EACH ROW\nDECLARE\n  v_stock Producto.stock%TYPE;\nBEGIN\n  SELECT stock INTO v_stock FROM Producto WHERE codp = :NEW.codp;\n  IF v_stock < :NEW.unidades THEN\n    RAISE_APPLICATION_ERROR(-20020, 'Solo quedan ' || v_stock || ' unidades');\n  END IF;\n  UPDATE Producto SET stock = stock - :NEW.unidades WHERE codp = :NEW.codp;\nEND;\n/",
      tests: [{ n: 'Hay stock de sobra', run: 'INSERT INTO Linea VALUES (102, 2, 10);', probe: ['SELECT codp, stock FROM Producto ORDER BY 1'] }, { n: 'Agotar justo el stock', run: 'INSERT INTO Linea VALUES (102, 5, 10);', probe: ['SELECT codp, stock FROM Producto ORDER BY 1'] }, { n: 'Pedir más de lo que hay', run: 'INSERT INTO Linea VALUES (102, 5, 11);', app: true }, { n: 'Dos líneas del mismo producto en pedidos distintos', run: 'INSERT INTO Linea VALUES (102, 5, 6);\nINSERT INTO Linea VALUES (101, 5, 6);', app: true }] },
    { id: 'pe3', kind: 'code', title: 'Histórico de precios', text: 'Cada vez que cambie el precio de un producto, guarda una fila en Historico_precio con el código, la fecha actual, el precio anterior y el nuevo. Si el UPDATE deja el mismo precio, no debe guardar nada.',
      sol: 'CREATE OR REPLACE TRIGGER t_historico\nAFTER UPDATE OF precio ON Producto\nFOR EACH ROW\nWHEN (OLD.precio <> NEW.precio)\nBEGIN\n  INSERT INTO Historico_precio (codp, fecha, precio_ant, precio_nuevo)\n  VALUES (:OLD.codp, SYSDATE, :OLD.precio, :NEW.precio);\nEND;\n/',
      tests: [{ n: 'Cambiar un precio', run: 'UPDATE Producto SET precio = 0.65 WHERE codp = 1;', probe: ['SELECT codp, TRUNC(SYSDATE - fecha), precio_ant, precio_nuevo FROM Historico_precio'] }, { n: 'Poner el mismo precio', run: 'UPDATE Producto SET precio = precio;', probe: ['SELECT codp, precio_ant, precio_nuevo FROM Historico_precio'] }, { n: 'Subir todos los refrescos', run: "UPDATE Producto SET precio = precio + 0.1 WHERE tipo = 'refresco';", probe: ['SELECT codp, precio_ant, precio_nuevo FROM Historico_precio ORDER BY 1'] }, { n: 'Cambiar solo el stock', run: 'UPDATE Producto SET stock = 5 WHERE codp = 1;', probe: ['SELECT COUNT(*) FROM Historico_precio'] }] },
    { id: 'pe4', kind: 'code', title: 'Rellenar valores con :NEW', text: 'Al insertar un pedido: si no se indica la fecha, pon la de hoy sin hora (TRUNC(SYSDATE)); si no se indica la fecha de entrega, que sea 3 días después de la fecha del pedido. Además, el total de un pedido nuevo tiene que quedar siempre a 0, se ponga lo que se ponga.',
      sol: 'CREATE OR REPLACE TRIGGER t_pedido_defecto\nBEFORE INSERT ON Pedido\nFOR EACH ROW\nBEGIN\n  IF :NEW.fecha IS NULL THEN\n    :NEW.fecha := TRUNC(SYSDATE);\n  END IF;\n  IF :NEW.fecha_entrega IS NULL THEN\n    :NEW.fecha_entrega := :NEW.fecha + 3;\n  END IF;\n  :NEW.total := 0;\nEND;\n/',
      tests: [{ n: 'Pedido sin fechas', run: "INSERT INTO Pedido (num, nif) VALUES (200, '50000001A');", probe: ['SELECT fecha, fecha_entrega, total FROM Pedido WHERE num = 200'] }, { n: 'Pedido con fecha y sin entrega', run: "INSERT INTO Pedido VALUES (200, '50000001A', DATE '2026-12-30', NULL, 0);", probe: ['SELECT fecha, fecha_entrega, total FROM Pedido WHERE num = 200'] }, { n: 'Pedido con todo indicado y un total falso', run: "INSERT INTO Pedido VALUES (200, '50000001A', DATE '2026-12-30', DATE '2026-12-31', 999);", probe: ['SELECT fecha, fecha_entrega, total FROM Pedido WHERE num = 200'] }] },
    { id: 'pe5', kind: 'code', title: 'Más refrescos que alcohol', text: 'Enunciado del 19/01/2024: «en cada pedido el número de unidades solicitadas de refrescos debe ser mayor que el número de unidades de bebidas alcohólicas».\n\nAplícalo a los pedidos que llevan algo de alcohol, al insertar, modificar o borrar líneas. Una línea de alcohol se rechaza si en ese momento la regla no se cumple. Cuidado con la tabla mutante.',
      sol: "CREATE OR REPLACE TRIGGER t_alcohol\nAFTER INSERT OR UPDATE OR DELETE ON Linea\nDECLARE\n  v_malos NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_malos\n  FROM (SELECT l.num\n        FROM Linea l JOIN Producto p ON p.codp = l.codp\n        GROUP BY l.num\n        HAVING SUM(CASE WHEN p.tipo = 'alcohol' THEN l.unidades ELSE 0 END) > 0\n           AND SUM(CASE WHEN p.tipo = 'refresco' THEN l.unidades ELSE 0 END)\n            <= SUM(CASE WHEN p.tipo = 'alcohol' THEN l.unidades ELSE 0 END));\n  IF v_malos > 0 THEN\n    RAISE_APPLICATION_ERROR(-20030, 'Tiene que haber más refrescos que alcohol');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Añadir un refresco', run: 'INSERT INTO Linea VALUES (102, 1, 5);', probe: ['SELECT COUNT(*) FROM Linea'] }, { n: 'Alcohol en un pedido sin refrescos', run: 'INSERT INTO Linea VALUES (102, 3, 1);', app: true }, { n: 'Igual cantidad de alcohol que de refrescos', run: 'INSERT INTO Linea VALUES (101, 4, 20);', app: true }, { n: 'Menos alcohol que refrescos', run: 'INSERT INTO Linea VALUES (101, 4, 19);', probe: ['SELECT COUNT(*) FROM Linea'] }, { n: 'Borrar los refrescos de un pedido con cerveza', run: 'DELETE FROM Linea WHERE num = 100 AND codp = 1;', app: true }, { n: 'Bajar los refrescos por debajo del alcohol', run: 'UPDATE Linea SET unidades = 30 WHERE num = 100 AND codp = 1;', app: true }] },
    { id: 'pe6', kind: 'code', title: 'Condiciones de las devoluciones', text: 'Una devolución no puede ser anterior a la fecha de entrega del pedido, y su importe no puede superar la mitad del total del pedido. Impide insertar o modificar devoluciones que no lo cumplan, con un mensaje distinto en cada caso.',
      sol: "CREATE OR REPLACE TRIGGER t_devolucion\nBEFORE INSERT OR UPDATE ON Devolucion\nFOR EACH ROW\nDECLARE\n  v_ped Pedido%ROWTYPE;\nBEGIN\n  SELECT * INTO v_ped FROM Pedido WHERE num = :NEW.num;\n  IF :NEW.fecha < v_ped.fecha_entrega THEN\n    RAISE_APPLICATION_ERROR(-20040, 'La devolución es anterior a la entrega');\n  END IF;\n  IF :NEW.importe > v_ped.total / 2 THEN\n    RAISE_APPLICATION_ERROR(-20041, 'El importe supera la mitad del pedido');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Devolución correcta', run: "INSERT INTO Devolucion VALUES (100, DATE '2026-11-10', 46);", probe: ['SELECT * FROM Devolucion'] }, { n: 'El mismo día de la entrega', run: "INSERT INTO Devolucion VALUES (100, DATE '2026-11-05', 10);", probe: ['SELECT * FROM Devolucion'] }, { n: 'Antes de la entrega', run: "INSERT INTO Devolucion VALUES (100, DATE '2026-11-04', 10);", app: true }, { n: 'Más de la mitad', run: "INSERT INTO Devolucion VALUES (100, DATE '2026-11-10', 46.01);", app: true }, { n: 'Subir después el importe', run: "INSERT INTO Devolucion VALUES (100, DATE '2026-11-10', 10);\nUPDATE Devolucion SET importe = 80;", app: true }] },
    { id: 'pe7', kind: 'code', title: 'Procedimiento con parámetro OUT', text: "Crea SUBIR_PRECIOS(p_tipo IN, p_pct IN, p_cuantos OUT) que suba un p_pct por ciento el precio de los productos de ese tipo (redondeado a 2 decimales) y devuelva en p_cuantos cuántos ha cambiado. Si p_pct no es mayor que 0, lanza un error de aplicación.",
      sol: "CREATE OR REPLACE PROCEDURE subir_precios (\n  p_tipo    IN  Producto.tipo%TYPE,\n  p_pct     IN  NUMBER,\n  p_cuantos OUT NUMBER) IS\nBEGIN\n  IF p_pct <= 0 THEN\n    RAISE_APPLICATION_ERROR(-20050, 'El porcentaje debe ser positivo');\n  END IF;\n  UPDATE Producto\n  SET precio = ROUND(precio * (1 + p_pct / 100), 2)\n  WHERE tipo = p_tipo;\n  p_cuantos := SQL%ROWCOUNT;\nEND;\n/", out: true,
      tests: [{ n: 'Subir los refrescos un 10 %', run: "DECLARE\n  n NUMBER;\nBEGIN\n  subir_precios('refresco', 10, n);\n  DBMS_OUTPUT.PUT_LINE(n);\nEND;\n/", probe: ['SELECT codp, precio FROM Producto ORDER BY 1'] }, { n: 'Un tipo que no existe', run: "DECLARE\n  n NUMBER;\nBEGIN\n  subir_precios('agua', 10, n);\n  DBMS_OUTPUT.PUT_LINE(n);\nEND;\n/", probe: ['SELECT codp, precio FROM Producto ORDER BY 1'] }, { n: 'Porcentaje 0', run: "DECLARE\n  n NUMBER;\nBEGIN\n  subir_precios('refresco', 0, n);\nEND;\n/", app: true }] },
    { id: 'pe8', kind: 'code', title: 'Función con excepciones', text: "Crea la función CLIENTE_DE(p_num) que devuelva el nombre del cliente que hizo ese pedido. Si el pedido no existe, debe devolver 'Pedido desconocido'.",
      sol: "CREATE OR REPLACE FUNCTION cliente_de (p_num IN Pedido.num%TYPE)\nRETURN VARCHAR2 IS\n  v_nombre Cliente.nombre%TYPE;\nBEGIN\n  SELECT c.nombre INTO v_nombre\n  FROM Pedido p JOIN Cliente c ON c.nif = p.nif\n  WHERE p.num = p_num;\n  RETURN v_nombre;\nEXCEPTION\n  WHEN NO_DATA_FOUND THEN\n    RETURN 'Pedido desconocido';\nEND;\n/",
      tests: [{ n: 'Pedido que existe', run: '', probe: ['SELECT num, cliente_de(num) FROM Pedido ORDER BY 1'] }, { n: 'Pedido que no existe', run: '', probe: ['SELECT cliente_de(999) FROM DUAL'] }] },
  ],
};

const gimnasio = {
  id: 'gimnasio', name: 'Gimnasios VidaSana', origin: 'Basada en el examen 09/01/2025', part: 2, desc: 'Actividades, salas, monitores y reservas con plazas limitadas.',
  script: `-- Gimnasios VidaSana (basada en el enunciado del 09/01/2025, simplificada)
CREATE TABLE Cliente (
   email   VARCHAR2(40) CONSTRAINT pk_cliente PRIMARY KEY,
   nombre  VARCHAR2(40) CONSTRAINT nn_cli_nom NOT NULL);

CREATE TABLE Monitor (
   email      VARCHAR2(40) CONSTRAINT pk_monitor PRIMARY KEY,
   nombre     VARCHAR2(40) CONSTRAINT nn_mon_nom NOT NULL,
   categoria  VARCHAR2(20));

CREATE TABLE Sala (
   cods         VARCHAR2(4)  CONSTRAINT pk_sala PRIMARY KEY,
   descripcion  VARCHAR2(40),
   capacidad    NUMBER(3)    CONSTRAINT nn_sala_cap NOT NULL);

CREATE TABLE Actividad (
   coda         VARCHAR2(4)  CONSTRAINT pk_actividad PRIMARY KEY,
   descripcion  VARCHAR2(40) CONSTRAINT nn_act_desc NOT NULL,
   cods         VARCHAR2(4)  CONSTRAINT nn_act_sala NOT NULL
                             CONSTRAINT fk_act_sala REFERENCES Sala (cods),
   monitor      VARCHAR2(40) CONSTRAINT nn_act_mon NOT NULL
                             CONSTRAINT fk_act_mon REFERENCES Monitor (email),
   inicio       DATE         CONSTRAINT nn_act_ini NOT NULL,
   duracion     NUMBER(3)    CONSTRAINT nn_act_dur NOT NULL, -- en minutos
   plazas       NUMBER(3)    CONSTRAINT nn_act_plazas NOT NULL,
   -- dato derivado: número de reservas
   inscritos    NUMBER(3)    DEFAULT 0 CONSTRAINT nn_act_ins NOT NULL);

CREATE TABLE Reserva (
   coda   VARCHAR2(4)  CONSTRAINT fk_res_act REFERENCES Actividad (coda),
   email  VARCHAR2(40) CONSTRAINT fk_res_cli REFERENCES Cliente (email),
   fecha  DATE         CONSTRAINT nn_res_fecha NOT NULL,
   CONSTRAINT pk_reserva PRIMARY KEY (coda, email));

${ins('Cliente', 'email, nombre', [['ada@mail.es', 'Ada Pons'], ['bru@mail.es', 'Bru Solà'], ['cai@mail.es', 'Caio Prieto'], ['dana@mail.es', 'Dana Rius']])}
${ins('Monitor', 'email, nombre, categoria', [['mia@vidasana.es', 'Mia Torres', 'Senior'], ['leo@vidasana.es', 'Leo Camps', 'Júnior']])}
${ins('Sala', 'cods, descripcion, capacidad', [['S1', 'Sala grande', 20], ['S2', 'Sala pequeña', 6]])}
${ins('Actividad', 'coda, descripcion, cods, monitor, inicio, duracion, plazas, inscritos', [['A1', 'Yoga', 'S1', 'mia@vidasana.es', '2026-12-14 10:00', 60, 15, 2], ['A2', 'Spinning', 'S2', 'leo@vidasana.es', '2026-12-14 10:00', 45, 2, 1], ['A3', 'Pilates', 'S1', 'mia@vidasana.es', '2026-12-14 12:00', 60, 10, 0]])}
${ins('Reserva', 'coda, email, fecha', [['A1', 'ada@mail.es', '2026-12-12 18:00'], ['A1', 'bru@mail.es', '2026-12-13 09:00'], ['A2', 'ada@mail.es', '2026-12-13 09:30']])}
COMMIT;
`,
  ex: [
    { id: 'gi1', kind: 'code', title: 'Un monitor no puede ser cliente', text: '«Los monitores no tienen permitido registrarse como clientes del gimnasio». Impide que un mismo correo esté a la vez en Cliente y en Monitor, se dé de alta en una tabla o en la otra. Necesitas dos disparadores.',
      sol: "CREATE OR REPLACE TRIGGER t_cliente_no_monitor\nBEFORE INSERT OR UPDATE OF email ON Cliente\nFOR EACH ROW\nDECLARE\n  v_n NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_n FROM Monitor WHERE email = :NEW.email;\n  IF v_n > 0 THEN\n    RAISE_APPLICATION_ERROR(-20001, 'Ese correo es de un monitor');\n  END IF;\nEND;\n/\n\nCREATE OR REPLACE TRIGGER t_monitor_no_cliente\nBEFORE INSERT OR UPDATE OF email ON Monitor\nFOR EACH ROW\nDECLARE\n  v_n NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_n FROM Cliente WHERE email = :NEW.email;\n  IF v_n > 0 THEN\n    RAISE_APPLICATION_ERROR(-20002, 'Ese correo es de un cliente');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Cliente nuevo normal', run: "INSERT INTO Cliente VALUES ('eva@mail.es','Eva');", probe: ['SELECT COUNT(*) FROM Cliente'] }, { n: 'Un monitor se registra como cliente', run: "INSERT INTO Cliente VALUES ('mia@vidasana.es','Mia');", app: true }, { n: 'Un cliente se da de alta como monitor', run: "INSERT INTO Monitor VALUES ('ada@mail.es','Ada',NULL);", app: true }, { n: 'Cambiar el correo de un cliente por el de un monitor', run: "UPDATE Cliente SET email = 'leo@vidasana.es' WHERE email = 'dana@mail.es';", app: true }, { n: 'Cambiar solo el nombre', run: "UPDATE Cliente SET nombre = 'Dana R.' WHERE email = 'dana@mail.es';", probe: ['SELECT nombre FROM Cliente ORDER BY 1'] }] },
    { id: 'gi2', kind: 'code', title: 'Número de inscritos (dato derivado)', text: 'Mantén Actividad.inscritos con el número de reservas de cada actividad al insertar, borrar o cambiar de actividad una reserva.',
      sol: 'CREATE OR REPLACE TRIGGER t_inscritos\nAFTER INSERT OR DELETE OR UPDATE OF coda ON Reserva\nFOR EACH ROW\nBEGIN\n  IF INSERTING OR UPDATING THEN\n    UPDATE Actividad SET inscritos = inscritos + 1 WHERE coda = :NEW.coda;\n  END IF;\n  IF DELETING OR UPDATING THEN\n    UPDATE Actividad SET inscritos = inscritos - 1 WHERE coda = :OLD.coda;\n  END IF;\nEND;\n/',
      tests: [{ n: 'Nueva reserva', run: "INSERT INTO Reserva VALUES ('A3','cai@mail.es',SYSDATE);", probe: ['SELECT coda, inscritos FROM Actividad ORDER BY 1'] }, { n: 'Cancelar una reserva', run: "DELETE FROM Reserva WHERE coda = 'A1' AND email = 'ada@mail.es';", probe: ['SELECT coda, inscritos FROM Actividad ORDER BY 1'] }, { n: 'Cambiar de actividad', run: "UPDATE Reserva SET coda = 'A3' WHERE coda = 'A2';", probe: ['SELECT coda, inscritos FROM Actividad ORDER BY 1'] }, { n: 'Cambiar solo la fecha', run: 'UPDATE Reserva SET fecha = fecha + 1;', probe: ['SELECT coda, inscritos FROM Actividad ORDER BY 1'] }] },
    { id: 'gi3', kind: 'code', title: 'No superar las plazas', text: 'Rechaza una reserva si la actividad ya tiene todas sus plazas ocupadas. Cuenta las reservas en la tabla Reserva, sin usar la columna inscritos.\n\nTiene que funcionar también con INSERT … SELECT, así que consultar Reserva desde un disparador de fila no vale.',
      sol: "CREATE OR REPLACE TRIGGER t_plazas\nFOR INSERT OR UPDATE OF coda ON Reserva\nCOMPOUND TRIGGER\n  TYPE t_codigos IS TABLE OF Actividad.coda%TYPE INDEX BY PLS_INTEGER;\n  v_cod t_codigos;\n\n  AFTER EACH ROW IS\n  BEGIN\n    v_cod(v_cod.COUNT + 1) := :NEW.coda;\n  END AFTER EACH ROW;\n\n  AFTER STATEMENT IS\n    v_plazas NUMBER;\n    v_hay    NUMBER;\n  BEGIN\n    FOR i IN 1 .. v_cod.COUNT LOOP\n      SELECT plazas INTO v_plazas FROM Actividad WHERE coda = v_cod(i);\n      SELECT COUNT(*) INTO v_hay FROM Reserva WHERE coda = v_cod(i);\n      IF v_hay > v_plazas THEN\n        RAISE_APPLICATION_ERROR(-20010, 'La actividad ' || v_cod(i) || ' está completa');\n      END IF;\n    END LOOP;\n  END AFTER STATEMENT;\nEND t_plazas;\n/",
      tests: [{ n: 'Quedan plazas', run: "INSERT INTO Reserva VALUES ('A2','bru@mail.es',SYSDATE);", probe: ['SELECT COUNT(*) FROM Reserva'] }, { n: 'La actividad está llena', run: "INSERT INTO Reserva VALUES ('A2','bru@mail.es',SYSDATE);\nINSERT INTO Reserva VALUES ('A2','cai@mail.es',SYSDATE);", app: true }, { n: 'Varias reservas de golpe con INSERT … SELECT', run: "INSERT INTO Reserva SELECT 'A2', email, SYSDATE FROM Cliente WHERE email <> 'ada@mail.es';", app: true }, { n: 'Pasarse a una actividad llena', run: "INSERT INTO Reserva VALUES ('A2','cai@mail.es',SYSDATE);\nUPDATE Reserva SET coda = 'A2' WHERE coda = 'A1' AND email = 'bru@mail.es';", app: true }] },
    { id: 'gi4', kind: 'code', title: 'Dos actividades a la vez en la misma sala', text: '«No pueden planificarse dos actividades en el mismo horario y sala». Rechaza insertar o modificar una actividad si se solapa con otra en la misma sala.\n\nUna actividad ocupa desde inicio hasta inicio + duracion/1440 (duracion está en minutos). Que una empiece justo cuando acaba otra sí se permite.',
      sol: "CREATE OR REPLACE TRIGGER t_solape\nAFTER INSERT OR UPDATE ON Actividad\nDECLARE\n  v_n NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_n\n  FROM Actividad a JOIN Actividad b\n    ON a.cods = b.cods AND a.coda < b.coda\n  WHERE a.inicio < b.inicio + b.duracion / 1440\n    AND b.inicio < a.inicio + a.duracion / 1440;\n  IF v_n > 0 THEN\n    RAISE_APPLICATION_ERROR(-20020, 'La sala ya está ocupada a esa hora');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Otra hora', run: "INSERT INTO Actividad VALUES ('A9','Zumba','S1','leo@vidasana.es',TO_DATE('14/12/2026 16:00','DD/MM/YYYY HH24:MI'),60,10,0);", probe: ['SELECT COUNT(*) FROM Actividad'] }, { n: 'Se solapa a medias', run: "INSERT INTO Actividad VALUES ('A9','Zumba','S1','leo@vidasana.es',TO_DATE('14/12/2026 10:30','DD/MM/YYYY HH24:MI'),60,10,0);", app: true }, { n: 'Empieza justo al acabar la otra', run: "INSERT INTO Actividad VALUES ('A9','Zumba','S1','leo@vidasana.es',TO_DATE('14/12/2026 11:00','DD/MM/YYYY HH24:MI'),60,10,0);", probe: ['SELECT COUNT(*) FROM Actividad'] }, { n: 'Misma hora en otra sala', run: "INSERT INTO Actividad VALUES ('A9','Zumba','S2','leo@vidasana.es',TO_DATE('14/12/2026 12:00','DD/MM/YYYY HH24:MI'),60,5,0);", probe: ['SELECT COUNT(*) FROM Actividad'] }, { n: 'Alargar una actividad hasta pisar la siguiente', run: "UPDATE Actividad SET duracion = 150 WHERE coda = 'A1';", app: true }] },
    { id: 'gi5', kind: 'code', title: 'Reservar solo en las 48 h anteriores', text: 'Los clientes solo pueden apuntarse desde 48 horas antes del inicio de la actividad y hasta que empieza. Rechaza las reservas cuya fecha quede fuera de ese intervalo, con un mensaje distinto para cada caso.',
      sol: "CREATE OR REPLACE TRIGGER t_48h\nBEFORE INSERT OR UPDATE ON Reserva\nFOR EACH ROW\nDECLARE\n  v_inicio Actividad.inicio%TYPE;\nBEGIN\n  SELECT inicio INTO v_inicio FROM Actividad WHERE coda = :NEW.coda;\n  IF :NEW.fecha < v_inicio - 2 THEN\n    RAISE_APPLICATION_ERROR(-20030, 'Todavía no se puede reservar');\n  ELSIF :NEW.fecha >= v_inicio THEN\n    RAISE_APPLICATION_ERROR(-20031, 'La actividad ya ha empezado');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Un día antes', run: "INSERT INTO Reserva VALUES ('A3','cai@mail.es',TO_DATE('13/12/2026 12:00','DD/MM/YYYY HH24:MI'));", probe: ['SELECT COUNT(*) FROM Reserva'] }, { n: 'Tres días antes', run: "INSERT INTO Reserva VALUES ('A3','cai@mail.es',TO_DATE('11/12/2026 12:00','DD/MM/YYYY HH24:MI'));", app: true }, { n: 'Cuando ya ha empezado', run: "INSERT INTO Reserva VALUES ('A3','cai@mail.es',TO_DATE('14/12/2026 12:30','DD/MM/YYYY HH24:MI'));", app: true }, { n: 'Justo 48 horas antes', run: "INSERT INTO Reserva VALUES ('A3','cai@mail.es',TO_DATE('12/12/2026 12:00','DD/MM/YYYY HH24:MI'));", probe: ['SELECT COUNT(*) FROM Reserva'] }] },
    { id: 'gi6', kind: 'code', title: 'Las plazas caben en la sala', text: 'Las plazas de una actividad no pueden superar la capacidad de su sala. Controla los dos sitios desde donde se puede romper: al insertar o modificar una actividad y al reducir la capacidad de una sala.',
      sol: "CREATE OR REPLACE TRIGGER t_act_capacidad\nBEFORE INSERT OR UPDATE OF plazas, cods ON Actividad\nFOR EACH ROW\nDECLARE\n  v_cap Sala.capacidad%TYPE;\nBEGIN\n  SELECT capacidad INTO v_cap FROM Sala WHERE cods = :NEW.cods;\n  IF :NEW.plazas > v_cap THEN\n    RAISE_APPLICATION_ERROR(-20040, 'En la sala solo caben ' || v_cap);\n  END IF;\nEND;\n/\n\nCREATE OR REPLACE TRIGGER t_sala_capacidad\nBEFORE UPDATE OF capacidad ON Sala\nFOR EACH ROW\nDECLARE\n  v_max NUMBER;\nBEGIN\n  SELECT MAX(plazas) INTO v_max FROM Actividad WHERE cods = :NEW.cods;\n  IF v_max > :NEW.capacidad THEN\n    RAISE_APPLICATION_ERROR(-20041, 'Hay una actividad con ' || v_max || ' plazas');\n  END IF;\nEND;\n/",
      tests: [{ n: 'Subir las plazas hasta el máximo', run: "UPDATE Actividad SET plazas = 20 WHERE coda = 'A1';", probe: ['SELECT coda, plazas FROM Actividad ORDER BY 1'] }, { n: 'Pasarse de la capacidad', run: "UPDATE Actividad SET plazas = 21 WHERE coda = 'A1';", app: true }, { n: 'Mover una actividad grande a la sala pequeña', run: "UPDATE Actividad SET cods = 'S2' WHERE coda = 'A3';", app: true }, { n: 'Reducir demasiado la sala', run: "UPDATE Sala SET capacidad = 12 WHERE cods = 'S1';", app: true }, { n: 'Reducir la sala sin problema', run: "UPDATE Sala SET capacidad = 15 WHERE cods = 'S1';", probe: ['SELECT cods, capacidad FROM Sala ORDER BY 1'] }] },
    { id: 'gi7', kind: 'code', title: 'Procedimiento con excepciones propias', text: "Crea APUNTAR(p_coda, p_email, p_fecha) que inserte la reserva y escriba con DBMS_OUTPUT una de estas líneas exactas, sin que salga ningún error:\n\n· Reserva hecha\n· Ya estaba apuntado   (si se repite la clave primaria: DUP_VAL_ON_INDEX)\n· No existe la actividad\n· Actividad completa   (declara tu propia excepción y lánzala con RAISE)", out: true,
      sol: "CREATE OR REPLACE PROCEDURE apuntar (\n  p_coda  IN Reserva.coda%TYPE,\n  p_email IN Reserva.email%TYPE,\n  p_fecha IN DATE) IS\n  e_completa EXCEPTION;\n  v_plazas Actividad.plazas%TYPE;\n  v_hay    NUMBER;\n  v_ya     NUMBER;\nBEGIN\n  SELECT plazas INTO v_plazas FROM Actividad WHERE coda = p_coda;\n  SELECT COUNT(*) INTO v_ya FROM Reserva WHERE coda = p_coda AND email = p_email;\n  SELECT COUNT(*) INTO v_hay FROM Reserva WHERE coda = p_coda;\n  IF v_hay >= v_plazas AND v_ya = 0 THEN\n    RAISE e_completa;\n  END IF;\n  INSERT INTO Reserva (coda, email, fecha) VALUES (p_coda, p_email, p_fecha);\n  DBMS_OUTPUT.PUT_LINE('Reserva hecha');\nEXCEPTION\n  WHEN DUP_VAL_ON_INDEX THEN\n    DBMS_OUTPUT.PUT_LINE('Ya estaba apuntado');\n  WHEN NO_DATA_FOUND THEN\n    DBMS_OUTPUT.PUT_LINE('No existe la actividad');\n  WHEN e_completa THEN\n    DBMS_OUTPUT.PUT_LINE('Actividad completa');\nEND;\n/",
      tests: [{ n: 'Reserva normal', run: "EXEC apuntar('A3','cai@mail.es',SYSDATE)", probe: ['SELECT coda, email FROM Reserva ORDER BY 1, 2'] }, { n: 'Repetida', run: "EXEC apuntar('A1','ada@mail.es',SYSDATE)", probe: ['SELECT coda, email FROM Reserva ORDER BY 1, 2'] }, { n: 'Actividad inexistente', run: "EXEC apuntar('A7','ada@mail.es',SYSDATE)" }, { n: 'Completa', run: "EXEC apuntar('A2','bru@mail.es',SYSDATE)\nEXEC apuntar('A2','cai@mail.es',SYSDATE)", probe: ['SELECT coda, email FROM Reserva ORDER BY 1, 2'] }] },
  ],
};
export default [biblioteca, pedidos, gimnasio];

/** Ejercicios de disparadores sobre los esquemas del primer parcial */
export const extra = {
  taxis: [{ id: 'tx9', part: 2, kind: 'code', title: 'Disparador: máximo dos taxistas por taxi y día', text: 'Impide que en una misma fecha un taxi tenga más de dos taxistas en Conduce. Tiene que funcionar para inserciones de una o varias filas y para modificaciones.', sol: "CREATE OR REPLACE TRIGGER t_dos_turnos\nAFTER INSERT OR UPDATE ON Conduce\nDECLARE\n  v_n NUMBER;\nBEGIN\n  SELECT COUNT(*) INTO v_n\n  FROM (SELECT matrícula, fecha\n        FROM Conduce\n        GROUP BY matrícula, fecha\n        HAVING COUNT(*) > 2);\n  IF v_n > 0 THEN\n    RAISE_APPLICATION_ERROR(-20001, 'Ese taxi ya tiene dos taxistas ese día');\n  END IF;\nEND;\n/", tests: [{ n: 'Segundo taxista del día', run: "INSERT INTO Conduce VALUES ('10000002B','1111AAA',DATE '2026-10-02'+1,SYSDATE,NULL);\nINSERT INTO Conduce VALUES ('10000003C','1111AAA',DATE '2026-10-02'+1,SYSDATE,NULL);", probe: ['SELECT COUNT(*) FROM Conduce'] }, { n: 'Tercer taxista del día', run: "INSERT INTO Conduce VALUES ('10000003C','1111AAA',DATE '2026-10-01',SYSDATE,NULL);", app: true }, { n: 'Tres de golpe con INSERT … SELECT', run: "INSERT INTO Conduce SELECT dni, '5555EEE', DATE '2026-12-01', SYSDATE, NULL FROM Taxista WHERE edad > 40;", app: true }] }],
  natacion: [{ id: 'na8', part: 2, kind: 'code', title: 'Disparador: género de la prueba', text: "Un nadador solo puede competir en pruebas de su mismo género o en pruebas de género 'Mixto'. Prográmalo sobre Compite, para inserciones y modificaciones.", sol: "CREATE OR REPLACE TRIGGER t_genero\nBEFORE INSERT OR UPDATE ON Compite\nFOR EACH ROW\nDECLARE\n  v_nadador Nadador.genero%TYPE;\n  v_prueba  Prueba.genero%TYPE;\nBEGIN\n  SELECT genero INTO v_nadador FROM Nadador WHERE dni = :NEW.nadador;\n  SELECT genero INTO v_prueba FROM Prueba WHERE id_prueba = :NEW.prueba;\n  IF v_prueba <> 'Mixto' AND v_prueba <> v_nadador THEN\n    RAISE_APPLICATION_ERROR(-20001, 'La prueba es de género ' || v_prueba);\n  END IF;\nEND;\n/", tests: [{ n: 'Mismo género', run: "INSERT INTO Compite VALUES ('30000003C','P004',1,1,70);", probe: ['SELECT COUNT(*) FROM Compite'] }, { n: 'Género distinto', run: "INSERT INTO Compite VALUES ('30000003C','P002',1,1,70);", app: true }, { n: 'Prueba mixta', run: "INSERT INTO Compite VALUES ('30000003C','P006',1,1,170);", probe: ['SELECT COUNT(*) FROM Compite'] }, { n: 'Cambiar la prueba a una de otro género', run: "UPDATE Compite SET prueba = 'P005' WHERE nadador = '30000001A' AND prueba = 'P004';", app: true }] }],
};
