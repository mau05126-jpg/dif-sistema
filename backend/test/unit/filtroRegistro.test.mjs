import { test } from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2';

process.env.JWT_SECRET ||= 'x'.repeat(64);
process.env.CIFRADO_LLAVE ||= 'a'.repeat(64);
const { filtrosBeneficiarios } = await import('../../src/services/listadosNominales.js');

const sql = (registro) => {
  const { where, params } = filtrosBeneficiarios({ estado: 'all', registro });
  return mysql.format(where, params);
};

test('registro_completo incluye a quienes ya entregaron documentación', () => {
  assert.match(sql('registro_completo'), /estado_registro IN \('registro_completo', 'documentacion_entregada'\)/);
});

test('las demás etapas filtran solo la suya', () => {
  for (const e of ['preregistro', 'documentacion_entregada', 'baja']) {
    assert.ok(sql(e).includes(`estado_registro IN ('${e}')`));
  }
});

test('un valor desconocido no filtra por etapa', () => {
  assert.ok(!sql('otro').includes('estado_registro'));
});
