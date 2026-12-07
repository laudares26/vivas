// Evoluções clínicas com modelos por especialidade e trilha campo a campo.
// Toda leitura (view), criação e alteração fica em clinical_evolution_audit,
// com usuário, papel, campo, valor anterior, valor novo, IP e horário.
const router = require('express').Router();
const pool = require('../config/database');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const tpl = require('../services/evolutionTemplates');
const access = require('../services/clinicalAccess');

const AUTHOR_ROLES = ['medico', 'psicologo', 'enfermagem'];
const VIEW_THROTTLE_MS = 10 * 60 * 1000;
const recentViews = new Map();

router.use(async (req, res, next) => {
  try { await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Erro ao preparar o prontuário' }); }
});

function requireClinical(req, res, next) {
  if (!access.CLINICAL_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
  next();
}

async function audit(req, evo, action, field = null, oldValue = null, newValue = null) {
  await pool.query(
    `INSERT INTO clinical_evolution_audit (evolution_id, patient_id, user_id, user_name, user_role, action, field, old_value, new_value, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [evo.id, evo.patient_id, req.user.id, req.user.full_name || req.user.email, req.user.role, action, field,
     oldValue === null ? null : String(oldValue), newValue === null ? null : String(newValue), access.clientIp(req)]
  );
}

async function auditViews(req, evolutions) {
  const now = Date.now();
  for (const evo of evolutions) {
    const key = `${req.user.id}:${evo.id}`;
    if (recentViews.has(key) && now - recentViews.get(key) < VIEW_THROTTLE_MS) continue;
    recentViews.set(key, now);
    await audit(req, evo, 'view').catch(() => {});
  }
  if (recentViews.size > 5000) {
    for (const [k, t] of recentViews) if (now - t > VIEW_THROTTLE_MS) recentViews.delete(k);
  }
}

function canSeeAudit(user, evo) {
  return access.MANAGER_ROLES.includes(user.role) || evo.author_user_id === user.id;
}

router.get('/templates', requireClinical, (req, res) => {
  res.json(tpl.listTemplates());
});

router.get('/patient/:patientId', requireClinical, async (req, res) => {
  try {
    if (!(await access.canAccessPatient(req.user, req.params.patientId))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    const r = await pool.query(
      `SELECT e.*, u.full_name AS author_name, u.role AS author_role
       FROM clinical_evolutions e LEFT JOIN users u ON u.id = e.author_user_id
       WHERE e.patient_id = $1 ORDER BY e.created_at DESC LIMIT 200`,
      [req.params.patientId]
    );
    await auditViews(req, r.rows);
    res.json(r.rows.map(e => ({ ...e, can_edit: e.author_user_id === req.user.id, can_audit: canSeeAudit(req.user, e) })));
  } catch (err) {
    console.error('[evolutions] list', err.message);
    res.status(500).json({ error: 'Erro ao listar evoluções' });
  }
});

router.get('/:id', requireClinical, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT e.*, u.full_name AS author_name FROM clinical_evolutions e LEFT JOIN users u ON u.id = e.author_user_id WHERE e.id = $1`,
      [req.params.id]
    ).catch(() => ({ rows: [] }));
    const evo = r.rows[0];
    if (!evo) return res.status(404).json({ error: 'Evolução não encontrada' });
    if (!(await access.canAccessPatient(req.user, evo.patient_id))) return res.status(403).json({ error: 'Acesso negado' });
    await auditViews(req, [evo]);
    res.json({ ...evo, can_edit: evo.author_user_id === req.user.id, can_audit: canSeeAudit(req.user, evo) });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao abrir evolução' });
  }
});

router.post('/', async (req, res) => {
  try {
    if (!AUTHOR_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Só profissionais de saúde registram evoluções' });
    const { patient_id, specialty, appointment_id, title } = req.body || {};
    if (!tpl.getTemplate(specialty)) return res.status(400).json({ error: 'Modelo de especialidade inválido' });
    if (!(await access.canAccessPatient(req.user, patient_id))) return res.status(403).json({ error: 'Acesso negado a este paciente' });
    const fields = tpl.sanitizeFields(specialty, req.body.fields || {});
    const missing = tpl.missingRequired(specialty, fields);
    if (missing.length) return res.status(400).json({ error: `Preencha: ${missing.join(', ')}` });
    const prof = await access.resolveProfessional(req.user);
    const r = await pool.query(
      `INSERT INTO clinical_evolutions (patient_id, professional_id, author_user_id, appointment_id, specialty, title, fields)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [patient_id, prof?.id || null, req.user.id, appointment_id || null, specialty,
       String(title || tpl.getTemplate(specialty).label).slice(0, 200), JSON.stringify(fields)]
    );
    const evo = r.rows[0];
    await audit(req, evo, 'create');
    for (const [k, v] of Object.entries(fields)) await audit(req, evo, 'create', k, null, v);
    res.status(201).json({ ...evo, can_edit: true, can_audit: true });
  } catch (err) {
    console.error('[evolutions] create', err.message);
    res.status(500).json({ error: 'Erro ao salvar evolução' });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM clinical_evolutions WHERE id = $1', [req.params.id]).catch(() => ({ rows: [] }));
    const evo = r.rows[0];
    if (!evo) return res.status(404).json({ error: 'Evolução não encontrada' });
    if (evo.author_user_id !== req.user.id) return res.status(403).json({ error: 'Só o autor pode alterar esta evolução' });
    const fields = tpl.sanitizeFields(evo.specialty, req.body.fields || {});
    const missing = tpl.missingRequired(evo.specialty, fields);
    if (missing.length) return res.status(400).json({ error: `Preencha: ${missing.join(', ')}` });
    const before = evo.fields || {};
    const keys = new Set([...Object.keys(before), ...Object.keys(fields)]);
    const changes = [];
    for (const k of keys) {
      const a = before[k] ?? null;
      const b = fields[k] ?? null;
      if ((a || null) !== (b || null)) changes.push([k, a, b]);
    }
    if (!changes.length) return res.json({ ...evo, can_edit: true, can_audit: true, unchanged: true });
    const up = await pool.query(
      `UPDATE clinical_evolutions SET fields = $1, version = version + 1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [JSON.stringify(fields), evo.id]
    );
    for (const [k, a, b] of changes) await audit(req, evo, 'update', k, a, b);
    res.json({ ...up.rows[0], can_edit: true, can_audit: true, changed_fields: changes.map(c => c[0]) });
  } catch (err) {
    console.error('[evolutions] update', err.message);
    res.status(500).json({ error: 'Erro ao alterar evolução' });
  }
});

router.get('/:id/audit', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM clinical_evolutions WHERE id = $1', [req.params.id]).catch(() => ({ rows: [] }));
    const evo = r.rows[0];
    if (!evo) return res.status(404).json({ error: 'Evolução não encontrada' });
    if (!canSeeAudit(req.user, evo)) return res.status(403).json({ error: 'A trilha é visível ao autor, ao admin e ao gestor' });
    const a = await pool.query(
      `SELECT id, user_id, user_name, user_role, action, field, old_value, new_value, ip, created_at
       FROM clinical_evolution_audit WHERE evolution_id = $1 ORDER BY created_at DESC LIMIT 1000`,
      [evo.id]
    );
    res.json(a.rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar a trilha' });
  }
});

module.exports = router;
