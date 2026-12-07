// Ações da clínica que disparam WhatsApp (template aprovado) e status do canal.
const router = require('express').Router();
const pool = require('../config/database');
const access = require('../services/clinicalAccess');
const whatsapp = require('../services/whatsapp');
const { logAudit } = require('../services/auditLog');
const { rateLimit } = require('../services/rateLimit');

const STAFF = ['admin', 'gestor', 'medico', 'psicologo', 'enfermagem', 'secretaria'];

router.get('/status', async (req, res) => {
  if (!STAFF.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
  res.json(await whatsapp.status());
});

// Convite de retorno a partir da fila de busca ativa. Aceita patient_user_id (fila) ou patient_id.
router.post('/retorno', rateLimit({ windowMs: 60 * 60 * 1000, max: 60, name: 'wa-retorno' }), async (req, res) => {
  try {
    if (!STAFF.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    const { patient_user_id, patient_id } = req.body || {};
    let p = null;
    if (patient_id && /^[0-9a-f-]{36}$/i.test(patient_id)) {
      p = (await pool.query('SELECT id, full_name, phone FROM patients WHERE id = $1', [patient_id])).rows[0];
    } else if (patient_user_id && /^[0-9a-f-]{36}$/i.test(patient_user_id)) {
      p = (await pool.query(
        `SELECT p.id, p.full_name, p.phone FROM patients p
         LEFT JOIN users u ON u.id = $1
         WHERE p.user_id = $1 OR (u.email IS NOT NULL AND p.email = u.email) ORDER BY p.created_at ASC LIMIT 1`,
        [patient_user_id]
      )).rows[0];
    }
    if (!p) return res.status(404).json({ error: 'Paciente não encontrado' });
    if (!['admin', 'gestor', 'secretaria'].includes(req.user.role) && !(await access.canAccessPatient(req.user, p.id))) {
      return res.status(403).json({ error: 'Acesso negado a este paciente' });
    }
    if (!whatsapp.normalizePhone(p.phone)) return res.status(400).json({ error: 'Paciente sem celular válido no cadastro' });
    const prof = access.PROFESSIONAL_ROLES.includes(req.user.role) ? await access.resolveProfessional(req.user) : null;
    const base = (process.env.FRONTEND_URL || process.env.APP_BASE_URL || 'https://vivas.digital').replace(/\/+$/, '');
    let link = `${base}/agendar`;
    if (prof) {
      const b = await pool.query('SELECT slug FROM booking_settings WHERE professional_id = $1 AND enabled = true', [prof.id]).catch(() => ({ rows: [] }));
      if (b.rows[0]) link = `${base}/agendar/${b.rows[0].slug}`;
    }
    const out = await whatsapp.sendTemplate('retorno', p.phone, [whatsapp.firstName(p.full_name), prof?.full_name || 'A equipe da clínica', link]);
    logAudit({ actorId: req.user.id, action: 'whatsapp.retorno', entityType: 'patient', entityId: p.id, detail: { sent: !!out.sent, reason: out.reason || null }, ip: access.clientIp(req) });
    if (!out.enabled) return res.status(409).json({ error: 'WhatsApp desligado na clínica', ...out });
    if (!out.sent) return res.status(409).json({ error: `Mensagem não enviada: ${out.reason || 'erro do provedor'}`, ...out });
    res.json({ ok: true });
  } catch (err) {
    console.error('[whatsapp] retorno', err.message);
    res.status(500).json({ error: 'Erro ao enviar convite' });
  }
});

module.exports = router;
