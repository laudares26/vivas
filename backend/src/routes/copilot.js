// Vivi copiloto: resumo pré-consulta para o profissional.
// Junta dados estruturados (alergias, exames e tendências, evoluções, retornos
// pendentes, escalas) e, se houver chave de IA, pede um texto de apoio pela
// cadeia existente (aiProvider). Sem chave ou com falha, monta o texto localmente.
// Nunca diagnostica nem prescreve: só sinaliza. A decisão é do médico.
const router = require('express').Router();
const pool = require('../config/database');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const access = require('../services/clinicalAccess');
const aiProvider = require('../services/aiProvider');
const trendEngine = require('../services/trendEngine');

const DISCLAIMER = 'Apoio à decisão clínica. Esta saída não é diagnóstico nem prescrição. A decisão é sempre do médico (CFM nº 2.454/2026).';
const ROLES = ['admin', 'gestor', 'medico', 'psicologo', 'enfermagem'];

router.use(async (req, res, next) => {
  try { await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Erro ao preparar o copiloto' }); }
});

function age(birth) {
  if (!birth) return null;
  const b = new Date(birth);
  if (Number.isNaN(b.getTime())) return null;
  const years = Math.floor((Date.now() - b.getTime()) / (365.25 * 86400000));
  return years >= 0 && years < 130 ? years : null;
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');

async function gather(user, patientId) {
  const p = (await pool.query('SELECT * FROM patients WHERE id = $1', [patientId])).rows[0];
  const uid = await access.patientUserId(patientId);
  const q = (sql, params) => pool.query(sql, params).then(r => r.rows).catch(() => []);

  const evolutions = await q(
    `SELECT e.specialty, e.fields, e.created_at, u.full_name AS author FROM clinical_evolutions e
     LEFT JOIN users u ON u.id = e.author_user_id WHERE e.patient_id = $1 ORDER BY e.created_at DESC LIMIT 3`, [patientId]);
  const records = await q(
    `SELECT date_time, chief_complaint, diagnosis, conduct, icd10_code, systolic_bp, diastolic_bp FROM medical_records
     WHERE patient_id = $1 ORDER BY date_time DESC LIMIT 3`, [patientId]);
  const exams = await q(
    `SELECT exam_name, status, result_date, created_at FROM exams WHERE patient_id = $1 ORDER BY COALESCE(result_date, created_at) DESC LIMIT 10`, [patientId]);
  const indicators = uid ? await q(
    `SELECT indicator_name, value, unit, recorded_at, flag, reference_range FROM health_indicators
     WHERE patient_user_id = $1 ORDER BY recorded_at ASC`, [uid]) : [];
  const upcoming = await q(
    `SELECT a.date_time, a.type, a.status, pr.full_name AS professional FROM appointments a
     LEFT JOIN professionals pr ON pr.id = a.professional_id
     WHERE a.patient_id = $1 AND a.date_time >= NOW() AND a.status NOT IN ('cancelado') ORDER BY a.date_time ASC LIMIT 5`, [patientId]);
  const noShows = await q(`SELECT COUNT(*)::int AS n FROM appointments WHERE patient_id = $1 AND status = 'faltou'`, [patientId]);
  const scales = ['psicologo', 'medico', 'admin', 'gestor'].includes(user.role) ? await q(
    `SELECT scale, score, severity, item9_flag, applied_at FROM mental_scales WHERE patient_id = $1 ORDER BY applied_at DESC LIMIT 6`, [patientId]) : [];

  // Último valor e tendência por indicador.
  const history = {};
  for (const r of indicators) {
    (history[r.indicator_name] = history[r.indicator_name] || []).push({ value: parseFloat(r.value), unit: r.unit, recorded_at: r.recorded_at, flag: r.flag });
  }
  const latest = Object.entries(history).map(([name, series]) => {
    const last = series[series.length - 1];
    const prev = series.length > 1 ? series[series.length - 2] : null;
    const delta = prev && Number.isFinite(prev.value) && prev.value !== 0 ? ((last.value - prev.value) / Math.abs(prev.value)) * 100 : null;
    return { name, value: last.value, unit: last.unit, date: last.recorded_at, flag: last.flag || null, points: series.length, delta_pct: delta === null ? null : Math.round(delta) };
  });
  let trend = null;
  try { trend = trendEngine.analyzeTrends(history); } catch { trend = null; }

  const alerts = [];
  if (p.allergies && String(p.allergies).trim()) alerts.push(`Alergias registradas: ${p.allergies}`);
  latest.filter(l => l.flag && !['normal', 'N'].includes(String(l.flag))).forEach(l => alerts.push(`${l.name.replace(/_/g, ' ')} com sinal "${l.flag}" no último exame (${l.value} ${l.unit || ''}, ${fmt(l.date)})`));
  if (trend && trend.level && trend.level !== 'verde') alerts.push(`Motor de tendência em nível ${trend.level}${trend.top_axis ? ` (eixo ${trend.top_axis})` : ''}`);
  scales.filter(s => s.item9_flag).slice(0, 1).forEach(s => alerts.push(`PHQ-9 de ${fmt(s.applied_at)} com resposta positiva no item 9 (pensamentos de autolesão): avaliar risco`));
  if (noShows[0]?.n >= 2) alerts.push(`${noShows[0].n} faltas registradas na agenda`);

  const lastPlan = evolutions.find(e => e.fields?.retorno || e.fields?.proxima_sessao);
  const pendingReturns = [];
  if (lastPlan) pendingReturns.push(`Retorno indicado em ${fmt(lastPlan.created_at)}: ${lastPlan.fields.retorno || lastPlan.fields.proxima_sessao}`);
  exams.filter(e => e.status === 'solicitado').forEach(e => pendingReturns.push(`Exame solicitado sem resultado: ${e.exam_name} (${fmt(e.created_at)})`));
  if (!upcoming.length && lastPlan) pendingReturns.push('Nenhum retorno agendado na agenda');

  return {
    patient: { age: age(p.birth_date), gender: p.gender, blood_type: p.blood_type, allergies: p.allergies || null, notes: p.notes || null, name: p.full_name },
    evolutions: evolutions.map(e => ({ date: e.created_at, specialty: e.specialty, author: e.author, fields: e.fields })),
    records, exams, latest, trend: trend ? { level: trend.level, top_axis: trend.top_axis } : null,
    upcoming, scales, alerts, pending_returns: pendingReturns,
  };
}

function localSummary(d) {
  const lines = [];
  const pt = d.patient;
  lines.push(`Paciente: ${[pt.age !== null ? `${pt.age} anos` : null, pt.gender && pt.gender !== 'Não informado' ? pt.gender : null, pt.blood_type ? `tipo sanguíneo ${pt.blood_type}` : null].filter(Boolean).join(', ') || 'dados demográficos incompletos'}.`);
  lines.push(pt.allergies ? `Alergias: ${pt.allergies}.` : 'Alergias: nenhuma registrada.');
  if (d.alerts.length) { lines.push('', 'Pontos de atenção:'); d.alerts.forEach(a => lines.push(`- ${a}`)); }
  if (d.latest.length) {
    lines.push('', 'Exames recentes (último valor):');
    d.latest.slice(0, 10).forEach(l => lines.push(`- ${l.name.replace(/_/g, ' ')}: ${l.value} ${l.unit || ''} em ${fmt(l.date)}${l.delta_pct !== null ? ` (${l.delta_pct > 0 ? '+' : ''}${l.delta_pct}% vs anterior)` : ''}`));
  }
  const evo = d.evolutions[0] || null;
  const rec = d.records[0] || null;
  if (evo) {
    lines.push('', `Última evolução (${fmt(evo.date)}, ${evo.specialty}):`);
    Object.entries(evo.fields || {}).slice(0, 6).forEach(([k, v]) => lines.push(`- ${k.replace(/_/g, ' ')}: ${String(v).slice(0, 240)}`));
  } else if (rec) {
    lines.push('', `Último atendimento (${fmt(rec.date_time)}): ${[rec.chief_complaint, rec.diagnosis, rec.conduct].filter(Boolean).join(' | ').slice(0, 400)}`);
  }
  if (d.pending_returns.length) { lines.push('', 'Pendências:'); d.pending_returns.forEach(p => lines.push(`- ${p}`)); }
  if (d.upcoming.length) lines.push('', `Próximo agendamento: ${fmt(d.upcoming[0].date_time)} (${d.upcoming[0].type}).`);
  return lines.join('\n');
}

router.get('/pre-consulta/:patientId', async (req, res) => {
  try {
    if (!ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    if (!(await access.canAccessPatient(req.user, req.params.patientId))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    const data = await gather(req.user, req.params.patientId);
    let summary = localSummary(data);
    let source = 'local';
    let provider = null;
    let aiError = null;
    if (req.query.ai !== '0' && aiProvider.isConfigured()) {
      // Sem nome, CPF ou contato: só dados clínicos.
      const { name, ...anon } = data.patient;
      const payload = { ...data, patient: anon };
      try {
        const out = await aiProvider.complete([
          { role: 'system', content: 'Você é a Vivi, copiloto de apoio à decisão clínica. Escreva em português do Brasil um resumo pré-consulta curto (até 15 linhas), em tópicos: contexto, pontos de atenção, tendências de exames, pendências e perguntas sugeridas para a consulta. Use apenas os dados fornecidos, não invente valores. Não dê diagnóstico, não prescreva e não indique doses: apenas sinalize o que merece atenção. A decisão é do médico.' },
          { role: 'user', content: JSON.stringify(payload).slice(0, 12000) },
        ], { purpose: 'copilot_pre_consulta', userId: req.user.id, temperature: 0.2 });
        summary = String(out.text).trim();
        source = 'ia';
        provider = `${out.provider}/${out.model}`;
      } catch (e) {
        aiError = e.message;
      }
    }
    res.json({
      generated_at: new Date().toISOString(),
      source, provider, ai_error: aiError,
      summary, disclaimer: DISCLAIMER,
      alerts: data.alerts, allergies: data.patient.allergies, latest_exams: data.latest.slice(0, 12),
      trend: data.trend, evolutions: data.evolutions, recent_records: data.records,
      pending_returns: data.pending_returns, upcoming: data.upcoming, scales: data.scales,
    });
  } catch (err) {
    console.error('[copilot] pre-consulta', err.message);
    res.status(500).json({ error: 'Erro ao montar o resumo pré-consulta' });
  }
});

module.exports = router;
module.exports.DISCLAIMER = DISCLAIMER;
