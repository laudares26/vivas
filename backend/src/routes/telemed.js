// Teleconsulta: sala de vídeo única e aleatória por agendamento.
// Provedor configurável (TELEMED_PROVIDER). Padrão: Jitsi Meet público, sem contrato.
// O meet.jit.si corta chamadas embutidas em iframe após 5 minutos, então o padrão
// abre a sala em nova aba (TELEMED_EMBED=false). Com Jitsi próprio ou JaaS,
// defina TELEMED_JITSI_DOMAIN e TELEMED_EMBED=true para embutir na tela.
const router = require('express').Router();
const crypto = require('crypto');
const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const access = require('../services/clinicalAccess');
const { logAudit } = require('../services/auditLog');

function config() {
  const provider = (process.env.TELEMED_PROVIDER || 'jitsi').toLowerCase();
  const domain = (process.env.TELEMED_JITSI_DOMAIN || 'meet.jit.si').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const embed = process.env.TELEMED_EMBED === 'true' && domain !== 'meet.jit.si';
  return { provider, domain, embed };
}

function roomUrl(room, displayName) {
  const { domain } = config();
  const name = encodeURIComponent(JSON.stringify(String(displayName || '').slice(0, 80)));
  return `https://${domain}/${room}#userInfo.displayName=${name}&config.prejoinPageEnabled=true`;
}

router.use(async (req, res, next) => {
  try { await ensurePlatformSchema(); await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Erro ao preparar a teleconsulta' }); }
});

router.get('/config', (req, res) => {
  const c = config();
  res.json({ ...c, note: c.domain === 'meet.jit.si' ? 'Jitsi Meet público: a sala abre em nova aba. O profissional entra primeiro e faz login (Google, GitHub ou Facebook) para abrir a sala.' : null });
});

async function scopedWhere(user, params) {
  if (user.role === 'paciente') {
    const pid = await access.resolveOwnPatientId(user);
    params.push(pid || '00000000-0000-0000-0000-000000000000');
    return `a.patient_id = $${params.length}`;
  }
  if (access.PROFESSIONAL_ROLES.includes(user.role)) {
    const prof = await access.resolveProfessional(user);
    params.push(prof?.id || '00000000-0000-0000-0000-000000000000');
    return `a.professional_id = $${params.length}`;
  }
  if (access.MANAGER_ROLES.includes(user.role) || ['secretaria', 'enfermagem'].includes(user.role)) return 'TRUE';
  return 'FALSE';
}

router.get('/appointments', async (req, res) => {
  try {
    const params = [];
    const where = await scopedWhere(req.user, params);
    const r = await pool.query(
      `SELECT a.id, a.date_time, a.duration_minutes, a.status, a.type, a.notes, (a.tele_room IS NOT NULL) AS has_room,
              p.full_name AS patient_name, pr.full_name AS professional_name, pr.specialty
       FROM appointments a
       LEFT JOIN patients p ON p.id = a.patient_id
       LEFT JOIN professionals pr ON pr.id = a.professional_id
       WHERE ${where} AND a.type IN ('telemedicina', 'Teleconsulta', 'teleconsulta')
         AND a.status <> 'cancelado' AND a.date_time > NOW() - INTERVAL '3 hours'
       ORDER BY a.date_time ASC LIMIT 100`,
      params
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[telemed] list', err.message);
    res.status(500).json({ error: 'Erro ao listar teleconsultas' });
  }
});

async function loadAppointmentForUser(user, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return { status: 404 };
  const r = await pool.query('SELECT * FROM appointments WHERE id = $1', [id]);
  const appt = r.rows[0];
  if (!appt) return { status: 404 };
  if (access.MANAGER_ROLES.includes(user.role)) return { appt };
  if (access.PROFESSIONAL_ROLES.includes(user.role)) {
    const prof = await access.resolveProfessional(user);
    return prof && prof.id === appt.professional_id ? { appt } : { status: 403 };
  }
  if (user.role === 'paciente') {
    const pid = await access.resolveOwnPatientId(user);
    return pid && pid === appt.patient_id ? { appt } : { status: 403 };
  }
  return { status: 403 };
}

async function ensureRoom(appt) {
  if (appt.tele_room) return appt.tele_room;
  const room = `vivas-${crypto.randomBytes(12).toString('hex')}`;
  const up = await pool.query(
    'UPDATE appointments SET tele_room = COALESCE(tele_room, $1) WHERE id = $2 RETURNING tele_room',
    [room, appt.id]
  );
  return up.rows[0].tele_room;
}

router.get('/appointments/:id/room', async (req, res) => {
  try {
    const { appt, status } = await loadAppointmentForUser(req.user, req.params.id);
    if (!appt) return res.status(status || 404).json({ error: status === 403 ? 'Acesso negado' : 'Agendamento não encontrado' });
    if (appt.status === 'cancelado') return res.status(400).json({ error: 'Este agendamento foi cancelado' });
    const room = await ensureRoom(appt);
    const c = config();
    logAudit({ actorId: req.user.id, action: 'telemed.join', entityType: 'appointment', entityId: appt.id, ip: access.clientIp(req) });
    res.json({
      provider: c.provider,
      domain: c.domain,
      embed: c.embed,
      room,
      url: roomUrl(room, req.user.full_name),
      patient_portal_url: `${(process.env.FRONTEND_URL || process.env.APP_BASE_URL || '').replace(/\/+$/, '')}/teleconsulta?consulta=${appt.id}`,
      date_time: appt.date_time,
    });
  } catch (err) {
    console.error('[telemed] room', err.message);
    res.status(500).json({ error: 'Erro ao abrir a sala' });
  }
});

module.exports = router;
module.exports.ensureRoom = ensureRoom;
module.exports.telemedConfig = config;
