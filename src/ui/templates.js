export default [
  ['Disparador de fila', 'Comprueba o cambia cada fila (:OLD y :NEW)', `CREATE OR REPLACE TRIGGER nombre
BEFORE INSERT OR UPDATE ON tabla
FOR EACH ROW
WHEN (NEW.columna IS NOT NULL)
DECLARE
  v_n NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_n
  FROM otra_tabla
  WHERE clave = :NEW.clave;
  IF v_n = 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'Mensaje para el usuario');
  END IF;
END;
/
`],
  ['Disparador de dato derivado', 'Mantiene un contador o un total', `CREATE OR REPLACE TRIGGER nombre
AFTER INSERT OR DELETE OR UPDATE ON tabla
FOR EACH ROW
BEGIN
  IF DELETING OR UPDATING THEN
    UPDATE padre SET contador = contador - 1 WHERE clave = :OLD.clave;
  END IF;
  IF INSERTING OR UPDATING THEN
    UPDATE padre SET contador = contador + 1 WHERE clave = :NEW.clave;
  END IF;
END;
/
`],
  ['Disparador de sentencia', 'Se ejecuta una vez; puede consultar su propia tabla', `CREATE OR REPLACE TRIGGER nombre
AFTER INSERT OR UPDATE ON tabla
DECLARE
  v_malos NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_malos
  FROM (SELECT clave
        FROM tabla
        GROUP BY clave
        HAVING COUNT(*) > 3);
  IF v_malos > 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'Mensaje para el usuario');
  END IF;
END;
/
`],
  ['Disparador compuesto', 'Evita la tabla mutante sabiendo qué filas han cambiado', `CREATE OR REPLACE TRIGGER nombre
FOR INSERT OR UPDATE ON tabla
COMPOUND TRIGGER
  TYPE t_claves IS TABLE OF tabla.clave%TYPE INDEX BY PLS_INTEGER;
  v_claves t_claves;

  AFTER EACH ROW IS
  BEGIN
    v_claves(v_claves.COUNT + 1) := :NEW.clave;
  END AFTER EACH ROW;

  AFTER STATEMENT IS
    v_n NUMBER;
  BEGIN
    FOR i IN 1 .. v_claves.COUNT LOOP
      SELECT COUNT(*) INTO v_n FROM tabla WHERE clave = v_claves(i);
      IF v_n > 3 THEN
        RAISE_APPLICATION_ERROR(-20001, 'Mensaje para el usuario');
      END IF;
    END LOOP;
  END AFTER STATEMENT;
END nombre;
/
`],
  ['Disparador INSTEAD OF', 'Permite modificar una vista', `CREATE OR REPLACE TRIGGER nombre
INSTEAD OF INSERT ON vista
FOR EACH ROW
BEGIN
  INSERT INTO tabla (columna) VALUES (:NEW.columna);
END;
/
`],
  ['Procedimiento', 'Con parámetros IN y OUT', `CREATE OR REPLACE PROCEDURE nombre (
  p_entrada IN  tabla.columna%TYPE,
  p_salida  OUT NUMBER) IS
BEGIN
  UPDATE tabla SET columna = p_entrada WHERE clave = 1;
  p_salida := SQL%ROWCOUNT;
END;
/
`],
  ['Función', 'Devuelve un valor y captura NO_DATA_FOUND', `CREATE OR REPLACE FUNCTION nombre (p_clave IN tabla.clave%TYPE)
RETURN VARCHAR2 IS
  v_valor tabla.columna%TYPE;
BEGIN
  SELECT columna INTO v_valor FROM tabla WHERE clave = p_clave;
  RETURN v_valor;
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    RETURN NULL;
END;
/
`],
  ['Cursor explícito', 'OPEN, FETCH y CLOSE', `DECLARE
  CURSOR c IS
    SELECT columna FROM tabla ORDER BY columna;
  v c%ROWTYPE;
BEGIN
  OPEN c;
  LOOP
    FETCH c INTO v;
    EXIT WHEN c%NOTFOUND;
    DBMS_OUTPUT.PUT_LINE(v.columna);
  END LOOP;
  CLOSE c;
END;
/
`],
  ['Cursor con FOR', 'La forma corta', `BEGIN
  FOR r IN (SELECT columna FROM tabla ORDER BY columna) LOOP
    DBMS_OUTPUT.PUT_LINE(r.columna);
  END LOOP;
END;
/
`],
  ['Bloque con excepciones', 'Predefinidas y propias', `DECLARE
  e_propia EXCEPTION;
BEGIN
  RAISE e_propia;
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    DBMS_OUTPUT.PUT_LINE('No hay datos');
  WHEN TOO_MANY_ROWS THEN
    DBMS_OUTPUT.PUT_LINE('Hay más de una fila');
  WHEN e_propia THEN
    DBMS_OUTPUT.PUT_LINE('Mi excepción');
  WHEN OTHERS THEN
    DBMS_OUTPUT.PUT_LINE(SQLCODE || ' ' || SQLERRM);
END;
/
`],
];
