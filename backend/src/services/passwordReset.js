const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { ensurePlatformSchema } = require('../config/ensureSchema');

function appBase() {
  return (process.env.FRONTEND_URL || process.env.APP_BASE_URL || 'http://127.0.0.1:43123').replace(/\/$/, '');
}

function resetUrl(rawToken) {
  return `${appBase()}/redefinir-senha?token=${rawToken}`;
}

async function createResetToken(userId, hours = 48) {
  await ensurePlatformSchema();
  const raw = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(raw).digest('hex');
  const expires = new Date(Date.now() + hours * 3600 * 1000);
  await pool.query(
    'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
    [userId, tokenHash, expires]
  );
  return { token: raw, url: resetUrl(raw), expires_at: expires.toISOString() };
}

async function consumeResetToken(rawToken, newPassword) {
  await ensurePlatformSchema();
  if (!rawToken || !newPassword || String(newPassword).length < 8) {
    const err = new Error('Informe o link válido e uma senha com pelo menos 8 caracteres.');
    err.status = 400;
    throw err;
  }
  const tokenHash = crypto.createHash('sha256').update(String(rawToken)).digest('hex');
  const found = await pool.query(
    `SELECT id, user_id FROM password_resets
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );
  if (!found.rows.length) {
    const err = new Error('Link inválido ou expirado.');
    err.status = 400;
    throw err;
  }
  const hash = await bcrypt.hash(String(newPassword), 10);
  await pool.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [hash, found.rows[0].user_id]);
  await pool.query('UPDATE password_resets SET used_at = NOW() WHERE id = $1', [found.rows[0].id]);
  return { user_id: found.rows[0].user_id };
}

module.exports = { createResetToken, consumeResetToken, resetUrl, appBase };
