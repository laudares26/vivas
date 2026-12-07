const express = require('express');
const pool = require('../config/database');
const { authenticate } = require('./auth');
const memed = require('../services/memed');
const { ensurePlatformSchema } = require('../config/ensureSchema');
const { logAudit } = require('../services/auditLog');

const router = express.Router();

async function prescriberProfile(user) {
  if (!memed.PRESCRIBER_ROLES.includes(user.role)) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.full_name, u.cpf AS user_cpf, u.birth_date AS user_birth,
            u.council_number, u.council_uf,
            p.id AS professional_id, p.cpf, p.birth_date, p.crm_number, p.crm_uf, p.professional_id AS legacy_reg
     FROM users u
     LEFT JOIN professionals p ON p.email = u.email
     WHERE u.id = $1`,
    [user.id]
  );
  const row = rows[0];
  if (!row) return null;
  const legacy = String(row.legacy_reg || '');
  const crmMatch = legacy.match(/(\d+)/);
  const ufMatch = legacy.match(/CRM[-\s]*([A-Z]{2})/i);
  return {
    external_id: row.professional_id || row.id,
    professional_id: row.professional_id,
    full_name: row.full_name,
    email: row.email,
    cpf: row.cpf || row.user_cpf,
    birth_date: row.birth_date || row.user_birth,
    crm_number: row.crm_number || row.council_number || (crmMatch ? crmMatch[1] : ''),
    crm_uf: row.crm_uf || row.council_uf || (ufMatch ? ufMatch[1] : ''),
  };
}

router.get('/status', authenticate, (req, res) => {
  const body = memed.status();
  body.can_prescribe = memed.PRESCRIBER_ROLES.includes(req.user.role);
  body.script_url = body.enabled ? memed.scriptUrl() : '';
  res.json(body);
});

router.post('/prescriber/sync', authenticate, async (req, res) => {
  try {
    if (!memed.PRESCRIBER_ROLES.includes(req.user.role)) {
      return res.status(403).json({ error: 'Somente o médico prescritor sincroniza a conta na Memed.' });
    }
    if (!memed.enabled()) return res.status(400).json({ error: 'Memed desligada. Defina MEMED_ENABLED, MEMED_API_KEY e MEMED_SECRET_KEY.' });
    const profile = await prescriberProfile(req.user);
    const result = await memed.syncPrescriber(profile);
    await logAudit({ actorId: req.user.id, action: 'memed.sync', entityType: 'professional', entityId: profile.professional_id, detail: { created: result.created }, ip: req.ip });
    res.json({ ok: true, created: result.created, memed_id: result.memed_id });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Falha ao sincronizar o prescritor.' });
  }
});

router.get('/token', authenticate, async (req, res) => {
  try {
    if (!memed.PRESCRIBER_ROLES.includes(req.user.role)) {
      return res.status(403).json({ error: 'Somente o médico prescritor abre a Memed.' });
    }
    if (!memed.enabled()) return res.status(400).json({ error: 'Memed desligada.' });
    if (!memed.scriptUrl()) return res.status(400).json({ error: 'Defina MEMED_SCRIPT_URL com o endereço do script publicado pela Memed.' });
    const profile = await prescriberProfile(req.user);
    const result = await memed.syncPrescriber(profile);
    res.json({ token: result.token, script_url: memed.scriptUrl() });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Não foi possível obter o token do prescritor.' });
  }
});

router.post('/events', authenticate, async (req, res) => {
  try {
    if (!memed.PRESCRIBER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    await ensurePlatformSchema();
    const event = req.body.event || 'prescricaoImpressa';
    const payload = req.body.prescription || req.body;
    const memedId = String(payload.id || payload.prescricao?.id || payload.prescriptionId || '');
    const patientId = req.body.patient_id || null;
    const profile = await prescriberProfile(req.user);
    if (!patientId) return res.status(400).json({ error: 'Informe o paciente da prescrição.' });

    let files = { pdf_url: null, link: null };
    if (memed.enabled() && memedId) {
      try {
        const synced = await memed.syncPrescriber(profile);
        files = await memed.prescriptionFiles(memedId, synced.token);
      } catch (err) {
        console.warn('[memed] arquivos da prescrição indisponíveis:', err.message);
      }
    }

    const saved = await pool.query(
      `INSERT INTO prescriptions (patient_id, professional_id, notes, status, source, memed_id, memed_status, memed_link, memed_pdf_url)
       VALUES ($1,$2,$3,$4,'memed',$5,$6,$7,$8) RETURNING id`,
      [
        patientId,
        profile.professional_id,
        'Receita registrada a partir do módulo Memed. Apoio de registro, sem alteração clínica automática.',
        event === 'prescricaoExcluida' ? 'excluida' : 'emitida',
        memedId || null,
        event,
        files.link,
        files.pdf_url,
      ]
    );
    await pool.query(
      `INSERT INTO ehr_entries (patient_id, entry_type, title, description, metadata)
       VALUES ($1, 'prescricao', $2, $3, $4)`,
      [
        patientId,
        'Receita Memed',
        `Prescrição ${event}. Identificador Memed: ${memedId || 'não informado'}.`,
        JSON.stringify({ memed_id: memedId, event, link: files.link, pdf_url: files.pdf_url, prescription_id: saved.rows[0].id }),
      ]
    );
    await logAudit({
      actorId: req.user.id,
      action: 'memed.prescription',
      entityType: 'prescription',
      entityId: saved.rows[0].id,
      detail: { event, memed_id: memedId, patient_id: patientId },
      ip: req.ip,
    });
    res.status(201).json({ id: saved.rows[0].id, memed_id: memedId, link: files.link, pdf_url: files.pdf_url });
  } catch (err) {
    console.error('[memed event]', err.message);
    res.status(500).json({ error: 'Não foi possível gravar a prescrição no prontuário.' });
  }
});

module.exports = router;
