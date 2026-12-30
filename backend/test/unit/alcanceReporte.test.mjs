// Reportes parciales (filtros de escuela, nivel y localidad): cada consulta lleva el filtro y
// sus parámetros completos, el archivo dice que es parcial y los porcentajes usan lo filtrado.
// La base de datos se simula aquí mismo; cifras y nombres ficticios.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFParse } from 'pdf-parse';

let consultas = [];
let respuestas = [];
mock.module(new URL('../../src/db/database.js', import.meta.url).href, {
  defaultExport: {
    query: async (sql, params = []) => {
      consultas.push({ sql, params });
      const r = respuestas.find(([patron]) => patron.test(sql));
      return [r ? r[1] : /AS activos,|AS total,/.test(sql) ? [{ activos: 0, total: 0 }] : [], []];
    },
  },
  namedExports: { BCRYPT_COSTO: 12 },
});
const { REPORTES, buscarReporte } = await import('../../src/services/reportesOficiales.js');
const { conAlcance, filtroOError } = await import('../../src/services/alcanceReporte.js');
const { validarCuadre } = await import('../../src/services/cuadreReporte.js');
const { generarPdf } = await import('../../src/services/archivoReporte.js');

const VALOR = { cct: '15EPR0001X', nivel: 'Primaria', localidad: 'Barrio Ficticio' };
const PLANTEL = [/LIMIT 1/, [{ cct: VALOR.cct, nombre: 'Escuela Ficticia A' }]];
const PERIODO = { inicio: '2026-09-01', fin: '2026-09-30' };

test('Con y sin filtro, cada consulta tiene tantos parámetros como "?"; con filtro, todas lo aplican', async () => {
  respuestas = [PLANTEL];
  for (const r of REPORTES) {
    for (const fuente of [{}, Object.fromEntries(r.filtros.map((k) => [k, VALOR[k]]))]) {
      for (const periodo of [null, PERIODO]) {
        const filtro = await filtroOError(r, fuente);
        consultas = [];
        await conAlcance(r, filtro).consultar('2026-2027', periodo);
        assert.ok(consultas.length);
        for (const { sql, params } of consultas) {
          assert.equal(params.length, (sql.match(/\?/g) || []).length, `${r.tipo}: ${sql}`);
          if (filtro.sql) {
            assert.ok(sql.includes(filtro.sql), `${r.tipo} sin filtro en: ${sql}`);
            assert.deepEqual(params.slice(-filtro.params.length), filtro.params, r.tipo);
          } else assert.doesNotMatch(sql, /e\.(cct|nivel|localidad) = \?/);
        }
      }
    }
  }
});

test('Filtros no admitidos, mal formados o sin plantel: error 400, nunca se ignoran', async () => {
  respuestas = [PLANTEL];
  const es400 = (patron) => (e) => e.status === 400 && patron.test(e.message);
  await assert.rejects(filtroOError(buscarReporte('localidades'), { cct: VALOR.cct }), es400(/no se filtra por escuela/));
  await assert.rejects(filtroOError(buscarReporte('grados'), { nivel: ['Primaria', 'x'] }), es400(/no válido/));
  respuestas = [];
  await assert.rejects(filtroOError(buscarReporte('grados'), { nivel: 'Primaria' }), es400(/Ningún plantel/));
  assert.equal((await filtroOError(buscarReporte('grados'), { nivel: '', cct: null })).sql, '');
});

test('REP-GRD de una escuela: base = sus alumnos, frase por grado, "% del total" y aviso de parcial', async () => {
  const g = (grado, alumnos) => ({ nivel_escolar: 'Primaria', grado, alumnos, planteles: 1, grupos: 1, mujeres: alumnos, hombres: 0 });
  respuestas = [
    PLANTEL,
    [/AS planteles_nivel/, [{ nivel_escolar: 'Primaria', planteles_nivel: 1 }]],
    [/AS nivel_escolar, b\.grado/, [g('1', 10), g('2', 30)]],
    [/AS activos/, [{ activos: 40 }]],
  ];
  const filtro = await filtroOError(buscarReporte('grados'), { cct: VALOR.cct });
  const { reporte, consultar } = conAlcance(buscarReporte('grados'), filtro);
  const d = await consultar('2026-2027', null);
  validarCuadre(reporte, d);
  assert.equal(d.base.alumnos, 40);
  assert.equal(d.principal, 'El grado con más alumnos es 2°: 30 (75.0%).');
  const p = new PDFParse({
    data: await generarPdf(reporte, d, { folio: 'REP-GRD-2026-00001', ciclo: '2026-2027', fecha: new Date(), autor: 'Ana Pérez', rol: 'admin', padronTotal: 500, subtitulo: filtro.texto }),
  });
  const texto = (await p.getText()).text.replace(/\s+/g, ' ');
  await p.destroy();
  assert.match(texto, /Reporte parcial · Escuela: Escuela Ficticia A \(15EPR0001X\)/);
  assert.match(texto, /Padrón total al corte: 500 alumnos · Total de este reporte: 40 alumnos/);
  assert.match(texto, /% del total/);
  assert.doesNotMatch(texto, /% del padrón/);
  assert.match(texto, /ALUMNOS POR NIVEL/);
  // El catálogo original no se altera.
  assert.ok(buscarReporte('grados').columnas.some((c) => c.titulo === '% del padrón'));
});
