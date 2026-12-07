// Autoagendamento público por profissional (/agendar/:slug) e configuração
// do link pelo profissional ou pela secretaria/gestão.
const express = require('express');
const crypto = require('crypto');
const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');
const { ensureClinicalSchema } = require('../config/ensureClinicalSchema');
const access = require('../services/clinicalAccess');
const { computeSlots } = require('../services/bookingSlots');
const { rateLimit } = require('../services/rateLimit');
const { sendRawEmail } = require('../services/notifications');
const agenda = require('../services/agendaRules');
const whatsapp = require('../services/whatsapp');
const { logAudit } = require('../services/auditLog');

const publicRouter = express.Router();
const settingsRouter = express.Router();

const PUBLIC_TYPES = { consulta: 'Consulta', primeira_vez: 'Primeira vez', telemedicina: 'Teleconsulta' };
const BASE_URL = () => (process.env.FRONTEND_URL || process.env.APP_BASE_URL || 'https://vivas.digital').replace(/\/+$/, '');

async function ready(req, res, next) {
  try { await ensurePlatformSchema(); await ensureClinicalSchema(); next(); } catch (e) { res.status(500).json({ error: 'Agendamento indisponível no momento' }); }
}
publicRouter.use(ready);
settingsRouter.use(ready);

function slugify(name) {
  return String(name || 'profissional')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/^(dr|dra)\.?\s+|^dr\(a\)\.?\s+/i, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'profissional';
}

async function busyFor(professionalId, from, to) {
  const r = await pool.query(
    `SELECT to_char(date_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS start_iso, duration_minutes
     FROM appointments WHERE professional_id = $1 AND status <> 'cancelado'
       AND date_time >= $2::timestamp - INTERVAL '1 day' AND date_time < $3::timestamp`,
    [professionalId, from.toISOString(), to.toISOString()]
  );
  return r.rows.map(a => {
    const start = new Date(a.start_iso);
    return { start, end: new Date(start.getTime() + (Number(a.duration_minutes) || 30) * 60000) };
  });
}

async function loadPublic(slug) {
  if (!/^[a-z0-9-]{3,80}$/.test(String(slug || ''))) return null;
  const r = await pool.query(
    `SELECT b.*, p.full_name, p.specialty, p.category, p.active
     FROM booking_settings b JOIN professionals p ON p.id = b.professional_id
     WHERE b.slug = $1 AND b.enabled = true AND COALESCE(p.active, true) = true`,
    [slug]
  );
  return r.rows[0] || null;
}

function allowedTypes(s) {
  return String(s.allow_types || 'consulta,primeira_vez').split(',').map(t => t.trim()).filter(t => PUBLIC_TYPES[t]);
}

// ---------- Público ----------
const readLimit = rateLimit({ windowMs: 60 * 1000, max: 60, name: 'booking-read' });
const writeLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, name: 'booking-write' });

publicRouter.get('/', readLimit, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT b.slug, p.full_name, p.specialty, p.category FROM booking_settings b
       JOIN professionals p ON p.id = b.professional_id
       WHERE b.enabled = true AND COALESCE(p.active, true) = true ORDER BY p.full_name`
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar profissionais' });
  }
});

publicRouter.get('/:slug', readLimit, async (req, res) => {
  try {
    const s = await loadPublic(req.params.slug);
    if (!s) return res.status(404).json({ error: 'Link de agendamento não encontrado ou desativado' });
    const now = new Date();
    const to = new Date(now.getTime() + (Math.min(60, Number(s.days_ahead) || 21) + 2) * 86400000);
    const busy = await busyFor(s.professional_id, now, to);
    const slots = computeSlots(s, busy, now);
    res.json({
      professional: { name: s.full_name, specialty: s.specialty || s.category || '' },
      intro: s.intro || null,
      types: allowedTypes(s).map(k => ({ key: k, label: PUBLIC_TYPES[k] })),
      timezone: 'America/Sao_Paulo',
      ...slots,
    });
  } catch (err) {
    console.error('[booking] slots', err.message);
    res.status(500).json({ error: 'Erro ao carregar horários' });
  }
});

const EMAIL_RE = /^[^\s@<>()"',;:]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;

async function findOrCreatePatient({ name, email, phone, birth }) {
  const existing = await pool.query('SELECT id FROM patients WHERE lower(email) = lower($1) ORDER BY created_at ASC LIMIT 1', [email]);
  if (existing.rows.length) return { id: existing.rows[0].id, created: false };
  const created = await pool.query(
    `INSERT INTO patients (full_name, cpf, birth_date, gender, email, phone, convenio, status)
     VALUES ($1, $2, $3, 'Não informado', $4, $5, 'particular', 'Ativo') RETURNING id`,
    [name, 'pub-' + crypto.randomBytes(5).toString('hex'), birth || new Date().toISOString().slice(0, 10), email, phone || null]
  );
  return { id: created.rows[0].id, created: true };
}

function confirmationHtml({ name, professional, when, typeLabel, cancelNote, teleNote }) {
  const esc = (s) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
    <h2 style="color:#6E1E2E">Agendamento recebido</h2>
    <p>Olá, ${esc(name)}.</p>
    <p>Seu horário foi reservado:</p>
    <ul>
      <li><strong>Profissional:</strong> ${esc(professional)}</li>
      <li><strong>Tipo:</strong> ${esc(typeLabel)}</li>
      <li><strong>Data e hora:</strong> ${esc(when)} (horário de Brasília)</li>
    </ul>
    ${teleNote ? `<p>${esc(teleNote)}</p>` : ''}
    <p>${esc(cancelNote)}</p>
    <p style="font-size:12px;color:#777">VivaS Saúde Inteligente. Você recebeu este e-mail porque fez um agendamento em ${esc(BASE_URL())}.</p>
  </div>`;
}

publicRouter.post('/:slug', writeLimit, async (req, res) => {
  try {
    const s = await loadPublic(req.params.slug);
    if (!s) return res.status(404).json({ error: 'Link de agendamento não encontrado ou desativado' });
    const b = req.body || {};
    if (b.website) return res.status(400).json({ error: 'Requisição inválida' }); // honeypot
    const name = String(b.name || '').trim().replace(/\s+/g, ' ');
    const email = String(b.email || '').trim().toLowerCase();
    const phone = String(b.phone || '').replace(/[^\d+]/g, '').slice(0, 20);
    const birth = /^\d{4}-\d{2}-\d{2}$/.test(String(b.birth_date || '')) ? b.birth_date : null;
    const type = String(b.type || 'consulta');
    if (name.length < 3 || name.length > 120 || !/^[\p{L}][\p{L} .'-]+$/u.test(name)) return res.status(400).json({ error: 'Informe o nome completo' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'E-mail inválido' });
    if (phone && phone.replace(/\D/g, '').length < 10) return res.status(400).json({ error: 'Telefone inválido (DDD + número)' });
    if (!allowedTypes(s).includes(type)) return res.status(400).json({ error: 'Tipo de atendimento indisponível' });
    if (!b.lgpd_consent) return res.status(400).json({ error: 'É preciso aceitar a política de privacidade' });
    const start = new Date(String(b.start || ''));
    if (Number.isNaN(start.getTime())) return res.status(400).json({ error: 'Horário inválido' });

    // O horário precisa ser um dos livres agora.
    const now = new Date();
    const to = new Date(now.getTime() + (Math.min(60, Number(s.days_ahead) || 21) + 2) * 86400000);
    const busy = await busyFor(s.professional_id, now, to);
    const { days, slot_minutes: minutes } = computeSlots(s, busy, now);
    const valid = days.some(d => d.slots.some(sl => sl.start === start.toISOString()));
    if (!valid) return res.status(409).json({ error: 'Este horário acabou de ser ocupado. Escolha outro.' });

    const client = await pool.connect();
    let appointment;
    let patient;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [String(s.professional_id)]);
      const clash = await client.query(
        `SELECT 1 FROM appointments WHERE professional_id = $1 AND status <> 'cancelado'
           AND date_time < $2::timestamp + ($3::text || ' minutes')::interval
           AND date_time + (duration_minutes::text || ' minutes')::interval > $2::timestamp LIMIT 1`,
        [s.professional_id, start.toISOString(), minutes]
      );
      if (clash.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Este horário acabou de ser ocupado. Escolha outro.' }); }
      patient = await findOrCreatePatient({ name, email, phone, birth });
      const meta = agenda.typeMeta(type);
      const ins = await client.query(
        `INSERT INTO appointments (patient_id, professional_id, date_time, duration_minutes, type, status, notes, color, booking_source)
         VALUES ($1,$2,$3,$4,$5,'agendado',$6,$7,'online') RETURNING *`,
        [patient.id, s.professional_id, start.toISOString(), minutes, meta.key, `Autoagendamento online${phone ? ` · tel. ${phone}` : ''}`, meta.color]
      );
      appointment = ins.rows[0];
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }

    const when = start.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'full', timeStyle: 'short' });
    const typeLabel = PUBLIC_TYPES[type];
    const mail = await sendRawEmail({
      to: email,
      subject: `Agendamento confirmado: ${typeLabel} com ${s.full_name}`,
      html: confirmationHtml({
        name, professional: s.full_name, when, typeLabel,
        teleNote: type === 'telemedicina' ? `É uma teleconsulta por vídeo. Para entrar, crie sua conta ou faça login em ${BASE_URL()} com este e-mail e abra "Teleconsulta" no horário marcado.` : null,
        cancelNote: 'Se precisar remarcar ou cancelar, responda este e-mail.',
      }),
    }).catch(e => ({ success: false, error: e.message }));

    whatsapp.notifyAppointment('appointment.booked_online', {
      appointment_id: appointment.id, professional_id: s.professional_id, patient_id: patient.id,
      date_time: appointment.date_time, type: appointment.type, phone, patient_name: name, professional_name: s.full_name,
    }).catch(() => {});

    logAudit({ action: 'booking.online.create', entityType: 'appointment', entityId: appointment.id, detail: { slug: s.slug, new_patient: patient.created }, ip: access.clientIp(req) });
    res.status(201).json({ ok: true, appointment_id: appointment.id, when, professional: s.full_name, type: typeLabel, email_sent: !!mail?.success && !mail?.logged });
  } catch (err) {
    console.error('[booking] create', err.message);
    res.status(500).json({ error: 'Erro ao agendar. Tente de novo em instantes.' });
  }
});

// ---------- Configuração (autenticado) ----------
async function targetProfessional(req) {
  if (access.PROFESSIONAL_ROLES.includes(req.user.role)) return access.resolveProfessional(req.user);
  if (['admin', 'gestor', 'secretaria'].includes(req.user.role)) {
    const id = req.query.professional_id || req.body?.professional_id;
    if (!id || !/^[0-9a-f-]{36}$/i.test(String(id))) return null;
    const r = await pool.query('SELECT id, full_name, specialty FROM professionals WHERE id = $1', [id]);
    return r.rows[0] || null;
  }
  return null;
}

async function settingsFor(prof) {
  const r = await pool.query('SELECT * FROM booking_settings WHERE professional_id = $1', [prof.id]);
  if (r.rows[0]) return r.rows[0];
  let slug = slugify(prof.full_name);
  const taken = await pool.query('SELECT 1 FROM booking_settings WHERE slug = $1', [slug]);
  if (taken.rowCount) slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
  const ins = await pool.query(
    'INSERT INTO booking_settings (professional_id, slug) VALUES ($1,$2) ON CONFLICT (professional_id) DO NOTHING RETURNING *',
    [prof.id, slug]
  );
  return ins.rows[0] || (await pool.query('SELECT * FROM booking_settings WHERE professional_id = $1', [prof.id])).rows[0];
}

settingsRouter.get('/', async (req, res) => {
  try {
    const prof = await targetProfessional(req);
    if (!prof) return res.status(400).json({ error: 'Profissional não encontrado' });
    const s = await settingsFor(prof);
    res.json({ ...s, professional_name: prof.full_name, public_url: `${BASE_URL()}/agendar/${s.slug}`, clinic_url: `${BASE_URL()}/agendar` });
  } catch (err) {
    console.error('[booking] settings get', err.message);
    res.status(500).json({ error: 'Erro ao carregar configuração' });
  }
});

settingsRouter.put('/', async (req, res) => {
  try {
    const prof = await targetProfessional(req);
    if (!prof) return res.status(400).json({ error: 'Profissional não encontrado' });
    const cur = await settingsFor(prof);
    const b = req.body || {};
    const time = (v, d) => (/^\d{2}:\d{2}$/.test(String(v || '')) ? v : d);
    const weekdays = Array.isArray(b.weekdays) ? b.weekdays.map(Number).filter(n => n >= 0 && n <= 6).join(',') : cur.weekdays;
    const types = Array.isArray(b.allow_types) ? b.allow_types.filter(t => PUBLIC_TYPES[t]).join(',') : cur.allow_types;
    let slug = cur.slug;
    if (b.slug && b.slug !== cur.slug) {
      const wanted = slugify(b.slug);
      if (wanted.length < 3) return res.status(400).json({ error: 'Link muito curto' });
      const taken = await pool.query('SELECT 1 FROM booking_settings WHERE slug = $1 AND professional_id <> $2', [wanted, prof.id]);
      if (taken.rowCount) return res.status(409).json({ error: 'Este link já está em uso' });
      slug = wanted;
    }
    const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const r = await pool.query(
      `UPDATE booking_settings SET slug=$1, enabled=$2, weekdays=$3, start_time=$4, end_time=$5, lunch_start=$6, lunch_end=$7,
         slot_minutes=$8, days_ahead=$9, min_notice_hours=$10, allow_types=$11, intro=$12, updated_at=NOW()
       WHERE professional_id=$13 RETURNING *`,
      [slug, b.enabled === undefined ? cur.enabled : !!b.enabled, weekdays || '1,2,3,4,5',
       time(b.start_time, cur.start_time), time(b.end_time, cur.end_time),
       b.lunch_start === '' ? null : time(b.lunch_start, cur.lunch_start), b.lunch_end === '' ? null : time(b.lunch_end, cur.lunch_end),
       clampInt(b.slot_minutes, 10, 240, cur.slot_minutes), clampInt(b.days_ahead, 1, 60, cur.days_ahead),
       clampInt(b.min_notice_hours, 0, 168, cur.min_notice_hours), types || 'consulta',
       b.intro === undefined ? cur.intro : (String(b.intro).trim().slice(0, 500) || null), prof.id]
    );
    logAudit({ actorId: req.user.id, action: 'booking.settings.update', entityType: 'professional', entityId: prof.id, ip: access.clientIp(req) });
    const s = r.rows[0];
    res.json({ ...s, professional_name: prof.full_name, public_url: `${BASE_URL()}/agendar/${s.slug}`, clinic_url: `${BASE_URL()}/agendar` });
  } catch (err) {
    console.error('[booking] settings put', err.message);
    res.status(500).json({ error: 'Erro ao salvar configuração' });
  }
});

module.exports = { publicRouter, settingsRouter, slugify };
