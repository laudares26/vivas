const express = require('express');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { authenticate } = require('./auth');
const calendar = require('../services/calendarSync');

const router = express.Router();

function secret() {
  return process.env.JWT_SECRET || 'vivas-dev-only-secret';
}

async function resolveProfessionalId(user, requested) {
  if (requested && ['admin', 'gestor', 'secretaria'].includes(user.role)) return requested;
  const byEmail = await pool.query('SELECT id FROM professionals WHERE email = $1 ORDER BY created_at ASC LIMIT 1', [user.email]);
  return byEmail.rows[0]?.id || requested || null;
}

router.get('/status', authenticate, async (req, res) => {
  const professionalId = await resolveProfessionalId(req.user, req.query.professional_id);
  let connected = { google: false, outlook: false };
  if (professionalId) {
    const rows = await pool.query('SELECT provider FROM calendar_accounts WHERE professional_id = $1', [professionalId]);
    connected = {
      google: rows.rows.some((r) => r.provider === 'google'),
      outlook: rows.rows.some((r) => r.provider === 'outlook'),
    };
  }
  res.json({ ...calendar.status(), connected, professional_id: professionalId });
});

router.get('/google/start', authenticate, async (req, res) => {
  if (!calendar.googleEnabled()) return res.status(400).json({ error: 'Google Calendar desligado. Defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET.' });
  const professionalId = await resolveProfessionalId(req.user, req.query.professional_id);
  if (!professionalId) return res.status(400).json({ error: 'Profissional não encontrado para conectar a agenda.' });
  const state = jwt.sign({ purpose: 'gcal', uid: req.user.id, professionalId }, secret(), { expiresIn: '15m' });
  res.json({ url: calendar.googleAuthUrl(state) });
});

router.get('/google/callback', async (req, res) => {
  try {
    const payload = jwt.verify(req.query.state, secret());
    if (payload.purpose !== 'gcal') throw new Error('state');
    const tokens = await calendar.exchangeGoogle(req.query.code);
    await calendar.saveAccount(payload.professionalId, payload.uid, 'google', tokens);
    const front = (process.env.FRONTEND_URL || 'http://127.0.0.1:43123').replace(/\/$/, '');
    res.redirect(`${front}/agendamentos?calendar=google`);
  } catch {
    res.status(400).send('Não foi possível concluir a conexão com o Google Calendar.');
  }
});

router.get('/outlook/start', authenticate, async (req, res) => {
  if (!calendar.outlookEnabled()) return res.status(400).json({ error: 'Outlook desligado. Defina MICROSOFT_CLIENT_ID e MICROSOFT_CLIENT_SECRET.' });
  const professionalId = await resolveProfessionalId(req.user, req.query.professional_id);
  if (!professionalId) return res.status(400).json({ error: 'Profissional não encontrado para conectar a agenda.' });
  const state = jwt.sign({ purpose: 'outlook', uid: req.user.id, professionalId }, secret(), { expiresIn: '15m' });
  res.json({ url: calendar.outlookAuthUrl(state) });
});

router.get('/outlook/callback', async (req, res) => {
  try {
    const payload = jwt.verify(req.query.state, secret());
    if (payload.purpose !== 'outlook') throw new Error('state');
    const tokens = await calendar.exchangeOutlook(req.query.code);
    await calendar.saveAccount(payload.professionalId, payload.uid, 'outlook', tokens);
    const front = (process.env.FRONTEND_URL || 'http://127.0.0.1:43123').replace(/\/$/, '');
    res.redirect(`${front}/agendamentos?calendar=outlook`);
  } catch {
    res.status(400).send('Não foi possível concluir a conexão com o Outlook.');
  }
});

router.post('/sync', authenticate, async (req, res) => {
  try {
    const professionalId = await resolveProfessionalId(req.user, req.body.professional_id);
    if (!professionalId) return res.status(400).json({ error: 'Profissional não encontrado.' });
    const result = await calendar.syncProfessional(professionalId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Falha ao sincronizar a agenda.' });
  }
});

module.exports = router;
