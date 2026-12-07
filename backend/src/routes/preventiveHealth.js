const express = require('express');
const pool = require('../config/database');
const { authenticate, authorize } = require('./auth');
const { checkAndNotify, THRESHOLDS, classifyIndicator } = require('../services/notifications');
const trendEngine = require('../services/trendEngine');

const QUEUE_ROLES = ['admin', 'gestor', 'medico', 'psicologo', 'enfermagem', 'secretaria'];

const router = express.Router();

// GET /api/preventive-health/fila — active outreach queue from the trend engine.
router.get('/fila', authenticate, async (req, res) => {
  try {
    if (!QUEUE_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
    const params = [];
    let scope = '';
    if (['medico', 'psicologo'].includes(req.user.role)) {
      params.push(req.user.id);
      scope = `AND u.id IN (SELECT patient_user_id FROM professional_patient_relationships WHERE professional_user_id = $1)`;
    }
    const people = await pool.query(
      `SELECT DISTINCT u.id, u.full_name, u.email, p.id AS patient_id
       FROM users u
       LEFT JOIN patients p ON p.user_id = u.id OR p.email = u.email
       WHERE u.role = 'paciente' AND u.active = true ${scope}
       ORDER BY u.full_name
       LIMIT 200`,
      params
    );
    const ids = people.rows.map((p) => p.id);
    const historyByUser = {};
    if (ids.length) {
      const indicators = await pool.query(
        `SELECT patient_user_id, indicator_name, value, recorded_at
         FROM health_indicators WHERE patient_user_id = ANY($1::uuid[])
         ORDER BY recorded_at ASC`,
        [ids]
      );
      for (const row of indicators.rows) {
        if (!historyByUser[row.patient_user_id]) historyByUser[row.patient_user_id] = {};
        const bucket = historyByUser[row.patient_user_id];
        if (!bucket[row.indicator_name]) bucket[row.indicator_name] = [];
        bucket[row.indicator_name].push({ value: Number(row.value), recorded_at: row.recorded_at });
      }
    }
    const queue = [];
    for (const person of people.rows) {
      const decision = trendEngine.analyzeTrends(historyByUser[person.id] || {});
      if (!decision || decision.level === 'verde') continue;
      const markers = Object.values(decision.markers || {}).filter((m) => m.ativo).map((m) => ({
        label: m.label, tau: m.tau, projecao_anos: m.projecao_anos, consumo: m.consumo, fora_faixa: m.fora_faixa,
      }));
      queue.push({
        user_id: person.id,
        patient_id: person.patient_id,
        full_name: person.full_name,
        email: person.email,
        level: decision.level,
        top_axis: decision.top_axis,
        markers,
        fictional: /fict/i.test(person.full_name) || /fict/i.test(person.email || ''),
        schedule_path: person.patient_id ? `/agendamentos?tipo=retorno&patient_id=${person.patient_id}` : '/agendamentos?tipo=retorno',
      });
    }
    queue.sort((a, b) => (a.level === b.level ? a.full_name.localeCompare(b.full_name) : (a.level === 'vermelho' ? -1 : 1)));
    res.json({
      tagline: 'Saiba quem precisa voltar antes de piorar.',
      disclaimer: 'Fila de apoio. Não promete desfecho clínico. A decisão de chamar o paciente é do profissional.',
      total: queue.length,
      items: queue,
    });
  } catch (err) {
    console.error('[fila]', err);
    res.status(500).json({ error: 'Erro ao montar a fila de busca ativa' });
  }
});

// POST /api/preventive-health/indicators — submit indicators and trigger alerts
router.post('/indicators', authenticate, async (req, res) => {
  try {
    const { indicators } = req.body;
    // indicators: [{ name: 'glicemia_jejum', value: 130 }, ...]
    if (!indicators || !Array.isArray(indicators) || indicators.length === 0) {
      return res.status(400).json({ error: 'Indicadores são obrigatórios' });
    }

    const patientUserId = req.user.id;

    // Store indicators
    for (const ind of indicators) {
      const threshold = THRESHOLDS[ind.name];
      await pool.query(
        `INSERT INTO health_indicators (patient_user_id, indicator_name, value, unit, recorded_at)
         VALUES ($1, $2, $3, $4, NOW())`,
        [patientUserId, ind.name, ind.value, threshold ? threshold.unit : ind.unit || '']
      );
    }

    // Check thresholds and notify if needed
    const result = await checkAndNotify(patientUserId, indicators);

    res.json({
      stored: indicators.length,
      ...result,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/preventive-health/indicators — get patient's indicator history
router.get('/indicators', authenticate, async (req, res) => {
  try {
    const patientId = req.query.patient_id || req.user.id;

    // Professionals can view their patients' data
    if (patientId !== req.user.id && req.user.role !== 'admin') {
      const rel = await pool.query(
        `SELECT 1 FROM professional_patient_relationships 
         WHERE professional_user_id = $1 AND patient_user_id = $2`,
        [req.user.id, patientId]
      );
      if (rel.rows.length === 0) {
        return res.status(403).json({ error: 'Acesso negado — paciente não vinculado' });
      }
    }

    const result = await pool.query(
      `SELECT indicator_name, value, unit, recorded_at, source
       FROM health_indicators WHERE patient_user_id = $1
       ORDER BY recorded_at DESC LIMIT 100`,
      [patientId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/preventive-health/notifications — get patient's notifications
router.get('/notifications', authenticate, async (req, res) => {
  try {
    const userId = req.user.id;
    const isProfessional = ['medico', 'psicologo'].includes(req.user.role);

    let result;
    if (isProfessional || req.user.role === 'admin') {
      // Professionals see notifications of their patients
      result = await pool.query(
        `SELECT hn.*, u.full_name as patient_name
         FROM health_notifications hn
         JOIN users u ON u.id = hn.patient_user_id
         JOIN professional_patient_relationships ppr ON ppr.patient_user_id = hn.patient_user_id
         WHERE ppr.professional_user_id = $1
         ORDER BY hn.created_at DESC LIMIT 50`,
        [userId]
      );
    } else {
      // Patients see their own notifications
      result = await pool.query(
        `SELECT * FROM health_notifications WHERE patient_user_id = $1
         ORDER BY created_at DESC LIMIT 50`,
        [userId]
      );
    }
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/preventive-health/notifications/:id/read — mark notification as read
router.post('/notifications/:id/read', authenticate, async (req, res) => {
  try {
    const isProfessional = ['medico', 'psicologo', 'admin'].includes(req.user.role);
    const field = isProfessional ? 'read_by_professional' : 'read_by_patient';
    await pool.query(
      `UPDATE health_notifications SET ${field} = true WHERE id = $1`,
      [req.params.id]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/preventive-health/thresholds — get threshold definitions
router.get('/thresholds', authenticate, (req, res) => {
  res.json(THRESHOLDS);
});

// POST /api/preventive-health/simulate-alert — test notification with sample data
router.post('/simulate-alert', authenticate, async (req, res) => {
  try {
    const patientUserId = req.query.patient_id || req.user.id;

    // Simulate critical indicators
    const testIndicators = [
      { name: 'glicemia_jejum', value: 142 },
      { name: 'colesterol_ldl', value: 175 },
      { name: 'pressao_sistolica', value: 155 },
    ];

    const result = await checkAndNotify(patientUserId, testIndicators);
    res.json({
      message: 'Simulação de alerta executada',
      ...result,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
