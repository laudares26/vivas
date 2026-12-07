// Horários livres para o autoagendamento. A clínica opera em America/Sao_Paulo
// (UTC-3 fixo, sem horário de verão desde 2019). As datas ficam em UTC no banco,
// como no restante da agenda (toISOString).
const OFFSET_H = 3;

function hm(str, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || ''));
  if (!m) return fallback;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (h > 23 || mi > 59) return fallback;
  return h * 60 + mi;
}

// Data local (YYYY-MM-DD) + minutos locais -> Date UTC.
function localToUtc(dateStr, minutes) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d, Math.floor(minutes / 60) + OFFSET_H, minutes % 60));
}

function localDateStr(date) {
  const shifted = new Date(date.getTime() - OFFSET_H * 3600000);
  return shifted.toISOString().slice(0, 10);
}

function localWeekday(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

function overlaps(a0, a1, b0, b1) { return a0 < b1 && b0 < a1; }

// busy: [{start: Date, end: Date}]
function computeSlots(settings, busy, now = new Date()) {
  const weekdays = String(settings.weekdays || '1,2,3,4,5').split(',').map(Number).filter(n => n >= 0 && n <= 6);
  const start = hm(settings.start_time, 8 * 60);
  const end = hm(settings.end_time, 18 * 60);
  const lunch0 = hm(settings.lunch_start, null);
  const lunch1 = hm(settings.lunch_end, null);
  const step = Math.min(240, Math.max(10, Number(settings.slot_minutes) || 30));
  const daysAhead = Math.min(60, Math.max(1, Number(settings.days_ahead) || 21));
  const earliest = now.getTime() + Math.max(0, Number(settings.min_notice_hours) || 0) * 3600000;
  const days = [];
  const today = localDateStr(now);
  for (let i = 0; i <= daysAhead; i++) {
    const [y, mo, d] = today.split('-').map(Number);
    const dateStr = new Date(Date.UTC(y, mo - 1, d + i)).toISOString().slice(0, 10);
    if (!weekdays.includes(localWeekday(dateStr))) continue;
    const slots = [];
    for (let m = start; m + step <= end; m += step) {
      if (lunch0 !== null && lunch1 !== null && overlaps(m, m + step, lunch0, lunch1)) continue;
      const s = localToUtc(dateStr, m);
      const e = new Date(s.getTime() + step * 60000);
      if (s.getTime() < earliest) continue;
      if (busy.some(b => overlaps(s.getTime(), e.getTime(), b.start.getTime(), b.end.getTime()))) continue;
      slots.push({ start: s.toISOString(), label: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` });
    }
    if (slots.length) days.push({ date: dateStr, weekday: localWeekday(dateStr), slots });
  }
  return { days, slot_minutes: step };
}

module.exports = { computeSlots, localToUtc, localDateStr, hm };
