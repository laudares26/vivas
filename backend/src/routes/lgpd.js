// LGPD: pedidos do titular (acesso, correção, exclusão, portabilidade), fila
// da gestão e exportação dos dados do próprio paciente em JSON ou PDF.
const router = require('express').Router();
const pool = require('../config/database');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const access = require('../services/clinicalAccess');
const { buildDataExportPdf } = require('../services/clinicalPdf');
const { logAudit } = require('../services/auditLog');
const { rateLimit } = require('../services/rateLimit');

const TYPES = { acesso: 'Acesso', correcao: 'Correção', exclusao: 'Exclusão', portabilidade: 'Portabilidade' };
const STATUSES = ['aberto', 'em_andamento', 'concluido', 'recusado'];

router.use(async (req, res, next) => {
  try { await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Erro ao preparar LGPD' }); }
});

router.get('/meta', (req, res) => res.json({ types: TYPES, statuses: STATUSES }));

router.post('/requests', rateLimit({ windowMs: 60 * 60 * 1000, max: 10, name: 'lgpd-request' }), async (req, res) => {
  try {
    const type = String(req.body?.request_type || '');
    if (!TYPES[type]) return res.status(400).json({ error: 'Tipo de pedido inválido' });
    const details = String(req.body?.details || '').trim().slice(0, 4000);
    if (type === 'correcao' && details.length < 5) return res.status(400).json({ error: 'Diga o que precisa ser corrigido' });
    const patientId = req.user.role === 'paciente' ? await access.resolveOwnPatientId(req.user) : null;
    const r = await pool.query(
      `INSERT INTO lgpd_requests (user_id, patient_id, requester_name, requester_email, request_type, details)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.id, patientId, req.user.full_name || null, req.user.email, type, details || null]
    );
    logAudit({ actorId: req.user.id, action: 'lgpd.request.create', entityType: 'lgpd_request', entityId: r.rows[0].id, detail: { type }, ip: access.clientIp(req) });
    res.status(201).json(r.rows[0]);
  } catch (err) {
    console.error('[lgpd] create', err.message);
    res.status(500).json({ error: 'Erro ao registrar o pedido' });
  }
});

router.get('/requests/mine', async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT id, request_type, details, status, response, created_at, handled_at FROM lgpd_requests WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar pedidos' });
  }
});

router.get('/requests', async (req, res) => {
  try {
    if (!access.MANAGER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    const params = [];
    let where = '';
    if (req.query.status && STATUSES.includes(req.query.status)) { params.push(req.query.status); where = 'WHERE r.status = $1'; }
    const r = await pool.query(
      `SELECT r.*, h.full_name AS handled_by_name FROM lgpd_requests r LEFT JOIN users h ON h.id = r.handled_by
       ${where} ORDER BY (r.status IN ('aberto','em_andamento')) DESC, r.created_at DESC LIMIT 500`,
      params
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar pedidos' });
  }
});

router.put('/requests/:id', async (req, res) => {
  try {
    if (!access.MANAGER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    const status = String(req.body?.status || '');
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Status inválido' });
    const response = String(req.body?.response || '').trim().slice(0, 4000) || null;
    if (['concluido', 'recusado'].includes(status) && !response) return res.status(400).json({ error: 'Escreva a resposta ao titular' });
    const r = await pool.query(
      `UPDATE lgpd_requests SET status = $1, response = COALESCE($2, response), handled_by = $3, handled_at = NOW() WHERE id = $4 RETURNING *`,
      [status, response, req.user.id, req.params.id]
    ).catch(() => ({ rows: [] }));
    if (!r.rows[0]) return res.status(404).json({ error: 'Pedido não encontrado' });
    logAudit({ actorId: req.user.id, action: 'lgpd.request.update', entityType: 'lgpd_request', entityId: req.params.id, detail: { status }, ip: access.clientIp(req) });
    res.json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar pedido' });
  }
});

async function collect(patientId, userId) {
  const q = (sql, params) => pool.query(sql, params).then(r => r.rows).catch(() => []);
  const patient = (await q('SELECT * FROM patients WHERE id = $1', [patientId]))[0] || null;
  const uid = userId || await access.patientUserId(patientId);
  const prescriptions = await q('SELECT * FROM prescriptions WHERE patient_id = $1 ORDER BY created_at', [patientId]);
  for (const p of prescriptions) p.items = await q('SELECT medication_name, dosage, frequency, duration, instructions FROM prescription_items WHERE prescription_id = $1', [p.id]);
  return {
    generated_at: new Date().toISOString(),
    controller: 'VivaS Saúde Inteligente',
    legal_basis: 'Lei 13.709/2018 (LGPD), art. 18',
    account: uid ? (await q('SELECT id, email, full_name, role, created_at, lgpd_consent_at FROM users WHERE id = $1', [uid]))[0] || null : null,
    patient,
    appointments: await q(`SELECT a.id, a.date_time, a.duration_minutes, a.type, a.status, a.notes, pr.full_name AS professional_name
                           FROM appointments a LEFT JOIN professionals pr ON pr.id = a.professional_id WHERE a.patient_id = $1 ORDER BY a.date_time`, [patientId]),
    medical_records: await q('SELECT * FROM medical_records WHERE patient_id = $1 ORDER BY date_time', [patientId]),
    evolutions: await q('SELECT id, specialty, title, fields, version, created_at, updated_at FROM clinical_evolutions WHERE patient_id = $1 ORDER BY created_at', [patientId]),
    exams: await q('SELECT id, exam_name, category, status, result, result_date, notes, created_at FROM exams WHERE patient_id = $1 ORDER BY created_at', [patientId]),
    health_indicators: uid ? await q('SELECT indicator_name, value, unit, recorded_at, source FROM health_indicators WHERE patient_user_id = $1 ORDER BY recorded_at', [uid]) : [],
    prescriptions,
    documents: await q('SELECT id, kind, title, content, professional_name, council_type, council_number, created_at FROM clinical_documents WHERE patient_id = $1 ORDER BY created_at', [patientId]),
    mental_scales: await q('SELECT scale, answers, score, severity, applied_at FROM mental_scales WHERE patient_id = $1 ORDER BY applied_at', [patientId]),
    mental_sessions: await q('SELECT session_date FROM mental_session_notes WHERE patient_id = $1 ORDER BY session_date', [patientId]),
    lgpd_requests: uid ? await q('SELECT request_type, status, response, created_at, handled_at FROM lgpd_requests WHERE user_id = $1 ORDER BY created_at', [uid]) : [],
  };
}

async function sendExport(res, data, format, baseName) {
  if (format === 'pdf') {
    const pdf = await buildDataExportPdf(data);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.pdf"`);
    return res.send(pdf);
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.json"`);
  res.send(JSON.stringify(data, null, 2));
}

router.get('/export', rateLimit({ windowMs: 60 * 60 * 1000, max: 20, name: 'lgpd-export' }), async (req, res) => {
  try {
    if (req.user.role !== 'paciente') return res.status(403).json({ error: 'A exportação própria é do paciente. A gestão usa a fila LGPD.' });
    const patientId = await access.resolveOwnPatientId(req.user);
    if (!patientId) return res.status(404).json({ error: 'Cadastro de paciente não encontrado' });
    const data = await collect(patientId, req.user.id);
    logAudit({ actorId: req.user.id, action: 'lgpd.export.self', entityType: 'patient', entityId: patientId, detail: { format: req.query.format || 'json' }, ip: access.clientIp(req) });
    await sendExport(res, data, req.query.format, 'meus-dados-vivas');
  } catch (err) {
    console.error('[lgpd] export', err.message);
    res.status(500).json({ error: 'Erro ao exportar dados' });
  }
});

router.get('/export/patient/:patientId', async (req, res) => {
  try {
    if (!access.MANAGER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    if (!(await access.canAccessPatient(req.user, req.params.patientId))) return res.status(404).json({ error: 'Paciente não encontrado' });
    const data = await collect(req.params.patientId, null);
    logAudit({ actorId: req.user.id, action: 'lgpd.export.manager', entityType: 'patient', entityId: req.params.patientId, detail: { format: req.query.format || 'json' }, ip: access.clientIp(req) });
    await sendExport(res, data, req.query.format, `dados-paciente-${String(req.params.patientId).slice(0, 8)}`);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao exportar dados' });
  }
});

module.exports = router;
