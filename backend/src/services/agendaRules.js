const TYPES = {
  consulta: { label: 'Consulta', duration: 30, color: '#7B1E3C' },
  retorno: { label: 'Retorno', duration: 20, color: '#1D4ED8' },
  primeira_vez: { label: 'Primeira vez', duration: 40, color: '#0F766E' },
  exame_procedimento: { label: 'Exame/procedimento', duration: 45, color: '#B45309' },
  telemedicina: { label: 'Telemedicina', duration: 30, color: '#6D28D9' },
  encaixe: { label: 'Encaixe', duration: 15, color: '#BE185D' },
  bloqueio: { label: 'Bloqueio', duration: 60, color: '#64748B' },
};

const STATUSES = ['agendado', 'confirmado', 'chegou', 'atendido', 'faltou', 'cancelado'];
const LEGACY_STATUS = { em_atendimento: 'chegou', concluido: 'atendido' };

function strip(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s/-]+/g, '_')
    .replace(/_+/g, '_');
}

function normalizeType(input) {
  const key = strip(input);
  const aliases = {
    consulta: 'consulta',
    retorno: 'retorno',
    primeira_vez: 'primeira_vez',
    primeira: 'primeira_vez',
    exame: 'exame_procedimento',
    exame_procedimento: 'exame_procedimento',
    procedimento: 'exame_procedimento',
    telemedicina: 'telemedicina',
    teleconsulta: 'telemedicina',
    encaixe: 'encaixe',
    bloqueio: 'bloqueio',
  };
  return aliases[key] || 'consulta';
}

function typeMeta(input) {
  const key = normalizeType(input);
  return { key, ...TYPES[key] };
}

function normalizeStatus(input) {
  const key = strip(input);
  if (LEGACY_STATUS[key]) return LEGACY_STATUS[key];
  return STATUSES.includes(key) ? key : 'agendado';
}

function expandRecurrence(start, rule, until, max = 52) {
  const recurrence = ['daily', 'weekly', 'monthly'].includes(rule) ? rule : 'none';
  const first = new Date(start);
  if (Number.isNaN(first.getTime())) return [];
  if (recurrence === 'none' || !until) return [first];
  const end = new Date(until);
  if (Number.isNaN(end.getTime())) return [first];
  end.setHours(23, 59, 59, 999);
  const dates = [];
  const cursor = new Date(first);
  while (dates.length < max && cursor <= end) {
    dates.push(new Date(cursor));
    if (recurrence === 'monthly') cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + (recurrence === 'weekly' ? 7 : 1));
  }
  return dates;
}

function overlaps(startA, minutesA, startB, minutesB) {
  const a0 = new Date(startA).getTime();
  const b0 = new Date(startB).getTime();
  if (Number.isNaN(a0) || Number.isNaN(b0)) return false;
  const a1 = a0 + (Number(minutesA) || 30) * 60000;
  const b1 = b0 + (Number(minutesB) || 30) * 60000;
  return a0 < b1 && b0 < a1;
}

module.exports = {
  TYPES,
  STATUSES,
  normalizeType,
  normalizeStatus,
  typeMeta,
  expandRecurrence,
  overlaps,
};
