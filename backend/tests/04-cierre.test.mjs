// Cierre de la suite: las pruebas no dejaron datos temporales y el padrón real
// conserva exactamente sus alumnos activos.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { PREFIJO_CCT, cerrarDb, contarActivos, db } from './helpers.mjs';

after(cerrarDb);

test('Sin residuos: ningún plantel, alumno ni documento de prueba (15XQA…)', async () => {
  const patron = `${PREFIJO_CCT}%`;
  const [[r]] = await db().query(
    `SELECT (SELECT COUNT(*) FROM escuelas WHERE cct LIKE ?) AS escuelas,
            (SELECT COUNT(*) FROM beneficiarios WHERE escuela_cct LIKE ?) AS alumnos,
            (SELECT COUNT(*) FROM documentos WHERE escuela_cct LIKE ?) AS documentos`,
    [patron, patron, patron]
  );
  assert.deepEqual({ ...r, escuelas: Number(r.escuelas), alumnos: Number(r.alumnos), documentos: Number(r.documentos) }, { escuelas: 0, alumnos: 0, documentos: 0 });
});

// QA_ACTIVOS_ESPERADOS fija el conteo esperado del padrón vigente (p. ej. 9199);
// sin la variable solo se informa, para que la suite no dependa de una cifra que
// cambia con cada carga del padrón DIFEM.
test('Alumnos activos del padrón real', async (t) => {
  const activos = await contarActivos();
  t.diagnostic(`alumnos activos: ${activos}`);
  if (process.env.QA_ACTIVOS_ESPERADOS) assert.equal(activos, Number(process.env.QA_ACTIVOS_ESPERADOS));
  assert.ok(activos > 0);
});
