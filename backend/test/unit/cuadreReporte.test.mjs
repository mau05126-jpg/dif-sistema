// Cuadre numérico de los reportes (grupo 1): base única al corte, "Sin plantel en
// catálogo", "% con expediente" por renglón, REP-NUT con base declarada y porcentajes
// por mayor residuo. La base de datos se simula aquí mismo (no se conecta a MySQL).
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

// Respuestas simuladas por consulta (cifras ficticias).
let respuestas = [];
mock.module(new URL('../../src/db/database.js', import.meta.url).href, {
  defaultExport: {
    query: async (sql) => {
      const r = respuestas.find(([patron]) => patron.test(sql));
      if (!r) throw new Error(`consulta no simulada: ${sql.slice(0, 60)}`);
      return [r[1], []];
    },
  },
  namedExports: { BCRYPT_COSTO: 12 },
});
const { repartirFracciones, validarCuadre } = await import('../../src/services/cuadreReporte.js');
const { buscarReporte } = await import('../../src/services/reportesOficiales.js');

const PADRON = /FROM beneficiarios b\s+LEFT JOIN escuelas e ON e\.cct = b\.escuela_cct\s+WHERE b\.activo = 1/;
const corte = (activos, sinPlantel = 0) => [PADRON, [{ activos, sin_plantel: sinPlantel, sp_mujeres: sinPlantel, sp_hombres: 0, sp_curp: sinPlantel, sp_expediente: 0 }]];
const sumaDecimas = (fr) => fr.reduce((s, v) => s + Math.round(v * 1000), 0);

test('Mayor residuo: los porcentajes suman exactamente 100.0%', () => {
  for (const cant of [[1, 1, 1], [2, 2, 2, 1], [198, 210, 222, 234, 246, 258], [1, 0, 0], [333, 333, 334], [7, 13, 80]]) {
    assert.equal(sumaDecimas(repartirFracciones(cant)), 1000, cant.join(','));
  }
  assert.deepEqual(repartirFracciones([0, 0]), [0, 0]);
  assert.deepEqual(repartirFracciones([1, 1, 1]), [0.334, 0.333, 0.333]);
});

test('Validación: detecta descuadres de sumas, porcentajes, base y numeración', () => {
  const rep = { ref: 'REP-X', columnas: [{ titulo: 'Grupo', tipo: 'texto' }, { titulo: 'Alumnos', tipo: 'numero' }, { titulo: '% del padrón', tipo: 'porcentaje' }] };
  const ok = { filas: [['A', 2, 0.667], ['B', 1, 0.333]], totales: ['TOTAL', 3, 1], base: { alumnos: 3, columna: 'Alumnos' } };
  validarCuadre(rep, ok);
  assert.throws(() => validarCuadre(rep, { ...ok, totales: ['TOTAL', 4, 1] }), /suma 3 y el total declara 4/);
  assert.throws(() => validarCuadre(rep, { ...ok, filas: [['A', 2, 0.667], ['B', 1, 0.334]] }), /100\.1%/);
  assert.throws(() => validarCuadre(rep, { ...ok, base: { alumnos: 5, columna: 'Alumnos' } }), /padrón al corte tiene 5/);
  assert.throws(() => validarCuadre(rep, { ...ok, totales: ['TOTAL', 4, 1] }), (e) => e.status === 409);
  const lista = { ref: 'LST-ALU-04', columnas: [{ titulo: 'No.', tipo: 'numero' }, { titulo: 'CURP', tipo: 'texto' }] };
  validarCuadre(lista, { filas: [[1, 'X'], [2, 'Y']], totales: ['TOTAL', '2 alumnos'] });
  assert.throws(() => validarCuadre(lista, { filas: [[1, 'X'], [3, 'Y']], totales: ['TOTAL', '2 alumnos'] }), /renglón 2 \(dice 3\)/);
});

test('REP-RUT: "% con expediente" por ruta, renglón "Sin plantel en catálogo" y suma = padrón', async () => {
  respuestas = [
    corte(100, 10),
    [/AS ruta_distribucion/, [
      { ruta_distribucion: 'R-01', planteles: 3, localidades: 2, alumnos: 60, con_expediente: 54 },
      { ruta_distribucion: 'R-02', planteles: 2, localidades: 1, alumnos: 30, con_expediente: 6 },
    ]],
  ];
  const r = buscarReporte('rutas');
  const d = await r.consultar('2026-2027');
  validarCuadre(r, d);
  assert.deepEqual(d.filas.map((f) => f[0]), ['R-01', 'R-02', 'Sin plantel en catálogo']);
  assert.deepEqual(d.filas.map((f) => f[5]), [0.9, 0.2, 0]); // 54/60, 6/30, 0/10
  assert.equal(d.totales[3], 100);
  assert.equal(sumaDecimas(d.filas.map((f) => f[6])), 1000);
});

test('REP-NUT: total = inscritos activos; renglones suman el total; bases declaradas', async () => {
  respuestas = [corte(1000), [/AS evaluados/, [{ total: 1000, evaluados: 900, bajo: 101, normal: 600, sobrepeso: 199 }]]];
  const r = buscarReporte('somatometria');
  const d = await r.consultar('2026-2027');
  validarCuadre(r, d);
  assert.equal(d.filas.reduce((s, f) => s + f[2], 0), 1000);
  assert.equal(d.totales[1], 'Inscritos activos al corte');
  assert.equal(sumaDecimas(d.filas.map((f) => f[4])), 1000, '% del padrón');
  assert.equal(sumaDecimas(d.filas.slice(0, 3).map((f) => f[3])), 1000, '% de evaluados');
  assert.match(d.notas[0], /Base del reporte: 1,000 alumnos inscritos activos al corte/);
});

test('Todos los reportes de matrícula suman el mismo padrón al corte', async () => {
  const activos = 37;
  respuestas = [
    corte(activos, 7),
    [/GROUP BY b\.grado/, [{ grado: '1', alumnos: 20, planteles: 2, grupos: 3, mujeres: 10, hombres: 10 }, { grado: '2', alumnos: 17, planteles: 2, grupos: 2, mujeres: 9, hombres: 8 }]],
    [/AS turno_escolar/, [{ turno_escolar: 'Matutino', planteles: 2, alumnos: 30, mujeres: 15, hombres: 15, con_expediente: 10 }]],
    [/AS secundaria/, [{ localidad: 'Localidad A', planteles: 2, preescolar: 0, primaria: 2, secundaria: 0, alumnos: 30 }]],
    [/AS curp_completa/, [{ cct: '15EPR0001X', nombre: 'Escuela Ficticia', localidad: 'Localidad A', ruta: 'R-01', nivel: 'Primaria', turno: 'Matutino', alumnos: 30, curp_completa: 30, con_expediente: 10 }]],
  ];
  for (const tipo of ['grados', 'turnos', 'localidades', 'padron']) {
    const r = buscarReporte(tipo);
    const d = await r.consultar('2026-2027');
    validarCuadre(r, d);
    const i = r.columnas.findIndex((c) => c.titulo === 'Alumnos');
    assert.equal(d.totales[i], activos, tipo);
  }
});
