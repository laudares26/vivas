const test = require('node:test');
const assert = require('node:assert');
const scales = require('../src/services/mentalScales');
const { computeSlots } = require('../src/services/bookingSlots');
const tpl = require('../src/services/evolutionTemplates');
const { normalizePhone } = require('../src/services/whatsapp');

test('PHQ-9 e GAD-7 somam e classificam', () => {
  const a = scales.score('phq9', [1, 1, 2, 1, 0, 1, 1, 0, 1]);
  assert.equal(a.score, 8); assert.equal(a.severity, 'leve'); assert.equal(a.item9_flag, true);
  assert.equal(scales.score('gad7', [3, 3, 3, 3, 3, 0, 0]).severity, 'grave');
  assert.throws(() => scales.score('gad7', [1]));
});

test('horários livres respeitam fuso de Brasília, pausa e ocupação', () => {
  const now = new Date('2026-11-23T12:00:00Z'); // segunda 09:00 em Brasília
  const s = { weekdays: '1', start_time: '08:00', end_time: '12:00', lunch_start: '10:00', lunch_end: '10:30', slot_minutes: 30, days_ahead: 7, min_notice_hours: 0 };
  const busy = [{ start: new Date('2026-11-30T12:00:00Z'), end: new Date('2026-11-30T12:30:00Z') }];
  const { days } = computeSlots(s, busy, now);
  const today = days.find(d => d.date === '2026-11-23');
  assert.deepEqual(today.slots.map(x => x.label), ['09:00', '09:30', '10:30', '11:00', '11:30']);
  const next = days.find(d => d.date === '2026-11-30');
  assert.ok(!next.slots.some(x => x.label === '09:00'));
  assert.equal(next.slots[0].start, '2026-11-30T11:00:00.000Z');
});

test('modelos de evolução cobrem as especialidades e validam obrigatórios', () => {
  const keys = tpl.listTemplates().map(t => t.key);
  for (const k of ['clinica_geral', 'cardiologia', 'endocrinologia', 'pediatria', 'ginecologia', 'psicologia', 'psiquiatria']) assert.ok(keys.includes(k));
  const f = tpl.sanitizeFields('clinica_geral', { queixa: ' dor ', campo_estranho: 'x' });
  assert.deepEqual(f, { queixa: 'dor' });
  assert.ok(tpl.missingRequired('clinica_geral', f).length === 1);
});

test('telefone brasileiro vira E.164', () => {
  assert.equal(normalizePhone('(31) 98808-5422'), '5531988085422');
  assert.equal(normalizePhone('+55 31 3333-4444'), '553133334444');
  assert.equal(normalizePhone('123'), null);
});
