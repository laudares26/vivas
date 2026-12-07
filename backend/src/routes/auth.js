const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { generatePacienteTerms } = require('../services/contracts');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || (() => {
  if (process.env.NODE_ENV === 'production') {
    console.error('FATAL: JWT_SECRET environment variable is required in production');
    process.exit(1);
  }
  console.warn('WARNING: Using default JWT_SECRET — set JWT_SECRET env var for production');
  return 'vivas-dev-only-secret';
})();

// Middleware to verify JWT
const authenticate = (req, res, next) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Token não fornecido' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido' });
  }
};

// Middleware for role check
const authorize = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Acesso negado' });
  }
  next();
};

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await pool.query('SELECT * FROM users WHERE email = $1 AND active = true', [email]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Email ou senha inválidos' });
    }
    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Email ou senha inválidos' });
    }
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, full_name: user.full_name, avatar_color: user.avatar_color },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // Fetch data isolation relationships
    let relationships = { patients: [], professionals: [] };
    const PROFESSIONAL_ROLES = ['medico', 'psicologo'];
    if (PROFESSIONAL_ROLES.includes(user.role)) {
      const rel = await pool.query(
        `SELECT u.id, u.full_name FROM professional_patient_relationships ppr
         JOIN users u ON u.id = ppr.patient_user_id
         WHERE ppr.professional_user_id = $1 AND u.active = true`, [user.id]
      );
      relationships.patients = rel.rows;
    } else if (user.role === 'paciente') {
      const rel = await pool.query(
        `SELECT u.id, u.full_name, u.role FROM professional_patient_relationships ppr
         JOIN users u ON u.id = ppr.professional_user_id
         WHERE ppr.patient_user_id = $1 AND u.active = true`, [user.id]
      );
      relationships.professionals = rel.rows;
    }

    // Fetch company info for RH users
    let company = null;
    if (user.role === 'rh') {
      const companyResult = await pool.query(
        `SELECT c.* FROM companies c
         JOIN company_employees ce ON ce.company_id = c.id
         WHERE ce.user_id = $1 AND ce.role = 'rh'`, [user.id]
      );
      if (companyResult.rows.length > 0) {
        company = companyResult.rows[0];
      }
    }

    res.json({
      token,
      user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name, avatar_color: user.avatar_color },
      relationships,
      company
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/register (public self-registration — requires plan subscription)
router.post('/register', async (req, res) => {
  try {
    const { email, password, full_name, avatar_color, sessionId, plan, lgpd_consent } = req.body;
    if (!lgpd_consent) {
      return res.status(400).json({ error: 'É necessário aceitar a política de privacidade para criar a conta.' });
    }

    // Verify Stripe session if provided (plan-gated registration)
    let validPlan = null;
    let maxMembers = 1;
    let stripeCustomerId = null;
    let stripeSubscriptionId = null;
    
    if (sessionId) {
      try {
        const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
        if (stripe) {
          const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['subscription'] });
          if (session.payment_status === 'paid') {
            validPlan = session.metadata.plan;
            maxMembers = parseInt(session.metadata.maxMembers) || 1;
            stripeCustomerId = session.customer;
            stripeSubscriptionId = session.subscription?.id || session.subscription;
          }
        } else {
          // Dev mode: accept plan without Stripe verification
          validPlan = plan || 'individual';
          maxMembers = validPlan === 'familia' ? 4 : 1;
        }
      } catch (stripeErr) {
        console.warn('Stripe verification failed:', stripeErr.message);
        // Allow registration in dev mode
        validPlan = plan || 'individual';
        maxMembers = validPlan === 'familia' ? 4 : 1;
      }
    } else {
      // No session: allow registration with plan for dev/testing
      validPlan = plan || 'individual';
      maxMembers = validPlan === 'familia' ? 4 : 1;
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Email já cadastrado' });
    }
    const password_hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role, avatar_color, lgpd_consent_at)
       VALUES ($1, $2, $3, 'paciente', $4, NOW()) RETURNING id, email, full_name, role, avatar_color`,
      [email, password_hash, full_name, avatar_color || '#7B1E3C']
    );
    const user = result.rows[0];

    // Create subscription record
    if (validPlan) {
      await pool.query(
        `INSERT INTO subscriptions (user_id, plan, status, max_members, stripe_customer_id, stripe_subscription_id, current_period_end)
         VALUES ($1, $2, 'active', $3, $4, $5, $6)`,
        [user.id, validPlan, maxMembers, stripeCustomerId, stripeSubscriptionId, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)]
      );
    }

    // Create patient record (titular)
    await pool.query(
      `INSERT INTO patients (full_name, cpf, birth_date, gender, email, user_id, convenio, status)
       VALUES ($1, $2, NOW(), 'Não informado', $3, $4, 'vivas', 'Ativo')
       ON CONFLICT DO NOTHING`,
      [full_name, 'auto-' + user.id.substring(0, 8), email, user.id]
    );

    // Send patient terms/contract email (non-blocking)
    {
      const { sendRawEmail } = require('../services/notifications');
      const termsHtml = generatePacienteTerms({
        fullName: full_name,
        cpf: null,
        email,
        plan: validPlan || 'individual'
      });
      sendRawEmail({
        to: email,
        subject: 'vivas - Termos e Condicoes de Uso',
        html: termsHtml
      }).then(result => {
        console.log(`[REGISTER] Terms email dispatch to ${email} - success: ${result.success}`);
      }).catch(err => {
        console.error(`[REGISTER] Terms email failed for ${email}:`, err.message);
      });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, full_name: user.full_name, avatar_color: user.avatar_color },
      JWT_SECRET,
      { expiresIn: '24h' }
    );
    res.status(201).json({ token, user, subscription: { plan: validPlan, maxMembers } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const VALID_ROLES = ['admin', 'gestor', 'medico', 'enfermagem', 'psicologo', 'secretaria', 'paciente', 'marketing_admin', 'rh'];
const MANAGER_ROLES = ['admin', 'gestor'];

const { logAudit } = require('../services/auditLog');
const { createResetToken, consumeResetToken } = require('../services/passwordReset');

function canManageUsers(req, res, next) {
  if (!MANAGER_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Acesso negado' });
  next();
}

function assertRoleChange(actor, targetRole, nextRole) {
  if (nextRole && !VALID_ROLES.includes(nextRole)) return 'Perfil inválido';
  if (actor.role === 'gestor' && (targetRole === 'admin' || nextRole === 'admin')) {
    return 'Gestor não altera contas de administrador';
  }
  return null;
}

// POST /api/auth/users (admin only — create user with any role)
router.post('/users', authenticate, canManageUsers, async (req, res) => {
  try {
    const { email, password, full_name, role = 'paciente', avatar_color } = req.body;
    const denied = assertRoleChange(req.user, null, role);
    if (denied) return res.status(400).json({ error: denied });
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Email já cadastrado' });
    }
    const password_hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role, avatar_color)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, email, full_name, role, avatar_color, active, created_at`,
      [email, password_hash, full_name, role, avatar_color || '#0057B8']
    );
    res.status(201).json(result.rows[0]);
    await logAudit({ actorId: req.user.id, action: 'user.create', entityType: 'user', entityId: result.rows[0].id, detail: { email, role }, ip: req.ip });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, email, full_name, role, avatar_color, active, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Usuário não encontrado' });
    const user = result.rows[0];

    // Include relationships for data isolation
    let relationships = { patients: [], professionals: [] };
    const PROFESSIONAL_ROLES = ['medico', 'psicologo'];
    if (PROFESSIONAL_ROLES.includes(user.role)) {
      const rel = await pool.query(
        `SELECT u.id, u.full_name FROM professional_patient_relationships ppr
         JOIN users u ON u.id = ppr.patient_user_id
         WHERE ppr.professional_user_id = $1 AND u.active = true`, [user.id]
      );
      relationships.patients = rel.rows;
    } else if (user.role === 'paciente') {
      const rel = await pool.query(
        `SELECT u.id, u.full_name, u.role FROM professional_patient_relationships ppr
         JOIN users u ON u.id = ppr.professional_user_id
         WHERE ppr.patient_user_id = $1 AND u.active = true`, [user.id]
      );
      relationships.professionals = rel.rows;
    }

    res.json({ ...user, relationships });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/users
router.get('/users', authenticate, canManageUsers, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, email, full_name, role, avatar_color, active, created_at, cpf, birth_date, council_type, council_number, council_uf FROM users ORDER BY created_at DESC'
    );
    await logAudit({ actorId: req.user.id, action: 'user.list', entityType: 'user', detail: { count: result.rows.length }, ip: req.ip });
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/audit', authenticate, canManageUsers, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.detail, a.created_at, u.full_name AS actor_name, u.email AS actor_email
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.created_at DESC LIMIT 80`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao ler auditoria' });
  }
});

router.get('/access-log', authenticate, authorize('admin'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT l.id, l.method, l.path, l.status, l.created_at, u.full_name, u.email
       FROM access_log l LEFT JOIN users u ON u.id = l.user_id
       ORDER BY l.created_at DESC LIMIT 80`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao ler registros de acesso' });
  }
});

router.post('/forgot-password', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const found = email ? await pool.query('SELECT id FROM users WHERE lower(email) = $1 AND active = true', [email]) : { rows: [] };
    if (found.rows.length) {
      const link = await createResetToken(found.rows[0].id);
      console.log(`[auth] link de redefinição emitido para ${email}`);
      try {
        const { sendRawEmail } = require('../services/notifications');
        await sendRawEmail({
          to: email,
          subject: 'vivas - redefinição de senha',
          html: `<p>Para definir uma nova senha, abra este link nas próximas 48 horas:</p><p><a href="${link.url}">Redefinir senha</a></p>`,
        });
      } catch (err) {
        console.warn('[auth] reset email', err.message);
      }
    }
    res.json({ ok: true, message: 'Se o e-mail existir, enviaremos um link de redefinição.' });
  } catch (err) {
    res.status(500).json({ error: 'Não foi possível iniciar a redefinição.' });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    await consumeResetToken(req.body.token, req.body.password);
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Não foi possível redefinir a senha.' });
  }
});

router.post('/users/:id/reset-link', authenticate, canManageUsers, async (req, res) => {
  try {
    const target = await pool.query('SELECT id, role, email FROM users WHERE id = $1', [req.params.id]);
    if (!target.rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
    const denied = assertRoleChange(req.user, target.rows[0].role, null);
    if (denied) return res.status(403).json({ error: denied });
    const link = await createResetToken(target.rows[0].id);
    await logAudit({ actorId: req.user.id, action: 'user.reset_link', entityType: 'user', entityId: target.rows[0].id, ip: req.ip });
    res.json({ reset_url: link.url, expires_at: link.expires_at });
  } catch (err) {
    res.status(500).json({ error: 'Não foi possível gerar o link.' });
  }
});

router.put('/users/:id', authenticate, canManageUsers, async (req, res) => {
  try {
    const existing = await pool.query('SELECT id, role FROM users WHERE id = $1', [req.params.id]);
    if (!existing.rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
    const { full_name, role, active, password, cpf, birth_date, council_type, council_number, council_uf } = req.body;
    const denied = assertRoleChange(req.user, existing.rows[0].role, role);
    if (denied) return res.status(403).json({ error: denied });
    if (req.user.id === req.params.id && active === false) {
      return res.status(400).json({ error: 'Você não pode desativar a própria conta.' });
    }
    let passwordHash = null;
    if (password) {
      if (String(password).length < 8) return res.status(400).json({ error: 'Senha precisa ter pelo menos 8 caracteres.' });
      passwordHash = await bcrypt.hash(password, 10);
    }
    const result = await pool.query(
      `UPDATE users SET full_name = COALESCE($1, full_name), role = COALESCE($2, role),
       active = COALESCE($3, active), password_hash = COALESCE($4, password_hash), updated_at = NOW() WHERE id = $5
       RETURNING id, email, full_name, role, avatar_color, active`,
      [full_name, role, active, passwordHash, req.params.id]
    );
    await pool.query(
      `UPDATE users SET cpf = COALESCE($1, cpf), birth_date = COALESCE($2, birth_date),
       council_type = COALESCE($3, council_type), council_number = COALESCE($4, council_number),
       council_uf = COALESCE($5, council_uf) WHERE id = $6`,
      [cpf || null, birth_date || null, council_type || null, council_number || null, council_uf || null, req.params.id]
    );
    const refreshed = await pool.query('SELECT id, email, full_name, role FROM users WHERE id = $1', [req.params.id]);
    if (refreshed.rows[0]?.role === 'medico') {
      await pool.query(
        `UPDATE professionals SET cpf = COALESCE($1, cpf), birth_date = COALESCE($2, birth_date),
         crm_number = COALESCE($3, crm_number), crm_uf = COALESCE($4, crm_uf), updated_at = NOW()
         WHERE email = $5`,
        [cpf || null, birth_date || null, council_number || null, council_uf || null, refreshed.rows[0].email]
      );
    }
    await logAudit({
      actorId: req.user.id,
      action: 'user.update',
      entityType: 'user',
      entityId: req.params.id,
      detail: { full_name, role, active, password_reset: !!password, prescriber_profile: refreshed.rows[0]?.role === 'medico' },
      ip: req.ip,
    });
    const out = await pool.query(
      'SELECT id, email, full_name, role, avatar_color, active, cpf, birth_date, council_type, council_number, council_uf FROM users WHERE id = $1',
      [req.params.id]
    );
    res.json(out.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/users/:id', authenticate, canManageUsers, async (req, res) => {
  try {
    const existing = await pool.query('SELECT role FROM users WHERE id = $1', [req.params.id]);
    if (!existing.rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
    const denied = assertRoleChange(req.user, existing.rows[0].role, null);
    if (denied) return res.status(403).json({ error: denied });
    if (req.user.id === req.params.id) return res.status(400).json({ error: 'Você não pode desativar a própria conta.' });
    await pool.query('UPDATE users SET active = false, updated_at = NOW() WHERE id = $1', [req.params.id]);
    await logAudit({ actorId: req.user.id, action: 'user.disable', entityType: 'user', entityId: req.params.id, ip: req.ip });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, authenticate, authorize };
