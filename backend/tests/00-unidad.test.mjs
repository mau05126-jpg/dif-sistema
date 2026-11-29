// Pruebas unitarias (sin API ni base de datos): reglas puras que usan los módulos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curpSintetica, digitoCurp } from './helpers.mjs';
import { cicloEscolarDe, ciclosHistoricos, validarCiclo } from '../src/utils/cicloEscolar.js';

const { cifrar, descifrar, estaCifrado, hashBusqueda } = await import('../src/utils/cifrado.js');

test('Ciclo escolar: agosto inicia ciclo nuevo, julio pertenece al anterior', () => {
  assert.equal(cicloEscolarDe(new Date(2026, 7, 1)), '2026-2027');
  assert.equal(cicloEscolarDe(new Date(2026, 6, 31)), '2025-2026');
  assert.deepEqual(ciclosHistoricos(new Date(2026, 10, 29)), ['2025-2026', '2024-2025']);
});

test('Ciclo escolar: validación de formato, años consecutivos y rango', () => {
  const hoy = new Date(2026, 10, 29);
  assert.equal(validarCiclo('', hoy).ciclo, '2026-2027');
  assert.equal(validarCiclo('2024-2025', hoy).ciclo, '2024-2025');
  assert.ok(validarCiclo('2026', hoy).error);
  assert.ok(validarCiclo('2025-2027', hoy).error);
  assert.ok(validarCiclo('2019-2020', hoy).error);
});

test('CURP: el dígito verificador RENAPO se calcula y detecta alteraciones', () => {
  const curp = curpSintetica();
  assert.equal(curp.length, 18);
  assert.equal(curp[17], digitoCurp(curp.slice(0, 17)));
  const alterada = curp.slice(0, 17) + ((Number(curp[17]) + 1) % 10);
  assert.notEqual(alterada[17], digitoCurp(alterada.slice(0, 17)));
});

test('Cifrado AES-256-GCM: ida y vuelta, IV aleatorio y hash determinista', () => {
  const curp = curpSintetica('B');
  const a = cifrar(curp);
  const b = cifrar(curp);
  assert.ok(estaCifrado(a));
  assert.notEqual(a, curp);
  assert.notEqual(a, b, 'cada cifrado usa un IV distinto');
  assert.equal(descifrar(a), curp);
  assert.equal(hashBusqueda(curp), hashBusqueda(curp));
  assert.notEqual(hashBusqueda(curp), hashBusqueda(curpSintetica('C')));
});
