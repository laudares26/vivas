// Módulo de sessão do psicólogo: anotações privativas (só o autor lê o conteúdo),
// PHQ-9 / GAD-7 com histórico, e lista de sessões ligada à agenda.
const router = require('express').Router();
const pool = require('../config/database');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const access = require('../services/clinicalAccess');
const scales = require('../services/mentalScales');
const { logAudit } = require('../services/auditLog');

const SCALE_ROLES = ['psicologo', 'medico'];
const clip = (v, n) => (v === undefined || v === null ? null : String(v).trim().slice(0, n) || null);

router.use(async (req, res, next) => {
  try { await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Erro ao preparar o módulo' }); }
});

router.get('/scales/definitions', (req, res) => {
  res.json({ options: scales.OPTIONS, scales: Object.entries(scales.SCALES).map(([key, s]) => ({ key, label: s.label, items: s.items, max: s.max, bands: s.bands })) });
});

// Sessões do paciente com este psicólogo (agenda) + anotações e escalas.
router.get('/patient/:patientId/sessions', async (req, res) => {
  try {
    if (req.user.role !== 'psicologo') return res.status(403).json({ error: 'Área do psicólogo' });
    const pid = req.params.patientId;
    if (!(await access.canAccessPatient(req.user, pid))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    const prof = await access.resolveProfessional(req.user);
    const appts = await pool.query(
      `SELECT id, date_time, duration_minutes, type, status FROM appointments
       WHERE patient_id = $1 AND professional_id = $2 AND type <> 'bloqueio' ORDER BY date_time DESC LIMIT 200`,
      [pid, prof?.id || '00000000-0000-0000-0000-000000000000']
    );
    const notes = await pool.query(
      `SELECT id, appointment_id, session_date, mood, themes, content, plan, created_at, updated_at
       FROM mental_session_notes WHERE patient_id = $1 AND author_user_id = $2 ORDER BY session_date DESC`,
      [pid, req.user.id]
    );
    logAudit({ actorId: req.user.id, action: 'mental.sessions.view', entityType: 'patient', entityId: pid, ip: access.clientIp(req) });
    res.json({ appointments: appts.rows, notes: notes.rows });
  } catch (err) {
    console.error('[mental] sessions', err.message);
    res.status(500).json({ error: 'Erro ao carregar sessões' });
  }
});

router.post('/notes', async (req, res) => {
  try {
    if (req.user.role !== 'psicologo') return res.status(403).json({ error: 'Só o psicólogo registra anotações de sessão' });
    const { patient_id, appointment_id } = req.body || {};
    if (!(await access.canAccessPatient(req.user, patient_id))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    const content = clip(req.body.content, 20000);
    if (!content) return res.status(400).json({ error: 'Escreva a anotação da sessão' });
    const prof = await access.resolveProfessional(req.user);
    let sessionDate = req.body.session_date ? new Date(req.body.session_date) : new Date();
    if (appointment_id) {
      const a = await pool.query('SELECT date_time, professional_id, patient_id FROM appointments WHERE id = $1', [appointment_id]).catch(() => ({ rows: [] }));
      if (!a.rows[0] || a.rows[0].patient_id !== patient_id || a.rows[0].professional_id !== prof?.id) return res.status(400).json({ error: 'Sessão da agenda inválida' });
      sessionDate = a.rows[0].date_time;
    }
    if (Number.isNaN(new Date(sessionDate).getTime())) sessionDate = new Date();
    const r = await pool.query(
      `INSERT INTO mental_session_notes (patient_id, professional_id, author_user_id, appointment_id, session_date, mood, themes, content, plan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [patient_id, prof?.id || null, req.user.id, appointment_id || null, sessionDate, clip(req.body.mood, 40), clip(req.body.themes, 2000), content, clip(req.body.plan, 4000)]
    );
    logAudit({ actorId: req.user.id, action: 'mental.note.create', entityType: 'mental_session_note', entityId: r.rows[0].id, ip: access.clientIp(req) });
    res.status(201).json(r.rows[0]);
  } catch (err) {
    console.error('[mental] note create', err.message);
    res.status(500).json({ error: 'Erro ao salvar anotação' });
  }
});

router.put('/notes/:id', async (req, res) => {
  try {
    const cur = await pool.query('SELECT * FROM mental_session_notes WHERE id = $1', [req.params.id]).catch(() => ({ rows: [] }));
    const note = cur.rows[0];
    if (!note) return res.status(404).json({ error: 'Anotação não encontrada' });
    if (note.author_user_id !== req.user.id) return res.status(403).json({ error: 'Anotação privativa do psicólogo autor' });
    const content = clip(req.body.content, 20000);
    if (!content) return res.status(400).json({ error: 'Escreva a anotação da sessão' });
    const r = await pool.query(
      `UPDATE mental_session_notes SET mood = $1, themes = $2, content = $3, plan = $4, updated_at = NOW() WHERE id = $5 RETURNING *`,
      [clip(req.body.mood, 40), clip(req.body.themes, 2000), content, clip(req.body.plan, 4000), note.id]
    );
    logAudit({ actorId: req.user.id, action: 'mental.note.update', entityType: 'mental_session_note', entityId: note.id, ip: access.clientIp(req) });
    res.json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao alterar anotação' });
  }
});

router.get('/notes/:id', async (req, res) => {
  try {
    const cur = await pool.query('SELECT * FROM mental_session_notes WHERE id = $1', [req.params.id]).catch(() => ({ rows: [] }));
    const note = cur.rows[0];
    if (!note) return res.status(404).json({ error: 'Anotação não encontrada' });
    if (note.author_user_id !== req.user.id) return res.status(403).json({ error: 'Anotação privativa do psicólogo autor' });
    res.json(note);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao abrir anotação' });
  }
});

router.post('/scales', async (req, res) => {
  try {
    if (!SCALE_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Seu papel não aplica escalas' });
    const { patient_id, scale, answers, appointment_id } = req.body || {};
    if (!(await access.canAccessPatient(req.user, patient_id))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    let out;
    try { out = scales.score(scale, answers); } catch (e) { return res.status(400).json({ error: e.message }); }
    const prof = await access.resolveProfessional(req.user);
    const r = await pool.query(
      `INSERT INTO mental_scales (patient_id, professional_id, author_user_id, appointment_id, scale, answers, score, severity, item9_flag)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [patient_id, prof?.id || null, req.user.id, appointment_id || null, scale, JSON.stringify(out.answers), out.score, out.severity, out.item9_flag]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    console.error('[mental] scale', err.message);
    res.status(500).json({ error: 'Erro ao salvar escala' });
  }
});

router.get('/patient/:patientId/scales', async (req, res) => {
  try {
    if (!SCALE_ROLES.includes(req.user.role) && !access.MANAGER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    if (!(await access.canAccessPatient(req.user, req.params.patientId))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    const r = await pool.query(
      `SELECT s.id, s.scale, s.answers, s.score, s.severity, s.item9_flag, s.applied_at, s.appointment_id, u.full_name AS author_name
       FROM mental_scales s LEFT JOIN users u ON u.id = s.author_user_id
       WHERE s.patient_id = $1 ORDER BY s.applied_at ASC`,
      [req.params.patientId]
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar escalas' });
  }
});

module.exports = router;
