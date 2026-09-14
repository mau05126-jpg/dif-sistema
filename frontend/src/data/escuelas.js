// Static CCT catalog used to populate the school-assignment dropdowns in the
// Beneficiarios screen. There is no dedicated "escuelas" table in the
// backend — each beneficiario just stores the chosen escuela_cct/escuela_nombre
// directly — so this list is UI convenience data, mirroring the schools named
// in the "03 - Gestión de Beneficiarios" mockup.
export const ESCUELAS = [
  { cct: '15EPR0412Z', nombre: 'Primaria Benito Juárez', turno: 'Matutino' },
  { cct: '15EPR1089K', nombre: 'Primaria Emiliano Zapata', turno: 'Matutino' },
  { cct: '15EPR0923L', nombre: 'Primaria Lázaro Cárdenas', turno: 'Matutino' },
  { cct: '15EJN0142A', nombre: 'Jardín de Niños Niños Héroes', turno: 'Preescolar' },
  { cct: '15EPR2301M', nombre: 'Primaria Adolfo López Mateos', turno: 'Turno Continuo' },
];

export const GRADOS = ['1', '2', '3', '4', '5', '6'];
