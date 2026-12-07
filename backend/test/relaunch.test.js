const test = require('node:test');
const assert = require('node:assert/strict');

const exam = require('../src/services/examAnalysis');
const agenda = require('../src/services/agendaRules');

const SYNTHETIC = `
Laboratorio Ficticio - laudo sintetico, nao e paciente real
Data da coleta: 12/03/2026
Hemoglobina 13,2 g/dL
Glicemia 108 mg/dL
Leucocitos 7200 /mm3
`;

test('extrai analitos de um laudo sintético em JSON estruturado', () => {
  const rows = exam.localRowsFromText(SYNTHETIC);
  const byName = Object.fromEntries(rows.map((row) => [row.indicator_name, row]));
  assert.equal(byName.hemoglobina.value, 13.2);
  assert.equal(byName.hemoglobina.flag, 'normal');
  assert.equal(byName.glicemia_jejum.value, 108);
  assert.equal(byName.glicemia_jejum.flag, 'alto');
  assert.equal(byName.leucocitos.value, 7200);
  assert.ok(byName.hemoglobina.reference_range.includes('13'));
  assert.equal(byName.hemoglobina.date, '2026-03-12');
});

test('aceita JSON da IA mesmo com cerca de markdown', () => {
  const parsed = exam.parseModelJson('```json\n{"kind":"laboratorio","results":[{"exam":"Glicemia","value":"108","unit":"mg/dL","flag":"alto","date":"2026-03-12"}]}\n```');
  const rows = exam.normalizeRows(parsed.results, parsed.collected_at);
  assert.equal(rows[0].indicator_name, 'glicemia_jejum');
  assert.equal(rows[0].value, 108);
  assert.equal(rows[0].flag, 'alto');
});

test('o texto de apoio deixa claro que a decisão é do médico', () => {
  assert.match(exam.DISCLAIMER, /Apoio/);
  assert.match(exam.DISCLAIMER, /CFM/);
  assert.doesNotMatch(exam.DISCLAIMER, /garantia/i);
  assert.doesNotMatch(exam.DISCLAIMER, /diagnóstico definitivo/i);
});

test('recorrência semanal gera ocorrências até a data final', () => {
  const dates = agenda.expandRecurrence('2026-11-02T09:00:00', 'weekly', '2026-11-23', 10);
  assert.equal(dates.length, 4);
  assert.equal(agenda.normalizeType('Teleconsulta'), 'telemedicina');
  assert.equal(agenda.normalizeStatus('em_atendimento'), 'chegou');
  assert.equal(agenda.typeMeta('retorno').duration, 20);
  assert.equal(agenda.overlaps('2026-11-02T09:00:00', 30, '2026-11-02T09:15:00', 30), true);
  assert.equal(agenda.overlaps('2026-11-02T09:00:00', 30, '2026-11-02T10:00:00', 30), false);
});
